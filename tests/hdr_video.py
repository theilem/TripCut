"""Check HDR conversion in posters, scrubbing, previews and exports with synthetic colours."""
from pathlib import Path
import subprocess
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import hdr
import server


def ffmpeg(*args):
    return server.run('ffmpeg', '-v', 'error', *args)


def encode(rgb, curve):
    """Express BT.709 light as an HDR signal by searching the decoder."""
    to_2020 = ((.627404, .329283, .043313), (.069097, .919540, .011362), (.016391, .088013, .895595))
    light = [sum(m*v for m, v in zip(row, rgb))*hdr.WHITE for row in to_2020]
    if curve == 'arib-std-b67':
        # Undo the system gamma, then search the per-channel signal.
        y = sum(w*v for w, v in zip((.2627, .6780, .0593), light))
        scene = [v/hdr.PEAK*(y/hdr.PEAK)**(-1/6) for v in light]
        def channel(v): return hdr.hlg([v]*3)[0]
        light = [hdr.PEAK*v**1.2 for v in scene]
    else:
        def channel(v): return hdr.pq([v]*3)[0]
    result = []
    for target in light:
        low, high = 0, 1
        for _ in range(40):
            middle = (low+high)/2
            low, high = (middle, high) if channel(middle) < target else (low, middle)
        result.append(low)
    return result


def clip(key, rgb, curve):
    color = '0x' + ''.join('%02x' % round(255*v) for v in rgb)
    space = 'bt709' if curve == 'bt709' else 'bt2020nc'
    primaries = 'bt709' if curve == 'bt709' else 'bt2020'
    matrix = 'bt709' if curve == 'bt709' else 'bt2020'
    ffmpeg('-f', 'lavfi', '-i', f'color={color}:s=320x180:r=30:d=0.5,format=gbrp',
           '-vf', f'scale=out_color_matrix={matrix}:out_range=tv,format=yuv444p,'
                  f'setparams=range=tv:color_primaries={primaries}:color_trc={curve}:colorspace={space}',
           '-c:v', 'libx264', '-qp', '0', '-color_primaries', primaries, '-color_trc', curve,
           '-colorspace', space, '-f', 'mov', key+'.input')
    server.ingest(key, True)
    ffmpeg('-f', 'lavfi', '-i', 'color=black@0:s=2x2,format=rgba', '-frames:v', '1', key+'.png')


def pixel(name):
    return list(ffmpeg('-i', name, '-frames:v', '1', '-vf', 'crop=16:16,scale=1:1',
                       '-pix_fmt', 'rgb24', '-f', 'rawvideo', '-'))


def check():
    # Linear light below the highlight roll-off must come back unchanged.
    colors = dict(grey=(.18, .18, .18), red=(.5, .02, .02), green=(.05, .4, .05), blue=(.03, .05, .5))
    index = 0
    for curve in ('bt709', 'arib-std-b67', 'smpte2084'):
        for name, light in colors.items():
            expected = [255*v**(1/2.4) for v in light]
            signal = [v**(1/2.4) for v in light] if curve == 'bt709' else encode(light, curve)
            index += 1
            key = f'{index:016x}'
            clip(key, signal, curve)
            assert bool(hdr.sdr_filter(server.root, key+'.input')) == (curve != 'bt709')
            server.extract_frame(key+'.input', key+'.scrub.jpg', .2)
            for label, file in [('poster', key+'.jpg'), ('scrub', key+'.scrub.jpg'),
                                ('preview', server.render([dict(id=key)], True)),
                                ('export', server.render([dict(id=key)]))]:
                actual = pixel(file)
                assert all(abs(a-b) <= 10 for a, b in zip(actual, expected)), (curve, name, label, actual, expected)
    # Highlights keep their order and stay within range.
    for decode in (hdr.hlg, hdr.pq):
        ramp = [round(hdr.convert([n/100]*3, decode)[0], 9) for n in range(101)]
        assert ramp == sorted(ramp) and ramp[0] < .001 and ramp[-1] <= 1
    white = hdr.convert([.75]*3, hdr.hlg)[0]
    assert .85 < white < .97, white
    print('HLG and PQ colours match standard video in posters, scrubbing, previews and exports')


if __name__ == '__main__':
    try:
        check()
    except subprocess.CalledProcessError as error:
        print(error.stderr.decode(), file=sys.stderr)
        raise
