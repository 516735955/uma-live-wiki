import hashlib
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import publish_snapshot
import receive_snapshot


class PublishSnapshotTests(unittest.TestCase):
    def test_feed_time_never_replaces_a_confirmed_premiere(self):
        from events_pipeline import program_discovery as discovery
        item = {'id': 'abcde123456', 'channel_id': 'channel'}
        previous = {'video_id': item['id'], 'date': '2026-12-12'}
        feed = {'id': item['id'], 'release_timestamp': 100, 'title': 'Live', 'description': ''}
        with patch.dict(discovery._CHANNEL_FEEDS, {'channel': b'present'}), \
             patch.object(discovery, 'public_official_feed_metadata', return_value=feed):
            result = discovery.video_observation(item, previous)
            self.assertNotIn('release_timestamp', result)
            self.assertEqual(result['release_date'], previous['date'])

    def test_only_verified_new_inputs_are_queued_and_bad_bodies_retry(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            runner = root / 'runner.json'
            cache = root / 'overseas'
            cache.mkdir()
            stale = cache / 'programs.json'
            stale.write_text('retained')
            sheet = b'2027-01-01,Concert,,\n,,M1. Test,A\n'
            programs = b'{"programs":[{"id":"new","date":"2027-01-01"}]}'
            entries = {name: {'checked_at': 100, 'file': file, 'bytes': len(data),
                              'sha256': hashlib.sha256(data).hexdigest()}
                       for name, file, data in [('programs', 'programs.json', programs),
                                                ('setlists', 'setlists.csv', sheet)]}
            def response(url, *args, **kwargs):
                return sheet if 'setlists' in url else b'bad'
            with patch.object(receive_snapshot, 'discover', return_value=('a'*40, entries)), \
                 patch.object(receive_snapshot, 'get', side_effect=response):
                receive_snapshot.refresh(runner, now=100)
                state = json.loads(runner.read_text())
                self.assertEqual(state['pending_dependencies'], ['setlists'])
                self.assertEqual(stale.read_text(), 'retained')
                self.assertIn('programs', state['overseas']['failures'])
            with patch.object(receive_snapshot, 'discover', return_value=('a'*40, entries)), \
                 patch.object(receive_snapshot, 'get', return_value=programs) as get:
                receive_snapshot.refresh(runner, now=160)
                receive_snapshot.refresh(runner, now=220)
                self.assertEqual(get.call_count, 1)
                self.assertEqual(stale.read_bytes(), programs)
                self.assertEqual(json.loads(runner.read_text())['pending_dependencies'], ['programs', 'setlists'])

    def test_first_publish_and_failure_preserve_previous_file(self):
        with tempfile.TemporaryDirectory() as temp:
            root = Path(temp)
            bare = root / "remote.git"
            subprocess.run(["git", "init", "--bare", "-q", str(bare)], check=True)
            checkout = root / "checkout"
            subprocess.run(["git", "clone", "-q", str(bare), str(checkout)], check=True)
            subprocess.run(["git", "-C", str(checkout), "config", "user.name", "test"], check=True)
            subprocess.run(["git", "-C", str(checkout), "config", "user.email", "test@example.invalid"], check=True)
            candidate = root / "setlists.csv"
            csv = "2027-01-01,Test,,\n,,M1. Test,A\n"
            candidate.write_bytes(csv.encode())
            old_root = publish_snapshot.ROOT
            publish_snapshot.ROOT = checkout
            try:
                self.assertEqual(publish_snapshot.publish(root, [("setlists", candidate)]), [])
                first, _ = publish_snapshot.head()
                self.assertEqual(publish_snapshot.publish(root, [("setlists", candidate)]), [])
                self.assertEqual(publish_snapshot.head()[0], first)
                candidate.unlink()
                self.assertEqual(publish_snapshot.publish(root, [("setlists", candidate)]), ['setlists'])
                publish_snapshot.restore(root, ['setlists'])
                self.assertEqual(candidate.read_bytes(), csv.encode())
            finally:
                publish_snapshot.ROOT = old_root
            subprocess.run(["git", "-C", str(checkout), "fetch", "-q", "origin", "data-sync"], check=True)
            subprocess.run(["git", "-C", str(checkout), "checkout", "-q", "FETCH_HEAD"], check=True)
            self.assertEqual((checkout / "setlists.csv").read_bytes(), csv.encode())
            manifest = json.loads((checkout / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(manifest["sources"]["setlists"]["error"], "collector did not produce a file")
            self.assertEqual(manifest["sources"]["setlists"]["bytes"], len(csv.encode()))


if __name__ == "__main__":
    unittest.main()
