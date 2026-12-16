import functools
import json
import math
import re
import shutil
import subprocess
import sys
import tempfile
import threading
import unittest
import wave
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

from pipelines.battle_assets.build_song_pool import REMASTER, build_pool, cover_preview, quiz_version, track_id
from pipelines.battle_assets.common import DATA, MANIFESTS, ROOT, characters, fetch_file, key, read_json
from pipelines.battle_assets.prepare_song_audio import measure, prepare
from pipelines.battle_assets.sync_solo_and_voice import active_segments, is_valid_quiz_voice, voice_rejection


class SongPoolTests(unittest.TestCase):
    def test_song_window_accepts_short_rests_and_rejects_an_empty_middle(self):
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / "clip.wav"
            for sparse in (False, True):
                with wave.open(str(source), "wb") as clip:
                    clip.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
                    for tenth in range(140):
                        active = tenth in (0, 139) if sparse else tenth % 26 < 20
                        sample = (8000 if active else 0).to_bytes(2, "little")
                        clip.writeframes(sample * 800)
                if sparse:
                    with self.assertRaises(ValueError):
                        measure(source)
                else:
                    end, start = measure(source)
                    self.assertGreater(end - start, 10.0)

    def test_full_song_library_rejects_truncated_tracks_and_reuses_complete_files(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            incoming = root / "song" / "incoming"
            incoming.mkdir(parents=True)
            pool = {"songs": []}
            for track, seconds, expected in [(1, 65, 65), (2, 14, 14), (3, 60, 200)]:
                with wave.open(str(incoming / f"{track}.wav"), "wb") as audio:
                    audio.setparams((1, 2, 8000, 0, "NONE", ""))
                    audio.writeframes(bytes([0, 32, 0, 32, 0, 224, 0, 224]) * (2000 * seconds))
                pool["songs"].append({"track_id": str(track), "duration_sec": expected})
            prepare(pool, root, "", 1)
            path = root / "song" / "full" / "index.json"
            index = read_json(path)
            self.assertEqual(set(index["tracks"]), {"1", "2"})
            self.assertEqual(index["missing"], {"3": "incomplete_recording"})
            self.assertFalse((path.parent / "3.mp3").exists())
            for track, seconds in (("1", 65), ("2", 14)):
                row = index["tracks"][track]
                self.assertAlmostEqual(row["duration_sec"], seconds, places=1)
                self.assertEqual(row["bitrate"], 128000)
                self.assertEqual((root / row["file"]).stat().st_size, row["bytes"])
                (incoming / f"{track}.wav").unlink()
            stamp = path.stat().st_mtime_ns
            prepare(pool, root, "", 1)
            self.assertEqual(path.stat().st_mtime_ns, stamp)

    def test_generated_pool_matches_current_catalog_and_excludes_variants(self):
        pool = read_json(MANIFESTS / "song-pool.json")
        catalog = read_json(DATA / "generated/song-catalog.json")["songs"]
        characters_by_id = {row["id"] for row in characters() if row.get("role_type") == "uma"}
        expected = build_pool(catalog, read_json(DATA / "sources/music/albums.json"), read_json(DATA / "sources/music/lyrics.json"),
                              read_json(DATA / "sources/music/lyric-timings.json")["versions"], characters_by_id,
                              durations={row["track_id"]: row["duration_sec"] for row in pool["songs"]},
                              creators=read_json(DATA / "generated/creator-catalog.json")["creators"],
                              events=read_json(DATA / "generated/events-catalog.json")["events"])
        self.assertEqual(pool["songs"], expected)
        self.assertEqual(pool["count"], len(pool["songs"]))
        self.assertGreater(pool["count"], 200)
        self.assertEqual(len({r["id"] for r in pool["songs"]}), pool["count"])
        self.assertEqual(len({key(r["title"]) for r in pool["songs"]}), pool["count"])
        lookup = {s["id"]: s for s in catalog}
        remasters = []
        for row in pool["songs"]:
            with self.subTest(title=row["title"]):
                song = lookup[row["id"]]
                original = next(v for v in song["versions"] if v["id"] == song["original_version_id"])
                self.assertFalse(original["instrumental"])
                self.assertNotEqual(original.get("content_type"), "spoken")
                self.assertEqual(original["version_label"],
                                 "2021 Remastered Version" if key(row["title"]) == REMASTER else "")
                self.assertNotRegex(original["title"], r"(?i)game.size|short.ver|tv.size|solo.ver|instrumental")
                self.assertNotEqual(row["title"], "Umapyoi Legend")
                self.assertNotIn("セリフ", original["title"])
                self.assertTrue(row["character_ids"])
                self.assertTrue(set(row["character_ids"]).issubset(characters_by_id))
                self.assertTrue(row["cover"])
                self.assertTrue((ROOT / row["cover_preview"].lstrip("/")).is_file())
                self.assertRegex(row["cover_preview"], r"^/media/music/previews/[a-f0-9]{20}-160\.webp$")
                self.assertTrue(any(r["audio_url"] == row["audio_url"] for r in original["releases"]))
                self.assertRegex(row["track_id"], r"^[0-9]+$")
                self.assertEqual(row["track_id"], track_id(row["audio_url"]))
                self.assertEqual(row["first_audible_sec"], 0.0)
                self.assertGreater(row["duration_sec"], 0)
                starts = [line["t"] for line in row["timed_lyrics"]]
                self.assertEqual(starts, sorted(starts))
                self.assertLessEqual(len(row["live_events"]), 4)
                if key(row["title"]) == REMASTER:
                    remasters.append(row)
        self.assertEqual([row["title"] for row in remasters], ["帝笑歌劇～讃えよ永久に～"])

    def test_dialogue_suffix_and_missing_thumbnail(self):
        for title in ("原曲 -セリフハナイヤツダロン-", "原曲（セリフなし）", "原曲 [セリフ入り]"):
            song = {"title": title, "original_version_id": "test", "versions": [{"id": "test", "title": title}]}
            self.assertIsNone(quiz_version(song))
        self.assertEqual(cover_preview("/media/music/albums/missing.webp"), "/media/music/albums/missing.webp")

    def test_proxy_and_netease_id_parsing(self):
        self.assertEqual(track_id("/api/audio?track=1234"), "1234")
        self.assertEqual(track_id("https://music.163.com/song?id=1234"), "1234")
        self.assertEqual(track_id("https://api.injahow.cn/meting/?server=netease&type=url&id=1234"), "1234")
        self.assertEqual(track_id("https://example.invalid/?id=1234"), "")
        self.assertEqual(track_id("/api/audio?track=1234&track=5"), "")


class VoiceTests(unittest.TestCase):
    names = ["スペシャルウィーク", "特别周", "小特"]
    voice = {"japanese": "明日も一緒に走りましょう", "chinese": "明天也一起跑步吧",
             "audio_path": "1001/home/042.mp3", "duration_sec": 1.2}

    def assert_rejected(self, reason, **overrides):
        record = {**self.voice, **overrides}
        self.assertEqual(voice_rejection(record, self.names), reason)
        self.assertFalse(is_valid_quiz_voice(record, self.names))

    def test_short_and_grunts(self):
        for japanese in ("……", " はぁ！ ", "うん、うん、うん", "あっ！えっ？ふふ、きゃっ、うわっ！", "よ ・ ん ・ も ・ じ"):
            with self.subTest(japanese=japanese):
                self.assert_rejected("short_or_grunt", japanese=japanese)
        self.assert_rejected("short_or_grunt", duration_sec=1.199)
        self.assert_rejected("short_or_grunt", duration_ms=1199)

    def test_intro_names_patterns_and_paths(self):
        for japanese in ("頑張れスペシャル・ウィーク！", "花子って言います！", "花子と申します！",
                         "俺は最強だぞ！", "私の名前は花子です"):
            with self.subTest(japanese=japanese):
                self.assert_rejected("self_intro", japanese=japanese)
        for chinese in ("欢迎特别周来参加", "我是这里的队长", "我叫做新同学", "大家叫我小特"):
            with self.subTest(chinese=chinese):
                self.assert_rejected("self_intro", chinese=chinese)
        for parent in ("TITLE", "self_intro"):
            self.assert_rejected("self_intro", audio_path=f"1001/{parent}/42.mp3")

    def test_singing_and_boundary(self):
        for parent in ("bgm_live", "SONG", "vocal"):
            self.assert_rejected("singing", audio_path=f"1001/{parent}/42.mp3")
        self.assert_rejected("singing", japanese="明日も♪一緒に♫走りましょう♪")
        self.assert_rejected("singing", japanese="明日も♪一緒に♫走りましょう")
        self.assertTrue(is_valid_quiz_voice({**self.voice, "japanese": "明日も走る"}, self.names))
        self.assertTrue(is_valid_quiz_voice({**self.voice, "duration_sec": None}, self.names))
        self.assertTrue(is_valid_quiz_voice({**self.voice, "japanese": "私は走るのが好きです"}, self.names))


class SoloTests(unittest.TestCase):
    def test_intersects_lyrics_gaps_and_sample_switches(self):
        parts = [{"time": 0, "center": "1"}, {"time": 1500, "center": "2"},
                 {"time": 2200, "center": "0"}, {"time": 3000, "center": "1"}]
        lyrics = [{"time": 500, "lyrics": "歌詞"}, {"time": 1800, "lyrics": ""},
                  {"time": 2800, "lyrics": "歌詞"}]
        self.assertEqual(active_segments(parts, lyrics, 4, "center", 0), [[.5, 1.5], [3, 4]])
        self.assertEqual(active_segments(parts, lyrics, 4, "center", 1), [[1.5, 1.8]])
        self.assertEqual(active_segments(parts, lyrics, 4, "left"), [])

    @unittest.skipUnless(shutil.which("ffmpeg"), "optional ffmpeg")
    def test_local_decoded_audio_and_offline_jsonl(self):
        script = ROOT / "pipelines/battle_assets/sync_solo_and_voice.py"
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source, out, manifests = (root / part for part in ("source", "out", "manifests"))
            source.mkdir()
            manifests.mkdir()
            for name in ("model-manifest.json", "song-pool.json"):
                shutil.copyfile(MANIFESTS / name, manifests / name)
            for file in ("ok.wav", "lead0.wav", "lead1.wav", "voice.wav"):
                with wave.open(str(source / file), "wb") as audio:
                    audio.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
                    period = b"".join(int(4096 * math.sin(2 * math.pi * n / 20)).to_bytes(2, "little", signed=True)
                                      for n in range(20))
                    audio.writeframes(period * 1600)
            with wave.open(str(source / "short.wav"), "wb") as audio:
                audio.setparams((1, 2, 8000, 0, "NONE", "not compressed"))
                audio.writeframes(b"\x00\x10" * 4800)
            (source / "live_catalog.json").write_text(json.dumps({"songs": [{
                "live_id": "1001", "title": "うまぴょい伝説", "oke_path": "ok.wav",
                "part": [{"time": 0, "center": 1}, {"time": 2000, "center": 2}],
                "lyrics": [{"time": 1000, "lyrics": "歌詞"}, {"time": 3000, "lyrics": ""}],
                "singers": [{"chara_num_id": 1001, "waves": {"0": "lead0.wav", "1": "lead1.wav"}}],
            }]}), encoding="utf-8")
            (source / "name.txt").write_text("1001|スペシャルウィーク|小特\n", encoding="utf-8")
            voice = {"id": "42", "chara_num_id": 1001, "category": "home",
                     "japanese": "明日も一緒に走ろう", "audio_path": "voice.wav"}
            jsonl = source / "voice_text_translations.jsonl"
            voice_rows = [voice, {**voice, "id": "43", "chinese": "大家好，我叫小特"},
                          {**voice, "id": "44", "audio_path": "short.wav"}]
            jsonl.write_text("".join(json.dumps(row) + "\n" for row in voice_rows), encoding="utf-8")
            run = functools.partial(subprocess.run, check=True, capture_output=True, text=True)
            command = [sys.executable, str(script), "--out-dir", str(out), "--manifest-dir", str(manifests)]
            run([*command, "--build-from-jsonl", str(jsonl)])
            index = read_json(manifests / "voice-manifest.json")
            self.assertTrue(index["index_only"])
            self.assertEqual(index["cleaning_stats"]["dropped_self_intro"], 1)
            self.assertFalse(out.exists())
            run([*command, "--source-dir", str(source)])
            solo = read_json(manifests / "solo-manifest.json")["songs"][0]
            # MP3 frame padding is reported differently by different FFmpeg builds.
            self.assertAlmostEqual(solo["duration_sec"], 4.0, delta=0.25)
            measured = solo["singers"][0]["active_segments"]
            self.assertEqual(len(measured), 1, measured)
            self.assertLessEqual(abs(round(measured[0][0] * 10) - 10), 1)
            self.assertLessEqual(abs(round(measured[0][1] * 10) - 30), 1)
            voice = read_json(manifests / "voice-manifest.json")["voices"][0]
            targets = [out / path for path in (solo["oke_path"], solo["singers"][0]["audio_path"], voice["audio_path"])]
            previous = [path.stat().st_mtime_ns for path in targets]
            run([*command, "--source-dir", str(source)])
            self.assertEqual(previous, [path.stat().st_mtime_ns for path in targets])
            run([*command, "--build-from-jsonl", str(jsonl)])
            rebuilt = read_json(manifests / "voice-manifest.json")
            self.assertEqual(rebuilt["voices"], [voice])
            self.assertEqual(rebuilt["cleaning_stats"]["dropped_short_or_grunt"], 1)
            self.assertEqual([row["id"] for row in rebuilt["measured_short"]], ["v-1001-44"])


class ResourceTests(unittest.TestCase):
    def test_http_range_resume_and_complete_file_reuse(self):
        requests = []
        content = b"0123456789"

        class Handler(BaseHTTPRequestHandler):
            def do_GET(self):
                requests.append((self.headers.get("Range"), self.headers.get("If-Range")))
                self.send_response(206)
                self.send_header("Content-Range", "bytes 4-9/10")
                self.send_header("Content-Length", "6")
                self.end_headers()
                self.wfile.write(content[4:])

            def log_message(self, *_):
                pass

        with tempfile.TemporaryDirectory() as directory, ThreadingHTTPServer(("127.0.0.1", 0), Handler) as server:
            worker = threading.Thread(target=server.serve_forever)
            worker.start()
            try:
                target = Path(directory) / "file.bin"
                target.with_suffix(".bin.part").write_bytes(content[:4])
                target.with_suffix(".bin.part.validator").write_text('"v1"')
                url = f"http://127.0.0.1:{server.server_port}/asset"
                fetch_file(url, target)
                fetch_file(url, target)
                self.assertEqual(target.read_bytes(), content)
                self.assertEqual(requests, [("bytes=4-", '"v1"')])
            finally:
                server.shutdown()
                worker.join()

    def test_three_module_imports_are_relative_and_resolve(self):
        vendor = ROOT / "src/web/vendor/three"
        matches = list(vendor.glob("*.js"))
        self.assertEqual({p.name for p in matches}, {
            "three.module.min.js", "GLTFLoader.js", "OrbitControls.js", "BufferGeometryUtils.js",
        })
        for path in matches:
            source = path.read_text(encoding="utf-8")
            self.assertLess(len(source.splitlines()), 1000)
            imports = re.findall(
                r"""(?:^|[;\n])\s*import\s*(?:(?:\{[^}]*\}|[\w$* ,]+)\s*from\s*)?['"]([^'"]+)['"]""",
                source,
            )
            for target in imports:
                self.assertTrue(target.startswith(("./", "../")), f"{path.name} imports {target}")
                self.assertTrue((path.parent / target).is_file(), target)

    @unittest.skipUnless(shutil.which("node"), "Node.js")
    def test_vendor_graph_executes_as_native_modules(self):
        with tempfile.TemporaryDirectory() as directory:
            vendor = Path(directory) / "three"
            shutil.copytree(ROOT / "src/web/vendor/three", vendor)
            (vendor / "package.json").write_text('{"type":"module"}', encoding="utf-8")
            subprocess.run(["node", "--input-type=module", "-e", """
                import assert from 'node:assert/strict';
                import { REVISION } from './three.module.min.js';
                import { GLTFLoader } from './GLTFLoader.js';
                import { OrbitControls } from './OrbitControls.js';
                import { mergeGeometries } from './BufferGeometryUtils.js';
                assert.equal(REVISION, '169');
                for (const exported of [GLTFLoader, OrbitControls, mergeGeometries])
                    assert.equal(typeof exported, 'function');
            """], cwd=vendor, check=True, capture_output=True, text=True)


if __name__ == "__main__":
    unittest.main()
