"""Simulate PhotoKit with local fixtures. Never request library access."""
import json
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server
from projects import Conflict, Projects


def check():
    for raw, offset in [('2026-05-01T10:00:00+0200',''), ('2026:05:01 13:30:00','+05:30'),
                        ('2026-05-01T08:00:00.000000Z','')]:
        info = dict(date=raw, offset=offset)
        server.capture_time(info)
        assert info['capturedAt'] == '2026-05-01T08:00:00Z'
    # A saved time and place is looked up, never an identifier.
    row = dict(id='test', date='2026-08-03T11:00:00', gps=[45.9, 6.1], thumbnail='AA')
    query = dict(action='moment', time=1785747600, place=[45.9, 6.1])
    with patch.object(server, 'photos_helper', return_value=dict(status='ok', matches=dict(rows=[row]))) as helper:
        assert server.browse_photos(query) == dict(status='ok', action='moment', rows=[row])
        helper.reset_mock()
        for bad in [dict(place=[91, 0]), dict(place=[1]), dict(time='x'), dict(time=float('nan'))]:
            try:
                server.browse_photos(dict(query, **bad))
                raise AssertionError(f'Accepted {bad}')
            except ValueError:
                pass
        helper.assert_not_called()
    requests = []
    server.run('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=64x48',
               '-frames:v', '1', 'poster.jpg')
    server.run('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=blue:s=640x480',
               '-frames:v', '1', 'original.jpg')
    server.run('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=320x240:r=30',
               '-t', '1', '-c:v', 'libx264', 'video.mov')
    poster, original, video = [(server.root/name).read_bytes() for name in ('poster.jpg', 'original.jpg', 'video.mov')]
    fix = dict(date='2026-05-01T10:00:00', capturedAt='2026-05-01T08:00:00Z', gps=[60, 10])

    def helper(work):
        req = json.loads((work/'request.json').read_text())
        requests.append(req.get('kind', req['action']))
        if req['action'] == 'import':
            (work/'media.input').write_bytes(original)
            return dict(status='ok', matches=dict(fix, video=False, live=False, name='test.jpg'))
        if req['action'] == 'upgrade':
            assert req['assets'] == ['photo', 'video']
            (work/'0.jpg').write_bytes(original)
            return dict(status='ok', matches={'0': {}})
        if req['action'] == 'review':
            return dict(status='ok', matches={'0': fix, '1': dict(date='', live=True)})
        if req['action'] == 'contact':
            return dict(status='ok', matches={'0': dict(thumbnail='small')})
        if req['action'] == 'metadata':
            return dict(status='ok', matches={'0': fix, '1': {'date': ''}})
        if req['action'] == 'link':
            rows = {}
            for n, asset in enumerate(req['assets']):
                (work/f'{n}.jpg').write_bytes(poster)
                rows[str(n)] = dict(fix, video=asset == 'video', name=asset, linkedLive=asset == 'live', duration=1)
            return dict(status='ok', matches=rows)
        assert req['action'] == 'resolve'
        kind = req['kind']
        path = 'media.mov' if kind in ('live', 'proxy') else 'media.input'
        (work/path).write_bytes(original if kind == 'photo' else video)
        return dict(status='ok')

    with patch.object(server, 'photos_helper', side_effect=helper):
        candidates = server.browse_photos(dict(action='review', assets=['a','b','missing']))['rows']
        assert candidates == [dict(fix,id='a'), dict(id='b',date='',live=True)]
        images = server.browse_photos(dict(action='contact', assets=['a']))['rows']
        assert images == [dict(id='a',thumbnail='small')]
        assert requests == ['review','contact'] and not server.items
        for kind in ('proxy', 'live'):
            movie_file = server.review_motion(dict(asset='sample', kind=kind))['file']
            assert movie_file.endswith('.preview.mp4') and (server.root/movie_file).stat().st_size
        assert requests[-2:] == ['proxy','live'] and not server.items
        with patch.object(server,'ingest',return_value=dict(date='other',gps=[0,0])):
            copied = server.browse_photos(dict(action='import',asset='copy',reviewed=True))
            assert copied['source'] == fix
        requests.clear()
        fixes = server.browse_photos(dict(action='metadata', assets=['a','b']))['rows']
        assert fixes == [fix] and not server.items
        rows = server.browse_photos(dict(action='link', assets=['photo','video','live']))['rows']
        assert requests == ['metadata', 'link']
        clips = [dict(id=r['source']['id'], name=r['name']) for r in rows]
        photo, movie, live = [c['id'] for c in clips]
        pid = '9'*16
        home = server.root/'projects'
        doc = dict(id=pid, name='test', revision=0, clips=clips, movie=dict(routeFixes=fixes))
        clips[0]['omitGPS'] = True
        clips[0].update(captureZone='Asia/Tokyo', captureOverride='2026-04-30T14:00:00.000Z')
        clips[1]['mapLocation'] = 'estimate'
        clips[2]['mapLocation'] = [61, 11]
        draft = dict(shots=candidates, current='b', filter='all', copy=False, allLocations=True, tails=True)
        doc['review'] = draft
        Projects(home, server.root, server.items).save(doc)
        assert not list((home/pid/'Media').iterdir())
        with tempfile.TemporaryDirectory() as folder, patch.object(server, 'root', Path(folder)):
            server.items.clear()
            library = Projects(home, server.root, server.items)
            saved = library.load(pid)
            assert saved['movie']['routeFixes'] == fixes and saved['review'] == draft
            assert saved['clips'][0]['gps'] is None and server.items[photo]['gps'] is None
            assert saved['clips'][0]['captureZone'] == 'Asia/Tokyo'
            assert saved['clips'][0]['captureOverride'] == clips[0]['captureOverride']
            assert server.items[photo]['capturedAt'] == fix['capturedAt']
            assert saved['clips'][1]['gps'] == fix['gps']
            assert saved['clips'][1]['mapLocation'] == 'estimate'
            assert saved['clips'][2]['mapLocation'] == [61, 11]
            assert server.items[live]['gps'] == fix['gps']
            del doc['review']
            assert server.items[live]['linkedLive']
            assert requests == ['metadata','link']
            server.run('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=black@0:s=2x2,format=rgba',
                       '-frames:v', '1', photo+'.png')
            def pixel(preview):
                file = server.render([dict(id=photo, seconds=0.5)], preview)
                return server.run('ffmpeg','-v','error','-i',file,'-frames:v','1','-vf','scale=1:1',
                                  '-pix_fmt','rgb24','-f','rawvideo','-')
            assert pixel(True)[0] > 120
            assert requests == ['metadata', 'link']
            with patch.object(server, 'photos_helper', return_value=dict(status='missing')):
                try:
                    pixel(False)
                    raise AssertionError('export used a poster in place of a missing original')
                except server.PhotosUnavailable:
                    pass
            if (server.base/'Media').is_file():
                assert pixel(False)[2] > 120
                assert requests.pop() == 'photo'
            assert server.video_source(movie,True) == movie+'.proxy.mov'
            server.video_source(movie,True)
            server.video_source(movie,False)
            server.resolve_photos(live,'live')
            assert requests == ['metadata','link','proxy','video','live']
            assert server.items[live]['live']['duration'] == 1
            doc['revision'] = 1
            library.save(doc)
            assert 'review' not in library.read(pid)
            assert not list((home/pid/'Media').iterdir())
            assert (server.root/(photo+'.jpg')).read_bytes() == poster
            # Repair a legacy project without edits, then save and reopen from a cold cache.
            manifest = (home/pid/'project.json').read_bytes()
            request = dict(project=pid, ids=[photo, movie])
            with patch.object(server, 'library', library):
                with patch.object(server, 'photos_helper', return_value=dict(status='denied')):
                    assert server.upgrade_previews(request) == []
                    assert (server.root/(photo+'.jpg')).read_bytes() == poster
                assert server.upgrade_previews(request) == [photo]
                assert server.upgrade_previews(request) == []
                assert (home/pid/'project.json').read_bytes() == manifest
                assert (server.root/(photo+'.jpg')).read_bytes() == original
                smaller = server.root/(movie+'.jpg')
                assert library.upgrade(pid, {photo: ('photo', smaller)}) == []
                doc['revision'] = 2
                library.save(doc)
                with tempfile.TemporaryDirectory() as fresh:
                    Projects(home, Path(fresh), {}).load(pid)
                    assert (Path(fresh)/(photo+'.jpg')).read_bytes() == original
                    assert (Path(fresh)/(movie+'.jpg')).read_bytes() == poster
            for invalid in ['../bad', '0'*16]:
                try:
                    library.trash(invalid, 3, lambda p: None)
                    raise AssertionError('invalid project')
                except (ValueError, FileNotFoundError):
                    pass
            try:
                library.trash(pid, 2, lambda p: None)
                raise AssertionError('stale deletion')
            except Conflict:
                pass
            library.trash(pid, 3, lambda p: p.rename(home/'trash'))
            assert library.list() == [] and (home/'trash'/'project.json').exists()
            try:
                library.save(dict(doc,revision=3))
                raise AssertionError('stale save revived project')
            except Conflict:
                assert not (home/pid).exists()
    print('Legacy preview upgrades, failed downloads, autosave and cold reopening passed')
    print('GPS-only reads, linked project reopening, media cache and export checks passed')


if __name__ == '__main__':
    check()
