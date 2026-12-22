"""Check that exported photo motion shows the same part of a picture as the editor."""
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server


def ffmpeg(*args):
    return server.run('ffmpeg', '-v', 'error', *args)


def main():
    # Brightness rises from left to right in one picture and downwards in the other.
    size, frames = (1280, 720), 15
    for key, value in (('a'*16, 'X/W'), ('b'*16, 'Y/H')):
        ffmpeg('-f', 'lavfi', '-i', f'color=black:s={size[0]}x{size[1]},format=gray,geq=lum=30+190*{value}',
               '-frames:v', '1', '-pix_fmt', 'gray', key + '.jpg')
        ffmpeg('-f', 'lavfi', '-i', 'color=black@0:s=2x2,format=rgba', '-frames:v', '1', key + '.png')
        server.items[key] = dict(id=key, video=False)
    cases = json.loads((Path(__file__).parent / 'photo-motion.json').read_text())
    rows = [dict({k: v for k, v in case.items() if k != 'crops'}, id=key, seconds=frames/30, amount=20)
            for case in cases for key in ('a'*16, 'b'*16)]
    name = server.render(rows, True)
    raw = ffmpeg('-i', name, '-vf', 'scale=out_range=full,format=gray', '-f', 'rawvideo', '-')
    width, height = size
    assert len(raw) == width * height * frames * len(rows), len(raw)

    def seen(frame, x, y):
        # Average a small patch, then turn its brightness back into a position.
        at = frame * width * height
        patch = [raw[at + (y + j) * width + x + i] for j in range(-4, 4) for i in range(-4, 4)]
        return (sum(patch) / len(patch) - 30) / 190

    for n, case in enumerate(cases):
        for k, (left, top, wide, high) in enumerate(case['crops']):
            frame = k * (frames // 2)
            for part in (.05, .5, .95):
                across = seen(2 * n * frames + frame, int(part * width), height // 2)
                down = seen((2 * n + 1) * frames + frame, width // 2, int(part * height))
                expected = left + part * wide, top + part * high
                error = max(abs(across - expected[0]), abs(down - expected[1]))
                assert error < .015, (case, k, part, (across, down), expected)
    # Unknown values from a damaged project fall back to a plain motion.
    assert server.photo_motion(dict(motion='in', zoomFocus='x;y'), 30) == server.photo_motion(dict(motion='in'), 30)
    assert server.photo_motion(dict(motion='left', panZoom='x'), 30) == server.photo_motion(dict(motion='left'), 30)
    print('Photo pans and zooms toward the centre, sides and corners match the editor')


main()
