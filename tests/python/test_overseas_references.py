import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import pipelines.collectors.overseas_references as references


class OverseasReferenceTests(unittest.TestCase):
    def test_venue_apply_fills_empty_fields_and_preserves_curated_values(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            target = root / "data/sources/events/venue-profiles.json"
            target.parent.mkdir(parents=True)
            target.write_text(json.dumps({"profiles": {
                "new": {"sources": []},
                "curated": {"description_ja": "保留原文", "sources": []},
            }}, ensure_ascii=False), encoding="utf-8")
            archive = {"records": {
                "new": {"reference": {"url": "https://ja.wikipedia.org/wiki/Test", "language": "ja", "extract": "新资料"}},
                "curated": {"reference": {"url": "https://ja.wikipedia.org/wiki/Other", "language": "ja", "extract": "不覆盖"}},
            }}
            with patch.object(references, "ROOT", root):
                self.assertGreaterEqual(references.apply_venues(archive), 2)
            document = json.loads(target.read_text(encoding="utf-8"))
            self.assertEqual(document["profiles"]["new"]["description_ja"], "新资料")
            self.assertEqual(document["profiles"]["curated"]["description_ja"], "保留原文")

    def test_collect_history_keeps_previous_records_when_lookup_fails(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / "data/sources/racing").mkdir(parents=True)
            catalog = root / "data/generated/racing/catalog.json"
            catalog.parent.mkdir(parents=True, exist_ok=True)
            catalog.write_text(json.dumps({"people": {
                "person-a": {"sources": [{"url": "https://ja.wikipedia.org/wiki/A"}]}
            }}), encoding="utf-8")
            old = {"records": {"people:person-old": {"paragraphs": [{"text": "old"}]}}}
            with patch.object(references, "ROOT", root), patch.object(references, "wiki_extract", return_value=None):
                result = references.collect_history(old, 10)
            self.assertEqual(result, old["records"])


if __name__ == "__main__":
    unittest.main()
