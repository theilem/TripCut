"""Check the song in rendered sound and in saved projects, using synthetic tones."""
import array
import json
import math
from pathlib import Path
import sys
import tempfile

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server
from projects import Projects

CLIP, LOW, HIGH = 440, 1000, 2000


def ffmpeg(*args):
    return server.run('ffmpeg', '-v', 'error', *args)


def level(name, at, tone, length=.25):
    """Amplitude of one tone in a short window."""
    raw = ffmpeg('-ss', str(at), '-t', str(length), '-i', name, '-map', '0:a:0', '-af', 'pan=mono|c0=c0', '-ar', '8000', '-f', 'f32le', '-')
    data = array.array('f', raw)
    step = 2*math.pi*tone/8000
    real = sum(v*math.cos(n*step) for n, v in enumerate(data))
    imaginary = sum(v*math.sin(n*step) for n, v in enumerate(data))
    return 2*math.hypot(real, imaginary)/len(data)


def near(actual, expected, tolerance=.03):
    assert abs(actual-expected) <= tolerance, (actual, expected)


def probe(name):
    return json.loads(server.run('ffprobe', '-v', 'error', '-show_streams', '-show_format', '-of', 'json', name))


def pictures(name):
    return ffmpeg('-i', name, '-map', '0:v', '-c', 'copy', '-f', 'framemd5', '-').split(b'\n', 5)[-1]


def fixtures():
    photo, video, song = 'a'*16, 'b'*16, 'c'*16
    ffmpeg('-f', 'lavfi', '-i', 'color=green:s=320x180', '-frames:v', '1', photo+'.jpg')
    ffmpeg('-f', 'lavfi', '-i', 'color=red:s=320x180:r=30:d=2', '-f', 'lavfi', '-i', f'sine={CLIP}:d=2',
           '-af', 'volume=4', '-c:v', 'libx264', '-f', 'mov', video+'.input')
    server.ingest(video, True)
    server.items[photo] = dict(id=photo, video=False)
    for i in (photo, video):
        ffmpeg('-f', 'lavfi', '-i', 'color=black@0:s=2x2,format=rgba', '-frames:v', '1', i+'.png')
    # One second of a low tone, then three seconds of a high one.
    ffmpeg('-f', 'lavfi', '-i', f'sine={LOW}:d=1:r=48000', '-f', 'lavfi', '-i', f'sine={HIGH}:d=3:r=48000',
           '-filter_complex', '[0][1]concat=v=0:a=1,volume=4', '-f', 'wav', song+'.music')
    near(server.check_song(server.run, song+'.music'), 4)
    return photo, video, song


def mixing(photo, video, song):
    clips = [dict(id=photo, seconds=2), dict(id=video), dict(id=photo, seconds=2)]
    plain = server.render(clips, True)
    before = set(server.root.iterdir())
    gain = [[0, 1], [1.5, 1], [2, .2], [4, .2], [4.5, 1], [5, 1], [6, 0]]

    def render(**music):
        name = server.render(dict(clips=clips, music=dict(dict(id=song, start=0, loop=True, offset=0, gain=gain), **music)), True)
        assert set(server.root.iterdir())-before == {server.root/name}
        before.add(server.root/name)
        return name

    mixed = render()
    assert pictures(mixed) == pictures(plain)
    assert abs(float(probe(mixed)['format']['duration'])-float(probe(plain)['format']['duration'])) < .05
    near(level(mixed, .3, LOW), .5)
    near(level(mixed, 1.1, HIGH), .5)
    # The clip keeps its own volume while the song drops to a fifth.
    near(level(mixed, 2.8, CLIP), level(plain, 2.8, CLIP))
    assert level(plain, 2.8, CLIP) > .3
    near(level(mixed, 2.5, HIGH), .1)
    assert level(mixed, 5.9, HIGH, .08) < .08
    # The song overlaps itself by a second, so its start returns after three.
    assert level(mixed, 3.3, LOW) > .02 and level(mixed, 4.6, HIGH) > .4
    # Without repeating, the rest of the movie has no music.
    once = render(loop=False)
    assert level(once, 4.6, HIGH) < .01 and level(once, 4.6, LOW) < .01
    # Skip the low introduction, or join partway through the song.
    near(level(render(start=1), .3, HIGH), .5)
    later = render(offset=1.5)
    near(level(later, .3, HIGH), .5)
    # A muted clip keeps its pictures and the song.
    muted = server.render(dict(clips=[dict(id=video, sound='music')], music=dict(id=song, gain=[[0, 1]])), True)
    assert level(muted, .5, CLIP) < .01 and level(muted, .3, LOW) > .45
    assert server.prepare_sources([dict(id=video), dict(id=video, sound='music'), clips[0]], True,
                                  server.RenderJob(server.root)) == [True, False, False]
    # Loud passages stay below clipping.
    loud = server.render(dict(clips=[dict(id=video)], music=dict(id=song, gain=[[0, 1]])), True)
    peak = max(map(abs, array.array('f', ffmpeg('-i', loud, '-af', 'pan=mono|c0=c0', '-f', 'f32le', '-'))))
    assert .8 < peak <= 1, peak


