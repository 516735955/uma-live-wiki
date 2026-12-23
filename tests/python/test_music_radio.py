"""Focused regression tests for the NetEase DJ-program matcher."""

import importlib.util
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "sync_music_radio", ROOT / "pipelines/synchronization/sync_music_radio.py"
)
radio = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(radio)


class MusicRadioTests(unittest.TestCase):
    def test_known_station_track_matches_only_a_verified_contiguous_sequence(self):
        albums = [{
            "songs": [
                {"name": "夢疾風", "url": "/api/audio?track=2688761896", "duration_ms": 300373},
                {"name": "Stay on Course", "url": "/api/audio?track=2688763176", "duration_ms": 210326},
                {"name": "以下、勅命", "url": "/api/audio?track=2688763177", "duration_ms": 262849},
            ]
        }]
        programs = [
            ("9001", "2688761896", "夢疾風", 300),
            ("9002", "2688763176", "Stay on Course", 210),
            ("9003", "2688763177", "以下、勅命", 263),
        ]

        result = radio.match(albums, programs)

        self.assertEqual(result["2688761896"], {"track": "9001", "program": "2688761896", "seconds": 300})
        self.assertEqual(result["2688763176"]["track"], "9002")
        self.assertEqual(result["2688763177"]["track"], "9003")

    def test_station_match_rejects_a_duration_mismatch(self):
        albums = [{
            "songs": [
                {"name": "夢疾風", "url": "/api/audio?track=2688761896", "duration_ms": 300373},
                {"name": "Stay on Course", "url": "/api/audio?track=2688763176", "duration_ms": 210326},
                {"name": "以下、勅命", "url": "/api/audio?track=2688763177", "duration_ms": 262849},
            ]
        }]
        programs = [
            ("9001", "2688761896", "夢疾風", 300),
            ("9002", "2688763176", "Stay on Course", 240),
            ("9003", "2688763177", "以下、勅命", 263),
        ]

        self.assertEqual(radio.match(albums, programs), {})


if __name__ == "__main__":
    unittest.main()
