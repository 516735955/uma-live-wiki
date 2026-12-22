import hashlib
import json
import subprocess
import tempfile
import threading
import unittest
from urllib.error import HTTPError
from pathlib import Path
from unittest.mock import patch

from pipelines.synchronization import publish_snapshot
from pipelines.synchronization import receive_snapshot


class PublishSnapshotTests(unittest.TestCase):
    def test_recovery_records_only_public_metadata_and_waits_for_the_manifest(self):
        state = {'manifest': {name: {'checked_at': 100000} for name in receive_snapshot.SOURCES}}
        with patch.object(receive_snapshot.request, 'urlopen') as send:
            response = send.return_value.__enter__.return_value
            response.status = 200
            response.geturl.return_value = receive_snapshot.API + '/actions/workflows/event-sync.yml/dispatches'
            response.headers = {'github-authentication-token-expiration': '2027-01-01 00:00:00 UTC'}
            response.read.return_value = b'{"workflow_run_id":12345,"message":"never persist this"}'
            receive_snapshot.dispatch_if_stale(state, 100720, 'fixture')
            receive_snapshot.dispatch_if_stale(state, 100780, 'fixture')
            send.assert_called_once()
            req = send.call_args.args[0]
            self.assertEqual(json.loads(req.data)['inputs'], {'deep': 'false', 'recovery': 'true'})
            self.assertNotIn('Authorization', req.headers)
            self.assertEqual(req.get_header('Authorization'), 'Bearer fixture')
            self.assertEqual(state['dispatch_run_id'], 12345)
            self.assertEqual(state['dispatch_expires_at'], 1798761600)
            self.assertNotIn('fixture', json.dumps(state))
            self.assertNotIn('never persist', json.dumps(state))
            self.assertTrue(state['dispatch_waiting_since'])
            for record in state['manifest'].values():
                record['checked_at'] = 100800
            receive_snapshot.dispatch_if_stale(state, 100801, 'fixture')
            self.assertEqual(state['dispatch_waiting_since'], 0)

    def test_dispatch_precedes_alert_then_backs_off_and_recovers(self):
        state = {'manifest': {name: {'checked_at': 100000} for name in receive_snapshot.SOURCES}}
        with patch.object(receive_snapshot.request, 'urlopen', side_effect=TimeoutError()) as send:
            receive_snapshot.dispatch_if_stale(state, 100719, 'fixture')
            send.assert_not_called()
            for now in (100720, 100721, 101019, 101020):
                receive_snapshot.dispatch_if_stale(state, now, 'fixture')
            self.assertEqual(send.call_count, 2)
            self.assertEqual(state['dispatch_due'], 101620)
            self.assertNotIn('fixture', json.dumps(state))
        for item in state['manifest'].values():
            item['checked_at'] = 101501
        receive_snapshot.dispatch_if_stale(state, 101502, 'fixture')
        self.assertEqual(state['dispatch_failures'], 0)
        self.assertEqual(state['dispatch_due'], 0)

    def test_dispatch_respects_manifest_outage_missing_token_and_rate_limit(self):
        state = {'manifest': {name: {'checked_at': 100000} for name in receive_snapshot.SOURCES}}
        state['manifest']['images']['error'] = 'partial source response'
        error = HTTPError('https://example.invalid', 403, 'quota',
                          {'X-RateLimit-Remaining': '0', 'X-RateLimit-Reset': '102000'}, None)
        with patch.object(receive_snapshot.request, 'urlopen', side_effect=error) as send:
            receive_snapshot.dispatch_if_stale(state, 100300, None)
            state['failures'] = {'manifest': 'TimeoutError'}
            receive_snapshot.dispatch_if_stale(state, 100300, 'fixture')
            send.assert_not_called()
            state['failures'] = {}
            for now in (100301, 100750, 101999):
                receive_snapshot.dispatch_if_stale(state, now, 'fixture')
            self.assertEqual(send.call_count, 1)
            self.assertEqual(state['dispatch_due'], 102000)

    def test_images_use_new_programs_and_retry_without_blocking_other_sources(self):
        sheet = threading.Event()
        calls, publications = [], []

        def collect(directory, name):
            calls.append(name)
            if name == 'setlists':
                self.assertTrue(sheet.wait(4))
            if name == 'images':
                self.assertIn('programs', publications)
                sheet.set()
                if calls.count('images') == 1:
                    return None
            return directory / name

        def publish(directory, batch):
            publications.extend(name for name, path in batch if path)
            return [name for name, path in batch if not path]

        with patch.object(publish_snapshot, 'publish', publish), patch.object(publish_snapshot, 'collect', collect):
            self.assertEqual(publish_snapshot.collect_live(Path('.'), ['setlists', 'programs', 'images']), ['images'])
            self.assertEqual(publish_snapshot.collect_live(Path('.'), ['images']), [])
        self.assertEqual(sorted(publications), ['images', 'programs', 'setlists'])
        self.assertEqual(calls.count('images'), 2)

    def test_retried_video_refresh_also_rechecks_thumbnails_but_not_the_sheet(self):
        with patch.object(publish_snapshot, 'publish', return_value=[]), \
             patch.object(publish_snapshot, 'collect') as collect:
            self.assertEqual(publish_snapshot.collect_live(Path('.'), ['programs']), [])
        self.assertEqual([call.args[1] for call in collect.call_args_list], ['programs', 'images'])

    def test_git_ref_uses_pinned_cdn_and_survives_exhausted_rest_quota(self):
        old, new = 'a' * 40, 'b' * 40
        entries = {'setlists': {'checked_at': 180}}
        state = {'ref': old, 'manifest': {'setlists': {'checked_at': 120}}}
        advertisement = (f'001e# service=git-upload-pack\n00000044{old} refs/heads/data-sync-old\n'
                         f'0042{new} refs/heads/data-sync\n0000').encode()
        body = json.dumps({'schema_version': 1, 'sources': entries}).encode()
        with patch.object(receive_snapshot, 'get', side_effect=[advertisement, body, advertisement]) as get:
            self.assertEqual(receive_snapshot.discover(state, 180), (new, entries))
            self.assertEqual(get.call_args.args[0], receive_snapshot.CDN + new + '/manifest.json')
            state.update(ref=new, manifest=entries)
            self.assertEqual(receive_snapshot.discover(state, 240), (new, entries))
            self.assertEqual(get.call_count, 3)

    def test_no_api_request_if_cdn_confirms_manifest_after_raw_timeout(self):
        entries = {'setlists': {'checked_at': 120}}
        state = {'ref': 'a' * 40, 'manifest': entries, 'next_api': 300}
        body = json.dumps({'schema_version': 1, 'sources': entries}).encode()
        with patch.object(receive_snapshot, 'get', side_effect=[b'not a Git response', TimeoutError(), body]) as get:
            self.assertEqual(receive_snapshot.discover(state, 180), (state['ref'], entries))
        self.assertEqual(get.call_count, 3)
        self.assertTrue(get.call_args.args[0].startswith(receive_snapshot.CDN))

    def test_mixed_stale_sources_prioritize_live_then_archive(self):
        state = {}
        with patch.object(receive_snapshot.request, 'urlopen') as send:
            send.return_value.__enter__.return_value.status = 204
            send.return_value.__enter__.return_value.geturl.return_value = receive_snapshot.API + '/actions/workflows/event-sync.yml/dispatches'
            for now in (200000, 200060, 200120, 200599, 200600):
                receive_snapshot.dispatch_if_stale(state, now, 'test-token')
        self.assertEqual([json.loads(call.args[0].data)['inputs']['deep']
                          for call in send.call_args_list], ['false', 'true', 'false'])

    def test_feed_time_never_replaces_a_confirmed_premiere(self):
        from pipelines.events_pipeline import program_discovery as discovery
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
                stale.write_bytes(b'!' + programs[1:])
                receive_snapshot.refresh(runner, now=280)
                self.assertEqual(get.call_count, 2)
                self.assertEqual(stale.read_bytes(), programs)

    def test_late_cron_skips_fresh_live_checks_but_recovers_missing_archive(self):
        records = {name: {'checked_at': 100000, 'file': src.filename}
                   for name, src in receive_snapshot.SOURCES.items()}
        records['voices']['checked_at'] = 11000
        self.assertTrue(publish_snapshot.due(records, publish_snapshot.DAILY, 100050))
        self.assertFalse(publish_snapshot.due(records, publish_snapshot.FAST, 100050))
        records['images']['error'] = 'partial source response'
        self.assertFalse(publish_snapshot.due(records, publish_snapshot.FAST, 100050))
        self.assertTrue(publish_snapshot.due(records, publish_snapshot.FAST, 100300))
        records['voices'].update(checked_at=100000, error='partial source response')
        self.assertFalse(publish_snapshot.due(records, publish_snapshot.DAILY, 103599))
        self.assertTrue(publish_snapshot.due(records, publish_snapshot.DAILY, 103600))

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
