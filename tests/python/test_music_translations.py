import unittest

from pipelines.music_pipeline.translations import align_translation, build_patch


def fixture():
    lyrics = {
        "versions": {"v1": {"source_track_id": "2703864026", "document_id": "d1", "uses_all_lines": True}},
        "documents": {"d1": {"lines": [{"id": "l1", "text": "君と見た夢"}, {"id": "l2", "text": "明日へ走る"}]}},
    }
    timings = {"versions": {"v1": {"lines": [{"line_id": "l1", "start_ms": 1000}, {"line_id": "l2", "start_ms": 3000}]}}}
    return lyrics, timings


class MusicTranslationsTest(unittest.TestCase):
    def test_aligns_exact_original_and_translated_timestamps(self):
        lyrics, timings = fixture()
        mapping = align_translation(
            "[00:01.00]君と見た夢\n[00:03.00]明日へ走る",
            "[00:01.05]你我共见的梦\n[00:03.10]向着明天奔跑",
            [{"line_id": "l1", "text": "君と見た夢", "start_ms": 1000}, {"line_id": "l2", "text": "明日へ走る", "start_ms": 3000}],
        )
        assert mapping == {"l1": "你我共见的梦", "l2": "向着明天奔跑"}


    def test_rejects_cross_recording_text_or_large_timing_shift(self):
        canonical = [{"line_id": "l1", "text": "君と見た夢", "start_ms": 1000}, {"line_id": "l2", "text": "明日へ走る", "start_ms": 3000}]
        assert align_translation("[00:01.00]别的歌\n[00:03.00]明日へ走る", "[00:01.00]错误\n[00:03.00]翻译", canonical) is None
        assert align_translation("[00:01.00]君と見た夢\n[00:03.00]明日へ走る", "[00:04.00]你我共见的梦\n[00:06.00]向着明天奔跑", canonical) is None


    def test_patch_preserves_existing_manual_translation(self):
        lyrics, timings = fixture()
        lyrics["versions"]["v1"]["translation_by_id"] = {"l1": "人工译文"}
        payload = {"lrc": {"lyric": "[00:01.00]君と見た夢\n[00:03.00]明日へ走る"}, "tlyric": {"lyric": "[00:01.00]云端译文\n[00:03.00]向着明天奔跑"}}
        patch = build_patch("v1", "2703864026", payload, lyrics, timings)
        assert patch["translation_by_id"] == {"l1": "人工译文", "l2": "向着明天奔跑"}
        assert patch["translation_source_by_id"] == {"l2": "netease_tlyric"}


    def test_rejects_wrong_track_id_and_advertising_translation(self):
        lyrics, timings = fixture()
        payload = {"lrc": {"lyric": "[00:01.00]君と見た梦\n[00:03.00]明日へ走る"}, "tlyric": {"lyric": "[00:01.00]扫码关注\n[00:03.00]向着明天奔跑"}}
        assert build_patch("v1", "999", payload, lyrics, timings) is None
        assert build_patch("v1", "2703864026", payload, lyrics, timings) is None


    def test_rejects_timing_source_id_mismatch(self):
        lyrics, timings = fixture()
        timings["versions"]["v1"]["source_track_id"] = "other"
        payload = {"lrc": {"lyric": "[00:01.00]君と见た梦\n[00:03.00]明日へ走る"}, "tlyric": {"lyric": "[00:01.00]你我共见的梦\n[00:03.00]向着明天奔跑"}}
        assert build_patch("v1", "2703864026", payload, lyrics, timings) is None
