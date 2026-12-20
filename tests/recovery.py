"""Cold restart checks with no Photos library, original files or network required."""
from pathlib import Path
import sys
import tempfile
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from projects import Conflict, Projects, atomic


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


for mode in (False, True):
    recovery(mode)
print('Cold import recovery, failed commits and stale retries passed for links and copied Live Photos')
