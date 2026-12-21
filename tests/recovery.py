"""Cold restart checks with no Photos library, original files or network required."""
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server
from projects import Conflict, Projects, atomic, preview_size


def recovery(copy):
    with tempfile.TemporaryDirectory() as tmp:
        base = Path(tmp)
        pid = '2'*16
        home = base/'Projects'
        folder = home/pid

        def restart(n):
            cache = base/str(n)
            cache.mkdir()
            return Projects(home, cache, {})

        def prepare(db, n):
            i = str(n)*16
            source = dict(id=i, date='2026-01-02T00:00:00', video=False, gps=[60, 10])
            if copy:
                (db.cache/(i+'.input')).write_bytes(b'original')
                (db.cache/(i+'.mov')).write_bytes(b'live')
                source['live'] = dict(duration=2, audio=True)
            else:
                source['photosId'] = 'asset'+str(n)
            (db.cache/(i+'.jpg')).write_bytes(b'preview')
            db.items[i] = source
            return dict(asset='asset'+str(n), name='same.jpg', source=source)

        db = restart(1)
        shots = [dict(id='asset'+str(i),decision=d) for i,d in enumerate(['skip','keep','keep','route'])]
        draft = dict(shots=shots, copy=copy, allLocations=True, prepared=[prepare(db,1)])
        data = dict(id=pid, name='test', revision=0, clips=[], movie={}, review=draft)
        db.save(data)
        db = restart(2)
        loaded = db.load(pid)
        assert not loaded['clips'] and loaded['review']==draft
        assert (db.cache/('1'*16+'.jpg')).read_bytes()==b'preview'
        loaded['review']['prepared'].append(prepare(db,2))
        db.save(loaded)
        db = restart(3)
        final = db.load(pid)
        final['clips'] = [dict(id=r['source']['id'],name=r['name']) for r in final.pop('review')['prepared']]
        final['movie']['routeFixes'] = [dict(date='2026-01-01T00:00:00',gps=[60,9])]

        def interrupt(path, write):
            if path.name=='project.json':
                raise OSError('simulated interruption before manifest replacement')
            atomic(path,write)

        with patch('projects.atomic',side_effect=interrupt):
            try:
                db.save(final)
                raise AssertionError('expected failed save')
            except OSError:
                pass
        db = restart(4)
        paused = db.load(pid)
        assert paused['review']['shots']==shots and not paused['clips']
        assert len(paused['review']['prepared'])==2
        db.save(final)
        try:
            db.save(final)
            raise AssertionError('lost response allowed duplicate commit')
        except Conflict:
            pass
        db = restart(5)
        doc = db.load(pid)
        assert len(doc['clips'])==2 and 'review' not in doc
        assert doc['movie']==final['movie'] and not (folder/'.import').exists()
        assert len(list((folder/'Media').iterdir()))==(4 if copy else 0)
        if copy:
            assert (db.cache/('1'*16+'.mov')).read_bytes()==b'live'
        else:
            assert doc['clips'][0]['photosId']=='asset1'

        # A missing staging file must never make the rest of the project unreadable.
        doc['review'] = dict(shots=shots,copy=copy,prepared=[prepare(db,3)])
        db.save(doc)
        (folder/'.import'/('3'*16+'.jpg')).unlink()
        db = restart(6)
        retry = db.load(pid)
        assert retry['review']['prepared']==[] and retry['review']['shots']==shots
        del retry['review']
        db.save(retry)
        assert not (folder/'.import').exists() and len(db.load(pid)['clips'])==2


