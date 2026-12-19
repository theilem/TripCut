"""Check rendered pixels and display metadata without reading any personal media."""
import json
from pathlib import Path
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server


def ffmpeg(*args):
    return server.run('ffmpeg', '-v', 'error', *args)


def stream(name):
    data = server.run('ffprobe', '-v', 'error', '-select_streams', 'v:0',
                      '-show_streams', '-of', 'json', name)
    return json.loads(data)['streams'][0]


def rotation(info):
    return next((side['rotation'] for side in info.get('side_data_list', [])
                 if 'rotation' in side), 0)


def fixture(angle):
    key = {0: 'a', 90: 'b', -90: 'c'}[angle] * 16
    name = key + '.input'
    ffmpeg('-display_rotation:v:0', str(angle), '-i', 'pattern.mov',
           '-c', 'copy', '-f', 'mov', name)
    assert rotation(stream(name)) == angle
    server.ingest(key, True)
    ffmpeg('-f', 'lavfi', '-i', 'color=black@0:s=2x2,format=rgba', '-frames:v', '1', key + '.png')
    return dict(id=key)


def check():
    # Dark left, bright right. A quarter turn moves the bright half to the top or bottom.
    ffmpeg('-f', 'lavfi', '-i', 'color=white:s=320x180:r=30:d=0.5,drawbox=w=160:h=180:color=red:t=fill',
           '-c:v', 'libx264', 'pattern.mov')
    rows = {angle: fixture(angle) for angle in (0, 90, -90)}
    for preview, order in [(True, [90]), (True, [0, -90]), (False, [90, 0, -90])]:
        name = server.render([rows[angle] for angle in order], preview)
        info = stream(name)
        assert rotation(info) == 0, (order, 'stale display rotation', rotation(info))
        assert (info['width'], info['height']) == ((1280, 720) if preview else (1920, 1080))
        assert info['sample_aspect_ratio'] == '1:1'
        for index, angle in enumerate(order):
            frame = ffmpeg('-ss', str(index * 0.5 + 0.2), '-i', name, '-frames:v', '1',
                           '-vf', 'scale=64:36', '-pix_fmt', 'gray', '-f', 'rawvideo', '-')
            if angle:
                top, bottom = frame[8*64+32], frame[27*64+32]
                assert (top if angle == 90 else bottom) > 220
                assert (bottom if angle == 90 else top) < 120
                # A 9:16 image centered in 16:9 occupies about 20 of the 64 columns.
                assert 19 <= sum(x > 20 for x in frame[8*64:9*64]) <= 22
            else:
                assert 20 < frame[8*64+4] < 120 and frame[8*64+59] > 220
    print('Portrait rotation, framing and mixed clip order passed at 720p and 1080p')


if __name__ == '__main__':
    try:
        check()
    except subprocess.CalledProcessError as error:
        print(error.stderr.decode(), file=sys.stderr)
        raise
