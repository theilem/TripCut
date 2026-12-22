"""Check terrain heights with made-up tiles. This never contacts the tile service."""
from pathlib import Path
import subprocess
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from terrain import SOURCE, Terrain

ZOOM = 12
asked = []
offline = False


def tile(target, x, y):
    # Height is 1000 m and rises one metre per pixel, except over the sea.
    if y == 1:
        colour = "r=126:g=0:b=0"
    else:
        colour = "r=131:g='232+min(X,23)':b=128"
    subprocess.run(['ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f'color=black:s=256x256,format=rgb24,geq={colour}',
                    '-frames:v', '1', '-c:v', 'png', '-f', 'image2pipe', str(target), '-y'], check=True)


def fetch(jobs):
    for address, target in jobs:
        asked.append(address)
        assert address.startswith(SOURCE) and address.endswith('.png')
        if offline or '/9/' in address:
            continue
        x, y = [int(part) for part in address[len(SOURCE):-4].split('/')[1:]]
        tile(target, x, y)


def at(px, py):
    return [px / 256 / 2**ZOOM, py / 256 / 2**ZOOM]


def main():
    global offline
    with tempfile.TemporaryDirectory() as name:
        folder = Path(name) / 'Terrain'
        terrain = Terrain(folder, fetch)
        line = dict(zoom=ZOOM, points=[at(4.5, 10.5), at(5, 10.5), at(10.5, 200)])
        # Red 131, green 232 and blue 128 stand for 1000.5 m.
        assert terrain.heights([line]) == [[1004.5, 1005.0, 1010.5]]
        assert len(asked) == 1 and str(folder) not in asked[0]
        # The sea floor counts as the surface.
        assert terrain.heights([dict(zoom=ZOOM, points=[at(3, 300)])]) == [[0]]

        # Stored tiles work without a connection, others leave only their own line empty.
        offline = True
        again = Terrain(folder, fetch)
        count = len(asked)
        assert again.heights([line, dict(zoom=9, points=[[.5, .5]])]) == [[1004.5, 1005.0, 1010.5], None]
        assert len(asked) == count + 1
        assert not list(folder.glob('*.part'))

        # A damaged file is replaced.
        stored = folder / f'{ZOOM}-0-0.png'
        stored.write_bytes(b'broken')
        assert Terrain(folder, fetch).heights([line]) == [None]
        offline = False
        assert Terrain(folder, fetch).heights([line]) == [[1004.5, 1005.0, 1010.5]]

        for bad in (dict(zoom=20, points=[[0, 0]]), dict(zoom=3, points=[[float('nan'), 0]]), dict(zoom=3, points=[[0, 2]])):
            try:
                terrain.heights([bad])
            except ValueError:
                continue
            raise AssertionError(bad)
    print('Terrain heights, stored tiles, offline use and damaged files passed')


main()
