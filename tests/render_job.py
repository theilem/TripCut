"""Check export progress, cancellation, cleanup, failed requests and early detection of missing originals."""
from pathlib import Path
import http.client
import os
import shutil
import signal
import subprocess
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


def requests():
    listener = server.ThreadingHTTPServer(('127.0.0.1', 0), server.Handler)
    threading.Thread(target=listener.serve_forever, daemon=True).start()

    def post(op, body=b'', job=None, length=None):
        connection = http.client.HTTPConnection('127.0.0.1', listener.server_port, timeout=20)
        headers = {'X-Trip': '1', **({'X-Trip-Job': job} if job else {}), **({'Content-Length': length} if length else {})}
        connection.request('POST', server.token+op, body, headers)
        if length:
            connection.sock.shutdown(1)
        status = connection.getresponse().status
        connection.close()
        return status

    # Every failure gets an answer, also when a program reports no message.
    with patch.object(server.library, 'list', side_effect=subprocess.TimeoutExpired('ffprobe', 1)):
        assert post('projects') == 422
    # Unreadable and interrupted files leave nothing behind.
    before = set(server.root.iterdir())
    for op in ('photo', 'video', 'music'):
        assert post(op, b'not media') == 422
        assert post(op, b'cut short', length='1000') == 422
    assert set(server.root.iterdir()) == before

    # Tabs drawing the same clip keep their own maps until each is done.
    photo, one, two = 'a'*16, '1'*16, '2'*16
    assert post('overlay/'+photo, b'one', one) == post('overlay/'+photo, b'two', two) == 200
    assert (server.root/f'{one}-{photo}.png').read_bytes() == b'one'
    assert post('render-cancel', job=one) == 200
    assert set(server.root.iterdir())-before == {server.root/f'{two}-{photo}.png'}
    # An upload that arrives after cancelling is dropped too.
    assert post('incoming/'+photo, b'late', one) == 409
    assert post('render-cancel', job=two) == 200
    assert set(server.root.iterdir()) == before
    listener.shutdown()
    listener.server_close()


def shutdown():
    # Closing the Terminal window must not leave the session's media behind.
    for name in (signal.SIGTERM, signal.SIGHUP, signal.SIGINT):
        code = ('import signal,sys; signal.signal(signal.SIGINT, signal.default_int_handler); '
                'signal.signal(signal.SIGHUP, signal.SIG_DFL); sys.path.insert(0, sys.argv[1]); import server; '
                'server.PORT=0; print(server.root, flush=True); server.launch()')
        with subprocess.Popen([sys.executable, '-B', '-c', code, str(Path(server.__file__).parent)],
                              stdout=subprocess.PIPE, text=True, env={**os.environ, 'TRIPCUT_TEST': '1'}) as process:
            folder = Path(process.stdout.readline().strip())
            assert folder.is_dir() and process.stdout.readline().startswith('Open')
            time.sleep(.2)
            process.send_signal(name)
            process.wait(10)
            assert not folder.exists(), name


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

    # Cancelling stops FFmpeg promptly and removes its partial files and drawings.
    job = server.render_jobs.get('b'*16)
    shutil.copyfile(server.root/(photo+'.png'), server.root/(job.layers+photo+'.png'))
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

    # Only the last two exports stay available.
    names = [server.render([dict(clip, seconds=.5)]) for _ in range(3)]
    assert set(server.root.iterdir())-before == {server.root/name for name in names[1:]}
    requests()
    shutdown()
    print('Render progress, cancellation, cleanup, failed requests, shutdown and missing originals passed')


if __name__ == '__main__':
    check()
