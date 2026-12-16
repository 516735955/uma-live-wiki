"""Exercise membership previews, source identities and incremental missing-work selection."""
import unittest

from pipelines.racing_pipeline.netkeiba import (career, result, result_field_supplements, horse_key, horse_profile,
                                       parent_registration_links, overseas_local_reference, jra_local_reference,
                                       registered_parent_pair_matches, registered_profile_identity_matches)
from pipelines.synchronization.sync_racing_netkeiba import source_plan, browser_fetch, entrant_profile_plan, collect_entrant_profiles, collect


class NetkeibaSourceTests(unittest.TestCase):
    url = 'https://db.sp.netkeiba.com/race/198208060710/'
    expected = {'date':'1982-11-27','field':2,'registered_id':'1980101425','prototype_id':'katsuragiace'}

    def test_sourced_birthday_correction_preserves_raw_and_requires_the_same_identity(self):
        from copy import deepcopy
        from pipelines.racing_pipeline.netkeiba import corrected_entrant_profiles
        key = '000a010227'
        raw = {'id': key, 'name': 'ホーレスクイン',
               'source_url': 'https://db.sp.netkeiba.com/horse/'+key+'/',
               'profile': {'生年月日': '1969年', '父': 'カバーラップ二世', '母': 'ハツピウイン'}}
        correction = {'name': raw['name'], 'reported_birthday': '1969年', 'birthday': '1960-04-16',
                      'parents': ['カバーラップ二世', 'ハツピウイン'],
                      'source': 'https://www.jbis.or.jp/horse/0000453779/'}
        original = deepcopy(raw)
        changed = corrected_entrant_profiles({key: raw}, {key: correction})[key]
        self.assertEqual(changed['profile']['生年月日'], '1960-04-16')
        self.assertEqual(changed['identity_source'], correction['source'])
        self.assertEqual(raw, original)
        for update in [{'name': '別馬'}, {'source_url': 'https://other.example/horse/'+key+'/'}]:
            other = {**raw, **update}
            self.assertEqual(corrected_entrant_profiles({key: other}, {key: correction})[key], other)
        other = {**raw, 'profile': {**raw['profile'], '母': '別の母'}}
        self.assertEqual(corrected_entrant_profiles({key: other}, {key: correction})[key], other)

    def test_parent_discovery_does_not_follow_a_younger_homonym(self):
        def parent(key):
            return {'id': key, 'name': key, 'source_url': 'https://db.sp.netkeiba.com/horse/'+key+'/'}
        child, future, old, false_ancestor, valid_ancestor = ['000a00000'+str(i) for i in range(1, 6)]
        profiles = {
            child: {'profile': {'生年月日': '1969年'}, 'parents': [parent(future), parent(old)]},
            future: {'profile': {'生年月日': '2009年'}, 'parents': [parent(false_ancestor)]},
            old: {'profile': {'生年月日': '1940年'}, 'parents': [parent(valid_ancestor)]},
        }
        corpus = {'netkeiba_entrants': profiles, 'netkeiba_races': {'race': {'entrants': [
            {'horse': {'name': child, 'url': parent(child)['source_url']}}]}}}
        planned = entrant_profile_plan(corpus, refresh=True)
        self.assertNotIn(future, planned)
        self.assertNotIn(false_ancestor, planned)
        self.assertIn(valid_ancestor, planned)

    def test_official_english_identity_finds_only_linked_parent_dependencies(self):
        from copy import deepcopy
        from types import SimpleNamespace
        from unittest.mock import patch
        registered, mother = '2002190001', '000a010b3e'
        url = 'https://db.sp.netkeiba.com/horse/' + registered + '/'
        source = 'https://www.jra.go.jp/JRADB/accessU.html?CNAME=pw01dud102002190001/98'
        child = ('<section class="ProfileHeader"><h1>Freedonia</h1></section><table>'
                 '<tr><th>生年月日</th><td>2002年2月22日</td></tr>'
                 '<tr><th>父</th><td><a href="/horse/000a000001/">Selkirk</a></td></tr>'
                 '<tr><th>母</th><td><a href="/horse/000a010b3e/">フォレストレイン</a></td></tr></table>')
        primary = {'id': registered, 'name': 'フリードニア', 'en': 'Freedonia（GB）', 'source_url': source,
                   'profile': {'生年月日': '2002年2月22日', '父': 'Selkirk', '母': 'Forest Rain'}}
        corpus = {'jra_entrants': {registered: primary},
                  'netkeiba_races': {'race': {'entrants': [{'horse': {'name': 'フリードニア', 'url': url}}]}},
                  'netkeiba_failures': {url: 'netkeiba profile identity does not match the observed horse'}}
        with patch('pipelines.synchronization.sync_racing_netkeiba.cached', return_value=child), patch('pipelines.synchronization.sync_racing_netkeiba.read_json', return_value={}):
            plan = entrant_profile_plan(corpus)
            self.assertEqual(plan[mother]['depth'], 1)
            self.assertTrue(plan[mother]['identity_dependency'])
            self.assertEqual(sum(row['depth'] == 0 for row in entrant_profile_plan(corpus, refresh=True).values()), 1)
            collect_entrant_profiles(corpus, SimpleNamespace(horse=None, refresh=False, cache_only=True, limit=10))
            self.assertNotIn(registered, corpus.get('netkeiba_entrants', {}))
        for changed in [
            {'id': '2002190002'}, {'en': 'Another Horse'}, {'en': ''},
            {'source_url': source.replace('www.jra.go.jp', 'example.com')},
            {'source_url': source.replace('2002190001', '2002190002')},
            {'profile': {**primary['profile'], '生年月日': '2002年'}},
            {'profile': {**primary['profile'], '生年月日': '2002年2月23日'}},
        ]:
            bad = deepcopy(corpus)
            bad['jra_entrants'][registered] = {**primary, **changed}
            with patch('pipelines.synchronization.sync_racing_netkeiba.cached', return_value=child):
                self.assertNotIn(mother, entrant_profile_plan(bad), changed)
        with patch('pipelines.synchronization.sync_racing_netkeiba.cached', return_value=child.replace('2002年2月22日', '2002年2月23日')):
            self.assertNotIn(mother, entrant_profile_plan(corpus))

    def test_full_date_official_english_heading_reuses_jra_identity(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        registered = '1982109004'
        url = 'https://db.sp.netkeiba.com/horse/' + registered + '/'
        source = 'https://www.jra.go.jp/JRADB/accessU.html?CNAME=pw01dud101982109004/E3'
        child = ('<section class="ProfileHeader"><h1>Our Waverley Star</h1></section><table>'
                 '<tr><th>生年月日</th><td>1982年11月16日</td></tr>'
                 '<tr><th>父</th><td><a href="/horse/000a001835/">Star Way</a></td></tr>'
                 '<tr><th>母</th><td><a href="/horse/000a013c56/">Super Show</a></td></tr></table>')
        primary = {'id': registered, 'name': 'アワウェイバリースター', 'en': 'Our Waverley Star',
                   'source_url': source,
                   'profile': {'生年月日': '1982年11月16日', '父': 'Star Way(GB)', '母': 'Super Show(GB)'}}
        corpus = {'jra_entrants': {registered: primary},
                  'netkeiba_races': {'race': {'entrants': [{'horse': {'name': 'Our Waverley Star', 'url': url}}]}},
                  'netkeiba_failures': {}}
        with patch('pipelines.synchronization.sync_racing_netkeiba.cached', return_value=child), patch('pipelines.synchronization.sync_racing_netkeiba.read_json', return_value={}):
            collect_entrant_profiles(corpus, SimpleNamespace(horse=None, refresh=False, cache_only=True, limit=10))
        self.assertEqual(corpus['netkeiba_entrants'][registered]['name'], primary['name'])
        self.assertEqual(corpus['netkeiba_entrants'][registered]['identity_source'], source)
        for changed in [
            {'id': '1982109005'},
            {'source_url': source.replace('1982109004', '1982109005')},
            {'en': 'Another Star'},
            {'profile': {**primary['profile'], '生年月日': '1982年11月17日'}},
            {'profile': {**primary['profile'], '父': 'Another Sire'}},
        ]:
            bad = {'jra_entrants': {registered: {**primary, **changed}},
                   'netkeiba_races': corpus['netkeiba_races'], 'netkeiba_failures': {}}
            with patch('pipelines.synchronization.sync_racing_netkeiba.cached', return_value=child), patch('pipelines.synchronization.sync_racing_netkeiba.read_json', return_value={}):
                collect_entrant_profiles(bad, SimpleNamespace(horse=None, refresh=False, cache_only=True, limit=10))
            self.assertNotIn(registered, bad.get('netkeiba_entrants', {}), changed)

    def test_sourced_parent_aliases_keep_same_spelled_sire_and_mare_separate(self):
        from copy import deepcopy
        sire, dam = '000a000d54', '000a0061f7'
        def profile(key, year, sex, father, mother):
            return {'id': key, 'name': 'ローズリーフII',
                    'source_url': 'https://db.sp.netkeiba.com/horse/'+key+'/',
                    'profile': {'生年月日': str(year)+'年', '性別': sex, '父': father, '母': mother},
                    'parents': [{'role': '父', 'name': father}, {'role': '母', 'name': mother}]}
        profiles = {sire: profile(sire, 1984, '牡', 'Mill Reef', 'Rose Bowl'),
                    dam: profile(dam, 1979, '牝', 'Secretariat', "Hatton's Rose")}
        aliases = {key: {'names': ['ローズリーフ', 'ローズリーフII'],
                         'born': year, 'parents': [father, mother],
                         'profile_url': profiles[key]['source_url'], 'source': source}
                   for key, year, father, mother, source in [
                       (sire, 1984, 'Mill Reef', 'Rose Bowl', 'https://www.jbis.or.jp/horse/0000295888/pedigree/'),
                       (dam, 1979, 'Secretariat', "Hatton's Rose", 'https://www.jbis.or.jp/horse/0000394267/') ]}
        sire_row = [{'role': '父', 'id': sire, 'name': 'ローズリーフII'}, {'role': '母', 'id': 'other', 'name': 'Other Mare'}]
        dam_row = [{'role': '父', 'id': 'other', 'name': 'Star Choice'}, {'role': '母', 'id': dam, 'name': 'ローズリーフII'}]
        sire_primary, dam_primary = {'父': 'ローズリーフ', '母': 'Other Mare'}, {'父': 'Star Choice', '母': 'ローズリーフ'}
        self.assertFalse(registered_parent_pair_matches(sire_primary, sire_row, profiles))
        self.assertTrue(registered_parent_pair_matches(sire_primary, sire_row, profiles, aliases))
        self.assertTrue(registered_parent_pair_matches(dam_primary, dam_row, profiles, aliases))
        for change in [{'born': 1979}, {'parents': ['Secretariat', "Hatton's Rose"]},
                       {'parents': ['Rose Bowl', 'Mill Reef']}, {'profile_url': profiles[dam]['source_url']},
                       {'source': ''}, {'source': 'http://example.test/alias'}, {'names': ['ローズリーフ']}]:
            invalid = {**aliases, sire: {**aliases[sire], **change}}
            self.assertFalse(registered_parent_pair_matches(sire_primary, sire_row, profiles, invalid), change)
        wrong_role = deepcopy(sire_row); wrong_role[0]['id'] = dam
        self.assertFalse(registered_parent_pair_matches(sire_primary, wrong_role, profiles, aliases))
        changed = deepcopy(profiles); changed[sire]['parents'][0]['name'] = 'Different Sire'
        self.assertFalse(registered_parent_pair_matches(sire_primary, sire_row, changed, aliases))

    def test_reviewed_alias_uses_only_the_same_registered_english_link(self):
        key = '000a00653e'
        url = 'https://db.sp.netkeiba.com/horse/'+key+'/'
        html = ('<section class="ProfileHeader"><h1>ウインブルドン?</h1>'
                '<a href="https://en.netkeiba.com/db/horse/'+key+'/">Wimbledon</a></section><table>'
                '<tr><th>生年月日</th><td>1987年04月13日</td></tr>'
                '<tr><th>父</th><td><a href="/horse/000a001340/">Blushing Groom</a></td></tr>'
                '<tr><th>母</th><td><a href="/horse/000a0093da/">Tournament Star</a></td></tr></table>')
        alias = {'ja': 'ウインブルドンII', 'en': 'Wimbledon', 'born': 1987,
                 'parents': ['Blushing Groom', 'Tournament Star'], 'profile_url': url,
                 'source': 'https://www.jbis.or.jp/horse/0000421332/'}
        parsed = horse_profile(html, url, alias['ja'], approved_aliases={key: alias})
        self.assertEqual((parsed['name'], parsed['en']), (alias['ja'], 'Wimbledon'))
        self.assertEqual(parsed['identity_source'], alias['source'])
        for bad in [html.replace('/horse/'+key+'/', '/horse/000a00653f/'),
                    html.replace('1987年', '1988年'), html.replace('Tournament Star', 'Different Mare'),
                    html.replace('en.netkeiba.com', 'example.test')]:
            with self.assertRaises(ValueError):
                horse_profile(bad, url, alias['ja'], approved_aliases={key: alias})
        with self.assertRaises(ValueError):
            horse_profile(html, url, alias['ja'])

    def test_reviewed_old_kana_spelling_requires_the_registered_year_and_parent_pair(self):
        key = '000a00236c'
        url = 'https://db.sp.netkeiba.com/horse/'+key+'/'
        html = ('<section class="ProfileHeader"><h1>第四ウヱツデイングサーフ</h1></section><table>'
                '<tr><th>生年月日</th><td>1930年</td></tr>'
                '<tr><th>父</th><td><a href="/horse/000a000a01/">シアンモア</a></td></tr>'
                '<tr><th>母</th><td><a href="/horse/000a000a02/">ウヱツデイングサーフ</a></td></tr></table>')
        alias = {'names': ['第四ウエツデイングサーフ', '第四ウヱツデイングサーフ'], 'born': 1930,
                 'parents': ['シアンモア', 'ウヱツデイングサーフ'], 'profile_url': url,
                 'source': 'https://www.jbis.or.jp/horse/0000375706/'}
        profile = horse_profile(html, url, alias['names'][0], approved_aliases={key: alias})
        self.assertEqual(profile['name'], alias['names'][0])
        self.assertEqual(profile['en'], '')
        self.assertEqual(profile['profile']['生年月日'], '1930年')
        for changes in [{'names': alias['names'][:1]}, {'born': 1931}, {'parents': list(reversed(alias['parents']))},
                        {'profile_url': url.replace(key, '000a00236d')}, {'source': ''}]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                horse_profile(html, url, alias['names'][0], approved_aliases={key: {**alias, **changes}})

    def test_brazilian_english_country_tag_keeps_the_registered_year_identity(self):
        key = '1997190003'
        primary = {'id': key, 'name': 'キャグニー', 'en': 'Cagney（BRZ）',
                   'source_url': 'https://www.jra.go.jp/JRADB/accessU.html?CNAME=pw01dud101997190003/33',
                   'profile': {'生年月日': '1997年10月3日', '父': 'Roy', '母': 'Donnegalle'}}
        incoming = {'id': key, 'name': 'Cagney', 'source_url': 'https://db.sp.netkeiba.com/horse/'+key+'/',
                    'profile': {'生年月日': '1997年'},
                    'parents': [{'role': '父', 'id': 'sire', 'name': 'Roy'}, {'role': '母', 'id': 'dam', 'name': 'Donnegalle'}]}
        self.assertTrue(registered_profile_identity_matches(primary, incoming, key))
        self.assertEqual(incoming['profile']['生年月日'], '1997年')
        self.assertFalse(registered_profile_identity_matches(primary, {**incoming, 'id': '1997190004'}, key))

    def test_official_full_birthday_accepts_a_separately_verified_parent_spelling(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        key, sire = '1982109005', '000a013c54'
        url = 'https://db.sp.netkeiba.com/horse/'+key+'/'
        html = ('<section class="ProfileHeader"><h1>Bonecrusher</h1></section><table>'
                '<tr><th>生年月日</th><td>1982年09月17日</td></tr>'
                '<tr><th>父</th><td><a href="/horse/'+sire+'/">Pag-Asa</a></td></tr>'
                '<tr><th>母</th><td><a href="/horse/000a01417c/">Imitation</a></td></tr></table>')
        primary = {'id': key, 'name': 'ボーンクラッシャー', 'en': 'Bonecrusher',
                   'source_url': 'https://www.jra.go.jp/JRADB/accessU.html?CNAME=pw01dud101982109005/33',
                   'profile': {'生年月日': '1982年9月17日', '父': 'PagーAsa(AUS)', '母': 'Imitation'}}
        own = {'id': sire, 'name': 'Pag-Asa', 'source_url': 'https://db.sp.netkeiba.com/horse/'+sire+'/',
               'profile': {'生年月日': '1975年', '性別': '牡', '父': 'Kaoru Star', '母': 'Admire'},
               'parents': [{'role': '父', 'id': '000a001af4', 'name': 'Kaoru Star', 'source_url': 'https://db.sp.netkeiba.com/horse/000a001af4/'},
                           {'role': '母', 'id': '000a013c53', 'name': 'Admire', 'source_url': 'https://db.sp.netkeiba.com/horse/000a013c53/'}]}
        alias = {'names': ['PagーAsa', 'Pag-Asa'], 'born': 1975, 'parents': ['Kaoru Star', 'Admire'],
                 'profile_url': own['source_url'], 'source': 'https://www.jbis.or.jp/horse/0000151253/'}
        def corpus():
            return {'jra_entrants': {key: primary}, 'netkeiba_entrants': {sire: own},
                    'netkeiba_races': {'race': {'entrants': [{'horse': {'name': 'Bonecrusher', 'url': url}}]}},
                    'netkeiba_failures': {}}
        args = SimpleNamespace(horse=None, refresh=False, cache_only=True, limit=1)
        for aliases, accepted in [({sire: alias}, True), ({}, False), ({sire: {**alias, 'born': 1974}}, False)]:
            data = corpus()
            config = {'source_identities': {'netkeiba_profile_aliases': aliases}}
            with patch('pipelines.synchronization.sync_racing_netkeiba.cached', return_value=html), patch('pipelines.synchronization.sync_racing_netkeiba.read_json', return_value=config):
                collect_entrant_profiles(data, args)
            self.assertEqual(key in data['netkeiba_entrants'], accepted)
            if accepted:
                self.assertEqual(data['netkeiba_entrants'][key]['name'], primary['name'])
                self.assertEqual(data['netkeiba_entrants'][key]['en'], 'Bonecrusher')

    def test_bilingual_parent_names_require_the_linked_parent_registration(self):
        primary = {'父': 'Cozzene', '母': 'Jacky Max'}
        parents = [{'role': '父', 'id': '000a001bda', 'name': 'Cozzene'},
                   {'role': '母', 'id': '000a0001a5', 'name': 'ジャッキーマックス'}]
        own = {'id': '000a0001a5', 'name': 'ジャッキーマックス', 'en': 'Jacky Max',
               'source_url': 'https://db.sp.netkeiba.com/horse/000a0001a5/'}
        self.assertFalse(registered_parent_pair_matches(primary, parents))
        self.assertTrue(registered_parent_pair_matches(primary, parents, {'000a0001a5': own}))
        for changed in [{'id': 'different'}, {'en': 'Another Mare'}, {'source_url': 'https://db.sp.netkeiba.com/horse/different/'}]:
            self.assertFalse(registered_parent_pair_matches(primary, parents, {'000a0001a5': {**own, **changed}}))
        self.assertFalse(registered_parent_pair_matches(primary, []))

    def test_numbered_mare_spelling_requires_her_registered_grandparent_pair(self):
        primary = {'父': 'Marju', '母': 'ジョコンダ2', '母の父': 'Rossini', '母の母': 'La Joconde'}
        parents = [{'role': '父', 'id': 'sire', 'name': 'Marju'}, {'role': '母', 'id': '000a011cf6', 'name': 'ジョコンダII'}]
        own = {'id': '000a011cf6', 'name': 'ジョコンダII', 'source_url': 'https://db.sp.netkeiba.com/horse/000a011cf6/',
               'profile': {'生年月日': '2003年3月28日', '父': 'Rossini', '母': 'La Joconde'},
               'parents': [{'role': '父', 'id': '000a0002aa', 'name': 'Rossini'},
                           {'role': '母', 'id': '000a0002bb', 'name': 'La Joconde'}]}
        grandparents = {
            '000a0002aa': {'id': '000a0002aa', 'name': 'Rossini', 'source_url': 'https://db.sp.netkeiba.com/horse/000a0002aa/'},
            '000a0002bb': {'id': '000a0002bb', 'name': 'La Joconde', 'source_url': 'https://db.sp.netkeiba.com/horse/000a0002bb/'},
        }
        known = {own['id']: own, **grandparents}
        self.assertFalse(registered_parent_pair_matches(primary, parents))
        self.assertTrue(registered_parent_pair_matches(primary, parents, known))
        for change in [{'母の母': ''}, {'母の父': 'Another Sire'}, {'母': '別馬2'}]:
            self.assertFalse(registered_parent_pair_matches({**primary, **change}, parents, known))
        year_only = {**own, 'profile': {**own['profile'], '生年月日': '2003年'}}
        self.assertTrue(registered_parent_pair_matches(primary, parents, {**known, own['id']: year_only}))
        self.assertEqual(year_only['profile']['生年月日'], '2003年')
        for birthday in ['', '2003年頃', '不明']:
            wrong = {**own, 'profile': {**own['profile'], '生年月日': birthday}}
            self.assertFalse(registered_parent_pair_matches(primary, parents, {**known, own['id']: wrong}))
        wrong = {**year_only, 'profile': {**year_only['profile'], '母': 'Other Mare'}}
        self.assertFalse(registered_parent_pair_matches(primary, parents, {**known, own['id']: wrong}))
        wrong = {**own, 'name': 'Other Mare'}
        self.assertFalse(registered_parent_pair_matches(primary, parents, {**known, own['id']: wrong}))
        wrong = {**own, 'parents': [{**own['parents'][0], 'id': '000a0002cc'} , own['parents'][1]]}
        self.assertFalse(registered_parent_pair_matches(primary, parents, {**known, own['id']: wrong}))

    def test_parent_typography_keeps_lineage_numbers_and_apostrophes(self):
        primary = {'父': 'Val de l′Orne', '母': 'Royal Mare'}
        parents = [{'role': '父', 'id': 'sire', 'name': "Val de l'Orne"},
                   {'role': '母', 'id': 'dam', 'name': 'Royal Mare'}]
        self.assertTrue(registered_parent_pair_matches(primary, parents))
        father = {'id': 'sire', 'name': 'ロイヤルアカデミーII',
                  'source_url': 'https://db.sp.netkeiba.com/horse/sire/',
                  'profile': {'生年月日': '1987年2月21日', '父': 'Nijinsky', '母': 'Crimson Saint'},
                  'parents': [{'role': '父', 'id': 'g-sire', 'name': 'Nijinsky'},
                              {'role': '母', 'id': 'g-dam', 'name': 'Crimson Saint'}]}
        self.assertTrue(registered_parent_pair_matches(
            {'父': 'ロイヤルアカデミー２', '母': 'Royal Mare'},
            [{'role': '父', 'id': 'sire', 'name': 'ロイヤルアカデミーII'},
             {'role': '母', 'id': 'dam', 'name': 'Royal Mare'}], {'sire': father}))
        self.assertFalse(registered_parent_pair_matches(
            {'父': 'ロイヤルアカデミー２', '母': 'Royal Mare'},
            [{'role': '父', 'id': 'sire', 'name': 'ロイヤルアカデミーII'},
             {'role': '母', 'id': 'dam', 'name': 'Royal Mare'}]))
        for primary_name, observed_name in [
            ('ロイヤルアカデミー', 'ロイヤルアカデミーII'),
            ('ロイヤルアカデミー2', 'ロイヤルアカデミー'),
            ('Hawaii2', 'HawaiiII'),
            ('ロイヤルアカデミー〓', 'ロイヤルアカデミーII'),
        ]:
            self.assertFalse(registered_parent_pair_matches(
                {'父': primary_name, '母': 'Other Mare'},
                [{'role': '父', 'id': 'sire', 'name': observed_name},
                 {'role': '母', 'id': 'dam', 'name': 'Other Mare'}]))

    def test_year_only_netkeiba_birthday_requires_strict_registered_identity(self):
        from copy import deepcopy
        registered = '1982103448'
        primary = {'id': registered, 'name': 'シリウスシンボリ',
                   'profile': {'生年月日': '1982年3月26日', '父': 'モガミ', '母': 'スイートエマ'}}
        incoming = {'id': registered, 'name': 'シリウスシンボリ',
                    'source_url': 'https://db.sp.netkeiba.com/horse/'+registered+'/',
                    'profile': {'生年月日': '1982年'},
                    'parents': [{'role': '父', 'id': 'sire', 'name': 'モガミ'},
                                {'role': '母', 'id': 'dam', 'name': 'スイートエマ'}]}
        self.assertTrue(registered_profile_identity_matches(primary, incoming, registered))
        self.assertEqual(incoming['profile']['生年月日'], '1982年')
        bare_year = {**incoming, 'profile': {'生年月日': '1982'}}
        bare_original = deepcopy(bare_year)
        self.assertTrue(registered_profile_identity_matches(primary, bare_year, registered))
        self.assertEqual(bare_year, bare_original)
        for change in [
            {'primary_id': 'other'},
            {'id': 'other'},
            {'name': '別馬'},
            {'source_url': 'https://db.sp.netkeiba.com/horse/other/'},
            {'profile': {'生年月日': ''}},
            {'profile': {'生年月日': '1983年'}},
            {'profile': {'生年月日': '1982年3月27日'}},
            {'parents': [{**incoming['parents'][0]}, {'role': '母', 'id': 'dam', 'name': '別の母'}]},
        ]:
            changed_primary = {**primary, 'id': change.get('primary_id', registered)}
            changed = {**incoming, **{key: value for key, value in change.items() if key != 'primary_id'}}
            original_primary, original_incoming = deepcopy(changed_primary), deepcopy(changed)
            self.assertFalse(registered_profile_identity_matches(changed_primary, changed, registered), change)
            self.assertEqual(changed_primary, original_primary)
            self.assertEqual(changed, original_incoming)

    def test_year_only_official_english_identity_requires_exact_jra_cname(self):
        from copy import deepcopy
        registered = '1985109004'
        primary = {'id': registered, 'name': 'アルワウーシュ', 'en': 'Alwuhush',
                   'source_url': 'https://www.jra.go.jp/JRADB/accessU.html?CNAME=pw01dud101985109004/87',
                   'profile': {'生年月日': '1985年3月10日', '父': 'Nureyev', '母': 'Beaming Bride'}}
        incoming = {'id': registered, 'name': 'Alwuhush',
                    'source_url': 'https://db.sp.netkeiba.com/horse/'+registered+'/',
                    'profile': {'生年月日': '1985年'},
                    'parents': [{'role': '父', 'id': 'sire', 'name': 'Nureyev'},
                                {'role': '母', 'id': 'dam', 'name': 'Beaming Bride'}]}
        original_primary, original_incoming = deepcopy(primary), deepcopy(incoming)
        self.assertTrue(registered_profile_identity_matches(primary, incoming, registered))
        self.assertEqual(primary, original_primary)
        self.assertEqual(incoming, original_incoming)
        cases = [
            ({'id': 'other'}, {}),
            ({}, {'id': 'other'}),
            ({'source_url': primary['source_url'].replace('www.jra.go.jp', 'example.com')}, {}),
            ({'source_url': primary['source_url'].replace(registered, '1985109005')}, {}),
            ({'en': 'Another Horse'}, {}),
            ({'profile': {'生年月日': '1990年2月31日', '父': 'Nureyev', '母': 'Beaming Bride'}}, {}),
            ({'profile': {'生年月日': '1985年3月10日', '父': '', '母': 'Beaming Bride'}}, {}),
            ({}, {'profile': {'生年月日': '1986年'}}),
            ({}, {'profile': {'生年月日': '1985年3月11日'}}),
            ({}, {'parents': [{**incoming['parents'][0]}, {'role': '母', 'id': 'dam', 'name': 'Other Mare'}]}),
        ]
        for primary_change, incoming_change in cases:
            changed_primary, changed = {**primary, **primary_change}, {**incoming, **incoming_change}
            original_primary, original_incoming = deepcopy(changed_primary), deepcopy(changed)
            self.assertFalse(registered_profile_identity_matches(changed_primary, changed, registered),
                             (primary_change, incoming_change))
            self.assertEqual(changed_primary, original_primary)
            self.assertEqual(changed, original_incoming)

    def test_identity_fallback_does_not_accept_incomplete_primary_or_wrong_cname(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        registered = '1985109004'; url = 'https://db.sp.netkeiba.com/horse/'+registered+'/'
        html = ('<section class="ProfileHeader"><h1>Alwuhush</h1></section><table>'
                '<tr><th>生年月日</th><td>1985年</td></tr>'
                '<tr><th>父</th><td><a href="/horse/sire/">Nureyev</a></td></tr>'
                '<tr><th>母</th><td><a href="/horse/dam/">Beaming Bride</a></td></tr></table>')
        source = 'https://www.jra.go.jp/JRADB/accessU.html?CNAME=pw01dud101985109004/87'
        primary = {'id': registered, 'name': 'アルワウーシュ', 'en': 'Alwuhush', 'source_url': source,
                   'profile': {'生年月日': '1985年3月10日', '父': 'Nureyev', '母': 'Beaming Bride'}}
        for changed in [
            {**primary, 'profile': {'生年月日': '1985年', '父': 'Nureyev', '母': 'Beaming Bride'}},
            {**primary, 'source_url': source.replace('1985109004', '1985109005')},
        ]:
            corpus = {'jra_entrants': {registered: changed},
                      'netkeiba_races': {'race': {'entrants': [{'horse': {'name': changed['name'], 'url': url}}]}},
                      'netkeiba_failures': {url: 'netkeiba profile identity does not match the observed horse'}}
            args = SimpleNamespace(horse=None, refresh=False, cache_only=True, limit=1)
            with patch('pipelines.synchronization.sync_racing_netkeiba.cached', return_value=html), patch('pipelines.synchronization.sync_racing_netkeiba.read_json', return_value={}):
                collect_entrant_profiles(corpus, args)
            self.assertNotIn(registered, corpus.get('netkeiba_entrants', {}))

    def test_parent_dependency_collection_keeps_child_birthday_check(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        registered = '1993190011'; parent = '000a0001a5'
        url = 'https://db.sp.netkeiba.com/horse/'+registered+'/'
        parent_url = 'https://db.sp.netkeiba.com/horse/'+parent+'/'
        header = '<section class="ProfileHeader"><h1>マックスジーン</h1></section>'
        child = header+'<table><tr><th>生年月日</th><td>1993年2月21日</td></tr><tr><th>父</th><td><a href="/horse/000a001bda/">Cozzene</a></td></tr><tr><th>母</th><td><a href="/horse/000a0001a5/">ジャッキーマックス</a></td></tr></table>'
        mother = '<section class="ProfileHeader"><h1>ジャッキーマックス</h1><a href="https://en.netkeiba.com/db/horse/000a0001a5/">Jacky Max</a></section><table><tr><th>生年月日</th><td>1982年</td></tr><tr><th>父</th><td><a href="/horse/sire/">Sexton Blake</a></td></tr><tr><th>母</th><td><a href="/horse/dam/">Silver Spring</a></td></tr></table>'
        for html, valid in [(child, True), (child.replace('2月21日', '2月22日'), False)]:
            corpus = {'jra_entrants': {registered: {'name': 'マックスジーン', 'profile': {'生年月日': '1993年2月21日', '父': 'Cozzene', '母': 'Jacky Max'}}},
                      'netkeiba_races': {'race': {'entrants': [{'horse': {'name': 'マックスジーン', 'url': url}}]}},
                      'netkeiba_failures': {url: 'Entrant birthday or parent pair conflicts with the JRA profile'}}
            pages = {url: html, parent_url: mother}
            with patch('pipelines.synchronization.sync_racing_netkeiba.cached', side_effect=lambda source, **kwargs: pages.get(source, '')), patch('pipelines.synchronization.sync_racing_netkeiba.read_json', return_value={}):
                self.assertEqual(parent in entrant_profile_plan(corpus), valid)
                collect_entrant_profiles(corpus, SimpleNamespace(horse=None, refresh=False, cache_only=True, limit=10))
            self.assertEqual(registered in corpus.get('netkeiba_entrants', {}), valid)

    def test_jra_overseas_date_matching_reuses_the_local_start_in_generation_and_planning(self):
        row = {'date':'1986-10-06','track':'仏','name':'凱旋門賞(G','grade':'GⅠ','distance':2400,'place':'14',
               'record_source':'https://www.jra.go.jp/JRADB/accessU.html?CNAME=example'}
        local = {'date':'1986-10-05','name':'凱旋門賞','grade':'GI','distance':2400,'place':'14',
                 'race_id':'known','source_url':'https://www.ahonoora.com/arc_1986.html'}
        self.assertEqual(jra_local_reference(row,[local]),local)
        for change in [{'track':'東京'}, {'date':'1986-10-07'}, {'grade':'GII'}, {'place':'13'},
                       {'name':'別の海外競走'}, {'record_source':'https://other.example/summary'}, {'race_id':'linked'}]:
            self.assertIsNone(jra_local_reference({**row,**change},[local]))
        self.assertIsNone(jra_local_reference(row,[local,local]))
        horses = {'new':{'netkeiba':'https://db.sp.netkeiba.com/horse/1982103448/','cids':['character']}}
        history = {'careers':{'new':{'records':[local]}},'supplemental_races':{'known':{
            'date':local['date'],'name':local['name'],'distance':2400,
            'entrants':[{'prototype_id':'new','place':'14','horse':{}}]}}}
        corpus = {'jra_horses':{'new':{'records':[row]}}}
        planned,_ = source_plan(horses,corpus,history,{},{})
        self.assertFalse(planned)
        self.assertEqual(corpus['jra_horses']['new']['records'][0]['date'],'1986-10-06')

    def test_complete_same_start_is_not_recollected_for_a_conflicting_summary_placing(self):
        from copy import deepcopy
        horses = {'new':{'netkeiba':'https://db.sp.netkeiba.com/horse/1982103448/','cids':['character']}}
        record = {'date':'1987-04-12','name':'アルクール賞','track':'仏','place':'7','distance':2000,'field':13}
        race = {'date':record['date'],'name':record['name'],'course':'ロンシャン','distance':2000,'field':13,
                'entrants':[{'prototype_id':'new','place':'8','horse':{}}]}
        corpus = {'jra_horses':{'new':{'records':[record]}}}
        history = {'supplemental_races':{'known':race}}
        planned,_ = source_plan(horses,corpus,history,{},{})
        self.assertFalse(planned)
        self.assertEqual(record['place'],'7')
        for change in [{'name':'別の競走'}, {'distance':2100}, {'field':12}, {'track':'東京'}]:
            other=deepcopy(corpus);other['jra_horses']['new']['records']=[{**record,**change}]
            planned,_=source_plan(horses,other,history,{},{})
            self.assertEqual(len(planned['new']['missing']),1)

    def test_missing_work_uses_the_approved_local_career_date(self):
        horses = {'new':{'netkeiba':'https://db.sp.netkeiba.com/horse/1980101425/','cids':['character']}}
        historical = {'careers':{'new':{'source_url':'career','records':[{'date':'1989-01-08','place':'1','name':'Race','source_url':'career'}]}},
                      'supplemental_races':{'race':{'date':'1989-01-28','entrants':[{'place':'1','prototype_id':'new','horse':{}}]}}}
        overrides = {'horses':{'new':{'career_updates':{'1989-01-08':{'date':'1989-01-28','source':'official'}}}}}
        pending,covered = source_plan(horses,{},historical,{},overrides)
        self.assertFalse(pending)
        self.assertIn(('new','1989-01-28','1'),covered)
        self.assertEqual(historical['careers']['new']['records'][0]['date'],'1989-01-08')

    def test_dated_correction_can_target_a_linked_result_without_changing_other_sources(self):
        from pipelines.racing_pipeline.sources import corrected_career_record
        row={'date':'1969-03-20','place':'1','source_url':'archive-result'}
        updates={'1969-03-20':{'date':'1969-03-30','record_source':'archive-result','source':'verified-result'}}
        corrected=corrected_career_record(row,'career',updates)
        self.assertEqual(corrected['date'],'1969-03-30')
        self.assertEqual(corrected['reported_date'],'1969-03-20')
        self.assertEqual(corrected['record_source'],'archive-result')
        self.assertEqual(row['date'],'1969-03-20')
        other={**row,'source_url':'independent-result'}
        self.assertIs(corrected_career_record(other,'career',updates),other)
        self.assertNotIn('reported_date',corrected_career_record({**row,'date':'1968-03-20'},'career',updates))

    def test_public_profile_retries_one_connection_error_without_retrying_access_failures(self):
        from pipelines.synchronization.sync_racing_netkeiba import fetch_public_profile
        from unittest.mock import patch
        url = 'https://db.sp.netkeiba.com/horse/1982105010/'
        with patch('pipelines.synchronization.sync_racing_netkeiba.fetch', side_effect=[OSError('curl: (56) Connection reset'), '<html>profile</html>']) as read, \
             patch('pipelines.synchronization.sync_racing_netkeiba.time.sleep') as pause:
            self.assertEqual(fetch_public_profile(url), '<html>profile</html>')
            self.assertEqual(read.call_count, 2)
            pause.assert_called_once_with(1.2)
        for error in [OSError('curl: (22) HTTP 403'), ValueError('Source returned an access verification page')]:
            with patch('pipelines.synchronization.sync_racing_netkeiba.fetch', side_effect=error) as read, patch('pipelines.synchronization.sync_racing_netkeiba.time.sleep') as pause:
                with self.assertRaises(type(error)): fetch_public_profile(url)
                read.assert_called_once_with(url, refresh=False)
                pause.assert_not_called()
        with patch('pipelines.synchronization.sync_racing_netkeiba.fetch', side_effect=OSError('curl: (28) Timeout')) as read, patch('pipelines.synchronization.sync_racing_netkeiba.time.sleep'):
            with self.assertRaises(OSError): fetch_public_profile(url)
            self.assertEqual(read.call_count, 2)

    def test_profile_transport_failure_uses_configured_session_but_access_checks_stop(self):
        from unittest.mock import patch
        from types import SimpleNamespace
        url = 'https://db.sp.netkeiba.com/horse/1982105010/'
        html = '<section class="ProfileHeader"><h1>ビンゴチムール</h1></section><table><tr><th>生年月日</th><td>1982年</td></tr><tr><th>父</th><td><a href="/horse/000a00044f/">キングオブダービー</a></td></tr><tr><th>母</th><td><a href="/horse/1955106791/">ビンゴモレロ</a></td></tr></table>'
        planned = {'1982105010':{'url':url,'name':'ビンゴチムール'}}
        args = SimpleNamespace(horse=None,refresh=False,cache_only=False,limit=1)
        def exercise(failure):
            corpus = {}; cache = {}
            with patch('pipelines.synchronization.sync_racing_netkeiba.entrant_profile_plan', side_effect=[planned,{}]), \
                 patch('pipelines.synchronization.sync_racing_netkeiba.read_json', return_value={}), \
                 patch('pipelines.synchronization.sync_racing_netkeiba.cached', side_effect=lambda source, **kwargs:cache.get(source,'')), \
                 patch('pipelines.synchronization.sync_racing_netkeiba.fetch', side_effect=failure), \
                 patch('pipelines.synchronization.sync_racing_netkeiba.READY') as ready, \
                 patch('pipelines.synchronization.sync_racing_netkeiba.browser_fetch', side_effect=lambda *args:cache.update({url:html})) as browser:
                ready.exists.return_value = True
                error = collect_entrant_profiles(corpus,args)
            return corpus,error,browser
        corpus,error,browser = exercise(OSError('transport unavailable'))
        self.assertFalse(error)
        browser.assert_called_once_with([url],False)
        self.assertIn('1982105010',corpus['netkeiba_entrants'])
        self.assertFalse(corpus['netkeiba_failures'])
        corpus,error,browser = exercise(ValueError('Source returned an access verification page'))
        self.assertTrue(error)
        browser.assert_not_called()
        self.assertFalse(corpus.get('netkeiba_entrants'))

    def test_isolated_profile_connection_failure_does_not_block_the_next_identity(self):
        from unittest.mock import patch
        from types import SimpleNamespace
        failed = 'https://db.sp.netkeiba.com/horse/1994108661/'
        url = 'https://db.sp.netkeiba.com/horse/1982105010/'
        planned = {'1994108661': {'url': failed, 'name': '未取得'},
                   '1982105010': {'url': url, 'name': 'ビンゴチムール'}}
        html = '<section class="ProfileHeader"><h1>ビンゴチムール</h1></section><table><tr><th>生年月日</th><td>1982年</td></tr><tr><th>父</th><td><a href="/horse/000a00044f/">キングオブダービー</a></td></tr><tr><th>母</th><td><a href="/horse/1955106791/">ビンゴモレロ</a></td></tr></table>'
        corpus = {}
        with patch('pipelines.synchronization.sync_racing_netkeiba.entrant_profile_plan', side_effect=[planned, {}]), \
             patch('pipelines.synchronization.sync_racing_netkeiba.read_json', return_value={}), \
             patch('pipelines.synchronization.sync_racing_netkeiba.cached', return_value=''), \
             patch('pipelines.synchronization.sync_racing_netkeiba.fetch_public_profile', side_effect=[OSError('curl: (56) Connection reset'), html]) as read, \
             patch('pipelines.synchronization.sync_racing_netkeiba.READY') as ready, \
             patch('pipelines.synchronization.sync_racing_netkeiba.browser_fetch', side_effect=RuntimeError('netkeiba browser stopped (transport error; '+failed+')')) as browser, \
             patch('pipelines.synchronization.sync_racing_netkeiba.time.sleep'):
            ready.exists.return_value = True
            error = collect_entrant_profiles(corpus, SimpleNamespace(horse=None, refresh=False, cache_only=False, limit=2))
        self.assertTrue(error)
        self.assertEqual([call.args[0] for call in read.call_args_list], [failed, url])
        browser.assert_called_once_with([failed], False)
        self.assertIn('1982105010', corpus['netkeiba_entrants'])
        self.assertNotIn('1994108661', corpus['netkeiba_entrants'])
        self.assertEqual(set(corpus['netkeiba_failures']), {failed})

    def test_member_result_update_reuses_a_profile_batch_without_repeated_public_timeouts(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        url = 'https://db.sp.netkeiba.com/horse/1982105010/'
        following = 'https://db.sp.netkeiba.com/horse/1994108661/'
        planned = {'1982105010': {'url': url, 'name': 'ビンゴチムール'},
                   '1994108661': {'url': following, 'name': '未取得'}}
        html = '<section class="ProfileHeader"><h1>ビンゴチムール</h1></section><table><tr><th>生年月日</th><td>1982年</td></tr><tr><th>父</th><td><a href="/horse/000a00044f/">キングオブダービー</a></td></tr><tr><th>母</th><td><a href="/horse/1955106791/">ビンゴモレロ</a></td></tr></table>'
        cache = {}; corpus = {}
        with patch('pipelines.synchronization.sync_racing_netkeiba.entrant_profile_plan', side_effect=[planned, {}]), \
             patch('pipelines.synchronization.sync_racing_netkeiba.read_json', return_value={}), \
             patch('pipelines.synchronization.sync_racing_netkeiba.cached', side_effect=lambda source, **kwargs: cache.get(source, '')), \
             patch('pipelines.synchronization.sync_racing_netkeiba.fetch_public_profile', side_effect=OSError('curl: (28) Timeout')) as public, \
             patch('pipelines.synchronization.sync_racing_netkeiba.READY') as ready, \
             patch('pipelines.synchronization.sync_racing_netkeiba.browser_fetch', side_effect=lambda *args: cache.update({url: html})) as browser:
            ready.exists.return_value = True
            error = collect_entrant_profiles(corpus, SimpleNamespace(horse=None, refresh=False, cache_only=False, fields=True, limit=2))
        self.assertFalse(error)
        browser.assert_called_once_with([url, following], False)
        public.assert_not_called()
        self.assertEqual(set(corpus['netkeiba_entrants']), {'1982105010'})

    def test_browser_profile_batch_preserves_partial_results_after_a_source_stop(self):
        from unittest.mock import patch
        from types import SimpleNamespace
        url = 'https://db.sp.netkeiba.com/horse/1982105010/'
        following = 'https://db.sp.netkeiba.com/horse/1994108661/'
        planned = {'1982105010': {'url': url, 'name': 'ビンゴチムール'},
                   '1994108661': {'url': following, 'name': '未取得'}}
        html = '<section class="ProfileHeader"><h1>ビンゴチムール</h1></section><table><tr><th>生年月日</th><td>1982年</td></tr><tr><th>父</th><td><a href="/horse/000a00044f/">キングオブダービー</a></td></tr><tr><th>母</th><td><a href="/horse/1955106791/">ビンゴモレロ</a></td></tr></table>'
        cache = {}; corpus = {}
        def partial_batch(*args):
            cache[url] = html
            raise RuntimeError('netkeiba source unavailable (HTTP 429); collection stopped')
        with patch('pipelines.synchronization.sync_racing_netkeiba.entrant_profile_plan', side_effect=[planned, {}]), \
             patch('pipelines.synchronization.sync_racing_netkeiba.read_json', return_value={}), \
             patch('pipelines.synchronization.sync_racing_netkeiba.cached', side_effect=lambda source, **kwargs: cache.get(source, '')), \
             patch('pipelines.synchronization.sync_racing_netkeiba.fetch_public_profile') as public, \
             patch('pipelines.synchronization.sync_racing_netkeiba.READY') as ready, \
             patch('pipelines.synchronization.sync_racing_netkeiba.browser_fetch', side_effect=partial_batch) as browser:
            ready.exists.return_value = True
            error = collect_entrant_profiles(corpus, SimpleNamespace(horse=None, refresh=False, cache_only=False, profiles_browser=True, limit=2))
        browser.assert_called_once_with([url, following], False)
        public.assert_not_called()
        self.assertIn('HTTP 429', error)
        self.assertEqual(set(corpus['netkeiba_entrants']), {'1982105010'})

    def test_browser_profiles_continue_after_an_isolated_transport_stop(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        failed = 'https://db.sp.netkeiba.com/horse/1994108661/'
        url = 'https://db.sp.netkeiba.com/horse/1982105010/'
        planned = {'1994108661': {'url': failed, 'name': '未取得'},
                   '1982105010': {'url': url, 'name': 'ビンゴチムール'}}
        html = '<section class="ProfileHeader"><h1>ビンゴチムール</h1></section><table><tr><th>生年月日</th><td>1982年</td></tr><tr><th>父</th><td><a href="/horse/000a00044f/">キングオブダービー</a></td></tr><tr><th>母</th><td><a href="/horse/1955106791/">ビンゴモレロ</a></td></tr></table>'
        message = 'netkeiba browser stopped (timeout; '+failed+'); previously cached pages remain available'
        corpus = {}; cache = {}
        def batch(urls, refresh):
            if failed in urls: raise RuntimeError(message)
            cache[url] = html
        with patch('pipelines.synchronization.sync_racing_netkeiba.entrant_profile_plan', side_effect=[planned, {}]), \
             patch('pipelines.synchronization.sync_racing_netkeiba.read_json', return_value={}), \
             patch('pipelines.synchronization.sync_racing_netkeiba.cached', side_effect=lambda source, **kwargs: cache.get(source, '')), \
             patch('pipelines.synchronization.sync_racing_netkeiba.READY') as ready, \
             patch('pipelines.synchronization.sync_racing_netkeiba.browser_fetch', side_effect=batch) as browser, \
             patch('pipelines.synchronization.sync_racing_netkeiba.time.sleep'):
            ready.exists.return_value = True
            args = SimpleNamespace(horse=None, refresh=False, cache_only=False, profiles_browser=True, limit=2)
            self.assertEqual(collect_entrant_profiles(corpus, args), message)
        self.assertEqual([call.args[0] for call in browser.call_args_list], [[failed, url], [url]])
        self.assertEqual(set(corpus['netkeiba_entrants']), {'1982105010'})
        self.assertEqual(corpus['netkeiba_failures'], {failed: message})

    def test_browser_profile_outage_stops_after_three_consecutive_failures(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        planned = {str(i): {'url': 'https://db.sp.netkeiba.com/horse/'+str(i)+'/', 'name': '未取得'} for i in range(4)}
        def batch(urls, refresh):
            raise RuntimeError('netkeiba browser stopped (transport error; '+urls[0]+'); previously cached pages remain available')
        corpus = {'netkeiba_entrants': {'accepted': {'name': '既有档案'}}}
        with patch('pipelines.synchronization.sync_racing_netkeiba.entrant_profile_plan', return_value=planned), \
             patch('pipelines.synchronization.sync_racing_netkeiba.read_json', return_value={}), \
             patch('pipelines.synchronization.sync_racing_netkeiba.cached', return_value=''), \
             patch('pipelines.synchronization.sync_racing_netkeiba.READY') as ready, \
             patch('pipelines.synchronization.sync_racing_netkeiba.browser_fetch', side_effect=batch) as browser, \
             patch('pipelines.synchronization.sync_racing_netkeiba.time.sleep'):
            ready.exists.return_value = True
            args = SimpleNamespace(horse=None, refresh=False, cache_only=False, profiles_browser=True, limit=4)
            self.assertTrue(collect_entrant_profiles(corpus, args))
        self.assertEqual(browser.call_count, 3)
        self.assertEqual(set(corpus['netkeiba_failures']), {planned[str(i)]['url'] for i in range(3)})
        self.assertEqual(corpus['netkeiba_entrants'], {'accepted': {'name': '既有档案'}})

    def test_browser_profile_stop_defers_the_failed_identity_on_the_next_batch(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        failed = 'https://db.sp.netkeiba.com/horse/1977103951/'
        following = 'https://db.sp.netkeiba.com/horse/1979106094/'
        planned = {'a': {'url': failed, 'name': '未取得'}, 'b': {'url': following, 'name': '次の馬'}}
        corpus = {}
        message = 'netkeiba browser stopped (member page unavailable; '+failed+'; source redirected to www.netkeiba.com)'
        with patch('pipelines.synchronization.sync_racing_netkeiba.entrant_profile_plan', return_value=planned), \
             patch('pipelines.synchronization.sync_racing_netkeiba.read_json', return_value={}), \
             patch('pipelines.synchronization.sync_racing_netkeiba.cached', return_value=''), \
             patch('pipelines.synchronization.sync_racing_netkeiba.READY') as ready, \
             patch('pipelines.synchronization.sync_racing_netkeiba.browser_fetch', side_effect=[RuntimeError(message), None]) as browser:
            ready.exists.return_value = True
            args = SimpleNamespace(horse=None, refresh=False, cache_only=False, profiles_browser=True, limit=2)
            self.assertEqual(collect_entrant_profiles(corpus, args), message)
            self.assertEqual(corpus['netkeiba_failures'][failed], message)
            collect_entrant_profiles(corpus, args)
        self.assertEqual(browser.call_args_list[0].args[0], [failed, following])
        self.assertEqual(browser.call_args_list[1].args[0], [following, failed])

    def test_profile_connection_outage_is_bounded_and_access_checks_stop_immediately(self):
        from unittest.mock import patch
        from types import SimpleNamespace
        planned = {str(i): {'url': 'https://db.sp.netkeiba.com/horse/'+str(i)+'/', 'name': '未取得'} for i in range(4)}
        for failure, expected in [(OSError('curl: (28) Timeout'), 3),
                                  (OSError('curl: (22) HTTP 429'), 1),
                                  (ValueError('Source returned an access verification page'), 1)]:
            with self.subTest(failure=str(failure)), \
                 patch('pipelines.synchronization.sync_racing_netkeiba.entrant_profile_plan', side_effect=[planned, {}]), \
                 patch('pipelines.synchronization.sync_racing_netkeiba.read_json', return_value={}), \
                 patch('pipelines.synchronization.sync_racing_netkeiba.cached', return_value=''), \
                 patch('pipelines.synchronization.sync_racing_netkeiba.fetch_public_profile', side_effect=failure) as read, \
                 patch('pipelines.synchronization.sync_racing_netkeiba.READY') as ready, \
                 patch('pipelines.synchronization.sync_racing_netkeiba.time.sleep'):
                ready.exists.return_value = False
                corpus = {'netkeiba_entrants': {'accepted': {'name': '既存档案'}}}
                error = collect_entrant_profiles(corpus, SimpleNamespace(horse=None, refresh=False, cache_only=False, limit=4))
            self.assertTrue(error)
            self.assertEqual(read.call_count, expected)
            self.assertEqual(corpus['netkeiba_entrants'], {'accepted': {'name': '既存档案'}})

    def test_entrant_profile_uses_direct_parents_instead_of_maternal_grandsire_or_siblings(self):
        html = '''<section class="ProfileHeader"><h1>ビンゴチムール</h1><div class="Data">
        <span><a href="https://en.netkeiba.com/db/horse/1982105010/">Bingo Timur</a></span><span>牡</span><span>黒鹿毛</span></div></section>
        <table><tr><th>父</th><td><a href="/horse/000a00044f/">キングオブダービー</a></td></tr>
        <tr><th>母</th><td><a href="/horse/1955106791/">ビンゴモレロ</a><p>母父:<a href="/horse/000a000409/">デュール</a></p></td></tr>
        <tr><th>兄弟馬</th><td><a href="/horse/1991100440/">メイショウユウシ</a></td></tr>
        <tr><th>生年月日</th><td>1982年</td></tr></table>'''
        url = 'https://db.sp.netkeiba.com/horse/1982105010/'
        profile = horse_profile(html, url, 'ビンゴチムール')
        self.assertEqual([parent['id'] for parent in profile['parents']], ['000a00044f', '1955106791'])
        self.assertEqual(profile['en'], 'Bingo Timur')
        self.assertEqual(horse_profile(html, url, 'Bingo Timur')['id'], profile['id'])
        old_spelling = html.replace('ビンゴチムール', 'シヤダイギヤラント')
        self.assertEqual(horse_profile(old_spelling, url, 'シヤダイギャラント')['id'], profile['id'])
        self.assertEqual(profile['profile']['生年月日'], '1982年')
        for changed in [html.replace('ProfileHeader', 'Recommendation'), html.replace('1955106791', '1982105010'), html.replace('/horse/1955106791/', '/owner/1955106791/')]:
            with self.assertRaises(ValueError): horse_profile(changed, url, 'ビンゴチムール')

    def test_english_only_profile_requires_independent_full_birthday_and_both_parents(self):
        html = '''<section class="ProfileHeader"><h1>Soi Phet</h1></section><table>
        <tr><th>生年月日</th><td>2008年4月18日</td></tr>
        <tr><th>父</th><td><a href="/horse/sire/">Tizbud</a></td></tr>
        <tr><th>母</th><td><a href="/horse/dam/">Summer Jersey</a></td></tr></table>'''
        url = 'https://db.sp.netkeiba.com/horse/000a0127d6/'
        reference = {'name': 'ソイフェット', 'source_url': 'https://www.keiba.go.jp/KeibaWeb/DataRoom/RaceHorseInfo?k_lineageLoginCode=20172406855',
                     'profile': {'生年月日': '2008.04.18生', '父': 'Tizbud', '母': 'Summer Jersey'}}
        accepted = horse_profile(html, url, 'ソイフェット', [reference])
        self.assertEqual((accepted['name'], accepted['en']), ('ソイフェット', 'Soi Phet'))
        self.assertEqual(accepted['identity_source'], reference['source_url'])
        for changed in [{'生年月日': '2008年'}, {'生年月日': '2008.04.19'}, {'母': 'Different Dam'}]:
            with self.assertRaises(ValueError):
                horse_profile(html, url, 'ソイフェット', [{**reference, 'profile': {**reference['profile'], **changed}}])
        for references in [[], [reference, reference], [{**reference, 'name': '別の馬'}], [{**reference, 'source_url': url}]]:
            with self.assertRaises(ValueError): horse_profile(html, url, 'ソイフェット', references)
        with self.assertRaises(ValueError):
            horse_profile(html.replace('Soi Phet', 'オリンパス'), url, 'ソイフェット', [reference])

    def test_reviewed_registered_alias_requires_name_year_and_both_ordered_parents(self):
        html = '''<section class="ProfileHeader"><h1>In My Cap</h1></section><table>
        <tr><th>生年月日</th><td>1982年</td></tr>
        <tr><th>父</th><td><a href="/horse/sire/">Vice Regent</a></td></tr>
        <tr><th>母</th><td><a href="/horse/dam/">Passing Look</a></td></tr></table>'''
        url = 'https://db.sp.netkeiba.com/horse/1982109002/'
        alias = {'ja': 'インマイキャップ', 'en': 'In My Cap', 'born': 1982,
                 'parents': ['Vice Regent', 'Passing Look'], 'profile_url': url,
                 'source': 'https://ibba.or.jp/pdf/production-horse-list/2025/00048.pdf'}
        aliases = {'1982109002': alias}
        result = horse_profile(html, url, 'インマイキャップ', approved_aliases=aliases)
        self.assertEqual((result['name'], result['en'], result['profile']['生年月日']),
                         ('インマイキャップ', 'In My Cap', '1982年'))
        self.assertEqual(result['identity_source'], alias['source'])
        for changed_html, changed_url, expected in [
                (html.replace('1982年', '1983年'), url, 'インマイキャップ'),
                (html.replace('Vice Regent', 'Different Sire'), url, 'インマイキャップ'),
                (html.replace('Passing Look', 'Different Dam'), url, 'インマイキャップ'),
                (html.replace('In My Cap', 'Different Horse'), url, 'インマイキャップ'),
                (html, url.replace('1982109002', '1982109003'), 'インマイキャップ'),
                (html, url, '別の馬')]:
            with self.subTest(expected=expected, changed_url=changed_url, html=changed_html):
                with self.assertRaises(ValueError):
                    horse_profile(changed_html, changed_url, expected, approved_aliases=aliases)
        for changed in [{'born': 1983}, {'parents': ['Passing Look', 'Vice Regent']},
                        {'profile_url': url.replace('1982109002', '1982109003')}, {'source': ''}]:
            with self.assertRaises(ValueError):
                horse_profile(html, url, 'インマイキャップ', approved_aliases={'1982109002': {**alias, **changed}})
        with self.assertRaises(ValueError):
            horse_profile(html, url, 'インマイキャップ')

    def test_entrant_queue_follows_only_three_ancestor_generations_and_retains_known_facts(self):
        url = lambda key: 'https://db.sp.netkeiba.com/horse/' + key + '/'
        corpus = {'netkeiba_races': {'race': {'entrants': [{'prototype_id': 'new', 'horse': {'name': 'child', 'url': url('1')}}]}},
                  'netkeiba_entrants': {str(i): {'parents': [{'id': str(i+1), 'name': str(i+1), 'source_url': url(str(i+1))}]} for i in range(1, 4)}}
        self.assertEqual(list(entrant_profile_plan(corpus)), ['4'])
        corpus['netkeiba_entrants']['4'] = {'parents': [{'id': '5', 'name': '5', 'source_url': url('5')}]}
        self.assertEqual(entrant_profile_plan(corpus), {})
        self.assertEqual(set(entrant_profile_plan(corpus, refresh=True)), {'1', '2', '3', '4'})
        self.assertEqual(entrant_profile_plan(corpus, ['other']), {})

    def test_supplemental_entrant_queue_uses_only_observed_netkeiba_horse_links(self):
        registered = '000a012345'
        url = 'https://db.sp.netkeiba.com/horse/'+registered+'/'
        historical = {'supplemental_races': {'foreign': {'date': '1987-04-12', 'entrants': [
            {'prototype_id': 'new', 'horse': {'name': 'Prototype'}},
            {'horse': {'name': 'Foreign Runner', 'url': url}},
            {'source_horse_id': '1985100177', 'registered_id': '1985100177',
             'horse': {'name': 'Other Runner', 'url': 'https://www.france-galop.com/horse/1985100177/'}},
            {'horse': {'name': 'Another Runner', 'url': 'https://db.sp.netkeiba.com.example/horse/1985100178/'}},
        ]}}}
        races = list(historical['supplemental_races'].values())
        self.assertEqual(entrant_profile_plan({}), {})
        self.assertEqual(entrant_profile_plan({}, additional_races=races), {
            registered: {'name': 'Foreign Runner', 'url': url, 'depth': 0}})
        self.assertEqual(set(entrant_profile_plan({}, ['new'], additional_races=races)), {registered})
        self.assertEqual(entrant_profile_plan({}, ['other'], additional_races=races), {})

    def test_supplemental_entrant_links_keep_three_parent_generations_and_name_conflicts(self):
        url = lambda key: 'https://db.sp.netkeiba.com/horse/'+key+'/'
        race = {'entrants': [{'prototype_id': 'new', 'horse': {'name': 'Child', 'url': url('1')}}]}
        corpus = {'netkeiba_entrants': {str(i): {'parents': [
            {'id': str(i+1), 'name': str(i+1), 'source_url': url(str(i+1))}]} for i in range(1, 5)}}
        self.assertEqual(entrant_profile_plan(corpus, additional_races=[race]), {})
        self.assertEqual(set(entrant_profile_plan(corpus, refresh=True, additional_races=[race])), {'1', '2', '3', '4'})
        corpus = {'netkeiba_races': {'known': race}}
        conflicting = {'entrants': [{'horse': {'name': 'Different Child', 'url': url('1')}}]}
        self.assertEqual(entrant_profile_plan(corpus, additional_races=[conflicting]), {})

    def test_profile_collection_reads_linked_entrants_from_other_complete_result_sources(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        registered = '000a012345'
        url = 'https://db.sp.netkeiba.com/horse/'+registered+'/'
        race = {'entrants': [{'prototype_id': 'new', 'horse': {'name': 'Prototype'}},
                             {'horse': {'name': 'Foreign Runner', 'url': url}}]}
        args = SimpleNamespace(horse=['new'], refresh=False, cache_only=True, limit=1)
        profile = {'id': registered, 'name': 'Foreign Runner', 'profile': {}, 'parents': []}
        for source in ['historical_supplemental', 'historical_races', 'regional_races', 'corpus_races']:
            with self.subTest(source=source):
                historical = {'supplemental_races' if source == 'historical_supplemental' else 'races': {'race': race}} if source.startswith('historical') else {}
                regional = {'races': {'race': race}} if source == 'regional_races' else {}
                corpus = {'races': {'race': race}} if source == 'corpus_races' else {}
                with patch('pipelines.synchronization.sync_racing_netkeiba.read_json', side_effect=lambda path, default: historical if path.name == 'historical-sources.json' else regional), \
                     patch('pipelines.synchronization.sync_racing_netkeiba.cached', return_value='<html>cached profile</html>'), \
                     patch('pipelines.synchronization.sync_racing_netkeiba.horse_profile', return_value=profile) as parse, \
                     patch('pipelines.synchronization.sync_racing_netkeiba.fetch_public_profile') as fetch_profile, \
                     patch('pipelines.synchronization.sync_racing_netkeiba.browser_fetch') as fetch_browser:
                    self.assertEqual(collect_entrant_profiles(corpus, args), '')
                self.assertEqual(corpus['netkeiba_entrants'], {registered: profile})
                self.assertEqual(parse.call_args.args[1:3], (url, 'Foreign Runner'))
                fetch_profile.assert_not_called()
                fetch_browser.assert_not_called()

    def test_plan_summary_counts_only_observed_historical_registration_links_without_collecting(self):
        import contextlib
        import io
        import json
        from copy import deepcopy
        from types import SimpleNamespace
        from unittest.mock import patch
        registered = '000a012345'
        url = 'https://db.sp.netkeiba.com/horse/'+registered+'/'
        for href, selected, expected in [(url, ['new'], 1), (url, ['other'], 0),
                                          ('https://www.france-galop.com/horse/1985100177/', ['new'], 0), ('', ['new'], 0)]:
            with self.subTest(href=href, selected=selected):
                race = {'date': '1987-04-12', 'entrants': [
                    {'prototype_id': 'new', 'place': '1', 'horse': {'name': 'Prototype'}},
                    {'place': '2', 'source_horse_id': '1985100177', 'registered_id': '1985100177',
                     'horse': {'name': 'Foreign Runner', 'url': href}}]}
                historical = {'supplemental_races': {'foreign': race}}
                original = deepcopy(historical)
                sources = {'source-records.json': {}, 'historical-sources.json': historical,
                           'regional-sources.json': {}, 'overrides.json': {}}
                output = io.StringIO()
                with patch('pipelines.synchronization.sync_racing_netkeiba.read_window', return_value={}), \
                     patch('pipelines.synchronization.sync_racing_netkeiba.read_json', side_effect=lambda path, default: sources[path.name]), \
                     patch('pipelines.synchronization.sync_racing_netkeiba.fetch') as fetch_source, \
                     patch('pipelines.synchronization.sync_racing_netkeiba.browser_fetch') as fetch_browser, \
                     patch('pipelines.synchronization.sync_racing_netkeiba.collect_entrant_profiles') as collect_profiles, \
                     patch('pipelines.synchronization.sync_racing_netkeiba.write_text') as write_source, contextlib.redirect_stdout(output):
                    collect(SimpleNamespace(horse=selected, plan=True, refresh=False, fields=False))
                self.assertEqual(json.loads(output.getvalue())['entrant_profiles_pending'], expected)
                self.assertEqual(historical, original)
                fetch_source.assert_not_called()
                fetch_browser.assert_not_called()
                collect_profiles.assert_not_called()
                write_source.assert_not_called()

    def test_parent_registrations_bind_through_a_shared_child_and_both_ordered_names(self):
        profiles = {'1': {'parents': [{'id': '2', 'name': 'Sire'}, {'id': '3', 'name': 'Dam'}]}}
        nodes = {'sire': {'en': 'Sire'}, 'dam': {'ja': 'Dam'}}
        edges = {'child': ['sire', 'dam']}
        self.assertEqual(parent_registration_links(profiles, {'1': 'child'}, nodes, edges), {'1': 'child', '2': 'sire', '3': 'dam'})
        self.assertEqual(parent_registration_links(profiles, {}, nodes, edges), {})
        self.assertEqual(parent_registration_links(profiles, {'1': 'child', '3': 'other'}, nodes, edges), {'1': 'child', '3': 'other'})

    def test_parent_registration_rejects_known_conflicts_and_cycles(self):
        def parent(pid, name, role): return {'id': pid, 'name': name, 'role': role}
        profiles = {
            'child': {'parents': [parent('new', 'Skylarking', '母'), parent('sire', 'Karim Sire', '父')]},
            'new': {'profile': {'生年月日': '1947年1月1日', '性別': '牝'},
                    'parents': [parent('mirza', 'Mirza', '父'), parent('jennie', 'Jennie', '母')]},
            'old': {'profile': {'生年月日': '1950年1月1日', '性別': '牝'},
                    'parents': [parent('precipitation', 'Precipitation', '父'), parent('woodlark', 'Woodlark', '母')]},
        }
        nodes = {'s': {'en': 'Karim Sire'}, 'd': {'en': 'Skylarking', 'born': 1950}}
        edges = {'c': ['s', 'd']}
        links = {'child': 'c', 'old': 'd'}
        self.assertNotIn('new', parent_registration_links(profiles, links, nodes, edges))
        profiles['new']['profile']['生年月日'] = '1950年1月1日'
        self.assertNotIn('new', parent_registration_links(profiles, links, nodes, edges))
        profiles['new']['parents'] = profiles['old']['parents']
        profiles['new']['profile']['性別'] = '牡'
        self.assertNotIn('new', parent_registration_links(profiles, links, nodes, edges))
        profiles['new']['profile']['性別'] = '牝'
        profiles['new']['profile']['生年月日'] = '1950年2月1日'
        self.assertNotIn('new', parent_registration_links(profiles, links, nodes, edges))
        profiles['new']['profile']['生年月日'] = '1950年1月1日'
        self.assertEqual(parent_registration_links(profiles, links, nodes, edges)['new'], 'd')
        profiles['new']['profile']['性別'] = 'セ'
        profiles['old']['profile']['性別'] = '牡'
        self.assertEqual(parent_registration_links(profiles, links, nodes, edges)['new'], 'd')
        self.assertNotIn('new', parent_registration_links(profiles, links, nodes, {'c': ['s', 's']}))
        self.assertNotIn('new', parent_registration_links(profiles, links, nodes, {'c': ['c', 'd']}))

    def test_official_parent_names_do_not_skip_linked_ancestor_collection(self):
        registered = '1985100177'
        horse = {'name': 'ヒットパレル', 'url': 'https://db.sp.netkeiba.com/horse/'+registered+'/'}
        profile = {'生年月日': '1985年5月2日', '父': 'バンブーアトラス', '母': 'ヒダカサカエ'}
        corpus = {'jra_entrants': {registered: {'name': horse['name'], 'profile': profile}},
                  'netkeiba_races': {'race': {'entrants': [{'horse': horse}]}}}
        self.assertIn(registered, entrant_profile_plan(corpus))
        corpus['netkeiba_races'] = {}
        corpus['jra_horses'] = {'new': {'id': registered}}
        corpus['jra_races'] = {'race': {'entrants': [{'horse': {'name': horse['name']}, 'registered_id': registered},
                                                  {'horse': {'name': '未登録'}}]}}
        self.assertEqual(entrant_profile_plan(corpus, ['new'])[registered]['url'], horse['url'])
        self.assertFalse(entrant_profile_plan(corpus, ['other']))
        corpus['jra_entrants'][registered]['name'] = '別の馬'
        self.assertFalse(entrant_profile_plan(corpus))

    def test_entrant_supplement_matches_the_official_full_birthday_and_parent_pair(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        registered = '1985100177'
        url = 'https://db.sp.netkeiba.com/horse/'+registered+'/'
        html = '<section class="ProfileHeader"><h1>ヒットパレル</h1></section><table>'
        html += '<tr><th>生年月日</th><td>1985年5月2日</td></tr>'
        html += '<tr><th>父</th><td><a href="/horse/sire/">バンブーアトラス</a></td></tr>'
        html += '<tr><th>母</th><td><a href="/horse/dam/">ヒダカサカエ</a></td></tr></table>'
        args = SimpleNamespace(horse=None, refresh=False, cache_only=True, limit=1)
        primary = {'name': 'ヒットパレル', 'profile': {'生年月日': '1985年5月2日', '父': 'バンブーアトラス', '母': 'ヒダカサカエ'}}
        for page, valid in [(html, True), (html.replace('5月2日', '5月3日'), False),
                            (html.replace('ヒダカサカエ', '別の母'), False)]:
            corpus = {'jra_entrants': {registered: primary}}
            with patch('pipelines.synchronization.sync_racing_netkeiba.entrant_profile_plan', return_value={registered: {'url': url, 'name': primary['name']}}), \
                 patch('pipelines.synchronization.sync_racing_netkeiba.read_json', return_value={}), \
                 patch('pipelines.synchronization.sync_racing_netkeiba.cached', return_value=page):
                collect_entrant_profiles(corpus, args)
            self.assertEqual(registered in corpus.get('netkeiba_entrants', {}), valid)
            self.assertEqual(corpus['jra_entrants'][registered], primary)

    def test_browser_batches_keep_protocol_errors_out_of_output(self):
        import contextlib
        import io
        import json
        from types import SimpleNamespace
        from unittest.mock import patch
        output = io.StringIO()
        urls = ['https://db.sp.netkeiba.com/race/'+str(198000000000+i)+'/' for i in range(41)]
        with patch('pipelines.synchronization.sync_racing_netkeiba.subprocess.run', return_value=SimpleNamespace(returncode=0, stdout='netkeiba cached 1/40\n', stderr='protocol data')) as run, contextlib.redirect_stdout(output):
            browser_fetch(urls + urls[:1])
        self.assertEqual([len(json.loads(call.kwargs['input'])) for call in run.call_args_list], [40, 1])
        self.assertTrue(all(call.kwargs['capture_output'] for call in run.call_args_list))
        output = io.StringIO()
        with patch('pipelines.synchronization.sync_racing_netkeiba.subprocess.run', return_value=SimpleNamespace(returncode=1, stdout='unfiltered protocol data\n', stderr='unfiltered protocol data')), contextlib.redirect_stdout(output):
            with self.assertRaisesRegex(RuntimeError, 'previously cached'):
                browser_fetch(urls[:1])
        self.assertEqual(output.getvalue(), '')
        for reason in ['registration incomplete', 'member preview', 'source redirected', 'source redirected to db.netkeiba.com']:
            failure = 'netkeiba member page unavailable: '+urls[0]+'; '+reason+'\nunfiltered protocol data'
            with patch('pipelines.synchronization.sync_racing_netkeiba.subprocess.run', return_value=SimpleNamespace(returncode=1, stdout='', stderr=failure)):
                with self.assertRaisesRegex(RuntimeError, reason) as raised:
                    browser_fetch(urls[:1])
            self.assertNotIn('unfiltered protocol data', str(raised.exception))
        diagnostic = '[home query=1, healthy=1, rawGate=0, textGate=0]'
        for suffix, valid in [(diagnostic, True), (diagnostic[:-1]+', keys=rf]', True),
                              *[(diagnostic[:-1]+', keys=pid, pid='+value+']', True)
                                for value in ['absent', 'error', 'index', 'login', 'logout', 'other']],
                              (diagnostic.replace('query=1', 'query=private-value'), False),
                              (diagnostic[:-1]+', keys=rf;private-value]', False),
                              (diagnostic[:-1]+', keys=pid, pid=private-value]', False)]:
            failure = 'netkeiba member page unavailable: '+urls[0]+'; source redirected to www.netkeiba.com '+suffix+'\nunfiltered protocol data'
            with patch('pipelines.synchronization.sync_racing_netkeiba.subprocess.run', return_value=SimpleNamespace(returncode=1, stdout='', stderr=failure)):
                with self.assertRaises(RuntimeError) as raised:
                    browser_fetch(urls[:1])
            self.assertEqual(suffix in str(raised.exception), valid)
            self.assertNotIn('private-value', str(raised.exception))
            self.assertNotIn('unfiltered protocol data', str(raised.exception))

    def test_member_helper_requires_a_live_profile_before_skipping_repeated_homepage_returns(self):
        import subprocess
        from pathlib import Path
        script = r'''
const assert=require('assert'), fs=require('fs'), crypto=require('crypto');
const {chromium}=require('playwright');
const {homepageProfileAction,homepagePidClass,main}=require('../../pipelines/collectors/fetch-netkeiba-browser.js');
process.env.NETKEIBA_PROXY='http://127.0.0.1:1';
const url=key=>'https://db.sp.netkeiba.com/horse/'+key+'/';
const home='https://www.netkeiba.com/';
assert.strictEqual(homepagePidClass(home),'absent');
for(const kind of ['error','index','login','logout']) assert.strictEqual(homepagePidClass(home+'?pid='+kind),kind);
for(const query of ['?pid=private-value','?pid=ERROR','?pid=','?pid=error&pid=login'])
  assert.strictEqual(homepagePidClass(home+query),'other');
assert.strictEqual(homepageProfileAction(url('old'),200,home,'HOME',0,false),'retry');
assert.strictEqual(homepageProfileAction(url('old'),200,home,'HOME',1,true),'temporarily-unavailable');
assert.strictEqual(homepageProfileAction(url('old'),200,home,'HOME',1,false),'');
assert.strictEqual(homepageProfileAction('https://other.example/horse/old/',200,home,'HOME',1,true),'');
const errorHome=home+'?pid=error', notFound='ページが見つかりません';
assert.strictEqual(homepageProfileAction(url('old'),200,errorHome,notFound,0,true,notFound),'retry');
assert.strictEqual(homepageProfileAction(url('old'),200,errorHome,notFound,1,true,notFound),'temporarily-unavailable');
assert.strictEqual(homepageProfileAction(url('old'),200,errorHome,notFound,1,false,notFound),'');
for(const target of [home+'?pid=login',home+'?pid=error&other=x',home+'?pid=error&pid=error',errorHome+'#fragment',home+'?pid=%65rror'])
  assert.strictEqual(homepageProfileAction(url('old'),200,target,notFound,1,true,notFound),'');
for(const body of ['captcha','login required','続きは無料会員'])
  assert.strictEqual(homepageProfileAction(url('old'),200,errorHome,body,1,true,notFound),'');
assert.strictEqual(homepageProfileAction(url('old'),200,errorHome,notFound,1,true,''),'');
assert.strictEqual(homepageProfileAction(url('old'),403,errorHome,notFound,1,true,notFound),'');
async function exercise(entries,cacheFirst=false){
  const logs=[],requests=[],writes=[];let closed=false;
  const firstFile=crypto.createHash('sha1').update(entries[0].url).digest('hex').slice(0,16)+'.txt';
  fs.existsSync=file=>String(file).endsWith('.session-ready')||(cacheFirst&&String(file).endsWith(firstFile));
  fs.statSync=()=>({mtimeMs:Date.now()});fs.mkdirSync=()=>{};
  fs.readFileSync=()=>JSON.stringify(entries.map(entry=>entry.url));
  fs.writeFileSync=(file,html)=>writes.push(html);fs.renameSync=()=>{};
  console.log=text=>logs.push(text);
  const page={route:async()=>{},waitForTimeout:async()=>{},evaluate:async(fn,raw)=>raw===undefined?'fixture user agent':fn.name==='visibleErrorText'?raw:{text:raw,html:raw,basicProfile:raw==='PROFILE'}};
  chromium.launchPersistentContext=async()=>({pages:()=>[page],close:async()=>{closed=true;},request:{get:async requested=>{
    requests.push(requested);const entry=entries.find(item=>item.url===requested);
    return {status:()=>entry.status||200,url:()=>entry.destination||requested,text:async()=>entry.body||'PROFILE',dispose:async()=>{}};
  }}});
  let error='';try{await main();}catch(failure){error=failure.message;}
  assert(closed);return {logs,requests,writes,error};
}
const good={url:url('good')}, next={url:url('next')};
const missing=key=>({url:url(key),destination:home,body:'HOME'});
(async()=>{
  let result=await exercise([good,missing('old'),next]);
  assert.strictEqual(result.error,'');assert.strictEqual(result.writes.length,2);
  assert.deepStrictEqual(result.requests,[good.url,url('old'),url('old'),next.url]);
  assert(result.logs.includes('netkeiba profile temporarily unavailable: '+url('old')));
  const missingError=key=>({url:url(key),destination:errorHome,body:notFound});
  result=await exercise([good,missingError('error'),next]);
  assert.strictEqual(result.error,'');assert.strictEqual(result.writes.length,2);
  assert.deepStrictEqual(result.requests,[good.url,url('error'),url('error'),next.url]);
  assert(result.logs.includes('netkeiba profile temporarily unavailable: '+url('error')));
  result=await exercise([missingError('error'),next]);
  assert(result.error.includes('source redirected'));assert.strictEqual(result.writes.length,0);
  assert.strictEqual(result.requests.length,2);assert(!result.requests.includes(next.url));
  result=await exercise([good,missingError('one'),missingError('two'),missingError('three'),next]);
  assert(result.error.includes('failures reached 3'));assert.strictEqual(result.writes.length,1);
  assert(!result.requests.includes(next.url));
  result=await exercise([good,{...missingError('wrong'),body:'普通ページ'},next]);
  assert(result.error.includes('source redirected'));assert.strictEqual(result.requests.length,2);
  result=await exercise([missing('old'),next]);
  assert(result.error.includes('source redirected'));assert.strictEqual(result.writes.length,0);
  assert.strictEqual(result.requests.length,2);assert(!result.logs.some(line=>line.includes('temporarily unavailable')));
  result=await exercise([good,missing('one'),missing('two'),missing('three'),next]);
  assert(result.error.includes('failures reached 3'));assert.strictEqual(result.writes.length,1);
  assert.strictEqual(result.requests.length,7);assert(!result.requests.includes(next.url));
  result=await exercise([good,missing('one'),next,missing('two'),{url:url('third')},missing('three')]);
  assert.strictEqual(result.error,'');assert.strictEqual(result.writes.length,3);
  result=await exercise([{url:url('absent'),status:404},next]);
  assert.strictEqual(result.error,'');assert.strictEqual(result.writes.length,1);
  assert(result.logs.includes('netkeiba source not published: '+url('absent')));
  for(const body of ['captcha','access denied','アクセスが集中','アクセスを制限','アカウントの登録が完了していません','続きは無料会員','無料登録して一覧を見る','ログインしてください','ログインしてご利用ください','login required']){
    result=await exercise([good,{...missing('blocked'),body},next]);
    assert(result.error,body);assert.strictEqual(result.requests.length,2,body);
    assert(!result.logs.some(line=>line.includes('temporarily unavailable')),body);
  }
  for(const status of [401,403,429]){
    result=await exercise([good,{...missing('blocked'),status},next]);
    assert(result.error.includes('HTTP '+status));assert.strictEqual(result.requests.length,2);
  }
  for(const destination of [home+'?login=1',home+'#login','https://user.sp.netkeiba.com/account/login','https://db.netkeiba.com/']){
    result=await exercise([good,{...missing('redirect'),destination},next]);
    assert(result.error.includes('source redirected'));assert.strictEqual(result.requests.length,2);
  }
  result=await exercise([good,{...missing('redirect'),destination:home+'?pid=private-value'},next]);
  assert(result.error.includes('pid=other'));assert(!result.error.includes('private-value'));
  assert.strictEqual(result.requests.length,2);
  for(const source of ['https://db.sp.netkeiba.com/horse/result/old/','https://db.sp.netkeiba.com/race/200008010101/']){
    result=await exercise([good,{url:source,destination:home,body:'HOME'},next]);
    assert(result.error.includes('source redirected'));assert.strictEqual(result.requests.length,2);
    result=await exercise([good,{url:source,body:'続きは無料会員'},next]);
    assert(result.error.includes('member preview'));assert.strictEqual(result.requests.length,2);
  }
  result=await exercise([good,missing('old'),next],true);
  assert(result.error.includes('source redirected'));assert.strictEqual(result.writes.length,0);
  result=await exercise([{...good,body:'ordinary page'},missing('old'),next]);
  assert(result.error.includes('source redirected'));assert.strictEqual(result.writes.length,1);
  process.stdout.write('member helper homepage recovery passed\n');
})().catch(error=>{process.stderr.write(error.stack);process.exitCode=1;});
'''
        completed = subprocess.run(['node', '-e', script], cwd=Path(__file__).parent, text=True, capture_output=True, timeout=20)
        self.assertEqual(completed.returncode, 0, completed.stderr)
        self.assertIn('member helper homepage recovery passed', completed.stdout)

    def test_browser_temporary_profile_failures_are_returned_on_success_and_partial_stops(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        url = 'https://db.sp.netkeiba.com/horse/1955100195/'
        other = 'https://db.sp.netkeiba.com/horse/not-requested/'
        output = 'netkeiba profile temporarily unavailable: '+url+'\nnetkeiba profile temporarily unavailable: '+other+'\n'
        for code, message in [(0, ''), (1, 'netkeiba temporary profile failures reached 3; collection stopped'),
                              (1, 'netkeiba source unavailable (HTTP 429); collection stopped')]:
            with patch('pipelines.synchronization.sync_racing_netkeiba.subprocess.run', return_value=SimpleNamespace(returncode=code, stdout=output, stderr=message)):
                if code:
                    with self.assertRaises(RuntimeError) as failure: browser_fetch([url])
                    self.assertEqual(failure.exception.temporarily_unavailable, [url])
                    self.assertIn('three temporarily unavailable profiles' if 'reached 3' in message else 'HTTP 429', str(failure.exception))
                else:
                    self.assertEqual(browser_fetch([url]), [url])

    def test_collector_retains_temporary_failures_for_retry_without_reparsing_old_cache(self):
        from types import SimpleNamespace
        from unittest.mock import patch
        url = 'https://db.sp.netkeiba.com/horse/1955100195/'
        following = 'https://db.sp.netkeiba.com/horse/1982105010/'
        planned = {'1955100195': {'url': url, 'name': 'Old'}, '1982105010': {'url': following, 'name': 'Next'}}
        retained = {'name': 'Last accepted profile'}
        parsed = {'id': '1982105010', 'name': 'Next', 'profile': {}, 'parents': []}
        for stopped in [False, True]:
            corpus = {'netkeiba_entrants': {'1955100195': retained}}
            failure = RuntimeError('netkeiba browser stopped (three temporarily unavailable profiles); previously cached pages remain available')
            failure.temporarily_unavailable = [url]
            with patch('pipelines.synchronization.sync_racing_netkeiba.entrant_profile_plan', side_effect=[planned, {}]), \
                 patch('pipelines.synchronization.sync_racing_netkeiba.read_json', return_value={}), \
                 patch('pipelines.synchronization.sync_racing_netkeiba.cached', return_value='previously cached profile'), \
                 patch('pipelines.synchronization.sync_racing_netkeiba.READY') as ready, \
                 patch('pipelines.synchronization.sync_racing_netkeiba.browser_fetch', **({'side_effect': failure} if stopped else {'return_value': [url]})), \
                 patch('pipelines.synchronization.sync_racing_netkeiba.horse_profile', return_value=parsed) as parse:
                ready.exists.return_value = True
                error = collect_entrant_profiles(corpus, SimpleNamespace(horse=None, refresh=True, cache_only=False, profiles_browser=True, limit=2))
            self.assertEqual(bool(error), stopped)
            self.assertEqual(corpus['netkeiba_entrants'], {'1955100195': retained, '1982105010': parsed})
            self.assertEqual(corpus['netkeiba_failures'], {url: 'Profile temporarily unavailable after homepage redirect retry'})
            self.assertEqual([call.args[1] for call in parse.call_args_list], [following])

    def test_overseas_japan_date_does_not_duplicate_a_known_local_start(self):
        row={'source_race_id':'2010A4a00601','date':'2010-11-07','name':'BCクラシック GI','place':'10','distance':2000}
        reference={'race_id':'archive-bcclassic_2010','source_url':'official-result','date':'2010-11-06',
                   'name':'ブリーダーズＣクラシック','place':'10','distance':2011.68,'distance_text':'10 弗隆'}
        self.assertEqual(overseas_local_reference(row,[reference]),reference)
        for changes in [{'place':'9'},{'distance':1800},{'date':'2010-11-08'},
                        {'source_race_id':'201008050211'},{'name':'別の競走'}]:
            self.assertIsNone(overseas_local_reference({**row,**changes},[reference]))
        self.assertIsNone(overseas_local_reference(row,[{**reference,'race_id':''}]))
        self.assertIsNone(overseas_local_reference(row,[reference,reference]))
        self.assertIsNone(overseas_local_reference(row,[{**reference,'distance_text':''}]))

    def test_jbis_fallback_link_is_not_a_netkeiba_registered_identity(self):
        self.assertEqual(horse_key('https://www.jbis.or.jp/horse/0000180808/'),'')
        self.assertEqual(horse_key('https://db.netkeiba.com/horse/1980101425/'),'1980101425')

    def test_result_supplement_fills_gaps_without_replacing_official_values(self):
        primary={'id':'jbis-19991107-108-11','date':'1999-11-07','distance':3000,
                 'entrants':[{'number':1,'registered_id':'1996102442','horse':{'name':'ナリタトップロード'},'place':'1','time':'3:07.6','odds':None,'popularity':2,'earnings':None}]}
        member={**primary,'source_url':'member','entrants':[{**primary['entrants'][0],'odds':4.1,'popularity':3,'earnings':15529.5,'earnings_currency':'JPY','earnings_unit':10000}]}
        updates=result_field_supplements(primary,member)
        self.assertEqual(updates[1],{'odds':4.1,'earnings':15529.5,'earnings_currency':'JPY','earnings_unit':10000})
        for changes in [{'registered_id':'1996102443'},{'place':'2'},{'time':'3:08.0'}]:
            other={**member,'entrants':[{**member['entrants'][0],**changes}]}
            self.assertEqual(result_field_supplements(primary,other),{})
        self.assertEqual(result_field_supplements(primary,{**member,'date':'1999-11-08'}),{})
        self.assertEqual(result_field_supplements(primary,{**member,'distance':2400}),{})
        self.assertIsNone(primary['entrants'][0]['odds'])

        archive = {**primary, 'source_url':'https://ahonoora.com/kikka_1999.html',
                   'entrants':[{**primary['entrants'][0], 'time':'R3:07.6'}]}
        self.assertEqual(result_field_supplements(archive, member), updates)
        self.assertEqual(archive['entrants'][0]['time'], 'R3:07.6')

    def test_partial_result_prize_requires_matching_horse_date_place_and_reported_amount(self):
        from pipelines.racing_pipeline.netkeiba import published_start_prize
        registered = '1980101425'
        record = {'source_race_id':'198208060710', 'source_url':self.url, 'date':'1982-11-27', 'place':'2'}
        html = ('1982年11月27日<table><tr><th>着順</th><th>馬名</th><th>賞金(万円)</th></tr>'
                '<tr><td>2</td><td><a href="/horse/1980101425/">馬</a></td><td>290</td></tr></table>')
        self.assertEqual(published_start_prize(html, self.url, record, registered), 290)
        self.assertEqual(published_start_prize(html.replace('290','0'), self.url, record, registered), 0)
        for change in [{'place':'1'}, {'date':'1982-11-28'}, {'source_race_id':'another'}]:
            self.assertIsNone(published_start_prize(html, self.url, {**record, **change}, registered))
        self.assertIsNone(published_start_prize(html, self.url, record, '1980101426'))
        self.assertIsNone(published_start_prize(html.replace('290',''), self.url, record, registered))

    def test_result_supplement_uses_unique_numbers_and_full_registered_identity(self):
        primary={'id':'jbis-19991107-108-11','date':'1999-11-07','entrants':[
            {'number':1,'horse':{'name':'ナリタトップロード'},'place':'1','odds':None}]}
        row={**primary['entrants'][0],'odds':4.1}
        self.assertEqual(result_field_supplements(primary,{**primary,'entrants':[row]})[1]['odds'],4.1)
        self.assertEqual(result_field_supplements(primary,{**primary,'entrants':[{**row,'horse':{'name':'別の馬'}}]}),{})
        self.assertEqual(result_field_supplements(primary,{**primary,'entrants':[row,row]}),{})

    def test_regional_english_result_matches_japanese_purse_by_full_field_and_runner_facts(self):
        runners = [
            {'number': 3, 'place': '1', 'horse': {'name': 'Concert Boy(JPN)'}, 'weight': 57,
             'time': '2:04.9', 'bodyweight': '526 (-1)'},
            {'number': 6, 'place': '2', 'horse': {'name': 'Abukuma Poro(JPN)'}, 'weight': 57,
             'time': '2:04.9', 'bodyweight': '471 (+1)'},
            {'number': 8, 'place': '3', 'horse': {'name': 'Battle Line(USA)'}, 'weight': 57,
             'time': '2:05.0', 'bodyweight': '514 (0)'},
        ]
        race = {'id': 'jbis-19970624-220-09', 'date': '1997-06-24', 'distance': 2000,
                'source_url': 'https://www.jbis.jp/race/result/19970624/220/09/',
                'source_language': 'en', 'entrants': runners}
        first = {**runners[0], 'horse': {'name': 'コンサートボーイ'}, 'bodyweight': '526(-1)',
                 'earnings': 7100, 'earnings_currency': 'JPY', 'earnings_unit': 10000}
        second = {**runners[1], 'horse': {'name': 'アブクマポーロ'}}
        third = {**runners[2], 'horse': {'name': 'バトルライン'}}
        member = {**race, 'entrants': [first, second, third]}
        self.assertEqual(result_field_supplements(race, member),
                         {3: {'earnings': 7100, 'earnings_currency': 'JPY', 'earnings_unit': 10000}})
        for change in [{'weight': 58}, {'bodyweight': '525(-1)'}, {'time': '2:05.0'}, {'place': '2'}]:
            with self.subTest(change=change):
                self.assertEqual(result_field_supplements(
                    race, {**member, 'entrants': [{**first, **change}, second, third]}), {})
        self.assertEqual(result_field_supplements(
            race, {**member, 'entrants': [first, second, {**third, 'number': 4}]}), {})

    def test_result_supplement_links_unregistered_runner_to_observed_profile(self):
        row = {'number': 9, 'place': '1', 'horse': {'name': 'テイトオー', 'url': ''}, 'time': '2:31.1'}
        primary = {'id': 'jbis-19660529-105-09', 'date': '1966-05-29', 'distance': 2400, 'entrants': [row]}
        registered = '000a000a35'
        observed = {**row, 'registered_id': registered,
                    'horse': {**row['horse'], 'url': f'https://db.sp.netkeiba.com/horse/{registered}/'}}
        member = {**primary, 'entrants': [observed]}
        self.assertEqual(result_field_supplements(primary, member), {9: {'registered_id': registered}})
        for changes in ({'registered_id': '000a000a36'}, {'time': '2:31.2'}, {'number': 10},
                        {'horse': {**observed['horse'], 'name': 'ソロモン'}}):
            self.assertEqual(result_field_supplements(primary, {**member, 'entrants': [{**observed, **changes}]}), {})
        linked = {**row, 'horse': {**row['horse'], 'url': 'https://www.jbis.or.jp/horse/0000034500/'}}
        self.assertEqual(result_field_supplements({**primary, 'entrants': [linked]}, member), {})
        old_kana = {**row, 'horse': {'name': 'アカネテンリユウ'}}
        modern_kana = {**observed, 'horse': {**observed['horse'], 'name': 'アカネテンリュウ'}}
        self.assertEqual(result_field_supplements({**primary, 'entrants': [old_kana]},
                                                  {**member, 'entrants': [modern_kana]}), {9: {'registered_id': registered}})
        self.assertEqual(result_field_supplements({**primary, 'entrants': [{**old_kana, 'time': ''}]},
                                                  {**member, 'entrants': [modern_kana]}), {})

    def test_linked_archive_runner_keeps_its_registration_when_the_result_agrees(self):
        row = {'number': 5, 'place': '1', 'weight': 55, 'time': '2.05.2',
               'jockey': {'name': '森安弘明'}, 'source_horse_id': 'ahonoora-nasuno_kotobuki',
               'horse': {'name': 'ナスノコトブキ', 'url': 'https://www.ahonoora.com/nasuno_kotobuki.html'}}
        primary = {'id': 'jbis-19660508-105-10', 'date': '1966-05-08', 'distance': 2000,
                   'source_url': 'https://www.ahonoora.com/nhkhai_1966.html', 'entrants': [row]}
        observed = {**row, 'time': '2:05.2', 'registered_id': '1963z00217',
                    'horse': {'name': row['horse']['name'], 'url': 'https://db.sp.netkeiba.com/horse/1963z00217/'}}
        member = {**primary, 'entrants': [observed]}
        self.assertEqual(result_field_supplements(primary, member), {5: {'registered_id': '1963z00217'}})
        for change in [{'time': '2:05.3'}, {'weight': 56}, {'jockey': {'name': '森安重勝'}}]:
            with self.subTest(change=change):
                self.assertEqual(result_field_supplements(primary, {**member, 'entrants': [{**observed, **change}]}), {})

    def test_existing_central_race_can_be_planned_for_missing_fields(self):
        horse={'cids':['new-character'],'netkeiba':'https://db.netkeiba.com/horse/1982103448/'}
        race={'id':'jbis-19840916-106-03','date':'1984-09-16','entrants':[
            {'prototype_id':'new','number':1,'place':'1','odds':None,'earnings':300,'popularity':2}]}
        corpus={'races':{race['id']:race},'records':{'new':[{'date':race['date'],'place':'1','race_id':race['id']}]}}
        planned,_=source_plan({'new':horse},corpus,{},{},{},include_fields=True)
        self.assertEqual(planned['new']['missing'],[])
        self.assertEqual(planned['new']['fields'][race['date']]['id'],race['id'])

    def test_non_database_reference_does_not_capture_unrelated_regional_horses(self):
        originals={'founder':{'jbis':'https://www.tbheritage.com/Portraits/GodolphinArabian.html'},
            'new':{'cids':['new'],'netkeiba':'https://db.netkeiba.com/horse/2006106794/'}}
        race={'id':'jbis-20140625-220-12','date':'2014-06-25','entrants':[
            {'nar_id':'30068409635','horse':{'url':'https://www.keiba.go.jp/KeibaWeb/DataRoom/HorseMarkInfo?k_lineageLoginCode=30068409635'},'place':'1','odds':None}]}
        regional={'identities':{'30068409635':{'prototype_id':'new'}},'races':{race['id']:race}}
        pending,_=source_plan(originals,{}, {},regional,{},True)
        self.assertIn(race['date'],pending['new']['fields'])

    def race_html(self):
        # Reduced mobile table retains the observed column labels and old-age notation.
        return '''<h1>netkeiba</h1><h2>３歳ステークス OP</h2>
        <p>1982/11/27 京都 芝1600m 晴 良 15:00発走</p>
        <table><tr><th>着<br>順</th><th>馬名</th><th>性齢</th><th>斤量</th><th>賞金(万円)</th></tr>
        <tr><td>1</td><td><a href="/horse/1980106362/">ニホンピロウイナー</a></td><td>牡3</td><td>56</td><td>1,400.0</td></tr>
        <tr><td>2</td><td><a href="/horse/1980101425/">カツラギエース</a></td><td>牡3</td><td>55</td><td>560.0</td></tr></table>'''

    def test_member_result_requires_complete_field_and_registered_horse(self):
        race = result(self.race_html(), self.url, self.expected)
        self.assertEqual(race['id'],'jbis-19821127-108-10')
        self.assertEqual(race['entrants'][1]['prototype_id'],'katsuragiace')
        self.assertEqual(race['entrants'][1]['sex_age'],'牡3')
        self.assertEqual(race['entrants'][0]['earnings'],1400)
        self.assertEqual(race['entrants'][0]['earnings_unit'],10000)
        for changed in [{'field':7},{'registered_id':'1980101426'},{'place':'1'},{'date':'1982-11-28'}]:
            with self.subTest(changed=changed), self.assertRaises(ValueError):
                result(self.race_html(),self.url,{**self.expected,**changed})

    def test_relegated_finish_uses_official_rank_and_retains_the_source_annotation(self):
        html='<h1>アドマイヤベガ</h1><a href="/race/199808060103/"><h2>３歳新馬</h2>1998/11/07 京都3R 芝1600m <span class="ResultRank">4(降)</span></a>'
        row=career(html,'https://db.sp.netkeiba.com/horse/result/1996107396/','アドマイヤベガ')['records'][0]
        self.assertEqual((row['place'],row['reported_place'],row['result_note']),('4','4(降)','降位'))
        html=self.race_html().replace('<td>2</td>','<td>2(降)</td>')
        row=result(html,self.url,{**self.expected,'place':'2'})['entrants'][1]
        self.assertEqual((row['place'],row['reported_place'],row['result_note']),('2','2(降)','降位'))

    def test_dated_placing_correction_preserves_raw_rank_and_full_field_checks(self):
        correction = {'reported_place': '2', 'place': '失格', 'source': 'https://example.test/career', 'note': '第一位入线后失格。'}
        expected = {**self.expected, 'place': '失格', 'placing_corrections': {'1980101425': correction}}
        race = result(self.race_html(), self.url, expected)
        row = race['entrants'][1]
        self.assertEqual((row['place'], row['reported_place'], row['place_source']), ('失格', '2', correction['source']))
        self.assertEqual(race['entrants'][0]['place'], '1')
        self.assertEqual(race['additional_sources'][0]['url'], correction['source'])
        for changes in [{'field': 3}, {'registered_id': '1980101426'}, {'placing_corrections': {}},
                        {'placing_corrections': {'1980101425': {**correction, 'reported_place': '3'}}}]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                result(self.race_html(), self.url, {**expected, **changes})

    def test_sourced_nonstarter_keeps_the_declared_row_without_inflating_starts(self):
        html=self.race_html().replace('<td>1</td>','<td>中</td>')
        correction={'reported_place':'中止','place':'中止','started':False,
                    'source':'https://example.test/stewards','note':'未出闸，未参与比赛。'}
        expected={**self.expected,'field':1,'placing_corrections':{'1980106362':correction}}
        race=result(html,self.url,expected)
        self.assertEqual(race['field'],1)
        self.assertEqual(len(race['entrants']),2)
        self.assertIs(race['entrants'][0]['started'],False)
        self.assertEqual(race['entrants'][0]['reported_place'],'中')
        for changes in [{'placing_corrections':{}},
                        {'placing_corrections':{'1980106362':{**correction,'source':''}}},
                        {'placing_corrections':{'1980106362':{**correction,'reported_place':'取消'}}}]:
            with self.subTest(changes=changes), self.assertRaises(ValueError):
                result(html,self.url,{**expected,**changes})

    def test_preview_and_duplicate_entries_are_rejected(self):
        with self.assertRaises(ValueError):
            result(self.race_html()+'続きは無料会員',self.url,self.expected)
        with self.assertRaises(ValueError):
            result(self.race_html().replace('1980106362','1980101425'),self.url,self.expected)

    def test_unlinked_nonprototype_keeps_race_scoped_identity_and_withdrawal(self):
        html = self.race_html().replace('<a href="/horse/1980106362/">ニホンピロウイナー</a>','ニホンピロウイナー')
        html = html.replace('</table>','<tr><td>取</td><td>ウエッターホーン</td><td>牡3</td><td>55</td><td></td></tr></table>')
        race = result(html,self.url,self.expected)
        self.assertEqual(race['field'],2)
        self.assertEqual(len(race['entrants']),3)
        self.assertEqual(race['entrants'][0]['source_horse_id'],'netkeiba-198208060710-entrant-1')
        self.assertEqual(race['entrants'][2]['place'],'取消')
        self.assertEqual(race['entrants'][2]['reported_place'],'取')

    def test_foreign_career_accepts_established_english_name(self):
        html = '<h1>Bonecrusher</h1><a href="/race/198805070810/">日本杯 1988/11/27 東京10R 芝2400m 8(6人気)</a>'
        item = career(html,'https://db.sp.netkeiba.com/horse/result/1982109005/','ボーンクラッシャー',['Bonecrusher'])
        self.assertEqual(len(item['records']),1)

    def test_overseas_yen_conversion_is_not_original_currency(self):
        race = result(self.race_html(),'https://db.sp.netkeiba.com/race/1982A8112700/',self.expected)
        row = race['entrants'][0]
        self.assertIsNone(row['earnings'])
        self.assertEqual(row['earnings_currency'],'')
        self.assertEqual(row['reported_earnings']['value'],1400)
        self.assertEqual(row['reported_earnings']['currency'],'JPY')
        self.assertEqual(row['age_system'],'unknown')

    def test_established_regional_identity_preserves_native_yen_earnings(self):
        expected={**self.expected,'race_id':'jbis-19821127-220-10','track':'大井'}
        race=result(self.race_html(),'https://db.sp.netkeiba.com/race/198244112710/',expected)
        self.assertEqual((race['id'],race['course']),('jbis-19821127-220-10','大井'))
        self.assertEqual((race['entrants'][0]['earnings'],race['entrants'][0]['earnings_currency']),(1400,'JPY'))

    def test_full_career_handles_logo_heading_and_compact_mobile_links(self):
        html = '''<h1>netkeiba</h1><h1>シリウスシンボリ</h1><p>1戦1勝</p>
        <a href="/race/198406040403/"><h2>３歳新馬</h2>
        <p>1984/09/16 中山3R 芝1600m</p><p>1(2人気) 加藤和宏(53.0)</p></a>'''
        item = career(html,'https://db.sp.netkeiba.com/horse/result/1982103448/','シリウスシンボリ')
        self.assertEqual(item['registered_id'],'1982103448')
        self.assertEqual(item['records'][0]['place'],'1')
        self.assertEqual(item['records'][0]['distance'],1600)
        with self.assertRaises(ValueError):
            career(html.replace('1戦1勝','22戦4勝'),item['source_url'],'シリウスシンボリ')

    def test_table_career_uses_race_id_century_and_stated_field(self):
        html = '''<h1>シリウスシンボリ</h1><table><tr><th>レース名</th><th>頭<br>数</th><th>着順</th><th>距離</th></tr>
        <tr><td><div>84/09/16 中山3R</div><a href="/race/198406040403/">３歳新馬</a></td><td>9</td><td>1</td><td>芝1600</td></tr></table>'''
        row = career(html,'https://db.sp.netkeiba.com/horse/result/1982103448/','シリウスシンボリ')['records'][0]
        self.assertEqual((row['date'],row['field'],row['track']),('1984-09-16',9,'中山'))

    def test_race_conditions_survive_the_short_generic_heading(self):
        html = self.race_html() + '<div class="RaceHeader_Value_Others"><span>5回東京8日目 ３歳４００万下</span></div>'
        race = result(html,self.url,self.expected)
        self.assertEqual(race['conditions'],'3歳400万下')

    def test_empty_primary_fields_do_not_erase_known_field_or_status(self):
        horse = {'cids':['new-character'],'netkeiba':'https://db.netkeiba.com/horse/1982103448/'}
        history = {'careers':{'new':{'records':[{'date':'1984-09-16','place':'失格','field':9}]}}}
        corpus = {'jra_horses':{'new':{'records':[{'date':'1984-09-16','place':'--','field':None}]}}}
        planned,_ = source_plan({'new':horse},corpus,history,{},{})
        self.assertEqual(planned['new']['calendar']['1984-09-16']['place'],'失格')
        self.assertEqual(planned['new']['calendar']['1984-09-16']['field'],9)

    def test_new_prototype_is_planned_and_known_full_race_is_skipped(self):
        horse = {'cids':['new-character'],'ja':'シリウスシンボリ','netkeiba':'https://db.netkeiba.com/horse/1982103448/'}
        planned,_ = source_plan({'new':horse},{},{},{},{})
        self.assertIn('new',planned)
        record = {'date':'1984-09-16','place':'1','race_id':'known'}
        corpus = {'records':{'new':[record]},'races':{'known':{'date':record['date'],'entrants':[]}}}
        planned,_ = source_plan({'new':horse},corpus,{},{},{})
        self.assertNotIn('new',planned)
        planned,_ = source_plan({'new':horse},corpus,{'careers':{'new':{'records':[
            {'date':'1984-09-29','place':'失格','field':10}]}}},{},{})
        self.assertEqual(len(planned['new']['missing']),1)

    def test_media_override_does_not_count_as_a_complete_result(self):
        horse={'cids':['new-character'],'netkeiba':'https://db.netkeiba.com/horse/1982103448/'}
        corpus={'records':{'new':[{'date':'1984-09-16','place':'1','race_id':'known'}]}}
        media={'races':{'known':{'images':[{'url':'https://example.test/photo.jpg'}]}}}
        planned,_=source_plan({'new':horse},corpus,{},{},media)
        self.assertEqual(len(planned['new']['missing']),1)
        corpus['races']={'known':{'date':'1984-09-16','entrants':[]}}
        planned,_=source_plan({'new':horse},corpus,{},{},media)
        self.assertNotIn('new',planned)


if __name__ == '__main__':
    unittest.main()
