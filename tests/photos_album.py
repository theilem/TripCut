"""Exercise the album endpoint with a fake helper. Never open the Photos library."""
import json
from pathlib import Path
import sys
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server


def check():
    ids = [f'test-{i}' for i in range(600)]
    request = dict(title='  München  ', assets=ids)
    with patch.object(server, 'photos_helper') as helper:
        for bad in [{}, dict(title=' ', assets=ids), dict(title='Test', assets=[]),
                    dict(title='Test', assets=['a', 'a']), dict(title='Test', assets=[None])]:
            assert server.create_album(bad)['status'] == 'invalid'
        try:
            server.browse_photos(dict(request, action='createAlbum'))
            raise AssertionError('Browse must not create albums')
        except ValueError:
            pass
        helper.assert_not_called()

        def create(work):
            data = json.loads((work/'request.json').read_text())
            assert data == dict(action='createAlbum', albumTitle='München', assets=ids)
            return dict(status='ok', matches=dict(count=len(ids)))

        helper.side_effect = create
        assert server.create_album(request) == dict(status='ok')
        helper.assert_called_once()
        helper.side_effect = None
        for status in ['denied', 'missing', 'failed']:
            helper.return_value = dict(status=status)
            assert server.create_album(request) == dict(status=status)
        helper.return_value = dict(status='ok', matches=dict(count=1))
        assert server.create_album(request) == dict(status='unknown')
        assert not server.items
    print('Album validation, review order and single-request creation passed with a simulated helper')


if __name__ == '__main__':
    check()
