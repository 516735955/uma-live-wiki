#!/usr/bin/env python3

import importlib.util
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("pipelines.synchronization.sync_music_metadata", ROOT / "pipelines" / "synchronization" / "sync_music_metadata.py")
SYNC = importlib.util.module_from_spec(SPEC)
assert SPEC.loader is not None
SPEC.loader.exec_module(SYNC)


class MusicMetadataSyncTest(unittest.TestCase):
    def test_overdue_timeouts_progress_without_starving_unchecked_metadata(self):
        from pipelines.music_pipeline.cli import metadata_batch
        rows = [(str(i), {}) for i in range(12)]
        result = metadata_batch(rows, {'7', '8', '9', '10'}, 6)
        self.assertEqual([row[0] for row in result], ['7', '8', '9', '0', '1', '2'])
        self.assertEqual(metadata_batch(rows, {'0', '2'}, 4), [rows[i] for i in (0, 2, 1, 3)])

    def test_split_refrain_uses_first_real_timestamp_and_retains_repeat_order(self):
        from pipelines.music_pipeline.lyrics import align_provider_lines
        source = [{"text": text, "start_ms": index * 1500}
                  for index, text in enumerate(["intro", "rain", "fall", "wind", "rainfall"])]
        rows = align_provider_lines(source, ["rainfall", "wind", "rainfall"])
        self.assertEqual([row["start_ms"] for row in rows], [1500, 4500, 6000])
        self.assertFalse(align_provider_lines(source, ["unrelated words"]))
        joined = align_provider_lines([{"text": "Sky cloud", "start_ms": 810}], ["Sky", "cloud"])
        self.assertEqual([row["start_ms"] for row in joined], [810, 810])

    def test_lyrimuse_candidate_prefers_timed_high_score_result(self):
        from pipelines.music_pipeline.lyrimuse import _candidate, _matches_identity
        result = _candidate({"candidates": [
            {"score": 99, "lyrics": "plain line"},
            {"score": 20, "lyrics": "[00:01.00]timed line"},
        ]})
        self.assertEqual(result["_lines"][0]["text"], "timed line")
        self.assertEqual(result["_lines"][0]["start_ms"], 1000)
        self.assertTrue(_matches_identity({"title": "Song A", "artist": "Singer"}, {
            "version_title": "Song A", "artists": ["Singer"],
        }))
        self.assertFalse(_matches_identity({"title": "Other Song"}, {"version_title": "Song A"}))

    def test_lyrimuse_yrc_keeps_word_timing(self):
        from pipelines.music_pipeline.lyrimuse import _candidate, _valid_timing
        result = _candidate({"candidates": [{
            "score": 10,
            "lyrics_yrc": "[1000,500](1000,200,0)逐(1200,300,0)字",
        }]})
        self.assertEqual(result["_lines"][0]["text"], "逐字")
        self.assertEqual(result["_lines"][0]["end_ms"], 1500)
        self.assertEqual(result["_lines"][0]["words"][1]["start_ms"], 1200)
        self.assertTrue(_valid_timing(result["_lines"], {"duration_ms": 2000}))
        self.assertFalse(_valid_timing([{"start_ms": 100, "end_ms": 500,
                                         "words": [{"start_ms": 100, "end_ms": 600, "text": "x"}]}],
                                       {"duration_ms": 2000}))

    def test_lyrimuse_allows_simultaneous_harmony_lines(self):
        from pipelines.music_pipeline.lyrimuse import _valid_timing
        self.assertTrue(_valid_timing([
            {"text": "Lead", "start_ms": 100, "end_ms": 600},
            {"text": "Harmony", "start_ms": 100, "end_ms": 600},
        ], {"duration_ms": 2000}))

    def test_engine_health_is_explicit_when_lyrimuse_is_missing(self):
        from pipelines.music_pipeline import cli
        status = cli.lyrimuse_engine_status("/definitely/missing/lyrimuse-engine")
        self.assertEqual(status["status"], "unavailable")
        self.assertNotIn("binary", status)

    def test_repair_cannot_transfer_another_versions_timing_or_replace_manual_text(self):
        from pipelines.music_pipeline.cli import repair_lyrics
        lyrics = {"versions": {"v": {"manual": True, "lines": ["One", "Two"]}}}
        clocks = {"versions": {}}
        unrelated = {"lines": [{"text": "Other", "start_ms": 1000}]}
        self.assertFalse(repair_lyrics("v", unrelated, lyrics, clocks))
        self.assertNotIn("v", clocks["versions"])
        self.assertEqual(lyrics["versions"]["v"]["lines"], ["One", "Two"])
        clocks["versions"]["v"] = {"manual": True}
        self.assertFalse(repair_lyrics("v", {"lines": [{"text": "One", "start_ms": 200},
                                                      {"text": "Two", "start_ms": 400}]}, lyrics, clocks))

    def test_recording_credits_are_not_sung_lines(self):
        from pipelines.music_pipeline.recordings import choose_candidate
        recording = {'tracks': ['one'], 'artists': ['Alice', 'Bob']}
        payload = {'one': {'lrc': {'lyric': '[00:01.00]役A(Alice) 役B(Bob)\n[00:02.00]歌の本文（合いの手）\n[00:03.00]役C(Other) 役D(Unknown)'}}}
        _, lines, _ = choose_candidate(recording, payload)
        self.assertEqual([line['start_ms'] for line in lines], [2000, 3000])
        self.assertEqual(lines[0]['text'], '歌の本文（合いの手）')

    def test_utaten_preserves_multiple_people_in_the_same_role(self):
        docs = ({'creators': []}, {'versions': {'one': {'credits': [{'role': 'composer', 'name': 'Alice'}]}}}, {'versions': {}}, {'versions': {}})
        result = {'credits': [{'role': 'composer', 'name': 'Bob'}], 'source_url': 'https://example.test/song'}
        _, credits, _, _ = SYNC.apply_utaten_results({'one': {'instrumental': True}}, {'one': result}, *docs)
        self.assertEqual([row['name'] for row in credits['versions']['one']['credits']], ['Alice', 'Bob'])

    def test_wrapping_deduplication_preserves_source_and_timestamps(self):
        recordings = {"split": {"song_id": "one"}, "joined": {"song_id": "one"}}
        lyrics = {"versions": {
            "split": {"lines": ["Hello", "world！", "Next"]},
            "joined": {"lines": ["Hello world!", "Next"]},
        }}
        timings = {"versions": {"joined": {"lines": [
            {"text": "Hello world!", "start_ms": 100}, {"text": "Next", "start_ms": 900},
        ]}}}
        normalized, aligned = SYNC.canonicalize_lyrics(recordings, lyrics, timings)
        self.assertEqual(len(normalized["documents"]), 1)
        self.assertEqual(normalized["versions"]["joined"]["raw_lines"], ["Hello world!", "Next"])
        self.assertEqual([line["start_ms"] for line in aligned["versions"]["joined"]["lines"]], [100, 900])
        # A split second line has no independent seek point.
        self.assertEqual(aligned["versions"]["joined"]["alignment"], "partial")
        self.assertEqual(SYNC.timing_line_positions(["A", "missing", "C"], ["A", "B", "C"]), [0, None, 2])

    def test_canonicalization_preserves_word_timing_and_flags_bad_duration(self):
        recordings = {"song": {"duration_ms": 1200}}
        lyrics = {"versions": {"song": {"lines": ["A", "B"]}}}
        timings = {"versions": {"song": {"lines": [
            {"text": "A", "start_ms": 100, "end_ms": 500,
             "words": [{"text": "A", "start_ms": 100, "end_ms": 500}]},
            {"text": "B", "start_ms": 600, "end_ms": 4000},
        ]}}}
        _, aligned = SYNC.canonicalize_lyrics(recordings, lyrics, timings)
        row = aligned["versions"]["song"]
        self.assertEqual(row["lines"][0]["words"][0]["end_ms"], 500)
        self.assertEqual(row["alignment"], "partial")
        self.assertEqual(row["timing_quality"], "out_of_range")

    def test_stationary_clock_is_not_a_timed_transcript(self):
        lyrics = {"versions": {"song": {"lines": ["A", "B", "C"]}}}
        for last, rejected in [(0, True), (900, False)]:
            timings = {"versions": {"song": {"lines": [
                {"text": "A", "start_ms": 0},
                {"text": "B", "start_ms": 0},
                {"text": "C", "start_ms": last},
            ]}}}
            _, aligned = SYNC.canonicalize_lyrics({"song": {"duration_ms": 1200}}, lyrics, timings)
            self.assertEqual(aligned["versions"]["song"].get("timing_quality") == "out_of_range", rejected)

    def test_lyric_normalization_unifies_source_punctuation(self):
        self.assertEqual(
            SYNC.normalize_lyric_lines([
                "Don’t stop！ No,don’t stop’til finish！！，",
                "やっとみんな会えたね，",
            ]),
            [
                "Don't stop！ No, don't stop 'til finish！！",
                "やっとみんな会えたね",
            ],
        )

    def test_canonical_lyrics_share_lines_and_keep_recording_timings(self):
        recordings = {
            "full": {"song_id": "song-one"},
            "short": {"song_id": "song-one"},
        }
        lyrics = {"schema_version": 1, "versions": {
            "full": {"language": "ja", "lines": ["A", "B", "C"], "source": "one"},
            "short": {"language": "ja", "lines": ["A，", "C，"], "source": "two"},
        }}
        timings = {"schema_version": 1, "versions": {
            "short": {"lines": [
                {"start_ms": 100, "text": "A，"},
                {"start_ms": 300, "text": "C，"},
            ], "source": "two"},
        }}

        migrated_lyrics, migrated_timings = SYNC.canonicalize_lyrics(recordings, lyrics, timings)

        self.assertEqual(migrated_lyrics["schema_version"], 2)
        self.assertEqual(
            migrated_lyrics["versions"]["full"]["document_id"],
            migrated_lyrics["versions"]["short"]["document_id"],
        )
        self.assertEqual(len(migrated_lyrics["documents"]), 1)
        self.assertEqual(len(migrated_lyrics["versions"]["short"]["line_ids"]), 2)
        self.assertEqual([line["start_ms"] for line in migrated_timings["versions"]["short"]["lines"]], [100, 300])
        self.assertEqual(migrated_timings["versions"]["short"]["alignment"], "complete")

        line = next(iter(migrated_lyrics["documents"].values()))["lines"][0]
        reading = [{"text": line["text"], "kana": "", "romaji": "a"}]
        migrated_lyrics["reading_tokens_by_id"] = {line["id"]: reading, "deleted-line": reading}
        rebuilt, _ = SYNC.canonicalize_lyrics(recordings, migrated_lyrics, migrated_timings)
        self.assertEqual(rebuilt["reading_tokens_by_id"], {line["id"]: reading})

    def test_credit_merge_only_fills_blank_roles(self):
        existing = {"versions": {"recording": {
            "credits": [{"role": "composer", "name": "人工确认作曲"}],
            "source": "existing",
        }}}
        incoming = {"recording": {
            "credits": [
                {"role": "composer", "name": "自动来源作曲"},
                {"role": "lyricist", "name": "新增作词"},
            ],
            "source": "community",
        }}

        SYNC.merge_credit_rows(existing, incoming)

        self.assertEqual(existing["versions"]["recording"]["credits"], [
            {"role": "composer", "name": "人工确认作曲"},
            {"role": "lyricist", "name": "新增作词"},
        ])
        self.assertEqual(existing["versions"]["recording"]["source"], "existing")
        self.assertEqual(existing["versions"]["recording"]["supplemental_sources"], ["community"])

    def test_manual_credit_row_is_never_changed(self):
        existing = {"versions": {"recording": {
            "manual": True,
            "credits": [{"role": "composer", "name": "人工确认作曲"}],
        }}}
        SYNC.merge_credit_rows(existing, {"recording": {
            "credits": [{"role": "lyricist", "name": "自动来源作词"}],
            "source": "community",
        }})
        self.assertEqual(len(existing["versions"]["recording"]["credits"]), 1)

    def test_ambiguous_recording_title_is_not_guessed(self):
        recordings = {
            "a": {"version_id": "a", "version_title": "Same Song", "releases": []},
            "b": {"version_id": "b", "version_title": "Same Song", "releases": []},
        }
        self.assertEqual(SYNC.match_recording_version("Same Song", recordings), "")

    def test_wiki_lyrics_use_japanese_column_only(self):
        source = """{{Song
| title_jp = テスト曲
}}
== Lyrics ==
{| class="wikitable lyrics"
! Kanji !! Romaji !! English
|-
| {{Singer}}日本語一行目<br>日本語二行目
| romaji
| English
|-
| 日本語三行目<br>日本語四行目
| romaji
| English
|}
"""
        version_id, lines = SYNC.parse_wiki_song(
            {"wikitext": source, "title": "Test Song"},
            {SYNC.folded_title("テスト曲"): "version-test"},
        )
        self.assertEqual(version_id, "version-test")
        self.assertEqual(lines, ["日本語一行目", "日本語二行目", "日本語三行目", "日本語四行目"])

    def test_creator_rows_merge_typographic_apostrophe_variants(self):
        existing = {"creators": [
            {"id": "creator-heart", "name": "Heart's Cry", "aliases": []},
            {"id": "creator-heart-curly", "name": "Heart’s Cry", "aliases": []},
        ]}
        credits = {"versions": {
            "original": {"credits": [{"role": "composer", "name": "Heart’s Cry"}]},
            "short": {"credits": [{"role": "arranger", "name": "Heart's Cry"}]},
        }}

        rows = SYNC.creator_rows(credits, existing)

        self.assertEqual(rows, [{
            "id": "creator-heart",
            "name": "Heart's Cry",
            "aliases": ["Heart’s Cry"],
            "type": "person",
            "affiliations": [],
        }])
        self.assertEqual(credits["versions"]["original"]["credits"][0]["name"], "Heart's Cry")
        self.assertEqual(credits["versions"]["original"]["credits"][0]["creator_id"], "creator-heart")

    def test_creator_sync_preserves_animation_profiles_without_song_credits(self):
        credited = {"id": "creator-music", "name": "音楽担当", "aliases": [],
                    "anime_staff": True, "sources": ["https://example.com/staff"],
                    "image": "/portrait.jpg", "bio": "动画音乐担当。"}
        uncredited = {"id": "creator-producer", "name": "音楽制作", "aliases": [],
                      "type": "person", "anime_staff": True}
        credits = {"versions": {"song": {"credits": [{"role": "composer", "name": "音楽担当"}]}}}

        rows = {row["id"]: row for row in SYNC.creator_rows(credits, {"creators": [credited, uncredited]})}

        for key in ("anime_staff", "sources", "image", "bio"):
            self.assertEqual(rows["creator-music"][key], credited[key])
        self.assertTrue(rows["creator-producer"]["anime_staff"])

    def test_remixer_is_inferred_only_from_an_explicit_named_title(self):
        self.assertEqual(
            SYNC.inferred_remix_credit("GIRLS' LEGEND U (AJURIKA Remix)"),
            {"role": "remixer", "name": "AJURIKA"},
        )
        self.assertIsNone(SYNC.inferred_remix_credit("GIRLS' LEGEND U (Remix Ver.)"))
        self.assertIsNone(SYNC.inferred_remix_credit("GIRLS' LEGEND U"))

    def test_automatic_combined_names_are_split_and_deduplicated(self):
        credits = {"versions": {
            "recording": {
                "credits": [
                    {"role": "arranger", "name": "本田晃弘", "affiliation": "Cygames"},
                    {"role": "arranger", "name": "本田晃弘(Cygames) , 加藤慶久"},
                ]
            },
            "manual": {
                "manual": True,
                "credits": [{"role": "lyricist", "name": "A, B"}],
            },
        }}

        SYNC.normalize_automatic_credit_rows(credits)

        self.assertEqual(credits["versions"]["recording"]["credits"], [
            {"role": "arranger", "name": "本田晃弘", "affiliation": "Cygames"},
            {"role": "arranger", "name": "加藤慶久"},
        ])
        self.assertEqual(credits["versions"]["manual"]["credits"][0]["name"], "A, B")

    def test_unbalanced_affiliation_parentheses_are_repaired(self):
        credits = {"versions": {
            "recording": {
                "credits": [
                    {"role": "arranger", "name": "内田哲也)", "affiliation": "Cygames"},
                    {"role": "arranger", "name": "滝澤俊輔 (TRYTONELABO", "affiliation": "Cygames"},
                ]
            }
        }}

        SYNC.normalize_automatic_credit_rows(credits)

        self.assertEqual(credits["versions"]["recording"]["credits"], [
            {"role": "arranger", "name": "内田哲也", "affiliation": "Cygames"},
            {"role": "arranger", "name": "滝澤俊輔", "affiliation": "TRYTONELABO"},
        ])

    def test_track_id_reads_local_audio_proxy_urls(self):
        self.assertEqual(SYNC.track_id("/api/audio?track=3451852433"), "3451852433")
        self.assertEqual(SYNC.track_id("https://example.test/?server=netease&type=url&id=3461009981"), "3461009981")
        self.assertEqual(SYNC.track_id("/media/music/albums/LACA-25308.jpg"), "")

    def test_plain_lyrics_are_used_when_no_timestamps_exist(self):
        raw = "[ti:繚乱縁舞]\n作词 : 安部大希/GAK\n作曲 : 安部大希/GAK\n\n舞い 祈れ 舞い 願え\n勇往邁進\n"
        lines, credits = SYNC.parse_plain_lyric(raw)
        self.assertEqual([line["text"] for line in lines], ["舞い 祈れ 舞い 願え", "勇往邁進"])
        self.assertTrue(all("start_ms" not in line for line in lines))
        self.assertEqual([(row["role"], row["name"]) for row in credits], [
            ("lyricist", "安部大希"),
            ("lyricist", "GAK"),
            ("composer", "安部大希"),
            ("composer", "GAK"),
        ])

    def test_plain_lyric_placeholders_are_ignored(self):
        lines, _ = SYNC.parse_plain_lyric("纯音乐，请欣赏\nSorry，此歌曲暂无文本歌词。\n")
        self.assertEqual(lines, [])

    def test_malformed_timed_response_is_not_treated_as_plain_lyrics(self):
        raw = "[00:00.00-1] 作词: マイクスギヤマ\n[00:00.00-1] 作曲: 東大路憲太\n"
        lines, credits = SYNC.parse_plain_lyric(raw)
        self.assertEqual(lines, [])
        self.assertEqual(credits, [])

    def test_timed_placeholder_line_is_ignored(self):
        lines, _ = SYNC.parse_lyric("[00:05.00]纯音乐, 请欣赏\n[00:10.00]本当の歌詞\n")
        self.assertEqual([line["text"] for line in lines], ["本当の歌詞"])

    def test_choose_candidate_falls_back_to_plain_lyrics(self):
        from pipelines.music_pipeline.recordings import choose_candidate
        recording = {"tracks": ["plain"], "artists": []}
        payload = {"plain": {"lrc": {"lyric": "作词 : Alice\n\n歌の一行目\n歌の二行目"}}}
        track, lines, credits = choose_candidate(recording, payload)
        self.assertEqual(track, "plain")
        self.assertEqual([line["text"] for line in lines], ["歌の一行目", "歌の二行目"])
        self.assertEqual(credits, [{"role": "lyricist", "name": "Alice"}])


if __name__ == "__main__":
    unittest.main()
