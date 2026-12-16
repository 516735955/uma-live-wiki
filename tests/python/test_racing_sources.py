"""Exercise source structure changes and identity preservation in race ingestion."""
import unittest
import json
from unittest.mock import Mock, patch

from pipelines.racing_pipeline.sources import parse_horse, parse_record, parse_result, horse_identity, distance_measure, normalize_result_status, person_name, profile_identity, bilingual_result_people, pedigree_name, wikipedia_person
from pipelines.racing_pipeline.nar import parse_result as parse_nar_result, parse_heading as parse_nar_heading
from bs4 import BeautifulSoup
from pipelines.racing_pipeline.honors import achievements, annual_awards, race_name, ramonu_complete_triple, connect_achievements, included_achievement
from pipelines.racing_pipeline.history import parse_result as parse_historical_result
from pipelines.racing_pipeline.jra import parse_jra_horse, retrospective_horse, parse_jra_person, race_title as jra_race_title
from pipelines.racing_pipeline.courses import jra_course_photos, nar_course_photos, operator_course_photos, wikipedia_course_photo, atc_tracks, chronicle_tracks, loveracing_courses, course_name, australian_operator_tracks
from pipelines.racing_pipeline.nar import parse_person as parse_nar_person
from pipelines.racing_pipeline.public_archive import profile as parse_public_profile, result as parse_public_result, distance_value, english_result_table, english_horse_profile, annual_finishing_orders, annual_order_result, annual_horse_profile, irish_horse_links, irish_full_result, irish_search_profiles, ranked_post_order
from pipelines.racing_pipeline.public_archive import archive_entrant_profile, newspaper_report_result
from pipelines.racing_pipeline.race_terms import jockey_club_history, wikipedia_race_history
from pipelines.synchronization.sync_racing_names import birthday as name_source_birthday, pending_names, approved_names, display_name, collect_table_names
from datetime import date
from pipelines.synchronization.sync_racing_profiles import nar_person_urls,collect_farm_images,collect_retired_horses,collect_jra_retired_people,collect_station_visits
from pipelines.racing_pipeline.prizes import published_prizes, career_summary
from pipelines.racing_pipeline.galopp import calendar as galopp_calendar, result as galopp_result
from pipelines.synchronization.sync_racing_galopp import name_forms, pending as galopp_pending, parent_pairs as galopp_parent_pairs
from pipelines.racing_pipeline.france_galop import career as french_career, result as french_result, search as french_search, retired_jockey
from pipelines.synchronization.sync_racing_france_galop import matches as french_identity_matches
from pipelines.racing_pipeline.build import equivalent_result_rows, lineage_profile_key, connect_retired_facilities, supplement_career_record, prototype_registrations, result_timing, registered_display_aliases, source_display_alias, spelling_display_names, connect_result_summaries, apply_entrant_updates
from pipelines.racing_pipeline.transport import decode_html, fetch as fetch_source
from pipelines.racing_pipeline.honors_sources import new_zealand_hall, british_hall
from pipelines.racing_pipeline.hkjc import declarations as hkjc_declarations, matched_names as hkjc_names, declaration_links as hkjc_links, document_declarations, jockey_standings, jockey_links, jockey_profile, person_key as hkjc_person_key
from pipelines.racing_pipeline.museum import directory as museum_directory, person as museum_person, jra_directory, jra_person, jra_horse, japanese_year
from pipelines.racing_pipeline.facilities import farm_photos, club_logo, jrha_station, jrha_horse_identity, aeru_retirement_notice, station_visit, resort_roster, farm_residents, breeder_portrait, retired_horse, stallion_coverings, breeders_station_history, retraining_directory, retraining_profile
from pipelines.racing_pipeline.race_terms import ordinary_race_title, nar_history, nar_introduction_link, france_galop_history, australian_history, hkjc_history, read_terms
from pipelines.racing_pipeline.breednet import full_result as breednet_result, histories as breednet_histories


class RacingArtifactPathTests(unittest.TestCase):
    def test_collectors_read_catalog_from_generated_racing_directory(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        import pipelines.synchronization.sync_racing_editions as editions
        import pipelines.synchronization.sync_racing_names as names
        import pipelines.synchronization.sync_racing_japan_honors as honors
        import pipelines.synchronization.sync_racing as racing
        import pipelines.synchronization.sync_racing_netkeiba as netkeiba

        with TemporaryDirectory() as folder:
            root = Path(folder)
            with patch.object(editions, 'ROOT', root), patch.object(names, 'ROOT', root), \
                    patch.object(honors, 'ROOT', root), patch.object(racing, 'DATA', root / 'data/sources/racing'), \
                    patch.object(netkeiba, 'DESTINATION', root / 'data/sources/racing/source-records.json'):
                expected = root / 'data/generated/racing/catalog.json'
                self.assertEqual(editions.generated_racing_path(), expected)
                self.assertEqual(names.generated_racing_path(), expected)
                self.assertEqual(honors.generated_racing_path(), expected)
                self.assertEqual(racing.generated_racing_directory(), expected.parent)
                self.assertEqual(netkeiba.generated_racing_directory(), expected.parent)


class HorseExtractTests(unittest.TestCase):
    def test_new_horse_uses_its_chinese_copy_without_mixing_in_source_prose(self):
        from pipelines.racing_pipeline.build import translated_horse_chapters
        horse = {'intro': ['太平洋战争期间出生。', '这匹马（アオ）在京都出道。'],
                 'career': ['競走馬である。', 'この競走を制した。'],
                 'career_ja': ['', 'この競走を制した。'], 'career_zh': ['另一匹马的旧译文', '它在这场比赛中夺冠。'],
                 'retirement': '引退した。', 'retirement_ja': '引退した。', 'retirement_zh': '退役后回到牧场。',
                 'blood': ['競走馬である。'], 'blood_zh': ['競走馬である。']}
        parts = translated_horse_chapters(horse, lambda s: s)
        self.assertEqual([p['text'] for p in parts], [*horse['intro'], '它在这场比赛中夺冠。', '退役后回到牧场。'])
        self.assertEqual([p['title'] for p in parts], ['简介', '', '竞赛生涯', '退役后的生活'])

    def test_nested_race_report_keeps_parent_chapter_and_entire_paragraph(self):
        from pipelines.horses_pipeline.common import JA_PATTERNS
        from pipelines.horses_pipeline.text import collect_paragraphs, split_extract_sections
        paragraph = '当日の競走について。' * 70
        extract = f"概要。\n== 競走成績 ==\n=== 有馬記念 ===\n{paragraph}\n== 引退後 ==\n余生。\n== 出典 ==\n=== 競走成績 ===\n文献。"
        parts = collect_paragraphs(split_extract_sections(extract, nested=True), JA_PATTERNS)
        self.assertEqual(parts['career'], [paragraph])
        self.assertEqual(parts['retirement'], ['余生。'])
        self.assertEqual(parts['intro'], ['概要。'])

    def test_mentioning_a_race_does_not_identify_a_horse(self):
        from pipelines.horses_pipeline.wikipedia import page_score
        with patch('pipelines.horses_pipeline.wikipedia.wiki_wikitext', return_value='歌曲で、有馬記念で演奏された。'):
            self.assertNotEqual(page_score('ja', 'フリオーソ'), 2)
        with patch('pipelines.horses_pipeline.wikipedia.wiki_wikitext', return_value='{{Infobox racehorse|name=馬}}'):
            self.assertEqual(page_score('ja', 'フリオーソ (競走馬)'), 2)


class ResultEditionTests(unittest.TestCase):
    def test_duplicate_horse_numbers_require_the_same_finishing_order_and_winner_time(self):
        from copy import deepcopy
        from pipelines.racing_pipeline.netkeiba import repair_archive_numbers
        source = {'id':'race', 'date':'2013-01-20', 'distance':2200, 'source_url':'https://ahonoora.com/result.html',
                  'entrants':[{'place':str(i), 'number':n, 'horse':{'name':name}, 'weight':56, 'time':'2:13.0'}
                              for i, (n, name) in enumerate([(3,'Alpha'),(2,'Beta'),(3,'Gamma')], 1)]}
        other = deepcopy(source)
        other['source_url'] = 'https://db.netkeiba.com/race/201306010711/'
        other['entrants'][0]['number'] = 1
        other['entrants'][0]['time'] = '2:11.0'
        repair_archive_numbers(source, other)
        self.assertEqual([r['number'] for r in source['entrants']], [3,2,3])
        other['entrants'][0]['time'] = '2:13.0'
        repair_archive_numbers(source, other)
        self.assertEqual([r['number'] for r in source['entrants']], [1,2,3])
        self.assertEqual(source['entrants'][0]['legacy_row_id'], 'h-1')
        self.assertEqual(source['entrants'][0]['field_sources']['number'], other['source_url'])

    def test_archive_pedigree_uses_only_confirmed_first_generation_links(self):
        from pipelines.racing_pipeline.public_archive import linked_archive_parents
        from pipelines.racing_pipeline.build import connect_archive_pedigrees
        source = 'https://ahonoora.com/child.html'
        expected = {'born':1967, 'parents':['Infatuation', 'Kurigen']}
        html = '<table><tr><td rowspan="8"><a href="sire.html">Infatuation</a> 1951</td><td rowspan="4"><a href="ancestor.html">Else</a></td></tr><tr><td rowspan="8">Kurigen 1960</td></tr></table>'
        result = linked_archive_parents(html, source, expected)
        self.assertEqual(result, [{'name':'Infatuation','born':1951,'url':'https://ahonoora.com/sire.html'},None])
        with self.assertRaises(ValueError):
            linked_archive_parents(html, source, {**expected,'parents':['Other','Kurigen']})
        nodes = {'ahonoora-child':{'parent_references':expected['parents']}}
        edges = {'ahonoora-child':['','previous-dam']}
        connect_archive_pedigrees(nodes, edges, {'/child.html':result}, {}, {}, str)
        self.assertEqual(edges['ahonoora-child'], ['ahonoora-sire', 'previous-dam'])
        self.assertEqual(nodes['ahonoora-sire']['source_url'], result[0]['url'])

    def test_japanese_name_exchange_keeps_separate_series_by_year(self):
        from pipelines.racing_pipeline.series_history import series_identity
        self.assertEqual(series_identity('東海ステークス', '2024-01-21', ''), 'event-東海ステークス')
        self.assertEqual(series_identity('プロキオンステークス', '2025-01-26', ''), 'event-東海ステークス')
        self.assertEqual(series_identity('東海ステークス', '2025-07-27', ''), 'event-プロキオンステークス-2024')
        self.assertEqual(series_identity('府中牝馬ステークス', '2025-06-22', ''), 'event-マーメイドステークス')

    def test_verified_race_date_corrects_identity_without_replacing_the_roster(self):
        from pipelines.racing_pipeline.series_history import corrected_result_metadata
        raw = {'id':'archive-swans_2025','name':'スワンステークス','date':'2025-10-26',
               'source_url':'https://ahonoora.com/swans_2025.html','entrants':[{'horse':{'name':'オフトレイル'}}]}
        evidence = {'status':'needs_correction','verified':{'name':'スワンステークス','date':'2025-10-13',
                    'course':'京都','race_number':11,'result_url':'https://www.jra.go.jp/datafile/seiseki/replay/2025/094.html'}}
        result = corrected_result_metadata(raw, evidence)
        self.assertEqual(result['id'], 'jbis-20251013-108-11')
        self.assertIs(result['entrants'], raw['entrants'])
        self.assertEqual(raw['date'], '2025-10-26')
        evidence['verified']['date'] = '2024-10-13'
        self.assertIs(corrected_result_metadata(raw, evidence), raw)

    def test_award_uses_its_linked_horse_when_equal_names_have_multiple_cards(self):
        from pipelines.racing_pipeline.japan_honors import connect_japan_honors
        catalog = {'horses': {}, 'cards': {
            'linked': {'id':'linked', 'ja':'受賞馬', 'zh':'获奖马', 'facts':[['生日','2019-01-01']],
                       'sources':[{'url':'https://www.ahonoora.com/winner.html'}], 'parents':[]},
            'other': {'id':'other', 'ja':'受賞馬', 'facts':[], 'sources':[], 'parents':[]}}}
        raw = {'ja':'受賞馬','title':'年度代表馬','year':2025,'category':'award',
               'institution':'JRA 奖','source':'https://ahonoora.com/jrasyou.html',
               'profile_url':'https://ahonoora.com/winner.html'}
        connect_japan_honors(catalog, {'awards':[raw]}, lambda value:value)
        self.assertEqual(catalog['japan_honors'][0]['card_id'], 'linked')
        self.assertEqual(len(catalog['cards']), 2)

    def test_invalid_wikipedia_api_cache_is_replaced_by_the_next_successful_read(self):
        import hashlib
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from types import SimpleNamespace
        import pipelines.racing_pipeline.transport as transport
        with TemporaryDirectory() as directory:
            cached=Path(directory)/(hashlib.sha1(b'https://en.wikipedia.org/w/api.php?action=query').hexdigest()[:16]+'.txt')
            cached.write_text('{"error":{"code":"temporary"}}',encoding='utf-8')
            response=SimpleNamespace(returncode=0,stdout=b'{"query":{"pages":[]}}',stderr=b'')
            with patch.object(transport,'CACHE_DIR',directory),patch.object(transport.shutil,'which',return_value='curl'),patch.object(transport.subprocess,'run',return_value=response) as request:
                with self.assertRaises(ValueError):transport.wikipedia_api('en',{'action':'query'})
                self.assertFalse(cached.exists())
                self.assertEqual(transport.wikipedia_api('en',{'action':'query'}),{'query':{'pages':[]}})
            self.assertEqual(request.call_count,1)

    def test_biographical_portrait_keeps_the_original_file_and_published_attribution(self):
        from pipelines.racing_pipeline.transport import wikipedia_portrait
        image={'url':'https://upload.wikimedia.org/portrait.jpg','thumburl':'https://upload.wikimedia.org/portrait-960.jpg',
               'descriptionurl':'https://commons.wikimedia.org/wiki/File:Portrait.jpg',
               'extmetadata':{'Artist':{'value':'<a>Photographer</a>'},'LicenseShortName':{'value':'CC BY-SA 4.0'}}}
        with patch('pipelines.racing_pipeline.transport.wikipedia_api',return_value={'query':{'pages':[{'imageinfo':[image]}]}}):
            result=wikipedia_portrait('en','File:Portrait.jpg')
        self.assertEqual((result['image'],result['image_original']),(image['thumburl'],image['url']))
        self.assertEqual(result['image_source'],image['descriptionurl'])
        self.assertEqual(result['image_credit'],'Photographer · CC BY-SA 4.0')

    def test_unavailable_award_pages_keep_accepted_years_and_current_winners_are_complete(self):
        from copy import deepcopy
        from pipelines.synchronization.sync_racing_profiles import collect_jra_awards
        previous={'one':[{'year':'2020','title':'最優秀賞','source':'previous'}]}
        data={'awards':deepcopy(previous)}
        with patch('pipelines.synchronization.sync_racing_profiles.fetch',side_effect=[OSError('unavailable'),'<html><title>JRA</title></html>']):
            collect_jra_awards(data,{'甲馬':'one','乙馬':'two'})
        self.assertEqual(data['awards'],previous)
        self.assertEqual(len(data['award_failures']),2)
        current='<title>2021年度 JRA賞</title><div class="block_unit"><h3 class="sub_header">特別賞</h3>'
        current+='<h4><a href="accessU.html?one">甲馬</a><a href="accessU.html?two">乙馬</a></h4></div>'
        with patch('pipelines.synchronization.sync_racing_profiles.fetch',side_effect=[OSError('unavailable'),current]):
            collect_jra_awards(data,{'甲馬':'one','乙馬':'two'})
        self.assertEqual([r['year'] for r in data['awards']['one']],['2020','2021'])
        self.assertEqual(data['awards']['two'][0]['title'],'特別賞')
        accepted=deepcopy(data['awards'])
        with patch('pipelines.synchronization.sync_racing_profiles.fetch',side_effect=[OSError('unavailable'),current]):
            collect_jra_awards(data,{'甲馬':'one','乙馬':'two'})
        self.assertEqual(data['awards'],accepted)

    def test_operator_photo_download_failure_keeps_old_images_and_continues_next_venue(self):
        import pipelines.synchronization.sync_racing_profiles as collector
        courses={key:{'ja':key,'photo_source':'https://operator.test/'+key,'local_photos':True} for key in ['one','two']}
        old={'source':'https://operator.test/one','images':[{'url':'/previous.webp'}]}
        data={'course_photos':{'one':old}}
        def fetch_image(url,**options):
            if url=='https://operator.test/one.jpg':raise RuntimeError('horse update time budget exhausted')
            return b'image'
        def cover(asset,fetch_image):fetch_image(asset['source_url'])
        def profile(html,url,name):return {'source':url,'images':[{'url':url+'.jpg'}]}
        with patch.object(collector,'read_json',return_value={'courses':courses}), \
                patch.object(collector,'fetch',return_value='<html></html>'), \
                patch('pipelines.horses_pipeline.transport.http_get',side_effect=fetch_image), \
                patch('pipelines.synchronization.sync_anime_assets.write_cover',side_effect=cover), \
                patch('pipelines.racing_pipeline.courses.operator_course_photos',side_effect=profile):
            collector.collect_operator_course_photos(data)
        self.assertEqual(data['course_photos']['one'],old)
        self.assertEqual(data['course_photos']['two']['images'][0]['url'],'/media/racing/two-1.webp')
        self.assertIn('https://operator.test/one',data['course_photo_failures'])

    def test_existing_farm_curated_media_restores_missing_preview_and_keeps_original(self):
        import io
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from PIL import Image
        import pipelines.synchronization.sync_racing_profiles as collector
        source='https://farm.example/scene.jpg'
        image=io.BytesIO()
        Image.new('RGB',(32,24),'green').save(image,format='JPEG')
        payload=image.getvalue()
        curated={'farms':{'existing-farm':{'images':[{
            'url':'/media/racing/farm.webp',
            'original':'/media/racing/farm-original.jpg','download_url':source,
        }]}}}
        data={'curated_media_failures':{source:'previous failure'}}
        with TemporaryDirectory() as directory, patch.object(collector,'ROOT',Path(directory)), \
                patch.object(collector,'read_json',return_value=curated), \
                patch('pipelines.synchronization.sync_anime_assets.ROOT',directory), \
                patch('pipelines.racing_pipeline.transport.fetch_media',return_value=payload) as request:
            preview=Path(directory)/'media/racing/farm.webp'
            original=Path(directory)/'media/racing/farm-original.jpg'
            collector.collect_curated_racing_media(data)
            self.assertTrue(preview.is_file())
            self.assertEqual(original.read_bytes(),payload)
            self.assertEqual(data['curated_media_failures'],{})
            preview.unlink()
            collector.collect_curated_racing_media(data)
            self.assertTrue(preview.is_file())
            self.assertEqual(original.read_bytes(),payload)
            collector.collect_curated_racing_media(data)
            self.assertEqual(request.call_count,2,'existing original and preview need no new download')

    def test_historical_farm_images_use_their_own_captions_without_migration_dates(self):
        source='https://ryoso-b.jp/horse-history/volume2/'
        def group(caption,asset):
            return '<div class="c-group-feature"><h3>'+caption+'</h3><figure><img src="'+asset+'"></figure></div>'
        asset='https://ryoso-b.jp/wp-content/uploads/2024/12/farm.jpg'
        html=group('下総御料牧場のせり風景',asset)+group('別の馬の紹介',asset.replace('farm','horse'))
        photos=farm_photos(html,source,'下総御料牧場')
        self.assertEqual(len(photos),1)
        self.assertEqual((photos[0]['type'],photos[0]['context_year']),('牧场拍卖现场',''))
        for changed in [html.replace('下総御料牧場のせり風景','別の牧場'),html.replace('ryoso-b.jp','unrelated.example')]:
            with self.assertRaises(ValueError):farm_photos(changed,source,'下総御料牧場')
        with self.assertRaises(ValueError):farm_photos(html,source,'別の牧場')

    def test_cosmo_view_gallery_uses_the_published_facility_page_and_visible_photos(self):
        from urllib.parse import urlencode
        source='https://www.cosmoviewfarm.com/blank-5'
        gallery_url='https://siteassets.parastorage.com/pages/pages/thunderbolt?'+urlencode({
            'pageId':'farm-page.json','module':'thunderbolt-features','externalBaseUrl':'https://www.cosmoviewfarm.com'})
        model={'siteFeaturesConfigs':{'router':{'pagesMap':{'farm':{
            'pageUriSEO':'blank-5','title':'牧場紹介','pageJsonFileName':'farm-page'}}}}}
        html='<title>コスモヴューファーム牧場紹介</title><script id="wix-viewer-model">'+json.dumps(model)+'</script>'
        html+='<link href="'+gallery_url+'"><link href="'+gallery_url+'">'
        gallery={'props':{'tpa':{'tpaGalleriesImageItems':{'farm':[
            {'title':'新事務所','uri':'office.jpg'}, {'title':'新事務所','uri':'office.jpg'},
            {'title':'エルフ正門','uri':'gate.jpg','metaData':{'isHidden':True}},
            {'title':'角馬場.1','uri':'paddock.png'}, {'title':'馬の写真','uri':'horse.jpg'}]}}}}
        with patch('pipelines.racing_pipeline.facilities.fetch',return_value=json.dumps(gallery)) as fetch:
            photos=farm_photos(html,source,'コスモヴューファーム')
            self.assertEqual([photo['type'] for photo in photos],['主场事务所外观','场内围栏与训练场'])
            fetch.assert_called_once_with(gallery_url,html_required=False)
            for changed in [html.replace('siteassets.parastorage.com','unrelated.example'),
                            html.replace('farm-page.json','other-page.json')]:
                with self.assertRaises(ValueError):farm_photos(changed,source,'コスモヴューファーム')
            with self.assertRaises(ValueError):farm_photos(html,source,'別の牧場')

    def test_person_license_links_share_identity_only_inside_the_same_role(self):
        from pipelines.racing_pipeline.sources import registered_person, person_name
        self.assertEqual(registered_person('jockey','https://db.sp.netkeiba.com/jockey/05585/'),
                         registered_person('jockey','https://www.jbis.or.jp/horse/jockey/J05585/'))
        self.assertNotEqual(registered_person('trainer','https://db.netkeiba.com/trainer/01038/'),
                            registered_person('jockey','https://db.netkeiba.com/jockey/01038/'))
        self.assertIsNone(registered_person('jockey','https://unrelated.example/jockey/05585/'))
        self.assertIsNone(registered_person('jockey','https://www.jbis.or.jp/horse/jockey/H05585/'))
        self.assertEqual(person_name('[東]手塚 貴久'),'手塚 貴久')
        self.assertEqual(person_name('[西]調教師 (栗東)'),'調教師')

    def test_person_retirement_update_preserves_biography_and_role_facts(self):
        from copy import deepcopy
        from pipelines.racing_pipeline.build import merge_person_identity
        shared = [['生日', '1939-12-21'], ['去世', '2010-04-14']]
        jockey = {'facts': [['首次获照', '1956年'], ['退役', '1988年']],
                  'related_horses': [{'id': 'dancingbrave'}]}
        update = {'facts': [['退役', '1989年']], 'status': '已退役'}
        before = deepcopy((shared, jockey, update))
        merged = merge_person_identity(jockey, update, shared)
        self.assertEqual(dict(merged['facts']), {'生日': '1939-12-21', '去世': '2010-04-14',
                                                '首次获照': '1956年', '退役': '1989年'})
        self.assertEqual(merged['related_horses'], [{'id': 'dancingbrave'}])
        self.assertEqual(merged['status'], '已退役')
        trainer = merge_person_identity({'facts': [['首次获照', '1990年']]}, {}, shared)
        self.assertNotIn('退役', dict(trainer['facts']))
        self.assertEqual(dict(trainer['facts'])['首次获照'], '1990年')
        self.assertEqual((shared, jockey, update), before)

    def test_named_one_win_races_and_known_abbreviations_keep_series_identity(self):
        from pipelines.racing_pipeline.honors import race_name
        for original,expected in [('ミモザ賞 1勝クラス','ミモザ賞'),('若竹賞 1勝','若竹賞'),
                                  ('AJCC','アメリカジョッキークラブカップ'),
                                  ('BCF&Mターフ','ブリーダーズカップフィリー&メアターフ'),
                                  ('ドバイシーマC','ドバイシーマクラシック')]:
            self.assertEqual(race_name(original),expected)
        self.assertEqual(race_name('3歳 1勝クラス'),'3歳 1勝クラス')

    def test_farewell_year_names_share_the_series_without_general_year_stripping(self):
        canonical='フェアウェルステークス'
        for original in ['2012フェアウェルステークス', '近代競馬150周年記念2012フェアウェルステークス',
                         '2013フェアウェルステークス', '2014フェアウェルステークス',
                         '2016フェアウェルステークス', canonical]:
            self.assertEqual(race_name(original),canonical)
        self.assertEqual(race_name('2012別の記念競走'),'2012別の記念競走')

    def test_jbis_access_restrictions_stop_new_requests_and_save_inflight_results(self):
        import contextlib
        import io
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from threading import Barrier, Event
        from urllib.error import HTTPError
        import pipelines.synchronization.sync_racing as collector
        requests={str(index):'https://www.jbis.or.jp/horse/'+str(index)+'/' for index in range(12)}
        restrictions=[HTTPError(requests['0'],status,'restricted',{},None) for status in [401,403,429]]
        restrictions += [OSError('curl: (22) The requested URL returned error: 403'),
                         ValueError('Source returned an empty access verification page: '+requests['0'])]
        for restriction in restrictions:
            if isinstance(restriction,HTTPError):
                self.addCleanup(restriction.close)
            with self.subTest(error=str(restriction)), TemporaryDirectory() as directory:
                corpus={'horses':{'retained':{'name':'existing horse'}},
                        'failures':{'horses:1':{'url':requests['1'],'error':'previous failure'}},
                        'records':{'retained':[{'race_id':'existing-race'}]}}
                started=Barrier(3); stopped=Event(); fetched=[]
                def read(url):
                    fetched.append(url)
                    started.wait(timeout=5)
                    if url == requests['0']:
                        raise restriction
                    if not stopped.wait(timeout=5):
                        raise AssertionError('access restriction did not stop collection')
                    return '<html>valid profile</html>'
                with patch.object(collector,'DATA',Path(directory)), \
                     patch.object(collector,'Event',return_value=stopped), \
                     patch.object(collector,'fetch',side_effect=read), \
                     patch.object(collector,'parse_horse',side_effect=lambda html,url:{'name':url,'profile_links':{}}), \
                     contextlib.redirect_stdout(io.StringIO()):
                    with self.assertRaisesRegex(RuntimeError,'JBIS collection stopped.*completed records saved'):
                        collector.collect('horses',requests,corpus,3)
                saved=json.loads((Path(directory)/'source-records.json').read_text())
                self.assertCountEqual(fetched,list(requests.values())[:3])
                self.assertEqual(set(saved['horses']),{'retained','1','2'})
                self.assertEqual(saved['horses']['retained'],{'name':'existing horse'})
                self.assertEqual(saved['records'],{'retained':[{'race_id':'existing-race'}]})
                self.assertEqual(set(saved['failures']),{'horses:0'})
                self.assertIn(str(restriction),saved['failures']['horses:0']['error'])
                self.assertEqual(saved,corpus)

    def test_jbis_ordinary_fetch_and_parse_failures_continue_the_batch(self):
        import contextlib
        import io
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from urllib.error import HTTPError
        import pipelines.synchronization.sync_racing as collector
        requests={str(index):'https://www.jbis.or.jp/horse/'+str(index)+'/' for index in range(6)}
        cases=[('fetch',HTTPError(requests['0'],404,'not found',{},None)),
               ('fetch',OSError('curl: (28) Timeout')),
               ('parse',ValueError('Missing horse profile')),
               ('parse',ValueError('HTTP Error 403 in parsed text'))]
        for stage,error in cases:
            if isinstance(error,HTTPError):
                self.addCleanup(error.close)
            with self.subTest(stage=stage,error=str(error)), TemporaryDirectory() as directory:
                corpus={}
                def read(url):
                    if stage == 'fetch' and url == requests['0']:
                        raise error
                    return '<html>valid profile</html>'
                def parse(html,url):
                    if stage == 'parse' and url == requests['0']:
                        raise error
                    return {'name':url,'profile_links':{}}
                with patch.object(collector,'DATA',Path(directory)), \
                     patch.object(collector,'fetch',side_effect=read) as fetched, \
                     patch.object(collector,'parse_horse',side_effect=parse), \
                     contextlib.redirect_stdout(io.StringIO()):
                    collector.collect('horses',requests,corpus,3)
                saved=json.loads((Path(directory)/'source-records.json').read_text())
                self.assertCountEqual([call.args[0] for call in fetched.call_args_list],requests.values())
                self.assertEqual(set(saved['horses']),set(requests)-{'0'})
                self.assertEqual(set(saved['failures']),{'horses:0'})
                self.assertEqual(saved,corpus)

    def test_jbis_all_records_access_restriction_stops_before_the_next_horse(self):
        import contextlib
        import io
        from pathlib import Path
        from tempfile import TemporaryDirectory
        import pipelines.synchronization.sync_racing as collector
        first='https://www.jbis.or.jp/horse/0000000001/record/'
        second='https://www.jbis.or.jp/horse/0000000002/record/'
        complete='https://www.jbis.or.jp/horse/0000000001/record/all/'
        with TemporaryDirectory() as directory:
            corpus={'records':{'retained':[{'race_id':'existing-race'}]}}
            with patch.object(collector,'DATA',Path(directory)), \
                 patch.object(collector,'fetch',side_effect=[
                     '<html><a href="'+complete+'">all records</a></html>',OSError('HTTP/2 429')]) as fetched, \
                 patch.object(collector,'parse_record') as parse, contextlib.redirect_stdout(io.StringIO()):
                with self.assertRaisesRegex(RuntimeError,'JBIS collection stopped'):
                    collector.collect('records',{'first':first,'second':second},corpus,1)
            saved=json.loads((Path(directory)/'source-records.json').read_text())
            self.assertEqual([call.args[0] for call in fetched.call_args_list],[first,complete])
            parse.assert_not_called()
            self.assertEqual(saved['records'],{'retained':[{'race_id':'existing-race'}]})
            self.assertEqual(set(saved['failures']),{'records:first'})
            self.assertEqual(saved,corpus)

    def test_targeted_jbis_updates_keep_all_collection_phases_in_scope(self):
        import pipelines.synchronization.sync_racing as collector
        from tempfile import TemporaryDirectory
        from pathlib import Path
        from types import SimpleNamespace
        with TemporaryDirectory() as directory:
            root=Path(directory); data=root/'data'; (data/'sources/racing').mkdir(parents=True); (data/'sources/horses').mkdir(parents=True)
            selected='https://www.jbis.or.jp/horse/0001232347/'
            unrelated='https://www.jbis.or.jp/horse/0000000001/'
            opponent='https://www.jbis.or.jp/horse/0000000002/'
            (data/'sources/horses/horses-details.js').write_text('window.HORSES_DETAIL = '+json.dumps({
                'selected':{'jbis':selected},'other':{'jbis':unrelated}})+';',encoding='utf-8')
            corpus={'horses':{},'records':{'selected':[{'race_id':'selected-race','source_url':'selected-result'}],
                'other':[{'race_id':'other-race','source_url':'other-result'}]},'races':{
                'selected-race':{'entrants':[{'horse':{'url':selected}},{'horse':{'url':opponent}}]},
                'other-race':{'entrants':[{'horse':{'url':unrelated}}]}}}
            (data/'sources/racing/source-records.json').write_text(json.dumps(corpus),encoding='utf-8')
            args=SimpleNamespace(horse=['selected'],limit=0,workers=2,profiles_only=False,records_only=False)
            with patch.object(collector,'ROOT',root),patch.object(collector,'DATA',data/'sources/racing'),patch.object(collector,'collect') as collect:
                collector.collect_catalog(args)
            self.assertEqual(collect.call_args_list[0].args[1],{'selected':selected})
            self.assertEqual(set(collect.call_args_list[1].args[1]),{'selected'})
            self.assertEqual(collect.call_args_list[2].args[1],{'selected-race':'selected-result'})
            self.assertEqual(set(collect.call_args_list[3].args[1].values()),{selected,opponent})

    def test_course_photo_rate_limit_preserves_accepted_and_previous_images(self):
        from pipelines.synchronization.sync_racing_profiles import collect_wikipedia_course_photos
        sources = ['https://en.wikipedia.org/wiki/Saratoga_Race_Course',
                   'https://en.wikipedia.org/wiki/Woodbine_Racetrack',
                   'https://en.wikipedia.org/wiki/Flemington_Racecourse']
        courses = {str(i): {'photo_wikipedia': url, 'en': name} for i, (url, name) in enumerate(zip(sources,
            ['Saratoga Race Course', 'Woodbine Racetrack', 'Flemington Racecourse']))}
        previous = {'source_label': '维基百科 · 赛场照片', 'source': sources[1], 'images': [{'url': '/previous.webp'}]}
        data = {'course_photos': {'1': previous}}
        page = {'title': 'Saratoga Race Course', 'revisions': [{'slots': {'main': {'content':
                '{{Infobox racecourse|Name=Saratoga Race Course|image=Saratoga Race Course aerial 2025.jpg}}'}}}]}
        info = {'url': 'https://upload.wikimedia.org/wikipedia/commons/photo.jpg',
                'descriptionurl': 'https://commons.wikimedia.org/wiki/File:Saratoga_Race_Course_aerial_2025.jpg'}
        for error in [RuntimeError("<HTTPError 429: 'Too Many Requests'>"),
                      OSError('curl: (56) The requested URL returned error: 429'),
                      RuntimeError('horse update time budget exhausted')]:
            with self.subTest(error=str(error)):
                data={'course_photos':{'1':previous}}
                replies = [{'query': {'pages': [page]}}, {'query': {'pages': [{'imageinfo': [info]}]}},error]
                with patch('pipelines.synchronization.sync_racing_profiles.read_json', return_value={'courses': courses}), \
                        patch('pipelines.racing_pipeline.transport.wikipedia_api', side_effect=replies) as api:
                    collect_wikipedia_course_photos(data)
                self.assertIn('0', data['course_photos'])
                self.assertEqual(data['course_photos']['1'], previous)
                self.assertNotIn('2', data['course_photos'])
                self.assertIn(sources[1], data['course_photo_failures'])
                self.assertEqual(api.call_count, 3)

    def test_course_photographs_require_the_named_racing_venue(self):
        def page(title, content):
            return {'title': title, 'revisions': [{'slots': {'main': {'content': content}}}]}
        raw = '{{Infobox Racecourse| Name = Flemington Racecourse| Image = [[File:Flemington stand.jpg|260px]]}}'
        profile = wikipedia_course_photo(page('Flemington Racecourse', raw), ['Flemington Racecourse'])
        self.assertEqual(profile['image_file'], 'Flemington stand.jpg')
        for changed in [page('Flemington Racecourse line', raw),
                        page('Flemington Racecourse', raw.replace('Name = Flemington Racecourse', 'Name = Another Venue')),
                        page('Flemington Racecourse', raw.replace('Infobox Racecourse', 'Infobox horse'))]:
            with self.assertRaises(ValueError): wikipedia_course_photo(changed, ['Flemington Racecourse'])
        lead = ('[[File:Capannelle Racecourse.jpg|thumb|Capannelle Racecourse]]\n'
                "'''Capannelle Racecourse''' is a [[horse racing]] venue in [[Rome]].")
        self.assertEqual(wikipedia_course_photo(page('Capannelle Racecourse', lead), ['Capannelle Racecourse'])['image_file'], 'Capannelle Racecourse.jpg')
        for changed in [lead.replace('horse racing', 'cricket'), lead.replace('File:Capannelle Racecourse.jpg', 'File:Racehorse.jpg')]:
            with self.assertRaises(ValueError): wikipedia_course_photo(page('Capannelle Racecourse', changed), ['Capannelle Racecourse'])

    def test_english_racing_biographies_require_the_named_profession_and_full_dates(self):
        from pipelines.racing_pipeline.sources import wikipedia_english_person
        def page(raw, title='Michael Kinane'):
            return {'title': title, 'revisions': [{'slots': {'main': {'content': raw}}}]}
        raw = '{{Infobox horseracing personality|name=Michael Kinane|occupation=[[Jockey]]|birth_date={{Birth date and age|1959|06|22|df=y}}|death_date=<!-- {{Death date and age|2000|1|2|1959|6|22}} -->|image=File:Michael-Kinane.jpg|career_wins=13000|birth_place=Killenaule, [[County Tipperary]], Ireland}}'
        profile = wikipedia_english_person(page(raw), ['Michael Kinane'])
        self.assertEqual(profile['birthday'], '1959-06-22')
        self.assertEqual(profile['death'], '')
        self.assertEqual(profile['image_file'], 'Michael-Kinane.jpg')
        self.assertEqual(profile['identities'], {'jockey': {}})
        self.assertNotIn('career_wins', profile)
        empty_name = raw.replace('name=Michael Kinane', 'name=')
        self.assertEqual(wikipedia_english_person(page(empty_name), ['Michael Kinane', 'キネーン'])['name'], 'Michael Kinane')
        with self.assertRaises(ValueError): wikipedia_english_person(page(empty_name), ['キネーン'])
        self.assertEqual(wikipedia_english_person(page(raw.replace('Infobox horseracing', 'infobox horseracing')), ['Michael Kinane'])['birthday'], '1959-06-22')
        self.assertEqual(wikipedia_english_person(page(raw.replace('{{Infobox', '{{  Infobox')), ['Michael Kinane'])['birthday'], '1959-06-22')
        lead = "'''Douglas Whyte''' (born 15 Nov 1971 in Johannesburg, South Africa) is a former horse racing jockey and is now a horse trainer."
        profile = wikipedia_english_person(page(lead, 'Douglas Whyte'), ['Douglas Whyte'])
        self.assertEqual(profile['birthday'], '1971-11-15')
        self.assertEqual(profile['birthplace'], 'Johannesburg, South Africa')
        self.assertEqual(set(profile['identities']), {'jockey', 'trainer'})
        with self.assertRaises(ValueError): wikipedia_english_person(page(lead.replace('15 Nov 1971', '1971'), 'Douglas Whyte'), ['Douglas Whyte'])
        for changed in [raw.replace('1959|06|22', '1959'), raw.replace('name=Michael Kinane', 'name=Michael Kinnane'), raw.replace('[[Jockey]]', 'Politician')]:
            with self.assertRaises(ValueError): wikipedia_english_person(page(changed), ['Michael Kinane'])
        with self.assertRaises(ValueError): wikipedia_english_person(page(raw, 'Michael Kinnane'), ['Michael Kinane'])
        dead = '{{Infobox horseracing personality|name=John Leeper Dunlop|occupation=[[Horse trainer|Trainer]]|birth_date={{birth date|1939|7|10}}|death_date={{death date and age|2018|7|7|1939|7|10}}}}'
        profile = wikipedia_english_person(page(dead, 'John Dunlop (racehorse trainer)'), ['John Dunlop', 'John Leeper Dunlop'])
        self.assertEqual(profile['death'], '2018-07-07')
        self.assertEqual(profile['identities'], {'trainer': {}})

    def test_wikipedia_course_photo_accepts_a_named_horse_racecourse_without_a_specialized_infobox(self):
        body = "[[File:Ellerslie Racecourse.jpg|thumb|Aerial view]]\n'''Ellerslie Racecourse''' is the main racecourse in Auckland for [[thoroughbred]] racehorses."
        page = {'title': 'Ellerslie Racecourse', 'revisions': [{'slots': {'main': {'content': body}}}]}
        self.assertEqual(wikipedia_course_photo(page, ['Ellerslie Racecourse'])['image_file'], 'Ellerslie Racecourse.jpg')
        page['revisions'][0]['slots']['main']['content'] = body.replace('racecourse in Auckland for [[thoroughbred]] racehorses', 'motorsport circuit in Auckland')
        with self.assertRaises(ValueError): wikipedia_course_photo(page, ['Ellerslie Racecourse'])
        body = "{{Infobox venue|name=Avondale Racecourse|image=Summer in Avondale.jpg}}\n'''Avondale Racecourse''' is a horse racing venue in Auckland."
        page = {'title': 'Avondale Racecourse', 'revisions': [{'slots': {'main': {'content': body}}}]}
        self.assertEqual(wikipedia_course_photo(page, ['Avondale Racecourse'])['image_file'], 'Summer in Avondale.jpg')
        page['revisions'][0]['slots']['main']['content'] = body.replace('horse racing venue', 'motorsport venue')
        with self.assertRaises(ValueError): wikipedia_course_photo(page, ['Avondale Racecourse'])

    def test_new_zealand_course_photos_read_the_named_venue_header_only(self):
        from pipelines.racing_pipeline.courses import operator_course_photos
        for source, name, title, scene in [
                ('https://racingtearoha.co.nz/', 'テアロハ', 'Racing Te Aroha - Racing Te Aroha', '/sites/tearoha/files/2024-10/LR_TeAroha_June24%27-7647.jpg'),
                ('https://wingatui.co.nz/', 'ウィンガツイ', 'Otago Racing Club - Otago Racing Club', '/sites/wingatui/files/2025-07/Website%20front%20.jpg')]:
            html = '<title>'+title+'</title><div class="content-page-header__background-image"><img class="image image--bgn-image" src="'+scene+'"></div><img src="/sponsor.jpg"><img src="/TeRapa.jpg">'
            profile = operator_course_photos(html, source, name)
            self.assertEqual([image['url'] for image in profile['images']], [source.rstrip('/')+scene])
            for changed in [html.replace('content-page-header__background-image', 'sponsor'), html.replace('<title>'+title+'</title>', '<title>Another Club</title>')]:
                with self.assertRaises(ValueError): operator_course_photos(changed, source, name)
            with self.assertRaises(ValueError): operator_course_photos(html, source, 'テラパ')

    def test_japancup_person_birthdays_do_not_use_horse_dates_or_jra_debut_dates(self):
        from pipelines.racing_pipeline.jra import japancup_people
        source = 'https://japanracing.jp/_news2015/151126-02.html'
        html = '<title>2015 Japan Cup (G1) - Profile of Japanese Horses</title><p>Horse born January 1, 2012</p><strong>[Jockey] Ryan Moore</strong><table><tr><td>Date of Birth</td><td>:</td><td>September 18, 1983</td><td><img alt="Ryan Moore" src="images/moore.jpg"></td></tr><tr><td>Date of First Ride</td><td>:</td><td>May 16, 2004</td></tr></table>'
        profile = japancup_people(html, source)[('jockey', 'ryanmoore')]
        self.assertEqual(profile['birthday'], '1983-09-18')
        self.assertEqual(profile['image'], 'https://japanracing.jp/_news2015/images/moore.jpg')
        self.assertNotIn('debut', profile)
        pdf = 'The Japan Cup\nTHE JAPAN RACING ASSOCIATION\n[Trainer] Aidan O’Brien\nDate of Birth : October 16, 1969\nLicense Issued : 1993\n[Jockey] Ryan Moore\nDate of Birth : September 18, 1983\nDate of First Ride : May 16, 2004\n'
        with patch('pipelines.racing_pipeline.race_terms.pdf_text', return_value=pdf):
            profiles = japancup_people(b'%PDF-example', source.replace('.html', '.pdf'))
        self.assertEqual(profiles[('trainer', 'aidanobrien')]['birthday'], '1969-10-16')
        with patch('pipelines.racing_pipeline.race_terms.pdf_text', return_value=pdf+'[Jockey] Ryan Moore\nDate of Birth : September 19, 1983\n'):
            with self.assertRaises(ValueError): japancup_people(b'%PDF-example', source.replace('.html', '.pdf'))
        for changed in [html.replace('September 18, 1983', '41 years old'), html.replace('Date of Birth', 'Age (Date of Foaling)')]:
            with self.assertRaises(ValueError): japancup_people(changed, source)

    def test_japancup_refresh_retains_a_portrait_when_its_old_source_is_unavailable(self):
        from pipelines.synchronization.sync_racing_profiles import collect_japancup_people
        annual = 'https://japanracing.jp/en/racing/news_media/news/'+str(date.today().year)+'.html'
        old_source = 'https://japanracing.jp/_news2015/profile.html'
        new_source = 'https://japanracing.jp/_news2025/profile.html'
        html = ''.join('<a href="'+url+'">Japan Cup (G1) - Profile of Japanese Horses</a>' for url in [old_source,new_source])
        previous = {'en':'Example Rider','role':'jockey','birthday':'1980-01-01',
                    'image':'https://japanracing.jp/portrait.jpg','source':old_source}
        current = {**previous,'image':'','source':new_source}
        data = {'japancup_people':{'example':{'jockey':dict(previous)}}}
        catalog = {'people':{'example':{'en':'Example Rider','roles':['jockey'],'facts':[['生日','1980-01-01']]}}}
        def read(path, default): return catalog if str(path).endswith('catalog.json') else {}
        def request(url, **kwargs):
            if url == old_source: raise OSError('Source unavailable')
            return html
        with patch('pipelines.synchronization.sync_racing_profiles.read_json', side_effect=read), patch('pipelines.synchronization.sync_racing_profiles.fetch', side_effect=request), \
                patch('pipelines.racing_pipeline.jra.wasj_news_links', return_value=([annual],[])), \
                patch('pipelines.racing_pipeline.jra.japancup_people', return_value={('jockey','examplerider'):current}):
            collect_japancup_people(data)
            self.assertEqual(data['japancup_people']['example']['jockey'], previous)
            self.assertIn(old_source, data['japancup_person_failures'])
            current['image'] = 'https://japanracing.jp/new-portrait.jpg'
            collect_japancup_people(data)
            self.assertEqual(data['japancup_people']['example']['jockey'], current)

    def test_wasj_biographies_keep_full_birth_dates_bound_to_named_portraits(self):
        from pipelines.racing_pipeline.jra import wasj_news_links, wasj_profiles
        source = 'https://japanracing.jp/_news2025/250804.html'
        html = '<h2>2025 World All-Star Jockeys - outline and jockey profiles</h2><table><tr><td><strong>Ryan Moore</strong></td></tr><tr><td><img alt="Ryan Moore" src="images/moore.jpg"></td><td><table><tr><td>Date of Birth</td><td>:</td><td>September 18, 1983</td></tr><tr><td>Season Record</td><td>:</td><td>100 mounts / £ 1,000,000</td></tr></table></td></tr><tr><td>Photo: JRA</td></tr></table>'
        profile = wasj_profiles(html, source)['ryanmoore']
        self.assertEqual(profile['birthday'], '1983-09-18')
        self.assertEqual(profile['image'], 'https://japanracing.jp/_news2025/images/moore.jpg')
        self.assertEqual(profile['credit'], 'JRA')
        self.assertNotIn('earnings', profile)
        self.assertEqual(wasj_profiles(html.replace('September 18,', 'September, 18,'), source)['ryanmoore']['birthday'], '1983-09-18')
        self.assertEqual(wasj_profiles(html.replace('Date of Birth', 'Date of <span>Birth</span>'), source)['ryanmoore']['birthday'], '1983-09-18')
        self.assertEqual(wasj_profiles(html.replace('September 18, 1983', 'Age 41'), source, {'otherperson'}), {})
        for changed in [html.replace('September 18, 1983', 'Age 41'), html.replace('alt="Ryan Moore"', 'alt="Different Rider"'), html.replace('<strong>Ryan Moore</strong>', '<strong>Ryan Moore</strong><strong>Other</strong>')]:
            with self.assertRaises(ValueError): wasj_profiles(changed, source)
        annual = '<title>News｜Horse Racing in Japan</title><select id="selectVer"><option value="2025.html">2025</option></select><a href="../../../../_news2025/250804.html">2025 World All-Star Jockeys - outline and jockey profiles</a><a href="https://example.com/other">2025 World All-Star Jockeys - outline and jockey profiles</a>'
        years, articles = wasj_news_links(annual, 'https://japanracing.jp/en/racing/news_media/news/2025.html')
        self.assertEqual(years, ['https://japanracing.jp/en/racing/news_media/news/2025.html'])
        self.assertEqual(articles, [source])

    def test_san_siro_course_photo_uses_the_observed_full_size_srcset_entry(self):
        source = 'https://www.ippodromisnai.it/domenica-7-dicembre-la-prima-sulla-nuova-pista-in-sabbia-per-il-galoppo/'
        base = 'https://www.ippodromisnai.it/wp-content/uploads/2025/12/'
        html = '<title>IL 7 DICEMBRE LA ‘PRIMA’ DI GALOPPO SULLA PISTA IN SABBIA : Ippodromi Snai</title><img src="/logo.png"><div class="news-thumb"><img class="attachment-news-detail" src="'+base+'3-515x268.jpg" srcset="'+base+'3-515x268.jpg 515w, '+base+'3.jpg 1767w"></div>'
        images = operator_course_photos(html, source, 'サンシーロ')['images']
        self.assertEqual([image['url'] for image in images], [base+'3.jpg'])
        self.assertEqual(images[0]['label'], '2025年启用的沙地赛道')
        for changed in [html.replace(', '+base+'3.jpg 1767w', ''), html.replace('class="news-thumb"', 'class="advertisement"')]:
            with self.assertRaises(ValueError): operator_course_photos(changed, source, 'サンシーロ')
        with self.assertRaises(ValueError): operator_course_photos(html, source, 'カパネッレ')

    def test_emirates_shared_race_clock_does_not_become_individual_times(self):
        from pipelines.racing_pipeline.emirates import retain_individual_times
        rows = [{'place': place, 'time': '2:26.65'} for place in ['1', '2', '3', '取消']]
        retain_individual_times(rows)
        self.assertEqual([row['time'] for row in rows], ['2:26.65', '', '', ''])
        rows = [{'place': place, 'time': clock} for place, clock in
                [('1', '2:04.38'), ('2', '2:04.55'), ('3', '2:04.55'), ('中止', '2:04.55')]]
        retain_individual_times(rows)
        self.assertEqual([row['time'] for row in rows], ['2:04.38', '2:04.55', '2:04.55', ''])

    def test_emirates_meeting_checks_date_course_and_observed_fragment(self):
        from pipelines.racing_pipeline.emirates import meeting
        source = 'https://emiratesracing.com/racecard/2010-03-04/all/results'
        html = '<h1 class="racecard__subheading">04 Mar 2010 Meydan</h1><div id="panel-results" data-src="racecard-results-all?date=2010-03-04"></div><a href="/racecard/2010-03-04/1/results#nav">Race 1</a>'
        fragment, links = meeting(html, source, '2010-03-04', 'メイダン')
        self.assertEqual(fragment, 'https://emiratesracing.com/ajax/racecard-results-all?date=2010-03-04')
        self.assertEqual(links[1], 'https://emiratesracing.com/racecard/2010-03-04/1/results')
        for changed in [html.replace('Meydan', 'Nad Al Sheba Racecourse'), html.replace('04 Mar 2010', '05 Mar 2010'), html.replace('data-src="racecard-results-all', 'data-src="other-results')]:
            with self.assertRaises(ValueError): meeting(changed, source, '2010-03-04', 'メイダン')

    def test_hkjc_result_keeps_legacy_row_ids_when_correcting_duplicate_numbers(self):
        from pipelines.racing_pipeline.hkjc import local_result, apply_local_result
        headings = ['Pla.', 'Horse No.', 'Horse', 'Act. Wt.', 'Dr.', 'Finish Time', 'Win Odds']
        rows = [('1 DH', '4', 'FIRST HORSE', '126', '2', '2:02.38', '5.5'),
                ('1 DH', '7', 'SECOND HORSE', '126', '3', '2:02.38', '5.5')]
        cells = lambda values: '<tr>'+''.join('<td>'+value+'</td>' for value in values)+'</tr>'
        markup = ('<div class="raceMeeting_select"><span class="f_fl">Race Meeting:&nbsp;29/04/2012&nbsp; Sha Tin</span></div>'
                  '<div class="race_tab"><table><thead><tr><td>RACE 8 (579)</td></tr></thead><tbody><tr><td>2000M TURF - A</td></tr></tbody></table></div>'
                  '<div class="performance"><table><thead>'+cells(headings)+'</thead><tbody>'+''.join(map(cells, rows))+'</tbody></table></div>')
        race = {'date': '2012-04-29', 'distance': 2000, 'field': 2, 'entrants': [
            {'place': '1', 'number': 4, 'horse': {'name': name}, 'source_horse_id': str(index)}
            for index, name in enumerate(['First Horse', 'Second Horse'], 1)]}
        source = 'https://racing.hkjc.com/en-us/local/information/archive/localresults?RaceNo=8'
        result = local_result(markup, source, race)
        apply_local_result(race, result, {})
        self.assertEqual([row['number'] for row in race['entrants']], [4, 7])
        self.assertEqual([row['legacy_row_id'] for row in race['entrants']], ['h-1', 'h-2'])
        self.assertTrue(all(row['result_note'] == '并列第 1 名' and row['weight_unit'] == 'lb' for row in race['entrants']))
        self.assertEqual(race['odds_label'], '单胜赔率（香港）')
        self.assertNotIn('popularity', race['entrants'][0])
        with self.assertRaises(ValueError): local_result(markup.replace('SECOND HORSE', 'OTHER HORSE'), source, race)

    def test_emirates_full_field_rejects_truncation_and_preserves_existing_prize_currency(self):
        from copy import deepcopy
        from pipelines.racing_pipeline.emirates import full_result, enrich_result
        def row(place, name, registration):
            return f'<tr><td>{place}</td><td>-</td><td></td><td><span class="racecard-table__saddle-cloth-number">{place}</span><span class="racecard-table__stall-number">({place})</span></td><td><div class="racecard-table__horse-name"><a href="/horses/{registration}">{name} (JPN)</a></div><div class="racecard-table__sire-dam"><a href="/horses/91">Sire (GB)</a><a href="/horses/92">Dam (GB)</a></div></td><td><div class="racecard-table__main-grid-item"><strong>Weight:</strong> 55.5</div><div class="racecard-table__main-grid-item"><strong>Time:</strong> 02:02:62</div></td></tr>'
        heading = '<div><h2 class="racecard__heading">Test Thoroughbred Race</h2><div class="racecard__stats-list--primary"><span class="racecard__stats-list-item">Thoroughbred</span><span class="racecard__stats-list-item">All Weather</span><span class="racecard__stats-list-item">Group 2</span><span class="racecard__stats-list-item">22:10</span></div>2000m AED 300,000</div>'
        html = heading+'<div><table class="racecard-table__table--results"><tbody>'+row(1, 'Prototype', 11)+row(2, 'Other', 'h-12')+'</tbody></table></div>'
        links = {1: 'https://emiratesracing.com/racecard/2010-03-04/1/results'}
        expected = {'date': '2010-03-04', 'track': 'メイダン', 'name': '試験競走', 'surface': 'オールウェザー', 'distance': 2000, 'field': 2, 'place': '1', 'number': 1, 'weight': 55.5}
        result = full_result(html, links, expected, {'id': 'prototype', 'en': 'Prototype'})
        self.assertEqual([row['time'] for row in result['entrants']], ['2:02.62', '2:02.62'])
        self.assertEqual([row['source_horse_id'] for row in result['entrants']], ['era-11', 'era-h-12'])
        self.assertEqual(result['entrants'][0]['sire']['name'], 'Sire')
        existing = deepcopy(result)
        existing['entrants'][0].update(earnings=180000, earnings_currency='USD', sire={})
        enriched = enrich_result(existing, result)
        self.assertEqual(enriched['entrants'][0]['earnings_currency'], 'USD')
        self.assertEqual(enriched['entrants'][0]['earnings'], 180000)
        self.assertEqual(enriched['entrants'][0]['sire']['name'], 'Sire')
        self.assertEqual(enriched['entrants'][0]['parent_source'], result['source_url'])
        self.assertEqual(existing['entrants'][0]['sire'], {})
        with_prices = html.replace('<div class="racecard-table__sire-dam">', '<div>3 YO - BAY - COLT</div><div class="racecard-table__sire-dam">')
        with_prices = with_prices.replace('<strong>Time:</strong> 02:02:62</div>', '<strong>Time:</strong> 02:02:62</div><div class="racecard-table__main-grid-item"><strong>Starting price:</strong> 2.75 fav</div>')
        official_prices = full_result(with_prices, links, expected, {'id': 'prototype', 'en': 'Prototype'})
        enriched = enrich_result(existing, official_prices)
        self.assertEqual(enriched['odds_label'], '单胜赔率（ERA 原载）')
        self.assertEqual(enriched['entrants'][0]['odds'], 2.75)
        self.assertEqual(enriched['entrants'][0]['horse']['profile'], {'産地': 'JPN', '性別': '牡', '毛色': '鹿毛'})
        existing['entrants'][0]['odds'] = 3
        self.assertIsNone(enrich_result(existing, official_prices)['entrants'][1]['odds'])
        for changed in [html.replace(row(2, 'Other', 'h-12'), ''), html.replace('Thoroughbred', 'Purebred Arabian')]:
            with self.assertRaises(ValueError): full_result(changed, links, expected, {'id': 'prototype', 'en': 'Prototype'})
        altered = html.replace('2000m', '2,000 Metres').replace(row(2, 'Other', 'h-12'), row('Did Not Finish', 'Other', 'h-12')+row('NR', 'Cancelled', 13))
        statuses = full_result(altered, links, expected, {'id': 'prototype', 'en': 'Prototype'})
        self.assertEqual(statuses['distance'], 2000)
        self.assertEqual(statuses['field'], 2)
        self.assertEqual([row['place'] for row in statuses['entrants']], ['1', '中止', '取消'])
        self.assertEqual(statuses['entrants'][1]['reported_place'], 'Did Not Finish')
        self.assertEqual(len(enrich_result(statuses, statuses)['entrants']), 3)
        no_scratches = deepcopy(statuses)
        scratch = no_scratches['entrants'].pop()
        statuses['entrants'][-1]['number'] = 3
        self.assertEqual(enrich_result(no_scratches, statuses)['entrants'][-1]['place_source'], statuses['source_url'])
        statuses['entrants'][-1]['number'] = no_scratches['entrants'][0]['number']
        with self.assertRaises(ValueError): enrich_result(no_scratches, statuses)
        statuses['entrants'][-1] = scratch
        existing['entrants'][1]['horse']['name'] = 'Different Horse'
        with self.assertRaises(ValueError): enrich_result(existing, result)

    def test_facility_diary_selects_its_captioned_sign_not_other_horse_photographs(self):
        source = 'https://www.loveuma.jp/post/nld_221227'
        filename = 'e14c62_74c04c4de8ae4a19b5257bb4db80c444~mv2.jpg'
        info = json.dumps({'imageData': {'uri': filename}})
        html = '<title>波乱万丈の2022年❗️ノーザンレイクニュース📰ベスト10を一挙にご紹介✨</title><article><p>文：佐々木 祥恵</p><img src="other-horse.jpg"><wow-image data-image-info=\''+info+'\'><img src="https://static.wixstatic.com/media/'+filename+'/v1/fill/example.jpg"></wow-image><p>6月22日、念願の看板を設置</p><img src="merchandise.jpg"></article>'
        photos = farm_photos(html, source, '合同会社ノーザンレイク')
        self.assertEqual(len(photos), 1)
        self.assertEqual(photos[0]['url'], 'https://static.wixstatic.com/media/'+filename)
        self.assertEqual(photos[0]['type'], '入口标牌（2022年）')
        for change in [html.replace('念願の看板', '別の看板'), html.replace('static.wixstatic.com','example.com')]:
            with self.assertRaises(ValueError): farm_photos(change, source, 'ノーザンレイク')
        with self.assertRaises(ValueError): farm_photos(html, source, 'ノーザンファーム')

    def test_event_summaries_link_the_final_official_winner_without_creating_entities(self):
        winner = {'place': '1', 'zh': '马甲', 'prototype_id': 'a', 'horse_id': 'card-a', 'jockey_name': '骑手甲', 'jockey_id': 'person-a'}
        catalog = {'races': {'race': {'course_id': 'course-a', 'entrants': [{'place': '2', 'zh': '马乙'}, winner]}},
                   'cards': {'card-a': {}}, 'events': {'event': {'records': [{'id': 'race', 'jockey': '旧名'}, {'id': 'missing', 'winner': '历史记录'}]}},
                   'courses': {'course-a': {'records': [{'id': 'race'}]}}}
        connect_result_summaries(catalog)
        event = catalog['events']['event']['records'][0]
        self.assertEqual((event['course_id'], event['winner_id'], event['winner_card_id'], event['jockey_id']), ('course-a', 'a', 'card-a', 'person-a'))
        self.assertEqual(event['jockey'], '骑手甲')
        self.assertEqual(catalog['events']['event']['records'][1], {'id': 'missing', 'winner': '历史记录'})
        self.assertEqual(catalog['courses']['course-a']['records'][0]['winner'], '马甲')
        self.assertEqual(len(catalog['races']), 1)

    def test_chinese_champions_day_history_excludes_betting_tables_and_other_races(self):
        source = 'https://campaign.hkjc.com/media-guide/pdf/2025_FWDChampionsDay_FormGuide_Chi.pdf#page=31'
        body = '富衛保險女皇盃 (一級賽) – 2000 米\n\n歷史\n\n'+'1975年首屆女皇盃於跑馬地舉行，1995年開放海外馬參賽。'*6+'\n\n紀錄彩金\n獨贏 $588'
        cover = 'CHAMPIONS DAY\n2025\n'
        with patch('pipelines.racing_pipeline.race_terms.pdf_text', side_effect=[body, cover]):
            result = hkjc_history(b'PDF', source, '富衛保險女皇盃')
        self.assertEqual(result['year'], 2025)
        self.assertNotIn('588', result['description'])
        for invalid_body, invalid_cover in [(body.replace('女皇盃 (','香港盃 ('), cover), (body, cover.replace('2025','')), (body.replace('紀錄彩金','別的欄目'), cover)]:
            with patch('pipelines.racing_pipeline.race_terms.pdf_text', side_effect=[invalid_body, invalid_cover]):
                with self.assertRaises(ValueError): hkjc_history(b'PDF', source, '富衛保險女皇盃')

    def test_retraining_directory_uses_published_volume_links(self):
        source = 'https://www.jra.go.jp/facilities/bajikouen/dressage.html'
        html = '<div class="article"><p>元競走馬のオースミイレブンを馬場馬術用馬に再調教しています。</p><a href="pdf/dress01.pdf">vol.1 （PDF 258KB）</a></div>'
        directory = retraining_directory(html, source)
        self.assertEqual(directory['name'], 'オースミイレブン')
        self.assertEqual(directory['volumes'], [{'number': 1, 'source': 'https://www.jra.go.jp/facilities/bajikouen/pdf/dress01.pdf'}])
        for invalid in [html.replace('dress01', 'dress02'), html.replace('pdf/dress01.pdf', 'https://example.com/facilities/bajikouen/pdf/dress01.pdf')]:
            with self.assertRaises(ValueError): retraining_directory(invalid, source)

    def test_retraining_retirement_requires_the_full_dated_identity(self):
        raw = '主役は 《オースミイレブン》。 父：クロフネ、 母：ロジータという血統。5歳の春にレースを引退。札幌競馬場で誘導馬。JRA 馬事公苑に転厩。担当しているのは北原広之。2007年3月23日生まれ（8歳）セン馬。2015. 02 馬術情報'
        expected = {'生年月日': '2007-03-23', '父': 'クロフネ', '母': 'ロジータ'}
        parsed = retraining_profile(raw, 'official.pdf', 'オースミイレブン', expected)
        self.assertEqual((parsed['retired_year'], parsed['retired_season'], parsed['published'], parsed['sex']), (2012, '春', '2015-02', 'セン'))
        for invalid in [raw.replace('2007年3月23日', '2007年3月'), raw.replace('ロジータ', '別の母'), raw.replace('オースミイレブン', '別の馬'), raw.replace('5歳の春', '50歳の春')]:
            with self.assertRaises(ValueError): retraining_profile(invalid, 'official.pdf', 'オースミイレブン', expected)

    def test_renamed_us_events_keep_their_existing_series_and_distinguish_other_person_memorials(self):
        self.assertEqual(race_name('Christophe Clement Turf Stakes'), race_name('ソードダンサーＨ'))
        self.assertEqual(race_name('D. Wayne Lukas Stakes'), race_name('サンタモニカハンデキャップ'))
        self.assertNotEqual(race_name('Christophe Clement Stakes'), race_name('Christophe Clement Turf'))
        self.assertNotEqual(race_name('Lukas Classic Stakes'), race_name('D. Wayne Lukas Stakes'))
        self.assertNotEqual(race_name('ジョンヘンリーＨ'), race_name('オークツリー招待Ｈ'))
        self.assertEqual(race_name('Manhattan Stakes'), race_name('マンハッタンＨ'))
        self.assertEqual(race_name('John Henry Turf Championship Stakes'), race_name('オークツリー招待Ｈ'))
        self.assertNotEqual(race_name('John Henry Turf Championship Stakes'), race_name('ジョンヘンリーＨ'))

    def test_archive_career_reads_explicit_year_from_partial_dates_without_inventing_days(self):
        headers = ['年月日','競馬場','レース名','頭数','着順','騎手','距離','タイム']
        def row(day):
            return '<tr>'+''.join('<td>'+value+'</td>' for value in
                [day,'ローレル','ワシントンＤＣ国際','9頭','7着','L.ピゴット','T12F','―'])+'</tr>'
        prefix = '<table><tr><td>馬名</td><td>リボッコ Ribocco</td></tr></table><table><tr>'+''.join('<th>'+h+'</th>' for h in headers)+'</tr>'
        html = prefix+''.join(row(day) for day in ['1966年','9月','1967. 4月','6. 7','11.11'])+'</table>'
        records = parse_public_profile(html, 'https://www.ahonoora.com/ribocco.html')['records']
        self.assertEqual([r['date'] for r in records], ['1967-06-07','1967-11-11'])
        with self.assertRaisesRegex(ValueError, 'year missing'):
            parse_public_profile(prefix+row('6. 7')+'</table>', 'archive')

    def test_race_article_requires_the_full_event_and_keeps_current_conditions_separate(self):
        history = 'The race was first held in 1877 at Newmarket. It was transferred to Ascot in 2011 and became part of British Champions Day.'
        content = '{{Infobox horseraces|horse race=Champion Stakes<br>Other name|race type=[[Flat racing|Flat]]|inaugurated=1877|distance=2004 metres}}\n== History ==\n'+history+'<ref>Reference text</ref>{{citation needed|date=December 2021}}\n== Winners ==\nDifferent section'
        page = lambda body: {'title':'Champion Stakes','revisions':[{'revid':123,'timestamp':'2026-10-17T00:00:00Z','slots':{'main':{'content':body}}}]}
        result = wikipedia_race_history(page(content), 'Champion Stakes')
        self.assertEqual(result['first_year'], 1877)
        self.assertEqual(result['description'], history)
        self.assertEqual(result['current_conditions']['distance'], '2004 metres')
        annotated = content.replace(history, '{{main|Another article}}[[File:Race.jpg|thumb|A [[horse]] caption]]'+history+' The old distance was {{frac|1|1|2}} miles.')
        result = wikipedia_race_history(page(annotated), 'Champion Stakes')
        self.assertEqual(result['description'], history+' The old distance was 1 1/2 miles.')
        for changed in [content.replace('horse race=Champion Stakes','horse race=Champion Hurdle'),
                        content.replace('Infobox horseraces','Infobox racehorse'), content.replace('== History ==','== Preview ==')]:
            with self.assertRaises(ValueError): wikipedia_race_history(page(changed), 'Champion Stakes')
        with self.assertRaises(ValueError): wikipedia_race_history(page(content), 'Champion')

    def test_japanese_race_history_preserves_title_identity_and_excludes_winner_tables(self):
        history = '1988年のみ「青函トンネル開通記念」の名称で施行。'+'函館競馬場の芝1800メートルで行われるオープン特別。'*4
        content = ('{{競馬の競走|競走名=巴賞|主催者=[[日本中央競馬会]]|馬場=芝|条件=サラブレッド系3歳以上'
                   '|創設=1961年8月12日|距離=1800m|競馬場=[[函館競馬場]]}}\n== 歴史 ==\n'+history+'\n== 歴代優勝馬 ==\n別の表')
        page = lambda text: {'title':'巴賞','revisions':[{'slots':{'main':{'content':text}}}]}
        result = wikipedia_race_history(page(content), '巴賞', language='ja')
        self.assertEqual(result['description'], history)
        self.assertEqual(result['first_year'], 1961)
        self.assertEqual(result['language'], 'ja')
        self.assertEqual(result['current_conditions']['location'], '函館競馬場')
        for changed in [content.replace('競走名=巴賞','競走名=青函賞'),content.replace('日本中央競馬会','別の主催者'),
                        content.replace('競馬の競走','競走馬'),content.replace('== 歴史 ==','== 出走馬 ==')]:
            with self.assertRaises(ValueError): wikipedia_race_history(page(changed), '巴賞', language='ja')
        with self.assertRaises(ValueError): wikipedia_race_history(page(content), '青函賞', language='ja')

    def test_british_history_excludes_sponsor_copy_and_next_section(self):
        source = 'https://www.thejockeyclub.co.uk/epsom/media/news/2024/05/coronation-cup/'
        background = 'The Coronation Cup was first run in 1902. It celebrates the accession of Edward VII. The race has also taken place at Newmarket and Newbury.'
        html = '<title>Coronation Cup</title><article><div class="body"><p>Sponsor advert</p><p><strong>BACKGROUND</strong></p><p>'+background+'</p><p>MULTIPLE WINNERS</p><p>Other records</p></div></article>'
        self.assertEqual(jockey_club_history(html, source, 'Coronation Cup', 'BACKGROUND')['description'], background)
        guineas = '<main><div class="content"><h2>The Beginnings of the Guineas</h2><p>'+background.replace('Coronation Cup','2000 Guineas')+'</p></div><p>Tickets</p></main>'
        self.assertNotIn('Tickets', jockey_club_history(guineas, source, '2000 Guineas', 'The Beginnings of the Guineas')['description'])
        for page, url, name, heading in [(html, source.replace('www.thejockeyclub.co.uk','example.com'), 'Coronation Cup', 'BACKGROUND'),
                (html, source, 'Another Race', 'BACKGROUND'), (html.replace('BACKGROUND','INTRO'), source, 'Coronation Cup', 'BACKGROUND'),
                (html.replace('<p>MULTIPLE WINNERS</p>', '<p>BACKGROUND</p>'), source, 'Coronation Cup', 'BACKGROUND')]:
            with self.assertRaises(ValueError): jockey_club_history(page, url, name, heading)

    def test_explicit_race_lead_excludes_the_infobox_and_winners_without_history_fallback(self):
        lead = ('The Dubai Sheema Classic was first held in 1998 at Nad Al Sheba. '
                'It was originally named the Dubai Turf Classic and received its present name in 2000.')
        content = ('{{Short description|Group 1 flat race}}{{Distinguish|text=the [[Dubai Turf]]}}'
                   '{{About|the Sheema Classic|another horse race|Dubai Turf}}'
                   '{{Infobox horseraces|horse race=Dubai Sheema Classic'
                   '|race type=Flat|distance=2410 metres}}'+lead+'<ref>Unrelated source title</ref>'
                   '\n==Winners==\nDo not import the results table')
        page = {'title': 'Dubai Sheema Classic', 'revisions': [{'slots': {'main': {'content': content}}}]}
        result = wikipedia_race_history(page, 'Dubai Sheema Classic', section='lead')
        self.assertEqual(result['description'], lead)
        self.assertEqual(result['section'], 'lead')
        self.assertEqual(result['current_conditions']['distance'], '2410 metres')
        with self.assertRaisesRegex(ValueError, 'history section'):
            wikipedia_race_history(page, 'Dubai Sheema Classic')
        with self.assertRaises(ValueError): wikipedia_race_history(page, 'Dubai Turf', section='lead')
        with self.assertRaises(ValueError): wikipedia_race_history(page, 'Dubai Sheema Classic', section='winners')

    def test_named_race_details_excludes_lead_and_winners(self):
        details = ('The race was held at Ohi over distances including 2,000, 2,400 and 2,600 metres. '
                   'Its final two editions used 1,800 metres, and its last running was in May 2001.')
        content = ('{{Infobox horseraces|horse race=Tokyo Okan Sho|race type=Thoroughbred - Flat racing}}'
                   'Introductory text\n==Race details==\n'+details+'\n==Past winners==\nUnrelated winner table')
        page = {'title':'Tokyo Okan Sho','revisions':[{'slots':{'main':{'content':content}}}]}
        result = wikipedia_race_history(page, 'Tokyo Okan Sho', section='race details')
        self.assertEqual(result['description'], details)
        self.assertEqual(result['section'], 'race details')
        page['revisions'][0]['slots']['main']['content'] = content.replace('==Race details==', '==Past runners==')
        with self.assertRaises(ValueError): wikipedia_race_history(page, 'Tokyo Okan Sho', section='race details')

    def test_archive_entrant_requires_full_identity_and_matching_participation(self):
        raw = {'name': 'Dakota Phone ダコタフォン', 'birthday': '2005-04-02',
               'parents': [{'name': 'Zavata'}, {'name': 'World of Gold'}],
               'profile': {'性別': 'セン', '毛色': '鹿毛', '生産地': 'アメリカ'},
               'source_url': 'https://www.ahonoora.com/dakota_phone.html',
               'records': [{'date': '2008-10-12', 'track': 'サンタアニタパーク', 'field': 7,
                            'distance': 1709.928, 'place': '2', 'surface': 'ダート'}]}
        race = {'date': '2008-10-12', 'course': '米・サンタアニタパーク', 'field': 7,
                'distance': 1709.928, 'surface': '人工赛道'}
        accepted = archive_entrant_profile(raw, 'Dakota Phone', 2005, race, {'place': '2'})
        self.assertEqual(accepted['profile']['生年月日'], '2005-04-02')
        self.assertEqual(accepted['parents'], ['Zavata', 'World of Gold'])
        self.assertNotIn('records', accepted)
        self.assertEqual(race['surface'], '人工赛道')
        for changed in [{'date': '2008-10-13'}, {'course': 'ベルモントパーク'}, {'field': 8}, {'distance': 1700}]:
            with self.assertRaises(ValueError):
                archive_entrant_profile(raw, 'Dakota Phone', 2005, {**race, **changed}, {'place': '2'})
        for name, year, place in [('Dakota Kid', 2005, '2'), ('Dakota Phone', 2004, '2'), ('Dakota Phone', 2005, '3')]:
            with self.assertRaises(ValueError): archive_entrant_profile(raw, name, year, race, {'place': place})
        with self.assertRaises(ValueError): archive_entrant_profile({**raw, 'parents': []}, 'Dakota Phone', 2005, race, {'place': '2'})

    def test_archive_entrant_accepts_linked_metric_race_described_in_furlongs(self):
        source = 'https://www.ahonoora.com/hkc_1997.html'
        record = {'date': '1997-12-14', 'track': '沙田', 'field': 14, 'place': '7',
                  'distance': 1810.512, 'distance_text': '9 弗隆', 'source_url': source}
        raw = {'name': 'Annus Mirabilis', 'birthday': '1992-03-15',
               'parents': [{'name': 'Warning'}, {'name': 'Anna Petrovna'}],
               'source_url': 'https://www.ahonoora.com/annus_mirabilis.html', 'records': [record]}
        race = {'date': '1997-12-14', 'course': '香港・沙田', 'field': 14,
                'distance': 1800, 'source_url': source}
        self.assertEqual(archive_entrant_profile(raw, 'Annus Mirabilis', 1992, race, {'place': '7'})['born'], 1992)
        for changed in [{'source_url': ''}, {'source_url': source.replace('1997', '1998')},
                        {'distance': 1700}, {'field': 13}, {'date': '1997-12-15'}]:
            with self.assertRaises(ValueError):
                archive_entrant_profile(raw, 'Annus Mirabilis', 1992, {**race, **changed}, {'place': '7'})
        with self.assertRaises(ValueError):
            archive_entrant_profile({**raw, 'records': [{**record, 'distance_text': ''}]},
                                    'Annus Mirabilis', 1992, race, {'place': '7'})

    def test_archive_entrant_matches_bilingual_title_and_direct_translation(self):
        source = 'https://www.ahonoora.com/just_a_way.html'
        raw = {'name': 'ジャスタウェイ', 'birthday': '2009-03-08',
               'parents': [{'name': 'Heart\'s Cry'}, {'name': 'Sibyl'}], 'source_url': source,
               'records': [{'date': '2014-10-05', 'track': 'ロンシャン', 'field': 20,
                            'distance': 2400, 'place': '8'}]}
        race = {'date': '2014-10-05', 'course': '仏・ロンシャン', 'field': 20, 'distance': 2400}
        entrant = {'place': '8', 'horse': {'url': source}}
        self.assertEqual(archive_entrant_profile(raw, 'Just a Way', 2009, race, entrant)['en'], 'Just a Way')
        for changed in [{'place': '7'}, {'horse': {'url': ''}}, {'horse': {'url': source+'?other'}}]:
            with self.assertRaises(ValueError):
                archive_entrant_profile(raw, 'Just a Way', 2009, race, {**entrant, **changed})
        bilingual = {**raw, 'name': 'Just a Way ジャスタウェイ'}
        archive_entrant_profile(bilingual, 'ジャスタウェイ', 2009, race, {'place': '8'})
        archive_entrant_profile({**raw, 'name': '*ジャスタウェイⅡ Just a Way'},
                                'Just a Way', 2009, race, {'place': '8'})
        with self.assertRaises(ValueError):
            archive_entrant_profile(bilingual, 'Wrong Horse', 2009, race, entrant)

    def test_archive_entrant_year_only_requires_links_in_both_directions(self):
        profile_url = 'https://www.ahonoora.com/blakeney.html'
        result_url = 'https://www.ahonoora.com/arc_1969.html'
        race = {'date': '1969-10-05', 'course': 'ロンシャン', 'field': 24,
                'distance': 2400, 'source_url': result_url}
        record = {**race, 'track': 'ロンシャン', 'place': '9'}
        raw = {'name': 'Blakeney ブレイクニー', 'birthday': '', 'profile': {'生年月日': '1966年'},
               'parents': [{'name': 'Hethersett'}, {'name': 'Windmill Girl'}],
               'source_url': profile_url, 'records': [record]}
        entrant = {'place': '9', 'horse': {'url': profile_url}}
        accepted = archive_entrant_profile(raw, 'Blakeney', 1966, race, entrant)
        self.assertEqual(accepted['born'], 1966)
        self.assertNotIn('生年月日', accepted['profile'])
        with self.assertRaises(ValueError):
            archive_entrant_profile(raw, 'Blakeney', 1966, race, {'place': '9'})
        with self.assertRaises(ValueError):
            archive_entrant_profile({**raw, 'records': [{**record, 'source_url': profile_url}]},
                                    'Blakeney', 1966, race, entrant)

    def test_archive_entrant_declared_field_must_include_documented_nonstarters(self):
        source = 'https://www.ahonoora.com/nderby_1973.html'
        race = {'date': '1973-05-27', 'course': '東京', 'field': 2, 'distance': 2400,
                'source_url': source, 'entrants': [{'place': '1'}, {'place': '2'}, {'place': '取消'}]}
        record = {**race, 'track': '東京', 'place': '2', 'field': 3}
        raw = {'name': 'アイアン', 'birthday': '1970-05-06', 'source_url': 'https://www.ahonoora.com/iron.html',
               'parents': [{'name': 'Sire'}, {'name': 'Dam'}], 'records': [record]}
        self.assertEqual(archive_entrant_profile(raw, 'アイアン', 1970, race, {'place': '2'})['born'], 1970)
        for changed in ({'entrants': [{'place': '1'}, {'place': '2'}, {'place': '3'}]},
                        {'source_url': source.replace('1973', '1974')}):
            with self.assertRaises(ValueError):
                archive_entrant_profile(raw, 'アイアン', 1970, {**race, **changed}, {'place': '2'})

    def test_archive_entrant_accepts_strict_japanese_name_and_direct_observed_href(self):
        raw = {'name': 'タマシユウホウ', 'birthday': '1963-03-29',
               'parents': [{'name': 'サウンドトラック Sound Track'}, {'name': 'ローマ Rhoma'}],
               'profile': {'性別': '牡', '毛色': '黒鹿毛', '生産地': '北海道浦河'},
               'source_url': 'https://www.ahonoora.com/direct_jp.html',
               'records': [{'date': '1967-03-12', 'track': '東京', 'field': 13,
                            'distance': 2500, 'place': '7'}]}
        race = {'date': '1967-03-12', 'course': '東京', 'field': 13, 'distance': 2500}
        accepted = archive_entrant_profile(raw, 'タマシユウホウ', 1963, race, {'place': '7'})
        self.assertEqual(accepted['name'], 'タマシユウホウ')
        self.assertEqual(accepted['en'], '')
        self.assertEqual(accepted['parents'], ['サウンドトラック Sound Track', 'ローマ Rhoma'])
        with self.assertRaises(ValueError):
            archive_entrant_profile({**raw, 'name': ''}, '', 1963, race, {'place': '7'})
        for changed in [
                {**raw, 'birthday': '1964-03-29'},
                {**raw, 'parents': [{'name': 'サウンドトラック Sound Track'}]},
                {**raw, 'records': [{**raw['records'][0], 'place': '8'}]}]:
            with self.assertRaises(ValueError):
                archive_entrant_profile(changed, 'タマシユウホウ', 1963, race, {'place': '7'})

        from pipelines.synchronization.sync_racing_public_archive import collect_archive_entrant_profiles
        index_url = 'https://www.ahonoora.com/intl_index.txt'
        direct_url = raw['source_url']
        unknown_url = 'https://www.ahonoora.com/unknown_age.html'
        row = {'horse': {'name': 'タマシユウホウ', 'url': direct_url}, 'sex_age': '牡4',
               'age_system': 'modern', 'place': '7'}
        unknown = {'horse': {'name': '未知馬', 'url': unknown_url}, 'sex_age': '',
                   'age_system': 'modern', 'place': '1'}
        prototype_url = 'https://www.ahonoora.com/prototype.html'
        prototype = {'horse': {'name': '原型馬', 'url': prototype_url}, 'sex_age': '牡4',
                     'age_system': 'modern', 'place': '3'}
        data = {'supplemental_races': {'r': {**race, 'entrants': [row, unknown, prototype]}},
                'careers': {'prototype': {'source_url': prototype_url}},
                'entrant_profiles': {}, 'failures': {}}
        fetched = []
        def fetch(value, **kwargs):
            fetched.append(value)
            if value == index_url: return '["unused.html","Unused","1960"]'
            if value == direct_url: return '<html>direct</html>'
            raise AssertionError(value)
        with patch('pipelines.synchronization.sync_racing_public_archive.fetch', side_effect=fetch), \
             patch('pipelines.synchronization.sync_racing_public_archive.profile', return_value=raw):
            collect_archive_entrant_profiles(data, limit=3)
        self.assertEqual(row.get('profile_source'), direct_url)
        self.assertEqual(fetched, [index_url, direct_url])
        self.assertNotIn('profile_source', unknown)
        self.assertNotIn('profile_source', prototype)
        before = json.loads(json.dumps(data))
        with patch('pipelines.synchronization.sync_racing_public_archive.fetch', side_effect=fetch):
            collect_archive_entrant_profiles(data, limit=3)
        self.assertEqual(data, before)
        self.assertEqual(fetched, [index_url, direct_url, index_url])

    def test_archive_profile_uses_named_age_correction_without_rewriting_source(self):
        from pipelines.synchronization.sync_racing_public_archive import collect_archive_entrant_profiles
        source = 'https://www.ahonoora.com/direct_jp.html'
        row = {'source_horse_id': 'entry', 'horse': {'name': 'タマシユウホウ', 'url': source},
               'sex_age': '牡5', 'age_system': 'modern', 'place': '7'}
        race = {'date': '1967-03-12', 'course': '東京', 'field': 13, 'distance': 2500}
        raw = {'name': 'タマシユウホウ', 'birthday': '1963-03-29',
               'parents': [{'name': 'Sound Track'}, {'name': 'Rhoma'}], 'profile': {},
               'source_url': source, 'records': [{**race, 'track': '東京', 'place': '7'}]}
        def fetch(url, **kwargs):
            return '["unused.html","Unused","1960"]' if url.endswith('intl_index.txt') else '<html>profile</html>'
        for expected, accepted in [('タマシユウホウ', True), ('別の馬', False)]:
            observed = {**row, 'horse': dict(row['horse'])}
            data = {'supplemental_races': {'r': {**race, 'entrants': [observed]}}}
            overrides = {'races': {'r': {'entrant_updates': {'entry': {'expected_name': expected, 'sex_age': '牡4'}}}}}
            with patch('pipelines.synchronization.sync_racing_public_archive.fetch', side_effect=fetch), \
                 patch('pipelines.synchronization.sync_racing_public_archive.read_json', return_value=overrides), \
                 patch('pipelines.synchronization.sync_racing_public_archive.profile', return_value=raw):
                collect_archive_entrant_profiles(data, limit=1)
            self.assertEqual(source in data['entrant_profiles'], accepted)
            self.assertEqual(observed['sex_age'], '牡5')
            self.assertEqual(observed.get('profile_source'), source if accepted else None)

    def test_archive_profile_does_not_partially_link_a_conflicting_source(self):
        from pipelines.synchronization.sync_racing_public_archive import collect_archive_entrant_profiles
        source = 'https://www.ahonoora.com/direct_jp.html'
        row = {'horse': {'name': 'タマシユウホウ', 'url': source},
               'sex_age': '牡4', 'age_system': 'modern', 'place': '7'}
        later = {**row, 'horse': dict(row['horse'])}
        race = {'date': '1967-03-12', 'course': '東京', 'field': 13, 'distance': 2500}
        raw = {'name': 'タマシユウホウ', 'birthday': '1963-03-29',
               'parents': [{'name': 'Sound Track'}, {'name': 'Rhoma'}], 'profile': {},
               'source_url': source, 'records': [{**race, 'track': '東京', 'place': '7'}]}
        data = {'supplemental_races': {'r': {**race, 'entrants': [row]},
                                     'later': {**race, 'date': '1967-03-19', 'entrants': [later]}},
                'entrant_profiles': {}, 'failures': {}}
        def fetch(url, **kwargs):
            return '["unused.html","Unused","1960"]' if url.endswith('intl_index.txt') else '<html>profile</html>'
        with patch('pipelines.synchronization.sync_racing_public_archive.fetch', side_effect=fetch), \
             patch('pipelines.synchronization.sync_racing_public_archive.profile', return_value=raw):
            collect_archive_entrant_profiles(data, limit=1)
        self.assertEqual(data['entrant_profiles'], {})
        self.assertNotIn('profile_source', row)
        self.assertNotIn('profile_source', later)
        self.assertIn('no unique matching dated result', data['failures'][source])

    def test_archive_collector_uses_only_matching_scoped_name_correction(self):
        from pipelines.synchronization.sync_racing_public_archive import collect_archive_entrant_profiles
        source = 'https://www.ahonoora.com/mamool.html'
        row = {'source_horse_id': 'ahonoora-mamool', 'horse': {'name': 'Mammol', 'url': source},
               'sex_age': '牡5', 'age_system': 'modern', 'place': '15'}
        race = {'date': '2004-10-03', 'course': 'ロンシャン', 'field': 20, 'distance': 2400}
        raw = {'name': 'Mamool マムール', 'birthday': '1999-03-19',
               'parents': [{'name': 'In the Wings'}, {'name': 'Genovefa'}], 'source_url': source,
               'records': [{**race, 'track': 'ロンシャン', 'place': '15'}]}
        for expected, accepted in [('Mammol', True), ('Another Horse', False)]:
            data = {'supplemental_races': {'arc': {**race, 'entrants': [json.loads(json.dumps(row))]}}}
            override = {'races': {'arc': {'entrant_updates': {'ahonoora-mamool':
                        {'expected_name': expected, 'horse': {'name': 'Mamool'}}}}}}
            with patch('pipelines.synchronization.sync_racing_public_archive.read_json', return_value=override), \
                 patch('pipelines.synchronization.sync_racing_public_archive.fetch', side_effect=lambda url, **kwargs:
                       '["unused.html","Unused","1960"]' if url.endswith('intl_index.txt') else '<html>profile</html>'), \
                 patch('pipelines.synchronization.sync_racing_public_archive.profile', return_value=raw):
                collect_archive_entrant_profiles(data, limit=1)
            self.assertEqual(source in data.get('entrant_profiles', {}), accepted)
            self.assertEqual(data['supplemental_races']['arc']['entrants'][0]['horse']['name'], 'Mammol')

    def test_public_archive_profile_treats_invalid_colspan_as_one_cell(self):
        html = '''<table><tr><td>馬名</td><td>カブトザン</td></tr>
            <tr><td>生年月日</td><td>1963. 3.16</td></tr></table>
            <table><tr><td>年月日</td><td>競馬場</td><td>レース名</td><td>着順</td><td>頭数</td><td>距離</td><td>枠順</td><td>人気</td><td>騎手</td><td>斤量</td><td>馬場</td><td>タイム</td></tr>
            <tr><td>1967. 3.12</td><td>東京</td><td><a href="race.html">目黒記念</a></td>
            <td colspan="lightcyan"><b>2着</b></td><td>13頭</td><td>T2500</td><td>11</td><td>12</td><td>横山富雄</td><td>49</td><td>稍重</td><td>2:39.2</td></tr></table>'''
        parsed = parse_public_profile(html, 'https://www.ahonoora.com/kabutozan.html')
        self.assertEqual(parsed['records'][0]['date'], '1967-03-12')
        self.assertEqual(parsed['records'][0]['track'], '東京')
        self.assertEqual(parsed['records'][0]['place'], '2')
        self.assertEqual(parsed['records'][0]['field'], 13.0)

    def test_archive_entrant_strips_only_explicit_local_name_suffix(self):
        raw = {'name': 'カブトザン （地方名フカノニツト）', 'birthday': '1963-03-16',
               'parents': [{'name': 'タリヤートス Tulyartos'}, {'name': 'ヤマカブト'}],
               'profile': {}, 'source_url': 'https://www.ahonoora.com/kabutozan.html',
               'records': [{'date': '1967-03-12', 'track': '東京', 'field': 13,
                            'distance': 2500, 'place': '12'}]}
        race = {'date': '1967-03-12', 'course': '東京', 'field': 13, 'distance': 2500}
        archive_entrant_profile(raw, 'カブトザン', 1963, race, {'place': '12'})
        for name in ['カブトシロー', 'フカノニツト']:
            with self.assertRaises(ValueError):
                archive_entrant_profile(raw, name, 1963, race, {'place': '12'})
        with self.assertRaises(ValueError):
            archive_entrant_profile({**raw, 'name': 'カブトザン（地方名Local Alias）'},
                                    'Local Alias', 1963, race, {'place': '12'})
        breeding_name = {**raw, 'name': 'カブトザン（繁殖名：繁殖後名）'}
        archive_entrant_profile(breeding_name, 'カブトザン', 1963, race, {'place': '12'})
        with self.assertRaises(ValueError):
            archive_entrant_profile(breeding_name, '繁殖後名', 1963, race, {'place': '12'})

    def test_biographical_lead_requires_the_named_racing_profession_and_full_dates(self):
        content = ("'''鈴木 勝太郎'''（すずき かつたろう、[[1913年]][[1月16日]] - [[1999年]][[3月4日]]）は、"
                   '[[日本]]の[[騎手]]・[[調教師]]。')
        page = lambda body: {'title':'鈴木勝太郎','revisions':[{'slots':{'main':{'content':body}}}]}
        result = wikipedia_person(page(content), '鈴木勝太郎')
        self.assertEqual(result['birthday'], '1913-01-16')
        self.assertEqual(result['death'], '1999-03-04')
        self.assertEqual(set(result['identities']), {'jockey','trainer'})
        self.assertEqual(result['image_file'], '')
        for changed in [content.replace('鈴木 勝太郎','別人'), content.replace('1月16日','2月30日'),
                        content.replace('[[騎手]]・[[調教師]]','[[文学者]]'), content.replace('[[1913年]][[1月16日]]','[[1913年]]')]:
            with self.assertRaises(ValueError): wikipedia_person(page(changed), '鈴木勝太郎')

    def test_big_red_farm_gallery_uses_the_entrance_scene_and_not_the_horse_or_icon(self):
        source = 'https://www.bigredfarm.jp/blank-301'
        path = '/media/7fda23_8d684c05c0db4b8db83763abab1d87f3~mv2.jpg'
        html = ('<title>一般見学のご案内 | ビッグレッドファーム</title>'
                '<img alt="_MG_3312.JPG" src="https://static.wixstatic.com'+path+'/v1/fill/w_229,h_153/photo.jpg">'
                '<img alt="見学アイコン.JPG" src="https://static.wixstatic.com/media/horse.jpg">')
        images = farm_photos(html, source, 'ビッグレッドファーム')
        self.assertEqual(images, [{'url':'https://static.wixstatic.com'+path,'type':'牧场入口与设施',
                                  'reported_caption':'','source':source,'context_year':''}])
        for changed in [html.replace('static.wixstatic.com'+path, 'example.com'+path),
                        html.replace('_MG_3312.JPG', '見学アイコン.JPG')]:
            with self.assertRaises(ValueError): farm_photos(changed, source, 'ビッグレッドファーム')

    def test_dated_ranked_post_matches_its_full_career_field_without_using_the_headline_purse(self):
        source = 'https://example.blogspot.com/2008/10/result.html'
        title = 'SANTA ANITA - 52.000$ - CASINO DRIVE'
        html = ('<div class="post"><meta itemprop="url" content="'+source+'">'
                '<h3 class="post-title">'+title+'</h3><abbr class="published" title="2008-10-14T20:24:00Z"></abbr>'
                '<div class="post-body">By Recorder<br>1º Casino Drive<br>2º Dakota Phone<br>3º Sensational Score</div></div>')
        expected = {'date':'2008-10-12','name':'一般競走','english_name':'Allowance','track':'サンタアニタパーク',
                    'distance':1709.928,'surface':'オールウェザー','source_url':'https://example.com/career',
                    'place':'1','field':3,'weight':52.5,'time':'1:42.14'}
        horse = {'id':'casinodrive','en':'Casino Drive','jbis':'https://www.jbis.or.jp/horse/0000887044/'}
        order = ranked_post_order(html, source, title, expected['date'], 'Allowance')
        race = annual_order_result(order, expected, horse)
        self.assertEqual(race['id'], 'post-20081012-result')
        self.assertEqual([r['horse']['name'] for r in race['entrants']], ['Casino Drive','Dakota Phone','Sensational Score'])
        self.assertIsNone(race['entrants'][0]['earnings'])
        self.assertIsNone(race['entrants'][1]['weight'])
        self.assertNotIn('published_prizes', race)
        for changed in [html.replace('2008-10-14', '2009-10-14'), html.replace('2008-10-14', '2008-10-11'),
                        html.replace(title, 'Another race'), html.replace('content="'+source, 'content="https://other.example/')]:
            with self.assertRaises(ValueError): ranked_post_order(changed, source, title, expected['date'], 'Allowance')
        for changed in [html.replace('3º Sensational Score', ''), html.replace('2º Dakota Phone', '1º Dakota Phone'),
                        html.replace('3º Sensational Score', '3º Dakota Phone')]:
            with self.assertRaises(ValueError): annual_order_result(ranked_post_order(changed, source, title, expected['date'], 'Allowance'), expected, horse)

    def test_newspaper_full_order_separates_scratches_and_keeps_actual_earnings_unknown(self):
        source = 'https://www.latimes.com/archives/la-xpm-1990-10-18-sp-100-story.html'
        html = ('<meta property="article:published_time" content="1990-10-18T07:00:00">'
                '<link rel="canonical" href="'+source+'"><h1>Example race report</h1>'
                '<article><div data-element="story-body">'
                '<p>Story Winner fought off favored Second Runner in the final stages to win the $100,000 '
                'Example Handicap by a head Wednesday at Example Park.</p>'
                '<p>After a break, Story Winner, who had returned, covered the 1 1/4 miles on turf '
                'in 1:58 in his first collaboration with Example Rider.</p>'
                '<p>Second Runner, the favorite, was two lengths ahead of Third Runner, who was a length '
                'better than Fourth Runner. Sample Horse, Sixth Runner, Seventh Runner and Eighth Runner '
                'completed the order of finish after Ninth Runner and Tenth Runner were scratched.</p>'
                '</div></article>')
        expected = {'date':'1990-10-17','name':'架空競走','english_name':'Example Handicap',
                    'track':'架空競馬場','course_english':'Example Park','field':8,'place':'5',
                    'distance':2011.68,'surface':'芝','source_url':'https://example.com/career','time':'2:00.0'}
        horse = {'id':'sample','en':'Sample Horse','jbis':'https://example.com/horse'}
        race = newspaper_report_result(html, source, 'Example race report', expected, horse)
        self.assertEqual(race['field'], 8)
        self.assertEqual([row['place'] for row in race['entrants']], [*map(str, range(1,9)),'取消','取消'])
        self.assertEqual(race['entrants'][0]['time'], '1:58')
        self.assertEqual(race['entrants'][0]['jockey']['name'], 'Example Rider')
        self.assertEqual(race['entrants'][1]['margin'], '头差')
        self.assertEqual(race['entrants'][4]['prototype_id'], 'sample')
        self.assertEqual(race['entrants'][4]['time'], '2:00.0')
        unknown_time = newspaper_report_result(html, source, 'Example race report', {**expected,'time':'―'}, horse)
        self.assertEqual(unknown_time['entrants'][4]['time'], '')
        self.assertTrue(all(row['earnings'] is None for row in race['entrants']))
        self.assertNotIn('published_prizes', race)
        no_scratches = html.replace(' after Ninth Runner and Tenth Runner were scratched', '')
        self.assertEqual(len(newspaper_report_result(no_scratches, source, 'Example race report', expected, horse)['entrants']), 8)
        for changed in [html.replace('Seventh Runner and Eighth Runner', 'Seventh Runner'),
                        html.replace('Seventh Runner and Eighth Runner', 'Seventh Runner and Sixth Runner'),
                        html.replace('1 1/4 miles', '1 1/2 miles'), html.replace('on turf', 'on dirt'),
                        html.replace('Wednesday at', 'Tuesday at'), html.replace('Second Runner, the favorite', 'Other Runner, the favorite'),
                        html.replace('1990-10-18T07:00:00', '1990-10-19T07:00:00'),
                        html.replace('href="'+source, 'href="https://other.example/'),
                        html.replace('Example race report', 'Another report')]:
            with self.assertRaises(ValueError): newspaper_report_result(changed, source, 'Example race report', expected, horse)
        for change in [{'place':'4'},{'field':7},{'date':'1990-10-16'},{'course_english':'Other Park'},
                       {'english_name':'Other Handicap'}]:
            with self.assertRaises(ValueError): newspaper_report_result(html, source, 'Example race report', {**expected,**change}, horse)

    def test_jra_private_use_title_keeps_the_verified_kanji(self):
        self.assertEqual(jra_race_title('\ue60e坂山特別'), '逢坂山特別')
        self.assertEqual(jra_race_title('逢坂山特別'), '逢坂山特別')
        self.assertEqual(jra_race_title('野路菊ステークス'), '野路菊ステークス')

    def test_british_venue_photos_exclude_logos_other_hosts_and_other_courses(self):
        source = 'https://www.thejockeyclub.co.uk/epsom/about/'
        path = '/globalassets/racecourses/epsom-downs/'
        first = path+'visitor-info/epsom_views_parking_paradering.jpg'
        second = path+'about/epsom_downs_ariel_shot.jpg'
        html = ('<title>About Epsom Downs Racecourse</title><img src="/logo.svg">'
                '<img src="'+first+'?IMAGEMAX&amp;settings=crop"><img src="'+second+'">'
                '<img src="'+first+'?settings=mobile"><img src="/globalassets/racecourses/haydock-park/other.jpg">')
        profile = operator_course_photos(html, source, 'エプソム')
        self.assertEqual([image['label'] for image in profile['images']], ['亮相圈', '赛道与看台'])
        self.assertTrue(all('?' not in image['url'] for image in profile['images']))
        for document, url, name in [(html, source, 'ヘイドック'),
                (html.replace('About Epsom Downs Racecourse', 'Other Venue'), source, 'エプソム'),
                (html.replace(second, '/another.jpg'), source, 'エプソム'),
                (html.replace(second, 'https://example.com'+second), source, 'エプソム')]:
            with self.assertRaises(ValueError): operator_course_photos(document, url, name)

    def test_curragh_gallery_reads_the_approved_scene_without_promotional_backgrounds(self):
        source = 'https://www.curragh.ie/about/'
        scene = '/wp-content/uploads/2024/01/image-5.jpg'
        html = ('<title>About - The Curragh Where Champions are Made</title><main>'
                '<div style="background-image: url(https://www.curragh.ie'+scene+');"></div>'
                '<div style="background-image:url(https://www.curragh.ie/wp-content/uploads/2024/01/image-4.jpg)"></div>'
                '<img src="/footer-promotion.jpg"></main>')
        profile = operator_course_photos(html, source, 'カラ')
        self.assertEqual(profile['images'], [{'url': 'https://www.curragh.ie'+scene,
                          'label': '草地赛道与观赛区', 'source': source}])
        for changed in [html.replace('www.curragh.ie'+scene, 'example.com'+scene),
                        html.replace('image-5.jpg', 'image-4.jpg'), html.replace('<main>', '<footer>').replace('</main>', '</footer>')]:
            with self.assertRaises(ValueError): operator_course_photos(changed, source, 'カラ')

    def test_goodwood_history_gallery_keeps_only_the_verified_venue_scenes(self):
        source = 'https://www.goodwood.com/horseracing/about/'
        stand = '/bynderassets/7638/Large-RacecourseHistoric_02.jpg'
        race = '/bynderassets/7719/Large-RacecourseHistoric_05.jpg'
        html = ('<title>About Goodwood Racecourse | History of Horseracing | Goodwood</title>'
                '<img src="'+stand+'?crop=1"><img src="'+race+'">'
                '<img src="/bynderassets/7723/Website-Racecourse_1929_01.jpg">')
        images = operator_course_photos(html, source, 'グッドウッド')['images']
        self.assertEqual([row['label'] for row in images], ['历史看台与观赛区', '历史赛场'])
        self.assertEqual(len(images), 2)
        with self.assertRaises(ValueError): operator_course_photos(html.replace(race, '/missing.jpg'), source, 'グッドウッド')

    def test_te_rapa_history_photo_requires_the_venue_and_its_article_caption(self):
        source = 'https://waikatoracing.co.nz/about'
        scene = '/sites/terapa/files/2021-05/img_9353_1080x1080c1pcenter.jpg'
        html = ('<title>About - Waikato Thoroughbred Racing</title><main>'
                '<p>Te Rapa Racecourse, Hamilton</p><article>'
                '<img src="'+scene+'" alt="Old track view"></article>'
                '<img src="/sponsor.jpg"></main>')
        images = operator_course_photos(html, source, 'テラパ')['images']
        self.assertEqual(images, [{'url': 'https://waikatoracing.co.nz'+scene,
                                  'label': '历史赛道景观', 'source': source}])
        for changed in [html.replace('Te Rapa Racecourse, Hamilton', 'Other Venue'),
                        html.replace('Old track view', 'Sponsor'),
                        html.replace('<article>', '<footer>').replace('</article>', '</footer>')]:
            with self.assertRaises(ValueError): operator_course_photos(changed, source, 'テラパ')

    def test_riccarton_photo_belongs_to_the_named_club_facility_section(self):
        source = 'https://racing.riccartonpark.nz/'
        scene = '/sites/riccartonpark/files/2024-06/villas%20stand%20back%20drop.JPG'
        html = ('<title>Canterbury Jockey Club - New Zealand Horse Racing</title>'
                '<main><h1>Riccarton Park</h1><div class="feature-tile"><img src="'+scene+'"></div>'
                '<img src="/sponsor.jpg"></main>')
        photos = operator_course_photos(html, source, 'リッカートン')['images']
        self.assertEqual(photos, [{'url': source.rstrip('/')+scene, 'label': '看台与草地观众区', 'source': source}])
        for changed in [html.replace('Riccarton Park', 'Another Venue'), html.replace('feature-tile', 'sponsor')]:
            with self.assertRaises(ValueError): operator_course_photos(changed, source, 'リッカートン')

    def test_arao_retrospective_photo_keeps_the_relocated_memorial_apart_from_food(self):
        source = 'https://www.keiba.go.jp/furlong/2024/20240110_01/'
        photo = '../img/20240110_01_05.jpg'
        caption = '荒尾競馬のゴールの装飾が移設されています'
        html = ('<h1><img src="/logo.png"></h1><h1>BAOO荒尾「福家」</h1><a class="pop-image" href="'+photo+'">'
                '<img src="'+photo+'"><div>'+caption+'</div></a>'
                '<a class="pop-image" href="../img/20240110_01_03.jpg">'
                '<img src="../img/20240110_01_03.jpg"><div>ホルモンとごはん</div></a>')
        result = operator_course_photos(html, source, '荒尾')
        self.assertEqual(len(result['images']), 1)
        self.assertEqual(result['images'][0]['label'], '原终点装饰（迁移后）')
        for changed in [html.replace(caption, 'メニュー一覧'),
                        html.replace('BAOO荒尾', 'Other venue'),
                        html.replace(photo, 'https://example.com/photo.jpg')]:
            with self.assertRaises(ValueError): operator_course_photos(changed, source, '荒尾')

    def test_editorial_race_section_excludes_the_unverified_lead_and_winner_widget(self):
        from pipelines.racing_pipeline.race_terms import netkeiba_race_introduction
        source = 'https://dir.netkeiba.com/keibamatome/detail.html?no=3907'
        html = ('<title>クリスタルカップのレース概要・歴代優勝馬 | netkeiba</title>'
                '<span class="Jiten_Data_Time">更新日：<time>2024/2/15 21:08</time></span>'
                '<div class="Column_Detail_Txt_Box_inner"><div class="ColumnRead"><p>2006年まで開催。</p></div>'
                '<h1>過去の優勝馬</h1><p>別の勝馬</p><h1>クリスタルカップとは</h1>'
                '<p>1987年に<a>中山</a>で創設。</p><div class="banner320"><p>広告</p></div>'
                '<h1>関連情報</h1><p>他の競走</p></div>')
        row = netkeiba_race_introduction(html, source, 'クリスタルカップ')
        self.assertEqual((row['updated_on'], row['description']), ('2024-02-15', '1987年に中山で創設。'))
        for changed in [html.replace('クリスタルカップとは', '他の競走とは'),
                        html.replace('クリスタルカップのレース概要', 'クイーンカップのレース概要')]:
            with self.assertRaises(ValueError): netkeiba_race_introduction(changed, source, 'クリスタルカップ')

    def test_local_operator_introduction_excludes_results_and_prize_tables(self):
        from pipelines.racing_pipeline.race_terms import local_operator_history
        source = 'https://www.f-keiba.com/race/dirtgrade/heiwa2023.html'
        html = ('<div class="h2-dirtgrade"><h2>第69回 平和賞（SIII）</h2><p>賞金 13000000円</p></div>'
                '<h3><img alt="平和賞とは"></h3><p>1955年に重賞競走として制定。</p>'
                '<h3><img alt="昨年のレース模様"></h3><p>昨年の優勝馬</p>')
        row = local_operator_history(html, source, '平和賞')
        self.assertEqual((row['year'], row['description']), (2023, '1955年に重賞競走として制定。'))
        for changed in [html.replace('平和賞とは', '出走馬'), html.replace('第69回 平和賞', '第69回 クイーン賞')]:
            with self.assertRaises(ValueError): local_operator_history(changed, source, '平和賞')
        source = 'https://www.kasamatsu-keiba.com/news/detail/1500'
        html = ('<div class="sec_in"><h2 class="l_title_h">第５０回 岐阜金賞（ＳＰⅠ） 特設ページ</h2>'
                '<time>2026/09/25</time><h4>１ 実施日時・条件</h4><div><p>賞金1000万円</p></div>'
                '<h4>２ レース概要</h4><div><p>３歳三冠の最終戦。</p></div>'
                '<h4>３ 過去３年の結果</h4><div><p>過去の優勝馬</p></div></div>')
        row = local_operator_history(html, source, '岐阜金賞')
        self.assertEqual((row['year'], row['description']), (2026, '３歳三冠の最終戦。'))
        with self.assertRaises(ValueError): local_operator_history(html.replace('レース概要', '出走予定馬'), source, '岐阜金賞')

    def test_negishi_museum_gallery_requires_historical_photo_captions(self):
        source = 'https://bajibunka.or.jp/uma/about.html'
        html = ('<title>馬の博物館</title><h2>根岸競馬場の歴史</h2>'
                '<p><img src="/uma/images/image20130922_9.jpg">根岸競馬場のレース風景（1934年5月18日）</p>'
                '<p><img src="/uma/images/image20130922_8.jpg">帝室御賞典競走当日の根岸競馬場の様子(1908年)</p>'
                '<p><img src="/uma/images/image20131109.jpg">現在の博物館</p>')
        images = operator_course_photos(html, source, '横浜')['images']
        self.assertEqual([row['label'] for row in images], ['比赛场景（1934年5月18日）', '帝室御赏典赛日（1908年）'])
        for changed in [html.replace('根岸競馬場の歴史', '博物館について'),
                        html.replace('image20130922_9.jpg', 'image20131109.jpg'),
                        html.replace('1934年5月18日', '1935年5月18日')]:
            with self.assertRaises(ValueError): operator_course_photos(changed, source, '横浜')

    def test_jra_hall_horse_matches_ordered_parents_and_keeps_yen_units(self):
        source = 'https://www.jra.go.jp/gallery/dendo/horse06/'
        fields = {'馬名': 'トキノミノル', '出生年': '1948年（昭和23年）', '父': 'セフト',
                  '母': '第弐タイランツクヰーン', '馬主': '永田 雅一氏', '競走成績': '10戦10勝', '獲得賞金': '4,257,150円'}
        html = '<table><caption>プロフィール</caption>'+''.join('<tr><th>'+k+'</th><td>'+v+'</td></tr>' for k, v in fields.items())+'</table>'
        parents = ['セフト(IRE)', '第弐タイランツクヰーン']
        profile = jra_horse(html, source, 'トキノミノル', 1948, parents)
        self.assertEqual(profile['owner'], '永田 雅一')
        self.assertEqual(profile['record'], '10戦10勝')
        self.assertEqual(profile['earnings_yen'], 4257150)
        for changed, url, name, year, pair in [(html, source, '別馬', 1948, parents),
                (html, source, 'トキノミノル', 1949, parents), (html, source, 'トキノミノル', 1948, parents[::-1]),
                (html, source.replace('www.jra.go.jp', 'example.com'), 'トキノミノル', 1948, parents),
                (html.replace('プロフィール', '主な産駒'), source, 'トキノミノル', 1948, parents)]:
            with self.assertRaises(ValueError): jra_horse(changed, url, name, year, pair)
        for amount in ['4,257,150万円', '4,257,150円（換算）', 'USD 4,257,150']:
            self.assertIsNone(jra_horse(html.replace('4,257,150円', amount), source, 'トキノミノル', 1948, parents)['earnings_yen'])

    def test_named_racing_biography_keeps_role_dates_and_death_separate_from_birth(self):
        content = '{{騎手\n|名=川島正行\n|生={{生年月日と年齢|1947|9|27}}\n|死={{死亡年月日と没年齢|1947|9|27|2014|9|7}}\n|出=[[千葉県]][[山武郡]]<ref name="birth">[https://example.com/ Birthplace | source]</ref>\n|画=[[File:Portrait.jpg|240px]]\n|初=1964年\n|引=1987年\n|調初=1990年\n|調引=2014年9月7日\n}}'
        page = {'title':'川島正行','revisions':[{'slots':{'main':{'content':content}}}]}
        profile = wikipedia_person(page, '川島正行')
        self.assertEqual(profile['birthday'], '1947-09-27')
        self.assertEqual(profile['death'], '2014-09-07')
        self.assertEqual(profile['birthplace'], '千葉県山武郡')
        self.assertEqual(profile['image_file'], 'Portrait.jpg')
        self.assertEqual(profile['identities']['jockey']['引退年月日'], '1987年')
        self.assertEqual(profile['identities']['trainer']['初免許年'], '1990年')
        for title, raw in [('別人', content), ('川島正行', content.replace('名=川島正行', '名=別人')),
                           ('川島正行', content.replace('騎手', '政治家')), ('川島正行', content.replace('1947|9|27}}', '1947|2|30}}'))]:
            with self.assertRaises(ValueError): wikipedia_person({'title':title,'revisions':[{'slots':{'main':{'content':raw}}}]}, '川島正行')

    def test_biography_portrait_failure_keeps_verified_fields_and_birth_conflicts_keep_existing_data(self):
        from copy import deepcopy
        from pipelines.synchronization.sync_racing_profiles import collect_wikipedia_people
        key = 'person-川島正行'
        catalog = {'people':{key:{'ja':'川島 正行','roles':['trainer'],'facts':[['生日','1947-09-27']]}}}
        content = '{{騎手\n|名=川島正行\n|生={{生年月日と年齢|1947|9|27}}\n|画=[[File:Portrait.jpg]]\n|調初=1990年\n}}'
        response = {'query':{'pages':[{'title':'川島正行 (競馬)','revisions':[{'slots':{'main':{'content':content}}}]}]}}
        data = {}
        with patch('pipelines.synchronization.sync_racing_profiles.read_json',return_value=catalog), patch('pipelines.racing_pipeline.transport.wikipedia_api',return_value=response), patch('pipelines.racing_pipeline.transport.wikipedia_portrait',side_effect=RuntimeError('invalid Wikipedia API response')):
            collect_wikipedia_people(data)
        self.assertEqual(data['wikipedia_people'][key]['birthday'], '1947-09-27')
        self.assertIn('image:川島正行', data['wikipedia_person_failures'])
        accepted = deepcopy(data['wikipedia_people'])
        catalog['people'][key]['facts'] = [['生日','1948-09-27']]
        with patch('pipelines.synchronization.sync_racing_profiles.read_json',return_value=catalog), patch('pipelines.racing_pipeline.transport.wikipedia_api',return_value=response):
            collect_wikipedia_people(data)
        self.assertEqual(data['wikipedia_people'], accepted)
        self.assertIn('birthday conflicts', data['wikipedia_person_failures']['川島正行'])

    def test_portrait_rate_limit_saves_the_current_biography_and_stops_further_requests(self):
        from pipelines.synchronization.sync_racing_profiles import collect_wikipedia_people
        first = 'person-川島正行'
        catalog = {'people': {first: {'ja': '川島正行', 'roles': ['trainer'], 'facts': []},
                             'person-武豊': {'ja': '武豊', 'roles': ['jockey'], 'facts': []}}}
        content = '{{調教師|名=川島正行|生={{生年月日と年齢|1947|9|27}}|画=New portrait.jpg}}'
        pages = [{'title': '川島正行', 'revisions': [{'slots': {'main': {'content': content}}}]}]
        data = {'wikipedia_people': {first: {'image': '/old.jpg', 'image_file': 'Old portrait.jpg',
                                            'image_original': '/old-original.jpg'}}}
        with patch('pipelines.synchronization.sync_racing_profiles.read_json', return_value=catalog), \
                patch('pipelines.racing_pipeline.transport.wikipedia_api', return_value={'query': {'pages': pages}}), \
                patch('pipelines.racing_pipeline.transport.wikipedia_portrait', side_effect=OSError('curl: (56) The requested URL returned error: 429')) as portrait:
            self.assertFalse(collect_wikipedia_people(data))
        self.assertEqual(data['wikipedia_people'][first]['birthday'], '1947-09-27')
        self.assertEqual(data['wikipedia_people'][first]['image_file'], 'Old portrait.jpg')
        self.assertEqual(data['wikipedia_people'][first]['image_original'], '/old-original.jpg')
        self.assertEqual(portrait.call_count, 1)

    def test_foreign_jockey_biography_uses_approved_full_japanese_spelling(self):
        from pipelines.synchronization.sync_racing_profiles import collect_wikipedia_people
        key = 'person-b.アヴドゥラ'
        names = ['ブレントン・アヴドゥラ', 'ブレントン・アブドゥラ']
        catalog = {'people': {key: {'ja': 'B.アヴドゥラ', 'aliases': names, 'roles': ['jockey'], 'facts': []}}}
        content = '{{騎手|名=ブレントン・アブドゥラ|生={{生年月日と年齢|1991|1|18}}|出=オーストラリア|初=2007年}}'
        page = {'title': names[0], 'revisions': [{'slots': {'main': {'content': content}}}]}
        with self.assertRaises(ValueError): wikipedia_person(page, names[0])
        self.assertEqual(wikipedia_person(page, names[0], names)['birthday'], '1991-01-18')
        data = {}
        with patch('pipelines.synchronization.sync_racing_profiles.read_json', return_value=catalog), patch('pipelines.racing_pipeline.transport.wikipedia_api', return_value={'query': {'pages': [page]}}) as query:
            collect_wikipedia_people(data)
        self.assertEqual(data['wikipedia_people'][key]['birthday'], '1991-01-18')
        self.assertEqual(data['wikipedia_people'][key]['identities'], {'jockey': {}})
        self.assertNotIn('B.アヴドゥラ', query.call_args[0][1]['titles'])

    def test_english_biography_uses_one_existing_full_name_alias_without_expanding_initials(self):
        from pipelines.synchronization.sync_racing_profiles import collect_english_biographies
        key = 'person-g.モス'
        person = {'ja': 'G.モス', 'aliases': ['Gérald Mossé'], 'roles': ['jockey'], 'facts': []}
        content = '{{Infobox horseracing personality|name=Gérald Mossé|occupation=Jockey|birth_date={{birth date|1967|1|3}}}}'
        page = {'title': 'Gérald Mossé', 'revisions': [{'slots': {'main': {'content': content}}}]}
        catalog = {'people': {key: person, 'person-initials': {**person, 'aliases': ['G. Mossé']}}}
        data = {}
        with patch('pipelines.synchronization.sync_racing_profiles.read_json', return_value=catalog), patch('pipelines.racing_pipeline.transport.wikipedia_api', return_value={'query': {'pages': [page]}}) as query:
            collect_english_biographies(data)
        self.assertEqual(data['wikipedia_people'][key]['birthday'], '1967-01-03')
        self.assertNotIn('person-initials', data['wikipedia_people'])
        self.assertNotIn('G. Mossé', query.call_args[0][1]['titles'])

    def test_historical_kana_display_aliases_require_one_full_name_translation(self):
        labels = spelling_display_names({'ギャロップダイナ':'飞驰戴纳', 'ダイナ':'戴纳', 'Untranslated':'Untranslated'})
        self.assertEqual(labels[pedigree_name('ギヤロツプダイナ')], '飞驰戴纳')
        self.assertNotIn(pedigree_name('別ギャロップダイナ'), labels)
        self.assertNotIn('untranslated', labels)
        ambiguous = spelling_display_names({'ファニー':'芳妮', 'フアニー':'芬妮'})
        self.assertNotIn(pedigree_name('ファニー'), ambiguous)

    def test_jra_course_photos_require_the_named_venue_and_exclude_maps(self):
        url = 'https://japanracing.jp/en/racing/go_racing/jra_racecourses/j02.html'
        html = '<h1>Racecourses (JRA) Nakayama Racecourse</h1><div class="photo"><img src="img/j02_im01.jpg"><img src="img/j02_im02.jpg"><img src="img/j02_im03.gif"><img src="img/j01_im01.jpg"></div>'
        images = jra_course_photos(html, url, 'Nakayama')['images']
        self.assertEqual(len(images), 2)
        self.assertIn('鸟瞰', images[1]['label'])
        for document, source, name in [(html, url, 'Tokyo'), (html, url.replace('japanracing.jp', 'other.example'), 'Nakayama'),
                                       (html.replace('class="photo"', 'class="map"'), url, 'Nakayama')]:
            with self.assertRaises(ValueError): jra_course_photos(document, source, name)

    def test_nar_venue_photos_exclude_other_venues_facility_icons_and_maps(self):
        source = 'https://www.keiba.go.jp/guide/08/'
        html = '<h3>川崎競馬場</h3><img alt="川崎競馬場 写真1" src="../../img/guide/08/course_detail_01.jpg">'
        html += '<img alt="川崎競馬場 写真2" src="../../img/guide/08/course_detail_02.jpg">'
        html += '<img alt="川崎競馬場 写真1" src="../../img/guide/07/course_detail_01.jpg"><img alt="案内図" src="map.jpg">'
        profile = nar_course_photos(html, source, '川崎')
        self.assertEqual(len(profile['images']), 2)
        self.assertEqual(profile['source_label'], 'NAR · 赛马场指南')
        for document, url, name in [(html, source, '旧川崎'), (html, source.replace('www.keiba.go.jp', 'other.example'), '川崎'),
                                    (html.replace('川崎競馬場 写真', '地図'), source, '川崎')]:
            with self.assertRaises(ValueError): nar_course_photos(document, url, name)

    def test_funabashi_facility_guide_keeps_aerial_and_stand_photographs(self):
        source = 'https://www.f-keiba.com/guide/index.html'
        html = '<title>船橋競馬場ガイド｜船橋ケイバ</title><h1>船橋競馬場ガイド</h1>'
        html += '<img alt="競馬場全景" src="./images/guide/pic_keibajo_full.jpg?20250327">'
        html += '<img alt="スタンド全景" src="./images/guide/pic_stand_full.jpeg?20250327">'
        html += '<img alt="ボックスルーム" src="./images/guide/room.jpg">'
        profile = operator_course_photos(html, source, '船橋')
        self.assertEqual([row['label'] for row in profile['images']], ['改建后全景', '新看台外观'])
        with self.assertRaises(ValueError): operator_course_photos(html, source, '笠松')
        with self.assertRaises(ValueError): operator_course_photos(html.replace('pic_stand_full.jpeg', 'other.jpg'), source, '船橋')

    def test_kembla_course_photo_excludes_the_track_plan_and_board_portrait(self):
        url = 'https://kemblagrangeracing.com.au/about/'
        photo = '/wp-content/uploads/2023/12/THE_GONG_2023-332.jpg'
        html = '<title>About Us - Kembla Grange Racecourse</title><h2>TRACK DATA</h2><img src="'+photo+'">'
        html += '<img src="/wp-content/uploads/2023/12/Asset-25s-1.webp"><img src="/wp-content/uploads/2026/03/Board-sceeenshot--768x485.jpg">'
        images = operator_course_photos(html, url, 'ケンブラグランジ')['images']
        self.assertEqual([image['url'] for image in images], ['https://kemblagrangeracing.com.au'+photo])
        with self.assertRaises(ValueError): operator_course_photos(html.replace(photo, '/other.jpg'), url, 'ケンブラグランジ')
        with self.assertRaises(ValueError): operator_course_photos(html, url, 'キャンベラ')

    def test_doncaster_course_photos_read_lazy_images_without_placeholders_or_sponsors(self):
        url = 'https://www.doncaster-racecourse.co.uk/doncaster-racecourse/about-us'
        paths = ['/DoncasterRacecourse/images/upload/'+name+'.jpg' for name in [
            'bf37e6be-0d7c-400c-93de-0aa9c2008319', '5e7a786e-95c6-4e49-9082-591b8e3615ce']]
        html = '<title>About Us | Doncaster Racecourse</title>'
        html += ''.join('<img src="data:image/svg+xml;base64,cGxhY2Vob2xkZXI=" data-src="'+path+'">' for path in paths)
        html += '<img data-src="/DoncasterRacecourse/images/sponsors/betfred-logo.png">'
        profile = operator_course_photos(html, url, 'ドンカスター')
        self.assertEqual([image['url'] for image in profile['images']], ['https://www.doncaster-racecourse.co.uk'+path for path in paths])
        for changed in [html.replace('data-src=', 'data-placeholder='), html.replace(paths[0], 'https://other.example'+paths[0])]:
            with self.assertRaises(ValueError): operator_course_photos(changed, url, 'ドンカスター')
        with self.assertRaises(ValueError): operator_course_photos(html, url, 'ニューマーケット')

    def test_cologne_history_photos_exclude_portraits_and_translation_icons(self):
        url = 'https://koeln-galopp.de/historie/'
        paths = ['/wp-content/uploads/2025/11/'+name+'.webp' for name in ['02_Publikumsandrang', '03_Musikpavillon']]
        html = '<title>Historie - Koeln Galopp</title>'
        html += ''.join('<img src="'+path+'">' for path in paths)
        html += '<img src="/wp-content/uploads/2023/06/01_Margit_Grafin_Batthyany.jpg">'
        html += '<img src="/wp-content/plugins/accessibility-onetap/assets/images/german.png">'
        images = operator_course_photos(html, url, 'ケルン')['images']
        self.assertEqual([image['label'] for image in images], ['历史观众区', '历史音乐亭'])
        self.assertEqual([image['url'] for image in images], ['https://koeln-galopp.de'+path for path in paths])
        with self.assertRaises(ValueError): operator_course_photos(html.replace(paths[1], '/other.jpg'), url, 'ケルン')
        with self.assertRaises(ValueError): operator_course_photos(html, url, 'フランクフルト')

    def test_moonee_valley_photos_read_initial_content_instead_of_placeholder_images(self):
        url = 'https://www.thevalley.com.au/about/about-mvrc'
        path = '/dam/jcr:4c577d14-a438-465b-b69f-348b8decab51/page-4---history.jpg'
        body = 'Moonee Valley Racing Club<figure><img src="'+path+'"></figure><img src="/sponsor.jpg">'
        page = {'@name':'about-mvrc','title':'About MVRC | The Valley','main':{'0':{'content':{'00':{'body':body}}}}}
        html = '<title>About MVRC | The Valley</title><img src="data:image/gif;base64,R0lGODlh">'
        html += '<script id="__NEXT_DATA__" type="application/json">'+json.dumps({'props':{'pageProps':{'page':page}}})+'</script>'
        images = operator_course_photos(html, url, 'ムーニーバレー')['images']
        self.assertEqual([image['url'] for image in images], ['https://public.thevalley.com.au'+path])
        for changed in [html.replace('"@name": "about-mvrc"', '"@name": "other-venue"'),
                        html.replace(path, 'https://other.example'+path), html.replace('__NEXT_DATA__', 'other-data')]:
            with self.assertRaises(ValueError): operator_course_photos(changed, url, 'ムーニーバレー')
        with self.assertRaises(ValueError): operator_course_photos(html, url, 'フレミントン')

    def test_france_galop_course_photos_use_the_named_gallery_and_exclude_maps(self):
        url = 'https://www.france-galop.com/fr/hippodromedeauville'
        html = '<title>Deauville | France Galop</title><img src="/sites/default/files/hippo_deauville.png">'
        html += '<div id="hippo-galerie-photo"><div class="photoswipe-gallery">'
        html += ''.join('<a class="photoswipe" href="/sites/default/files/'+name+'-scoopdyga.jpg"></a>' for name in ['00158196-180','00214942-042','00215651-056'])
        html += '</div></div><img src="/sites/default/files/qrcodes/share.svg">'
        profile = operator_course_photos(html,url,'ドーヴィル')
        self.assertEqual(len(profile['images']),3)
        self.assertEqual({photo['credit'] for photo in profile['images']},{'Scoopdyga'})
        self.assertNotIn('hippo_deauville.png',str(profile))
        for changed in [html.replace('hippo-galerie-photo','other-gallery'),html.replace('00215651-056-scoopdyga','other')]:
            with self.assertRaises(ValueError): operator_course_photos(changed,url,'ドーヴィル')
        with self.assertRaises(ValueError): operator_course_photos(html,url,'サンクルー')

    def test_old_nagoya_report_keeps_credited_venue_frames_with_the_old_site(self):
        url = 'https://hicbc.com/magazine/article/?id=post-5951'
        title = 'さよなら「どんこ競馬場」　73年の歴史に幕を下ろした最後の1日 | CBC MAGAZINE（CBCマガジン）'
        html = '<title>'+title+'</title>'
        for filename in ['1649680728e3tob','1649680765x6w0g']:
            html += '<figure class="wp-block-image"><img src="/magazine/assets/images/post-5951/'+filename+'-medium.jpg.webp">'
            html += '<figcaption>CBCテレビ：画像 『チャント！』</figcaption></figure>'
        html += '<img src="/magazine/assets/images/another-article/track.webp">'
        profile = operator_course_photos(html, url, '旧名古屋競馬場')
        self.assertEqual(len(profile['images']), 2)
        self.assertIn('闭场报道', profile['source_label'])
        self.assertIn('爱知县赛马组合', profile['images'][0]['credit'])
        for changed in [html.replace('CBCテレビ：画像', '他の番組'), html.replace('1649680765x6w0g', 'interview')]:
            with self.assertRaises(ValueError): operator_course_photos(changed, url, '旧名古屋競馬場')
        with self.assertRaises(ValueError): operator_course_photos(html, url, '名古屋')

    def test_saint_cloud_venue_photo_excludes_sponsor_and_family_campaign_assets(self):
        url = 'https://billetterie.france-galop.com/en/racecourses/saint-cloud/'
        photo = '/app/uploads/2022/11/20220703elli002487-scaled-1-1024x683.webp'
        html = '<title>Saint-Cloud racecourse | Event &amp; ticketing</title><img src="'+photo+'">'
        html += '<img src="/app/uploads/2023/02/237x356.jpg"><img src="/app/uploads/2023/02/QREC-1.png">'
        images = operator_course_photos(html, url, 'サンクルー')['images']
        self.assertEqual([row['url'] for row in images], ['https://billetterie.france-galop.com'+photo])
        with self.assertRaises(ValueError): operator_course_photos(html.replace(photo, '/other.webp'), url, 'サンクルー')
        with self.assertRaises(ValueError): operator_course_photos(html, url, 'サンマロ')

    def test_saint_malo_operator_photos_use_its_own_cdn_files(self):
        url = 'https://www.hippodrome-saintmalo.com/'
        base = 'https://primary.jwwb.nl/public/l/d/o/temp-srxpobkuocwhaqizmgpa/'
        html = '<title>hippodrome saint-malo</title>'
        html += '<img src="'+base+'dsc_1084-standard.jpg">'
        html += '<img src="'+base+'dsc_0908-high-r20v2l.jpg?width=800">'
        html += '<img src="https://primary.jwwb.nl/pexels/25/2526987.jpeg">'
        photos = operator_course_photos(html, url, 'サンマロ')['images']
        self.assertEqual(len(photos), 2)
        self.assertTrue(photos[1]['url'].endswith('?width=800'))
        self.assertNotIn('pexels', str(photos))
        for changed in [html.replace('primary.jwwb.nl', 'another.jwwb.nl'), html.replace('dsc_1084-standard', 'poster')]:
            with self.assertRaises(ValueError): operator_course_photos(changed, url, 'サンマロ')
        with self.assertRaises(ValueError): operator_course_photos(html, url, 'サンクルー')

    def test_operator_facility_photos_stay_with_the_named_stand_and_exclude_the_map(self):
        url = 'https://www.kasamatsu-keiba.com/facilities'
        html = '<title>場内施設 | 笠松けいば</title><h1>FACILITIES</h1>'
        html += '<img src="/common/img/facilities/map.png">'
        for english, japanese, prefix in [('Special Seating', '特別観覧席', 'ss'), ('U Hall', 'ユーホール', 'y')]:
            html += '<div class="t2"><h2>'+english+'</h2><div>'+japanese+'</div></div>'
            html += '<div><figure class="float_img_fig">'
            html += ''.join('<img src="/common/img/facilities/'+prefix+str(n)+'.jpg">' for n in [1, 2])
            html += '<img src="https://other.example/common/img/facilities/'+prefix+'1.jpg"></figure></div>'
        html += '<div class="t2"><h2>Other</h2></div><figure class="float_img_fig"><img src="/common/img/facilities/ss1.jpg"></figure>'
        profile = operator_course_photos(html, url, '笠松')
        self.assertEqual(len(profile['images']), 4)
        self.assertIn('西看台', profile['images'][0]['label'])
        self.assertIn('东看台', profile['images'][2]['label'])
        self.assertNotIn('map.png', str(profile))
        for document, source, name in [(html, url, '名古屋'), (html, url.replace('www.', 'other.'), '笠松'),
                                       (html.replace('ss2.jpg', 'ss1.jpg'), url, '笠松'),
                                       (html.replace('ユーホール', '別の施設'), url, '笠松')]:
            with self.assertRaises(ValueError): operator_course_photos(document, source, name)

    def test_ordinary_race_titles_keep_class_codes_distinct_from_grades(self):
        self.assertEqual(ordinary_race_title('4岁4'), '4岁马赛（第4组）')
        self.assertEqual(ordinary_race_title('3岁 4'), '3岁马赛（第4组）')
        self.assertEqual(ordinary_race_title('4岁以上'), '4岁以上马赛')
        self.assertEqual(ordinary_race_title('C68'), '组别赛（C68）')
        self.assertEqual(ordinary_race_title('G2'), '组别赛（G2）')
        self.assertEqual(ordinary_race_title('E'), '组别赛（E）')
        for title in ['GII', '三岁新马赛', '纯血马3岁未胜利赛', '福伊锦标']:
            self.assertEqual(ordinary_race_title(title), title)

    def test_bilingual_people_use_registered_entrants_and_preserve_identity_boundaries(self):
        from copy import deepcopy
        english = {'id': 'jbis-19901120-231-03', 'date': '1990-11-20', 'distance': 1300,
                   'source_language': 'en', 'entrants': [
                       {'horse': {'url': 'https://www.jbis.jp/horse/0000000001/'}, 'number': 4,
                        'place': '1', 'weight': 55, 'time': '1:26.3',
                        'jockey': {'name': 'YOSHIHITO YASUI'}, 'trainer': 'HIDETSUGU KUDO'},
                       {'horse': {'url': 'https://www.jbis.jp/horse/0000000002/'}, 'number': 1,
                        'place': '2', 'weight': 57, 'time': '1:26.3',
                        'jockey': {'name': 'HIROFUMI TAKANO'}, 'trainer': 'KOICHI YAMAOKA'}]}
        japanese = deepcopy(english)
        japanese['source_language'] = 'ja'
        for row, jockey, trainer in zip(japanese['entrants'], ['安井 良人', '鷹野 宏史'], ['工藤 英嗣', '山岡 恒一']):
            row['horse']['url'] = row['horse']['url'].replace('www.jbis.jp', 'www.jbis.or.jp')
            row['jockey']['name'], row['trainer'] = jockey, trainer
        japanese['entrants'].reverse()
        found = bilingual_result_people(english, japanese)
        self.assertIn({'en': 'YOSHIHITO YASUI', 'ja': '安井良人', 'role': 'jockey', 'horse_id': '0000000001', 'number': 4}, found)
        self.assertIn({'en': 'KOICHI YAMAOKA', 'ja': '山岡恒一', 'role': 'trainer', 'horse_id': '0000000002', 'number': 1}, found)
        for field, value in [('date', '1990-11-21'), ('distance', 1400), ('source_language', 'en')]:
            with self.assertRaises(ValueError): bilingual_result_people(english, {**japanese, field: value})
        for field, value in [('number', 5), ('time', '1:26.4'), ('weight', 56), ('place', '3'),
                             ('horse', {'url': 'https://www.jbis.or.jp/horse/0000000003/'})]:
            changed = deepcopy(japanese)
            changed['entrants'][0][field] = value
            with self.assertRaises(ValueError): bilingual_result_people(english, changed)
        incomplete = {**japanese, 'entrants': japanese['entrants'][:1]}
        with self.assertRaises(ValueError): bilingual_result_people(english, incomplete)
        unknown = deepcopy(english)
        unknown['entrants'][0].update(place='**', time='---')
        excluded = deepcopy(japanese)
        excluded['entrants'][1].update(place='除外', time='---')
        self.assertEqual(len(bilingual_result_people(unknown, excluded)), 4)
        unknown['entrants'][0]['time'] = '1:26.3'
        with self.assertRaises(ValueError): bilingual_result_people(unknown, excluded)

    def test_bilingual_person_collection_reuses_pages_and_preserves_accepted_data_on_failure(self):
        import pipelines.synchronization.sync_racing_names as collector
        old = {'source': 'https://www.jbis.or.jp/race/result/19901120/231/03/', 'people': []}
        race = {'id': 'jbis-19901120-231-03', 'source_language': 'en',
                'source_url': 'https://www.jbis.jp/race/result/19901120/231/03/'}
        data = {'jbis_person_name_pages': {race['id']: old}}
        with patch.object(collector, 'fetch', side_effect=ValueError('unavailable')) as fetch:
            collector.collect_jbis_people(data, {'race': race})
            fetch.assert_not_called()
            collector.collect_jbis_people(data, {'race': race}, refresh=True)
        self.assertEqual(data['jbis_person_name_pages'][race['id']], old)
        self.assertIn('unavailable', data['jbis_person_name_failures'][race['id']])

    def test_jra_booklets_accept_large_circle_bullets_and_a_graded_race_subtitle(self):
        source = 'https://www.jra.go.jp/datafile/tokubetsu/2026/0105.pdf'
        content = '◯ 白嶺ステークス\n 白くなった山頂。\n〇優勝記念\n 根岸ステークス（ＧⅢ）\n 1987年創設。\n○春菜賞\n 春の野草。'
        with patch('pipelines.racing_pipeline.race_terms.pdf_text', return_value=content):
            entries = read_terms(b'%PDF', source)
        self.assertEqual([row['name'] for row in entries], ['白嶺ステークス', '根岸ステークス', '春菜賞'])
        self.assertEqual(entries[1]['grade'], 'GIII')
        self.assertEqual(entries[1]['commemorative_name'], '優勝記念')
        self.assertEqual(entries[1]['description'], '1987年創設。')
        self.assertNotIn('commemorative_name', entries[0])
        with patch('pipelines.racing_pipeline.race_terms.pdf_text', return_value='No race headings'):
            with self.assertRaises(ValueError): read_terms(b'%PDF', source)

    def test_archive_update_accepts_dated_corrections_and_keeps_existing_source_aliases(self):
        from copy import deepcopy
        from pipelines.synchronization.sync_racing_public_archive import collect
        horse_url = 'https://www.ahonoora.com/test.html'
        result_url = 'https://www.ahonoora.com/test_result.html'
        old_url = 'https://www.ahonoora.com/old_result.html'
        horse = {'ja': 'テスト', 'en': 'Test', 'born': 1960, 'birthdate': '1960-01-01', 'cids': ['test']}
        profile = {'name': 'テスト', 'birthday': '1960-01-01', 'source_url': horse_url, 'records': [
            {'date': '1969-03-20', 'place': '1', 'source_url': result_url}]}
        old = {'id': 'old-alias', 'date': '1968-01-01', 'field': 1, 'source_url': old_url,
               'entrants': [{'place': '1', 'prototype_id': 'test', 'horse': {'name': 'テスト', 'url': horse_url}}]}
        new = {'id': 'corrected', 'date': '1969-03-30', 'field': 1, 'source_url': result_url,
               'entrants': [{'place': '1', 'horse': {'name': 'テスト', 'url': horse_url}}]}
        data = {'careers': {}, 'failures': {}, 'supplemental_races': {'old-alias': deepcopy(old)}}
        foreign = {**deepcopy(old), 'id': 'native-foreign', 'date': '1968-02-01',
                   'source_url': 'https://www.france-galop.com/en/racing/detail/native'}
        data['supplemental_races']['native-foreign'] = foreign
        overrides = {'horses': {'test': {'career_updates': {'1969-03-20': {
            'date': '1969-03-30', 'record_source': result_url, 'source': 'verified-result'}}}}}
        def read(path, default):
            return {'historical-sources.json': data, 'source-records.json': {'races': {'primary': deepcopy(old)}},
                    'overrides.json': overrides}.get(path.name, default)
        with patch('pipelines.synchronization.sync_racing_public_archive.read_json', side_effect=read), \
             patch('pipelines.synchronization.sync_racing_public_archive.read_window', return_value={'test': horse}), \
             patch('pipelines.synchronization.sync_racing_public_archive.fetch', return_value='["test.html","テスト","1960"]'), \
             patch('pipelines.synchronization.sync_racing_public_archive.profile', return_value=profile), \
             patch('pipelines.synchronization.sync_racing_public_archive.result', side_effect=lambda html, url, expected: deepcopy(new if url == result_url else old)) as parse_result, \
             patch('pipelines.synchronization.sync_racing_public_archive.collect_tables'), \
             patch('pipelines.synchronization.sync_racing_public_archive.write_text'):
            collect()
        self.assertIn('old-alias', data['supplemental_races'])
        self.assertIs(data['supplemental_races']['native-foreign'], foreign)
        self.assertEqual({call.args[1] for call in parse_result.call_args_list}, {old_url, result_url})
        accepted = data['supplemental_races']['corrected']
        self.assertEqual(accepted['entrants'][0]['prototype_id'], 'test')
        self.assertEqual(accepted['additional_sources'][0]['url'], 'verified-result')
        self.assertEqual(data['careers']['test']['records'][0]['date'], '1969-03-20')
        self.assertEqual(data['careers']['test']['records'][0]['race_id'], 'corrected')

    def test_foreign_card_display_alias_keeps_the_matched_raw_name(self):
        entry = {'ja': 'Ectot', 'zh': '愛徒', 'race_id': 'archive-arc_2014', 'source': 'https://racing.hkjc.com/'}
        aliases = {'ahonoora-ectot': entry}
        self.assertIs(source_display_alias('Ectot', ['registered-', 'ahonoora-ectot'], aliases), entry)
        self.assertIs(source_display_alias('ECTOT (GB)', ['ahonoora-ectot'], aliases), entry)
        self.assertIsNone(source_display_alias('Different Horse', ['ahonoora-ectot'], aliases))
        self.assertIsNone(source_display_alias('Ectot', ['another-card'], aliases))

    def test_historical_race_explanations_keep_their_own_heading_and_year(self):
        html = '<title>JRAホームページ | 特別競走名解説</title><table><tr><td class="gray12"><b>●水路閣（すいろかく）特別</b><br>水路橋の名前。<br><b>●京都牝馬ステークス（GIII）</b><br>平成13年に改称。</td></tr></table>'
        entries = read_terms(html, 'https://jra.jp/datafile/tokubetsu/200982.html')
        self.assertEqual([row['name'] for row in entries], ['水路閣特別', '京都牝馬ステークス'])
        self.assertEqual(entries[0]['description'], '水路橋の名前。')
        self.assertEqual(entries[1]['grade'], 'GIII')
        self.assertTrue(all(row['year'] == 2009 for row in entries))
        renamed_page = html.replace('JRAホームページ | 特別競走名解説', '特別レース名解説')
        renamed_entries = read_terms(renamed_page, 'https://jra.jp/datafile/tokubetsu/201054.html')
        self.assertEqual([row['name'] for row in renamed_entries], ['水路閣特別', '京都牝馬ステークス'])
        self.assertTrue(all(row['year'] == 2010 for row in renamed_entries))
        with self.assertRaises(ValueError): read_terms(html, 'https://example.com/200982.html')
        with self.assertRaises(ValueError): read_terms('<title>特別競走名解説</title>', 'https://jra.jp/datafile/tokubetsu/200982.html')

    def test_public_source_plan_accepts_jbis_without_a_member_registration(self):
        from pipelines.synchronization.sync_racing_netkeiba import source_plan
        horse = {'id':'new', 'cids':['new-character'], 'ja':'ニュー', 'en':'New Horse', 'born':1983,
                 'jbis':'https://www.jbis.or.jp/horse/0000161737/'}
        record = {'date':'1988-05-12', 'name':'ヨークシャーC', 'track':'ヨーク', 'place':'1'}
        corpus = {'records':{'new':[record]}}
        self.assertEqual(source_plan({'new':horse}, corpus, {}, {}, {})[0], {})
        pending, _ = source_plan({'new':horse}, corpus, {}, {}, {}, require_netkeiba=False)
        self.assertEqual(pending['new']['missing'], [record])
        self.assertEqual(pending['new']['url'], '')
        self.assertEqual(pending['new']['registered_id'], '')
        self.assertEqual(source_plan({'new':{**horse, 'jbis':''}}, corpus, {}, {}, {}, require_netkeiba=False)[0], {})

    def test_irish_collection_discovers_raw_careers_without_history_or_catalog(self):
        from copy import deepcopy
        from pipelines.synchronization.sync_racing_public_archive import collect_irish_results
        horse = {'id':'new', 'cids':['new-character'], 'ja':'ムーンマッドネス', 'en':'Moon Madness', 'born':1983,
                 'jbis':'https://www.jbis.or.jp/horse/0000161737/'}
        record = {'date':'1988-05-12', 'name':'ヨークシャーC', 'track':'ヨーク', 'place':'1', 'field':3,
                  'grade':'GⅡ', 'surface':'芝', 'distance':2800, 'race_id':'jbis-not-saved',
                  'source_url':'https://www.jbis.or.jp/horse/0000161737/record/'}
        corpus = {'records':{'new':[record]}, 'horses':{'new':{'source_url':horse['jbis'],
                  'pedigree':[{'name':'Vitiges (FR)'}, {}, {}, {'name':'Castle Moon (GB)'}]}}}
        profile_url = 'https://www.irishracing.com/horse/Moon-Madness/30136'
        result_path = '/raceresults/Thu-12th-May-1988/York/1540'
        profile = ('<div class="hinfohdr"><div><h1>Moon Madness</h1><span>b c 1983</span></div></div>'
                   '<div class="hinfolbl">Sire</div><div>Vitiges (FR)</div><div class="hinfolbl">Dam</div>'
                   '<div>Castle Moon</div><a href="'+result_path+'">Result</a>')
        runner = lambda place, hid, name: ('<div class="runner-line"><div class="sn">'+place+'</div><div class="runner">'
                  '<a href="/horse/Name/'+hid+'">'+name+'</a><strong>5, b c</strong><br>'
                  '<a href="/sire/Vitiges/5">Vitiges (FR)</a> - Castle Moon<p></p></div>'
                  '<div class="jockey"></div><div class="trainer"></div></div>')
        result = ('<h1 class="race-title">York Result</h1><p>3 Ran (Group 2)</p>'
                  + runner('1st', '30136', 'Moon Madness') + runner('2nd', '11', 'Lake Erie') + runner('3rd', '12', 'Daarkom'))
        search = json.dumps({'function':'search', 'status':'OK', 'results':[{'type':'Horses', 'matched':[
            {'id':'30136', 'name':'Moon Madness', 'xtra':'1983 b c', 'href':'/horse/Moon-Madness/30136'}]}]})
        overrides = {'courses':{'course-york':{'ja':'ヨーク', 'en':'York Racecourse', 'country':'英国'}}}
        for case in ['override-course', 'raw-country', 'wrong-dam', 'unknown-parent']:
            with self.subTest(case=case):
                raw = deepcopy(corpus); data = {}; calls = []
                definitions = overrides
                if case == 'raw-country':
                    raw['records']['new'][0].update(track='York', country='英国'); definitions = {}
                if case == 'unknown-parent': raw['horses']['new']['pedigree'][0]['name'] = 'ヴィティージ'
                def read(path, default=None):
                    return raw if str(path).endswith('source-records.json') else {}
                def fetch(url, **kwargs):
                    calls.append(url)
                    if '/searchwrd?' in url: return search
                    if url == profile_url: return profile.replace('Castle Moon', 'Other Dam') if case == 'wrong-dam' else profile
                    if url == 'https://www.irishracing.com'+result_path: return result
                    self.fail('Unexpected source: '+url)
                with patch('pipelines.synchronization.sync_racing_public_archive.read_json', side_effect=read), \
                     patch('pipelines.synchronization.sync_racing_public_archive.fetch', side_effect=fetch):
                    collect_irish_results(data, {'new':horse}, definitions)
                if case in ['wrong-dam', 'unknown-parent']:
                    self.assertFalse(data.get('supplemental_races'))
                    self.assertFalse(data.get('irishracing_profiles'))
                    if case == 'unknown-parent': self.assertEqual(calls, [])
                else:
                    self.assertEqual(data['irishracing_profiles']['new'], profile_url)
                    self.assertEqual(len(data['supplemental_races']), 1)
                    race = next(iter(data['supplemental_races'].values()))
                    self.assertEqual((race['date'], race['grade'], len(race['entrants'])), ('1988-05-12', 'GII', 3))
                    self.assertEqual(race['entrants'][0]['prototype_id'], 'new')
                    self.assertEqual(race['additional_sources'][0]['url'], record['source_url'])

    def test_irish_parent_links_normalize_provider_ids_without_guessing_names(self):
        from pipelines.synchronization.sync_racing_public_archive import irish_parent_names
        horse = {'jbis':'https://www.jbis.or.jp/horse/0000161737/', 'en':'New Horse', 'born':1983}
        raw = {'horses':{'new':{'source_url':horse['jbis'], 'pedigree':[
            {'name':'ヴィティージ', 'url':'https://db.sp.netkeiba.com/horse/000a012345/'}, {}, {}, {'name':'Castle Moon'}]}}}
        pedigree = {'nodes':[{'id':'known-parent', 'en':'Vitiges', 'profile_url':'https://db.netkeiba.com/horse/000a012345/'}]}
        self.assertEqual(irish_parent_names('new', horse, {}, raw, pedigree), ['Vitiges', 'Castle Moon'])
        raw['horses']['new']['pedigree'][0]['url'] = 'https://db.sp.netkeiba.com/horse/0000123456/'
        pedigree['nodes'][0]['profile_url'] = 'https://www.jbis.or.jp/horse/0000123456/'
        self.assertEqual(irish_parent_names('new', horse, {}, raw, pedigree), [])
        pedigree = {'nodes':[{'id':'unrelated-same-name', 'en':'New Horse', 'born':1983,
                             'parents':{'sire':'guess-sire', 'dam':'guess-dam'}},
                            {'id':'guess-sire', 'en':'Guessed Sire'}, {'id':'guess-dam', 'en':'Guessed Dam'}]}
        self.assertEqual(irish_parent_names('new', horse, {}, {}, pedigree), [])

    def test_irish_search_requires_horse_group_name_year_and_same_host(self):
        horse = {'en': 'Moon Madness', 'born': 1983}
        row = {'id':'30136','name':'Moon Madness','xtra':'1983 b c','href':'/horse/Moon-Madness/30136'}
        payload = {'function':'search','status':'OK','results':[{'type':'Horses','matched':[row, {**row,'id':'2','xtra':'1968 b c','href':'/horse/Moon-Madness/2'}]}]}
        source = 'https://www.irishracing.com/searchwrd?prw=all&prs=Moon+Madness'
        self.assertEqual(irish_search_profiles(payload,source,horse),['https://www.irishracing.com/horse/Moon-Madness/30136'])
        for changed in [{**row,'href':'https://example.org/horse/Moon-Madness/30136'}, {**row,'name':'Different Horse'}, {**row,'href':'/horse/Moon-Madness/9'}]:
            self.assertEqual(irish_search_profiles({**payload,'results':[{'type':'Horses','matched':[changed]}]},source,horse),[])

    def test_irish_profile_discovers_links_after_matching_both_parents_and_year(self):
        source = 'https://www.irishracing.com/horse/Moon-Madness/30136'
        result = '/raceresults/Thu-12th-May-1988/York/1540'
        html = '<div class="hinfohdr"><div><h1>Moon Madness</h1><span>b c 1983</span></div></div><div class="hinfolbl">Sire</div><div>Vitiges (FR)</div><div class="hinfolbl">Dam</div><div>Castle Moon</div><a href="'+result+'">Result</a><a href="https://example.org'+result+'">Unrelated</a>'
        horse = {'en': 'Moon Madness', 'born': 1983}
        career = {'parents': [{'name': 'ヴィティージ Vitiges'}, {'name': 'Castle Moon'}]}
        self.assertEqual(irish_horse_links(html, source, horse, career), ['https://www.irishracing.com'+result])
        for changed in [html.replace('Castle Moon','Different Dam'), html.replace('1983','1984'), html.replace('Moon Madness','Different Horse')]:
            with self.assertRaises(ValueError): irish_horse_links(changed, source, horse, career)

    def test_irish_full_order_preserves_unknown_fields_and_rejects_wrong_edition(self):
        source = 'https://www.irishracing.com/raceresults/Thu-12th-May-1988/York/1540'
        row = lambda place, hid, name: '<div class="runner-line"><div class="sn">'+place+'</div><div class="runner"><a href="/horse/Name/'+hid+'">'+name+'</a><strong>5, b c</strong><br><a href="/sire/Vitiges/5">Vitiges (FR)</a> - Castle Moon<p></p></div><div class="jockey"></div><div class="trainer"></div></div>'
        html = '<h1 class="race-title">York Result</h1><p>3 Ran (Group 2)</p>' + row('1st','10','Moon Madness') + row('2nd','11','Lake Erie') + row('3rd','12','Daarkom')
        expected = {'date':'1988-05-12','course_english':'York','field':3,'place':'1','parents':['Vitiges','Castle Moon'], 'name':'ヨークシャーC','track':'ヨーク','grade':'GII','surface':'芝','distance':2816.352,'distance_text':'14 弗隆','source_url':'career-source','weight':57,'jockey':{'name':'P.J.エデリー','url':''}}
        horse = {'id':'moon_madness','en':'Moon Madness','born':1983,'jbis':'prototype-source'}
        race = irish_full_result(html, source, expected, horse)
        self.assertEqual(race['distance_text'], '14 弗隆')
        self.assertEqual(race['entrants'][0]['weight'],57)
        self.assertIsNone(race['entrants'][1]['weight'])
        self.assertTrue(all(row['earnings'] is None and row['number'] is None for row in race['entrants']))
        self.assertEqual(race['entrants'][1]['dam']['name'],'Castle Moon')
        for changed in [html.replace('3 Ran','4 Ran'), html.replace('3rd','2nd'), html.replace('/Name/12','/Name/11'), html.replace('Castle Moon','Other Dam'), html.replace('Group 2','Group 1')]:
            with self.assertRaises(ValueError): irish_full_result(changed, source, expected, horse)
        with self.assertRaises(ValueError): irish_full_result(html, source.replace('Thu-12th','Fri-13th'), expected, horse)

    def test_registered_display_aliases_require_matching_name_and_full_birthday(self):
        raw = {'name': 'ヒルノダムール', 'en': "Hiruno d'Amour（JPN）", 'profile': {'生年月日': '2007年5月20日'}}
        alias = {'ja': 'ヒルノダムール', 'birthday': '2007-05-20', 'zh': '万千宠爱', 'source': 'accepted-source'}
        self.assertEqual(registered_display_aliases([('one', raw)], {'registered-one': alias}),
                         {"hirunod'amour": ('万千宠爱', 'accepted-source')})
        padded = {**raw, 'profile': {'生年月日': '2007年05月20日'}}
        self.assertEqual(registered_display_aliases([('one', raw), ('one', padded)], {'registered-one': alias}),
                         {"hirunod'amour": ('万千宠爱', 'accepted-source')})
        for changed in [{'birthday': '2007-05-21'}, {'ja': '別馬'}, {'source': ''}]:
            self.assertEqual(registered_display_aliases([('one', raw)], {'registered-one': {**alias, **changed}}), {})
        self.assertEqual(registered_display_aliases([('one', {**raw, 'profile': {'生年月日': '2007年'}})], {'registered-one': alias}), {})
        self.assertEqual(registered_display_aliases([('one', raw), ('two', raw)],
                         {'registered-one': alias, 'registered-two': {**alias, 'zh': '另一译名'}}), {})
        homonym = {**raw, 'profile': {'生年月日': '1980年5月20日'}}
        self.assertEqual(registered_display_aliases([('one', raw), ('older', homonym)],
                         {'registered-one': alias}), {}, 'a scoped translation cannot spread to a different birth identity')

    def test_stallion_summary_uses_covering_years_and_excludes_progeny_earnings(self):
        source = 'https://www.jbis.jp/horse/0000161737/sire/generation/'
        html = '<h1>Moon Madness(GB)</h1><h2>By Covering Year</h2><div class="data-7__inner"><div><div>Year</div><div>Mares</div><div>Foals</div><div>Earnings(JPY)</div></div><div><div>1989</div><div>50</div><div>31</div><div>97,033,000</div></div><div><div>1994</div><div>1</div><div>0</div><div>-</div></div></div><h2>By Racing Year</h2>'
        result = stallion_coverings(html, source, '0000161737', ['Moon Madness'])
        self.assertEqual(result['basis'], 'covering_year')
        self.assertEqual(result['records'], [{'year':1989,'mares':50},{'year':1994,'mares':1}])
        for args in [(html.replace('By Covering Year','By Racing Year'),source,'0000161737',['Moon Madness']),
                     (html,source,'0001040154',['Moon Madness']),
                     (html,source,'0000161737',['Different Horse'])]:
            with self.assertRaises(ValueError): stallion_coverings(*args)

    def test_retired_directory_preserves_other_role_and_rejects_conflicting_birth(self):
        key = 'person-吉永正人'
        directory = '<a onclick="return doAction(\'/JRADB/accessC.html\',\'pw05cmk100403/FB\')">吉永 正人<span>（2006年9月11日引退）</span></a>'
        catalog = {'people': {key: {'ja': '吉永正人', 'roles': ['jockey', 'trainer'], 'facts': [['生日', '1941-10-18']]}}}
        profile = {'name': '吉永 正人', 'fields': {'生年月日': '1941年10月18日'}}
        data = {'people': {key: {'jockey': {'source': 'existing'}}}}
        with patch('pipelines.synchronization.sync_racing_profiles.read_json', side_effect=lambda path, default: catalog if path.name == 'catalog.json' else {}), patch('pipelines.synchronization.sync_racing_profiles.fetch', return_value=directory), patch('pipelines.racing_pipeline.jra.parse_jra_person', return_value=profile):
            collect_jra_retired_people(data)
            self.assertEqual(data['people'][key]['jockey'], {'source': 'existing'})
            self.assertEqual(data['people'][key]['trainer'],profile)
            wrong = {**profile, 'fields': {'生年月日': '1942年10月18日'}}
            with patch('pipelines.racing_pipeline.jra.parse_jra_person', return_value=wrong): collect_jra_retired_people(data)
            self.assertEqual(data['people'][key]['trainer'],profile)
            self.assertEqual(len(data['jra_person_failures']),1)

    def test_jra_active_trainer_directory_matches_name_without_training_center(self):
        key = 'person-福永祐一'
        retired_directory = '<a onclick="return doAction(\'/JRADB/accessK.html\',\'pw04kmk001014/C9\')">福永 祐一</a>'
        active_index = '<a onclick="return doAction(\'/JRADB/accessC.html\',\'pw05cnlH1H/DE\')">は行</a>'
        active_directory = '<a onclick="return doAction(\'/JRADB/accessC.html\',\'pw05cmk001203/A9\')"><span class="west">栗東</span><span class="txt">福永 祐一</span></a>'
        active_profile = '<h1><span class="txt">福永 祐一</span></h1><dl><dt>生年月日</dt><dd>1976年12月9日</dd></dl>'
        catalog = {'people': {key: {'ja': '福永祐一', 'roles': ['jockey'], 'facts': [['生日', '1976-12-09']]}}}
        pages = {suffix: markup for suffix, markup in [('jretirement.html', retired_directory), ('retirement.html', retired_directory),
                 ('trainer.html', active_index), ('pw05cnlH1H/DE', active_directory), ('pw05cmk001203/A9', active_profile)]}
        def page(url):
            return pages[url.split('?CNAME=')[1] if '?CNAME=' in url else url.rsplit('/', 1)[1]]
        data = {}
        with patch('pipelines.synchronization.sync_racing_profiles.read_json', side_effect=lambda path, default: catalog if path.name == 'catalog.json' else {}), patch('pipelines.synchronization.sync_racing_profiles.fetch', side_effect=page):
            collect_jra_retired_people(data, only_missing=True)
        self.assertEqual(data['people'][key]['trainer']['name'], '福永 祐一')
        self.assertEqual(data['people'][key]['trainer']['status'], 'active')

    def test_jra_retired_person_keeps_name_retirement_and_trainer_license_year(self):
        html = '<h1><span class="txt"><span class="opt">調教師情報</span><span class="retired">引退</span>吉永 正人<span class="kana">（ヨシナガ マサト）</span></span></h1><dl><dt>生年月日</dt><dd>1941年10月18日</dd></dl><dl><dt>免許取得年</dt><dd>1989年</dd></dl><p>2006年9月11日引退</p>'
        profile = parse_jra_person(html,'https://www.jra.go.jp/JRADB/accessC.html?CNAME=person')
        self.assertEqual((profile['name'],profile['status']),('吉永 正人','retired'))
        self.assertEqual(profile['fields']['初免許年'],'1989年')
        self.assertEqual(profile['fields']['引退年月日'],'2006年9月11日')

    def test_hkjc_biography_requires_same_code_full_name_and_named_photo(self):
        source = 'https://racing.hkjc.com/zh-hk/local/information/jockeyprofile?jockeyid=MR&season=Previous'
        english_source = source.replace('/zh-hk/', '/en-us/')
        html = '<div class="jockey_right"><table><tr><td><strong>莫雅</strong></td></tr><tr><td><b>年齡：</b>43歲</td></tr><tr><td><b>背景：</b>正式人物介紹</td></tr><tr><td><b>獎金：</b>1000</td></tr></table><!-- <td><b>背景：</b>舊資料</td> --></div><div class="jockey_left"><img src="https://consvc.hkjc.com/profiles/MR.jpg?rev=1"><table><tr><td>國籍</td><td>英國</td></tr></table></div>'
        english = '<div class="jockey_right"><table><tr><td><strong>Ryan Moore</strong></td></tr></table></div>'
        profile = jockey_profile(html,english,source,english_source,'Ryan Moore')
        self.assertEqual((profile['name'],profile['nationality'],profile['age']),('莫雅','英國',43))
        self.assertEqual(profile['fields'],{'年齡':'43歲','背景':'正式人物介紹'})
        self.assertEqual(jockey_profile(html.replace('背景：','簡介：'),english,source,english_source,'Ryan Moore')['fields'],profile['fields'])
        self.assertNotIn('birthday',profile)
        for args in [(html,english,source,english_source.replace('=MR','=BH'),'Ryan Moore'),
                     (html,english,source,english_source,'Hugh Bowman'),
                     (html.replace('/MR.jpg','/BH.jpg'),english,source,english_source,'Ryan Moore'),
                     (html,english,source,english_source.replace('racing.hkjc.com','example.org'),'Ryan Moore')]:
            with self.assertRaises(ValueError): jockey_profile(*args)

    def test_hkjc_directory_only_discovers_owned_person_links(self):
        source = 'https://racing.hkjc.com/zh-hk/local/information/jockeyprofile?jockeyid=MR'
        html = '<div class="jockey_right"><table><tr><td><strong>莫雅</strong></td></tr></table></div><a href="?jockeyid=BH">布文</a><a href="https://example.org/zh-hk/local/information/jockeyprofile?jockeyid=BH">其他人</a><a href="?jockeyid=MR">簡歷</a>'
        self.assertEqual(jockey_links(html,source),{source:'莫雅',source.replace('=MR','=BH'):'布文'})

    def test_hkjc_trainer_profile_keeps_role_code_and_full_identity(self):
        from pipelines.racing_pipeline.hkjc import trainer_profile, trainer_links
        source = 'https://racing.hkjc.com/zh-hk/local/information/trainerprofile?Season=Current&TrainerId=WDJ'
        english_source = source.replace('/zh-hk/', '/en-us/')
        html = '<div class="trainer_right"><table><tr><td><b>韋達</b></td></tr><tr><td><b>年齡：</b>54歲</td></tr><tr><td><b>簡介：</b>2019年開始調教</td></tr><tr><td><b>成就：</b>十三屆冠軍騎師</td></tr><tr><td><b>獎金：</b>1000</td></tr></table></div><div class="trainer_left"><img src="//consvc.hkjc.com/TrainerProfile/WDJ.jpg?rev=1"></div><a href="?TrainerId=WDJ">簡歷</a><a href="https://example.org/zh-hk/local/information/trainerprofile?TrainerId=WDJ">其他人</a>'
        english = '<div class="trainer_right"><table><tr><td><b>Douglas Whyte</b></td></tr></table></div>'
        profile = trainer_profile(html,english,source,english_source,'Douglas Whyte')
        self.assertEqual(trainer_links(html,source),{source:'韋達'})
        self.assertEqual(profile['fields'],{'年齡':'54歲','背景':'2019年開始調教','重要成就':'十三屆冠軍騎師'})
        self.assertEqual(profile['image'],'https://consvc.hkjc.com/TrainerProfile/WDJ.jpg?rev=1')
        self.assertNotIn('birthday',profile)
        for changed_source, changed_english, changed_html, name in [
                (source,english_source.replace('=WDJ','=CS'),html,'Douglas Whyte'),
                (source+'&trainerid=CS',english_source+'&trainerid=CS',html,'Douglas Whyte'),
                (source,english_source.replace('trainerprofile','jockeyprofile'),html,'Douglas Whyte'),
                (source,english_source,html.replace('/WDJ.jpg','/CS.jpg'),'Douglas Whyte'),
                (source,english_source,html,'Douglas Moore')]:
            with self.assertRaises(ValueError): trainer_profile(changed_html,english,changed_source,changed_english,name)

    def test_hkjc_jockey_book_keeps_bilingual_people_distinct_and_checks_scores(self):
        source = 'https://racing.hkjc.com/image/201511/20151116_IJCresults.pdf'
        content = "The International Riders' Championship - 1998 Results\n                    Card No. Placing Score Card No. Placing Score Card No. Placing Score\n      冼毅力\n  6                 11 4 3 1 12 0 8 5 2 5\n Eric Saint-Martin\n      戴勝\n 14                 13 12 0 2 13 0 6 14 0 0\n Shane Dye\n"
        with patch('pipelines.racing_pipeline.race_terms.pdf_text',return_value=content):
            rows = jockey_standings(b'pdf',source)
        self.assertEqual([(r['name_key'],r['zh'],r['place'],r['score']) for r in rows],
                         [('ericsaintmartin','冼毅力',6,5),('shanedye','戴勝',14,0)])
        self.assertEqual(rows[0]['source'],source+'#page=1')
        self.assertEqual(hkjc_person_key('Gérald Mossé'),'geraldmosse')
        self.assertEqual(hkjc_person_key('Lemaire, Christophe'),hkjc_person_key('Christophe Lemaire'))
        with patch('pipelines.racing_pipeline.race_terms.pdf_text',return_value=content.replace('8 5 2 5','8 5 2 6')):
            with self.assertRaises(ValueError): jockey_standings(b'pdf',source)

    def test_official_australian_history_checks_the_selected_booklet_page(self):
        source = 'https://www.australianturfclub.com.au/guide.pdf#page=19'
        passage = 'RANVET\nSTAKES\n'+('Published race history. '*8)
        with patch('pipelines.racing_pipeline.race_terms.pdf_text', return_value=passage) as read:
            result = australian_history(b'pdf',source,'Ranvet Stakes')
            read.assert_called_once_with(b'pdf',19)
            self.assertEqual(result['description'],passage.strip())
            with self.assertRaises(ValueError): australian_history(b'pdf',source,'Tancred Stakes')
        with self.assertRaises(ValueError): australian_history(b'pdf',source.split('#')[0],'Ranvet Stakes')
        html = '<h1 class="pagetitle__heading">Australian Cup history</h1><div class="content"><div class="rte container--narrow"><p>'+passage+'</p></div></div><footer><p>Not article content</p></footer>'
        parsed = australian_history(html,'https://www.vrc.com.au/latest-news/article/','Ranvet Stakes')
        self.assertNotIn('Not article content',parsed['description'])

    def test_hkjc_history_checks_edition_and_race_on_the_selected_page(self):
        source = 'https://res.hkjc.com/campaigns/2025-guide.pdf#page=31'
        passage = '2025 LONGINES HKIR MEDIA GUIDE\nLONGINES HONG KONG SPRINT\n\nRace History\nLONGINES Hong Kong Sprint\nThe Hong Kong Sprint was inaugurated in 1999 and became a Group 1 race in 2002. The original straight 1000m contest changed to 1200m in 2006.\n\n031\n'
        with patch('pipelines.racing_pipeline.race_terms.pdf_text', return_value=passage) as read:
            result = hkjc_history(b'pdf', source, 'Hong Kong Sprint')
            read.assert_called_once_with(b'pdf', 31)
            self.assertEqual(result['year'], 2025)
            self.assertTrue(result['description'].endswith('2006.'))
            with self.assertRaises(ValueError): hkjc_history(b'pdf', source, 'Hong Kong Mile')
        for invalid in [source.split('#')[0], source.replace('res.hkjc.com', 'example.org')]:
            with self.assertRaises(ValueError): hkjc_history(b'pdf', invalid, 'Hong Kong Sprint')
        with patch('pipelines.racing_pipeline.race_terms.pdf_text', return_value=passage.replace('Race History', 'Past Winners')):
            with self.assertRaises(ValueError): hkjc_history(b'pdf', source, 'Hong Kong Sprint')

    def test_french_history_excludes_latest_results_and_following_sections(self):
        source = 'https://www.france-galop.com/fr/content/historique-du-foy-le-chemin-des-veterans-vers-larc'
        html = '<h1>Historique du Foy</h1><article><div class="field--name-body"><h2>PRIX FOY</h2><h3>Édition 2024</h3><p>Recent result</p><h3><strong>Historique</strong></h3><p>Créé en 1955.</p><p>Groupe 2 en 2000.</p><h3>Entraîneurs</h3><p>Recent records</p></div></article>'
        parsed = france_galop_history(html, source)
        self.assertEqual(parsed['name'], 'PRIX FOY')
        self.assertEqual(parsed['description'], 'Créé en 1955.\nGroupe 2 en 2000.')
        for invalid in [html.replace('Historique</strong>','Présentation</strong>'), html.replace('PRIX FOY</h2>', 'PRIX FOY</h2><h3>Historique</h3>')]:
            with self.assertRaises(ValueError): france_galop_history(invalid, source)

    def test_breednet_full_field_keeps_draw_fractional_price_and_total_purse_separate(self):
        source = 'https://www.breednet.com.au/stakes-race-results/race-history?racename=vrc+australian+cup'
        header = '<title>History of VRC AUSTRALIAN CUP | Breednet</title><div class="raceheader"><div class="header-date">1987: Mar 9</div><div class="header-winner"><b>BONECRUSHER</b></div></div>'
        def runner(place, name, draw, odds, weight):
            return f'<div class="runnerWrapper"><div class="finishpos">{place}</div><div class="horse"><a href="/horse/{name.lower()}">{name} (NZ)</a> ({draw})</div><div class="jockey">G M STEWART ({weight})</div><div class="sp">{odds}</div><div class="margin">0.1</div><div class="breeding">4g PAG ASA x IMITATION ()</div></div>'
        html = header+'<div class="raceContent"><div class="raceheader_sm">Distance: 2000m Track: Time: 2:05.60 Prize: $250,000</div>'+runner(1,'BONECRUSHER',3,'4/9',57)+runner(2,'SECOND HORSE',1,'5/2',58)+'</div>'
        expected = {'date':'1987-03-09','name':'オーストラリアンＣ','track':'フレミントン','distance':2000,'field':2,'place':'1','weight':57,'time':'2:05.6','source_url':'career'}
        horse = {'id':'bonecrusher','en':'Bonecrusher','jbis':'https://www.jbis.or.jp/horse/0000000001/'}
        parsed = breednet_result(html, source, expected, horse, 'AUD')
        own = parsed['entrants'][0]
        self.assertEqual((own['number'],own['frame']), (None,3))
        self.assertEqual((own['odds_format'],own['odds_fractional']),('fractional','4/9'))
        self.assertEqual(own['age_system'],'unknown')
        self.assertIsNone(own['earnings'])
        self.assertEqual(parsed['published_prizes'][0]['amounts'],[{'place':None,'amount':250000}])
        self.assertEqual(parsed['published_prizes'][0]['currency'],'AUD')
        for changes in [{'field':3},{'date':'1987-03-10'},{'weight':58},{'time':'2:04.6'},{'distance':1800},{'place':'2'}]:
            with self.assertRaises(ValueError):breednet_result(html,source,{**expected,**changes},horse,'AUD')
        index = '<a href="/stakes-race-results/race-history?racename=vrc+australian+cup">History</a>'
        self.assertEqual(list(breednet_histories(index,source).values()),[source])
        self.assertEqual(breednet_histories('<title>Stakes Race Results | Breednet</title><div id="RacesDisplay"></div>', source),{})

        from pipelines.synchronization.sync_racing_public_archive import collect_breednet
        index_url = 'https://www.breednet.com.au/stakes-race-results/stakes-races'
        data = {'careers': {'bonecrusher': {'records': [dict(expected)]},
                            'second': {'records': [{**expected, 'place':'2', 'weight':58, 'time':''}]}}, 'supplemental_races':{}}
        definitions = {'source_identities': {'breednet_index':index_url, 'breednet_index_currency':'AUD',
                       'breednet_event_names':{'オーストラリアンＣ':'VRC Australian Cup'}}}
        horses = {'bonecrusher':horse, 'second':{'id':'second','en':'Second Horse','jbis':'https://www.jbis.or.jp/horse/0000000002/'}}
        with patch('pipelines.synchronization.sync_racing_public_archive.public_pages', return_value={index_url:index, source:html}), \
             patch('pipelines.synchronization.sync_racing_public_archive.read_json', return_value={}), \
             patch('pipelines.synchronization.sync_racing_netkeiba.source_plan', return_value=({'bonecrusher':{'missing':[expected]}},{})):
            collect_breednet(data, horses, definitions)
            race = next(iter(data['supplemental_races'].values()))
            self.assertEqual([row['prototype_id'] for row in race['entrants']], ['bonecrusher','second'])
            self.assertEqual(race['published_prizes'][0]['currency'],'AUD')
            collect_breednet(data, horses, definitions)
        self.assertFalse(data['failures'])
        self.assertEqual([row['prototype_id'] for row in next(iter(data['supplemental_races'].values()))['entrants']], ['bonecrusher','second'])

    def test_farm_scenery_excludes_template_assets_and_horse_portraits(self):
        source = 'https://shimizubokujooo1.my.canva.site/'
        html = ('<title>有限会社 清水牧場</title><img src="images/a4be2ca3a4e8464a35510dc6147647f6.jpg">'
                '<img src="images/9172da67291e9ad060621f102c46c1c7.jpg"><img src="images/interior.jpg">')
        self.assertEqual([p['type'] for p in farm_photos(html,source,'清水牧場')],['放牧地','厩舍外观'])
        with self.assertRaises(ValueError): farm_photos(html.replace('9172da67291e9ad060621f102c46c1c7','other'),source,'清水牧場')
        source = 'https://uma-furusato.com/column/entry-67100.html'
        image = 'https://uma-furusato.com/archives/011/202511/copy_5l-e422a3020a585596c0c00b6ea885ca953c5c2ceabae0066a44d99c8171f7f3c8.jpg'
        html = ('<title>ファインモーションを訪ねて～伏木田牧場 | 馬産地コラム</title><ul class="imageList">'
                '<li><a href="portrait.jpg"><img src="portrait.jpg"></a><span class="caption">顔には白いものが混じるようになった</span></li>'
                '<li><a href="'+image+'"><img src="thumb.jpg"></a><span class="caption">日高地方にも、もう間もなく冬の便りが届く</span></li></ul>')
        self.assertEqual([p['url'] for p in farm_photos(html,source,'伏木田牧場')],[image])
        with self.assertRaises(ValueError): farm_photos(html.replace('冬の便り','秋の便り'),source,'伏木田牧場')

    def test_nar_winning_editions_use_named_columns_and_keep_historical_conditions(self):
        from pipelines.racing_pipeline.race_terms import nar_winning_editions
        source = 'https://www.keiba.go.jp/KeibaWeb/DataRoom/JyusyoRaceWinhorse?k_babaCode=23&k_raceNo=822'
        html = ('<li>競走:<span>新緑賞</span></li><table class="JyusyoRaceWinhorse_table"><tr>'
                '<th>競走名</th><th>年月日</th><th>競馬場</th><th>距離</th><th>格組</th><th>頭数</th><th>優勝馬</th></tr>'
                '<tr><td>第14回 新緑賞</td><td>1988/04/03</td><td>笠松</td><td>1600</td><td>４才オープン特別</td><td>10</td><td>ギフキング</td></tr></table>')
        row = nar_winning_editions(html,source,'新緑賞')['editions'][0]
        self.assertEqual((row['date'],row['edition'],row['distance'],row['field']),('1988-04-03',14,1600,10))
        self.assertEqual(row['conditions'],'４才オープン特別')
        self.assertNotIn('entrants',row)
        extra = '<tr><td>第1回 記念競走</td><td>1979/04/01</td><td>笠松</td><td>1600</td><td>４才</td><td>10</td><td>別の勝馬</td></tr>'
        archive = nar_winning_editions(html.replace('</table>',extra+'</table>'),source,'新緑賞')
        self.assertEqual(len(archive['editions']),1)
        self.assertEqual(archive['other_named_records'][0]['name'],'第1回 記念競走')
        for changed in [html.replace('新緑賞','別の賞'), html.replace('<td>1600</td>','<td></td>'), html.replace('<th>頭数</th>','<th>別の数</th>')]:
            with self.assertRaises(ValueError): nar_winning_editions(changed,source,'新緑賞')
        with self.assertRaises(ValueError): nar_winning_editions(html,source.replace('www.keiba.go.jp','example.com'),'新緑賞')

    def test_jbba_kyushu_guide_separates_three_races_and_preserves_the_year(self):
        from pipelines.racing_pipeline.race_terms import jbba_kyushu_terms
        source = 'https://jbba.jp/news/2020/pdf/kyushu_kitei.pdf#page=14'
        body = '九州産馬 三大競走\n'+''.join('「'+name+'」\n九州産馬の紹介。'+('歴史と出走資格。'*15)+'\n' for name in ['ひまわり賞','たんぽぽ賞','霧島賞'])+'51\n'
        with patch('pipelines.racing_pipeline.race_terms.pdf_text',return_value=body) as read:
            rows = jbba_kyushu_terms(b'%PDF',source)
            read.assert_called_once_with(b'%PDF',page=14)
        self.assertEqual([row['name'] for row in rows],['ひまわり賞','たんぽぽ賞','霧島賞'])
        self.assertEqual({row['year'] for row in rows},{2020})
        self.assertFalse(rows[-1]['description'].endswith('51'))
        with patch('pipelines.racing_pipeline.race_terms.pdf_text',return_value=body.replace('「霧島賞」','「別の賞」')):
            with self.assertRaises(ValueError): jbba_kyushu_terms(b'%PDF',source)

    def test_nar_history_keeps_the_edition_and_excludes_current_results(self):
        source = 'https://www.keiba.go.jp/dirtgraderace/2026/0311_diolitekinen/introduction.html'
        html = '<title>レース紹介｜ダイオライト記念 2026年｜ダートグレード競走特設サイト</title><section id="history"><h2>歴史</h2><p>1956年に創設。<span class="name_writer">（筆者）</span></p></section><section id="result">当年の優勝馬</section>'
        history = nar_history(html, source)
        self.assertEqual(history['name'], 'ダイオライト記念')
        self.assertEqual(history['description'], '1956年に創設。')
        self.assertEqual(history['year'], 2026)
        self.assertEqual(nar_history(html.replace(' 2026年', ''), source)['year'], 2026)
        with self.assertRaises(ValueError): nar_history(html.replace('2026年', '2025年'), source)
        with self.assertRaises(ValueError): nar_history(html.replace('id="history"', 'id="other"'), source)
        card = source.replace('introduction.html', 'racecard.html')
        html = '<script>$("#common_navigation").load("common/navigation.html");</script>'
        read = Mock(return_value='<a href="introduction.html">レース紹介</a>')
        self.assertEqual(nar_introduction_link(html, card, read), source)
        read.assert_called_once_with(source.replace('introduction.html', 'common/navigation.html'))
        with self.assertRaises(ValueError): nar_introduction_link('<a href="https://example.com/introduction.html">other</a>', card, read)

    def test_nar_derby_history_joins_renamed_editions_without_result_or_course_text(self):
        from pipelines.racing_pipeline.honors import race_name
        source = 'https://www.keiba.go.jp/raceseries/race/ds2022/0607/introduction.html'
        html = ('<title>レース紹介｜東海ダービー｜ダービーシリーズ2022｜シリーズ競走特設サイト -10 RACE SERIES- 地方競馬</title>'
                '<div id="introduction"><section class="race_contents"><p class="txt_read">1996〜2004年は名古屋優駿。'
                '<span class="name_writer">（筆者）</span></p><p>コース紹介</p><table><tr><td>最近の勝馬</td></tr></table></section></div>')
        row = nar_history(html, source)
        self.assertEqual((row['name'],row['year'],row['description']), ('東海ダービー',2022,'1996〜2004年は名古屋優駿。'))
        self.assertEqual(race_name('名古屋優駿'),race_name('東海ダービー'))
        self.assertEqual(race_name('東海優駿'),race_name('東海ダービー'))
        self.assertNotEqual(race_name('東海優駿'),race_name('東海ステークス'))
        with self.assertRaises(ValueError): nar_history(html.replace('ダービーシリーズ2022','ダービーシリーズ2021'),source)

    def test_nar_autumn_history_keeps_series_year_and_excludes_winner_captions(self):
        source = 'https://www.keiba.go.jp/raceseries/race/3yo2023/1001/introduction.html'
        html = ('<title>レース紹介｜ダービーグランプリ｜3歳秋のチャンピオンシップ2023｜シリーズ競走特設サイト -10 RACE SERIES- 地方競馬</title>'
                '<div id="introduction"><section class="race_contents"><p class="txt_read">1986年創設。2023年が最後の実施。'
                '<span class="name_writer">（筆者）</span></p><p class="caption">2022年の優勝馬</p></section></div>')
        row = nar_history(html, source)
        self.assertEqual((row['name'],row['year'],row['description']), ('ダービーグランプリ',2023,'1986年創設。2023年が最後の実施。'))
        with self.assertRaises(ValueError): nar_history(html.replace('チャンピオンシップ2023','チャンピオンシップ2022'),source)
        with self.assertRaises(ValueError): nar_history(html.replace('3歳秋のチャンピオンシップ','ダービーシリーズ'),source)

    def test_nar_future_history_checks_both_series_years(self):
        source = 'https://www.keiba.go.jp/raceseries/race/future2022/1016/introduction.html'
        html = ('<title>レース紹介｜南部駒賞｜未来優駿2022・2歳チャンピオンシリーズ2022｜シリーズ競走特設サイト -10 RACE SERIES- 地方競馬</title>'
                '<div id="introduction"><section class="race_contents"><p class="txt_read">創設は1973年。</p>'
                '<p class="caption">昨年の優勝馬</p></section></div>')
        row = nar_history(html,source)
        self.assertEqual((row['name'],row['year'],row['description']),('南部駒賞',2022,'創設は1973年。'))
        for old in ['未来優駿2022','チャンピオンシリーズ2022']:
            with self.assertRaises(ValueError): nar_history(html.replace(old,old.replace('2022','2021')),source)

    def test_hkjc_bilingual_people_use_named_columns_and_keep_initials_unresolved(self):
        header = 'Saddle Cloth No./ 馬號\x07Reserve/ 後備\x07Gear/ 配備\x07Horse Name\x07馬名\x07Trainer\x07練馬師\x07Jockey\x07騎師\x07\x07'
        rows = '1\x07\x07\x07First (AUS)\x07第一匹\x07Chris Waller\x07華禮納\x07Damian Lane\x07連達文\x07\x07'
        rows += '2\x07\x07B\x07Second (AUS)\x07第二匹\x07G Waterhouse & A Bott\x07活侯夫人及布特\x07D. Lane\x07連達文\x07\x07'
        page = document_declarations('二○二五年二月二十二日\n'+header+rows, '2025-02-22', 'published.doc', 'declarations')
        self.assertEqual([row['en'] for row in page['groups'][0]], ['First (AUS)', 'Second (AUS)'])
        self.assertEqual(page['people'], [{'role':'jockey', 'en':'Damian Lane', 'zh':'連達文'}, {'role':'trainer', 'en':'Chris Waller', 'zh':'華禮納'}])
        headers = ['Saddle Cloth No./ 馬號', 'Horse Name', '馬名', 'Jockey', '騎師', 'Trainer', '練馬師']
        values = ['1', 'First (AUS)', '第一匹', 'Damian Lane', '連達文', 'Chris Waller', '華禮納']
        html = '<table><tr>'+''.join('<th>'+cell+'</th>' for cell in headers)+'</tr><tr>'+''.join('<td>'+cell+'</td>' for cell in values)+'</tr></table>'
        url = 'https://racing.hkjc.com/racing/overseas/chinese/20250222/S1/1/entries.aspx'
        self.assertEqual(hkjc_declarations(html, url)['people'], page['people'])
        self.assertEqual(hkjc_declarations(html.replace('華禮納', '\ue0c1禮納'), url)['people'], page['people'][:1])

    def test_legacy_hkjc_news_uses_the_race_date_instead_of_publication_date(self):
        url = 'https://www.hkjc.com/chinese/corporate/racing_news_item.asp?in_file=%2Fchinese%2Fnews%2F2015-05%2Fnews_2015052801648.html'
        headers = ['Saddle Cloth No./ 馬號', 'Gear/ 配備', 'Horse Name', '馬名', 'Draw/ 排位', 'Trainer', '練馬師', 'Jockey', '騎師']
        values = ['5', '', 'Danon Major (JPN)', '野田主將', '5', 'Kojiro Hashiguchi', '橋口弘次郎', 'Futoshi Komaki', '小牧太']
        html = '<p>日本打吡大賽 - 最後宣佈出賽馬匹名單及排位 2015年5月28日</p><p>2015年5月31日星期日</p>'
        html += '<table><tbody><tr>'+''.join('<td>'+cell+'</td>' for cell in headers)+'</tr><tr>'+''.join('<td>'+cell+'</td>' for cell in values)+'</tr></tbody></table>'
        page = hkjc_declarations(html, url)
        self.assertEqual(page['date'], '2015-05-31')
        self.assertEqual(page['entries'], [{'number':5, 'en':'Danon Major (JPN)', 'zh':'野田主將'}])
        self.assertEqual({row['en'] for row in page['people']}, {'Kojiro Hashiguchi', 'Futoshi Komaki'})
        for wrong in [html.replace('2015年5月31日星期日', ''), html+'<p>2015年6月7日星期日</p>',
                      html.replace('最後宣佈出賽馬匹名單及排位', '報名馬匹名單')]:
            with self.assertRaises(ValueError): hkjc_declarations(wrong, url)
        with self.assertRaises(ValueError): hkjc_declarations(html, url.replace('www.hkjc.com', 'example.org'))

    def test_hkjc_word_book_keeps_each_race_separate_and_checks_its_date(self):
        header = 'Saddle Cloth No./ 馬號\x07Gear/ 配備\x07Horse Name\x07馬名\x07Trainer\x07Jockey\x07\x07\n'
        def field(names):
            return header + '\n'.join(f'{number}\x07\x07{english} (AUS)\x07{chinese}\x07Trainer\x07Jockey\x07\x07' for number, english, chinese in names)
        document = '二○二五年二月二十二日星期六\n' + field([(1, 'First', '第一匹'), (2, 'Second', '第二匹')])
        document += '\f第二場\n' + field([(1, 'Third', '第三匹'), (2, 'Fourth', '第四匹')])
        page = document_declarations(document, '2025-02-22', 'published.doc', 'declarations')
        self.assertEqual([[row['en'] for row in group] for group in page['groups']], [['First (AUS)', 'Second (AUS)'], ['Third (AUS)', 'Fourth (AUS)']])
        def race(key, names):
            return {'id': key, 'date': '2025-02-22', 'sources': [{'url': 'official'}], 'entrants': [
                {'number': index, 'horse_id': name.lower(), 'horse': {'name': name}} for index, name in enumerate(names, 1)]}
        races = {'a': race('a', ['First', 'Second']), 'b': race('b', ['Third', 'Fourth'])}
        cards = {name.lower(): {'en': name} for name in ['First', 'Second', 'Third', 'Fourth']}
        self.assertEqual({(row['horse_id'], row['race_id']) for row in hkjc_names(page, races, cards)}, {('first', 'a'), ('second', 'a'), ('third', 'b'), ('fourth', 'b')})
        with self.assertRaises(ValueError): document_declarations(document, '2025-02-23', 'published.doc', 'declarations')
        wrapper = '<div class="simInsideContent"><a href="//racing.hkjc.com/image/202502/book.doc">名單</a></div>'
        source = 'https://racing.hkjc.com/racing/overseas/chinese/20250222/S1/1/entries.aspx'
        self.assertEqual(hkjc_declarations(wrapper, source, lambda url: document)['source'], 'https://racing.hkjc.com/image/202502/book.doc')

    def test_hkjc_docx_keeps_split_runs_and_nested_race_tables_without_platform_tools(self):
        from io import BytesIO
        from zipfile import ZipFile
        from xml.sax.saxutils import escape
        from pipelines.racing_pipeline.hkjc import read_word
        def cell(value):
            return '<w:tc><w:p>'+''.join('<w:r><w:t>'+escape(part)+'</w:t></w:r>' for part in value)+'</w:p></w:tc>'
        headers=['Saddle Cloth No./馬號','Gear/配備','Horse Name','馬名','Trainer','Jockey']
        rows=[headers,['1','','First (AUS)','第一匹','Trainer','Jockey'],['2','','Second (AUS)','第二匹','Trainer','Jockey']]
        table='<w:tbl>'+''.join('<w:tr>'+''.join(cell([value]) if value!='First (AUS)' else cell(['First',' (AUS)']) for value in row)+'</w:tr>' for row in rows)+'</w:tbl>'
        xml='<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>二○二五年二月二十二日</w:t></w:r></w:p><w:tbl><w:tr><w:tc>'+table+'</w:tc></w:tr></w:tbl></w:body></w:document>'
        payload=BytesIO()
        with ZipFile(payload,'w') as archive:archive.writestr('word/document.xml',xml)
        source='https://racing.hkjc.com/image/202502/book.docx'
        with patch('pipelines.horses_pipeline.transport.http_get',return_value=payload.getvalue()), patch('pipelines.racing_pipeline.hkjc.shutil.which',return_value=None):
            content=read_word.__wrapped__(source)
        wrapper='<div class="simInsideContent"><a href="'+source+'">名單</a></div>'
        page=hkjc_declarations(wrapper,'https://racing.hkjc.com/racing/overseas/chinese/20250222/S1/1/entries.aspx',lambda url:content)
        self.assertEqual(page['source'],source)
        self.assertEqual([[row['en'] for row in group] for group in page['groups']],[['First (AUS)','Second (AUS)']])

    def test_hkjc_names_require_the_same_dated_field_and_horse_numbers(self):
        url = 'https://racing.hkjc.com/racing/overseas/chinese/20191222/S1/6/entries.aspx?para=/20191222/S1/6'
        html = '<table><tr><td>Saddle Cloth No./ 馬號</td><td>Horse Name</td><td>馬名</td><td>Trainer</td><td>Jockey</td></tr>'
        html += '<tr><td>3</td><td>Etario (JPN)</td><td>振奮士氣</td><td>Trainer A</td><td>Jockey A</td></tr>'
        html += '<tr><td>4</td><td>Stiffelio (JPN)</td><td>三幕劇</td><td>Trainer B</td><td>Jockey B</td></tr></table>'
        page = hkjc_declarations(html, url)
        rows = [{'number': 3, 'horse_id': 'a', 'registered_id': '1', 'horse': {'name': 'エタリオウ'}},
                {'number': 4, 'horse_id': 'b', 'registered_id': '2', 'horse': {'name': 'スティッフェリオ'}}]
        race = {'id': 'race', 'date': '2019-12-22', 'entrants': rows, 'sources': [{'url': 'official'}]}
        cards = {'a': {'en': 'Etario（JPN）'}, 'b': {'en': 'Stiffelio'}}
        self.assertEqual(len(hkjc_names(page, {'race': race}, cards)), 2)
        self.assertEqual(hkjc_names(page, {'race': {**race, 'date': '2019-12-21'}}, cards), [])
        self.assertEqual(hkjc_names(page, {'race': race}, {**cards, 'b': {'en': 'Different Horse'}}), [])
        self.assertEqual(hkjc_names(page, {'race': race, 'duplicate': {**race, 'id': 'other'}}, cards), [])
        menu = "url:'/racing/overseas/chinese/20191222/S1/6/index.aspx?para=/20191222/S1/6'"
        self.assertEqual(hkjc_links(menu, url, {'20191222'}), [url])
        self.assertEqual(hkjc_links(menu, url, {'20201222'}), [])
        odds = '<div id="simRefOddsTable"><table><tr><td>馬號及排位</td><td>馬名</td><td></td><td>參考賠率</td></tr><tr><td>3</td><td>Etario (JPN)</td><td>振奮士氣</td><td>10</td></tr></table></div>'
        odds_page = hkjc_declarations(odds, url.replace('entries.aspx', 'reference-odds.aspx'))
        self.assertEqual(odds_page['entries'], [page['entries'][0]])
        older_odds = odds.replace('馬號及排位', '馬號').replace('振奮士氣</td>', '振奮士氣(日)</td>')
        self.assertEqual(hkjc_declarations(older_odds, url.replace('entries.aspx', 'reference-odds.aspx'))['entries'], odds_page['entries'])

    def test_hkjc_english_result_cards_receive_names_without_inventing_birthdays(self):
        from unittest.mock import patch
        import pipelines.synchronization.sync_racing_names as collector
        url = 'https://racing.hkjc.com/racing/overseas/chinese/20180331/S1/6/entries.aspx?para=/20180331/S1/6'
        html = '<table><tr><td>Saddle Cloth No./ 馬號</td><td>Horse Name</td><td>馬名</td><td>Trainer</td><td>Jockey</td></tr>'
        html += '<tr><td>5</td><td>Poet\'s Word (IRE)</td><td>詩人之言</td><td>Trainer A</td><td>Jockey A</td></tr>'
        html += '<tr><td>7</td><td>Hawkbill (USA)</td><td>鷹爪刀</td><td>Trainer B</td><td>Jockey B</td></tr></table>'
        rows = [{'number': 5, 'horse_id': 'poet', 'registered_id':'000a01abcd', 'horse': {'name': "Poet's Word"}},
                {'number': 7, 'horse_id': 'hawk', 'horse': {'name': 'Hawkbill'}}]
        race = {'id': 'dubai', 'date': '2018-03-31', 'entrants': rows, 'sources': [{'url': 'complete-result'}]}
        cards = {'poet': {'ja': "Poet's Word", 'en': ''}, 'hawk': {'ja': 'Hawkbill', 'en': ''}}
        catalog = {'races': {'dubai': race}, 'cards': cards}
        def read(path, default):
            return catalog if path.name == 'catalog.json' else {'name_sources': {'Hawkbill': url}}
        with patch.object(collector, 'read_json', side_effect=read), patch.object(collector, 'fetch', return_value=html):
            data = {}; aliases = {}
            collector.collect_hkjc_names(data, {}, aliases, set())
            self.assertEqual({key: value['zh'] for key, value in aliases.items()}, {'registered-000a01abcd': '詩人之言', 'hawk': '鷹爪刀'})
            self.assertNotIn('birthday', aliases['hawk'])
            self.assertEqual(aliases['hawk']['identity_source'], 'complete-result')
            self.assertEqual(aliases['hawk']['race_id'], 'dubai')
            self.assertEqual(aliases['hawk']['source'], url)
            conflict = {'races': {'dubai': {**race, 'entrants': [rows[0], {**rows[1], 'horse': {'name': 'Another Horse'}}]}}, 'cards': cards}
            catalog.update(conflict)
            aliases = {}
            collector.collect_hkjc_names({}, {}, aliases, set())
            self.assertEqual(aliases, {})

    def test_canberra_track_statistics_preserve_turf_and_acton_labels(self):
        import json
        def heading(title): return {'entity': {'title': title}}
        def statistics(text): return {'entity': {'__typename': 'Drupal_ParagraphAccordionGroup', 'accordionItem': [
            {'entity': {'title': 'Track Statistics', 'description': {'processed': text}}}]}}
        content = [heading('Turf Course Proper'), statistics('1815 metres in circumference, 25 metres wide. The home straight is 400 metres long.'),
                   heading('Acton Track Data'), statistics('Width 15 metres. Diameter 1620 metres. Home straight 380 metres.')]
        content[0]['entity']['image'] = {'entity': {'image': {'url': 'https://admin.thoroughbredpark.com.au/sites/default/files/turf.jpeg'}}}
        content[2]['entity']['image'] = {'entity': {'image': {'url': 'https://admin.thoroughbredpark.com.au/sites/default/files/scenery.jpg'}}}
        def document():
            return '<script>window.__INITIAL_STATE__='+json.dumps({'data': {'page': {'title': 'Track Information ', 'content': content}}})+';unrelatedJavaScript();</script>'
        url = 'https://thoroughbredpark.com.au/track-information/'
        parsed = australian_operator_tracks(document(), url)
        tracks = parsed['tracks']
        self.assertEqual(dict(tracks[0]['facts'])['周长'], '1815米')
        self.assertEqual(dict(tracks[1]['facts'])['终点直道'], '380米')
        self.assertNotIn('周长', dict(tracks[1]['facts']))
        self.assertNotIn('image', tracks[1])
        self.assertEqual(parsed['images'][0]['label'], '场地景观')
        content.pop()
        with self.assertRaises(ValueError): australian_operator_tracks(document(), url)
        kembla = '<h1>Kembla Grange Racecourse</h1><h2>Racecourse TRACK DATA</h2><p>The course is 2200m in circumference, 25m in width and has a straight length of 420m.</p><h2>ANNUAL REPORTS</h2><p>Different track 1700m</p>'
        track = australian_operator_tracks(kembla, 'https://kemblagrangeracing.com.au/about/')['tracks'][0]
        self.assertEqual(dict(track['facts'])['周长'], '2200米')

    def test_new_zealand_directory_uses_venue_addresses_and_keeps_synthetic_separate(self):
        import json
        from html import escape
        clubs = [{'club_name': 'Host A', 'club_address': 'Club office', 'club_courses': [
            {'course_name': 'Riccarton Park', 'course_address': '165 Racecourse Road\r\nChristchurch'},
            {'course_name': 'Riccarton Synthetic', 'course_address': 'Synthetic entrance'}]},
            {'club_name': 'Host B', 'club_courses': [
                {'course_name': 'Riccarton Park', 'course_address': '165 Racecourse Road Christchurch'},
                {'course_name': 'Unresolved', 'course_address': 'NA'}]}]
        def document(): return '<div component_data="'+escape(json.dumps({'clubCourseInfo': clubs}), quote=True)+'"></div>'
        result = loveracing_courses(document(), 'source')
        self.assertEqual(result[course_name('Riccarton Park')]['address'], '165 Racecourse Road Christchurch')
        self.assertEqual(result[course_name('Riccarton Park')]['hosts'], ['Host A', 'Host B'])
        self.assertEqual(result[course_name('Riccarton Synthetic')]['address'], 'Synthetic entrance')
        self.assertNotIn(course_name('Unresolved'), result)
        clubs[1]['club_courses'][0]['course_address'] = 'Conflicting address'
        self.assertNotIn(course_name('Riccarton Park'), loveracing_courses(document(), 'source'))
        owned = loveracing_courses(document(), 'source', {course_name('Riccarton Park'): 'Host A'})
        self.assertEqual(owned[course_name('Riccarton Park')]['address'], '165 Racecourse Road Christchurch')
        with self.assertRaises(ValueError): loveracing_courses('<html><body>Loading</body></html>', 'source')

    def test_chronicle_track_units_and_synthetic_surface_keep_their_published_precision(self):
        def read(data): return chronicle_tracks({'track_data': data, 'page_source': 'source#page=1'})['tracks']
        golden = read('One-mile oval, Tapeta surface. Distance from last turn to finish 1,000 feet; Turf course: Nine-tenths of a mile.')
        self.assertEqual(dict(golden[0]['facts'])['表面'], 'Tapeta合成表面')
        self.assertEqual(dict(golden[1]['facts'])['周长'], '0.9英里')
        louisiana = read('One-mile, sandy loam; Distance from last turn to finish, 1,010 feet; Turf course: 7 furlongs and 50 feet, distance from last turn to finish, 940 feet.')
        self.assertEqual(dict(louisiana[0]['facts'])['终点直道'], '1,010英尺')
        self.assertEqual(dict(louisiana[1]['facts'])['周长'], '7弗隆又50英尺')
        parx = read('One mile dirt oval. Turf Course: 7/8 of a mile oval with 1 1/8 mile chute.')
        self.assertEqual(dict(parx[1]['facts'])['周长'], '7/8英里')
        with self.assertRaises(ValueError): read('Dimensions unavailable')

    def test_atc_booklet_keeps_two_racing_layouts_separate_from_training_and_other_venues(self):
        content = '''TRACK SPECIFICATIONS ROYAL RANDWICK COURSE PROPER Fully Grassed
        Circumference – 2224m Length of straight – 410m Width of straight at winning post – 28m
        KENSINGTON TRACK Fully Grassed Circumference – 2100m Length of straight – 401m
        Width of straight at winning post – 18m TRAINING TRACKS Grass – 1501m
        ROSEHILL GARDENS COURSE PROPER Fully Grassed Circumference – 2048m
        Length of straight – 408m Width of straight at winning post – 27m TRAINING TRACKS Sand – 1712m'''
        with patch('pypdf.PdfReader') as reader:
            page = Mock()
            reader.return_value.pages = [page]
            page.extract_text.return_value = content
            tracks = atc_tracks(b'%PDF-', 'source', 'Royal Randwick')['tracks']
            self.assertEqual([track['name'] for track in tracks], ['主赛道', '肯辛顿赛道'])
            self.assertEqual([dict(track['facts'])['周长'] for track in tracks], ['2224米', '2100米'])
            with self.assertRaises(ValueError): atc_tracks(b'%PDF-', 'source', 'Other Venue')
            page.extract_text.return_value = content.replace('Width of straight at winning post – 18m', '')
            with self.assertRaises(ValueError): atc_tracks(b'%PDF-', 'source', 'Royal Randwick')

    def test_fictional_display_name_joins_the_registered_real_horse_by_its_own_profile(self):
        originals = {'role': {'ja': 'フジマサマーチ', 'jbis': 'https://www.jbis.or.jp/horse/0000180808/', 'cids': ['role']}}
        raw = {'id': '0000180808', 'name': 'マーチトウシヨウ',
               'profile': {'生年月日': '1985.04.05', '父': 'プレストウコウ', '母': 'マーチフアスト'}}
        registered = {profile_identity('マーチトウショウ', raw['profile']): {'1985105325'}}
        self.assertEqual(prototype_registrations(originals, {'role': raw}, registered), {'1985105325': 'role'})
        self.assertEqual(prototype_registrations(originals, {'role': {**raw, 'id': '0000000001'}}, registered), {})
        duplicate = {next(iter(registered)): {'1985105325', '1985105326'}}
        self.assertEqual(prototype_registrations(originals, {'role': raw}, duplicate), {})

    def test_racing_viewer_career_matches_birthday_and_both_parents(self):
        headings = ['映像', '日付', '開催', 'R', 'レース名', '距離', '芝・ダート', '馬場状態', '頭数', '馬番', '人気', '着順', 'タイム', '騎手', '上り3F', '1(2)着馬']
        values = ['', '1982.12.25', '中山', '9', 'ひいらぎ賞', '1800', '芝', '良', '10', '3', '1', '2', '1.50.4', '吉永正人', '', 'ウメノシンオー']
        html = '<h2>三冠馬<br>ミスターシービー</h2><p>1980年４月７日生<br>父　トウショウボーイ<br>母　シービークイン(父　トピオ)</p>'
        html += '<table class="table_race"><tr>'+''.join('<th>'+x+'</th>' for x in headings)+'</tr>'
        html += '<tr>'+''.join('<td>'+x+'</td>' for x in values)+'</tr></table>'
        horse = {'ja': 'ミスターシービー'}
        profile = {'生年月日': '1980-04-07', '父': 'トウショウボーイ', '母': 'シービークイン'}
        result = retrospective_horse(html, 'source', horse, profile)
        self.assertEqual(result['records'][0]['field'], 10)
        self.assertEqual((result['records'][0]['race_number'], result['records'][0]['number']), (9, 3))
        self.assertEqual(result['records'][0]['date'], '1982-12-25')
        self.assertEqual(result['records'][0]['jockey']['name'], '吉永正人')
        self.assertNotIn('entrants', result)
        spaced = html.replace('1982.12.25', '1982.12 .25').replace('７日生', '７生')
        self.assertEqual(retrospective_horse(spaced, 'source', horse, profile)['profile']['生年月日'], '1980-04-07')
        for changed in [html.replace('４月７日', '４月８日'), html.replace('母　シービークイン', '母　別馬'), html.replace('<th>頭数</th>', '<th>別列</th>')]:
            with self.assertRaises(ValueError): retrospective_horse(changed, 'source', horse, profile)

    def test_career_supplements_do_not_replace_known_values_or_cross_different_starts(self):
        row = {'date': '1982-12-25', 'place': '2', 'distance': 1800, 'track': '', 'time': '1:50.4', 'field': 9}
        official = {'date': '1982-12-25', 'place': '2', 'distance': 1800, 'track': '中山', 'time': '1.50.4',
                    'field': 10, 'jockey': {'name': '吉永正人', 'url': ''}, 'source_url': 'official'}
        actual = supplement_career_record(row, [official])
        self.assertEqual((actual['track'], actual['jockey']['name'], actual['supplement_source']), ('中山', '吉永正人', 'official'))
        self.assertEqual((actual['field'], actual['time']), (9, '1:50.4'))
        self.assertEqual(supplement_career_record(row, [{**official, 'distance': 1600}]), row)
        self.assertEqual(supplement_career_record(row, [{**official, 'place': '1'}]), row)
        country_only = {**row, 'track': '伊'}
        italian = {**official, 'track': 'カパネッレ'}
        self.assertEqual(supplement_career_record(country_only, [italian])['track'], 'カパネッレ')

    def test_rounded_overseas_distance_needs_matching_field_jockey_weight_and_time(self):
        row = {'date': '2008-10-12', 'place': '1', 'distance': 1700, 'track': '米',
               'field': 7, 'weight': 52.5, 'time': '1:42.1', 'jockey': {'name': 'V.エスピノーザ'}}
        overseas = {**row, 'distance': 1709.928, 'distance_text': '8.5 弗隆', 'track': 'サンタアニタパーク',
                    'time': '1:42.14', 'number': 2, 'source_url': 'career'}
        enriched = supplement_career_record(row, [overseas])
        self.assertEqual(enriched['track'], 'サンタアニタパーク')
        self.assertEqual((enriched['distance'], enriched['time'], enriched['number']), (1700, '1:42.1', 2))
        for changes in [{'field': 8}, {'weight': 53}, {'time': '1:42.24'}, {'distance': 1810.512},
                        {'jockey': {'name': 'Other'}}, {'distance_text': ''}]:
            self.assertEqual(supplement_career_record(row, [{**overseas, **changes}]), row)
        self.assertEqual(supplement_career_record(row, [overseas, overseas]), row)

    def test_jra_hall_person_keeps_era_dates_and_role_specific_license_years(self):
        url = 'https://www.jra.go.jp/gallery/dendo/index.html'
        directory = jra_directory('<a href="jockey01.html">野平　祐二（平成16年選出）</a>', url)
        source = next(iter(directory)); expected = directory[source]
        html = '''<h3>野平　祐二（のひら　ゆうじ）</h3><table class="people_data">
        <tr><th>生年月日</th><td>昭和3年3月20日（平成13年逝去）</td></tr>
        <tr><th>主なプロフィール</th><td><dl><dt>・騎手免許</dt><dd>昭和19年～昭和50年</dd>
        <dt>・通算成績</dt><dd>7,280戦</dd></dl></td></tr></table>'''
        result = jra_person(html, source, expected)
        self.assertEqual(result['birthday'], '1928-03-20')
        self.assertEqual(result['license_period'], '1944—1975年')
        self.assertEqual(result['year'], 2004)
        self.assertEqual(jra_person(html.replace('昭和19年～昭和50年', '1987年から2021年'), source, expected)['license_period'], '1987—2021年')
        self.assertEqual(jra_person(html.replace('昭和19年～昭和50年', '昭和13年以前～昭和50年（昭和10年調教管理者資格取得）'), source, expected)['license_period'], '1938年以前—1975年')
        self.assertEqual(japanese_year('明治25年'), 1892)
        self.assertEqual(japanese_year('大正元年'), 1912)
        self.assertEqual(jra_person(html.replace('昭和3年3月20日', '大正9年3月20日'), source, expected)['birthday'], '1920-03-20')
        with self.assertRaises(ValueError): jra_person(html.replace('野平　祐二', '別の人物'), source, expected)

    def test_lineage_profile_requires_both_parents_and_the_recorded_birth_year(self):
        nodes = {'sire': {'en': 'Roberto'}, 'dam': {'en': "Kelley's Day"}}
        key = lineage_profile_key({'en': "Brian's Time", 'born': 1985}, ['sire', 'dam'], nodes)
        self.assertEqual(key, lineage_profile_key({'en': "BRIAN'S TIME (USA)", 'profile': {'生年月日': '1985-05-28'},
                                                 'parent_references': ['Roberto', "Kelley's Day"]}, [], {}))
        self.assertIsNone(lineage_profile_key({'en': "Brian's Time", 'born': 1985}, ['sire'], nodes))
        self.assertIsNone(lineage_profile_key({'en': "Brian's Time"}, ['sire', 'dam'], nodes))
        self.assertNotEqual(key, lineage_profile_key({'en': "Brian's Time", 'born': 1986}, ['sire', 'dam'], nodes))

    def test_annual_horse_profile_uses_the_linked_anchor_and_keeps_year_precision(self):
        html = '<h3><a name="one">STEINLEN</a> 1983</h3><h3><a name="two">OTHER HORSE</a> 1986</h3>'
        result = annual_horse_profile(html, 'https://www.phalarisproject.com/GSWS.HTM#one', {'Steinlen (GB)'}, 1988)
        self.assertEqual(result['profile'], {'生年月日': '1983'})
        self.assertEqual(result['parents'], [])
        self.assertEqual(result['born'], 1983)
        for fragment, names, year in [('two', {'Steinlen'}, 1988), ('one', {'Steinlen'}, 1983), ('missing', {'Steinlen'}, 1988)]:
            with self.assertRaises(ValueError):
                annual_horse_profile(html, 'https://www.phalarisproject.com/GSWS.HTM#'+fragment, names, year)

    def test_annual_order_accepts_legacy_cells_and_requires_a_full_matching_edition(self):
        html = '''<h1>G1 Races - All Starters (1988)</h1><p><b>1988 -Bowling Green H.</b></p>
        <table><tr><th>Finish</th><th>Name</th></tr><td>1</td><td>Coeur de Lion (FR)</td>
        <td>2</td><td>Pay the Butler</td><td>DNF</td><td>Other Runner</td></table>'''
        order = annual_finishing_orders(html, 'https://www.phalarisproject.com/GR1988.HTM')[0]
        expected = {'date': '1988-06-18', 'name': 'ボーリンググリーンH', 'english_name': 'Bowling Green Handicap',
                    'track': 'ベルモントパーク', 'distance': 2414.016, 'surface': '芝', 'field': 3, 'place': '2',
                    'time': '2:25.0', 'weight': 55, 'source_url': 'verified-career'}
        horse = {'id': 'pay_the_butler', 'en': 'Pay the Butler', 'jbis': 'horse-source'}
        race = annual_order_result(order, expected, horse)
        self.assertEqual(race['entrants'][2]['place'], '中止')
        self.assertEqual(race['entrants'][1]['prototype_id'], 'pay_the_butler')
        self.assertTrue(all(row['number'] is None for row in race['entrants']))
        self.assertIsNone(race['entrants'][0]['weight'])
        self.assertIsNone(race['entrants'][1]['earnings'])
        for change in [{'field': 4}, {'place': '1'}, {'date': '1989-06-18'}, {'english_name': 'Different Handicap'}]:
            with self.assertRaises(ValueError): annual_order_result(order, {**expected, **change}, horse)

    def test_retired_horse_uses_its_own_registration_and_valid_calendar_date(self):
        html = '''<title>ナリタタイシン | 馬・牧場・施設検索</title><div class="horseDetail">
        <dl><dt>生年月日</dt><dd>1990年06月10日</dd></dl>
        <dl><dt>父</dt><dd>リヴリア(USA)</dd></dl><dl><dt>母</dt><dd>タイシンリリイ</dd></dl>
        <dl><dt>没年月日</dt><dd>R2-4-13</dd></dl>
        <ul class="btn_img"><li><a href="http://www.jbis.or.jp/horse/0000231261/">JBIS</a></li></ul>
        <ul><li><em>繋養先：</em><a href="https://uma-furusato.com/search_farm/1.html">牧場</a></li>
        <li><em>供養先：</em><a href="https://uma-furusato.com/search_farm/2.html">記念公園</a></li>
        <li><em>関連情報：</em><a href="https://uma-furusato.com/search_farm/3.html">別の牧場</a></li>
        <li><em>繋養先：</em><a href="https://example.com/search_farm/4.html">外部リンク</a></li></ul>
        <section><a href="https://www.jbis.or.jp/horse/0000000003/">産駒</a></section></div>
        <footer><a href="https://www.jbis.or.jp/horse/0000000001/">別の馬</a></footer>'''
        horse = {'ja': 'ナリタタイシン', 'jbis': 'https://www.jbis.or.jp/horse/0000231261/'}
        expected = {'生年月日': '1990.06.10', '父': 'リヴリア', '母': 'タイシンリリイ'}
        self.assertEqual(retired_horse(html, 'profile', horse, expected)['death'], '2020-04-13')
        self.assertEqual(retired_horse(html, 'profile', horse, expected)['facilities'], [
            {'name': '牧場', 'type': 'resident', 'source': 'https://uma-furusato.com/search_farm/1.html'},
            {'name': '記念公園', 'type': 'memorial', 'source': 'https://uma-furusato.com/search_farm/2.html'}])
        self.assertEqual(retired_horse(html.replace('R2-4-13', 'H16-5-16'), 'profile', horse, expected)['death'], '2004-05-16')
        self.assertEqual(retired_horse(html.replace('R2-4-13', '2004年'), 'profile', horse, expected)['death'], '2004')
        self.assertEqual(retired_horse(html.replace('R2-4-13', 'H12--'), 'profile', horse, expected)['death'], '2000')
        for change in [html.replace('R2-4-13', 'R2-2-30'), html.replace('R2-4-13', '1980-4-13'), html.replace('0000231261', '0000000002')]:
            with self.assertRaises(ValueError): retired_horse(change, 'profile', horse, expected)
        with self.assertRaises(ValueError): retired_horse(html, 'profile', horse, {**expected, '母': '別の母馬'})
        source = 'https://uma-furusato.com/search_horse/entry-12345.html'
        old = 'https://uma-furusato.com/search_horse/0000231261.html'
        data = {'retirement_rosters': {'farm': {'horses': [{'name': horse['ja'], 'source': source}]}},
                'retired_horse_failures': {old: 'Not found'}}
        with patch('pipelines.synchronization.sync_racing_profiles.read_window', return_value={'horse': {**horse, 'cids': ['horse']}}), \
             patch('pipelines.synchronization.sync_racing_profiles.read_json', return_value={'horses': {'horse': {'profile': expected}}}), \
             patch('pipelines.synchronization.sync_racing_profiles.fetch', return_value=html) as fetch_profile, \
             patch('pipelines.synchronization.sync_racing_profiles.collect_retired_facilities'):
            collect_retired_horses(data)
        fetch_profile.assert_called_once_with(source)
        self.assertEqual(data['retired_horses']['horse']['jbis_id'], '0000231261')
        self.assertEqual(data['retired_horse_failures'], {})

    def test_retired_facility_links_keep_memorials_and_existing_periods_separate(self):
        source = 'https://uma-furusato.com/search_farm/1.html'
        originals = {key: {'jbis': 'https://www.jbis.or.jp/horse/'+registered+'/'}
                     for key, registered in [('living', '0000000001'), ('dead', '0000000002'), ('wrong', '0000000003')]}
        catalog = {'horses': {key: {'zh': key, 'facts': []} for key in originals},
                   'farms': {'farm': {'zh': '牧场', 'sources': [{'url': source}], 'related_horses': [
                       {'id': 'dead', 'zh': 'dead', 'relations': ['历代种牡马'], 'relation': '历代种牡马', 'order': 2},
                       {'id': 'living', 'zh': 'living', 'relations': ['官方历史与纪念资料', '官网在籍名录'],
                        'relation': '官方历史与纪念资料／官网在籍名录', 'order': 1}]},
                       'same-name': {'zh': '牧场', 'sources': [{'url': source.replace('1.html', '2.html')}], 'related_horses': []}}}
        catalog['horses']['dead'].update(facts=[['去世', '2020年']], facilities=[
            {'id': 'farm', 'zh': '牧场', 'relation': '历代种牡马', 'period': '1998—2008年'}])
        profiles = {key: {'jbis_id': registered, 'facilities': [{'source': source, 'type': kind}]}
                    for key, registered, kind in [('living', '0000000001', 'resident'), ('dead', '0000000002', 'memorial'),
                                                  ('wrong', '0000000009', 'resident')]}
        connect_retired_facilities(catalog, profiles, originals, lambda key: {'id': key, 'zh': key, 'order': 1})
        self.assertEqual(catalog['horses']['living']['facilities'][0]['relation'], '在籍记录')
        self.assertEqual(catalog['horses']['dead']['facilities'], [
            {'id': 'farm', 'zh': '牧场', 'relation': '历代种牡马／纪念场所', 'period': '1998—2008年'}])
        self.assertEqual([row['id'] for row in catalog['farms']['farm']['related_horses']], ['living', 'dead'])
        self.assertEqual(catalog['farms']['farm']['related_horses'][0]['relation'], '在籍记录')
        self.assertEqual(catalog['farms']['same-name']['related_horses'], [])
        self.assertNotIn('facilities', catalog['horses']['wrong'])

    def test_memorial_parks_become_fields_and_sources_without_farm_pages(self):
        source = 'https://uma-furusato.com/search_farm/1334.html'
        originals = {'horse': {'jbis': 'https://www.jbis.or.jp/horse/0000000001/'}}
        catalog = {'horses': {'horse': {'facts': [['去世', '2022年'], ['生产者', '牧场']], 'sources': []}}, 'farms': {}}
        profiles = {'horse': {'jbis_id': '0000000001', 'facilities': [{'source': source, 'type': 'resident'}]}}
        connect = lambda: connect_retired_facilities(catalog, profiles, originals, lambda key: {}, {source: '樱舞马公园'})
        connect()
        self.assertNotIn('纪念地点', dict(catalog['horses']['horse']['facts']))
        profiles['horse']['facilities'][0]['type'] = 'memorial'
        connect(); connect()
        self.assertEqual(catalog['horses']['horse']['facts'], [['去世', '2022年'], ['纪念地点', '樱舞马公园'], ['生产者', '牧场']])
        self.assertEqual(catalog['horses']['horse']['sources'], [{'label': '纪念地点 · 樱舞马公园', 'url': source}])
        self.assertEqual(catalog['farms'], {})
        self.assertNotIn('facilities', catalog['horses']['horse'])

    def test_park_seasonal_hours_and_dated_temporary_closure(self):
        html = '''<table><tr><th>見学期間</th><td>観光牧場です。
        10月19日(月)と20日(火)は「ノーザンファーム ミックスセール2026」開催に伴い休園</td></tr>
        <tr><th>見学時間</th><td>4/15～11/5 9:00～17:00<br>11/6～4/9 10:00～16:00<br>休園日4/10～4/14</td></tr></table>'''
        url = 'https://uma-furusato.com/search_farm/1372.html'
        with patch('pipelines.racing_pipeline.facilities.date', wraps=date) as today:
            today.today.return_value = date(2026, 10, 16)
            facts = dict(station_visit(html, url)['facts'])
            self.assertEqual(facts['4月15日—11月5日'], '9:00—17:00')
            self.assertEqual(facts['11月6日—4月9日'], '10:00—16:00')
            self.assertEqual(facts['固定休园期'], '4月10日—4月14日')
            self.assertEqual(facts['拍卖临时休园'], '2026-10-19—2026-10-20')
            today.today.return_value = date(2026, 10, 21)
            self.assertNotIn('拍卖临时休园', dict(station_visit(html, url)['facts']))
        with self.assertRaises(ValueError): station_visit(html.replace('9:00～17:00', ''), url)

    def test_meiwa_grave_visit_does_not_inherit_resident_horse_booking_or_hours(self):
        html = '''<table><tr><th>見学期間</th><td>年間見学可能</td></tr>
        <tr><th>見学時間</th><td>繫養馬の見学 [夏季] 9:00～10:00 [冬季] 10:00～11:00 墓参 [夏季・冬季とも] 9:00～14:00</td></tr>
        <tr><th>事前連絡</th><td>繫養馬の見学の場合は事前連絡必要。墓参のみの場合は直接訪問可能</td></tr></table>'''
        visit = station_visit(html, 'https://uma-furusato.com/search_farm/1127.html')
        self.assertEqual(visit['type'], '墓参')
        self.assertEqual(dict(visit['facts'])['公布时间'], '9:00—14:00')
        self.assertEqual(dict(visit['facts'])['预约'], '墓参无需预约')

    def test_matha_experience_keeps_duration_and_lunch_separate(self):
        html = '<h1>体験メニュー</h1><p>お世話体験　４０分程度　２，０００円　(※要予約)</p>'
        html += '<p>馬の指定はできません。ビジター騎乗（経験者対象）４０分　５０００円　(※要予約）</p><p>１２時～１４時はお昼休み</p>'
        url = 'https://www.matha-farm.com/%E4%BD%93%E9%A8%93%E3%83%A1%E3%83%8B%E3%83%A5%E3%83%BC-1/'
        facts = dict(station_visit(html, url)['facts'])
        self.assertEqual(facts['照料体验'], '约40分钟，不能指定马匹')
        self.assertEqual(facts['午休'], '12:00—14:00')
        with self.assertRaises(ValueError): station_visit(html.replace('１２時～１４時', ''), url)

    def test_declared_utf8_keeps_japanese_names_when_a_legacy_footer_has_invalid_bytes(self):
        payload = '<meta charset="utf-8"><h1>タマモダイオー</h1>'.encode('utf-8') + b'<footer>\xa0</footer>'
        self.assertIn('タマモダイオー', decode_html(payload))
        self.assertEqual(decode_html('<h1>競走馬</h1>'.encode('cp932')), '<h1>競走馬</h1>')
        for declaration, codec in [('EUC-JP', 'euc_jp'), ('Shift_JIS', 'cp932')]:
            html = '<meta http-equiv="Content-Type" content="text/html; charset='+declaration+'"><h1>ひいらぎ賞</h1>'
            self.assertEqual(decode_html(html.encode(codec)), html)

    def test_public_transport_reuses_the_existing_system_proxy_only_for_connection_failures(self):
        from tempfile import TemporaryDirectory
        from unittest.mock import patch
        import os
        normal = b'<html><h1>Public source</h1></html>'
        timeout = Mock(returncode=28, stderr=b'curl: (28) connection timed out')
        settings = 'HTTPSEnable : 1\nHTTPSProxy : ::1\nHTTPSPort : 7897'
        with TemporaryDirectory() as directory, patch.dict(os.environ, {}, clear=True), \
             patch('pipelines.racing_pipeline.transport.CACHE_DIR', directory), \
             patch('pipelines.racing_pipeline.transport.shutil.which', return_value='curl'), \
             patch('pipelines.racing_pipeline.transport.sys.platform', 'darwin'), \
             patch('pipelines.racing_pipeline.transport.subprocess.check_output', return_value=settings) as configuration, \
             patch('pipelines.racing_pipeline.transport.subprocess.run', side_effect=[timeout, Mock(returncode=0, stdout=normal)]) as request:
            self.assertEqual(fetch_source('https://archive.example/profile'), normal.decode())
            self.assertEqual(request.call_count, 2)
            self.assertEqual(request.call_args.args[0][1:3], ['--proxy', 'http://[::1]:7897'])
            configuration.assert_called_once_with(['scutil', '--proxy'], text=True, timeout=5)

    def test_public_transport_bounds_html_without_replacing_an_accepted_cache(self):
        import io
        import hashlib
        from tempfile import TemporaryDirectory
        from pathlib import Path
        url='https://www.keiba.go.jp/public/result.html'
        with TemporaryDirectory() as directory, patch('pipelines.racing_pipeline.transport.CACHE_DIR',directory), \
             patch('urllib.request.urlopen',return_value=io.BytesIO(b'x'*(16*1024*1024+1))):
            cache=Path(directory)/(hashlib.sha1(url.encode()).hexdigest()[:16]+'.txt')
            cache.write_text('<html>accepted</html>',encoding='utf-8')
            with self.assertRaisesRegex(ValueError,'byte limit'):fetch_source(url,refresh=True)
            self.assertEqual(cache.read_text(encoding='utf-8'),'<html>accepted</html>')
        with TemporaryDirectory() as directory, patch('pipelines.racing_pipeline.transport.CACHE_DIR',directory), \
             patch('pipelines.racing_pipeline.transport.shutil.which',return_value='curl'), \
             patch('pipelines.racing_pipeline.transport.subprocess.run',return_value=Mock(returncode=0,stdout=b'<html>ok</html>')) as run:
            fetch_source('https://archive.example/result',timeout=7)
            self.assertEqual(run.call_args.kwargs['timeout'],12)
            command=run.call_args.args[0]
            self.assertEqual(command[command.index('--max-filesize')+1],str(16*1024*1024))
    def test_public_transport_does_not_retry_permission_errors_through_a_proxy(self):
        import os
        from tempfile import TemporaryDirectory
        for status in [401, 403, 429]:
            with TemporaryDirectory() as directory, patch.dict(os.environ, {}, clear=True), \
                 patch('pipelines.racing_pipeline.transport.CACHE_DIR', directory), \
                 patch('pipelines.racing_pipeline.transport.shutil.which', return_value='curl'), \
                 patch('pipelines.racing_pipeline.transport.sys.platform', 'darwin'), \
                 patch('pipelines.racing_pipeline.transport.subprocess.check_output') as configuration, \
                 patch('pipelines.racing_pipeline.transport.subprocess.run', return_value=Mock(returncode=56, stderr=f'curl: (56) The requested URL returned error: {status}'.encode())) as request:
                with self.assertRaises(OSError): fetch_source('https://archive.example/profile')
                self.assertEqual(request.call_count, 1)
                configuration.assert_not_called()

    def test_empty_access_challenge_is_not_cached_and_normal_source_recovers(self):
        import hashlib
        from pathlib import Path
        from tempfile import TemporaryDirectory
        challenge = '<html><head><META NAME="robots" CONTENT="noindex,nofollow"><script src="/_Incapsula_Resource?token=public"></script></head><body></body></html>'
        normal = '<html><body><script src="/_Incapsula_Resource?token=public"></script><h1>Race results</h1><p>Full field</p></body></html>'
        url = 'https://archive.example/results'
        with TemporaryDirectory() as directory, \
             patch('pipelines.racing_pipeline.transport.CACHE_DIR', directory), \
             patch('pipelines.racing_pipeline.transport.shutil.which', return_value='curl'), \
             patch('pipelines.racing_pipeline.transport.subprocess.run') as request:
            cached = Path(directory) / (hashlib.sha1(url.encode()).hexdigest()[:16] + '.txt')
            request.return_value = Mock(returncode=0, stdout=challenge.encode())
            with self.assertRaisesRegex(ValueError, 'empty access verification'):
                fetch_source(url)
            self.assertFalse(cached.exists())
            cached.write_text(challenge, encoding='utf-8')
            request.return_value = Mock(returncode=0, stdout=normal.encode())
            self.assertEqual(fetch_source(url), normal)
            self.assertEqual(cached.read_text(encoding='utf-8'), normal)
            self.assertEqual(request.call_count, 2)

    def test_loader_verification_page_is_rejected_without_hiding_real_archive_content(self):
        from pathlib import Path
        from tempfile import TemporaryDirectory
        from pipelines.racing_pipeline.transport import empty_access_challenge
        challenge = '<html><title>One moment, please...</title><body><style>.spinner{}</style><div>Loader</div><p>Please wait while your request is being verified...</p><script>verify()</script></body></html>'
        self.assertTrue(empty_access_challenge(challenge))
        translated = challenge.replace('One moment, please...', '请稍候…').replace('Please wait while your request is being verified...', '正在验证您的请求，请稍候…')
        self.assertTrue(empty_access_challenge(translated))
        self.assertFalse(empty_access_challenge(challenge.replace('</body>', '<h1>Annual stakes results</h1></body>')))
        self.assertFalse(empty_access_challenge(challenge.replace('One moment, please...', 'Annual stakes results')))
        with TemporaryDirectory() as directory, \
             patch('pipelines.racing_pipeline.transport.CACHE_DIR', directory), \
             patch('pipelines.racing_pipeline.transport.shutil.which', return_value='curl'), \
             patch('pipelines.racing_pipeline.transport.subprocess.run', return_value=Mock(returncode=0, stdout=challenge.encode())):
            with self.assertRaisesRegex(ValueError, 'empty access verification'):
                fetch_source('https://archive.example/annual-results')
            self.assertFalse(list(Path(directory).iterdir()))
        from pipelines.synchronization.sync_racing_public_archive import public_pages
        import hashlib
        url = 'https://archive.example/annual-results'
        with TemporaryDirectory() as directory, \
             patch('pipelines.synchronization.sync_racing_public_archive.ROOT', Path(directory)), \
             patch('pipelines.synchronization.sync_racing_public_archive.fetch', side_effect=ValueError('Source access verification')), \
             patch('pipelines.synchronization.sync_racing_public_archive.subprocess.run'):
            cached = Path(directory)/'data/horses_cache'/(hashlib.sha1(url.encode()).hexdigest()[:16]+'.txt')
            cached.parent.mkdir(parents=True)
            cached.write_text(challenge, encoding='utf-8')
            self.assertEqual(public_pages([url]), {})
            normal = '<html><body><h1>Annual stakes results</h1></body></html>'
            cached.write_text(normal, encoding='utf-8')
            self.assertEqual(public_pages([url]), {url: normal})

    def test_breeder_portrait_rejects_the_wrong_dated_parent_pair(self):
        html = '''<main><h1>DURAMENTE<small>ドゥラメンテ</small></h1>
        <div class="with-oh-summary_spec"><p>2012年3月22日生 牡 鹿毛<br>
        父：キングカメハメハ 母：アドマイヤグルーヴ<br>［競走成績］国内8戦5勝</p></div>
        <figure><img src="/staff.jpg"><figcaption>スタッフ</figcaption></figure>
        <figure><img src="/with-our-horses/duramente/ph-main.jpg"><figcaption><em>photo/Weekly Gallop</em></figcaption></figure></main>'''
        horse = {'ja': 'ドゥラメンテ'}
        expected = {'生年月日': '2012.03.22', '父': 'キングカメハメハ', '母': 'アドマイヤグルーヴ'}
        source = 'https://www.northernfarm.jp/with-our-horses/duramente/'
        portrait = breeder_portrait(html, source, horse, expected)
        self.assertTrue(portrait['image'].endswith('/ph-main.jpg'))
        self.assertEqual(portrait['credit'], 'Weekly Gallop')
        for change in [{'生年月日': '2012.03.23'}, {'母': 'エアグルーヴ'}]:
            with self.assertRaises(ValueError): breeder_portrait(html, source, horse, {**expected, **change})

    def test_english_entrant_birth_precision_and_direct_parent_fields(self):
        html = '''<h1>The Filbert (horse)</h1><table class="infobox">
        <tr><th>Foaled</th><td>1980</td></tr><tr><th>Sex</th><td>Gelding</td></tr>
        <tr><th>Country</th><td>New Zealand</td></tr><tr><th>Colour</th><td>Bay or Brown</td></tr>
        <tr><th>Sire</th><td>Souvran (GB)</td></tr><tr><th>Grandsire</th><td>Sovereign Path</td></tr>
        <tr><th>Dam</th><td>Fauxzann</td></tr></table>'''
        profile = english_horse_profile(html, 'horse', ['The Filbert'], 1986)
        self.assertEqual(profile['profile']['生年月日'], '1980')
        self.assertEqual(profile['profile']['毛色'], '鹿毛或褐毛')
        self.assertEqual(profile['parents'], ['Souvran', 'Fauxzann'])
        dated = html.replace('1980</td>', '16 November 1980</td>')
        self.assertEqual(english_horse_profile(dated, 'horse', ['The Filbert'], 1986)['profile']['生年月日'], '1980-11-16')
        with self.assertRaises(ValueError): english_horse_profile(html, 'horse', ['Bonecrusher'], 1986)
        with self.assertRaises(ValueError): english_horse_profile(html, 'horse', ['The Filbert'], 1979)

    def test_english_historical_order_requires_full_field_and_matching_career_runner(self):
        html = '''<p>1986 W. S. Cox Plate</p><table><tr><th>Place</th><th>Horse</th><th>Jockey</th><th>Weight</th><th>Trainer</th></tr>
        <tr><td>1</td><td>Bonecrusher</td><td>Gary Stewart</td><td>57</td><td>Frank Ritchie</td></tr>
        <tr><td>2</td><td>Waverley Star</td><td>Lance O'Sullivan</td><td>57</td><td>Dave O'Sullivan</td></tr></table>'''
        expected = {'english_name': 'W. S. Cox Plate', 'date': '1986-10-25', 'field': 2, 'place': '1', 'weight': 57,
                    'time': '2:07.2', 'name': 'コックスプレート', 'track': 'ムーニーバレー', 'surface': '芝', 'distance': 2040, 'source_url': 'career'}
        horse = {'id': 'bonecrusher', 'en': 'Bonecrusher', 'jbis': 'horse-source'}
        race = english_result_table(html, 'https://en.wikipedia.org/wiki/Edition', expected, horse)
        self.assertEqual(race['entrants'][0]['prototype_id'], 'bonecrusher')
        self.assertEqual(race['entrants'][1]['time'], '')
        self.assertIsNone(race['entrants'][0]['earnings'])
        for change in [{'field': 3}, {'date': '1987-10-25'}, {'weight': 58}, {'place': '2'}]:
            with self.assertRaises(ValueError): english_result_table(html, 'edition', {**expected, **change}, horse)

    def test_king_george_order_reads_bred_suffixes_without_inventing_carried_weights(self):
        html = '''<h1>1987 King George VI and Queen Elizabeth Stakes</h1>
        <table class="infobox"><tr><th>Date</th><td>25 July 1987</td></tr></table>
        <table><tr><th>Pos.</th><th>Marg.</th><th>Horse (bred)</th><th>Age</th><th>Jockey</th><th>Trainer (Country)</th><th>Odds</th></tr>
        <tr><td>1</td><td></td><td>Reference Point (GB)</td><td>3</td><td>Steve Cauthen</td><td>Henry Cecil (GB)</td><td>11/10 fav</td></tr>
        <tr><td>2</td><td>3</td><td>Celestial Storm (USA)</td><td>4</td><td>Ray Cochrane</td><td>Luca Cumani (GB)</td><td>5/1</td></tr>
        <tr><td>3</td><td>nk</td><td>Triptych (USA)</td><td>5</td><td>Tony Cruz</td><td>Patrick Biancone (FR)</td><td>5/1</td></tr>
        <tr><td>4</td><td>5</td><td>Moon Madness (GB)</td><td>4</td><td>Tony Ives</td><td>John Dunlop (GB)</td><td>25/1</td></tr>
        <tr><td>5</td><td>hd</td><td>Tony Bin (IRE)</td><td>4</td><td>M. Jerome</td><td>Luigi Camici (ITY)</td><td>100/1</td></tr>
        <tr><td>6</td><td>¾</td><td>Acatenango (GER)</td><td>5</td><td>Cash Asmussen</td><td>Heinz Jentzsch (GER)</td><td>18/1</td></tr>
        <tr><td>7</td><td>shd</td><td>Sir Harry Lewis (USA)</td><td>3</td><td>John Reid</td><td>Barry Hills (GB)</td><td>10/1</td></tr>
        <tr><td>8</td><td>15</td><td>Unite (IRE)</td><td>3</td><td>Walter Swinburn</td><td>Michael Stoute (GB)</td><td>13/2</td></tr>
        <tr><td>9</td><td></td><td>Bourbon Girl (GB)</td><td>3</td><td>Pat Eddery</td><td>Barry Hills (GB)</td><td>40/1</td></tr></table>'''
        expected = {'english_name': 'King George VI and Queen Elizabeth Stakes', 'date': '1987-07-25',
                    'field': 9, 'place': '5', 'weight': 60.5, 'name': 'キングジョージ', 'track': 'アスコット',
                    'surface': '芝', 'distance': 2414.016, 'source_url': 'verified-career'}
        horse = {'id': 'tony_bin', 'en': 'Tony Bin', 'born': 1983}
        race = english_result_table(html, 'https://en.wikipedia.org/wiki/Edition', expected, horse)
        self.assertEqual(race['field'], 9)
        self.assertEqual(race['entrants'][4]['horse']['name'], 'Tony Bin')
        self.assertEqual(race['entrants'][4]['trainer'], 'Luigi Camici')
        self.assertEqual(race['entrants'][4]['trainer_country'], 'ITY')
        self.assertEqual(race['entrants'][4]['weight'], 60.5)
        self.assertTrue(all(row['weight'] is None for row in race['entrants'] if not row.get('prototype_id')))
        self.assertEqual(race['entrants'][0]['odds_fractional'], '11/10')
        self.assertEqual(race['entrants'][0]['odds'], 1.1)
        for changed in [html.replace('25 July 1987', '24 July 1987'),
                        html.replace('Tony Bin (IRE)</td><td>4', 'Tony Bin (IRE)</td><td>5'),
                        html.replace('<td>9</td>', '<td>10</td>')]:
            with self.assertRaises(ValueError): english_result_table(changed, 'edition', expected, horse)

    def test_retirement_roster_pairs_names_and_keeps_graves_out_of_residents(self):
        html = '''<title>在籍馬紹介</title><nav>タニノギムレット</nav>
        <div class="wixui-repeater__item"><div data-testid="richTextElement">​タニノギムレット</div>
        <div data-testid="richTextElement">Tanino Gimlet</div><img alt="タニノギムレット.jpg" src="https://static.wixstatic.com/media/horse.jpg/v1/fill/w_300/horse.jpg"></div>'''
        roster = resort_roster(html, 'residents')
        self.assertEqual(roster['horses'], [{'name': 'タニノギムレット', 'en': 'Tanino Gimlet', 'image': 'https://static.wixstatic.com/media/horse.jpg'}])
        guide = '''<div class="farmDetail"><div class="section"><h2>繋養馬情報</h2>
        <a href="/search_horse/0000310442.html">メイショウドトウ(IRE)</a>
        <a href="/search_horse/entry-12345.html">ブラストワンピース</a></div>
        <div class="section"><h2>お墓</h2><a href="/search_horse/0000760084.html">メイショウサムソン</a></div></div>'''
        residents = farm_residents(guide, 'https://uma-furusato.com/search_farm/1.html')['horses']
        self.assertEqual([row['jbis_id'] for row in residents], ['0000310442', ''])
        self.assertEqual(residents[1]['source'], 'https://uma-furusato.com/search_horse/entry-12345.html')
        closed = '<table><tr><th>見学期間</th><td>12月までの見学日は予約枠がすべて埋まりました。2027年1月以降は未定</td></tr></table>'
        self.assertEqual(dict(station_visit(closed, 'https://uma-furusato.com/search_farm/105319.html')['facts'])['预约状态'], '暂停受理')
        resort = '見学・来場 について 見学予約不要 営業時間 9:00〜15:00 木曜日が祝日の場合、翌日休場日'
        self.assertEqual(dict(station_visit(resort, 'https://www.versailles-resort.com/visit2')['facts'])['公布时间'], '9:00—15:00')

    def test_breeders_visit_keeps_the_annual_seasons_entry_cutoff_and_temporary_closure(self):
        source = 'https://www.breeders.co.jp/pages/113/detail=1/b_id=899/r_id=814#block899-814'
        html = '<div id="block899-814"><h2>2026年度は種牡馬見学を実施します！</h2><table>'
        values = {'見学期間': '8月1日～8月31日：水曜日、日曜日以外 9月1日～10月31日：金曜日、土曜日、祝日',
                  '見学時間': '15：00～16：00 （14：50入場開始、また入場は15：30で終了） 墓参も同条件',
                  '事前連絡': '直接訪問可能です。団体は7日前までに連絡',
                  '注意事項': '墓参はスタッフの許可を得ること。撮影禁止'}
        html += ''.join('<tr><td>'+key+'</td><td>'+value+'</td></tr>' for key, value in values.items())+'</table></div>'
        guide = '<p>但し、10月23日(金)は見学不可</p>'
        visit = station_visit(html, source, guide_html=guide)
        facts = dict(visit['facts'])
        self.assertEqual(facts['公布期间'], '2026-08-01—2026-10-31')
        self.assertEqual(facts['8月1日—8月31日'], '周三、周日休息')
        self.assertEqual(facts['入场时间'], '14:50—15:30')
        self.assertEqual(facts['临时关闭'], '2026-10-23（周五）')
        for changed in [html.replace('2026年度', '2027年度'), html.replace('15：30', ''), html.replace('直接訪問可能', '予約必須')]:
            with self.assertRaises(ValueError): station_visit(changed, source, guide_html=guide)

    def test_stud_visits_follow_the_published_season_and_reject_changed_registration(self):
        html = '''<h1>優駿スタリオン種牡馬見学について</h1><table>
        <tr><th>見学期間</th><td>2027年8月2日（月）～2027年10月30日（土） ※毎週木曜日を除く</td></tr>
        <tr><th>見学時間</th><td>午後3時00分 – 午後3時30分</td></tr>
        <tr><th>申込受付</th><td>優駿記念館にて当日午前10時～午後3時まで</td></tr></table>'''
        url = 'https://www.yushun-company.com/field-trip/'
        visit = station_visit(html, url)
        self.assertEqual(visit['name'], '2027年种牡马见学')
        self.assertEqual(dict(visit['facts'])['公布期间'], '2027-08-02—2027-10-30，周四除外')
        with self.assertRaises(ValueError): station_visit(html.replace('午後3時まで', '午後2時まで'), url)
        arrow = '<section><h3>見学案内</h3><p>7月16日～10月31日まで毎日 15:00～16:00まで 二十間道路牧場案内所 最終受付時間 15:45</p></section>'
        self.assertEqual(dict(station_visit(arrow, 'https://www.arrowstud.jp/about.html')['facts'])['登记截止'], '15:45')

    def test_memorial_hall_uses_its_own_season_and_marks_ended_programs(self):
        html = '''<div class="entry-content"><h1>優駿記念館</h1><p>オグリキャップ 入場料無料</p><table>
        <tr><th>開館期間</th><td>2026年3月28日（土）～同年11月8日（日）</td></tr>
        <tr><th>開館時間</th><td>午前10時～午後4時</td></tr>
        <tr><th>定 休 日</th><td>毎週 木曜日</td></tr></table></div>'''
        url = 'https://www.yushun-company.com/memorial-hall/'
        visit = station_visit(html, url)
        self.assertEqual(visit['type'], '纪念设施')
        self.assertEqual(dict(visit['facts'])['公布时间'], '10:00—16:00')
        self.assertEqual(dict(visit['facts'])['公布期间'], '2026-03-28—2026-11-08')
        self.assertIn('历史项目', station_visit(html.replace('2026年', '2020年'), url)['name'])
        for changed in [html.replace('無料', '有料'), html.replace('毎週 木曜日', '毎週 火曜日'), html.replace('同年11月8日', '同年2月8日')]:
            with self.assertRaises(ValueError): station_visit(changed, url)

    def test_visit_refresh_keeps_independent_programs_and_failed_sources(self):
        first = 'https://www.yushun-company.com/field-trip/'
        second = 'https://www.yushun-company.com/memorial-hall/'
        old = {'name': '旧年种牡马见学', 'url': first, 'type': '牧场见学'}
        new = {'name': '纪念馆', 'url': second, 'type': '纪念设施'}
        data = {'station_visits': {'yushun-stallion': old}}
        curated = {'additional_farms': [{'id': 'yushun-stallion', 'visit_sources': [second]}]}
        def parse(html, source):
            if source == second: return new
            raise ValueError('temporarily unavailable')
        with patch('pipelines.synchronization.sync_racing_profiles.read_json', return_value=curated), patch('pipelines.synchronization.sync_racing_profiles.fetch', return_value='html'), patch('pipelines.racing_pipeline.facilities.station_visit', side_effect=parse):
            collect_station_visits(data)
            collect_station_visits(data)
        self.assertEqual(data['station_visits']['yushun-stallion'], [old, new])
        self.assertIn(first, data['station_failures'])

    def test_retirement_notice_uses_actual_death_day_instead_of_publication_or_memorial_dates(self):
        html = '''<h1>ナカヤマフェスタ逝去のお知らせ</h1><time>2026年8月25日</time>
        <article><div class="entry-content"><p>当施設で繋養しておりましたナカヤマフェスタが、令和8年8月23日（日）午前0時54分に永眠いたしました。</p>
        <p>献花台は再現厩舎内に設置しております。</p><p>設置期間は、令和9年2月28日（日）までを予定しております。</p></div></article>'''
        horse = {'ja': 'ナカヤマフェスタ', 'born': 2006}
        notice = aeru_retirement_notice(html, 'official-notice', horse)
        self.assertEqual(notice['death'], '2026-08-23')
        self.assertEqual(notice['memorial']['end_date'], '2027-02-28')
        for changed in [html.replace('ナカヤマフェスタが', '別の馬が'), html.replace('令和8年8月23日（日）午前0時54分', '')]:
            with self.assertRaises(ValueError): aeru_retirement_notice(changed, 'official-notice', horse)

    def test_stud_roster_excludes_other_facilities_in_site_navigation(self):
        url = 'https://www.jrha.or.jp/stallion/studlist/?name=Arrow_Stud'
        html = '''<title>アロースタッド | 繋養場所別 | Stallions in Japan 2026</title>
        <nav><a href="/stallion/horse/?name=Kitasan_Black">キタサンブラック</a></nav>
        <div class="horsetab"><ul class="namelist"><li><a href="/stallion/horse/?name=Test"><p>テスト<br><span>(アロースタッド)</span></p></a></li></ul></div>'''
        roster = jrha_station(html, url)
        self.assertEqual(roster['year'], 2026)
        self.assertEqual([row['name'] for row in roster['horses']], ['テスト'])
        with self.assertRaises(ValueError): jrha_station(html.replace('(アロースタッド)', '(社台スタリオンステーション)'), url)

    def test_cropped_stud_pdf_identity_does_not_take_a_later_hidden_horse_header(self):
        horse = {'ja': 'キタサンブラック', 'en': 'Kitasan Black', 'born': 2012}
        lines = ['キタサンブラック Kitasan Black（JPN）', '鹿毛 2012年生 日高産 体高：172cm', '繋養場所：社台スタリオンステーション']
        profile = jrha_horse_identity(lines, 'official-pdf', horse, '社台スタリオンステーション')
        self.assertEqual(profile['born'], 2012)
        self.assertEqual(jrha_horse_identity([line.replace('年生','生年') for line in lines], 'official-pdf', horse, '社台スタリオンステーション')['born'], 2012)
        for changed in [{'born': 2013}, {'ja': '別の馬'}, {'en': 'Different Horse'}]:
            with self.assertRaises(ValueError): jrha_horse_identity(lines, 'official-pdf', {**horse, **changed}, '社台スタリオンステーション')
        with self.assertRaises(ValueError): jrha_horse_identity(lines, 'official-pdf', horse, 'アロースタッド')

    def test_farm_photo_refresh_preserves_photos_from_a_failed_source(self):
        first='https://uma-furusato.com/news/1.html'
        second='https://uma-furusato.com/news/2.html'
        old={'url':'https://uma-furusato.com/archives/old.jpg','source':first,'type':'入口'}
        data={'farm_images':{'farm-one':[old]}}
        catalog={'farms':{'farm-one':{'ja':'上水牧場','images':[old],'sources':[{'url':first}]}}}
        curated={'farms':{'farm-one':{'sources':[{'url':second}]}}}
        html='<p>上水牧場</p><ul class="imageList"><li><a href="/archives/new.jpg"><img src="/thumb.jpg"></a><span class="caption">上水牧場の放牧地</span></li></ul>'
        def fetch(url):
            if url==first:raise OSError('source unavailable')
            return html
        with patch('pipelines.synchronization.sync_racing_profiles.read_json',side_effect=lambda path, default: curated if path.name=='overrides.json' else catalog),patch('pipelines.synchronization.sync_racing_profiles.fetch',side_effect=fetch):
            collect_farm_images(data)
        self.assertIn(old,data['farm_images']['farm-one'])
        self.assertTrue(any(photo['url'].endswith('/new.jpg') for photo in data['farm_images']['farm-one']))
        old['source'] = first+'#page=78'
        data['farm_images']['farm-one'] = [old]
        with patch('pipelines.synchronization.sync_racing_profiles.read_json',side_effect=lambda path, default: curated if path.name=='overrides.json' else catalog),patch('pipelines.synchronization.sync_racing_profiles.fetch',side_effect=fetch):
            collect_farm_images(data)
        self.assertIn(old,data['farm_images']['farm-one'])

    def test_official_club_logos_keep_source_artwork_and_require_the_named_brand(self):
        markup = '<header><svg id="brand" viewBox="0 0 100 20" xmlns="http://www.w3.org/2000/svg"><title>Darley Logo</title><path d="M0 0h10v10Z"/></svg><svg><title>Other</title></svg></header>'
        found = club_logo(markup, 'https://www.darley.co.jp/', '#brand', 'Darley')
        self.assertIn('viewBox="0 0 100 20"', found['svg'])
        self.assertIn('d="M0 0h10v10Z"', found['svg'])
        with self.assertRaises(ValueError): club_logo(markup, 'source', '#brand', 'Different club')
        with self.assertRaises(ValueError): club_logo(markup, 'source', 'svg', 'Darley')
        image = club_logo('<img alt="友駿ホースクラブ" src="img/logo.png">', 'https://www.yusyun-hc.co.jp/mobile/', 'img', '友駿ホースクラブ')
        self.assertEqual(image['url'], 'https://www.yusyun-hc.co.jp/mobile/img/logo.png')
        app = '<script type="application/ld+json">'+json.dumps({'@type':'SoftwareApplication','name':'DMM BANUSY','image':'https://example.com/icon.png','author':{'url':'https://banusy.dmm.com/'}})+'</script>'
        self.assertEqual(club_logo(app, 'store', 'script', 'DMM BANUSY', 'https://banusy.dmm.com/')['url'], 'https://example.com/icon.png')
        with self.assertRaises(ValueError): club_logo(app, 'store', 'script', 'DMM BANUSY', 'https://unrelated.example/')
        profile = '<script type="application/ld+json">'+json.dumps({
            '@type':'ProfilePage','mainEntity':{'name':'ウインレーシングクラブ公式',
            'url':'https://note.com/winracingclub','image':{'url':'https://example.com/win.jpg'}}})+'</script>'
        self.assertEqual(club_logo(profile, 'note', 'script', 'ウインレーシングクラブ公式',
                                  'https://note.com/winracingclub')['url'], 'https://example.com/win.jpg')
        with self.assertRaises(ValueError):
            club_logo(profile, 'note', 'script', 'ウインレーシングクラブ公式', 'https://note.com/other')

    def test_club_logo_source_failure_keeps_the_previous_accepted_image(self):
        from pipelines.synchronization.sync_racing_profiles import collect_club_logos
        previous = {'url':'/media/racing/clubs/example.svg','source':'https://club.example/'}
        data = {'club_logos':{'example':dict(previous)}}
        config = {'clubs':[{'id':'example','zh':'测试俱乐部','logo_source':{'url':'https://club.example/','selector':'header svg','title':'Example'}}]}
        with patch('pipelines.synchronization.sync_racing_profiles.read_json',return_value=config), patch('pipelines.synchronization.sync_racing_profiles.fetch',side_effect=OSError('unavailable')):
            collect_club_logos(data)
        self.assertEqual(data['club_logos']['example'],previous)
        self.assertIn('https://club.example/',data['club_logo_failures'])

    def test_farm_photos_keep_scenery_and_use_the_report_context_instead_of_migration_year(self):
        html = '<h1>2017年05月11日 東京プリンセス賞</h1><p>上水牧場</p><ul class="imageList">'
        for name, path in [('上水牧場の放牧地', 'pasture'), ('母マクシマール(14歳)', 'mare'), ('上水明さんと産駒', 'person'),
                           ('祝勝会の会場となった和牛専門店', 'restaurant'), ('厩舎の前でポーズを決める', 'horse'),
                           ('放牧地では穏やかに過ごしているという', 'horse-portrait')]:
            html += f'<li><a href="/archives/202103/{path}.jpg"><img src="/thumbnail.jpg"></a><span class="caption">{name}</span></li>'
        photos = farm_photos(html + '</ul>', 'https://uma-furusato.com/winner_info/89974.html', '上水牧場')
        self.assertEqual(len(photos), 1)
        self.assertEqual(photos[0]['type'], '放牧地')
        self.assertEqual(photos[0]['context_year'], '2017')
        self.assertTrue(photos[0]['url'].endswith('/archives/202103/pasture.jpg'))
        self.assertEqual(farm_photos(html, 'https://uma-furusato.com/winner_info/89974.html', '別の牧場'), [])

    def test_farm_photos_accept_facility_only_captions_without_accepting_horse_or_staff_portraits(self):
        cases=[('協和牧場','協和牧場繁殖分場～新冠町明和','牧场景观'),
               ('三石川上牧場','三石川上牧場','牧场景观'),
               ('レックススタッド','一般見学がはじまったレックススタッド','见学设施')]
        for name,caption,kind in cases:
            html=f'<p>{name}</p><ul class="imageList">'
            for label,path in [(caption,'facility'),(name+'のみなさん','staff'),
                               (name+'で繁殖生活を送っている馬','horse'),('別の牧場','other')]:
                html+=f'<li><a href="/archives/{path}.jpg"><img src="/thumb.jpg"></a><span class="caption">{label}</span></li>'
            photos=farm_photos(html+'</ul>','https://uma-furusato.com/news/example.html',name)
            self.assertEqual(len(photos),1)
            self.assertEqual(photos[0]['type'],kind)
            self.assertTrue(photos[0]['url'].endswith('/facility.jpg'))
            self.assertEqual(photos[0]['reported_caption'],caption)

    def test_official_farm_gallery_collects_only_the_verified_facility_scenes(self):
        source = 'https://shimokobe.info/contents/bokujo_annai/index.html'
        html = '<title>下河辺牧場</title><img src="img/b2.jpg"><img src="img/b1.JPG"><img src="img/b3.jpg"><img src="img/horse-portrait.jpg"><img src="../menuimg/home.png">'
        photos = farm_photos(html, source, '下河辺牧場')
        self.assertEqual([photo['type'] for photo in photos], ['入口', '放牧地', '场内景观'])
        self.assertTrue(all(photo['source'] == source and not photo['context_year'] for photo in photos))
        self.assertEqual(farm_photos(html, source, '別の牧場'), [])
        with self.assertRaises(ValueError): farm_photos('<title>下河辺牧場</title>', source, '下河辺牧場')

    def test_official_facility_photos_stay_with_the_named_facility(self):
        html = '<title>社台スタリオンステーション</title>'
        for name, image in [('社台スタリオンステーション', 'stud'), ('白老ファーム', 'other')]:
            html += f'<div class="outer"><div class="photo"><img src="data:image/png;base64,placeholder" data-src="/images/{image}.jpg"></div><div><h4 class="ttl">{name}</h4></div></div>'
        photos = farm_photos(html, 'https://shadai-ss.com/aboutus/', '社台スタリオンステーション')
        self.assertEqual(len(photos), 1)
        self.assertTrue(photos[0]['url'].endswith('/stud.jpg'))
        park = '<title>ノーザンホースパーク</title><div class="contents"><div class="mod-panel-img">'
        for alt in ['きゅう舎', 'ガーデン', 'ハッピー ポニーショー']:
            park += f'<img src="/img/{alt}.png" alt="{alt}">'
        photos = farm_photos(park+'</div></div>', 'https://www.northern-horsepark.jp/', 'ノーザンホースパーク')
        self.assertEqual([row['type'] for row in photos], ['厩舍', '花园'])

    def test_koiwai_history_keeps_the_lead_farm_photo_without_founder_portraits(self):
        source = 'https://www.koiwai.co.jp/history'
        base = 'https://www.koiwai.co.jp/wp-content/themes/koiwai_official/assets/img/history/'
        html = '<title>小岩井農場の歴史｜小岩井農牧株式会社</title><div class="p-top__wrap">'
        html += f'<img src="{base}history_top.png"></div><img src="{base}history_human01.png">'
        photos = farm_photos(html, source, '小岩井農場')
        self.assertEqual(len(photos), 1)
        self.assertEqual(photos[0]['type'], '历史牧场景观')
        self.assertEqual(photos[0]['context_year'], '')
        with self.assertRaises(ValueError): farm_photos(html.replace('history_top.png', 'history_human01.png'), source, '小岩井農場')

    def test_breeders_history_carries_year_only_within_the_introduction_table(self):
        source = 'https://www.breeders.co.jp/pages/28/detail=1/b_id=548/r_id=86#block548-86'
        html = '<div id="block548-86"><div class="record-title">ブリーダーズ・スタリオン・ステーション</div>'
        html += '<div class="text-title">ブリーダーズスタリオンに導入された種牡馬（過去20年）</div><table>'
        html += '<tr><td>2012年</td><td>新種牡馬</td><td>ナカヤマフェスタ</td></tr>'
        html += '<tr><td></td><td>新入厩馬</td><td>スペシャルウィーク、ダンスインザダーク</td></tr></table>'
        html += '<div class="text-title">施設概要</div><table><tr><td>敷地面積</td><td>12ヘクタール</td></tr></table></div>'
        history = breeders_station_history(html, source)
        self.assertEqual([entry['year'] for entry in history['entries']], [2012, 2012, 2012])
        self.assertEqual([entry['type'] for entry in history['entries']], ['stud_debut', 'arrival', 'arrival'])
        self.assertEqual(history['entries'][1]['name'], 'スペシャルウィーク')
        for changed in [html.replace('2012年', ''), html.replace('新入厩馬', '別の区分'),
                        html.replace('（過去20年）', '一覧')]:
            with self.assertRaises(ValueError): breeders_station_history(changed, source)

    def test_hayakita_hashimoto_scenery_uses_the_named_facility_and_its_address(self):
        source = 'https://z-stable.com/'
        html = '<title>Z-STABLE|橋本牧場 北海道勇払郡安平町</title><p>北海道勇払郡安平町早来守田６３</p>'
        html += '<img alt="風景" src="./img/top/top_gallery3.jpg"><img alt="風景" src="./img/top/top_gallery5.jpg">'
        html += '<img alt="馬" src="./img/top/horse.jpg">'
        photos = farm_photos(html, source, '橋本牧場')
        self.assertEqual(len(photos), 2)
        self.assertTrue(all(photo['url'].startswith(source+'img/top/top_gallery') for photo in photos))
        for changed in [html.replace('早来守田６３', '新冠町'), html.replace('top_gallery5.jpg', 'horse.jpg'), html.replace('alt="風景"', 'alt="馬"')]:
            with self.assertRaises(ValueError): farm_photos(changed, source, '橋本牧場')

    def test_breeders_station_images_stay_inside_the_facility_section(self):
        source = 'https://www.breeders.co.jp/pages/28/detail=1/b_id=548/r_id=86#block548-86'
        html = '<div id="block548-86"><div class="record-title">ブリーダーズ・スタリオン・ステーション</div>'
        html += '<div class="photo-swipe-box"><a class="media-link" href="/files/libs/752/original.JPG?v=1"><img src="/files/libs/752/p/original.JPG"></a>'
        html += '<a class="media-link" href="https://other.example/files/libs/752/other.JPG"><img></a></div></div>'
        html += '<div class="photo-swipe-box"><a class="media-link" href="/files/libs/790/horse.JPG"><img></a></div>'
        photos = farm_photos(html, source, 'ブリーダーズスタリオンステーション')
        self.assertEqual([p['url'] for p in photos], ['https://www.breeders.co.jp/files/libs/752/original.JPG?v=1'])
        self.assertEqual(photos[0]['context_year'], '')
        self.assertEqual(farm_photos(html, source, '別の牧場'), [])
        for changed in [html.replace('record-title', 'other-title'), html.replace('/files/libs/752/original.JPG?v=1', '/files/libs/752/p/scaled.JPG')]:
            with self.assertRaises(ValueError): farm_photos(changed, source, 'ブリーダーズスタリオンステーション')

    def test_east_stud_gallery_keeps_facility_scenes_and_excludes_horse_portraits(self):
        source = 'http://www.eaststud.com/'
        html = '<title>イーストスタッド | 株式会社ジャパンレースホースエージェンシー</title><div class="slider">'
        for name in ['10', '03', '07']:
            html += f'<div><img src="https://www.eaststud.com/wp/wp-content/uploads/2022/03/2022slide_{name}.jpg"></div>'
        html += '<div><img src="https://other.example/wp/wp-content/uploads/2022/03/2022slide_10.jpg"></div></div>'
        photos = farm_photos(html, source, 'イーストスタッド')
        self.assertEqual([row['type'] for row in photos], ['厩舍外观', '放牧地与厩舍'])
        self.assertTrue(all(row['source'] == source and not row['context_year'] for row in photos))
        self.assertEqual(farm_photos(html, source, '別の牧場'), [])
        with self.assertRaises(ValueError): farm_photos(html.replace('class="slider"', 'class="other"'), source, 'イーストスタッド')
        with self.assertRaises(ValueError): farm_photos(html.replace('2022slide_07.jpg', 'portrait.jpg'), source, 'イーストスタッド')

    def test_yushun_company_photo_uses_the_named_facility_section(self):
        source = 'https://www.yushun-company.com/company/'
        html = '<div class="entry-content"><img src="/wp-content/uploads/header.jpg"><h2>会社概要</h2>'
        html += '<img src="/wp-content/uploads/company.jpg"><h2>優駿スタリオンステーション概要</h2>'
        html += '<table><tr><th>設立</th><td>1989年9月</td></tr></table>'
        html += '<img src="https://foreign.example/wp-content/uploads/other.jpg">'
        html += '<img src="/wp/wp-content/uploads/2019/12/station.jpg"><h2>優駿メモリアルパーク</h2>'
        html += '<img src="/wp-content/uploads/park.jpg"></div>'
        photos = farm_photos(html, source, '優駿スタリオンステーション')
        self.assertEqual(len(photos), 1)
        self.assertTrue(photos[0]['url'].endswith('/station.jpg'))
        self.assertEqual(photos[0]['context_year'], '')
        self.assertEqual(photos[0]['source'], source)
        with self.assertRaises(ValueError):
            farm_photos(html.replace('ステーション概要', 'ステーション紹介'), source, '優駿スタリオンステーション')

    def test_american_museum_matches_full_names_and_person_roles(self):
        html = '<a href="/hall-of-fame/jockey/chris-j-mccarron">Chris J. McCarron</a><a href="/hall-of-fame/horse/mccarron">McCarron</a>'
        entries = museum_directory(html, 'https://www.racingmuseum.org/hall-of-fame')
        self.assertEqual(list(entries), [('jockey', 'chrisjmccarron')])
        self.assertNotIn(('trainer', 'chrisjmccarron'), entries)
        self.assertNotIn(('jockey', 'cmccarron'), entries)

    def test_american_museum_keeps_birthplace_and_career_years_without_person_earnings(self):
        def field(name, value):
            return f'<div class="row"><div>{name}</div><div><h4>{value}</h4></div></div>'
        html = '<h1>Randy P. Romero</h1>' + ''.join(field(k, v) for k, v in [
            ('Born', 'Dec. 22, 1957, Erath, Louisiana'), ('Inducted', '2010'), ('Career', '1973-1999'), ('Earnings', '$75,264,198')])
        profile = museum_person(html, 'https://www.racingmuseum.org/hall-of-fame/jockey/randy-p-romero', 'Randy P. Romero')
        self.assertEqual(profile['birthday'], '1957-12-22')
        self.assertEqual(profile['birthplace'], 'Erath, Louisiana')
        self.assertEqual(profile['career'], '1973-1999')
        self.assertNotIn('earnings', profile)
        self.assertEqual(museum_person(html.replace('Dec. 22', 'Dec, 22'), 'official-person', 'Randy P. Romero')['birthday'], '1957-12-22')
        with self.assertRaisesRegex(ValueError, 'full registered name'):
            museum_person(html, 'official-person', 'R. Romero')

    def test_overseas_hall_uses_the_official_horse_table_and_skips_ambiguous_names(self):
        html = '<table><tr><td>Name of Horse</td><td>Year of Induction</td></tr><tr><td>Bonecrusher</td><td>2010</td></tr></table>'
        roster = {'bonecrusher': {'en': 'Bonecrusher', 'cids': ['ellerslie_pride']}}
        found = new_zealand_hall(html, 'https://www.racinghalloffame.co.nz/horses/', roster)
        self.assertEqual(found['bonecrusher']['year'], 2010)
        roster['unrelated'] = {'en': 'Bonecrusher', 'cids': ['another_character']}
        self.assertEqual(new_zealand_hall(html, 'official-list', roster), {})
        with self.assertRaisesRegex(ValueError, 'columns'):
            new_zealand_hall(html.replace('Name of Horse', 'Name of Person'), 'official-list', roster)

    def test_british_hall_reads_horse_cards_and_deduplicates_year_filter_copies(self):
        source = 'https://horseracinghof.com/hall-of-famers/'
        card = ('<a class="big-card__inner" href="'+source+'dancing-brave/">'
                '<div class="big-card__pre-header">2022</div>'
                '<h2 class="big-card__header">Dancing Brave</h2>'
                '<div class="big-card__sub-header">Horse</div></a>')
        person = card.replace('Dancing Brave', 'Frankie Dettori').replace('>Horse<', '>Jockey<')
        historic = '<a href="/history/dancing-brave/">1986 Dancing Brave</a>'
        html = '<h1>Hall of Famers</h1>'+card*3+person+historic
        roster = {'dancing_brave': {'en': 'Dancing Brave', 'cids': ['dancing_brave']},
                  'person_name': {'en': 'Frankie Dettori', 'cids': ['test']},
                  'ancestor': {'en': 'Dancing Brave'}}
        result = british_hall(html, source, roster)
        self.assertEqual(list(result), ['dancing_brave'])
        self.assertEqual(result['dancing_brave']['year'], 2022)
        self.assertEqual(result['dancing_brave']['source'], source+'dancing-brave/')
        roster['duplicate'] = {'en': 'Dancing Brave', 'cids': ['other']}
        self.assertEqual(british_hall(html, source, roster), {})
        for changed in [html.replace('>Horse<', '>Jockey<'),
                        html.replace('>2022<', '>1986 champion<'),
                        html+card.replace('>2022<', '>2023<')]:
            with self.assertRaises(ValueError): british_hall(changed, source, {})

    def test_an_achievement_without_a_complete_race_keeps_its_career_evidence(self):
        record = {'id': '', 'date': '1985-12-26', 'place': '1', 'original_name': 'NZダービー',
                  'race': '新西兰德比', 'source_url': 'https://www.ahonoora.com/bonecrusher.html'}
        honor = achievements([record])[0]
        self.assertEqual(honor['races'], [])
        self.assertEqual(honor['sources'][0]['url'], record['source_url'])

    def test_complete_triple_links_keep_both_prep_races_after_event_alias_normalization(self):
        titles = ['報知杯フィリーズレビュー', '桜花賞', 'フローラステークス',
                  '優駿牝馬', 'ローズステークス', 'エリザベス女王杯']
        records = [{'id': str(index), 'date': '1986-04-01', 'place': '1', 'original_name': title}
                   for index, title in enumerate(titles)]
        records += [{**records[0], 'id': 'other-year', 'date': '1985-04-01'},
                    {**records[2], 'id': 'second-place', 'place': '2'}]
        self.assertEqual([row['id'] for row in ramonu_complete_triple(records)], list(map(str, range(6))))
        records[0]['original_name'] = '報知杯4歳牝馬特別'
        records[2]['original_name'] = 'サンケイスポーツ賞4歳牝馬特別'
        self.assertEqual(len(ramonu_complete_triple(records)), 6)

    def test_honor_backlinks_preserve_history_and_omit_overlapping_subsets(self):
        def honor(key, race_ids, category='achievement', title='牝马三冠', definition='组合定义'):
            return {'id': key, 'category': category, 'title': title, 'definition': definition,
                    'races': [{'id': race_id} for race_id in race_ids], 'years': [1986], 'featured': False}
        catalog = {'horses': {'h': {'id': 'h', 'zh': '测试马', 'honors': [
            honor('single', ['sakura']), honor('old', ['sakura', 'oaks', 'queen']),
            honor('modern', ['sakura2', 'oaks2', 'shuka'], definition='现代组合定义'),
            honor('repeat', ['sakura', 'sakura2'], title='连霸'),
            honor('award', ['sakura'], category='award'), honor('unknown', ['missing'])]}},
            'races': {key: {'event_id': event} for key, event in [
                ('sakura', 's'), ('oaks', 'o'), ('queen', 'q'), ('sakura2', 's'), ('oaks2', 'o'), ('shuka', 'a')]},
            'events': {key: {'zh': key} for key in ['s', 'o', 'q', 'a']}}
        connect_achievements(catalog)
        self.assertEqual([row['honor_id'] for row in catalog['races']['sakura']['achievements']], ['old', 'repeat'])
        self.assertEqual(catalog['races']['queen']['achievements'][0]['horse_id'], 'h')
        groups = catalog['events']['s']['combinations']
        self.assertEqual([{row['id'] for row in group['events']} for group in groups], [{'s', 'o', 'q'}, {'s', 'o', 'a'}])
        self.assertEqual([group['definition'] for group in groups], ['组合定义', '现代组合定义'])
        connect_achievements(catalog)
        self.assertEqual(len(catalog['events']['s']['combinations']), 2)
        self.assertEqual(len(catalog['races']['sakura']['achievements']), 2)

    def test_foreign_composite_honors_require_same_year_and_repeat_honors_require_consecutive_years(self):
        def row(day, name):
            return {'id': day, 'date': day, 'place': '1', 'original_name': name, 'race': name}
        records = [row('1999-06-06', '仏ダービー'), row('1999-06-27', '愛ダービー')]
        double = next(h for h in achievements(records) if h['title'] == '法爱德比双冠')
        self.assertEqual([race['id'] for race in double['races']], ['1999-06-06', '1999-06-27'])
        self.assertFalse(any(h['title'] == '法爱德比双冠' for h in achievements([records[0], row('2000-06-27', '愛ダービー')])))
        consecutive = achievements([row('2013-10-06', "QATAR PRIX DE L'ARC DE TRIOMPHE"), row('2014-10-05', '凱旋門賞')])
        self.assertEqual(next(h for h in consecutive if h['title'] == '凯旋门赏连霸')['years'], [2013, 2014])
        self.assertFalse(any(h['title'] == '凯旋门赏连霸' for h in achievements([row('2013-10-06', '凱旋門賞'), row('2015-10-04', '凱旋門賞')])))

    def test_annual_summary_separates_regions_currencies_and_missing_from_zero(self):
        def row(day, course, amount, currency='JPY', unit=10000, place='1'):
            return {'date':day,'course_id':course,'place':place,'earnings':amount,'earnings_currency':currency,'earnings_unit':unit}
        records = [row('2020-01-01','course-105',100), row('2020-02-01','course-105',50,place='2'),
                   row('2020-03-01','course-201',0,place='4'), row('2020-04-01','course-105',None,place='取消'),
                   row('2021-01-01','us',10.1,'USD',1), row('2021-02-01','us',20,'JPY',1,place='3'),
                   row('2022-01-01','us',10,'USD',1), row('2022-02-01','us',None,'USD',1)]
        records.append({**row('2020-05-01','course-105',None,place='中止'),'started':False})
        summary = career_summary(records, {'course-105':{'country':'日本'},'course-201':{'country':'日本'},'us':{'country':'美国'}})
        self.assertEqual([(year['year'],year['scope'],year['starts']) for year in summary], [
            ('2020','中央',2),('2020','地方',1),('2021','海外 · 美国',2),('2022','海外 · 美国',2)])
        self.assertEqual(summary[0]['earnings'], [{'currency':'JPY','amount':'1500000','unit':1}])
        self.assertEqual(summary[1]['earnings'], [{'currency':'JPY','amount':'0','unit':1}])
        self.assertEqual(summary[2]['earnings'], [{'currency':'JPY','amount':'20','unit':1},{'currency':'USD','amount':'10.1','unit':1}])
        self.assertEqual(summary[2]['thirds'], 1)
        self.assertEqual(summary[3]['earnings'], [])

    def test_family_honors_are_not_hidden_by_the_horses_own_repeat_wins(self):
        family = {'id':'family-1991','category':'achievement','scope':'family','races':[{'id':'spring91'}]}
        repeat = {'id':'repeat-1992','category':'achievement','races':[{'id':'spring91'},{'id':'spring92'}]}
        self.assertFalse(included_achievement(family,[family,repeat]))
        career = {**repeat,'id':'tenno-career-1990'}
        consecutive = {**repeat,'id':'tenno-consecutive-1990'}
        self.assertTrue(included_achievement(career,[career,consecutive]))
        self.assertFalse(included_achievement(consecutive,[career,consecutive]))

    def test_classic_titles_keep_unbeaten_at_the_time_and_exclude_cancelled_starts(self):
        def row(day, name, place='1'):
            return {'id': day, 'date': day, 'place': place, 'original_name': name, 'race': name}
        records = [row('1991-01-01', '新馬'), row('1991-04-01', '皐月賞'),
                   row('1991-04-20', 'オープン', '取消'), row('1991-05-01', '東京優駿'),
                   row('1992-01-01', '有馬記念', '2')]
        titles = {honor['title'] for honor in achievements(records, complete_career=True)}
        self.assertTrue({'皋月赏马', '不败德比马', '不败春季二冠'} <= titles)
        self.assertNotIn('不败德比马', {honor['title'] for honor in achievements(records)})
        records[0]['place'] = '2'
        titles = {honor['title'] for honor in achievements(records, complete_career=True)}
        self.assertTrue({'德比马', '春季二冠'} <= titles)
        self.assertNotIn('不败德比马', titles)

    def test_lifetime_pairs_keep_the_first_cross_year_completion_and_the_sprint_era(self):
        def row(day, name):
            return {'id': day, 'date': day, 'place': '1', 'original_name': name, 'race': name}
        records = [row('1989-10-01', '天皇賞(秋)'), row('1990-04-01', '天皇賞(春)'),
                   row('1991-04-01', '天皇賞(春)')]
        honors = achievements(records)
        career = next(honor for honor in honors if honor['id'].startswith('tenno-career-'))
        self.assertEqual(career['years'], [1989, 1990])
        self.assertEqual([race['id'] for race in career['races']], ['1989-10-01', '1990-04-01'])
        self.assertFalse(any(honor['id'].startswith('tenno-year-') for honor in honors))
        self.assertFalse(any(honor['id'].startswith('sprint-career-') for honor in achievements([
            row('1994-07-01', '高松宮杯'), row('1996-12-01', 'スプリンターズS')])))
        self.assertTrue(any(honor['id'].startswith('sprint-career-') for honor in achievements([
            row('1996-07-01', '高松宮記念'), row('1997-12-01', 'スプリンターズS')])))
        mile = achievements([row('2005-04-01', '桜花賞'), row('2005-05-01', 'NHKマイルカップ')])
        self.assertIn('三岁春季一哩二冠', [honor['title'] for honor in mile])

    def test_french_official_titles_share_existing_series_without_treating_a_trial_as_the_derby(self):
        self.assertEqual(race_name('QATAR PRIX DU JOCKEY CLUB'), '仏ダービー')
        self.assertEqual(race_name('Prix de Diane Longines'), '仏オークス')
        self.assertEqual(race_name('PRIX DU JOCKEY CLUB TRIAL'), 'PRIX DU JOCKEY CLUB TRIAL')

    def test_bilingual_fields_require_every_number_placing_weight_and_winner_time(self):
        left = {'date': '1995-04-13', 'distance': 2000, 'entrants': [
            {'number': 6, 'place': '1', 'weight': 56, 'time': '2:03.7', 'horse': {'name': 'ライブリマウント'}},
            {'number': 8, 'place': '2', 'weight': 56, 'time': '', 'horse': {'name': 'アマゾンオペラ'}}]}
        right = {**left, 'entrants': [{**row, 'horse': {'name': name}} for row, name in zip(left['entrants'], ['Lively Mount(JPN)', 'Amazon Opera(JPN)'])]}
        self.assertTrue(equivalent_result_rows(left, right))
        self.assertTrue(equivalent_result_rows({**left, 'entrants': [{**left['entrants'][0], 'time': 'R2.03.70'}, left['entrants'][1]]}, right))
        self.assertFalse(equivalent_result_rows(left, {**right, 'entrants': right['entrants'][:1]}))
        self.assertFalse(equivalent_result_rows(left, {**right, 'date': '1995-04-14'}))
        self.assertFalse(equivalent_result_rows(left, {**right, 'entrants': [{**right['entrants'][0], 'weight': 57}, right['entrants'][1]]}))
        self.assertFalse(equivalent_result_rows(left, {**right, 'entrants': [{**right['entrants'][0], 'time': '2:03.8'}, right['entrants'][1]]}))

    def test_exchange_descriptors_and_source_abbreviations_keep_the_same_series(self):
        self.assertEqual(race_name('クラスターC(中央交流)'), 'クラスターカップ')
        self.assertEqual(race_name('ダービーGP(中央交流)'), 'ダービーグランプリ')
        self.assertEqual(race_name('帝王賞(中央交流)'), '帝王賞')


class FrenchArchiveTests(unittest.TestCase):
    def test_native_career_prize_retains_reported_zero_and_euro_units(self):
        from pipelines.racing_pipeline.france_galop import native_career_earnings
        def prize(amount, year=2015):
            return native_career_earnings({'date':f'{year}-10-01', 'reported_earnings':amount})
        self.assertEqual(prize('285.500'), 285500)
        self.assertEqual(prize('12.345,50'), 12345.50)
        self.assertEqual(prize('0'), 0)
        for value in ('', '-', '12.34'):
            self.assertIsNone(prize(value))
        self.assertIsNone(prize('91.469', 2000))

    def test_retirement_announcement_matches_the_jockey_age_dates_and_named_photo(self):
        source = 'https://www.france-galop.com/en/node/123'
        html = '''<h1>Le jockey Jean Petit qui prend sa retraite ce jeudi 25 avril 2024</h1>
        <article class="article full"><section class="content"><div class="field--name-body">
        <p>A 51 ans, Jean Petit, le jockey termine sa carrière.</p>
        <p>Ce jeudi 25 avril 2024, sur l’hippodrome de La Teste, il monte sa dernière course.</p>
        <p>Il débute en course officielle à Rouen, le 5 mars 1989.</p>
        <p>Jockey professionnel depuis 1992</p><p>Photos example.com</p></div>
        <div class="field--name-field-image"><img alt="Jean Petit" src="/sites/default/files/person.jpg"></div>
        <aside><img alt="Other Jockey" src="/sites/default/files/other.jpg"></aside></section></article>'''
        profile = retired_jockey(html, source, 'Jean Petit', '1973-01-12')
        self.assertEqual((profile['first_ride'], profile['retired']), ('1989-03-05', '2024-04-25'))
        self.assertNotIn('license', profile)
        self.assertEqual(profile['image'], 'https://www.france-galop.com/sites/default/files/person.jpg')
        for changed in [html.replace('A 51 ans', 'A 50 ans'), html.replace('Ce jeudi 25 avril', 'Ce jeudi 24 avril'),
                        html.replace('le 5 mars 1989', 'le 5 mars 2030'), html.replace('alt="Jean Petit"', 'alt="Other Jockey"')]:
            with self.assertRaises(ValueError): retired_jockey(changed, source, 'Jean Petit', '1973-01-12')
        with self.assertRaises(ValueError): retired_jockey(html, source, 'Other Jockey', '1973-01-12')
        with self.assertRaises(ValueError): retired_jockey(html, source.replace('france-galop.com', 'example.com'), 'Jean Petit', '1973-01-12')

    def test_retirement_refresh_keeps_the_previous_profile_when_the_source_is_unavailable(self):
        from pipelines.synchronization.sync_racing_profiles import collect_french_retired_people
        source = 'https://www.france-galop.com/en/node/123'
        person = {'en': 'Jean Petit', 'roles': ['jockey'], 'facts': [['生日', '1973-01-12']], 'retirement_source': source}
        previous = {'en': 'Jean Petit', 'retired': '2024-04-25', 'image': 'old.jpg'}
        data = {'french_retired_people': {'person-test': previous.copy()}}
        with patch('pipelines.synchronization.sync_racing_profiles.read_json', return_value={'people': {'person-test': person}}), \
             patch('pipelines.synchronization.sync_racing_public_archive.public_pages', return_value={}):
            collect_french_retired_people(data)
        self.assertEqual(data['french_retired_people']['person-test'], previous)
        self.assertIn(source, data['french_person_failures'])

    url = 'https://www.france-galop.com/en/racing/detail/1987/P/RkduVGJZSUt4T3hrNVExZm9NWVI4dz09'
    expected = {'date': '1987-05-13', 'distance': 2000, 'field': 2, 'surface': '芝', 'track': 'ロンシャン', 'name': '一般競走'}

    def result_html(self, status='2'):
        headers = ['Place', 'Horse', '#', 'Sire/Dam', 'Margin', 'Colors', 'Owner', 'Trainer', 'Training Loc./Ctry',
                   'Jockey', 'Weight', 'Earnings', "Own'prem", "Breed'premium", 'Suppl.', 'Equipment(s)', 'Breeders']
        def row(place, name, amount):
            cells = [place, '<a href="/en/horse/'+name.replace(' ', '')+'">'+name+' USA M.PS. 3 A.</a>', '00',
                     "Par: VAL DE L'ORNE et PRINCESS MORVI (GRAUSTARK)", 'CTE (Corde:04)', '', '',
                     'SUC. F. BOUTIN', '60', 'MR ERIC SAINT-MARTIN', '58,5 kg', amount, '', '', '', '', '']
            return '<tr>'+''.join('<td>'+value+'</td>' for value in cells)+'</tr>'
        return '<h1>PRIX DE NANTERRE</h1><p>(P/ 286), — 13/05/1987 00h00, PARISLONGCHAMP Flat , 2.000 meters</p><table><tr>'+''.join('<th>'+header+'</th>' for header in headers)+'</tr>'+row('1', 'FIRST HORSE', '10.671')+row(status, 'PAY THE BUTLER', '')+'</table>'

    def test_complete_field_status_draw_and_historical_currency(self):
        race = french_result(self.result_html('TB'), self.url, self.expected)
        self.assertEqual(race['name'], 'PRIX DE NANTERRE')
        row = race['entrants'][1]
        self.assertEqual((row['place'], row['result_note'], row['number'], row['frame']), ('中止', '摔倒／落马中止', None, 4))
        self.assertEqual((row['weight'], row['jockey']['name'], row['trainer']), (58.5, 'ERIC SAINT-MARTIN', 'F. BOUTIN'))
        self.assertIsNone(race['entrants'][0]['earnings'])
        self.assertEqual(race['entrants'][0]['reported_earnings_basis'], 'source-converted')
        with self.assertRaisesRegex(ValueError, 'field disagrees'):
            french_result(self.result_html(), self.url, {**self.expected, 'field': 3})
        with self.assertRaisesRegex(ValueError, 'ranks'):
            french_result(self.result_html('3'), self.url, self.expected)

    def test_old_career_shared_placeholder_links_are_not_result_requests(self):
        def row(day):
            cells = ['<a href="/en/racing/detail/1975/P/placeholder">'+day+'</a>', 'PARISLONGCHAMP', '7', '1.400', 'P', 'GR.I', '', '62', '', '', '', '', '', '', '', '']
            return '<tr>'+''.join('<td>'+value+'</td>' for value in cells)+'</tr>'
        html = '<h1>NORTHERN TASTE CAN</h1><p>Born on 30/11/1970</p><p>By <a href="/en/horse/sire">NORTHERN DANCER</a> out of <a href="/en/horse/dam">LADY VICTORIA</a></p><table id="performances_cheval">'+row('26/10/1975')+row('17/10/1975')+'</table>'
        profile = french_career(html, 'https://www.france-galop.com/en/horse/northern')
        self.assertEqual(len(profile['records']), 2)
        self.assertTrue(all(not entry['result_available'] for entry in profile['records']))
        self.assertEqual(profile['records'][0]['track'], 'ロンシャン')

    def test_modern_native_earnings_and_withdrawal_do_not_change_runner_count(self):
        cells = ['NP', '<a href="/en/horse/withdrawn">WITHDRAWN</a>', '04', 'CERTIFICAT VETERINAIRE'] + [''] * 13
        withdrawal = '<tr>' + ''.join('<td>' + value + '</td>' for value in cells) + '</tr>'
        html = self.result_html().replace('1987', '2015').replace('2.000 meters',
            '2.000 meters Terrain BON 50.000 OFFICIAL RESULT : 2 Definite runners. 1 non runner. Time first horse : 2.27.23')
        html = html.replace('</table>', withdrawal + '</table>')
        race = french_result(html, self.url.replace('1987', '2015'), {**self.expected, 'date': '2015-05-13'})
        self.assertEqual((race['field'], len(race['entrants'])), (2, 3))
        self.assertEqual((race['surface'], race['condition']), ('芝', '良'))
        self.assertEqual((race['entrants'][0]['earnings'], race['entrants'][0]['earnings_currency']), (10671, 'EUR'))
        self.assertEqual(race['entrants'][0]['time'], '2:27.23')
        self.assertEqual(race['entrants'][-1]['result_note'], '凭兽医证明退赛')
        self.assertNotIn('born', race['entrants'][-1]['horse'])
        with self.assertRaisesRegex(ValueError, 'official runner count'):
            french_result(html.replace('2 Definite runners', '3 Definite runners'), self.url, {**self.expected, 'date': '2015-05-13'})

    def test_registration_search_and_both_parents_control_identity(self):
        html = '<a class="nom-cheval" href="/en/horse/right"><span>Horses - </span>SIRIUS SYMBOLI JPNPS M1982</a><a class="nom-cheval" href="/en/horse/wrong">Horses - SIRIUS SYMBOLI JPNPS M1992</a>'
        self.assertEqual(french_search(html, 'Sirius Symboli', 1982), ['https://www.france-galop.com/en/horse/right'])
        profile = {'name': 'SIRIUS SYMBOLI', 'born': 1982, 'parents': [{'name': 'MOGAMI'}, {'name': 'SWEET EPSOM'}]}
        original = {'en': 'Sirius Symboli', 'born': 1982}
        self.assertTrue(french_identity_matches(profile, original, ['Mogami', 'Sweet Epsom']))
        self.assertFalse(french_identity_matches(profile, original, ['Mogami', 'Another Mare']))


class JBISAncestorCollectionTests(unittest.TestCase):
    def test_linked_jbis_discovery_uses_only_pending_registered_cards(self):
        from pipelines.synchronization.sync_racing import linked_jbis_plan
        cards = {'0000000001': {'ja': 'Runner', 'en': '', 'facts': [['出生年份', '1983 年']],
                 'parents': [{'id': '0000000002'}, {'id': 'registered-dam'}],
                 'sources': [{'url': 'https://www.jbis.or.jp/horse/0000000001/'}]},
                 'registered-dam': {'en': 'Dam'}}
        catalog = {'cards': cards, 'card_aliases': {'registered-123': '0000000001',
                                                    'registered-999': '0000000001'}}
        with patch('pipelines.synchronization.sync_racing_netkeiba.entrant_profile_plan', return_value={'123': {'name': 'Runner'}}):
            plan = linked_jbis_plan({'horses': {}}, {}, {}, catalog)
            self.assertEqual(set(plan), {'0000000001'})
            self.assertEqual(plan['0000000001']['registered'], '123')
            catalog['card_aliases']['registered-dam'] = '0000000003'
            self.assertEqual(linked_jbis_plan({'horses': {}}, {}, {}, catalog)['0000000001']['parents'][1]['id'], '0000000003')
            del catalog['card_aliases']['registered-dam']
            self.assertEqual(linked_jbis_plan({'horses': {'saved': {'id': '0000000001'}}}, {}, {}, catalog), {})
            self.assertEqual(linked_jbis_plan({'horses': {}}, {}, {}, catalog, {'999'}), {})
            direct = {'cards': {'registered-123': cards['0000000001'], 'registered-dam': cards['registered-dam']},
                      'card_aliases': {}}
            self.assertEqual(set(linked_jbis_plan({'horses': {}}, {}, {}, direct)), {'0000000001'})
            direct['cards']['registered-123'] = {**cards['0000000001'], 'sources': [
                {'url': 'https://www.jbis.or.jp/horse/0000000001/'},
                {'url': 'https://www.jbis.or.jp/horse/0000000009/'}]}
            self.assertEqual(linked_jbis_plan({'horses': {}}, {}, {}, direct), {})
            conflict = {'cards': {'0000000001': direct['cards']['registered-123']},
                        'card_aliases': {'registered-123': '0000000001'}}
            self.assertEqual(linked_jbis_plan({'horses': {}}, {}, {}, conflict), {})

    def test_linked_jbis_requires_matching_year_and_ordered_parent_identity(self):
        from copy import deepcopy
        from pipelines.synchronization.sync_racing import validate_linked_jbis
        expected = {'url': 'https://www.jbis.or.jp/horse/0000000001/', 'name': 'Runner',
                    'names': ['Runner', ''], 'birthday': '1983 年',
                    'parents': [{'id': '0000000002', 'names': ['Sire']},
                                {'id': 'registered-dam', 'names': ['Dam']}]}
        profile = {'id': '0000000001', 'name': 'Runner(USA)', 'profile': {'生年月日': '1983年'},
                   'pedigree': [{'name': 'Sire', 'url': 'https://www.jbis.or.jp/horse/0000000002/'}, {}, {},
                                {'name': 'Dam(USA)', 'url': 'https://www.jbis.or.jp/horse/0000000003/'}]}
        validate_linked_jbis(profile, expected)
        with self.assertRaisesRegex(ValueError, 'birthday'):
            validate_linked_jbis({**profile, 'profile': {'生年月日': '1984年'}}, expected)
        wrong_parent = deepcopy(profile)
        wrong_parent['pedigree'][0]['url'] = 'https://www.jbis.or.jp/horse/0000000009/'
        with self.assertRaisesRegex(ValueError, 'parent pair'):
            validate_linked_jbis(wrong_parent, expected)
        wrong_parent = deepcopy(profile)
        wrong_parent['pedigree'][3]['name'] = 'Another Dam'
        with self.assertRaisesRegex(ValueError, 'parent pair'):
            validate_linked_jbis(wrong_parent, expected)

    @staticmethod
    def url(identity):
        return 'https://www.jbis.or.jp/horse/'+str(identity).zfill(10)+'/'

    def profile(self, identity):
        # The remaining four entries belong to the displayed grandparent row;
        # discovery follows the two direct-parent positions, not all six URLs.
        return {'id': str(identity).zfill(10), 'name': 'Horse '+str(identity),
                'profile': {'生年月日': '1980.01.01'}, 'profile_links': {}, 'source_url': self.url(identity),
                'pedigree': [{'name': 'Horse '+str(parent), 'url': self.url(parent)}
                             for parent in [identity*2, 900, 901, identity*2+1, 902, 903]]}

    def test_fixed_roots_merge_explicit_jbis_links_across_accepted_result_sources(self):
        from pipelines.synchronization.sync_racing import ancestor_roots
        original = {'one': {'cids': ['one'], 'jbis': self.url(1)},
                    'other': {'cids': ['other'], 'jbis': self.url(2)},
                    'legacy': {'jbis': self.url(3)}}
        def race(identity):
            return {'entrants': [{'prototype_id': 'one', 'horse': {'url': self.url(1)}},
                                 {'horse': {'name': 'Runner', 'url': self.url(identity)}},
                                 {'registered_id': '0000000042', 'horse': {'url': 'https://db.netkeiba.com/horse/0000000042/'}},
                                 {'horse': {'name': 'No URL', 'id': '0000000043'}},
                                 {'horse': {'url': '/horse/0000000044/'}}]}
        corpus = {'horses': {'old-ancestor': self.profile(31)}, 'races': {'raw': race(11)},
                  'jra_races': {'jra': race(12)}, 'netkeiba_races': {'net': race(13)}}
        roots = ancestor_roots(original, corpus, {'races': {'regional': race(14)}},
                               {'races': {'archive': race(15)}, 'supplemental_races': {'supplement': race(16)}},
                               {'races': {'curated': race(17)}}, ['one'])
        self.assertEqual(set(roots), {str(i).zfill(10) for i in [1, 11, 12, 13, 14, 15, 16, 17]})
        self.assertEqual(ancestor_roots(original, corpus, horse_ids=['missing']), {})
        self.assertEqual(ancestor_roots(original, corpus, horse_ids=()), {})
        # A selected provider row can identify the same full field whose other
        # accepted source supplies the actual JBIS link; neither overwrites it.
        paired = {'netkeiba_races': {'same': {'entrants': [{'prototype_id': 'one'}]}},
                  'jra_races': {'same': {'entrants': [{'horse': {'url': self.url(21)}}]}}}
        self.assertIn(str(21).zfill(10), ancestor_roots(original, paired, horse_ids=['one']))
        linked = {'jra_horses': {'one': {'id': '1999000001'}},
                  'jra_races': {'registered': {'entrants': [{'registered_id': '1999000001', 'horse': {'url': self.url(22)}}]}},
                  'records': {'one': [{'race_id': 'career'}]},
                  'races': {'career': {'entrants': [{'horse': {'url': self.url(23)}}]}}}
        self.assertEqual(set(ancestor_roots(original, linked, horse_ids=['one'])),
                         {str(i).zfill(10) for i in [1, 22, 23]})

    def test_three_generations_are_bounded_across_runs_and_existing_profiles_are_not_requested(self):
        from pipelines.synchronization.sync_racing import ancestor_roots, ancestor_profile_plan
        original = {'one': {'cids': ['one'], 'jbis': self.url(1)}}
        corpus = {'horses': {'existing-'+str(i): self.profile(i) for i in range(1, 8)}}
        roots = ancestor_roots(original, corpus)
        plan = ancestor_profile_plan(roots, corpus)
        self.assertEqual(set(plan), {str(i).zfill(10) for i in range(8, 16)})
        self.assertEqual({row['depth'] for row in plan.values()}, {3})
        corpus['horses'].update({str(i).zfill(10): self.profile(i) for i in range(8, 16)})
        self.assertEqual(ancestor_roots(original, corpus), roots)
        self.assertEqual(ancestor_profile_plan(roots, corpus), {})
        self.assertFalse(any(str(i).zfill(10) in plan for i in range(16, 32)))

    def test_missing_roots_and_cycles_remain_finite_without_guessing_parent_ids(self):
        from pipelines.synchronization.sync_racing import ancestor_roots, ancestor_profile_plan
        roots = ancestor_roots({'one': {'cids': ['one'], 'jbis': self.url(1)}}, {})
        self.assertEqual(ancestor_profile_plan(roots, {})[str(1).zfill(10)]['depth'], 0)
        first, second = self.profile(1), self.profile(2)
        first['pedigree'][3]['url'] = ''
        second['pedigree'][0]['url'] = self.url(1)
        second['pedigree'][3]['url'] = 'https://db.netkeiba.com/horse/0000000005/'
        self.assertEqual(ancestor_profile_plan(roots, {'horses': {'one': first, 'two': second}}), {})

    def test_incremental_batches_reuse_horse_collection_and_never_seed_saved_ancestors(self):
        from pipelines.synchronization.sync_racing import collect_ancestor_profiles
        original = {'one': {'cids': ['one'], 'jbis': self.url(1)}}
        corpus = {'horses': {'prototype': self.profile(1)}}
        calls = []
        def accepted(kind, urls, raw, workers):
            calls.append((kind, set(urls), workers))
            raw['horses'].update({key: self.profile(int(key)) for key in urls})
        with patch('pipelines.synchronization.sync_racing.collect', side_effect=accepted):
            collect_ancestor_profiles(original, corpus, {}, {}, {}, limit=4, workers=8)
            self.assertEqual(sum(len(call[1]) for call in calls), 4)
            self.assertEqual(set(corpus['horses']), {'prototype', *(str(i).zfill(10) for i in range(2, 6))})
            collect_ancestor_profiles(original, corpus, {}, {}, {})
        self.assertEqual({(kind, workers) for kind, _, workers in calls}, {('horses', 3)})
        self.assertEqual({int(raw['id']) for raw in corpus['horses'].values()}, set(range(1, 16)))
        self.assertEqual(len(corpus['horses']), 15)
        many = {str(i): {'cids': [str(i)], 'jbis': self.url(i)} for i in range(100, 190)}
        with patch('pipelines.synchronization.sync_racing.collect') as collect:
            collect_ancestor_profiles(many, {}, {}, {}, {})
        self.assertEqual(collect.call_count, 1)
        self.assertEqual(len(collect.call_args.args[1]), 80)

    def test_failed_root_is_kept_pending_and_not_retried_within_the_same_batch(self):
        from pipelines.synchronization.sync_racing import collect_ancestor_profiles, ancestor_profile_plan, ancestor_roots
        original = {'one': {'cids': ['one'], 'jbis': self.url(1)}}
        corpus = {'horses': {}}
        with patch('pipelines.synchronization.sync_racing.collect') as collect:
            collect_ancestor_profiles(original, corpus, {}, {}, {})
        self.assertEqual(collect.call_count, 1)
        self.assertEqual(len(ancestor_profile_plan(ancestor_roots(original, corpus), corpus)), 1)

    def test_new_ancestor_requests_precede_previous_failures_without_losing_retries(self):
        from pipelines.synchronization.sync_racing import ancestor_roots, ancestor_profile_plan
        original = {'one': {'cids': ['one'], 'jbis': self.url(1)}}
        failed = str(2).zfill(10); fresh = str(3).zfill(10)
        corpus = {'horses': {'root': self.profile(1)}, 'failures': {'horses:'+failed: {'error': '403'}}}
        roots = ancestor_roots(original, corpus)
        self.assertEqual(list(ancestor_profile_plan(roots, corpus)), [fresh, failed])
        corpus['horses'][fresh] = {**self.profile(3), 'pedigree': []}
        self.assertEqual(list(ancestor_profile_plan(roots, corpus)), [failed])

    def test_existing_parent_profile_reuses_the_shared_child_jbis_identity(self):
        from pipelines.racing_pipeline.sources import shared_pedigree_ids
        nodes = {'child': {'parents': {'sire': 'father', 'dam': 'mother'}},
                 'father': {'ja': 'Horse 2'}, 'mother': {'ja': 'Horse 3'}}
        originals = {'child': {'jbis': self.url(1)}}
        profiles = {'child': self.profile(1)}
        before = shared_pedigree_ids(originals, nodes, lambda key: key, profiles)
        profiles['new-parent'] = self.profile(2)
        after = shared_pedigree_ids(originals, nodes, lambda key: key, profiles)
        self.assertEqual(before, after)
        self.assertEqual(after['father'], str(2).zfill(10))

    def test_ancestor_mode_wiring_preserves_normal_limit_and_plan_is_read_only(self):
        import pipelines.synchronization.sync_racing as collector
        from tempfile import TemporaryDirectory
        from pathlib import Path
        from types import SimpleNamespace
        with TemporaryDirectory() as directory:
            root = Path(directory); data = root/'data'; (data/'sources/racing').mkdir(parents=True); (data/'sources/horses').mkdir(parents=True)
            (data/'sources/horses/horses-details.js').write_text('window.HORSES_DETAIL = '+json.dumps({
                'one': {'cids': ['one'], 'jbis': self.url(1)},
                'two': {'cids': ['two'], 'jbis': self.url(2)}})+';', encoding='utf-8')
            args = SimpleNamespace(horse=None, limit=0, workers=3, profiles_only=False, records_only=False,
                                   ancestors_only=True, plan=True)
            with patch.object(collector, 'ROOT', root), patch.object(collector, 'DATA', data/'sources/racing'), \
                 patch.object(collector, 'collect') as collect, patch.object(collector, 'write') as write, \
                 patch('builtins.print'):
                collector.collect_catalog(args)
                collect.assert_not_called(); write.assert_not_called()
            with patch.object(collector, 'ROOT', root), patch.object(collector, 'DATA', data/'sources/racing'), \
                 patch.object(collector, 'collect') as collect, patch.object(collector, 'collect_ancestor_profiles') as ancestors, \
                 patch.object(collector, 'collect_linked_jbis') as linked:
                args.plan = False
                collector.collect_catalog(args)
                self.assertEqual(ancestors.call_args.kwargs['limit'], 80)
                collect.assert_not_called()
                args.limit = 7
                collector.collect_catalog(args)
                self.assertEqual(ancestors.call_args.kwargs['limit'], 7)
                args.ancestors_only = False; args.limit = 1
                collector.collect_catalog(args)
                self.assertEqual(set(collect.call_args_list[0].args[1]), {'one'})
                self.assertEqual(ancestors.call_args.kwargs['horse_ids'], ('one',))
                self.assertNotIn('limit', ancestors.call_args.kwargs)
                linked.assert_not_called()
                args.limit = 0
                collector.collect_catalog(args)
                self.assertEqual(linked.call_args.args[-1], 80)
                linked.reset_mock()
                args.horse = ['one']
                collector.collect_catalog(args)
                linked.assert_not_called()
                args.horse = None; args.profiles_only = True
                collector.collect_catalog(args)
                linked.assert_not_called()
                args.profiles_only = False; args.records_only = True
                collector.collect_catalog(args)
                linked.assert_not_called()
        with patch('sys.argv', ['sync_racing.py', '--ancestors-only', '--plan']), \
             patch.object(collector, 'collect_catalog') as catalog, patch.object(collector, 'update_lock') as lock:
            collector.main()
            catalog.assert_called_once(); lock.assert_not_called()


class JBISProfileIdentityTests(unittest.TestCase):
    hid = '0000321274'
    registered = '1997110161'

    def fixture(self):
        native = {'生年月日': '1997.04.09', '性別': '牡', '毛色': '鹿毛'}
        pedigree = [{'name': name, 'url': 'https://www.jbis.or.jp/horse/'+identity+'/'} for name, identity in [
            ('Green Dancer(USA)', '0000335293'), ('Nijinsky(CAN)', '0000333996'), ('Green Valley(FR)', '0000389590'),
            ('Warranty Applied(USA)', '0000409944'), ('Monteverdi(IRE)', '0000340670'), ('Implied Warranty(USA)', '0000409943')]]
        raw = {'id': self.hid, 'name': 'エイシンプレストン(USA)', 'profile': native, 'pedigree': pedigree,
               'source_url': 'https://www.jbis.or.jp/horse/'+self.hid+'/'}
        profile = {'生年月日': '1997年4月9日', '父': 'Green Dancer', '母': 'Warranty Applied'}
        return raw, profile

    def test_nonprototype_identity_requires_name_full_birthday_and_ordered_parent_pair(self):
        from copy import deepcopy
        from pipelines.racing_pipeline.build import jbis_profile_registrations
        raw, profile = self.fixture()
        identities = {profile_identity('エイシンプレストン', profile): {self.registered}}
        self.assertEqual(jbis_profile_registrations({'entrant': raw}, identities, {}), {self.registered: self.hid})
        for field, value in [('name', '別の馬'), ('birthday', '1997年'), ('birthday', '1997.04.10'),
                             ('birthday', '1997.02.30'), ('sire', 'Different Sire'), ('dam', ''), ('swap', '')]:
            changed = deepcopy(raw)
            if field == 'name': changed['name'] = value
            elif field == 'birthday': changed['profile']['生年月日'] = value
            elif field == 'swap': changed['pedigree'][0], changed['pedigree'][3] = changed['pedigree'][3], changed['pedigree'][0]
            else: changed['pedigree'][0 if field == 'sire' else 3]['name'] = value
            self.assertEqual(jbis_profile_registrations({'entrant': changed}, identities, {}), {}, field)
        wrong_url = {**raw, 'source_url': 'https://db.netkeiba.com/horse/'+self.registered+'/'}
        self.assertEqual(jbis_profile_registrations({'entrant': wrong_url}, identities, {}), {})

    def test_bidirectional_uniqueness_preserves_conflicting_mappings_and_prototypes(self):
        from pipelines.racing_pipeline.build import jbis_profile_registrations
        raw, profile = self.fixture(); identity = profile_identity('エイシンプレストン', profile)
        identities = {identity: {self.registered}}
        for established, protected in [({self.registered: 'different-jbis'}, ()),
                                       ({'another-registration': self.hid}, ()), ({}, [self.registered])]:
            self.assertEqual(jbis_profile_registrations({'entrant': raw}, identities, established, protected), {})
        self.assertEqual(jbis_profile_registrations({'entrant': raw}, identities,
                         {self.registered: 'registered-'+self.registered}), {self.registered: self.hid})
        self.assertEqual(jbis_profile_registrations({'entrant': raw}, {identity: {self.registered, 'other'}}, {}), {})
        other = {**raw, 'id': '0000000002', 'source_url': 'https://www.jbis.or.jp/horse/0000000002/'}
        self.assertEqual(jbis_profile_registrations({'one': raw, 'two': other}, identities, {}), {})
        different = profile_identity('エイシンプレストン', {**profile, '母': 'Different Dam'})
        self.assertEqual(jbis_profile_registrations({'entrant': raw}, {**identities, different: {self.registered}}, {}), {})
        conflicting = {**raw, 'profile': {**raw['profile'], '生年月日': '1997.04.10'}}
        self.assertEqual(jbis_profile_registrations({'one': raw, 'two': conflicting}, identities, {}), {})

    def test_compiler_reuses_jbis_card_parents_alias_and_approved_chinese_source(self):
        from pipelines.racing_pipeline import build as compiler
        raw, profile = self.fixture()
        net = {'id': self.registered, 'name': 'エイシンプレストン', 'en': 'Eishin Preston', 'profile': profile,
               'source_url': 'https://db.sp.netkeiba.com/horse/'+self.registered+'/', 'parents': [
                   {'role': '父', 'name': 'Green Dancer', 'id': '000a001353', 'source_url': 'https://db.sp.netkeiba.com/horse/000a001353/'},
                   {'role': '母', 'name': 'Warranty Applied', 'id': '000a00ad6b', 'source_url': 'https://db.sp.netkeiba.com/horse/000a00ad6b/'}]}
        jra = {**net, 'source_url': 'https://www.jra.go.jp/JRADB/accessU.html?CNAME=registered-profile'}
        corpus = {'horses': {self.hid: raw}, 'netkeiba_entrants': {self.registered: net}, 'jra_entrants': {self.registered: jra}}
        source = 'https://zh.wikipedia.org/wiki/%E6%A6%AE%E9%80%B2%E5%AF%B6%E8%B9%84'
        alias = {'ja': net['name'], 'birthday': '1997-04-09', 'zh': '榮進寶蹄', 'source': source}
        data = {'source-records.json': corpus, 'historical-sources.json': {'name_aliases': {'registered-'+self.registered: alias}}}
        written = {}
        with patch.object(compiler, 'read_json', side_effect=lambda path, default: data.get(path.name, default)), \
             patch.object(compiler, 'read_window', side_effect=lambda path: {} if path.name=='horses-details.js' else []), \
             patch.object(compiler, 'write_text', side_effect=lambda path, value: written.update({path.name: value})), \
             patch('builtins.print'):
            compiler.build()
        catalog = json.loads(written['catalog.json'])
        cards = json.loads(written[catalog['cards_file']])['items']
        card = cards[self.hid]
        self.assertNotIn('registered-'+self.registered, cards)
        self.assertEqual(catalog['card_aliases']['registered-'+self.registered], self.hid)
        self.assertEqual(catalog['card_aliases']['registered-000a00ad6b'], '0000409944')
        self.assertEqual([parent['id'] for parent in card['parents']], ['0000335293', '0000409944'])
        self.assertEqual(card['zh'], '荣进宝蹄')
        self.assertIn({'label': '马名资料', 'url': source}, card['sources'])
        self.assertEqual({entry['url'] for entry in card['sources']} - {source},
                         {raw['source_url'], net['source_url'], jra['source_url']})
        self.assertEqual(catalog['horses'], {})
        self.assertIs(source_display_alias(raw['name'], ['registered-'+self.registered], {'registered-'+self.registered: alias}), alias)
        self.assertIsNone(source_display_alias('別の馬', ['registered-'+self.registered], {'registered-'+self.registered: alias}))


class ResultMaintenanceTests(unittest.TestCase):
    def test_source_refresh_keeps_sourced_nonstarter_and_existing_card_identity(self):
        race = {'entrants': [{'source_horse_id': 'new-position-4', 'number': 1,
                              'horse': {'name': 'T O Password'}, 'place': '4'}]}
        updates = {'new-position-4': {'expected_name': 'T O Password', 'source_horse_id': 'old-card'}}
        excluded = {'number': 6, 'place': '取消', 'horse': {'name': 'Magnitude'},
                    'place_source': 'https://www.jra.go.jp/keiba/overseas/race/2026bc/classic/kaiko.html'}
        for _ in range(2): apply_entrant_updates(race, updates, [excluded])
        self.assertEqual([row['source_horse_id'] for row in race['entrants'][:1]], ['old-card'])
        self.assertEqual([row['number'] for row in race['entrants']], [1, 6])
        race['entrants'][1]['horse']['name'] = 'changed in build'
        self.assertEqual(excluded['horse']['name'], 'Magnitude')
        apply_entrant_updates(race, {}, [{**excluded, 'number': 7, 'place': '1'}])
        self.assertEqual(len(race['entrants']), 2)
        empty = {}
        apply_entrant_updates(empty, {}, [excluded])
        self.assertEqual(empty, {})


class GermanArchiveTests(unittest.TestCase):
    def test_entrant_override_requires_expected_name_when_present(self):
        rows = [{'source_horse_id':'position-2','horse':{'name':'Crazy'},'earnings':None},
                {'source_horse_id':'position-3','horse':{'name':'Daun'},'earnings':None},
                {'source_horse_id':'legacy','horse':{'name':'Other'},'earnings':None}]
        updates = {'position-2':{'expected_name':'Daun','earnings':66000},
                   'position-3':{'expected_name':'Crazy','earnings':33000},
                   'legacy':{'earnings':123}}
        apply_entrant_updates({'entrants':rows}, updates)
        self.assertEqual([row['earnings'] for row in rows], [None, None, 123])
        rows[0]['horse']['name']='Daun'
        apply_entrant_updates({'entrants':rows}, updates)
        self.assertEqual(rows[0]['earnings'],66000)
        self.assertNotIn('expected_name',rows[0])
    day = '1987-09-06'
    url = 'https://www.deutscher-galopp.de/gr/renntage/rennen.php?id=1116719&d=19870906&s=R'
    html = '''<h3><div class="header-left-container"><span class="uppercase racetrack">Baden-Baden</span><span class="racetitle">Grosser Preis von Baden ...</span><span class="startzeit">06.09.1987</span></div>
    <div>Gruppe I 2.400 m</div></h3><table id="ergebnis"><thead><tr>''' + ''.join('<th>'+x+'</th>' for x in
        ['Pl.', 'Name', 'Nr.', 'Box', 'Abstand', 'Gewinn', 'Besitzer', 'Trainer', 'Reiter', 'Gew.', 'Quote']) + '''</tr></thead><tbody><tr>
        <td>1.</td><td><a href="/gr/pferd/1302044/"><span title="Abstammung: v.Vitiges (FR) - Castle Moon (GB)&lt;br&gt;Geschlecht: Hengst&lt;br&gt;Alter: 4 Jahre">Moon Madness (GB)</span></a></td>
        <td></td><td></td><td></td><td>80.000 DM</td><td>owner</td><td></td><td>J.A.Reid</td><td>60,0 kg</td><td></td></tr></tbody></table>'''

    def test_native_currency_and_blank_trainer_preserve_column_positions(self):
        expected = {'date': self.day, 'field': 1, 'distance': 2400, 'name': 'バーデン大賞', 'track': 'バーデンバーデン', 'surface': '芝'}
        race = galopp_result(self.html, self.url, expected)
        self.assertEqual(race['source_course'], 'Baden-Baden')
        row = race['entrants'][0]
        self.assertEqual((row['trainer'], row['jockey']['name'], row['weight']), ('', 'J.A.Reid', 60))
        self.assertEqual((row['earnings'], row['earnings_currency'], row['earnings_unit']), (80000, 'DEM', 1))
        self.assertEqual((row['horse']['born'], row['sire']['name'], row['dam']['name']), (1983, 'Vitiges', 'Castle Moon'))
        self.assertIsNone(row['number'])
        self.assertTrue(name_forms('ヴィティージ Vitiges').intersection(name_forms(row['sire']['name'])))
        with self.assertRaisesRegex(ValueError, 'stated field'):
            galopp_result(self.html, self.url, {**expected, 'field': 2})
        with self.assertRaisesRegex(ValueError, 'racecourse'):
            galopp_result(self.html.replace('<span class="uppercase racetrack">Baden-Baden</span>', ''), self.url, expected)
        converted = galopp_result(self.html.replace('80.000 DM', '40.903 €'), self.url, expected)['entrants'][0]
        self.assertIsNone(converted['earnings'])

    def test_calendar_only_uses_completed_results_on_the_requested_day(self):
        link = '<a class="rennenOuter" href="/gr/renntage/rennen.php?id=1116719&amp;d=19870906&amp;s=R"><span class="number">5</span>2.400 m 6 Starter</a>'
        self.assertEqual(galopp_calendar(link, self.day)[0], {'url': self.url, 'number': 5, 'distance': 2400, 'field': 6})
        self.assertEqual(galopp_calendar(link.replace('s=R', 's=S'), self.day), [])
        self.assertEqual(galopp_calendar(link, '1987-09-07'), [])

    def test_new_prototype_discovers_each_raw_calendar_without_history_or_catalog(self):
        original = {'new': {'cids': ['character'], 'en': 'Moon Madness', 'born': 1983}}
        row = {'date': '1987.09.06', 'track': 'バーデンバーデン', 'name': 'バーデン大賞',
               'distance': 2400, 'surface': '芝', 'place': '1', 'field': 6, 'record_source': 'raw-career'}
        overrides = {'courses': {'course-バーデンバーデン': {'country': '德国'}}}
        for corpus in [{'records': {'new': [row]}}, {'netkeiba_records': {'new': [row]}},
                       {'jra_horses': {'new': {'records': [row]}}}]:
            with self.subTest(source=next(iter(corpus))):
                plan = galopp_pending(original, {}, overrides, {}, corpus)
                self.assertEqual(len(plan), 1)
                self.assertEqual((plan[0][0], plan[0][1]['date'], plan[0][1]['source_url']),
                                 ('new', self.day, 'raw-career'))
        self.assertEqual(row['date'], '1987.09.06')
        for change in [{'track': 'ロンシャン'}, {'date': '1982-09-06'}, {'field': None},
                       {'field': 2.5}, {'distance': None}, {'place': '取消'}]:
            self.assertEqual(galopp_pending(original, {}, overrides, {}, {'records': {'new': [{**row, **change}]}}), [])

    def test_explicit_german_country_markers_discover_new_course_without_catalog(self):
        original = {'new': {'cids': ['character']}}
        row = {'date': self.day, 'name': '海外競走', 'distance': 2400, 'surface': '芝',
               'place': '1', 'field': 6, 'source_url': 'raw-career'}
        for marker in ['独', '独国', 'ドイツ', '德国', '德國', 'Germany', 'GER']:
            plan = galopp_pending(original, {}, {}, {}, {'records': {'new': [{**row, 'track': marker}]}})
            self.assertEqual(len(plan), 1, marker)
            self.assertEqual(plan[0][1]['track'], marker)
        plan = galopp_pending(original, {}, {}, {}, {'records': {'new': [{**row, 'track': '', 'country': '德国'}]}})
        self.assertEqual(len(plan), 1)
        self.assertEqual(plan[0][1]['track'], '')
        for marker in ['仏', '法国', 'France', 'GB', '海外', '不明']:
            self.assertEqual(galopp_pending(original, {}, {}, {}, {'records': {'new': [{**row, 'track': marker}]}}), [])

    def test_raw_calendar_priority_keeps_whole_rows_and_scoped_corrections(self):
        original = {'new': {'cids': ['character']}}
        row = {'date': self.day, 'track': 'バーデンバーデン', 'name': 'バーデン大賞',
               'distance': 2400, 'surface': '芝', 'place': '1', 'field': 6, 'source_url': 'jbis-career'}
        historical = {**row, 'source_url': 'archive-career', 'weight': 60, 'field': 7}
        history = {'careers': {'new': {'source_url': 'archive-career', 'records': [historical]}}}
        overrides = {'courses': {'course-バーデンバーデン': {'country': '德国'}}}
        corpus = {'records': {'new': [row, dict(row)]}, 'netkeiba_records': {'new': [{**row, 'field': 8}]}}
        plan = galopp_pending(original, history, overrides, {}, corpus)
        self.assertEqual(len(plan), 1)
        self.assertEqual(plan[0][1]['field'], 6)
        self.assertEqual(plan[0][1]['source_url'], 'jbis-career')
        self.assertNotIn('weight', plan[0][1])
        corrected = {**historical, 'date': '1987-09-07'}
        history['careers']['new']['records'] = [corrected]
        overrides['horses'] = {'new': {'career_updates': {'1987-09-07': {'date': self.day, 'source': 'dated-correction'}}}}
        plan = galopp_pending(original, history, overrides, {}, {})
        self.assertEqual((plan[0][1]['date'], plan[0][1]['reported_date'], plan[0][1]['source_url']),
                         (self.day, '1987-09-07', 'dated-correction'))
        self.assertEqual(corrected['date'], '1987-09-07')

    def test_raw_results_cover_new_prototype_and_normalize_japan_dated_summary(self):
        original = {'new': {'cids': ['character'], 'netkeiba': 'https://db.sp.netkeiba.com/horse/1983100001/'}}
        row = {'date': self.day, 'track': 'バーデンバーデン', 'name': 'バーデン大賞', 'grade': 'GI',
               'distance': 2400, 'surface': '芝', 'place': '1', 'field': 6, 'source_url': 'local-career', 'race_id': 'existing'}
        full = {'id': 'existing', 'date': self.day, 'entrants': [
            {'place': '1', 'registered_id': '1983100001', 'horse': {'url': ''}}]}
        overrides = {'courses': {'course-バーデンバーデン': {'country': '德国'}}, 'races': {'existing': full}}
        history = {'careers': {'new': {'records': [row]}}}
        member = {**row, 'date': '1987-09-07', 'source_url': 'member-race', 'race_id': '', 'source_race_id': '1987GER00001'}
        jra = {**row, 'date': '1987-09-07', 'source_url': '', 'race_id': '', 'record_source': 'https://www.jra.go.jp/career'}
        corpus = {'netkeiba_records': {'new': [member]}, 'jra_horses': {'new': {'records': [jra]}}}
        self.assertEqual(galopp_pending(original, history, overrides, {}, corpus), [])

    def test_new_raw_prototype_collects_result_with_its_registered_parent_pair(self):
        from types import SimpleNamespace
        from pipelines.synchronization.sync_racing_galopp import collect
        from pipelines.racing_pipeline.build import selected_race_course
        original = {'new': {'cids': ['character'], 'ja': 'ムーンマッドネス', 'en': 'Moon Madness',
                            'born': 1983, 'jbis': 'https://www.jbis.or.jp/horse/0000000001/'}}
        row = {'date': self.day, 'track': 'バーデンバーデン', 'name': 'バーデン大賞',
               'distance': 2400, 'surface': '芝', 'place': '1', 'field': 1, 'source_url': 'raw-career'}
        corpus = {'records': {'new': [row]}, 'horses': {'new': {'pedigree': [
            {'name': 'Vitiges'}, {'name': 'Phaeton'}, {'name': 'Vale'}, {'name': 'Castle Moon'}]}}}
        overrides = {'courses': {'course-バーデンバーデン': {'country': '德国', 'en': 'Baden-Baden'}}}
        calendar = '<a class="rennenOuter" href="'+self.url+'"><span class="number">5</span>2.400 m 1 Starter</a>'
        def collect_once(track, courses, official='Baden-Baden', country=''):
            history = {}
            raw = {**corpus, 'records': {'new': [{**row, 'track': track, 'country': country}]}}
            def read(path, default):
                return {'source-records.json': raw, 'historical-sources.json': history,
                        'overrides.json': {'courses': courses}}.get(path.name, default)
            with patch('pipelines.synchronization.sync_racing_galopp.read_window', return_value=original), \
                 patch('pipelines.synchronization.sync_racing_galopp.read_json', side_effect=read), \
                 patch('pipelines.synchronization.sync_racing_galopp.fetch', side_effect=[calendar, self.html.replace('Baden-Baden', official)]), \
                 patch('pipelines.synchronization.sync_racing_galopp.write_text'):
                collect(SimpleNamespace(plan=False, limit=12))
            return history
        history = collect_once(row['track'], overrides['courses'])
        race = next(iter(history['supplemental_races'].values()))
        self.assertEqual(race['entrants'][0]['prototype_id'], 'new')
        self.assertEqual(race['entrants'][0]['horse']['url'], original['new']['jbis'])
        self.assertNotIn('careers', history)
        generic = collect_once('独', overrides['courses'])
        self.assertEqual(next(iter(generic['supplemental_races'].values()))['course'], 'バーデンバーデン')
        self.assertEqual(race['additional_sources'][0]['label'], '生涯与出赛核对')
        for courses in [{}, {'course-other': {'country': '德国', 'en': 'Köln'}}]:
            new_city = next(iter(collect_once('独', courses, 'Dortmund')['supplemental_races'].values()))
            self.assertEqual((new_city['course'], new_city['source_course'], new_city['reported_course']),
                             ('独・Dortmund', 'Dortmund', '独'))
            self.assertEqual(selected_race_course('', '独', new_city['course']), '独・Dortmund')
        explicit = collect_once('Dortmund', {}, 'Dortmund', '德国')
        self.assertEqual(next(iter(explicit['supplemental_races'].values()))['course'], '独・Dortmund')
        self.assertFalse(collect_once('Köln', {}, 'Dortmund', '德国').get('supplemental_races'))
        ambiguous = {**overrides['courses'], 'course-other': {'country': '德国', 'aliases': ['Baden-Baden']}}
        self.assertFalse(collect_once('独', ambiguous).get('supplemental_races'))
        wrong_course = {**overrides['courses'], 'course-ケルン': {'country': '德国', 'aliases': ['Köln']}}
        self.assertFalse(collect_once('ケルン', wrong_course).get('supplemental_races'))
        self.assertEqual(selected_race_course('人工会场', '独', '独・Dortmund'), '人工会场')
        self.assertEqual(selected_race_course('', 'バーデンバーデン', '独・Dortmund'), 'バーデンバーデン')
        for marker in ['独', '独国', 'ドイツ', '德国', '德國', 'Germany', 'GER']:
            self.assertEqual(selected_race_course('', marker, '独・Dortmund'), '独・Dortmund')
        self.assertEqual(selected_race_course('', '独', '独'), '独')
        # Two incomplete profiles never become an invented complete parent pair.
        self.assertEqual(galopp_parent_pairs('new', {}, {}, {'jra_horses': {'new': {'profile': {'父': 'Vitiges'}}}}), [])


class PublishedPrizeTests(unittest.TestCase):
    def test_jra_base_and_additional_prizes_keep_their_units_and_nature(self):
        html='''<div class="prize_unit"><div class="cell cap">本賞金<span>（万円）</span></div><ol><li><span class="cap">1着</span><span class="num">11,200</span></li></ol></div>
        <div class="prize_unit"><div class="cell cap">付加賞<span>（万円）</span></div><ol><li><span class="cap">1着</span><span class="num">4,329.5</span></li></ol></div>'''
        rows=published_prizes(html,'jra')
        self.assertEqual([(r['kind'],r['unit'],r['amounts'][0]['amount']) for r in rows],[('base',10000,11200),('additional',10000,4329.5)])

    def test_nar_and_jbis_published_amounts_do_not_become_horse_earnings(self):
        for markup in ['<li>賞金　1着60,000,000円　2着21,000,000円</li>',
                       '<main><p>本賞金 1着：60,000,000円 2着：21,000,000円</p></main>']:
            rows=published_prizes(markup,'source')
            self.assertEqual(rows[0]['currency'],'JPY')
            self.assertEqual(rows[0]['unit'],1)
            self.assertEqual(rows[0]['amounts'][1],{'place':2,'amount':21000000})
            self.assertNotIn('earnings',rows[0])

    def test_currency_is_explicit_and_english_edition_is_supported(self):
        self.assertEqual(published_prizes('<main><p>Prizes 1st:10,000</p></main>','source'),[])
        rows=published_prizes('<main><p>Prizes 1st:10,000,000JPY 2nd:4,000,000JPY</p></main>','source')
        self.assertEqual(rows[0]['amounts'][1]['amount'],4000000)


class PersonCollectionTests(unittest.TestCase):
    def test_abbreviations_only_request_a_profile_for_a_known_person(self):
        url='https://www.keiba.go.jp/KeibaWeb/DataRoom/RiderMark?k_riderLicenseNo=60412'
        unrelated='https://www.keiba.go.jp/KeibaWeb/DataRoom/RiderMark?k_riderLicenseNo=99999'
        regional={'races':{'race':{'entrants':[{'jockey':{'name':'内田博 （JRA）','url':url}},
            {'jockey':{'name':'別人','url':unrelated}}]}}}
        catalog={'people':{'known':{'ja':'内田 博幸','roles':['jockey']}}}
        self.assertEqual(nar_person_urls(regional,catalog),{url})
        self.assertEqual(nar_person_urls(regional,catalog,True),{url,unrelated})

    def test_affiliation_is_not_part_of_the_rider_name(self):
        self.assertEqual(person_name('酒井学 （ＪＲＡ）'),'酒井学')
        self.assertEqual(person_name('Yutaka Take'),'Yutaka Take')
        self.assertEqual(person_name('☆ 古川 吉洋'),'古川 吉洋')
        self.assertEqual(person_name('▲ 酒井学 （ＪＲＡ）'),'酒井学')
from pipelines.racing_pipeline.sources import shared_pedigree_ids, maternal_pedigree_edges, profile_identity


class NameCollectionTests(unittest.TestCase):
    def _registered_parent_name_fixture(self):
        child = {'id':'1994101651', 'name':'ファストフレンド', 'source_url':'https://db.sp.netkeiba.com/horse/1994101651/',
                 'profile':{'生年月日':'1994年5月12日', '父':'アイネスフウジン', '母':'ザラストワード'},
                 'parents':[{'role':'父', 'id':'000a012345', 'name':'アイネスフウジン', 'source_url':'https://db.sp.netkeiba.com/horse/000a012345/'},
                            {'role':'母', 'id':'0000123456', 'name':'ザラストワード', 'source_url':'https://db.sp.netkeiba.com/horse/0000123456/'}]}
        sire = {'id':'000a012345', 'name':'アイネスフウジン', 'en':'Ines Fujin', 'profile':{},
                'source_url':'https://db.netkeiba.com/horse/000a012345/'}
        dam = {'id':'0000123456', 'name':'ザラストワード', 'en':'The Last Word', 'profile':{},
               'source_url':'https://en.netkeiba.com/db/horse/0000123456/'}
        corpus = {'netkeiba_entrants':{row['id']:row for row in [child, sire, dam]}}
        headers = ['日文馬名', '英文馬名', '中文馬名', '原產地', '代表地區', '性別', '毛色', '父', '母', '外祖父(母父)', '出生年份']
        values = ['ファストフレンド', 'Fast Friend', '忠心好友', '日本', '日本', '雌', '栗', 'Ines Fujin', 'The Last Word', 'Northern Taste', '1994.5.12']
        html = '<table><tr>' + ''.join('<td>'+v+'</td>' for v in headers) + '</tr><tr>' + ''.join('<td>'+v+'</td>' for v in values) + '</tr></table>'
        return corpus, html

    def _collect_registered_parent_names(self, corpus, html):
        import pipelines.synchronization.sync_racing_names as collector
        data = {}
        def read(path, default):
            if path.name == 'source-records.json': return corpus
            if path == collector.DESTINATION: return data
            return default
        with patch.object(collector, 'read_json', side_effect=read), patch.object(collector, 'read_window', return_value={}), \
             patch.object(collector, 'collect_jbis_people'), patch.object(collector, 'collect_hkjc_names'), \
             patch.object(collector, 'fetch', return_value=html), patch.object(collector, 'write_text') as write:
            collector.collect(table_only=True)
        self.assertEqual(write.call_count, 1)
        return data['name_aliases']

    def test_translation_collection_uses_registered_parents_own_bilingual_names(self):
        corpus, html = self._registered_parent_name_fixture()
        aliases = self._collect_registered_parent_names(corpus, html)
        match = aliases['registered-1994101651']
        self.assertEqual(match['zh'], '忠心好友')
        self.assertEqual((match['sire'], match['dam']), ('アイネスフウジン', 'ザラストワード'))
        self.assertIn('Ines Fujin', match['sire_aliases'])
        self.assertIn('The Last Word', match['dam_aliases'])
        self.assertEqual(match['birthday'], '1994-05-12')
        self.assertEqual(match['identity_source'], corpus['netkeiba_entrants']['1994101651']['source_url'])
        self.assertEqual(match['source'], 'https://www.wpstud.com/Translation/Horse/HorseList.html')

    def test_translation_parent_aliases_reject_wrong_ids_providers_and_parent_pairs(self):
        for case in ['wrong-id', 'cross-provider', 'wrong-sire', 'wrong-dam', 'year-only']:
            with self.subTest(case=case):
                corpus, html = self._registered_parent_name_fixture()
                child = corpus['netkeiba_entrants']['1994101651']
                if case == 'wrong-id': child['parents'][0]['id'] = '000a999999'
                if case == 'cross-provider':
                    corpus['netkeiba_entrants']['0000123456']['source_url'] = 'https://www.jbis.or.jp/horse/0000123456/'
                if case == 'wrong-sire': html = html.replace('Ines Fujin', 'Different Sire')
                if case == 'wrong-dam': html = html.replace('The Last Word', 'Different Dam')
                if case == 'year-only': child['profile']['生年月日'] = '1994年'
                self.assertEqual(self._collect_registered_parent_names(corpus, html), {})

    def test_jra_priority_keeps_verified_netkeiba_parent_aliases_only(self):
        for case in ['accepted', 'birthday-conflict', 'parent-conflict', 'unrelated-jra-number', 'wrong-netkeiba-id']:
            with self.subTest(case=case):
                corpus, html = self._registered_parent_name_fixture()
                child = corpus['netkeiba_entrants']['1994101651']
                source = 'https://www.jra.go.jp/JRADB/accessU.html?CNAME=pw01dud101994101651/00'
                primary = {'id':child['id'], 'name':child['name'], 'profile':dict(child['profile']), 'source_url':source}
                corpus['jra_entrants'] = {child['id']:primary}
                child['profile'].update({'父':'Ines Fujin', '母':'The Last Word'})
                for parent, name in zip(child['parents'], ['Ines Fujin', 'The Last Word']): parent['name'] = name
                if case == 'birthday-conflict': child['profile']['生年月日'] = '1994年5月13日'
                if case == 'parent-conflict': primary['profile']['父'] = '別の父'
                if case == 'unrelated-jra-number': primary['source_url'] = 'https://www.jra.go.jp/JRADB/accessU.html?number=1994101651'
                if case == 'wrong-netkeiba-id': child['id'] = '1994101652'
                aliases = self._collect_registered_parent_names(corpus, html)
                if case == 'accepted':
                    match = aliases['registered-1994101651']
                    self.assertEqual(match['zh'], '忠心好友')
                    self.assertEqual((match['sire'], match['dam']), ('アイネスフウジン', 'ザラストワード'))
                    self.assertEqual(match['identity_source'], source)
                    self.assertIn('Ines Fujin', match['sire_aliases'])
                    self.assertIn('The Last Word', match['dam_aliases'])
                else:
                    self.assertEqual(aliases, {})

    def test_translation_table_requires_full_date_and_both_parent_names(self):
        headers = ['日文馬名', '英文馬名', '中文馬名', '原產地', '代表地區', '性別', '毛色', '父', '母', '外祖父(母父)', '出生年份']
        values = ['ファストフレンド', 'Fast Friend', '忠心好友', '日本', '日本', '雌', '栗',
                  'アイネスフウジン Ines Fujin', 'ザラストワード', 'Northern Taste', '1994.5.12']
        html = '<table><tr>' + ''.join('<td>'+v+'</td>' for v in headers) + '</tr><tr>' + ''.join('<td>'+v+'</td>' for v in values) + '</tr></table>'
        candidate = {'ja': values[0], 'birthday': '1994-05-12', 'sire': 'アイネスフウジン', 'dam': 'ザラストワード', 'profile_source': 'official-registration'}
        aliases = {}
        self.assertEqual(collect_table_names({'horse': candidate}, aliases, set(), html), 1)
        self.assertEqual(aliases['horse']['zh'], '忠心好友')
        self.assertEqual(aliases['horse']['identity_source'], 'official-registration')
        self.assertEqual(collect_table_names({'horse': candidate}, {}, set(), html.replace('アイネスフウジン Ines Fujin', 'アイネスフウジン(JPN) Ines Fujin')), 1)
        self.assertEqual(collect_table_names({'horse': {**candidate, 'ja': 'フアストフレンド'}}, {}, set(), html), 1)
        conflicting = html.replace('</table>', '<tr>' + ''.join('<td>'+v+'</td>' for v in [*values[:2], '另一译名', *values[3:]]) + '</tr></table>')
        self.assertEqual(collect_table_names({'horse': candidate}, {}, set(), conflicting), 0)
        for changed in [{'birthday': '1994'}, {'birthday': '1994-05-13'}, {'sire': '別の父'}, {'dam': ''}]:
            self.assertEqual(collect_table_names({'horse': {**candidate, **changed}}, {}, set(), html), 0)
        self.assertEqual(collect_table_names({'horse': candidate}, {}, {candidate['ja'].casefold()}, html), 0)
        aliases = {'horse': {'zh': '本站核定名'}}
        self.assertEqual(collect_table_names({'horse': candidate}, aliases, set(), html), 0)
        self.assertEqual(aliases['horse']['zh'], '本站核定名')

    def test_source_failure_preserves_matches_and_does_not_cache_failed_names(self):
        import json
        import tempfile
        from pathlib import Path
        from unittest.mock import patch
        import pipelines.synchronization.sync_racing_names as collector
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder);destination=root/'data/sources/racing/historical-sources.json';checks=root/'data/auto_update/checks.json'
            destination.parent.mkdir(parents=True)
            horses={str(i):{'name':'テスト'+str(i),'profile':{'生年月日':'2000年1月2日'},'source_url':'https://example.test/'+str(i)} for i in range(41)}
            corpus={'jra_entrants':horses}
            def read(path, default):
                return corpus if path.name=='source-records.json' else default
            accepted={'names':{collector.normalized('テスト0')},'birthday':'2000-01-02','zh':'测试马','source':'https://example.test/zh','identity_source':'https://example.test/ja'}
            with patch.object(collector,'ROOT',root),patch.object(collector,'DESTINATION',destination),patch.object(collector,'CHECKS',checks),patch.object(collector,'read_json',side_effect=read),patch.object(collector,'read_window',return_value={}),patch.object(collector,'collect_table_names',return_value=0),patch.object(collector,'chinese_names',side_effect=[[accepted],RuntimeError('429')]):
                with self.assertRaisesRegex(RuntimeError,'lookup incomplete'):
                    collector.collect(41)
            self.assertIn('registered-0',json.loads(destination.read_text())['name_aliases'])
            self.assertEqual(len(json.loads(checks.read_text())),39)

    def test_approved_names_and_verified_aliases_do_not_use_collection_slots(self):
        candidates={key:{'ja':name,'birthday':'2000-01-02'} for key,name in [('a','既定名'),('b','照合済'),('c','新馬')]}
        approved=approved_names({}, {'nodes':[{'ja':'既定名','zh':'既定中文名'}]}, {})
        aliases={'b':{**candidates['b'],'zh':'已核对名'}}
        self.assertEqual(list(pending_names(candidates,aliases,{},approved,date(2026,10,15))),['新馬'])

    def test_unmatched_cache_expires_and_identity_changes_are_rechecked(self):
        candidates={'a':{'ja':'未訳馬','birthday':'2000-01-02'}}
        checks={'a':{**candidates['a'],'checked_at':'2026-10-01'}}
        self.assertEqual(pending_names(candidates,{},checks,set(),date(2026,10,15)),{})
        self.assertTrue(pending_names(candidates,{},checks,set(),date(2026,11,1)))
        self.assertTrue(pending_names(candidates,{},checks,set(),date(2026,10,15),True))
        candidates['a']['birthday']='2001-01-02'
        self.assertTrue(pending_names(candidates,{},checks,set(),date(2026,10,15)))

    def test_birth_year_disambiguation_is_not_part_of_the_display_name(self):
        self.assertEqual(display_name('飛箭 (2000年)'), '飛箭')
        self.assertEqual(display_name('高級玩意 (馬)'), '高級玩意')
        self.assertEqual(display_name('一匹馬'), '一匹馬')


class PedigreeIdentityTests(unittest.TestCase):
    def test_sourced_parent_resolves_an_unlinked_name_without_merging_homonyms(self):
        from pipelines.racing_pipeline.build import apply_parent_link_corrections
        nodes = {
            'child': {'ja': 'Crystal Ocean', 'born': 2014, 'parent_references': ['Sea the Stars', 'Crystal Star']},
            'dam': {'id': 'dam', 'ja': 'Crystal Star', 'profile': {'生年月日': '2000年', '性別': '牝'},
                    'source_url': 'https://media.coolmore.com/pedigree.pdf'},
            'homonym': {'ja': 'Crystal Star', 'profile': {'生年月日': '1994年', '性別': '牡'}},
        }
        change = {'name': 'Crystal Ocean', 'born': 2014, 'role': '母', 'reported_parent': '',
                  'reported_name': 'Other Star', 'source': 'https://media.coolmore.com/pedigree.pdf',
                  'parent': {'id': 'dam'}}
        edges = {}
        apply_parent_link_corrections(nodes, edges, {'child': change})
        self.assertNotIn('child', edges)
        change['reported_name'] = 'Crystal Star'
        apply_parent_link_corrections(nodes, edges, {'child': change})
        self.assertEqual(edges['child'], ['', 'dam'])
        self.assertEqual(nodes['homonym']['profile']['性別'], '牡')

    def test_parent_sex_rejects_impossible_roles_but_allows_a_later_gelding_as_sire(self):
        from pipelines.racing_pipeline.netkeiba import parent_sex_matches_role
        from pipelines.racing_pipeline.build import remove_anachronistic_parent_links
        mare = {'profile': {'性別': '牝'}}
        gelding = {'profile': {'性別': 'セ'}}
        self.assertFalse(parent_sex_matches_role(mare, '父'))
        self.assertFalse(parent_sex_matches_role(gelding, '母'))
        self.assertTrue(parent_sex_matches_role(gelding, '父'))
        self.assertTrue(parent_sex_matches_role({}, '母'))
        nodes = {'child': {'zh': '子代'}, 'mare': {**mare, 'zh': '同名母马'},
                 'gelding': {**gelding, 'zh': '同名阉马'}}
        edges = {'child': ['mare', 'gelding']}
        self.assertEqual(remove_anachronistic_parent_links(nodes, edges), [('child', 'mare'), ('child', 'gelding')])
        self.assertEqual(edges['child'], ['', ''])
        self.assertEqual(nodes['child']['parent_names'], ['同名母马', '同名阉马'])

    def test_sourced_parent_correction_keeps_the_modern_homonym_separate(self):
        from copy import deepcopy
        from pipelines.racing_pipeline.build import apply_parent_link_corrections
        nodes = {
            'child': {'ja': 'リスキイミス', 'profile': {'生年月日': '1969年'}},
            'modern': {'ja': 'Stipulate', 'profile': {'生年月日': '2009-03-19'}},
        }
        old = {'id': 'nztr-46528', 'ja': 'Stipulate', 'profile': {'生年月日': '1957-09-01'},
               'source_url': 'https://loveracing.nz/Breeding/46528/Stipulate-NZ-1957.aspx'}
        change = {'name': 'リスキイミス', 'born': 1969, 'role': '父', 'reported_parent': 'modern',
                  'source': 'https://www.jbis.or.jp/horse/0000076609/pedigree/', 'parent': old}
        for update in [{'name': '別馬'}, {'born': 1970}, {'reported_parent': 'other'}]:
            trial = deepcopy(nodes); edges = {'child': ['modern', '']}
            apply_parent_link_corrections(trial, edges, {'child': {**change, **update}})
            self.assertEqual(edges['child'], ['modern', ''])
            self.assertNotIn(old['id'], trial)
        edges = {'child': ['modern', '']}
        apply_parent_link_corrections(nodes, edges, {'child': change})
        self.assertEqual(edges['child'], ['nztr-46528', ''])
        self.assertIn(change['source'], nodes['child']['source_urls'])
        self.assertEqual(nodes['modern']['profile']['生年月日'], '2009-03-19')
        self.assertEqual(nodes['nztr-46528']['profile']['生年月日'], '1957-09-01')

    def test_impossible_parent_identity_is_removed_without_losing_its_reported_name(self):
        from pipelines.racing_pipeline.build import remove_anachronistic_parent_links
        nodes = {
            'child': {'zh': '危险小姐', 'profile': {'生年月日': '1969年'}},
            'future': {'zh': '规定', 'profile': {'生年月日': '2009-03-19'}},
            'old': {'zh': '母亲', 'profile': {'生年月日': '1940年'}},
            'unknown': {'zh': '待核亲本'},
            'same_year': {'zh': '同年亲本', 'profile': {'生年月日': '1969年'}},
            'other_child': {'zh': '另一子代', 'profile': {'生年月日': '1969年'}},
        }
        edges = {'child': ['future', 'old'], 'old': ['unknown', ''], 'other_child': ['', 'same_year']}
        self.assertEqual(remove_anachronistic_parent_links(nodes, edges), [('child', 'future'), ('other_child', 'same_year')])
        self.assertEqual(edges['child'], ['', 'old'])
        self.assertEqual(nodes['child']['parent_names'], ['规定'])
        self.assertEqual(edges['old'], ['unknown', ''])
        self.assertEqual(edges['other_child'], ['', ''])
        self.assertEqual(nodes['future']['profile']['生年月日'], '2009-03-19')

    def test_relation_paths_preserve_node_identities_and_parent_direction(self):
        from pipelines.racing_pipeline.build import relation_path_details
        nodes = {'horse': {'zh': '参赛马'}, 'sire': {'zh': '共同父亲'},
                 'dam': {'zh': '共同母亲'}, 'prototype': {'zh': '原型马'}}
        edges = {'horse': ['sire', 'dam'], 'prototype': ['sire', 'dam']}
        prototypes = {'prototype': 'prototype-key'}
        result = relation_path_details(['horse', 'dam', 'prototype'], nodes, edges, prototypes)
        self.assertEqual(result['path_nodes'], [
            {'id': 'horse', 'zh': '参赛马', 'prototype_id': ''},
            {'id': 'dam', 'zh': '共同母亲', 'prototype_id': ''},
            {'id': 'prototype', 'zh': '原型马', 'prototype_id': 'prototype-key'},
        ])
        self.assertEqual(result['path_edges'], [
            {'direction': 'parent', 'parent_role': 'dam'},
            {'direction': 'child', 'parent_role': 'dam'},
        ])
        result = relation_path_details(['horse', 'sire'], nodes, edges, prototypes)
        self.assertEqual(result['path_edges'], [{'direction': 'parent', 'parent_role': 'sire'}])

    def test_relation_path_does_not_guess_missing_or_ambiguous_links(self):
        from pipelines.racing_pipeline.build import relation_path_details
        nodes = {'child': {'zh': '同名'}, 'parent': {'zh': '同名'}}
        result = relation_path_details(['child', 'missing'], nodes, {}, {'missing': 'other'})
        self.assertEqual(result['path_nodes'][1], {'id': '', 'zh': 'missing', 'prototype_id': ''})
        self.assertEqual(result['path_edges'], [{'direction': '', 'parent_role': ''}])
        result = relation_path_details(['child', 'parent'], nodes,
                                       {'child': ['parent', 'parent']}, {})
        self.assertEqual(result['path_edges'], [{'direction': 'parent', 'parent_role': ''}])
        result = relation_path_details(['child', 'parent'], nodes,
                                       {'child': ['parent'], 'parent': ['child']}, {})
        self.assertEqual(result['path_edges'], [{'direction': '', 'parent_role': ''}])

    def test_pedigree_page_is_not_each_ancestors_own_jbis_profile(self):
        from pipelines.racing_pipeline.sources import horse_profile_identity
        from pipelines.racing_pipeline.netkeiba import horse_key
        source='https://www.jbis.or.jp/horse/0000336090/pedigree/'
        nodes={key:{'metadata_source_url':source} for key in
               ['majestic_light','majestic_prince','irradiate','gay_hostess','ribot','high_voltage']}
        nodes['majestic_light']['profile_url']='https://www.jbis.or.jp/horse/0000336090/'
        nodes['high_voltage']['profile_url']='https://db.netkeiba.com/horse/000a00766f/'
        nodes['ribot']['profile_url']='https://db.netkeiba.com/horse/000a000fdf/'
        self.assertEqual(shared_pedigree_ids({},nodes,lambda key:key,{}),{'majestic_light':'0000336090'})
        self.assertEqual(horse_profile_identity(source),'')
        self.assertEqual(horse_profile_identity(nodes['majestic_light']['profile_url']),'0000336090')
        self.assertEqual(horse_profile_identity('https://www.jbis.or.jp/horse/0000336090/'),'0000336090')
        self.assertEqual(horse_profile_identity('https://www.jbis.or.jp/horse/0000336090'),'0000336090')
        self.assertEqual(horse_profile_identity('/horse/0000336090/'),'')
        self.assertEqual(horse_profile_identity('https://db.netkeiba.com/horse/000a00766f/'),'')
        self.assertEqual(horse_key('https://db.netkeiba.com/horse/000a00766f/'),'000a00766f')
        resolved={key:horse_identity(node.get('profile_url',''))
                  or ('registered-'+horse_key(node['profile_url']) if horse_key(node.get('profile_url','')) else 'pedigree-'+key)
                  for key,node in nodes.items()}
        self.assertEqual(len(set(resolved.values())),6)
        self.assertEqual(resolved['ribot'],'registered-000a000fdf')
        self.assertEqual(resolved['high_voltage'],'registered-000a00766f')
        source='https://www.jbis.or.jp/horse/0000388621/'
        root={'one':{'ja':'Fun Fair','born':1940,'metadata_source_url':source},
              'two':{'ja':'Cora Deans','born':1932,'metadata_source_url':source}}
        self.assertEqual(shared_pedigree_ids({},root,lambda key:key,{}),{})
        raw={'id':'0000388621','name':'Fun Fair','source_url':source,'profile':{'生年月日':'1940.03.01'}}
        self.assertEqual(shared_pedigree_ids({},root,lambda key:key,{'raw':raw}),{'one':'0000388621'})
        raw['profile']['生年月日']='1941.03.01'
        self.assertEqual(shared_pedigree_ids({},root,lambda key:key,{'raw':raw}),{})

    def test_search_pedigrees_require_consistent_registered_identity(self):
        from pipelines.racing_pipeline.build import connect_search_pedigrees
        url = 'https://db.sp.netkeiba.com/horse/'
        record = {'name':'競走馬','year':1997,'sex':'牝','url':url+'1997100001/',
                  'sire':{'name':'父馬','url':url+'1990100001/'}, 'dam':{'name':'母馬','url':url+'1991100001/'},
                  'profile':{'生年月日':'1997年3月8日'}}
        def apply(node):
            graph, edges = {'runner':node}, {}
            connect_search_pedigrees(graph, edges, {'runner':record}, {'1991100001':'existing-dam'}, str)
            return graph,edges
        nodes, edges = apply({'ja':'競走馬', 'born':1997})
        self.assertEqual(edges['runner'], ['registered-1990100001','existing-dam'])
        self.assertEqual(nodes['runner']['profile'], record['profile'])
        for update in [{'born':1996}, {'profile':{'性別':'牡'}}, {'profile':{'生年月日':'1997年3月9日'}},
                       {'source_url':url+'1997100002/'}, {'parent_references':['別馬','']}]:
            self.assertEqual(apply({'ja':'競走馬','born':1997, **update})[1], {})

    def test_result_parent_links_create_cards_without_inventing_or_overwriting_facts(self):
        from pipelines.racing_pipeline.build import connect_result_parents
        existing={'id':'0000333790','ja':'existing','zh':'绿山','source_url':'existing-source',
                  'profile':{'生年月日':'1980年'}}
        nodes={'child':{}, '0000333790':existing}
        row={'sire':{'name':'Green Mount(USA)','url':'https://www.jbis.or.jp/horse/0000333790/'},
             'dam':{'name':'Shinano Kachidoki(JPN)','url':'https://www.jbis.or.jp/horse/0000079927/'}}
        edges={}
        connect_result_parents(nodes,edges,'child',row,lambda name:name)
        self.assertEqual(edges['child'],['0000333790','0000079927'])
        self.assertIs(nodes['0000333790'],existing)
        self.assertEqual(existing['profile'],{'生年月日':'1980年'})
        self.assertEqual(nodes['0000079927']['source_url'],row['dam']['url'])
        self.assertEqual(nodes['0000079927']['profile'],{})
        nodes={'child':{}}; edges={}
        row['dam']['url']='https://example.org/horse/0000079927/'
        connect_result_parents(nodes,edges,'child',row,lambda name:name)
        self.assertEqual(edges['child'],['0000333790',''])
        self.assertNotIn('0000079927',nodes)

    def test_prototype_nodes_use_explicit_pedigree_mapping_without_name_matches(self):
        from pipelines.racing_pipeline.build import prototype_nodes
        from pipelines.builders.build_pedigree import make_canonicalizer
        originals={'alias':{'cids':['character'], 'jbis':'https://example.org/horse/1'},
                   'registered':{'cids':['character2']}, 'fictional':{'cids':[]},
                   'unmapped':{'cids':['character3']}}
        pedigree={'alias':{'alias_of':'real'}, 'real':{}, 'registered':{}, 'fictional':{}}
        legacy={'alias':'pedigree-real', 'real':'pedigree-real',
                'registered':'registered-000a01224c', 'fictional':'pedigree-fictional'}
        self.assertEqual(prototype_nodes(originals, legacy, make_canonicalizer(pedigree)),
                         {'pedigree-real':'alias', 'registered-000a01224c':'registered'})

    def test_maternal_registry_id_connects_siblings_without_a_name_only_match(self):
        nodes={'known':{},'sibling':{},'father':{'ja':'父馬'},'mother':{'ja':'母馬'}}
        source=lambda key,mare: {'id':key,'profile':{'父':'父馬','母':'母馬'},'parent_links':{'dam':{'id':mare}}}
        registry={'1':'known','2':'sibling'}
        edges={'known':['father','mother'],'sibling':['other-father','']}
        profiles=[source('1','jra-broodmare-12'),source('2','jra-broodmare-12')]
        self.assertEqual(maternal_pedigree_edges(profiles,registry,nodes,edges),{'sibling':['other-father','mother']})
        profiles[1]['parent_links']['dam']['id']='jra-broodmare-13'
        self.assertEqual(maternal_pedigree_edges(profiles,registry,nodes,edges),{})

    def test_maternal_anchor_requires_both_parents_and_preserves_known_edges(self):
        nodes={'known':{},'sibling':{},'father':{'ja':'父馬'},'mother':{'ja':'母馬'}}
        profiles=[{'id':key,'profile':{'父':'父馬','母':'母馬'},'parent_links':{'dam':{'id':'jra-broodmare-12'}}} for key in ['1','2']]
        registry={'1':'known','2':'sibling'}
        edges={'known':['father','mother'],'sibling':['','different-mother']}
        self.assertEqual(maternal_pedigree_edges(profiles,registry,nodes,edges),{})
        profiles[0]['profile']['父']='別の父'
        self.assertEqual(maternal_pedigree_edges(profiles,registry,nodes,{'known':['father','mother']}),{})

    def test_identity_requires_a_valid_full_birthday_and_both_parents(self):
        p={'生年月日':'1994年5月22日','父':'父馬','母':'母馬'}
        self.assertIsNotNone(profile_identity('馬名',p))
        for changed in [{'生年月日':'1994年'},{'生年月日':'1994年2月30日'},{'母':''}]:
            self.assertIsNone(profile_identity('馬名',{**p,**changed}))

    def test_jra_profile_retains_broodmare_id_before_removing_offspring_label(self):
        html='''<h1><span class="txt">マチカネフクキタル<span class="name_en">Matikanefukukitaru</span></span></h1>
        <dl><dt>母</dt><dd>アテナトウシヨウ<span class="sanku"><a href="#" onclick="return doAction('/JRADB/accessU.html', 'pj01snk101220023019/DD');">産駒</a></span></dd></dl>'''
        p=parse_jra_horse(html,'https://www.jra.go.jp/JRADB/accessU.html?CNAME=pw01dud101994100530/AA',include_records=False)
        self.assertEqual(p['profile']['母'],'アテナトウシヨウ')
        self.assertEqual(p['parent_links']['dam']['id'],'jra-broodmare-1220023019')

    def fixture(self):
        nodes = {
            'child':{'ja':'マチカネフクキタル','parents':{'sire':'father','dam':'mother'}},
            'father':{'ja':'クリスタルグリッターズ'},
            'mother':{'ja':'アテナトウショウ','parents':{'sire':'grandfather','dam':'grandmother'}},
            'grandfather':{'ja':'トウショウボーイ'},
            'grandmother':{'ja':'グレイトウショウ'},
            'unrelated':{'ja':'グレイトウショウ','born':1974},
        }
        pedigree = [{'name':name,'url':'https://www.jbis.or.jp/horse/'+key+'/'} for key,name in [
            ('0002','クリスタルグリツターズ(USA)'),('0010','祖父'),('0011','祖母'),
            ('0003','アテナトウシヨウ'),('0004','トウシヨウボーイ'),('0005','グレイトウシヨウ')]]
        return nodes, {'child':{'jbis':'https://www.jbis.or.jp/horse/0001/'}}, {'child':{'id':'0001','pedigree':pedigree}}

    def test_shared_child_and_both_parent_positions_connect_grandmother(self):
        nodes, originals, profiles = self.fixture()
        links = shared_pedigree_ids(originals,nodes,lambda key:key,profiles)
        self.assertEqual(links['mother'],'0003')
        self.assertEqual(links['grandmother'],'0005')
        self.assertNotIn('unrelated',links)

    def test_one_mismatching_parent_prevents_the_pair_from_merging(self):
        nodes, originals, profiles = self.fixture()
        profiles['child']['pedigree'][0]['name'] = '別の父馬'
        self.assertEqual(shared_pedigree_ids(originals,nodes,lambda key:key,profiles),{'child':'0001'})

    def test_existing_external_identity_conflict_preserves_the_known_mapping(self):
        nodes, originals, profiles = self.fixture()
        nodes['mother']['metadata_source_url'] = 'https://www.jbis.or.jp/horse/0099/'
        nodes['mother']['born'] = 1974
        profiles['mother']={'id':'0099','name':'アテナトウショウ','source_url':'https://www.jbis.or.jp/horse/0099/',
                            'profile':{'生年月日':'1974.01.01'}}
        links = shared_pedigree_ids(originals,nodes,lambda key:key,profiles)
        self.assertEqual(links['mother'],'0099')
        self.assertNotIn('grandmother',links)

    def test_same_names_without_a_shared_child_identity_are_not_enough(self):
        nodes, originals, profiles = self.fixture()
        profiles['child']['id'] = 'another-child'
        self.assertEqual(shared_pedigree_ids(originals,nodes,lambda key:key,profiles),{'child':'0001'})


class RacingSourceTests(unittest.TestCase):
    def test_regional_heading_separates_local_grade_and_age_conditions(self):
        def heading(value):return parse_nar_heading(BeautifulSoup('<h3>'+value+'</h3>','html.parser'))
        local=heading('第53回 東京ダービー（Ｓ１）３歳 オープン重賞')
        self.assertEqual((local['name'],local['grade'],local['conditions']),('東京ダービー','S1','3歳 オープン重賞'))
        national=heading('第36回 佐賀記念（ＫＪ１）JpnIII オープン')
        self.assertEqual((national['name'],national['grade'],national['local_grade']),('佐賀記念','JpnIII','KJ1'))
        unfinished=heading('第21回 ブリーダーズゴールドカップ（JpnII一般 オープン')
        self.assertEqual(unfinished['name'],'ブリーダーズゴールドカップ')
        sponsored=heading('ハルウララを応援する重松清特別Ｇ２')
        self.assertEqual((sponsored['name'],sponsored['grade'],sponsored['conditions']),('ハルウララを応援する重松清特別','','G2'))
        self.assertEqual(heading('第４回 ＪＢＣ２歳優駿（パイロ賞）JpnIIIオープン')['name'],'JBC2歳優駿(パイロ賞)')
        attached=heading('第61回 川崎記念［指定交流］JpnIA1下オープン')
        self.assertEqual((attached['grade'],attached['conditions']),('JpnI','A1下オープン'))
        self.assertEqual(heading('白山大賞典JpnIIIA級 (中央・地方全国交流)')['grade'],'JpnIII')

    def test_name_source_birthday_preserves_dates_inside_templates(self):
        self.assertEqual(name_source_birthday('{{生年月日|1998|3|5}}<ref name="JBIS" />'),'1998-03-05')
        self.assertEqual(name_source_birthday('{{生年月日と馬齢|p=0|1999|4|22}}'),'1999-04-22')
        self.assertEqual(name_source_birthday('{{birth date and age|2014|03|11|df=yes}}'),'2014-03-11')
        self.assertEqual(name_source_birthday('1997年2月10日'),'1997-02-10')
        self.assertEqual(name_source_birthday('1998年'),'')
        self.assertEqual(name_source_birthday('{{生年月日|1998|2|30}}'),'')

    def test_nar_person_reads_full_name_and_retirement_outside_heading(self):
        html='''<ul class="horseinfo"><li><h4 class="odd_title">西　浦　　勝　一</h4></li>
        <li><h4 class="odd_title mini">（ニシウラ　カツイチ）</h4></li><li>男</li><li><div>引退</div></li></ul>
        <table class="trainerinfo"><tr><td>所属</td><td>JRA</td></tr>
        <tr><td>生年月日</td><td>1951/02/07</td></tr><tr><td>初出走日</td><td>1999/02/23</td></tr></table>'''
        person=parse_nar_person(html,'https://www.keiba.go.jp/KeibaWeb/DataRoom/TrainerMark?k_trainerLicenseNo=40225')
        self.assertEqual(person['name'],'西浦勝一')
        self.assertEqual(person['status'],'retired')
        self.assertEqual(person['fields']['初出走日'],'1999/02/23')

    def test_jra_profile_reads_registration_cancellation_from_its_own_heading(self):
        source='https://www.jra.go.jp/JRADB/accessU.html?CNAME=pw01dud001994100030/7C'
        html='''<h1><span class="txt">ムーンライトローズ<span class="name_en">Moonlight Rose（JPN）</span></span>
        <span class="opt"><span>抹消年月日 1997年8月30日</span></span></h1>
        <table><thead><tr><td class="date"></td><td class="race"></td></tr></thead><tbody></tbody></table>'''
        for include_records in [False,True]:
            with self.subTest(include_records=include_records):
                horse=parse_jra_horse(html,source,include_records=include_records)
                self.assertEqual((horse['id'],horse['name']),('1994100030','ムーンライトローズ'))
                self.assertEqual(horse['profile']['登録抹消日'],'1997-08-30')

    def test_jra_profile_ignores_missing_invalid_and_unrelated_cancellation_dates(self):
        source='https://www.jra.go.jp/JRADB/accessU.html?CNAME=pw01dud001994100030/7C'
        heading='<h1><span class="txt">ムーンライトローズ<span class="name_en">Moonlight Rose（JPN）</span></span>{}</h1>'
        notices=['','<span class="opt"><span>抹消年月日</span></span>',
                 '<span class="opt"><span>抹消年月日 1997年8月</span></span>',
                 '<span class="opt"><span>抹消年月日 1997年2月30日</span></span>',
                 '<span class="opt"><span>競走馬登録・抹消一覧 1997年8月30日</span></span>']
        unrelated='''<nav>競走馬登録・抹消一覧 1997年8月30日</nav>
        <div class="opt"><span>抹消年月日 1997年8月30日</span></div>
        <h1><span class="opt"><span>抹消年月日 1997年8月30日</span></span></h1>
        <table><tr><td class="date">1997年8月30日</td></tr></table>'''
        for notice in notices:
            with self.subTest(notice=notice):
                horse=parse_jra_horse(heading.format(notice)+unrelated,source,include_records=False)
                self.assertNotIn('登録抹消日',horse['profile'])

    def test_jra_cancellation_fact_keeps_registration_separate_from_retirement(self):
        from copy import deepcopy
        from pipelines.racing_pipeline.build import connect_jra_registration_dates
        source='https://www.jra.go.jp/JRADB/accessU.html?CNAME=pw01dud001994100030/7C'
        profile={'id':'1994100030','source_url':source,'profile':{'登録抹消日':'1997-08-30'}}
        horse={'facts':[['生日','1994-03-23']],'sources':[], 'paragraphs':[]}
        catalog={'lighthello':deepcopy(horse)}
        connect_jra_registration_dates(catalog,{'lighthello':profile,'unrelated':profile})
        connect_jra_registration_dates(catalog,{'lighthello':profile})
        self.assertEqual(set(catalog),{'lighthello'})
        self.assertEqual(catalog['lighthello']['facts'],horse['facts']+[['JRA 登记注销','1997-08-30']])
        self.assertEqual(catalog['lighthello']['sources'],[{'label':'JRA · 竞赛马登记资料','url':source}])
        self.assertEqual(catalog['lighthello']['paragraphs'],[])
        manual=deepcopy(horse)
        manual['facts'].append(['竞赛登记注销','1997-08-29'])
        catalog={'lighthello':deepcopy(manual)}
        connect_jra_registration_dates(catalog,{'lighthello':profile})
        self.assertEqual(catalog['lighthello'],manual)
        for changed in [{**profile,'profile':{}},
                        {**profile,'profile':{'登録抹消日':'1997-02-30'}},
                        {**profile,'profile':{'登録抹消日':'1997-8-30'}},
                        {**profile,'source_url':source.replace('www.jra.go.jp','unrelated.example')},
                        {**profile,'id':'1994100031'}]:
            with self.subTest(profile=changed):
                catalog={'lighthello':deepcopy(horse)}
                connect_jra_registration_dates(catalog,{'lighthello':changed})
                self.assertEqual(catalog['lighthello'],horse)

    def test_jra_profile_reads_horse_heading_instead_of_section_title(self):
        html='''<h1><span class="txt"><span class="opt">競走馬情報</span>
        ヒットパレル<span class="name_en">Hitto Pareru（JPN）</span></span></h1>
        <div id="horse_detail"><h2>プロフィール</h2><dl><dt>生年月日</dt><dd>1985年5月2日</dd></dl></div>'''
        horse=parse_jra_horse(html,'https://www.jra.go.jp/JRADB/accessU.html?CNAME=pw01dud001985100177/AB',include_records=False)
        self.assertEqual(horse['name'],'ヒットパレル')
        self.assertEqual(horse['en'],'Hitto Pareru（JPN）')

    def test_registered_number_does_not_replace_jbis_identity(self):
        self.assertEqual(horse_identity('https://www.jbis.or.jp/horse/0000157042/'),'0000157042')
        self.assertEqual(horse_identity('https://db.netkeiba.com/horse/1983102584/'),'')

    def test_nested_profile_and_unlinked_historical_names(self):
        html = '''<main><h1>ナリタトップロード</h1>
          <h2>血統情報</h2><a href="/horse/0000179021/">サツカーボーイ</a>
          <a href="/horse/0000304230/pedigree/">5代血統表を見る</a>
          <h2>プロフィール</h2><dl class="data-4-1">
          <div><dt>生年月日</dt><dd>1996.04.04</dd></div>
          <div><dt>馬主</dt><dd><a>山路 秀則</a></dd></div>
          <div><dt>調教師</dt><dd><a href="/horse/trainer/J00378/">沖 芳夫</a> (栗 東)</dd></div>
          </dl></main>'''
        horse = parse_horse(html, 'https://www.jbis.or.jp/horse/0000304230/')
        self.assertEqual(horse['profile']['生年月日'], '1996.04.04')
        self.assertEqual(horse['profile']['馬主'], '山路 秀則')
        self.assertEqual(len(horse['pedigree']), 1)
        self.assertEqual(horse['profile_links']['調教師']['url'], 'https://www.jbis.or.jp/horse/trainer/J00378/')

    def test_missing_profile_is_an_ingestion_failure(self):
        with self.assertRaises(ValueError):
            parse_horse('<main><h1>blocked page</h1></main>', 'https://www.jbis.or.jp/horse/1/')

    def test_earnings_are_not_race_prize_or_margin(self):
        cells = ['1999.11.07', '京都', '<a href="/race/result/19991107/108/11/">菊花賞</a><span class="tag-race-G1">GⅠ</span>',
                 '1', '芝', '3000m', '良', '15頭', '1番', '3人気',
                 '<a href="/horse/jockey/J00734/">渡辺 薫彦</a><span class="ta-right">57.0</span>',
                 '<span>3:07.6</span><span>(0.1)</span>', '<a>テイエムオペラオー</a>', '486（0）', '15529.5万円']
        html = '<main><div class="data-6-5"><div>headers</div><div>' + ''.join('<div>' + c + '</div>' for c in cells) + '</div></div></main>'
        record = parse_record(html, 'https://www.jbis.or.jp/horse/0000304230/record/')[0]
        self.assertEqual(record['race_id'], 'jbis-19991107-108-11')
        self.assertEqual(record['earnings'], 15529.5)
        self.assertEqual(record['earnings_unit'], 10000)
        self.assertEqual(record['time_difference'], '(0.1)')
        self.assertEqual(record['winner'], {'name': 'テイエムオペラオー', 'url': ''})

    def test_result_time_annotations_are_not_finishing_margins(self):
        self.assertEqual(result_timing('レコード'), {'margin': '', 'time_note': '纪录', 'reported_margin': 'レコード'})
        self.assertEqual(result_timing('基準タイム')['time_note'], '基准时间')
        self.assertEqual(result_timing('基准タイム')['margin'], '')
        self.assertEqual(result_timing('２ １/２身+アタマ'), {'margin': '2 1/2身+头差'})
        self.assertEqual(result_timing('ハナ +クビ'), {'margin': '鼻差 +颈差'})
        self.assertEqual(result_timing('タイサ'), {'margin': '大差'})
        self.assertEqual(result_timing('1/2'), {'margin': '1/2'})

    def test_full_result_keeps_parent_and_jockey_identities(self):
        cells = ['3', '3', '5番', '<a href="/horse/0000305175/">ラスカルスズカ</a><div class="data-6__small"><p>父：<a href="/horse/0000333894/">コマンダーインチーフ</a></p><p>母：<a href="/horse/0000383468/">ワキア</a></p></div>',
                 '牡4', '<a href="/race/jockey/J00663/">蛯名 正義</a><span class="ta-right">57.0</span>',
                 '3:07.7', 'クビ', '-', '-', '---', '4人気', '478（0）', '<span class="txt-overflow">橋田 満 (栗 東)</span>', 'owner']
        html = '<main><h1>1999年11月7日</h1><h2>11R 菊花賞<span class="tag-race-G1">GⅠ</span></h2><p>芝3000M サラ系４才 天候：晴 芝：良 本賞金</p><div class="data-6-11"><div>headers</div><div>' + ''.join('<div>' + c + '</div>' for c in cells) + '</div></div></main>'
        race = parse_result(html, 'https://www.jbis.or.jp/race/result/19991107/108/11/')
        row = race['entrants'][0]
        self.assertEqual(race['date'], '1999-11-07')
        self.assertEqual(row['jockey']['url'], 'https://www.jbis.or.jp/race/jockey/J00663/')
        self.assertEqual(row['dam']['url'], 'https://www.jbis.or.jp/horse/0000383468/')
        self.assertEqual(row['margin'], 'クビ')
        self.assertIsNone(row['earnings'])
        self.assertIsNone(row['odds'])

    def test_old_nar_result_has_no_corner_passing_column(self):
        cells={'a':'1','b':'3','c':'3','d':'<a href="/KeibaWeb/DataRoom/HorseMarkInfo?k_lineageLoginCode=30058402034">ハルウララ</a>',
               'e':'高知','f':'牝8','g':'54','h':'<a>古川文貴</a>','i':'<a>宗石大</a>',
               'j':'450','k':'1:25.0','l':'クビ','m':'','o':'2','p':'3.5'}
        html='<h3>一般競走</h3><p>ダート1300ｍ 天候：晴 馬場：良</p><table><tr><th class="d">馬名</th><th class="p">単勝</th></tr><tr>'+''.join('<td class="'+k+'">'+v+'</td>' for k,v in cells.items())+'</tr></table>'
        result=parse_nar_result(html,'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable?k_raceDate=2004%2F07%2F11&k_babaCode=31&k_raceNo=5')
        self.assertEqual(result['id'],'jbis-20040711-231-05')
        self.assertEqual(result['entrants'][0]['popularity'],2)
        self.assertEqual(result['entrants'][0]['odds'],3.5)
        self.assertEqual(result['entrants'][0]['passing'],'')

    def test_english_jbis_result_keeps_old_age_and_explicit_nonfinish(self):
        cells=['**','2','2','<a href="/horse/0000225246/">Air in Heart(JPN)</a>',
               'Horse.8','<a>HIDEYUKI SEKIMOTO</a><span class="ta-right">53.0</span>',
               '-','FAIL TO FINISH','-','-','6','472 (0)','SHIGERU SATO','-']
        html='<html lang="en"><main><h1>Tuesday, Jul 09,1996</h1><h2>THREE-YEAR-OLD &amp; UP</h2><p>DIRT,1800M Weather : LIGHT RAIN DIRT : GOOD Prizes</p><div class="data-6-11"><div>headers</div><div>'+''.join('<div>'+c+'</div>' for c in cells)+'</div></div></main></html>'
        race=parse_result(html,'https://www.jbis.or.jp/race/result/19960709/212/10/')
        self.assertEqual(race['number'],10)
        self.assertEqual(race['entrants'][0]['sex_age'],'Horse.8')
        self.assertEqual(race['entrants'][0]['place'],'中止')
        self.assertEqual(race['entrants'][0]['reported_margin'],'FAIL TO FINISH')
        self.assertEqual(race['source_url'],'https://www.jbis.jp/race/result/19960709/212/10/')
        self.assertEqual(race['weather'], 'LIGHT RAIN')

    def test_blank_nar_rank_retains_the_status_from_the_margin_column(self):
        cells={'a':'','b':'1','c':'1','d':'<a href="/KeibaWeb/DataRoom/HorseMarkInfo?k_lineageLoginCode=30034401155">オオエライジン</a>',
               'e':'兵庫','f':'牡6','g':'57','h':'<a>下原理</a>','i':'<a>寺嶋正</a>',
               'j':'497','k':'','l':'中止','m':'','o':'7','p':''}
        html='<h3>帝王賞</h3><p>ダート2000ｍ</p><table><tr><th class="d">馬名</th><th class="p">単勝</th></tr><tr>'+''.join('<td class="'+k+'">'+v+'</td>' for k,v in cells.items())+'</tr></table>'
        result=parse_nar_result(html,'https://www.keiba.go.jp/KeibaWeb/TodayRaceInfo/RaceMarkTable?k_raceDate=2014%2F06%2F25&k_babaCode=20&k_raceNo=12')
        self.assertEqual(result['entrants'][0]['place'],'中止')
        self.assertEqual(result['entrants'][0]['reported_margin'],'中止')
        self.assertEqual(result['entrants'][0]['margin'],'')

    def test_unknown_rank_is_not_guessed_and_exclusion_is_not_a_nonfinish(self):
        self.assertEqual(normalize_result_status({'place':'**','margin':'EXCLUDED BY STEWARDS'})['place'],'除外')
        self.assertEqual(normalize_result_status({'place':'**','margin':'unknown'})['place'],'**')
        self.assertEqual(normalize_result_status({'place':'2','margin':'1/2'}),{'place':'2','margin':'1/2'})

    def test_missing_career_cannot_establish_undefeated_triple(self):
        races=[{'id':str(index),'date':'1984-'+date,'original_name':name,'race':name,'place':'1'} for index,(date,name) in enumerate([('04-15','皐月賞'),('05-27','東京優駿'),('11-11','菊花賞')])]
        self.assertIn('经典三冠',[h['title'] for h in achievements(races)])
        self.assertNotIn('不败三冠',[h['title'] for h in achievements(races)])
        self.assertIn('不败三冠',[h['title'] for h in achievements(races,complete_career=True)])

    def test_awards_keep_institution_and_source_age_system(self):
        awards=annual_awards([
            {'year':'1990','title':'最優秀3歳牡馬','source':'jra'},
            {'year':'1990','title':'3歳最優秀馬','institution':'NAR 大奖','age_system':'original','source':'nar'},
            {'year':'2021','title':'最優秀芝牝馬','institution':'日蚀奖','source':'eclipse'},
        ],lambda value:value)
        self.assertIn('最優秀4歳牡馬',[award['title'] for award in awards])
        self.assertIn('最優秀3歳馬',[award['title'] for award in awards])
        self.assertTrue(any(award['definition'].startswith('NAR 大奖') for award in awards))
        self.assertTrue(any(award['definition'].startswith('日蚀奖') for award in awards))

    def test_abbreviated_dirt_grade_award_merges_with_nar_not_jra(self):
        awards=annual_awards([
            {'year':'2013','title':'Ｄグレード競走特別賞馬','source':'profile'},
            {'year':'2013','title':'ダートグレード競走特別賞馬','institution':'NAR 大奖','source':'nar'},
            {'year':'2014','title':'最優秀ダートホース','source':'jra'},
        ],lambda value:value)
        self.assertEqual(len(awards),2)
        nar=next(award for award in awards if award['definition'].startswith('NAR 大奖'))
        self.assertEqual(nar['title'],'ダートグレード競走特別賞馬')
        self.assertEqual(nar['years'],[2013])
        self.assertEqual({source['url'] for source in nar['sources']},{'profile','nar'})
        self.assertEqual(next(award for award in awards if award['definition'].startswith('JRA 奖'))['years'],[2014])

    def test_series_identity_keeps_old_classics_and_local_conditions(self):
        self.assertNotEqual(race_name('りんどう特別','京都'),race_name('りんどう特別','大井'))
        self.assertEqual(race_name('りんどう特別','京都'),'りんどう特別')
        self.assertEqual(race_name('たんぽぽ賞','荒尾'),race_name('九州産馬4歳ChS','荒尾'))
        self.assertEqual(race_name('たんぽぽ賞','佐賀'),race_name('たんぽぽ賞','荒尾'))
        self.assertEqual(race_name('たんぽぽ賞九州産馬4歳チャンピオンシップ','荒尾'),race_name('たんぽぽ賞','荒尾'))
        self.assertNotEqual(race_name('たんぽぽ賞','笠松'),race_name('たんぽぽ賞','荒尾'))
        self.assertEqual(race_name('たんぽぽ賞','小倉','1996-02-01'),race_name('たんぽぽ賞','荒尾'))
        self.assertEqual(race_name('横濱農林省賞典四歳呼馬'),'皐月賞')
        self.assertEqual(race_name('JBCクラシック【指定交流】'),'JBCクラシック')
        self.assertEqual(race_name('産經賞オールカマー'),race_name('産経賞オールカマー'))
        self.assertNotEqual(race_name('金杯','中山'),race_name('金杯','京都'))
        self.assertEqual(race_name('キングジョージⅥ世＆クイーンエリザベス ダイヤモンドステークス'),
                         race_name('キングジョージVI世&クイーンエリザベスステークス'))

    def test_hopeful_inherits_hanshin_race_without_absorbing_old_nakayama_open(self):
        old_open=race_name('ホープフルステークス','中山','2011-12-25')
        modern=race_name('ホープフルステークス','中山','2020-12-26')
        self.assertNotEqual(old_open,modern)
        self.assertEqual(race_name('ラジオNIKKEI杯2歳ステークス','阪神','2012-12-22'),modern)
        self.assertEqual(race_name('ラジオたんぱ杯3歳ステークス','阪神','2000-12-23'),modern)
        self.assertEqual(race_name('府中3歳ステークス'),race_name('東京スポーツ杯2歳ステークス'))

    def test_sponsored_kinko_and_spring_meguro_share_their_series(self):
        self.assertEqual(race_name('東海テレビ杯金鯱賞'),race_name('金鯱賞'))
        self.assertEqual(race_name('目黒記念（春）'),race_name('目黒記念'))
        self.assertNotEqual(race_name('目黒記念（秋）'),race_name('目黒記念'))

    def test_sponsored_and_historical_series_keep_their_successors(self):
        for original, series in [
            ('東海テレビ杯東海ステークス', '東海ステークス'),
            ('毎日放送賞スワンステークス', 'スワンステークス'),
            ('MBS賞スワンステークス', 'スワンステークス'),
            ('サマースプリントシリーズテレビ西日本賞北九州記念', '北九州記念'),
            ('サマー2000シリーズ農林水産省賞典新潟記念', '新潟記念'),
            ('日本経済賞', '日経賞'), ('日本短波賞', 'ラジオNIKKEI賞'),
            ('ニュージーランドトロフィー4歳ステークス', 'ニュージーランドトロフィー'),
            ('京王杯オータムハンデキャップ', '京成杯オータムハンデキャップ'),
            ('スポーツニッポン賞金杯', '京都金杯'), ('日刊スポーツ賞金杯', '中山金杯'),
            ('京都3歳ステークス', '京都2歳ステークス'),
            ('ハリウッドターフクラブ賞', '京都大賞典'),
            ('ドバイデューティーフリー', 'ドバイターフ'),
            ('ドバイデューティフリー', 'ドバイターフ'),
            ('毎日放送賞京都4歳特別', '京都4歳特別')]:
            self.assertEqual(race_name(original), race_name(series))
        self.assertEqual(race_name('ペガサスステークス'), race_name('チャーチルダウンズカップ'))
        self.assertEqual(race_name('アーリントンカップ'), race_name('チャーチルダウンズカップ'))
        self.assertNotEqual(race_name('ペガサスジャンプステークス'), race_name('チャーチルダウンズカップ'))
        self.assertEqual(race_name('名古屋ChCシナモン賞(中央交流) (３'), '名古屋ChCシナモン賞')
        self.assertEqual(race_name('名古屋ChCミント賞(中央交流) (３)'), '名古屋ChCミント賞')
        self.assertEqual(race_name('名古屋ChCマスカット賞(中央交流) ('), '名古屋ChCマスカット賞')
        self.assertEqual(race_name('小倉3歳ステークス'), race_name('小倉2歳ステークス'))
        self.assertEqual(race_name('京都牝馬特別'), race_name('京都牝馬ステークス'))
        self.assertEqual(race_name('香港国際カップ'), race_name('香港カップ'))
        self.assertEqual(race_name('夕刊フジ賞クリスタルカップ'), race_name('クリスタルカップ'))
        self.assertEqual(race_name('夕刊フジ杯オパールステークス'), race_name('オパールステークス'))
        self.assertEqual(race_name('福島競馬場スタンド改築記念バーデンバーデンカップ'), race_name('バーデンバーデンカップ'))
        self.assertEqual(race_name('時事通信杯フラワーカップ'), race_name('フラワーカップ'))
        self.assertEqual(race_name('3歳牝馬ステークス', '中山', '1985-12-14'), race_name('フェアリーステークス'))
        self.assertNotEqual(race_name('3歳牝馬ステークス', '阪神', '1985-12-14'), race_name('フェアリーステークス'))
        self.assertNotEqual(race_name('3歳牝馬ステークス'), race_name('フェアリーステークス'))
        self.assertNotEqual(race_name('東海テレビ杯金鯱賞'), race_name('東海テレビ杯東海ステークス'))
        self.assertNotEqual(race_name('京都牝馬ステークス'), race_name('愛知杯'))
        self.assertNotEqual(race_name('NHK杯'), race_name('NHKマイルカップ'))
        self.assertNotEqual(race_name('毎日放送賞京都4歳特別'), race_name('京都新聞杯'))
        self.assertEqual(race_name('彩の国浦和記念'), race_name('浦和記念'))
        self.assertNotEqual(race_name('TCK女王盃'), race_name('兵庫女王盃'))

    def test_jra_edition_fields_keep_grouped_columns_and_runner_identity(self):
        from pipelines.racing_pipeline.history import official_edition_fields
        race = {'date':'2003-10-26','course':'京都','distance':3000,'entrants':[
            {'number':8,'place':'1','horse':{'name':'ザッツザプレンティ'}},
            {'number':2,'place':'2','horse':{'name':'別馬'}}]}
        html = """2003年4回京都6日( 10月 26日) 11R 3000m 芝・右 発走 15:40 天候:晴 芝:良
            <table><tr><th>着順</th><th>馬番</th><th>馬名</th><th>タイム</th><th colspan="2">馬体重</th><th>単勝 人気</th></tr>
            <tr><td>1</td><td>8</td><td>ザッツザプレンティ</td><td>3:04.8</td><td>492Kg</td><td>0</td><td>5</td></tr>
            <tr><td>2</td><td>2</td><td>他馬</td><td>3:05.0</td><td>502Kg</td><td>-2</td><td>4</td></tr></table>"""
        conditions, rows = official_edition_fields(html, race)
        self.assertEqual(conditions, {'start_time':'15:40','weather':'晴','condition':'良'})
        self.assertEqual(rows, [(race['entrants'][0], {'time':'3:04.8','bodyweight':'492(0)','popularity':5})])
        self.assertEqual(official_edition_fields(html, {**race,'distance':2000}), ({},[]))
        self.assertEqual(official_edition_fields(html.replace('ザッツザプレンティ','別馬'),race), ({},[]))

    def test_historical_pre_grade_race_keeps_cancelled_entrant(self):
        header=['着順','枠','馬番','馬名','性','齢','騎手','タイム','着差','調教師','単勝 人気']
        first=['1','4','9','ミスターシービー','牡','4','吉永正人','3:08.1','','松山康久','1']
        html='<table><tr><td>1983年5回京都4日( 11月 13日) 10R <b>第44回 菊花賞</b> 3000m 芝・右外 天候：曇 芝：良</td></tr><tr><td>本賞金：<span class="syokin">7000</span>、<span class="syokin">2800万</span>円</td></tr></table><table><tr>'+''.join('<th>'+v+'</th>' for v in header)+'</tr><tr>'+''.join('<td>'+v+'</td>' for v in first)+'</tr><tr><td>取消</td><td>1</td><td>2</td><td>取消馬</td><td>牡</td><td>4</td><td colspan="5"></td></tr></table>'
        race=parse_historical_result(html,'https://www.jra.go.jp/datafile/seiseki/g1/kikka/result/kikka1983.html')
        self.assertEqual(race['id'],'jbis-19831113-108-10')
        self.assertEqual(race['grade'],'')
        self.assertEqual(len(race['entrants']),2)
        self.assertEqual(race['field'],1)
        self.assertEqual(race['entrants'][1]['place'],'取消')
        self.assertIsNone(race['entrants'][0]['earnings'])
        schedule, = race['published_prizes']
        self.assertEqual(schedule['unit'], 10000)
        self.assertEqual(schedule['amounts'], [{'place': 1, 'amount': 7000}, {'place': 2, 'amount': 2800}])

    def test_public_archive_unclosed_cells_and_shortened_dates(self):
        html='''<table><tr><td>馬名<td>ミスターシービー<tr><td>生年月日<td>1980. 4. 7</table>
        <table><tr><td>年月日<td>競馬場<td>レース名<td>頭数<td>着順<td>騎手<td>距離
        <tr><td>1982.11. 6<td>東京<td>新馬<td>11頭<td>1着<td>吉永正人<td>T1600
        <tr><td>1983. 1. 1<td>京都<td>新春賞<td>12頭<td>取消<td colspan="2">出走取消
        <tr><td>12. 4<td>中山<td>黒松賞<td>12頭<td>1着<td>吉永正人<td>T1600</table>'''
        horse=parse_public_profile(html,'https://www.ahonoora.com/mr_cb.html')
        self.assertEqual(horse['birthday'],'1980-04-07')
        self.assertEqual([row['date'] for row in horse['records']],['1982-11-06','1983-01-01','1983-12-04'])
        self.assertEqual(horse['records'][1]['grade'],'')

    def test_public_profile_skips_layout_table_around_real_profile(self):
        html='''<table width="450"><table><tr><td>馬名</td><td>セントライト</td></tr>
        <tr><td>生年月日</td><td>1938. 4. 2</td></tr>
        <tr><td>勝負服</td><td><img src="katou_yusaku.gif"></td></tr></table></table>
        <table><tr><td>年月日</td><td>競馬場</td><td>レース名</td><td>距離</td><td>着順</td></tr>
        <tr><td>1941. 3.15</td><td>中山</td><td>新呼馬</td><td>T1800</td><td>1着</td></tr></table>'''
        horse=parse_public_profile(html,'https://www.ahonoora.com/stlite.html')
        self.assertEqual(horse['name'],'セントライト')
        self.assertEqual(horse['birthday'],'1938-04-02')
        self.assertEqual(horse['silk_url'],'https://www.ahonoora.com/katou_yusaku.gif')

    def test_public_foreign_result_keeps_modern_age_and_margin(self):
        html='''<table><tr><td><b><big>フォワ賞<small>シャンティ競馬場 芝2400メートル 2017. 9.10 重</small></big></b></td></tr></table>
        <table><tr><td>着順<td>馬名<td>性齢<td>騎手<td>タイム（着差）
        <tr><td>1着<td>Winner<td>牡4<td>Rider<td>2:35.21
        <tr><td>2着<td>Second<td>牡3<td>Rider<td>クビ</table>'''
        race=parse_public_result(html,'https://www.ahonoora.com/prixfoy_2017.html')
        self.assertEqual(race['course'],'シャンティ')
        self.assertEqual(race['distance'],2400)
        self.assertEqual(race['age_system'],'modern')
        self.assertEqual(race['entrants'][1]['time'],'')
        self.assertEqual(race['entrants'][1]['margin'],'クビ')

    def test_public_career_converts_imperial_distances(self):
        self.assertEqual(distance_value('D6F'),('ダート',1207.008,'6 弗隆'))
        self.assertEqual(distance_value('T8.5F'),('芝',1709.928,'8.5 弗隆'))
        self.assertEqual(distance_value('T12F110Y'),('芝',2514.6,'12 弗隆 110 码'))
        self.assertEqual(distance_value('T2400'),('芝',2400.0,''))
        self.assertEqual(distance_measure('10.0F'),(2011.68,'10.0 弗隆'))
        self.assertEqual(distance_measure('1600'),(1600.0,''))
        self.assertEqual(distance_value('AW10F'),('オールウェザー',2011.68,'10 弗隆'))

    def test_public_result_recovers_swapped_headers_from_explicit_units(self):
        html='''<table><tr><td><big>King George (GI)</big>1985/7/27 英・アスコット 芝12f</td></tr></table>
        <table><tr><td>枠順<td>着順<td>馬名<td>性齢<td>タイム（着差）
        <tr><td>1着<td>10番<td>Petoski<td>牡3<td>2:27.61
        <tr><td>2着<td>6番<td>Oh So Sharp<td>牝3<td>クビ</table>（2頭）'''
        race=parse_public_result(html,'https://www.ahonoora.com/kg_1985.html',2)
        self.assertEqual([row['place'] for row in race['entrants']],['1','2'])
        self.assertEqual([row['frame'] for row in race['entrants']],[10,6])
        self.assertTrue(all(row['number'] is None for row in race['entrants']))

    def test_public_registered_field_includes_cancelled_horse_without_accepting_truncation(self):
        html = '''<table><tr><td><big>青葉賞 (GII)</big>2022/4/30 東京11R 芝2400m</td></tr></table>
        <table><tr><td>着順<td>馬名<td>性齢<td>タイム（着差）
        <tr><td>1着<td>Winner<td>牡3<td>2:24.2
        <tr><td>2着<td>Second<td>牡3<td>クビ
        <tr><td>取消<td>Scratched<td>牡3<td>出走取消</table>（3頭）'''
        race = parse_public_result(html, 'https://ahonoora.com/aoba_2022.html')
        self.assertEqual((race['field'], race['stated_field']), (2, 3))
        self.assertEqual(len(race['entrants']), 3)
        with self.assertRaises(ValueError):
            parse_public_result(html.replace('<tr><td>2着<td>Second<td>牡3<td>クビ', ''), 'https://ahonoora.com/aoba_2022.html')

    def test_public_result_closes_broken_markup_and_keeps_headline_prizes_separate(self):
        html='''<table><tr><td><big>Dubai Cup (GI) 2008/3/29 UAE・メイダン 芝1777m
        賞金 1着300万USD/2着3万7,500USD</big></td></tr></table>
        <table><tr><td>着順<td>馬名<td>性齢<td>タイム（着差）
        <tr><td>1着<td>Winner<td>牡4<td><b><font color="red">R1:46.20
        <tr><td>2着<td>Second<td>牝4<td>クビ</table>（2頭）'''
        race=parse_public_result(html,'https://www.ahonoora.com/example.html')
        self.assertEqual(len(race['entrants']),2)
        self.assertEqual(race['entrants'][0]['time'],'R1:46.20')
        self.assertEqual(race['entrants'][1]['margin'],'クビ')
        self.assertTrue(all(row['earnings'] is None for row in race['entrants']))
        self.assertEqual(race['published_prizes'][0]['amounts'],[{'place':1,'amount':3000000}, {'place':2,'amount':37500}])
        self.assertEqual(race['earnings_currency'],'USD')

    def test_public_result_keeps_announced_base_and_bonus_out_of_actual_earnings(self):
        html='''<table><tr><td><big>第9回 アメリカジョッキークラブカップ</big>
        1968/1/21 中山11R 芝2500m
        本賞金 1着2,300万円/2着920万円 付加賞 1着11万6,200円/2着3万3,200円</td></tr></table>
        <table><tr><td>着順<td>馬名<td>性齢<td>タイム（着差）
        <tr><td>1着<td>Winner<td>牡4<td>2:39.0
        <tr><td>2着<td>Second<td>牡5<td>ハナ</table>（2頭）'''
        race=parse_public_result(html,'https://www.ahonoora.com/ajcc_1968.html')
        self.assertTrue(all(row['earnings'] is None for row in race['entrants']))
        self.assertEqual([row['kind'] for row in race['published_prizes']], ['base','additional'])
        self.assertEqual(race['published_prizes'][0]['amounts'],[{'place':1,'amount':23000000}, {'place':2,'amount':9200000}])
        self.assertEqual(race['published_prizes'][1]['amounts'],[{'place':1,'amount':116200}, {'place':2,'amount':33200}])
        self.assertEqual(race['earnings_currency'],'JPY')


class EntrantCareerFieldTests(unittest.TestCase):
    def test_empty_refresh_keeps_the_last_usable_career(self):
        from pipelines.synchronization import sync_racing
        source = 'https://www.jbis.or.jp/horse/0000165208/record/'
        previous = [{'date': '1987-09-23', 'race_id': 'jbis-19870923-220-09'}]
        corpus = {'records': {'prototype': previous}}
        with patch.object(sync_racing, 'fetch', return_value='<div class="data-6-5"></div>'), \
             patch.object(sync_racing, 'write'):
            sync_racing.collect('records', {'prototype': source}, corpus, 1)
        self.assertEqual(corpus['records']['prototype'], previous)
        self.assertIn('records:prototype', corpus['failures'])

    def fixture(self, amount=175.0):
        source = 'https://www.jbis.or.jp/horse/0000165208/record/'
        race = {'id': 'jbis-19870923-220-09', 'date': '1987-09-23', 'distance': 1700,
                'entrants': [{'number': 4, 'place': '2', 'time': '1:50.3', 'earnings': None,
                              'horse': {'url': 'https://www.jbis.or.jp/horse/0000165208/'}}]}
        record = {'race_id': race['id'], 'date': race['date'], 'distance': 1700, 'field': 1,
                  'number': 4, 'place': '2', 'time': '1:50.3', 'record_source': source,
                  'earnings': amount, 'earnings_currency': 'JPY', 'earnings_unit': 10000}
        return race, {'0000165208': {'source_url': source, 'records': [record]}}

    def test_registered_runner_gets_actual_amount_and_source(self):
        from pipelines.racing_pipeline.sources import supplement_entrant_records
        race, profiles = self.fixture()
        supplement_entrant_records(race, profiles)
        self.assertEqual(race['entrants'][0]['earnings'], 175.0)
        self.assertEqual(race['entrants'][0]['field_sources']['earnings'], profiles['0000165208']['source_url'])
        self.assertEqual(len(race['additional_sources']), 1)
        supplement_entrant_records(race, profiles)
        self.assertEqual(len(race['additional_sources']), 1)

    def test_jra_runner_uses_the_matched_jbis_result_identity(self):
        from pipelines.racing_pipeline.sources import supplement_entrant_records
        race, profiles = self.fixture()
        row = race['entrants'][0]
        jbis_url = row['horse']['url']
        row['horse']['url'] = 'https://www.jra.go.jp/JRADB/accessU.html'
        supplement_entrant_records(race, profiles, {5: jbis_url})
        self.assertIsNone(row['earnings'])
        supplement_entrant_records(race, profiles, {4: jbis_url})
        self.assertEqual(row['earnings'], 175.0)

    def test_printed_zero_is_distinct_from_missing_or_wrong_currency(self):
        from pipelines.racing_pipeline.sources import supplement_entrant_records
        for amount, currency, expected in [(0.0, 'JPY', 0.0), (None, 'JPY', None), (175.0, 'USD', None)]:
            with self.subTest(amount=amount, currency=currency):
                race, profiles = self.fixture(amount)
                profiles['0000165208']['records'][0]['earnings_currency'] = currency
                supplement_entrant_records(race, profiles)
                self.assertEqual(race['entrants'][0]['earnings'], expected)

    def test_other_race_runner_or_ambiguous_row_is_rejected(self):
        from pipelines.racing_pipeline.sources import supplement_entrant_records
        changes = [('race_id', 'jbis-19870924-220-09'), ('date', '1987-09-24'), ('number', 2),
                   ('place', '3'), ('field', 2), ('distance', 1800), ('time', '1:51.3'),
                   ('record_source', 'https://www.jbis.or.jp/horse/0000168314/record/')]
        for field, value in changes:
            with self.subTest(field=field):
                race, profiles = self.fixture()
                profiles['0000165208']['records'][0][field] = value
                supplement_entrant_records(race, profiles)
                self.assertIsNone(race['entrants'][0]['earnings'])
        race, profiles = self.fixture()
        profiles['0000165208']['records'] *= 2
        supplement_entrant_records(race, profiles)
        self.assertIsNone(race['entrants'][0]['earnings'])
        race, profiles = self.fixture()
        profiles['0000165208']['source_url'] = 'https://www.jbis.or.jp/horse/0000168314/record/'
        supplement_entrant_records(race, profiles)
        self.assertIsNone(race['entrants'][0]['earnings'])
        race, profiles = self.fixture()
        race['id'] = profiles['0000165208']['records'][0]['race_id'] = 'jbis-19870923-411-09'
        supplement_entrant_records(race, profiles)
        self.assertIsNone(race['entrants'][0]['earnings'])

    def test_existing_result_value_is_preserved(self):
        from pipelines.racing_pipeline.sources import supplement_entrant_records
        race, profiles = self.fixture()
        race['entrants'][0]['earnings'] = 200.0
        supplement_entrant_records(race, profiles)
        self.assertEqual(race['entrants'][0]['earnings'], 200.0)
        self.assertNotIn('additional_sources', race)

    def test_career_field_excludes_scratched_entries_and_keeps_reported_zero(self):
        from pipelines.racing_pipeline.sources import supplement_entrant_records
        race, profiles = self.fixture()
        race['entrants'].append({'number': 8, 'place': '**', 'margin': 'EXCLUDED BY STEWARDS'})
        supplement_entrant_records(race, profiles)
        self.assertEqual(race['entrants'][0]['earnings'], 175.0)
        race, profiles = self.fixture(0)
        profiles['0000165208']['records'][0]['place'] = '**'
        supplement_entrant_records(race, profiles)
        self.assertIsNone(race['entrants'][0]['earnings'])
        race['entrants'][0]['place'] = '中止'
        supplement_entrant_records(race, profiles)
        self.assertEqual(race['entrants'][0]['earnings'], 0)
        self.assertEqual(race['entrants'][0]['place'], '中止')

    def test_official_career_sort_query_preserves_the_exact_source(self):
        from pipelines.racing_pipeline.sources import supplement_entrant_records
        race, profiles = self.fixture()
        source = profiles['0000165208']['source_url'] + '?sort=ymd&order=A'
        profiles['0000165208']['records'][0]['record_source'] = source
        supplement_entrant_records(race, profiles)
        self.assertEqual(race['entrants'][0]['earnings'], 175)
        self.assertEqual(race['entrants'][0]['field_sources']['earnings'], source)

    def test_english_domestic_career_without_result_link_keeps_native_yen(self):
        from pipelines.racing_pipeline.sources import supplement_entrant_records
        source = 'https://www.jbis.jp/horse/0000168311/record/'
        headers = ['Date', 'Course', 'Race Name (Grade)', 'FP', 'Track', 'Dist.', 'Cond.',
                   'Entry', 'PP', 'WR', 'Finish Time', '1st Horse (2nd Horse)', 'Weight', 'Earnings(JPY)']
        cells = ['Dec 29,1988', 'OHI', '<a tabindex="-1">TOKYO DAISHOTEN</a>', '2', 'DIRT',
                 '3000M', 'FAST', '12', '1', '2', '<span>3:17.4</span><span>0.1</span>', 'Inari One(JPN)', '471 (+5)', '14,000,000']
        table = '<div class="data-6-31"><div>' + ''.join('<div>'+v+'</div>' for v in headers) + '</div><div>' + ''.join('<div>'+v+'</div>' for v in cells) + '</div></div>'
        records = parse_record(table, source)
        self.assertEqual(records[0]['earnings'], 14000000)
        self.assertEqual(records[0]['earnings_unit'], 1)
        self.assertEqual(records[0]['race_id'], '')
        runner = {'number': 1, 'place': '2', 'time': '3:17.4', 'earnings': None,
                  'horse': {'url': 'https://www.jbis.or.jp/horse/0000168311/'}}
        race = {'id': 'jbis-19881229-220-09', 'date': '1988-12-29', 'distance': 3000,
                'entrants': [runner, *[{'number': n, 'horse': {}} for n in range(2, 13)]]}
        profiles = {'0000168311': {'source_url': source, 'records': records}}
        supplement_entrant_records(race, profiles)
        self.assertEqual(runner['earnings'], 1400)
        self.assertEqual(runner['earnings_unit'], 10000)
        runner['earnings'] = None
        records[0]['course_code'] = 223
        supplement_entrant_records(race, profiles)
        self.assertIsNone(runner['earnings'])
        with self.assertRaisesRegex(ValueError, 'earnings unit'):
            parse_record(table.replace('Earnings(JPY)', 'Earnings(USD)'), source)


if __name__ == '__main__':
    unittest.main()
