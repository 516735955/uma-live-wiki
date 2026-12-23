import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from pipelines.media import sync_character_assets as gallery


class CharacterGalleryTest(unittest.TestCase):
    def test_imported_owners_use_real_ids_or_stay_private(self):
        lookup = gallery.load_character_lookup()
        entries = {"one": {"char_ids": ["kiyoko-hoshina", "Trainer"]},
                   "pair": {"char_ids": ["Jou Kitahara", "Ginjirou Musaka"]},
                   "unknown": {"char_ids": ["未收录角色"]}}
        self.assertTrue(gallery.reconcile_owners(entries, *lookup))
        self.assertEqual(entries["one"]["char_ids"], ["hoshinakiyoko"])
        self.assertEqual(entries["one"]["unresolved_owners"], ["Trainer"])
        self.assertEqual(entries["pair"]["char_ids"], ["kitaharajo", "musaka_ginjiro"])
        self.assertEqual(entries["unknown"]["char_ids"], [])
        self.assertFalse(gallery.reconcile_owners(entries, *lookup))

    def test_one_catalog_down_does_not_stop_other_or_advance_failed_source(self):
        with TemporaryDirectory() as folder:
            root = Path(folder)
            state = root / 'state/umamusu_cargo.json'
            gallery.save_json(state, {'latest_rc_timestamp': 'before'})
            with (patch.object(gallery, 'SYNC_REPORT', root / 'report.json'),
                  patch('sys.argv', ['sync', '--output-root', folder]),
                  patch.object(gallery, 'fetch_umamusu_candidates', side_effect=TimeoutError('offline')),
                  patch.object(gallery, 'fetch_cjy_candidates', return_value=([], {'version': 'new'})) as other):
                self.assertEqual(gallery.main(), 0)
                self.assertEqual(json.loads(state.read_text()), {'latest_rc_timestamp': 'before'})
                self.assertTrue(json.loads((root / 'state/uma_0xcjy_version.json').read_text())['completed'])
                self.assertFalse(json.loads((root / 'report.json').read_text())['sources']['umamusu']['ok'])
                before = (root / 'manifest.json').read_bytes()
                other.side_effect = RuntimeError('incomplete')
                self.assertEqual(gallery.main(), 1)
                self.assertEqual((root / 'manifest.json').read_bytes(), before)

    def test_unchanged_version_occasionally_checks_the_actual_listing(self):
        version = b'{"version":"v1"}'
        state = {'version': 'v1', 'last_scan': 900000, 'completed': True}
        rows = b'{"images":[{"imageType":"skip"}],"total":1}'
        with (patch.object(gallery, 'http_get', side_effect=[version, version, rows]) as get,
              patch.object(gallery.time, 'time', return_value=900010)):
            _, saved = gallery.fetch_cjy_candidates({}, {}, set(), state)
            self.assertEqual(get.call_count, 1)
            self.assertEqual(saved['last_scan'], 900000)
            state['last_scan'] = 1
            _, refreshed = gallery.fetch_cjy_candidates({}, {}, set(), state)
            self.assertEqual(get.call_count, 3)
            self.assertEqual(refreshed['last_scan'], 900010)