def missing_previews():
    """Open without previews, recreate them, and keep requiring copied originals."""
    with tempfile.TemporaryDirectory() as tmp, patch.object(server, 'root', Path(tmp)):
        base = Path(tmp)
        home, pid = base/'Projects', '4'*16
        linked, video, photo = ('5'*16, '6'*16, '7'*16)
        for name, size in (('small', '320x180'), ('large', '1280x720')):
            server.run('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', f'color=blue:s={size}',
                       '-frames:v', '1', name+'.jpg')
        server.run('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=320x180:r=30:d=0.5',
                   '-c:v', 'libx264', 'movie.mov')
        items = {linked: dict(id=linked, video=False, date='', photosId='asset'),
                 video: dict(id=video, video=True, date='', duration=.5),
                 photo: dict(id=photo, video=False, date='', convertedOnly=True)}
        for i in items:
            (base/(i+'.jpg')).write_bytes((base/'small.jpg').read_bytes())
        (base/(video+'.input')).write_bytes((base/'movie.mov').read_bytes())
        rows = [dict(id=i, name='test.mov' if i == video else 'test.jpg') for i in items]
        db = Projects(home, base, items, server.rebuild_preview)
        db.save(dict(id=pid, name='test', revision=0, clips=rows, movie={}))
        folder = home/pid
        manifest = (folder/'project.json').read_bytes()

        def restart(name):
            cache = base/name
            cache.mkdir()
            # The renderer runs in the same session folder as the project cache.
            server.root = cache
            return Projects(home, cache, {}, server.rebuild_preview)

        for preview in (folder/'Previews').iterdir():
            preview.unlink()
        (folder/'Previews').rmdir()
        db = restart('second')
        doc = db.load(pid)
        assert len(doc['clips']) == 3 and doc['missingPreviews'] == 1
        assert (folder/'project.json').read_bytes() == manifest
        assert preview_size(db.cache/(linked+'.jpg')) == 64
        assert preview_size(db.cache/(video+'.jpg')) == 1280
        assert (db.cache/(photo+'.jpg')).read_bytes() == (base/'small.jpg').read_bytes()
        # Photos replaces the placeholder, and the next save keeps every preview.
        assert db.upgrade(pid, {linked: ('asset', base/'large.jpg')}) == [linked]
        db.save(doc)
        db = restart('third')
        doc = db.load(pid)
        assert 'missingPreviews' not in doc and 'missingPreviews' not in db.read(pid)
        assert preview_size(db.cache/(linked+'.jpg')) == 1280
        # Without its original, a copied clip cannot be exported.
        next((folder/'Media').glob(video+'*')).unlink()
        (folder/'Previews'/(video+'.jpg')).unlink()
        try:
            restart('fourth').load(pid)
            raise AssertionError('missing original went unnoticed')
        except FileNotFoundError:
            pass


def damaged_projects():
    """Offer the previous version only when the current project file is broken."""
    with tempfile.TemporaryDirectory() as tmp:
        home, pid = Path(tmp)/'Projects', '8'*16
        db = Projects(home, Path(tmp), {})
        doc = dict(id=pid, name='first', clips=[], movie=dict(seconds=3))
        db.save(dict(doc, revision=0))
        db.save(dict(doc, revision=1, name='second'))
        path, previous = home/pid/'project.json', home/pid/'previous.json'
        good = path.read_text()

        def refuses(error):
            before = {p.name: p.read_bytes() for p in (home/pid).iterdir() if p.is_file()}
            try:
                db.restore(pid)
                raise AssertionError('restore should have been refused')
            except error:
                assert {p.name: p.read_bytes() for p in (home/pid).iterdir() if p.is_file()} == before

        refuses(Conflict)
        assert 'damaged' not in db.list()[0]
        # A newer format is not damage, so an older version must not replace it.
        path.write_text(good.replace('"version": 1', '"version": 2'))
        assert db.list() == []
        refuses(Conflict)
        for revision, broken in enumerate([good[:40], '', '[]', '{"version": 1}', None]):
            backup = previous.read_bytes()
            path.unlink()
            if broken is not None:
                path.write_text(broken)
            row, = db.list()
            assert row['damaged'] == 'restorable' and row['name'] == 'first'
            kept = len(list((home/pid).glob('damaged-*.json')))
            db.restore(pid)
            restored = db.load(pid)
            assert restored['name'] == 'first' and restored['revision'] == 3
            assert previous.read_bytes() == backup and 'damaged' not in db.list()[0]
            copies = [p.read_text() for p in (home/pid).glob('damaged-*.json')]
            assert len(copies) == kept+(broken is not None) and (broken is None or broken in copies)
        # A tab still holding the lost revision cannot overwrite the restored one.
        try:
            db.save(dict(doc, revision=2))
            raise AssertionError('stale tab replaced the restored project')
        except Conflict:
            pass
        path.write_text('{')
        previous.write_text('{')
        assert db.list()[0]['damaged'] == 'lost'
        refuses(FileNotFoundError)


damaged_projects()
missing_previews()
for mode in (False, True):
    recovery(mode)
print('Damaged projects return to their previous version without losing the broken file')
print('Missing previews return from copied media or a Photos placeholder')
print('Cold import recovery, failed commits and stale retries passed for links and copied Live Photos')
