"""Exercise source updates and concurrent publication without network calls."""
import json
import io
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from pipelines.localization.event_localization import apply_localizations
from pipelines.synchronization.publish_event_sources import preserve_collaborator_changes, parse_source, merge_localizations, source_content
from pipelines.events_pipeline import program_discovery
from pipelines.collectors.overseas_programs import export_programs


class EventLocalizationTests(unittest.TestCase):
    def test_character_short_resolves_pending_cast_without_adding_presenters(self):
        from pipelines.events_pipeline.program_merge import apply_additive_program_refresh
        title = '【ウマ娘の日常】「例」編'
        old = dict(id='sample', video_id='abcdefghijk', title=title, source_kind='official_youtube',
                   date='2026-12-24', cast=[], cast_status='pending', metadata_checked_at=100)
        fresh = dict(old, cast_status=program_discovery.video_cast_status(title, []), metadata_checked_at=200)
        for current, expected in [(old, 'character_only'), (dict(old, manual_fields=['cast']), 'pending'),
                                  (dict(old, metadata_checked_at=300), 'pending')]:
            merged, _ = apply_additive_program_refresh({'programs': [current]}, {'programs': [fresh]})
            self.assertEqual(merged['programs'][0]['cast_status'], expected)
        self.assertEqual(program_discovery.video_cast_status('生放送', []), 'pending')
        self.assertEqual(program_discovery.video_cast_status(title, [{'name': 'MC'}]), 'verified')

    def test_previously_checked_short_survives_a_watch_page_outage(self):
        from pipelines.events_pipeline.events import apply_overrides
        video, title = 'abcdefghijk', '【ウマ娘の日常】「例」編'
        row = dict(id='short', series_id='official-special', title=title, date='2020-11-02',
                   source_kind='official_youtube', source_url='https://www.youtube.com/watch?v=' + video,
                   video_id=video, metadata_checked_at=100, cast_status='pending', cast=[])
        observed = dict(programs=[], channel_available=True, portal_titles={video: title}, feed_errors=0,
                        channel_titles={video: title}, errors=['metadata'], missing_metadata={video}, new_candidates={video})
        with tempfile.TemporaryDirectory() as folder, patch.object(program_discovery, 'refresh_programs', return_value=observed), \
                patch.object(program_discovery, 'official_news_programs', return_value=[]):
            path = Path(folder) / 'programs.json'
            for checked in (0, 100):
                path.write_text(json.dumps({'programs': [dict(row, metadata_checked_at=checked)]}))
                export_programs(path)
                result = json.loads(path.read_bytes())
                self.assertEqual(result['errors'], 0 if checked else 1)
                self.assertEqual(result['programs'][0]['metadata_checked_at'], checked)
            self.assertEqual(result['programs'][0]['cast_status'], 'character_only')
            from pipelines.collectors import crawl_official_programs as receiver
            root = Path(folder)
            snapshot = root / 'data/auto_update/overseas/programs.json'
            snapshot.parent.mkdir(parents=True)
            path.rename(snapshot)
            domestic = root / 'official-programs.json'
            domestic.write_text(json.dumps({'programs': [row]}))
            with patch.object(receiver, 'ROOT', root), patch.object(receiver, 'EVENTS_DIR', root), \
                    patch.object(receiver, 'refresh_programs', side_effect=lambda **kw: dict(
                        programs=[], channel_available=False, errors=[])):
                self.assertEqual(receiver.refresh_recent(), 0)
                self.assertEqual(json.loads(domestic.read_bytes())['programs'][0]['cast_status'], 'character_only')
                with patch.object(receiver, 'atomic_json') as write:
                    receiver.refresh_recent()
                    write.assert_not_called()
        event = dict(id='short', kind='official_program', sessions=[{'label': '本期节目', 'character_ids': []}])
        apply_overrides([event], {'event_patches': {'short': {'character_ids': ['sample']}}}, None)
        self.assertEqual(event['sessions'][0]['character_ids'], ['sample'])
        self.assertFalse(event['cast'])

    def test_publication_ignores_clocks_and_source_formatting_but_keeps_real_changes(self):
        before = {"refreshed_at": "old", "coverage": {"pending": 1},
                  "events": [{"date_zh": "2027-01-19 (火)", "times": "開演 19:00 終演 22:00",
                              "actors": [{"name": "A", "url": "/actors/A/1"}, {"name": "B", "url": "/actors/B/2"}]}]}
        incoming = json.loads(json.dumps(before))
        incoming["refreshed_at"] = "new"
        incoming["coverage"]["pending"] = 2
        incoming["events"][0]["date_zh"] = "2027-01-19\u00a0(火)"
        incoming["events"][0]["times"] += " ※終演時間はあくまでも目安になります"
        incoming["events"][0]["actors"].reverse()
        self.assertEqual(source_content(before), source_content(incoming))
        incoming["events"][0]["times"] = "開演 19:30 終演 22:00"
        self.assertNotEqual(source_content(before), source_content(incoming))

    def test_listing_keeps_holiday_detail_without_hiding_schedule_or_lineup_changes(self):
        from pipelines.collectors.crawl_events import merge_listing
        detail = dict(date='2027-02-23', date_zh='2027-02-23\u00a0(火・祝日)', times='開演 18:00')
        listing = dict(date='2027-02-23', date_zh='2027-02-23 (火)')
        self.assertEqual(merge_listing(detail, listing), detail)
        changed = merge_listing(detail, dict(listing, times='開演 19:00', actors=[{'name': 'A'}]))
        self.assertEqual(changed['times'], '開演 19:00')
        self.assertEqual(changed['actors'], [{'name': 'A'}])
        moved = dict(date='2027-02-24', date_zh='2027-02-24 (水)')
        self.assertEqual(merge_listing(detail, moved)['date_zh'], moved['date_zh'])

    def test_actor_rename_reuses_the_accepted_identity_and_historical_name(self):
        from pipelines.collectors.crawl_events import merge_listing, preserve_actor_names
        accepted = [{"name": "城木玲亜", "url": "https://www.eventernote.com/actors/城木玲亜/32808"}]
        incoming = [{"name": "repi", "url": "https://www.eventernote.com/actors/repi/32808"}]
        merged = merge_listing({"actors": accepted}, {"actors": incoming})
        self.assertEqual(merged["actors"], accepted)
        self.assertEqual(preserve_actor_names(accepted, incoming)[0]["name"], "城木玲亜")

    def test_official_gameplay_feed_keeps_exact_time_and_channel(self):
        channel = 'UC' + 'a' * 22
        raw = f'''<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015">
        <entry><yt:videoId>abcdefghijk</yt:videoId><yt:channelId>{channel}</yt:channelId>
        <title>【ゲーム実況】新作</title><published>2026-10-30T09:00:01+00:00</published></entry></feed>'''.encode()
        with patch.dict(program_discovery._CHANNEL_FEEDS, {channel:raw}, clear=True):
            row = program_discovery.public_prerecorded_feed_metadata('abcdefghijk', channel)
            self.assertEqual(program_discovery._approximate_date(row), '2026-10-30')
            self.assertEqual(row['release_raw'], '2026-10-30T09:00:01+00:00')
            with self.assertRaises(ValueError): program_discovery.public_prerecorded_feed_metadata('another-id', channel)
        with patch.dict(program_discovery._CHANNEL_FEEDS, {channel:raw.replace('【ゲーム実況】'.encode(), '【ウマ娘の日常】'.encode())}, clear=True):
            self.assertEqual(program_discovery.public_prerecorded_feed_metadata('abcdefghijk', channel)['id'], 'abcdefghijk')
        with patch.dict(program_discovery._CHANNEL_FEEDS, {channel:raw.replace('【ゲーム実況】'.encode(), '【生放送】'.encode())}, clear=True):
            with self.assertRaises(ValueError): program_discovery.public_prerecorded_feed_metadata('abcdefghijk', channel)
    def test_publication_keeps_reviewed_copy_and_actual_translator(self):
        reviewed = {'records': {'manual': {'title_ja': '同じ原文', 'title_zh': '人工修正', 'translator': 'assistant'}}}
        runtime = {'records': {
            'manual': {'title_ja': '同じ原文', 'title_zh': '机器版本', 'title_translator': 'baidu'},
            'source': {'summary_ja': '已是中文', 'summary_zh': '已是中文', 'summary_translator': 'source'},
            'new': {'summary_ja': '新しい説明', 'summary_zh': '人工新译文', 'summary_translator': 'assistant'},
            'legacy': {'title_ja': '不明な翻訳', 'title_zh': '旧缓存译文'},
        }}
        merge_localizations(reviewed, runtime)
        self.assertEqual(reviewed['records']['manual']['title_zh'], '人工修正')
        self.assertEqual(reviewed['records']['source']['summary_translator'], 'source')
        self.assertEqual(reviewed['records']['new']['summary_translator'], 'assistant')
        self.assertEqual(reviewed['records']['legacy']['title_translator'], 'unknown')

    def test_stale_metadata_cannot_replace_fresh_fields_or_high_resolution_thumbnail(self):
        from pipelines.events_pipeline.program_merge import apply_additive_program_refresh
        old = {'id': 'p', 'title': 'ぱかライブTV Vol.1', 'date': '2026-01-01', 'video_id': 'abcdefghijk',
               'source_kind': 'official_youtube', 'metadata_checked_at': 200,
               'thumbnail': 'https://i.ytimg.com/vi/abcdefghijk/maxresdefault.jpg', 'duration': 90,
               'summary': '已核实简介', 'published_time': '19:00', 'manual_fields': ['title', 'published_time', 'cast'],
               'cast': [{'name': '人工出演者'}]}
        stale = {**old, 'metadata_checked_at': 100, 'summary': '旧简介', 'duration': 80,
                 'thumbnail': 'https://i.ytimg.com/vi/abcdefghijk/hqdefault.jpg', 'title': '旧标题',
                 'published_time': '18:00', 'cast': [{'name': '旧出演者'}]}
        merged, _ = apply_additive_program_refresh({'programs': [old]}, {'programs': [stale]})
        self.assertEqual(merged['programs'][0], old)
        fresh = {**old, 'metadata_checked_at': 300, 'summary': '来源新简介',
                 'thumbnail': 'https://i2.ytimg.com/vi/abcdefghijk/hqdefault.jpg'}
        merged, _ = apply_additive_program_refresh({'programs': [old]}, {'programs': [fresh]})
        self.assertEqual(merged['programs'][0]['summary'], '来源新简介')
        self.assertEqual(merged['programs'][0]['thumbnail'], old['thumbnail'])

    def test_complete_past_program_uses_listing_change_signal_and_expiry(self):
        existing = {'title': 'ぱかライブTV Vol.1', 'date': '2020-01-01', 'cast_status': 'verified',
                    'metadata_checked_at': program_discovery.pipeline_common.time.time()}
        listing = {'id': 'abcdefghijk', 'title': '「ウマ娘」ぱかライブTV Vol.1'}
        with patch.object(program_discovery, 'cached_video_metadata', return_value=None):
            self.assertFalse(program_discovery.existing_metadata_is_due(existing, listing))
            self.assertTrue(program_discovery.existing_metadata_is_due(existing, {**listing, 'title': 'ぱかライブTV Vol.2'}))
            self.assertTrue(program_discovery.existing_metadata_is_due({**existing, 'metadata_checked_at': 1}, listing))
    def test_publication_preserves_historical_javascript_data_syntax(self):
        source = "window.CHAR_DETAIL = {demo: {html: '中文简介'}};"
        self.assertEqual(parse_source('data/sources/characters/character-detail-data.js', source), {'demo': {'html': '中文简介'}})
    def test_official_watch_fallback_validates_identity_and_uses_broadcast_date(self):
        player = {'videoDetails': {'videoId': 'abcdefghijk', 'channelId': 'official',
                                  'title': '番組', 'shortDescription': '公式番組', 'lengthSeconds': '60'},
                  'microformat': {'playerMicroformatRenderer': {
                      'publishDate': '2026-10-13T12:00:00+09:00',
                      'liveBroadcastDetails': {'startTimestamp': '2026-10-24T20:00:00+09:00'}}}}
        markup = ('var ytInitialPlayerResponse = '+json.dumps(player)+';').encode()
        with patch.object(program_discovery.pipeline_common.urllib.request, 'urlopen', return_value=io.BytesIO(markup)):
            result = program_discovery.public_watch_metadata('abcdefghijk')
        self.assertEqual(program_discovery._approximate_date(result), '2026-10-24')
        self.assertEqual(result['channel_id'], 'official')
        with patch.object(program_discovery.pipeline_common.urllib.request, 'urlopen', return_value=io.BytesIO(markup)):
            with self.assertRaises(ValueError):
                program_discovery.public_watch_metadata('another-id')

    def test_official_watch_metadata_uses_primary_html_date_when_microformat_is_absent(self):
        page = b'<link rel="canonical" href="https://www.youtube.com/watch?v=abcdefghijk"><meta content="2026-10-23T02:00:03-07:00" itemprop="datePublished"><meta content="Program title" itemprop="name">'
        with patch.object(program_discovery.pipeline_common.urllib.request, 'urlopen', return_value=io.BytesIO(page)):
            value = program_discovery.public_watch_metadata('abcdefghijk', 'official')
        self.assertEqual(program_discovery._approximate_date(value), '2026-10-23')
        self.assertEqual(value['channel_id'], 'official')

    def test_movie_index_reads_entries_in_both_arrays_without_collecting_promotional_clips(self):
        index = {'latest': [{'url': 'abcdefghijk', 'title': '【ゲーム実況】Gang Beasts'}],
                 'shorts': [{'url': 'lmnopqrstuv', 'title': '新CM公開'}]}
        with tempfile.TemporaryDirectory() as folder, patch.object(program_discovery, 'discover_channel_feed', return_value=program_discovery.DiscoveryRows()), patch.object(program_discovery, 'fetch_json_url', return_value=index), patch.object(program_discovery, 'IGNORED_PROGRAM_CANDIDATES', Path(folder) / 'ignored.jsonl'):
            rows = program_discovery.discover_official_channel()
            self.assertEqual({row['id'] for row in rows}, {'abcdefghijk', 'lmnopqrstuv'})
            self.assertEqual(rows.errors, [])
        self.assertFalse(program_discovery.is_official_program_candidate('Vol.131「カレンブーケドール」【トレセン学園生徒紹介】'))
        self.assertFalse(program_discovery.is_official_program_candidate('[Alexandros] 生演奏 Acoustic ver. (from ぱかライブTV Vol.52)'))

    def test_recent_feed_rejects_entries_from_another_channel(self):
        channel = program_discovery.pipeline_common.OFFICIAL_CHANNEL_ID
        xml = f'<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015"><entry><yt:videoId>abcdefghijk</yt:videoId><yt:channelId>{channel}</yt:channelId><title>Program</title><published>2026-11-25T01:00:00Z</published></entry><entry><yt:videoId>lmnopqrstuv</yt:videoId><yt:channelId>other</yt:channelId><title>Other</title></entry></feed>'
        with patch.dict(program_discovery._CHANNEL_FEEDS, {}, clear=True), patch.object(program_discovery.pipeline_common.urllib.request, 'urlopen', return_value=io.BytesIO(xml.encode())):
            rows = program_discovery.recent_channel_feed('videos')
        self.assertEqual([row['id'] for row in rows], ['abcdefghijk'])
        self.assertEqual(rows.errors, [])

    def test_published_verification_supersedes_an_older_retry_cache(self):
        retries = {'fresh': {'last_attempt_at': 10}, 'old': {'last_attempt_at': 30}, 'unknown': {'reason': 'retained'}}
        records = {key: {'metadata_checked_at': 20} for key in retries}
        program_discovery.discard_verified_rechecks(retries, records)
        self.assertEqual(set(retries), {'old', 'unknown'})

    def test_unavailable_channel_uses_channel_verified_uploads(self):
        channel = program_discovery.pipeline_common.OFFICIAL_CHANNEL_ID
        xml = f'<feed xmlns="http://www.w3.org/2005/Atom" xmlns:yt="http://www.youtube.com/xml/schemas/2015"><entry><yt:videoId>abcdefghijk</yt:videoId><yt:channelId>{channel}</yt:channelId><title>Program</title></entry></feed>'
        with patch.dict(program_discovery._CHANNEL_FEEDS, {}, clear=True), patch.object(
                program_discovery.pipeline_common.urllib.request, 'urlopen', side_effect=[TimeoutError(), io.BytesIO(xml.encode())]) as get:
            rows = program_discovery.recent_channel_feed('videos')
            self.assertEqual([row['id'] for row in rows], ['abcdefghijk'])
            self.assertTrue(get.call_args.args[0].endswith('playlist_id=UU' + channel[2:]))
            self.assertEqual(program_discovery._CHANNEL_FEEDS[channel], xml.encode())

    def test_public_channel_tabs_require_both_verified_listings_after_atom_fails(self):
        channel = program_discovery.pipeline_common.OFFICIAL_CHANNEL_ID
        def tab(command, **kwargs):
            url = command[-1]
            stream = url.endswith('/streams')
            payload = dict(channel_id=channel, extractor_key='YoutubeTab', webpage_url=url,
                           entries=[dict(id='abcdefghijk' if stream else 'lmnopqrstuv', title='Program')])
            if stream:
                payload.update(overrides)
            return program_discovery.pipeline_common.subprocess.CompletedProcess(command, 0, json.dumps(payload))
        overrides = {}
        with patch.dict(program_discovery._CHANNEL_FEEDS, {}, clear=True), patch.object(
                program_discovery.pipeline_common.urllib.request, 'urlopen', side_effect=TimeoutError()), patch(
                'pipelines.collectors.public_video.yt_command', side_effect=lambda args: args), patch.object(
                program_discovery.pipeline_common.subprocess, 'run', side_effect=tab):
            rows = program_discovery.recent_channel_feed('videos')
            self.assertEqual({row['id'] for row in rows}, {'abcdefghijk', 'lmnopqrstuv'})
            self.assertEqual(rows.errors, [])
            for overrides in ({'channel_id': 'other'}, {'entries': []}, {'webpage_url': 'https://www.youtube.com/'},
                              {'entries': [dict(id='abcdefghijk', title='Other', channel_id='other')]}):
                rows = program_discovery.recent_channel_feed('videos')
                self.assertEqual([row['id'] for row in rows], ['lmnopqrstuv'])
                self.assertTrue(rows.errors)

    def test_pakatube_recovery_requires_independent_dated_evidence_for_every_program(self):
        video, title = 'abcdefghijk', 'そこそこぱかライブTV Vol.77'
        row = {'id': 'sokosoko-paka-live-tv-077', 'title': title, 'video_id': video, 'date': '2020-11-02',
               'source_kind': 'official_youtube', 'source_url': 'https://www.youtube.com/watch?v=' + video,
               'cast_status': 'verified', 'metadata_checked_at': 100}
        observed = dict(programs=[], channel_available=True, portal_titles={video: title}, feed_errors=1,
                        errors=['feed', 'metadata'], missing_metadata={video}, new_candidates={video})
        with tempfile.TemporaryDirectory() as folder, patch.object(program_discovery, 'refresh_programs', return_value=observed), \
                patch.object(program_discovery, 'official_news_programs', return_value=[]) as news:
            path = Path(folder) / 'programs.json'
            def collect():
                path.write_text(json.dumps({'programs': [row]}), encoding='utf-8')
                export_programs(path)
                result = json.loads(path.read_bytes())
                self.assertEqual(result['programs'][0]['metadata_checked_at'], 100)
                return result
            self.assertEqual(collect()['fallback'], 'pakatube')
            observed.update(feed_errors=0, errors=['metadata'], channel_titles={video: title})
            result = collect()
            self.assertEqual(result['errors'], 0)
            self.assertNotIn('fallback', result)
            observed['channel_titles'] = {}
            self.assertEqual(collect()['fallback'], 'pakatube')
            observed['portal_titles'] = {video: '「ウマ娘 プリティーダービー」' + title}
            self.assertEqual(collect()['fallback'], 'pakatube')
            for titles in ({}, {video: title + ' 延期'}, {video: title, 'lmnopqrstuv': 'ぱかライブTV Vol.99'}):
                observed['portal_titles'] = titles
                self.assertTrue(collect()['errors'])
            observed['portal_titles'] = {video: title}
            news.return_value = [{**row, 'date': '2020-11-03'}]
            self.assertTrue(collect()['errors'])
            news.return_value = []
            row['date'] = '2099-01-01'
            self.assertTrue(collect()['errors'])
            row['date'] = '2020-11-02'
            observed['errors'].append('channel mismatch')
            self.assertTrue(collect()['errors'])
            observed.update(errors=[], missing_metadata=set(), programs=[{**row, 'source_title': title + ' 延期'}])
            result = collect()
            self.assertTrue(result['errors'])
            self.assertEqual(result['programs'][0]['title'], title)
            observed.update(channel_titles={video: title + ' 延期'}, programs=[{**row, 'metadata_checked_at': 200}])
            self.assertTrue(collect()['errors'])

    def test_changed_source_cannot_reuse_stale_reviewed_translation(self):
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder)
            (data / 'sources/events').mkdir(parents=True)
            (data / 'auto_update').mkdir()
            (data / 'sources/events/localizations.json').write_text(json.dumps({'records': {'one': {
                'title_ja': '旧番組', 'title_zh': '旧节目',
                'summary_ja': '旧紹介', 'summary_zh': '旧介绍',
            }}}))
            events = [{'id': 'one', 'title': '新しい番組', 'summary': '新しい紹介'}]
            apply_localizations(events, data)
            self.assertEqual(events[0]['title'], '新しい番組')
            self.assertEqual(events[0]['summary'], '新しい紹介')
            self.assertEqual(events[0]['localization_state'], 'pending')
            (data / 'auto_update/event_localizations.json').write_text(json.dumps({'records': {'one': {
                'title_ja': '新しい番組', 'title_zh': '新节目',
                'summary_ja': '新しい紹介', 'summary_zh': '新介绍',
            }}}))
            apply_localizations(events, data)
            self.assertEqual(events[0]['title'], '新节目')
            self.assertEqual(events[0]['summary'], '新介绍')
            self.assertEqual(events[0]['localization_state'], 'complete')

    def test_publish_retains_both_new_records_and_latest_main_correction(self):
        before = {'programs': [{'id': 'one', 'title': 'old', 'cast': []}]}
        collected = {'programs': [{'id': 'one', 'title': 'automatic', 'cast': ['new']}, {'id': 'bot'}]}
        latest = {'programs': [{'id': 'one', 'title': 'reviewed', 'cast': []}, {'id': 'collaborator'}]}
        merged = preserve_collaborator_changes(before, collected, latest)
        rows = {row['id']: row for row in merged['programs']}
        self.assertEqual(set(rows), {'one', 'bot', 'collaborator'})
        self.assertEqual(rows['one']['title'], 'reviewed')
        self.assertEqual(rows['one']['cast'], ['new'])


if __name__ == '__main__':
    unittest.main()
