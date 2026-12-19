"""Optional macOS integration test. Run after building the Media helper."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server
from projects import Projects


def check():
    photo, movie = '1' * 16, '2' * 16
    server.run('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=320x240',
               '-frames:v', '1', '-f', 'image2', '-c:v', 'mjpeg', photo + '.input')
    server.run('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30',
               '-f', 'lavfi', '-i', 'sine=frequency=440', '-t', '1.2', '-c:v', 'libx264',
               '-c:a', 'aac', '-metadata', 'com.apple.quicktime.content.identifier=sample',
               '-movflags', 'use_metadata_tags', '-f', 'mov', movie + '.input')
    server.ingest(photo, False)
    assert server.ingest(movie, True)['contentId'] == 'sample'
    rows = [dict(id=photo, name='test.jpg')]

    def recording(folder):
        assert json.loads((folder/'request.json').read_text()) == [dict(rows[0], date='')]
        assert (folder/(photo+'.jpg')).is_file()
        (folder/(photo+'.mov')).write_bytes((server.root/(movie+'.input')).read_bytes())
        return dict(status='ok', matches={photo: dict(date='2025-01-02T03:04:05', gps=[60, 10])})

    with patch.object(server, 'photos_helper', side_effect=OSError()):
        assert server.lookup_live(rows) == dict(status='unavailable', matches={})
    with patch.object(server, 'photos_helper', side_effect=recording):
        server.items[photo]['contentId'] = 'mismatched'
        assert server.lookup_live(rows) == dict(status='partial', matches={})
        del server.items[photo]['contentId']
        paired = server.lookup_live(rows)['matches'][photo]
    assert paired['gps'] == [60, 10] and paired['date'] == '2025-01-02T03:04:05'
    assert 'live' not in server.items[photo] and len(server.items) == 3
    assert not paired['video'] and paired['live']['audio']
    def browser(folder):
        request = json.loads((folder/'request.json').read_text())
        if request['action'] == 'page':
            return dict(status='ok', matches=dict(rows=[dict(id='live')], total=1, next=1))
        asset = request['asset']
        if asset == 'blocked':
            return dict(status='denied')
        video = asset == 'video'
        src = movie if video else photo
        (folder/'media.input').write_bytes((server.root/(src+'.input')).read_bytes())
        if asset == 'live':
            (folder/'media.mov').write_bytes((server.root/(movie+'.input')).read_bytes())
        return dict(status='ok', matches=dict(name='item', video=video, date='2026-07-07T10:00:00',
                    gps=[62, 9], live=not video, recording=asset == 'live'))

    with patch.object(server, 'photos_helper', side_effect=browser):
        assert server.browse_photos(dict(action='page'))['rows'] == [dict(id='live')]
        assert server.browse_photos(dict(action='import', asset='blocked')) == dict(status='denied')
        assert server.browse_photos(dict(action='import', asset='video'))['source']['video']
        fallback = server.browse_photos(dict(action='import', asset='offline'))
        assert fallback['missingRecording'] and 'live' not in fallback['source']
        direct = server.browse_photos(dict(action='import', asset='live'))['source']
        assert direct['gps'] == [62, 9] and direct['live'] == paired['live']
        assert direct['date'] == '2026-07-07T10:00:00'
        paired = direct
    clip = dict(id=paired['id'], name='test.jpg', length=7, motion='live')
    pid = '3' * 16
    library = Projects(server.root/'projects', server.root, server.items)
    doc = dict(id=pid, name='test', revision=0, clips=[clip], movie={})
    library.save(doc)
    # Delete and reopen before undoing, so both files must survive in the archive.
    doc.update(revision=1, clips=[], edits=dict(past=[dict(clips=[clip])]))
    library.save(doc)
    with tempfile.TemporaryDirectory() as folder:
        server.root = Path(folder)
        server.items.clear()
        reopened = Projects(library.home, server.root, server.items)
        saved = reopened.load(pid)
        assert saved['archive'][0]['live'] == paired['live']
        saved.update(clips=[clip], edits={})
        reopened.save(saved)
        assert reopened.load(pid)['clips'][0]['motion'] == 'live'
        server.run('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=black@0:s=2x2,format=rgba',
                   '-frames:v', '1', paired['id'] + '.png')
        for preview, width in [(True, 1280), (False, 1920)]:
            output = server.render([dict(clip, seconds=7)], preview)
            streams = json.loads(server.run('ffprobe', '-v', 'error', '-show_streams',
                                            '-of', 'json', output))['streams']
            assert streams[0]['width'] == width
            assert abs(float(streams[0]['duration']) - 1.2) < 0.06
            samples = server.run('ffmpeg', '-v', 'error', '-i', output, '-f', 's16le', '-')
            assert any(samples), 'lost the audio'
            frames = server.run('ffmpeg', '-v', 'error', '-i', output, '-vf', 'scale=32:24',
                                '-pix_fmt', 'gray', '-f', 'rawvideo', '-')
            assert frames[:768] != frames[-768:], 'still photo used instead of movie'
    print('Live Photo archive, reopen, moving frames and sound passed at 720p and 1080p')


if __name__ == '__main__':
    try:
        check()
    except subprocess.CalledProcessError as error:
        print(error.stderr.decode(), file=sys.stderr)
        raise