def invalid(song):
    ffmpeg('-f', 'lavfi', '-i', 'color=red:s=64x36:d=1', '-f', 'mp4', 'silent.mp4')
    (server.root/'text.mp3').write_bytes(b'not a song'*200)
    for name in ('silent.mp4', 'text.mp3'):
        try:
            server.check_song(server.run, name)
            raise AssertionError(name+' was accepted')
        except (ValueError, server.sp.CalledProcessError):
            pass
    for music in (dict(id='../project', gain=[[0, 1]]), dict(id='d'*16, gain=[[0, 1]]),
                  dict(id=song, gain=[[1, 1], [0, 1]]), dict(id=song, gain=[[0, float('nan')], [1, 1]])):
        try:
            server.render(dict(clips=[dict(id='a'*16, seconds=.5)], music=music), True)
            raise AssertionError('invalid music was accepted')
        except ValueError:
            pass


def sample_songs(song):
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)/'Music'
        samples = server.Samples(folder, server.root)
        assert samples.list() == []
        folder.mkdir()
        tone = (server.root/(song+'.music')).read_bytes()
        (folder/'Zebra.wav').write_bytes(tone)
        (folder/'apple é.MP3').write_bytes(tone)
        (folder/'broken.mp3').write_bytes(b'not a song'*200)
        for hidden in ('.hidden.mp3', 'notes.txt'):
            (folder/hidden).write_bytes(tone)
        (folder/'folder.mp3').mkdir()
        (Path(tmp)/'outside.mp3').write_bytes(tone)
        (folder/'Hiking'/'deeper').mkdir(parents=True)
        (folder/'.private').mkdir()
        for name in ('Hiking/Trail.wav', 'Hiking/.hidden.wav', 'Hiking/deeper/Lost.wav', '.private/Secret.wav'):
            (folder/name).write_bytes(tone+b'1')
        assert samples.list() == ['apple é.MP3', 'broken.mp3', 'Hiking/Trail.wav', 'Zebra.wav']
        near(samples.use(server.run, 'Hiking/Trail.wav')['duration'], 4)
        first = samples.use(server.run, 'Zebra.wav')
        near(first['duration'], 4)
        assert (server.root/(first['id']+'.music')).read_bytes() == tone
        # Listening again must not copy the file again, unless it changed.
        assert samples.use(server.run, 'Zebra.wav') == first
        (folder/'Zebra.wav').write_bytes(tone+b'0')
        assert samples.use(server.run, 'Zebra.wav')['id'] != first['id']
        before = set(server.root.iterdir())
        for name in ('../outside.mp3', 'Hiking/../../outside.mp3', 'Hiking/deeper/Lost.wav', '.private/Secret.wav', '.hidden.mp3', 'notes.txt', 'folder.mp3', str(Path(tmp)/'outside.mp3'), 'broken.mp3', None):
            try:
                samples.use(server.run, name)
                raise AssertionError(f'{name} was accepted')
            except (ValueError, server.sp.CalledProcessError):
                pass
        assert set(server.root.iterdir()) == before


def saving(song):
    with tempfile.TemporaryDirectory() as tmp:
        home, pid = Path(tmp)/'Projects', '9'*16
        first = dict(id=song, name='My: song.mp3', duration=4, start=0, volume=80, fade=3, loop=True)
        second = dict(first, id='e'*16, name='Other.m4a')
        (server.root/(second['id']+'.music')).write_bytes(b'other')
        data = dict(id=pid, name='test', revision=0, clips=[], movie=dict(music=second),
                    edits=dict(past=[dict(movie=dict(music=first), clips=[])], future=[]))
        Projects(home, server.root, {}).save(data)
        stored = home/pid/'Media'/(song+'-My_ song.mp3')
        assert stored.read_bytes() == (server.root/(song+'.music')).read_bytes()

        def reopen(name):
            cache = Path(tmp)/name
            cache.mkdir()
            db = Projects(home, cache, {})
            return db, db.load(pid)

        # Undo can bring back a replaced song after a restart.
        db, doc = reopen('one')
        assert doc['movie']['music'] == second and 'missingMusic' not in doc
        assert (db.cache/(song+'.music')).is_file()
        # Losing the song must not block opening or saving the project.
        (home/pid/'Media'/(second['id']+'-Other.m4a')).unlink()
        db, doc = reopen('two')
        assert doc['missingMusic'] is True
        db.save(doc)
        assert 'missingMusic' not in db.read(pid)
        # A song that was never uploaded is a real error.
        try:
            db.save(dict(db.read(pid), movie=dict(music=dict(first, id='f'*16))))
            raise AssertionError('unknown song was saved')
        except FileNotFoundError:
            pass


def check():
    photo, video, song = fixtures()
    mixing(photo, video, song)
    invalid(song)
    sample_songs(song)
    saving(song)
    print('Music volume, repeats, offsets, muted clips, sample and saved songs passed')


if __name__ == '__main__':
    try:
        check()
    except server.sp.CalledProcessError as error:
        print(error.stderr.decode(), file=sys.stderr)
        raise
