"""Check export progress, cancellation, cleanup and early detection of missing originals."""
from pathlib import Path
import sys
import threading
import time
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server


def wait_for(condition):
    limit = time.time()+20
    while not condition():
        assert time.time() < limit, 'timed out'
        time.sleep(.01)


def check():
    photo = 'a'*16
    server.run('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'testsrc2=s=1920x1080', '-frames:v', '1', photo+'.jpg')
    server.run('ffmpeg', '-v', 'error', '-f', 'lavfi', '-i', 'color=black@0:s=2x2,format=rgba', '-frames:v', '1', photo+'.png')
    server.items[photo] = dict(id=photo, video=False)
    before = set(server.root.iterdir())
    clip = dict(id=photo, seconds=2)

    # Progress only moves forward and covers every clip.
    job = server.RenderJob(server.root)
    result, seen = [], []
    worker = threading.Thread(target=lambda: result.append(server.render([clip, clip], True, job)))
    worker.start()
    while worker.is_alive():
        seen.append(job.status())
        time.sleep(.005)
    worker.join()
    encoding = [s['done'] for s in seen if s['phase'] == 'encode']
    assert encoding == sorted(encoding) and all(s['total'] == 4 for s in seen if s['phase'] == 'encode')
    assert any(0 < done < 4 for done in encoding), encoding
    assert set(server.root.iterdir())-before == {server.root/result[0]}
    (server.root/result[0]).unlink()

    # Cancelling stops FFmpeg promptly and removes its partial files.
    job = server.render_jobs.get('b'*16)
    errors = []

    def cancelled_render():
        try:
            server.render([dict(clip, seconds=120)]*3, False, job)
        except server.Cancelled as error:
            errors.append(error)

    worker = threading.Thread(target=cancelled_render)
    worker.start()
    wait_for(lambda: job.status()['done'] > 0)
    process = job.process
    server.render_jobs.get('b'*16).cancel()
    worker.join(5)
    assert not worker.is_alive() and errors and process.poll() is not None
    assert set(server.root.iterdir()) == before

    # A cancellation can overtake the request that starts the render.
    server.render_jobs.get('c'*16).cancel()
    try:
        server.render([clip], True, server.render_jobs.get('c'*16))
        raise AssertionError('late render ignored its cancellation')
    except server.Cancelled:
        pass

    # Failures keep FFmpeg's message and leave nothing behind.
    (server.root/(photo+'.png')).rename(server.root/'overlay')
    try:
        server.render([clip], True)
        raise AssertionError('missing overlay went unnoticed')
    except server.sp.CalledProcessError as error:
        assert (photo+'.png').encode() in error.stderr
    (server.root/'overlay').rename(server.root/(photo+'.png'))
    assert set(server.root.iterdir()) == before

    # Missing originals stop an export before any drawing or encoding.
    linked = 'd'*16
    server.items[linked] = dict(id=linked, video=False, photosId='gone')
    job = server.RenderJob(server.root)
    with patch.object(server, 'photos_helper', return_value=dict(status='missing')):
        try:
            server.prepare_sources([clip, dict(id=linked)], False, job)
            raise AssertionError('missing original went unnoticed')
        except server.PhotosUnavailable:
            assert job.status() == dict(phase='sources', done=1, total=2)
        server.prepare_sources([dict(id=linked)], True, job)
    print('Render progress, cancellation, cleanup and missing originals passed')


if __name__ == '__main__':
    check()
