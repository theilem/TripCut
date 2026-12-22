"""Check rendered pixels and display metadata without reading any personal media."""
import array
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


def cuts():
    """Reordered frames must not shift, drop or repeat anything where clips join."""
    colours = ['red', 'lime', 'blue', 'white', 'red']
    lengths = [16, 45, 31, 17, 61]
    rows = []
    for n, (colour, frames) in enumerate(zip(colours, lengths)):
        key = f'{n:x}'*16
        ffmpeg('-f', 'lavfi', '-i', 'color=black@0:s=2x2,format=rgba', '-frames:v', '1', key+'.png')
        if n % 2:
            ffmpeg('-f', 'lavfi', '-i', f'color={colour}:s=320x180', '-frames:v', '1', key+'.jpg')
            server.items[key] = dict(id=key, video=False)
            rows.append(dict(id=key, seconds=frames/30))
        else:
            # Moving noise makes the encoder reorder frames. The tone marks the sound's start.
            ffmpeg('-f', 'lavfi', '-i', f'color={colour}:s=320x180:r=30:d=3,noise=alls=12:allf=t',
                   '-f', 'lavfi', '-i', 'sine=440:d=3', '-c:v', 'libx264', '-f', 'mov', key+'.input')
            server.ingest(key, True)
            rows.append(dict(id=key, start=0, end=frames/30))
    ffmpeg('-f', 'lavfi', '-i', 'sine=1000:d=9', '-f', 'wav', 'd'*16+'.music')
    total = sum(lengths)
    for movie in (rows, dict(clips=rows, music=dict(id='d'*16, gain=[[0, 0]]))):
        name = server.render(movie, False)
        assert stream(name)['has_b_frames'], 'export does not use the smaller encoding'
        packets = json.loads(server.run('ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
                                        'packet=pts_time,dts_time', '-of', 'json', name))['packets']
        order = [float(p['dts_time']) for p in packets]
        assert all(a < b for a, b in zip(order, order[1:])), 'decoding order goes backwards'
        shown = sorted(float(p['pts_time']) for p in packets)
        assert len(shown) == total, (len(shown), total)
        assert all(abs(t-n/30) < .002 for n, t in enumerate(shown)), [
            (n, t) for n, t in enumerate(shown) if abs(t-n/30) >= .002][:5]
        raw = ffmpeg('-i', name, '-map', '0:v', '-fps_mode', 'passthrough', '-vf', 'crop=64:64,scale=1:1',
                     '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-')
        seen = [tuple(v > 128 for v in raw[n:n+3]) for n in range(0, len(raw), 3)]
        names = {'red': (True, False, False), 'lime': (False, True, False), 'blue': (False, False, True), 'white': (True,)*3}
        assert seen == [names[c] for c, count in zip(colours, lengths) for _ in range(count)], 'a cut moved'
        # Read the sound without its timestamps, so a gap at any cut would add up.
        sound = array.array('f', ffmpeg('-i', name, '-map', '0:a', '-af', 'pan=mono|c0=c0', '-ar', '8000', '-f', 'f32le', '-'))
        assert abs(len(sound)/8000-total/30) < .03, len(sound)/8000
        loud = lambda t: max(map(abs, sound[int(t*8000):int((t+.02)*8000)])) > .02
        at = 0
        for n, count in enumerate(lengths):
            assert loud(at+.01) == (n % 2 == 0) and loud(at+count/30-.03) == (n % 2 == 0), ('sound', n)
            at += count/30


def holds():
    """Chapter time holds a trimmed video's own first and last picture, in silence."""
    key = 'e'*16
    # Every source frame is brighter than the one before. Sound at 44.1 kHz needs resampling.
    ffmpeg('-f', 'lavfi', '-i', 'color=black:s=320x180:r=30:d=3,format=gray,geq=lum=30+N*2',
           '-f', 'lavfi', '-i', 'sine=440:d=3:r=44100', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-f', 'mov', key+'.input')
    server.ingest(key, True)
    ffmpeg('-f', 'lavfi', '-i', 'color=black@0:s=2x2,format=rgba', '-frames:v', '1', key+'.png')
    for speed, own in ((1, 45), (2, 23)):
        row = dict(id=key, start=.5, end=2, speed=speed)
        plain, held = [server.render([dict(row, **extra)], True) for extra in ({}, dict(lead=40, trail=20))]
        seen = [list(ffmpeg('-i', name, '-map', '0:v', '-fps_mode', 'passthrough', '-vf', 'scale=1:1',
                            '-pix_fmt', 'gray', '-f', 'rawvideo', '-')) for name in (plain, held)]
        assert [len(s) for s in seen] == [own, own+60], [len(s) for s in seen]
        expected = [seen[0][0]]*40 + seen[0] + [seen[0][-1]]*20
        assert all(abs(a-b) <= 2 for a, b in zip(seen[1], expected)), (speed, seen[1], expected)
        sound = array.array('f', ffmpeg('-i', held, '-map', '0:a', '-af', 'pan=mono|c0=c0', '-ar', '8000', '-f', 'f32le', '-'))
        loud = lambda t: max(map(abs, sound[int(t*8000):int((t+.02)*8000)])) > .02
        first, last = 40/30, (40+own)/30
        assert [loud(t) for t in (.1, first-.06, first+.05, last-.06, last+.06, last+.5)] == [
            False, False, True, True, False, False], ('sound', speed)
    # At the end of a movie the clip's own sound falls evenly to silence first.
    name = server.render([dict(id=key, start=0, end=3, trail=30, soundFade=2)], True)
    sound = array.array('f', ffmpeg('-i', name, '-map', '0:a', '-af', 'pan=mono|c0=c0', '-ar', '8000', '-f', 'f32le', '-'))
    peak = lambda t: max(map(abs, sound[int(t*8000):int((t+.02)*8000)]))
    full = peak(.5)
    for t, level in ((.9, 1), (1.99, .5), (2.49, .25), (2.97, 0), (3.5, 0)):
        assert abs(peak(t)/full-level) < .04, (t, peak(t)/full)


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
    cuts()
    holds()
    print('Portrait rotation, framing, mixed clip order, exact cuts and held chapters passed at 720p and 1080p')


if __name__ == '__main__':
    try:
        check()
    except subprocess.CalledProcessError as error:
        print(error.stderr.decode(), file=sys.stderr)
        raise
