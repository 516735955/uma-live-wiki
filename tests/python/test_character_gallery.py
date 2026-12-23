import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

from pipelines.media import sync_character_assets as gallery


class CharacterGalleryTest(unittest.TestCase):
    def test_imported_owners_resolve_playable_and_gallery_only_ids(self):
        lookup = gallery.load_character_lookup()
        entries = {"one": {"char_ids": ["kiyoko-hoshina", "Spica Trainer"]},
                   "stamp": {"char_ids": [], "unresolved_owners": ["trainer"], "source_file": "413197369.png"},
                   "pair": {"char_ids": ["Jou Kitahara", "Ginjirou Musaka"]},
                   "staff": {"char_ids": ["trainer-tanabe", "nana-izumoto"]},
                   "scenery": {"char_ids": [], "category": "story", "source_file": "Story Still story still 090017008 10 1.63.png"},
                   "cover": {"char_ids": [], "source_file": "Animation derby season 3 original soundtrack.webp"},
                   "unknown": {"char_ids": ["未收录角色"]}}
        self.assertTrue(gallery.reconcile_owners(entries, *lookup))
        self.assertEqual(entries["one"]["char_ids"], ["hoshinakiyoko", "spica_trainer"])
        self.assertNotIn("unresolved_owners", entries["one"])
        self.assertEqual(entries["stamp"]["char_ids"], ["spica_trainer"])
        self.assertNotIn("unresolved_owners", entries["stamp"])
        self.assertEqual(entries["pair"]["char_ids"], ["kitaharajo", "musaka_ginjiro"])
        self.assertEqual(entries["staff"]["char_ids"], ["nana_izumoto", "trainer_tanabe"])
        self.assertEqual(entries["scenery"]["story_episode"], "090017008")
        self.assertEqual(entries["cover"]["char_ids"], ["kitasanblack", "satonodiamond"])
        self.assertEqual(entries["unknown"]["char_ids"], [])
        self.assertIn("unresolved_owners", entries["unknown"])
        self.assertFalse(gallery.reconcile_owners(entries, *lookup))

    def test_caption_inference_recovers_chocolate_owner(self):
        lookup = gallery.load_character_lookup()
        entries = {
            "cesario": {
                "char_ids": [],
                "category": "valentines",
                "caption": "Cesario Valentines Chocolate #2",
            },
            "falcon": {
                "char_ids": [],
                "category": "valentines",
                "caption": "Smart Falcon Valentines Chocolate #3",
            },
        }
        self.assertTrue(gallery.reconcile_owners(entries, *lookup))
        self.assertEqual(entries["cesario"]["char_ids"], ["cesario"])
        self.assertEqual(entries["falcon"]["char_ids"], ["smartfalcon"])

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
