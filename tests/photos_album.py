"""Exercise the album endpoint with a fake helper. Never open the Photos library."""
import json
from pathlib import Path
import re
import subprocess
import sys
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server


# Deliberately narrow source guard. Review any change to the transaction against
# AGENTS.md before updating this allowlist. No PhotoKit calls run in this test.
ALBUM_WRITE = """
    try PHPhotoLibrary.shared().performChangesAndWait {
        for (name, items) in albums {
            let album = PHAssetCollectionChangeRequest.creationRequestForAssetCollection(withTitle: name)
            album.addAssets(items as NSArray)
        }
    }
"""
WRITE_API = re.compile(r'\b(?:performChanges(?:AndWait)?|PH\w*(?:Change|Creation)Request|addAssets)\b')


def check_write_policy():
    root = Path(__file__).resolve().parents[1]
    if (root/'.git').exists():
        names = subprocess.check_output(
            ['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', '*.swift'],
            cwd=root
        ).decode().split('\0')
        sources = [root/name for name in names if name]
    else:
        # The pre-push hook checks a git archive of the commit.
        sources = list(root.rglob('*.swift'))
    browser = root/'PhotosBrowser.swift'
    assert browser in sources
    for path in sources:
        source = ' '.join(path.read_text().split())
        if path == browser:
            allowed = ' '.join(ALBUM_WRITE.split())
            assert source.count(allowed) == 1, 'Review changes to the new-album transaction'
            source = source.replace(allowed, '')
            assert source.count('createAlbum') == 3
            assert 'if action == "createAlbum" { createAlbum() }' in source
        match = WRITE_API.search(source)
        assert not match, f'Unexpected Photos write API in {path.name}: {match.group()}'


def check():
    ids = [f'test-{i}' for i in range(600)]
    request = dict(title='  München  ', assets=ids)
    with patch.object(server, 'photos_helper') as helper:
        for bad in [{}, dict(title=' ', assets=ids), dict(title='Test', assets=[]),
                    dict(title='Test', assets=['a', 'a']), dict(title='Test', assets=[None])]:
            assert server.create_album(bad)['status'] == 'invalid'
        pair = dict(title='Munich', picks=['a','b'], skipped=['c'])
        for bad in [dict(pair, picks=[]), dict(pair, skipped=[]), dict(pair, skipped=['b']),
                    dict(pair, skipped=['c','c']), dict(pair, assets=ids), dict(request, skipped=['c'])]:
            assert server.create_album(bad)['status'] == 'invalid'
        for action in ['createAlbum', 'addAssets', 'deleteAssets', 'deleteAlbums', 'editMetadata']:
            try:
                server.browse_photos(dict(request, action=action))
                raise AssertionError(f'Browse must reject {action}')
            except ValueError:
                pass
        helper.assert_not_called()

        def create(work):
            data = json.loads((work/'request.json').read_text())
            assert data == dict(action='createAlbum', albumTitle='München', assets=ids)
            return dict(status='ok', matches=dict(count=len(ids)))

        helper.side_effect = create
        # Even with an existing album ID supplied, only a new album can be targeted.
        assert server.create_album(dict(request, album='existing', action='addAssets')) == dict(status='ok')
        helper.assert_called_once()
        def create_pair(work):
            data = json.loads((work/'request.json').read_text())
            assert data == dict(action='createAlbum', albumTitle='Munich', picks=['a','b'], skipped=['c'])
            return dict(status='ok', matches=dict(count=3))

        helper.reset_mock()
        helper.side_effect = create_pair
        assert server.create_album(pair) == dict(status='ok')
        helper.assert_called_once()
        helper.side_effect = None
        titles = ['München', 'München (2)']
        helper.return_value = dict(status='ok', matches=dict(titles=titles))
        assert server.browse_photos(dict(action='albumTitles')) == dict(status='ok', titles=titles)
        helper.reset_mock()
        helper.return_value = dict(status='duplicate', matches=dict(titles=titles))
        assert server.create_album(request) == dict(status='duplicate', titles=titles)
        helper.assert_called_once()  # Never retry with a different name without confirmation.
        for status in ['denied', 'missing', 'failed']:
            helper.return_value = dict(status=status)
            assert server.create_album(request) == dict(status=status)
        helper.return_value = dict(status='ok', matches=dict(count=1))
        assert server.create_album(request) == dict(status='unknown')
        assert not server.items
    print('Album validation, review order and single-request creation passed with a simulated helper')


if __name__ == '__main__':
    check_write_policy()
    check()
