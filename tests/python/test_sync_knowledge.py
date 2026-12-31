"""Exercise incremental publication, source failures and restart scheduling."""

import copy
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import unittest
from unittest.mock import patch

from pipelines.shared import knowledge_io
import pipelines.synchronization.sync_anime_sources as anime
import pipelines.synchronization.sync_character_sources as characters
import pipelines.synchronization.sync_knowledge as runner
import pipelines.synchronization.sync_pedigree_sources as pedigree


class KnowledgeTests(unittest.TestCase):
    def test_new_character_triggers_maintenance_before_pedigree_build(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'release.json').write_text('{}')
            index = root / 'data/sources/characters/character-index-data.js'
            index.parent.mkdir(parents=True)
            state = root / 'runner.json'
            state.write_text(json.dumps({'maintenance_due': 9000, 'steps': {
                'characters': {'started_at': 100, 'next_at': 86500}}}))
            calls = []

            def collect(command, **kwargs):
                calls.append(Path(command[1]).name)
                if calls[-1] == 'sync_character_sources.py':
                    self.assertNotIn('--recent', command)
                    index.write_text('window.CHAR_INDEX = [{"id":"new"}];')
                return subprocess.CompletedProcess(command, 0, 'ok', '')

            steps = [row for row in runner.STEPS if row[0] in
                     ('characters', 'pedigree-source', 'pedigree-build', 'official-visuals', 'character-assets')]
            with patch.object(runner, 'ROOT', root), patch.object(runner, 'STATE', state), \
                 patch.object(runner, 'STEPS', steps), patch.dict(os.environ, {'GITHUB_ACTIONS': 'false'}), \
                 patch.object(runner, 'available_memory_mib', return_value=900):
                for now in (120, 401, 450):
                    runner.run_updates(recent=True, run=collect, clock=lambda: now)
                self.assertEqual(calls, ['sync_character_sources.py'])
                queued = json.loads(state.read_text())
                self.assertEqual(queued['maintenance_due'], 0)
                self.assertIn('character-assets', queued['pending_dependencies'])
                self.assertIn('official-visuals', queued['pending_dependencies'])
                runner.run_updates(run=collect, clock=lambda: 460)
                self.assertEqual(calls[1:], ['sync_pedigree_sources.py', 'build_pedigree.py',
                                             'sync_official_visuals.py', 'sync_character_assets.py'])

    def test_scheduled_localization_releases_node_before_rebuilding(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'release.json').write_text('{}')
            runtime = root / 'data/auto_update'
            runtime.mkdir(parents=True)
            state = runtime / 'runner.json'
            state.write_text(json.dumps({'steps': {}, 'pending_dependencies': ['event-localization']}))
            calls = []

            def run(command, **kwargs):
                calls.append(Path(command[1]).name)
                if calls[-1] == 'localize-events.js':
                    self.assertIn('--no-rebuild', command)
                    self.assertEqual(json.loads(state.read_text())['collecting'], 'event-localization')
                    (runtime / 'event_localizations.json').write_text('{"records":{"one":{}}}')
                return subprocess.CompletedProcess(command, 0, 'done', '')

            steps = [row for row in runner.STEPS if row[0] in ('catalogs', 'event-localization')]
            with patch.object(runner, 'ROOT', root), patch.object(runner, 'STATE', state), \
                 patch.object(runner, 'STEPS', steps), patch.dict(os.environ, {'GITHUB_ACTIONS': 'false'}), \
                 patch.object(runner, 'available_memory_mib', return_value=900) as memory:
                runner.run_updates(recent=True, run=run, clock=lambda: 100)
                memory.return_value = 400
                runner.run_updates(recent=True, run=run, clock=lambda: 160)
                self.assertIn('catalogs', json.loads(state.read_text())['pending_dependencies'])
                memory.return_value = 900
                runner.run_updates(recent=True, run=run, clock=lambda: 220)
                self.assertEqual(calls, ['localize-events.js', 'update_events.py'])
                self.assertNotIn('catalogs', json.loads(state.read_text())['pending_dependencies'])

    def test_receive_while_metadata_is_running_keeps_new_programs_pending(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'release.json').write_text('{}')
            state = root / 'runner.json'
            state.write_text(json.dumps({'steps': {'music-metadata': {'last_success_at': 50}}}))
            received = threading.Event()

            def receive(current):
                current['pending_dependencies'] = ['programs']
                current['pending_since']['programs'] = 99
                received.set()

            def execute(command, **kwargs):
                self.assertTrue(received.wait(2))
                return subprocess.CompletedProcess(command, 0, 'partial: metadata saved', '')

            with patch.object(runner, 'ROOT', root), patch.object(runner, 'STATE', state), \
                 patch.object(runner, 'STEPS', [('music-metadata', ['sync_music_metadata.py'])]), \
                 patch.object(runner, 'available_memory_mib', return_value=900), \
                 patch.object(runner, 'RECEIVE_INTERVAL', 0.05), patch.dict(os.environ, {'GITHUB_ACTIONS': 'false'}):
                self.assertEqual(runner.run_updates(run=execute, receive=receive, clock=lambda: 100), 0)
                result = json.loads(state.read_text())
                self.assertEqual(result['pending_dependencies'], ['programs'])
                self.assertEqual(result['pending_since'], {'programs': 99})
                row = result['steps']['music-metadata']
                self.assertEqual((row['status'], row['last_success_at'], row['partial_since']), ('partial', 50, 100))

    def test_failed_readings_wait_without_blocking_gallery_updates(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            state = root / 'runner.json'
            state.write_text(json.dumps({'pending_dependencies': ['music-readings'], 'steps': {}}))
            steps = [('music-readings', ['build-lyric-readings.js']),
                     ('character-assets', ['media/sync_character_assets.py'])]
            calls = []
            def run(command, **kwargs):
                calls.append(Path(command[-1]).name)
                if len(calls) == 1:
                    self.assertLessEqual(kwargs['timeout'], 300)
                    raise subprocess.TimeoutExpired(command, kwargs['timeout'])
                return subprocess.CompletedProcess(command, 0, 'ok', '')
            with patch.object(runner, 'ROOT', root), patch.object(runner, 'STATE', state), \
                 patch.object(runner, 'STEPS', steps), patch.dict(os.environ, {'GITHUB_ACTIONS': 'false'}):
                t = 1800000000
                self.assertEqual(runner.run_updates(run=run, clock=lambda: t), 1)
                self.assertEqual(calls, ['build-lyric-readings.js', 'sync_character_assets.py'])
                runner.run_updates(run=run, clock=lambda: t + 60)
                self.assertEqual(calls.count('build-lyric-readings.js'), 1)
                self.assertIn('music-readings', json.loads(state.read_text())['pending_dependencies'])
                runner.run_updates(run=run, clock=lambda: t + runner.RETRY)
                self.assertEqual(calls.count('build-lyric-readings.js'), 2)
                self.assertNotIn('music-readings', json.loads(state.read_text())['pending_dependencies'])

    def test_dispatch_credential_is_optional_and_not_exported_to_collectors(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {}, clear=True):
            self.assertIsNone(runner.dispatch_token())
            os.environ.update(CREDENTIALS_DIRECTORY=folder, UMA_DISPATCH_TOKEN='legacy')
            self.assertEqual(runner.dispatch_token(), 'legacy')
            (Path(folder) / 'uma-dispatch-token').write_text('scoped\n')
            os.environ.update(CREDENTIALS_DIRECTORY=folder, UMA_DISPATCH_TOKEN='legacy')
            self.assertEqual(runner.dispatch_token(), 'scoped')
            self.assertNotIn('UMA_DISPATCH_TOKEN', os.environ)
            self.assertNotIn('CREDENTIALS_DIRECTORY', os.environ)

    def test_deferred_archive_does_not_discard_completed_live_probes(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'release.json').write_text('{}')
            state = root / 'runner.json'
            state.write_text(json.dumps({'pending_dependencies': ['horse-backfill', 'programs'], 'steps': {}}))
            with patch.object(runner, 'ROOT', root), patch.object(runner, 'STATE', state), \
                 patch.object(runner, 'STEPS', [('horse-backfill', ['overseas_profiles.py']), ('programs', ['crawl_official_programs.py'])]), \
                 patch.dict(os.environ, {'GITHUB_ACTIONS': 'false'}), \
                 patch.object(runner, 'available_memory_mib', return_value=420):
                runner.run_updates(recent=True, run=lambda cmd, **kw: subprocess.CompletedProcess(cmd, 0, 'ok', ''),
                                   clock=lambda: 100)
                result = json.loads(state.read_text())
                self.assertEqual(result['pending_dependencies'], ['horse-backfill'])
                self.assertEqual(result['steps']['programs']['status'], 'ok')
                self.assertNotIn('collecting', result)

    def test_deferred_catalog_remains_visible_until_memory_recovers(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'release.json').write_text('{}')
            state = root / 'runner.json'
            state.write_text(json.dumps({'pending_dependencies': ['catalogs'], 'steps': {}}))
            with patch.object(runner, 'ROOT', root), patch.object(runner, 'STATE', state), \
                 patch.object(runner, 'STEPS', [('catalogs', ['update_events.py'])]), \
                 patch.dict(os.environ, {'GITHUB_ACTIONS': 'false'}), \
                 patch.object(runner, 'available_memory_mib', return_value=420) as available:
                runner.run_updates(recent=True, run=lambda *a, **kw: self.fail('low memory'), clock=lambda: 100)
                deferred = json.loads(state.read_text())
                self.assertEqual(deferred['deferred'], {'catalogs':'memory'})
                self.assertEqual(deferred['pending_since'], {'catalogs':100})
                available.return_value = 800
                runner.run_updates(recent=True, run=lambda cmd, **kw: subprocess.CompletedProcess(cmd, 0, 'ok', ''),
                                   clock=lambda: 300)
                result = json.loads(state.read_text())
                self.assertEqual(result['pending_dependencies'], [])
                self.assertEqual(result['deferred'], {})
                self.assertEqual(result['pending_since'], {})

    def test_live_images_skip_archival_rechecks_without_postponing_maintenance(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'release.json').write_text('{}')
            state = root / 'runner.json'
            state.write_text(json.dumps({'pending_dependencies': ['event-images'],
                                         'steps': {'event-images': {'next_at': 200}}}))
            calls = []
            def execute(command, **kwargs):
                calls.append(command)
                return subprocess.CompletedProcess(command, 0, 'complete', '')
            with patch.object(runner, 'ROOT', root), patch.object(runner, 'STATE', state), \
                 patch.object(runner, 'STEPS', [('event-images', ['sync_event_images.py'])]), \
                 patch.object(runner, 'available_memory_mib', return_value=900), \
                 patch.dict(os.environ, {'GITHUB_ACTIONS': 'false'}):
                runner.run_updates(recent=True, run=execute, clock=lambda: 100)
                runner.run_updates(run=execute, clock=lambda: 201)
            self.assertIn('--missing-only', calls[0])
            self.assertNotIn('--missing-only', calls[1])

    def test_archive_reuses_only_published_inputs_matching_the_remote_commit(self):
        with tempfile.TemporaryDirectory() as folder:
            base = Path(folder)
            commit = '1' * 40
            root = base / 'releases' / commit
            cache = base / 'deploy/source-cache' / (commit + '.prepared')
            for directory, content in [(root, b'live'), (cache, b'published')]:
                (directory / 'data/sources/events').mkdir(parents=True)
                (directory / 'release.json').write_text(json.dumps({'commit': commit}))
                (directory / 'data/sources/events/official-programs.json').write_bytes(content)
            def response(content):
                return subprocess.CompletedProcess([], 0, content)
            with patch.object(knowledge_io, 'ROOT', root), patch.object(subprocess, 'run') as fetch:
                fetch.side_effect = [response(commit.encode()), response(b'2' * 40), response(b'new')]
                self.assertEqual(knowledge_io.event_archive('official-programs.json'), b'published')
                self.assertEqual(fetch.call_count, 1)
                self.assertEqual(knowledge_io.event_archive('official-programs.json'), b'new')
                self.assertTrue(fetch.call_args.args[0][-1].endswith('?ref=' + '2' * 40))

    def test_scheduler_waits_for_the_opposite_slot(self):
        with patch.object(subprocess, 'run') as show:
            for state in ('activating', 'active', 'deactivating', ''):
                show.return_value = subprocess.CompletedProcess([], 0, state)
                self.assertFalse(runner.slot_idle('8081'))
                self.assertIn('umamusume@8080.service', show.call_args.args[0])
            show.return_value = subprocess.CompletedProcess([], 0, 'inactive\n')
            self.assertTrue(runner.slot_idle('8080'))
            self.assertIn('umamusume@8081.service', show.call_args.args[0])
            show.side_effect = subprocess.TimeoutExpired('systemctl', 3)
            self.assertFalse(runner.slot_idle('8080'))

    def test_drain_allows_receipt_but_never_runs_builders(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            active = root / 'active-release'
            active.write_text(str(root) + ':8081\n')
            (root / 'release.json').write_text('{}')
            with patch.object(runner, 'ROOT', root), patch.object(runner, 'STATE', root / 'runner.json'), \
                 patch.dict(os.environ, {'UMA_ACTIVE_FILE': str(active)}), \
                 patch.object(runner, 'slot_idle', return_value=False), \
                 patch.object(runner, 'available_memory_mib', return_value=400) as memory, \
                 patch.object(runner, 'dispatch_token', return_value=None), \
                 patch.object(runner, 'refresh') as refresh, patch.object(runner, 'run_updates') as update:
                runner.run_scheduled()
                refresh.assert_called_once_with(runner.STATE, None, state=None)
                memory.return_value = runner.SOURCE_HEADROOM_MIB - 1
                runner.run_scheduled()
                memory.return_value = 900
                active.write_text(str(root / 'retired') + ':8080\n')
                runner.run_scheduled()
                self.assertEqual(refresh.call_count, 1)
                update.assert_not_called()

    def test_scheduler_owns_only_active_release_and_defers_maintenance(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            active = root / 'active-release'
            with patch.object(runner, 'ROOT', root), patch.object(runner, 'STATE', root / 'runner.json'), \
                 patch.dict(os.environ, {'UMA_ACTIVE_FILE': str(active)}), \
                 patch.object(runner, 'slot_idle', return_value=False) as idle, \
                 patch.object(runner, 'available_memory_mib', return_value=400) as memory, \
                 patch.object(runner, 'run_updates', return_value=0) as update:
                runner.run_scheduled()
                update.assert_not_called()
                active.write_text(str(root / 'retired') + ':8081\n')
                runner.run_scheduled()
                update.assert_not_called()
                active.write_text(str(root) + ':8080\n')
                runner.run_scheduled()
                update.assert_not_called()
                idle.return_value = True
                runner.run_scheduled()
                update.assert_called_once_with(recent=True)
                memory.return_value = 900
                runner.run_scheduled()
                self.assertEqual(update.call_count, 3)
                self.assertEqual(update.call_args.kwargs['goods_snapshot'].name, 'goods.json')
                self.assertFalse(update.call_args.kwargs['goods_snapshot'].parent.exists())
                self.assertEqual(json.loads(runner.STATE.read_text())['steps'], {})
                runner.run_scheduled()
                self.assertEqual(update.call_count, 4)
                update.assert_called_with(recent=True)

    def test_retained_metadata_is_reported_as_partial(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder); (root/'data/sources/events').mkdir(parents=True)
            (root/'data/sources/events/official-programs.json').write_text(json.dumps({'coverage': {'metadata_recheck_pending': ['old video']}}))
            with patch.object(runner, 'ROOT', root), patch.object(runner, 'STATE', root/'state.json'), \
                 patch.object(runner, 'STEPS', [('programs', ['crawl_official_programs.py'])]), patch.dict(os.environ, {'GITHUB_ACTIONS': 'true'}):
                self.assertEqual(runner.run_updates(run=lambda *a, **kw: subprocess.CompletedProcess(a, 0, 'archive retained', '')), 0)
                record = json.loads(runner.STATE.read_text())['steps']['programs']
                self.assertEqual((record['status'], record['pending_rechecks']), ('partial', 1))

    def test_delayed_actions_run_is_due_next_beijing_day(self):
        from datetime import datetime, timezone, timedelta
        zone = timezone(timedelta(hours=8))
        finished = datetime(2026, 11, 25, 20, 27, tzinfo=zone).timestamp()
        self.assertEqual(datetime.fromtimestamp(runner.next_daily_run(finished, True), zone).isoformat(), '2026-11-26T03:17:00+08:00')
        self.assertEqual(runner.next_daily_run(finished, False), finished + 86400)

    def test_recent_publication_retries_catalog_even_if_next_probe_is_unchanged(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'release.json').write_text('{}')
            (root / 'data/sources/events').mkdir(parents=True)
            calls = []
            def execute(command, **kwargs):
                name = Path(command[1]).name
                calls.append(name)
                if name == 'update_events.py':
                    return subprocess.CompletedProcess(command, int(calls.count(name) == 1), 'built', 'failed')
                self.assertIn('--recent', command)
                if name == 'auto_setlists.py':
                    (root / 'data/sources/events/setlists.csv').write_text('2026-12-12,Concert,,\n,,M1. Song,Cast\n')
                return subprocess.CompletedProcess(command, 0, 'partial: archive' if name == 'auto_setlists.py' else 'ok', '')
            steps = [row for row in runner.STEPS if row[0] in runner.RECENT_SOURCES | {'catalogs'}]
            with patch.object(runner, 'ROOT', root), patch.object(runner, 'STATE', root / 'state.json'), \
                 patch.object(runner, 'available_memory_mib', return_value=900), \
                 patch.object(runner, 'STEPS', steps), patch.dict(os.environ, {'GITHUB_ACTIONS': 'false'}):
                runner.STATE.write_text(json.dumps({'steps': {'events': {'status':'published', 'next_at':99000}}}))
                self.assertEqual(runner.run_updates(recent=True, run=execute, clock=lambda:100), 1)
                self.assertCountEqual(calls[:3], ['crawl_events.py', 'crawl_official_programs.py', 'auto_setlists.py'])
                self.assertEqual(calls[3:], ['update_events.py'])
                self.assertEqual(json.loads(runner.STATE.read_text())['steps']['setlists']['status'], 'partial')
                self.assertEqual(runner.run_updates(recent=True, run=execute, clock=lambda:160), 0)
                self.assertEqual(calls[4:], ['update_events.py'])
                runner.run_updates(recent=True, run=execute, clock=lambda:399)
                self.assertEqual(len(calls), 5)
                runner.run_updates(recent=True, run=execute, clock=lambda:400)
                self.assertCountEqual(calls[5:], calls[:3])

    def test_low_memory_preserves_source_and_resumes_catalog_before_maintenance(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'release.json').write_text('{}')
            (root / 'data').mkdir()
            calls = []
            def execute(command, **kwargs):
                name = Path(command[1]).name
                calls.append(name)
                if name == 'crawl_events.py':
                    (root / 'data/sources/events').mkdir(parents=True, exist_ok=True)
                    (root / 'data/sources/events/events-data.json').write_text('{"events":[{"id":"new"}]}')
                return subprocess.CompletedProcess(command, 0, 'ok', '')
            steps = [row for row in runner.STEPS if row[0] in {'events', 'catalogs', 'entity-localization'}]
            with patch.object(runner, 'ROOT', root), patch.object(runner, 'STATE', root / 'state.json'), \
                 patch.object(runner, 'STEPS', steps), patch.dict(os.environ, {'GITHUB_ACTIONS': 'false'}), \
                 patch.object(runner, 'available_memory_mib') as memory:
                memory.return_value = 350
                runner.run_updates(run=execute, clock=lambda:100)
                self.assertEqual(calls, ['crawl_events.py'])
                self.assertIn('catalogs', json.loads(runner.STATE.read_text())['pending_dependencies'])
                memory.return_value = 110
                runner.run_updates(recent=True, run=execute, clock=lambda:160)
                self.assertEqual(calls, ['crawl_events.py'])
                memory.return_value = 900
                runner.run_updates(recent=True, run=execute, clock=lambda:220)
                self.assertEqual(calls, ['crawl_events.py', 'update_events.py'])
                runner.run_updates(run=execute, clock=lambda:280)
                self.assertEqual(calls[-1], 'localize-entities.js')

    def test_published_server_reuses_the_built_dictionary_without_runtime_dependencies(self):
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);(root/'src/shared/tool-data').mkdir(parents=True);(root/'src/web').mkdir(parents=True);(root/'release.json').write_text('{}')
            for name in ['search-pronunciations.json','search-pronunciations-ui.js']:
                (root/('src/shared/tool-data' if name.endswith('.json') else 'src/web')/name).write_text('existing dictionary')
            with patch.object(runner,'ROOT',root),patch.object(runner,'STATE',root/'state.json'), \
                 patch.object(runner,'STEPS',[('search-pronunciations',['build-search-pronunciations.js'])]), \
                 patch.dict(os.environ,{'GITHUB_ACTIONS':'false'}):
                self.assertEqual(runner.run_updates(force=True,run=lambda *args,**kwargs:self.fail('published assets must not be regenerated online')),0)
                self.assertIn('reused',json.loads(runner.STATE.read_text())['steps']['search-pronunciations']['message'])

    def test_breeding_records_match_existing_and_later_added_characters(self):
        markup = '''<div class="data-1__inner"><div class="data-1__root"><a href="/horse/1/">母</a></div>
        <div class="data-1__branch"><div class="data-1__item"><div><a href="/horse/2/">子</a></div><div>牡｜2025年｜<a href="/horse/3/">領銜</a></div></div></div>
        <div class="data-1__branch"><div class="data-1__item"><div><a href="/horse/4/">子</a></div><div>牝｜2026年｜<a href="/horse/5/">未来馬</a></div></div></div></div>
        <div class="data-1__inner"><div class="data-1__root"><a href="/horse/9/">別馬</a></div><div class="data-1__branch"><div class="data-1__item">unrelated</div></div></div>'''
        url = 'https://www.jbis.or.jp/horse/1/broodmare/info/'
        records = pedigree.parse_breeding_records(markup, url)
        self.assertEqual([row['year'] for row in records], [2025, 2026])
        mare = {'id':'mare', 'breeding_records':records, 'breeding_source_url':url}
        source = {'nodes':[mare, {'id':'titleholder','ja':'領銜','sex':'male'}], 'character_mappings':{'titleholder':{'horse':'titleholder','kind':'horse'}}}
        pedigree.reconcile_breeding_records(source)
        self.assertEqual(mare['breeding_partners'][0]['records'], [{'year':2025,'outcome':'foal'}])
        source['nodes'].append({'id':'future','ja':'未来馬','sex':'male'})
        source['character_mappings']['future'] = {'horse':'future','kind':'horse'}
        pedigree.reconcile_breeding_records(source)
        pedigree.reconcile_breeding_records(source)
        self.assertEqual(len(mare['breeding_partners']), 2)
        self.assertEqual(mare['breeding_partners'][1]['records'], [{'year':2026,'outcome':'foal'}])

    def test_portrait_versions_keep_transparency_and_coloured_circle_separate(self):
        from PIL import Image
        source = Image.new('RGBA', (680, 680), (0, 0, 0, 0))
        source.paste((255, 255, 255, 255), (300, 100, 380, 600))
        buffer = io.BytesIO(); source.save(buffer, 'PNG')
        with tempfile.TemporaryDirectory() as folder, patch.object(characters, 'fetch', return_value=buffer.getvalue()):
            card, avatar = Path(folder) / 'card.png', Path(folder) / 'avatar.png'
            characters.save_art('https://example.test/list.png', card, (296, 389))
            characters.save_art('https://example.test/top.png', avatar, (200, 200), background='#B9214A')
            with Image.open(card) as image:
                self.assertEqual(image.getpixel((0, 0))[3], 0)
            with Image.open(avatar) as image:
                self.assertEqual(image.size, (200, 200))
                self.assertGreater(image.getpixel((30, 100))[3], 240)
                self.assertEqual(image.getpixel((30, 100))[:3], (185, 33, 74))
                self.assertLess(image.getpixel((0, 0))[3], 10)

    def test_official_order_is_dom_order_and_local_entries_stay_stable(self):
        values = [{'id': 1, 'name': 2, 'category': 3, 'cv': 4}, 'azuma', '吾妻', [5], 'CV', 'トレセン学園関係者',
                  {'id': 7, 'name': 8, 'category': 9, 'cv': 4}, 'winmarilyn', 'ウインマリリン', [10], 'ウマ娘']
        markup = '<a href="/character/winmarilyn"></a><a href="/character/azuma"></a><script id="__NUXT_DATA__">' + json.dumps(values) + '</script>'
        categories = characters.official_character_ids(markup)
        rows = [{'id': cid} for cid in ['local-a', 'azuma', 'local-b', 'winmarilyn']]
        self.assertEqual([row['id'] for row in characters.order_characters(rows, categories)], ['winmarilyn','azuma','local-a','local-b'])
        self.assertEqual(categories['azuma'], 'human')

    def test_official_assets_use_list_and_bust_not_full_body_or_social_image(self):
        values = [{'id':1,'list_thumb':2,'top_thumb':3},'new',{'url':4},{'url':5},'https://example.test/list.png','https://example.test/top.png','https://example.test/new_01.png','https://example.test/new_icon.png']
        markup = '<script id="__NUXT_DATA__">' + json.dumps(values) + '</script>'
        self.assertEqual(characters.official_card_assets(markup, 'new'), ('https://example.test/list.png','https://example.test/top.png'))

    def test_automatic_pedigree_requires_localized_names_and_sourced_unknowns(self):
        source = {'nodes':[{'id':'new','zh':'Running Heroine','ja':'ランニングヒロイン','sex':'female','born':1993}], 'character_mappings':{'new':{'horse':'new'}}}
        missing = pedigree.incomplete_visualization(source,'new')
        self.assertIn('new:Chinese name', missing)
        self.assertIn('new:country', missing)
        self.assertIn('new:en', missing)

    def test_automatic_translation_has_one_owner_for_each_data_domain(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(runner, 'ROOT', Path(folder)), patch.object(runner, 'STATE', Path(folder) / 'state.json'), patch.object(runner, 'STEPS', [('event-localization', ['localize-events.js']), ('entity-localization', ['localize-entities.js'])]):
            for github in ('true', 'false'):
                calls = []
                def execute(command, **kwargs):
                    calls.append(command)
                    return subprocess.CompletedProcess(command, 0, 'saved', '')
                with patch.dict(os.environ, {'GITHUB_ACTIONS': github}):
                    runner.run_updates(force=True, run=execute)
                self.assertEqual('--no-api' in calls[0], github == 'true')
                self.assertEqual('--no-api' in calls[1], github == 'true')
    def test_dependencies_rebuild_only_after_an_input_changes_even_on_partial_failure(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(runner, 'ROOT', Path(folder)), patch.object(runner, 'STATE', Path(folder) / 'state.json'), patch.object(runner, 'STEPS', [('events', ['a.py']), ('catalogs', ['b.py'])]):
            data = Path(folder) / 'data'; (data / 'sources/events').mkdir(parents=True)
            runner.STATE.write_text(json.dumps({'steps': {'catalogs': {'next_at': 99999}}}))
            calls = []
            publish = False
            def execute(command, **kwargs):
                name = Path(command[1]).name; calls.append(name)
                if name == 'a.py' and publish:
                    (data / 'sources/events/events-data.json').write_text('{"events":[{"id":"new"}]}')
                return subprocess.CompletedProcess(command, 1 if name == 'a.py' else 0, 'partial source', 'offline')
            runner.run_updates(run=execute, clock=lambda:100)
            self.assertEqual(calls, ['a.py'])
            publish = True; calls.clear()
            runner.run_updates(run=execute, clock=lambda:4000)
            self.assertEqual(calls, ['a.py', 'b.py'])

    def test_new_full_field_collects_ancestors_before_names_and_build_in_same_update(self):
        names = ['racing-tables', 'racing-ancestors', 'racing-names', 'racing-build']
        steps = [(name, args) for name, args in runner.STEPS if name in names]
        self.assertEqual([name for name, _ in steps], names)
        with tempfile.TemporaryDirectory() as folder, patch.object(runner, 'ROOT', Path(folder)), \
             patch.object(runner, 'STATE', Path(folder) / 'state.json'), patch.object(runner, 'STEPS', steps):
            data = Path(folder) / 'data' / 'sources/racing'; data.mkdir(parents=True)
            runner.STATE.write_text(json.dumps({'steps': {name: {'next_at': 99999} for name in names[1:]}}))
            calls = []
            def execute(command, **kwargs):
                calls.append(command)
                if '--tables-only' in command:
                    (data / 'historical-sources.json').write_text('{"races":{"new":{"entrants":[{"horse":{"url":"https://www.jbis.or.jp/horse/0000000001/"}}]}}}')
                elif '--ancestors-only' in command:
                    (data / 'source-records.json').write_text('{"horses":{"0000000001":{"name":"New parent"}}}')
                return subprocess.CompletedProcess(command, 0, 'updated', '')
            self.assertEqual(runner.run_updates(run=execute, clock=lambda:100), 0)
            self.assertEqual(len(calls), 4)
            self.assertIn('--ancestors-only', calls[1])
            self.assertIn('--managed', calls[1])
            calls.clear()
            runner.run_updates(run=execute, clock=lambda:200)
            self.assertEqual(calls, [])

    def test_curated_pedigree_missing_parent_is_filled_without_changing_known_facts(self):
        source = {'nodes': [{'id': 'known', 'ja': '新馬', 'zh': '人工名称', 'parents': {'dam': 'old-dam'}}, {'id': 'father', 'ja': '父馬'}], 'character_mappings': {}, 'horse_pages': []}
        facts = {'ja': '新馬', 'zh': '自动名称', 'sire_name': '父馬', 'source_url': 'https://example.test/source'}
        pedigree.add_horse(source, {'id': 'new', 'ja': '新馬', 'zh': '新马'}, lookup=lambda name: facts if name == '新馬' else None)
        self.assertEqual(source['nodes'][0]['parents']['sire'], 'father')
        self.assertEqual(source['nodes'][0]['parents']['dam'], 'old-dam')
        self.assertEqual(source['nodes'][0]['zh'], '人工名称')

    def test_daily_state_survives_restart_and_failed_sources_retry(self):
        with tempfile.TemporaryDirectory() as folder, patch.object(runner, 'STATE', Path(folder) / 'state.json'), patch.object(runner, 'STEPS', [('failed', ['a.py']), ('healthy', ['b.py'])]):
            calls = []
            def execute(command, **kwargs):
                calls.append(Path(command[1]).name)
                return subprocess.CompletedProcess(command, 1 if command[1].endswith('a.py') else 0, 'published', 'upstream unavailable')
            self.assertEqual(runner.run_updates(run=execute, clock=lambda: 100), 1)
            self.assertEqual(calls, ['a.py', 'b.py'])
            calls.clear()
            runner.run_updates(run=execute, clock=lambda: 200)
            self.assertEqual(calls, [])
            runner.run_updates(run=execute, clock=lambda: 3800)
            self.assertEqual(calls, ['a.py'])
            state = json.loads(runner.STATE.read_text())
            self.assertEqual(state['steps']['healthy']['last_success_at'], 100)
            self.assertEqual(state['steps']['failed']['status'], 'failed')

    def test_historical_js_and_noop_preserves_original_file(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'detail.js'
            original = "window.CHAR_DETAIL = {'existing': {\"html\": \"checked\"}};\n"
            path.write_text(original)
            data = knowledge_io.read_window(path)
            knowledge_io.write_window(path, 'CHAR_DETAIL', data)
            self.assertEqual(path.read_text(), original)

    def test_official_character_does_not_require_paid_translation_or_moegirl(self):
        markup = '<div class="character-detail__text"><div class="name">新キャラ</div><div class="en">New Horse</div><div class="cv"><p>CV：新声優</p></div><dl class="profile"><dt>誕生日</dt><dd>4月13日</dd><dt>身長</dt><dd>158cm</dd></dl><div class="detail-text">公式紹介&lt;script&gt;</div></div>'
        row, detail, _, _ = characters.parse_character(markup, 'newhorse')
        self.assertEqual(row['cv'], '新声優')
        self.assertEqual(row['birth'], '4月13日')
        self.assertEqual(row['height'], '158')
        self.assertEqual(detail['language'], 'ja')
        self.assertIn('uma-description', detail['html'])
        self.assertNotIn('<script>', detail['html'])

    def test_official_school_members_are_classified_as_non_uma(self):
        values = [{'id': 1, 'name': 2, 'category': 3, 'cv': 4}, 'new-uma', '新马娘', [5], '声优', 'ウマ娘',
                  {'id': 7, 'name': 8, 'category': 9, 'cv': 4}, 'commentator', '解说员', [10], 'トレセン学園関係者']
        markup = '<script id="__NUXT_DATA__" type="application/json">' + json.dumps(values) + '</script>'
        self.assertEqual(characters.official_character_ids(markup), {'new-uma': 'uma', 'commentator': 'human'})

    def test_prototype_reuses_existing_parent_and_does_not_guess_missing_dam(self):
        source = {'nodes': [{'id': 'father', 'ja': '父馬'}], 'character_mappings': {}, 'horse_pages': []}
        facts = {'ja': '新馬', 'born': 2020, 'sex': 'male', 'metadata_source_url': 'https://example.test/horse', 'source_url': 'https://example.test/horse', 'sire_name': '父馬', 'dam_name': '未掲載母馬'}
        horse = pedigree.add_horse(source, {'id': 'new', 'ja': '新馬', 'zh': '新马', 'page': 'https://example.test/character'}, lookup=lambda name: facts if name == '新馬' else None)
        self.assertEqual(horse, 'new')
        self.assertEqual(source['nodes'][1]['parents']['sire'], 'father')
        self.assertNotIn('dam', source['nodes'][1]['parents'])
        self.assertEqual(len(source['nodes']), 2)
        self.assertEqual(source['character_mappings']['new']['kind'], 'horse')

    def test_unknown_prototype_is_not_marked_original_or_assigned_a_horse(self):
        source = {'nodes': [], 'character_mappings': {}, 'horse_pages': []}
        pedigree.add_horse(source, {'id': 'new', 'ja': '未確認', 'zh': '新角色', 'page': 'https://example.test/character'}, lookup=lambda name: None)
        self.assertEqual(source['character_mappings']['new']['kind'], 'unknown')
        self.assertEqual(source['horse_pages'], [])
        self.assertNotIn('parents', source['nodes'][0])

    def documents(self):
        return {'works': {'works': [{'id': 'work', 'title_ja': '新しいアニメ作品', 'aliases': []}]},
                'units': {'series': [{'work_id': 'work', 'released_count': 1, 'count': 12, 'details': {'1': {'title_ja': 'checked title', 'summary_zh': '人工简介'}}}]},
                'relations': {'relations': []}, 'staff': {'credits': [{'work_id': 'work', 'unit_id': 'work-e01', 'role': '協力', 'name': '独立机构', 'organization': '独立机构'}]},
                'people': {'people': []}, 'source_registry': {'sources': []}, 'watch_resources': {'resources': []},
                'asset_sources': {'assets': []}, 'ending_credits': {'episodes': []}}

    def test_episode_publication_is_idempotent_and_keeps_curated_fields(self):
        documents = self.documents()
        observation = {'work_id': 'work', 'number': 1, 'title_ja': 'new source title', 'summary_ja': '公式紹介', 'source_url': 'https://example.test/episode',
                       'staff': [{'title': '協力', 'name': '独立机构'}, {'title': '監督', 'name': '新監督'}]}
        anime.publish_episode(observation, documents, {}, {}, save_image=lambda asset: None)
        first = copy.deepcopy(documents)
        anime.publish_episode(observation, documents, {}, {}, save_image=lambda asset: None)
        self.assertEqual(first, documents)
        detail = documents['units']['series'][0]['details']['1']
        self.assertEqual(detail['title_ja'], 'checked title')
        self.assertEqual(detail['summary_zh'], '人工简介')
        self.assertEqual(len(documents['staff']['credits']), 2)
        self.assertNotIn('institutions', documents['staff']['credits'][1])

    def test_episode_gap_is_not_published_as_a_complete_sequence(self):
        documents = self.documents()
        anime.publish_episode({'work_id': 'work', 'number': 4, 'title_ja': '第四话', 'source_url': 'https://example.test/4'}, documents, {}, {})
        self.assertEqual(documents['units']['series'][0]['published_numbers'], [1, 4])
        from pipelines.builders.build_anime_catalog import expand_units
        units = expand_units(documents['units']['series'], {'work': documents['works']['works'][0]})
        self.assertEqual([unit['number'] for unit in units], [1, 4])
        anime.publish_episode({'work_id':'work','number':2,'title_ja':'第二话','source_url':'https://example.test/2'},documents,{}, {})
        self.assertEqual(documents['units']['series'][0]['published_numbers'], [1, 2, 4])

    def test_later_official_images_keep_existing_image_identity(self):
        documents = self.documents()
        output = 'media/anime/stills/work-e01-auto-01.webp'
        documents['units']['series'][0]['details']['1']['stills'] = [{'url': '/' + output, 'original': 'https://example.test/old.jpg'}]
        documents['asset_sources']['assets'] = [{'output': output, 'source_url': 'https://example.test/old.jpg'}]
        saved = []
        anime.publish_episode({'work_id': 'work', 'number': 1, 'title_ja': '第一话', 'source_url': 'https://example.test/1',
            'stills': ['https://example.test/new.jpg', 'https://example.test/old.jpg']}, documents, {}, {}, save_image=saved.append)
        self.assertEqual(len(saved), 1)
        self.assertNotEqual(saved[0]['output'], output)
        self.assertEqual(documents['units']['series'][0]['details']['1']['stills'][0]['original'], 'https://example.test/old.jpg')

    def test_structured_episode_does_not_create_cast_from_a_name_mention(self):
        markup = '<script type="application/ld+json">' + json.dumps({'@type': 'TVEpisode', 'name': '第二话', 'episodeNumber': 2, 'description': '剧情提到某人', 'actor': {'name': '演员', 'characterName': '角色'}}) + '</script>'
        rows = anime.structured_episodes(markup, 'work', 'https://example.test/2')
        self.assertEqual(rows[0]['cast'], [{'title': '角色', 'name': '演员'}])
        self.assertNotIn('剧情提到某人', str(rows[0]['cast']))

    def test_animation_event_matching_keeps_seasons_separate(self):
        documents = self.documents()
        documents['works']['works'] = [{'id': 's1', 'title_ja': 'ウマ娘 プリティーダービー'}, {'id': 's2', 'title_ja': 'ウマ娘 プリティーダービー Season 2'}]
        event = {'id': 'premiere', 'title': 'ウマ娘 プリティーダービー Season 2 先行上映', 'sources': [{'url': 'https://example.test/event'}]}
        anime.relate_public_entities(documents, [event], [])
        self.assertEqual(documents['relations']['relations'][0]['source_id'], 's2')
        anime.relate_public_entities(documents, [event], [])
        self.assertEqual(len(documents['relations']['relations']), 1)

    def test_live_bluray_screening_is_not_a_first_season_anime_event(self):
        documents = self.documents()
        documents['works']['works'] = [{'id': 'anime-s1', 'title_ja': 'ウマ娘 プリティーダービー'}]
        event = {'id': 'live-screening', 'title': 'ウマ娘 プリティーダービー 6th EVENT Blu-ray 発売記念上映イベント', 'sources': [{'url': 'https://example.test/live'}]}
        anime.relate_public_entities(documents, [event], [])
        self.assertEqual(documents['relations']['relations'], [])

    def test_step_outputs_resolve_to_data_directory(self):
        data_root = runner.ROOT / 'data'
        for step, patterns in runner.STEP_OUTPUTS.items():
            for pattern in patterns:
                if pattern.startswith('auto_update/'):
                    continue
                matches = list(data_root.glob(pattern))
                self.assertTrue(matches, f'STEP_OUTPUTS[{step!r}] pattern {pattern!r} matched no files under data/')


if __name__ == '__main__':
    unittest.main()
