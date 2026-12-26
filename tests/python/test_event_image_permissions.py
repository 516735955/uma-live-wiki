import base64
import hashlib
import io
import json
import os
from pathlib import Path
import stat
import tempfile
import unittest
from unittest.mock import patch

from PIL import Image
from pipelines.synchronization import sync_event_images


@unittest.skipIf(os.name == 'nt', 'POSIX permissions are enforced by nginx on Linux')
class EventImagePermissions(unittest.TestCase):
    def test_recheck_distinguishes_unchanged_retained_and_missing_artwork(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'data/generated').mkdir(parents=True)
            events = [{'id': key, 'image': 'https://example.test/shared.jpg'} for key in ('a', 'b')]
            (root / 'data/generated/events-catalog.json').write_text(json.dumps({'events': events}))
            raw = io.BytesIO()
            Image.new('RGB', (40, 30), 'blue').save(raw, 'JPEG')
            with patch.object(sync_event_images, 'fetch', return_value=raw.getvalue()):
                sync_event_images.run(root)
            state = root / 'data/auto_update/event-images.json'
            with patch.object(sync_event_images, 'REFRESH_AFTER_SECONDS', 0):
                with patch.object(sync_event_images, 'fetch', return_value=None) as fetch:
                    self.assertEqual(sync_event_images.run(root)['verified'], 2)
                    self.assertEqual(fetch.call_count, 1)
                with patch.object(sync_event_images, 'fetch', side_effect=TimeoutError('slow')) as fetch:
                    self.assertEqual(sync_event_images.run(root)['retained'], 2)
                    self.assertEqual(fetch.call_count, 1)
                    saved = json.loads(state.read_text())
                    self.assertEqual(len(saved['failures']), 2)
                    (root / saved['items']['a']['hero_image_url'].lstrip('/')).unlink()
                    saved['failures'] = {}
                    state.write_text(json.dumps(saved))
                    self.assertEqual(sync_event_images.run(root, missing_only=True)['failed'], 2)

    def test_new_png_original_uses_smaller_lossless_webp(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'data/generated').mkdir(parents=True)
            (root / 'data/generated/events-catalog.json').write_text(json.dumps({'events': [
                {'id': 'png', 'image': 'https://example.test/poster.png'}
            ]}))
            source = io.BytesIO()
            Image.new('RGBA', (240, 160), (20, 40, 80, 255)).save(source, 'PNG')
            raw = source.getvalue()
            with patch.object(sync_event_images, 'fetch', return_value=raw):
                self.assertEqual(sync_event_images.run(root)['updated'], 1)
            state = json.loads((root / 'data/auto_update/event-images.json').read_text())
            item = state['items']['png']
            original = root / item['original_url'].lstrip('/')
            self.assertEqual(original.suffix, '.webp')
            self.assertEqual(item['original_storage'], 'webp-lossless')
            with Image.open(original) as image:
                self.assertEqual(image.convert('RGBA').tobytes(), Image.open(io.BytesIO(raw)).convert('RGBA').tobytes())

    def test_new_snapshot_wins_over_remote_retries_and_refreshes_same_url(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root/'data/generated').mkdir(parents=True)
            target = root/'data/auto_update/overseas/images.json'
            target.parent.mkdir(parents=True)
            url = 'https://i.ytimg.com/vi/example/hqdefault.jpg'
            (root/'data/generated/events-catalog.json').write_text(json.dumps({'events': [
                {'id': 'remote', 'image': 'https://example.test/slow.jpg'},
                {'id': 'video', 'image': url}]}))
            with patch.object(sync_event_images, 'fetch') as fetch:
                for color in ('red', 'blue'):
                    image = io.BytesIO()
                    Image.new('RGB', (40, 30), color).save(image, 'JPEG')
                    digest = hashlib.sha256(image.getvalue()).hexdigest()
                    target.write_text(json.dumps({'images': {url: {
                        'sha256': digest, 'data': base64.b64encode(image.getvalue()).decode()}}}))
                    self.assertEqual(sync_event_images.run(root, missing_only=True, limit=1)['updated'], 1)
                    state = json.loads((root/'data/auto_update/event-images.json').read_text())
                    self.assertEqual(state['items']['video']['sha256'], digest)
                fetch.assert_not_called()

    def test_publication_reuses_old_cache_and_a_partial_batch_saves_progress(self):
        with tempfile.TemporaryDirectory() as directory:
            root=Path(directory);(root/'data/generated').mkdir(parents=True)
            catalog=root/'data/generated/events-catalog.json'
            catalog.write_text(json.dumps({'events':[{'id':'one','image':'https://example.test/one.jpg'}]}))
            data=io.BytesIO();Image.new('RGB',(40,30),'blue').save(data,'JPEG')
            with patch.object(sync_event_images,'fetch',return_value=data.getvalue()) as fetch:
                sync_event_images.run(root)
                state=root/'data/auto_update/event-images.json';saved=json.loads(state.read_text())
                saved['items']['one']['checked_at']=1;state.write_text(json.dumps(saved))
                self.assertEqual(sync_event_images.run(root,missing_only=True)['updated'],0)
                self.assertEqual(fetch.call_count,1,'publication does not refetch stale-but-complete artwork')
                catalog.write_text(json.dumps({'events':[{'id':'two','image':'https://example.test/two.jpg'},
                                                        {'id':'three','image':'https://example.test/three.jpg'}]}))
                result=sync_event_images.run(root,limit=1)
                self.assertEqual(result['updated'],1);self.assertEqual(result['deferred'],1)
                self.assertIn('two',json.loads(state.read_text())['items'],'completed work is checkpointed before another batch')

    def test_new_and_existing_public_artwork_is_readable_without_refetch(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'data/generated').mkdir(parents=True)
            (root / 'data/generated/events-catalog.json').write_text(json.dumps({'events': [
                {'id': 'event', 'image': 'https://i.ytimg.com/vi/example/hqdefault.jpg'}
            ]}))
            source = io.BytesIO()
            Image.new('RGB', (40, 30), 'blue').save(source, 'JPEG')
            with patch.object(sync_event_images, 'fetch', return_value=source.getvalue()) as fetch:
                self.assertEqual(sync_event_images.run(root)['updated'], 1)
                state = json.loads((root / 'data/auto_update/event-images.json').read_text())
                images = [root / state['items']['event'][key].lstrip('/')
                          for key in ('image_url', 'hero_image_url', 'original_url')]
                for file in images:
                    self.assertEqual(stat.S_IMODE(file.stat().st_mode), 0o644)
                    file.chmod(0o600)
                self.assertEqual(sync_event_images.run(root)['updated'], 0)
                self.assertEqual(fetch.call_count, 1)
                for file in images:
                    self.assertEqual(stat.S_IMODE(file.stat().st_mode), 0o644)


if __name__ == '__main__':
    unittest.main()
