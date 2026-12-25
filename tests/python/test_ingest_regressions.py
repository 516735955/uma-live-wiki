import unittest
from unittest.mock import patch
from pipelines.synchronization import auto_albums
from pipelines.collectors import crawl_events
from pipelines.builders import update_events
from pipelines.collectors import crawl_horses
from pipelines.horses_pipeline import transport, common as horse_config
from pipelines.horses_pipeline.text import infobox_fields, field_match, valid_date
from pathlib import Path
import hashlib
import os
import tempfile
import io
import json
import subprocess
from pipelines.music_pipeline.timings import fetch_lrclib_timing
from pipelines.music_pipeline import common as music_common


class AlbumImportTests(unittest.TestCase):
    def test_album_checker_rejects_empty_records(self):
        with tempfile.TemporaryDirectory() as directory:
            file = Path(directory) / 'sources/music/albums.json'
            file.parent.mkdir(parents=True)
            file.write_text('[{}]', encoding='utf-8')
            result = subprocess.run([os.sys.executable, str(Path(__file__).resolve().parents[2] / 'pipelines' / 'maintenance' / 'check_albums.py'), str(file)], capture_output=True)
            self.assertNotEqual(result.returncode, 0)

    def test_album_identity_matches_node_and_preserves_existing_ids(self):
        albums = [{'name': name} for name in ['A B', 'Ａ　Ｂ', '「日本語」・ー', ' Foo\tBar ']]
        albums += [{'id': 'existing-id', 'name': 'A B'}, {'catalog': 'LACA-12345'}]
        node = subprocess.run(['node', '-e', "const {stableAlbumId}=require(process.argv[2]); console.log(JSON.stringify(JSON.parse(process.argv[1]).map(stableAlbumId)))", json.dumps(albums), str(Path(__file__).resolve().parents[2] / 'src/server/catalog-store.js')], cwd=Path(__file__).resolve().parents[2], capture_output=True, text=True, check=True)
        self.assertEqual([auto_albums.stable_album_id(album) for album in albums], json.loads(node.stdout))

    def test_numbered_album_and_ambiguous_candidates_are_rejected(self):
        self.assertEqual(auto_albums.score_album('WINNING LIVE 01', 'WINNING LIVE 010'), 0)
        with patch.object(auto_albums, 'http_json', return_value={'result': {'albums': [
                {'id': 1, 'name': 'WINNING LIVE 01'}, {'id': 2, 'name': 'WINNING LIVE 01'}]}}), patch.object(auto_albums.time, 'sleep'):
            self.assertEqual(auto_albums.netease_search('WINNING LIVE 01'), (None, 0))
        with patch.object(auto_albums, 'http_json', return_value={'totalCount': 2001, 'contents': [{}] * 100}):
            with self.assertRaisesRegex(RuntimeError, '2000-item'):
                auto_albums.get_official_goods()

    def test_lrclib_requires_unique_release_performer_and_optional_duration(self):
        recording = {'version_id': 'v', 'version_title': 'Title', 'artists': ['Artist'],
                     'duration': 180, 'releases': [{'album_name': 'Album'}]}
        item = {'id': 1, 'trackName': 'Title', 'albumName': 'Album', 'artistName': 'Artist',
                'duration': 180, 'syncedLyrics': '[00:01.00]歌詞'}
        def match(items):
            with patch.object(music_common.urllib.request, 'urlopen', return_value=io.BytesIO(json.dumps(items).encode())):
                return fetch_lrclib_timing(recording, ['歌詞'])[1]
        self.assertEqual(match([item])['source_id'], 1)
        for changes in [{'duration': 190}, {'artistName': 'Other'}, {'albumName': 'Album Remix'}]:
            self.assertIsNone(match([dict(item, **changes)]))
        self.assertIsNone(match([item, dict(item, id=2)]))

    def test_japanese_horse_dates_keep_death_after_birth_in_nested_templates(self):
        raw = '''{{競走馬
| 生 = {{生年月日|p=0|2009|2|20}}<ref>登録資料</ref>
| 死 = {{死亡年月日と没馬齢|p=0|2009|02|20|2025|11|25}}
| 父 = [[ディープインパクト (競走馬)|ディープインパクト]]
}}'''
        fields = infobox_fields(raw)
        self.assertEqual(valid_date(field_match(fields, horse_config.FIELD_ALIASES['foaled'])), '2009-02-20')
        self.assertEqual(valid_date(field_match(fields, horse_config.FIELD_ALIASES['death'])), '2025-11-25')
        self.assertEqual(field_match(fields, horse_config.FIELD_ALIASES['sire']), 'ディープインパクト')
        english = infobox_fields('{{Infobox racehorse\n| death_date = {{death date and age|2025|11|25|2009|2|20}}\n}}')
        self.assertEqual(valid_date(field_match(english, horse_config.FIELD_ALIASES['death'])), '2025-11-25')

    def test_horse_source_cache_rechecks_expired_pages(self):
        url='https://example.test/horse'
        with tempfile.TemporaryDirectory() as directory:
            cached=Path(directory)/(hashlib.sha1(url.encode()).hexdigest()[:16]+'.txt')
            cached.write_text('old source')
            os.utime(cached,(0,0))
            class Opener:
                def open(self,*args,**kwargs):return io.BytesIO(b'new source')
            with patch.object(horse_config,'CACHE_DIR',directory),patch.object(transport,'_opener',return_value=Opener()) as opener:
                self.assertEqual(transport.http_get(url),'new source')
                self.assertEqual(transport.http_get(url),'new source')
                self.assertEqual(opener.call_count,1)
            self.assertEqual(cached.read_text(),'new source')
    def test_historical_birth_precision_keeps_explicit_real_dates(self):
        year=crawl_horses.birth_precision({'born':1700,'birthdate':'1700.01.01'})
        exact=crawl_horses.birth_precision({'born':1764,'birthdate':'1764-04-01'})
        accepted=crawl_horses.birth_precision({'born':1750,'birthdate':'1750-01-01','birth_precision':'day'})
        self.assertEqual(year['birthdate'],'')
        self.assertEqual(exact['birth_precision'],'day')
        self.assertEqual(accepted['birthdate'],'1750-01-01')
    def test_recovered_voice_source_keeps_the_existing_accepted_fields(self):
        original={'records':[{'lookup_name':'山本','status':'source_unavailable','birthday':'1月1日','agency':'curated','sources':[]}]}
        fetched={'records':[{'lookup_name':'山本','status':'complete','birthday':'2月2日','birthplace':'Tokyo','agency':'new source','sources':[]}]}
        result=update_events.apply_additive_voice_detail_refresh(original,fetched)['records'][0]
        self.assertEqual(result['birthday'],'1月1日')
        self.assertEqual(result['agency'],'curated')
        self.assertEqual(result['birthplace'],'Tokyo')
        self.assertEqual(result['status'],'complete')
    def test_truncated_event_listing_preserves_the_detail_roster(self):
        previous={'actors':[{'name':'A','url':'/a'},{'name':'B','url':'/b'}],'title':'old','live':'linked'}
        incoming={'actors':[{'name':'A','url':'/a'}],'title':'correct','live':''}
        result=crawl_events.merge_listing(previous,incoming)
        self.assertEqual(result['actors'],previous['actors'])
        self.assertEqual(result['title'],'correct')
        self.assertEqual(result['live'],'linked')
    def test_official_failure_is_not_an_empty_success(self):
        with patch.object(auto_albums, 'http_json', return_value=None):
            with self.assertRaises(RuntimeError):
                auto_albums.get_official_goods()

    def test_album_and_credit_jobs_reuse_only_complete_product_lists(self):
        with tempfile.TemporaryDirectory() as folder, patch.dict(os.environ, {
            'UMA_MUSIC_GOODS_SNAPSHOT': str(Path(folder) / 'goods.json')
        }), patch.object(auto_albums, 'http_json', side_effect=[
            {'totalCount': 2, 'contents': [{'id': 'first'}]},
            {'totalCount': 1, 'contents': [{'id': 'complete'}]},
        ]) as fetch:
            with self.assertRaises(RuntimeError):
                auto_albums.get_official_goods()
            self.assertEqual(auto_albums.get_official_goods(), [{'id': 'complete'}])
            self.assertEqual(auto_albums.get_official_goods(), [{'id': 'complete'}])
            self.assertEqual(fetch.call_count, 2)

    def test_digital_single_and_existing_audio_recovery(self):
        self.assertEqual(auto_albums.infer_type('デジタルシングル「Test」'), '单曲')
        album = {'name': 'Test', 'cover': 'curated', 'songs': [{'name': 'Track', 'artist': 'manual', 'url': ''}]}
        tracks = [{'id': 1, 'name': 'Track', 'artists': [{'name': 'source'}]}]
        with patch.object(auto_albums, 'netease_search', return_value=({'id': 1}, 100)), patch.object(auto_albums, 'netease_detail', return_value={'songs': tracks, 'picUrl': 'automatic'}), patch.object(auto_albums.time, 'sleep'):
            self.assertTrue(auto_albums.enrich_entry(album))
        self.assertEqual(album['cover'], 'curated')
        self.assertEqual(album['songs'][0]['artist'], 'manual')
        self.assertTrue(album['songs'][0]['url'])
        self.assertEqual(album['songs'][0]['pic'], 'curated')

    def test_versions_remain_distinct(self):
        for left, right in [
            ('ANIMATION DERBY Season 2 Vol.1', 'ANIMATION DERBY Season 3 Vol.1'),
            ('WINNING LIVE 01', 'WINNING LIVE 01 Remix'),
            ('WINNING MELODY', 'WINNING MELODY (2021 Remastered Version)'),
        ]:
            self.assertNotEqual(auto_albums.norm_key(left), auto_albums.norm_key(right))
            self.assertEqual(auto_albums.score_album(left, right), 0)

    def test_member_tracks_do_not_require_anonymous_playback(self):
        tracks = [{'id': i, 'name': str(i), 'duration': 180000} for i in range(1, 5)]
        result = {'data': [
            {'id': 1, 'code': 200, 'url': 'full', 'time': 180000},
            {'id': 2, 'code': 200, 'url': 'trial', 'time': 30000},
            {'id': 3, 'code': 200, 'url': 'trial', 'time': 180000, 'freeTrialInfo': {'start': 0}},
            {'id': 4, 'code': 404, 'time': 0},
        ]}
        with patch.object(auto_albums, 'http_json', return_value=result) as request:
            songs = auto_albums.build_songs(tracks, 'cover')
        request.assert_not_called()
        self.assertEqual([song['url'] for song in songs], ['/api/audio?track=' + str(i) for i in range(1, 5)])
        self.assertEqual([song['netease_id'] for song in songs], ['1', '2', '3', '4'])
        self.assertEqual([song['duration_ms'] for song in songs], [180000] * 4)
        self.assertEqual(len(songs), 4)
        invalid = auto_albums.build_songs([{'id': value} for value in [None, 0, -1, 'bad']], '')
        self.assertTrue(all(not song['url'] and 'netease_id' not in song for song in invalid))


if __name__ == '__main__':
    unittest.main()
