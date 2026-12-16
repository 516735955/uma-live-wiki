"""Assemble entity pages from accepted names and source-backed race records."""
from __future__ import annotations

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))


from collections import Counter, defaultdict
from copy import deepcopy
from datetime import date as calendar_date
from decimal import Decimal
from functools import lru_cache
from io import BytesIO
import json
import hashlib
from pathlib import Path
import re
import unicodedata
import time
from urllib.parse import quote, unquote, urlsplit

from pipelines.shared.knowledge_io import read_json, read_window, write_text
from pipelines.racing_pipeline.sources import horse_identity, horse_profile_identity, shared_pedigree_ids, maternal_pedigree_edges, profile_identity, normalize_result_status, person_name, registered_person, pedigree_name, corrected_career_record, supplement_entrant_records
from pipelines.racing_pipeline.honors import achievements, annual_awards, race_name, ramonu_complete_triple, connect_achievements, included_achievement
from pipelines.racing_pipeline.netkeiba import race_conditions_supplement, repair_archive_numbers, result_field_supplements, horse_key, overseas_local_reference, jra_local_reference, parent_registration_links
from pipelines.racing_pipeline.netkeiba import registered_parent_pair_matches, corrected_entrant_profiles, parent_birth_precedes_child, parent_sex_matches_role
from pipelines.racing_pipeline.prizes import native_totals, format_native_totals, career_summary
from pipelines.racing_pipeline.race_terms import ordinary_race_title
from pipelines.racing_pipeline.japan_honors import connect_japan_honors
from pipelines.racing_pipeline.series_history import series_identity, update_current_series, corrected_result_metadata
from pipelines.racing_pipeline.jra import race_title as jra_race_title
from pipelines.builders.build_pedigree import source_index, make_canonicalizer

ROOT = Path(__file__).resolve().parents[2]
DATA = ROOT / 'data'


def norm(value):
    return re.sub(r'\((?:JPN|USA|IRE|GB|FR|CAN|AUS|NZ|GER|ARG|CHI|ITY)\)|[\s　]', '',
                  unicodedata.normalize('NFKC', str(value or '')), flags=re.I).casefold()


def prose_key(value):
    return re.sub(r'[\W_]+', '', unicodedata.normalize('NFKC', value)).casefold()


def translated_horse_chapters(horse, simplify):
    """Use paired translations or existing Chinese copy for horses awaiting an edited profile."""
    paragraphs = []
    def entries(field):
        value = horse.get(field)
        if isinstance(value, str):
            return [value]
        return value if isinstance(value, list) else []

    for title, field in [('简介', 'intro'), ('竞赛生涯', 'career'), ('退役后的生活', 'retirement'),
                         ('繁育记录', 'breeding'), ('血统背景', 'blood')]:
        source = entries(field)
        originals = entries(field + '_ja')
        translated = entries(field + '_zh')
        chapter = []
        for index, text in enumerate(source):
            pair = translated[index] if index < len(translated) else None
            if pair and (text == pair or (index < len(originals) and text == originals[index])):
                text = pair
            if not isinstance(text, str):
                continue
            prose = re.sub(r'[（(][^（）()]*[）)]', '', text)
            if re.search(r'[ぁ-ヺ]', prose) or not re.search(r'[一-鿿]', prose):
                continue
            text = simplify(text).strip()
            if text and text not in chapter:
                chapter.append(text)
        paragraphs.extend({'title': title if i == 0 else '', 'text': text, 'language': 'zh'}
                          for i, text in enumerate(chapter))
    return paragraphs


def merge_person_identity(profile, updates, shared_facts=()):
    """Keep shared biography and role facts when a manual update changes one field."""
    facts = dict([*shared_facts, *profile.get('facts', []), *updates.get('facts', [])])
    return {**profile, **updates, 'facts': [[label, value] for label, value in facts.items()]}


def clean_sourced_biography(kind, item, biography):
    """Accept only entity-matching prose and normalize flattened wiki extracts."""
    source = str(biography.get('source', ''))
    title = str(biography.get('title', ''))
    # These two records are known disambiguation/city and race-article pages,
    # respectively. Their catalog entries already have sourced course prose.
    if kind == 'courses' and (title in {'ドンカスター', 'Race of the Century (horse racing)'} or
                              'Race_of_the_Century' in source):
        return []
    excluded = re.compile(r'参考|出典|脚注|外部|関連項目|see also|references|external links', re.I)
    accepted = []
    seen = set()
    current_title = ''
    last_title = None
    skip_section = False
    # Keep the fetched source paragraphs for provenance, while preferring the
    # reviewed Chinese copy when one is present.  This lets the UI remain
    # Chinese without destroying the original material used for retranslation.
    if 'paragraphs_zh' in biography:
        source_parts = biography.get('paragraphs_zh') or []
    elif all(part.get('language') == 'zh' for part in biography.get('paragraphs', [])):
        source_parts = biography.get('paragraphs', [])
    else:
        # Never put an untranslated fetched article back into the public
        # catalog while a Chinese review is pending.
        source_parts = []
    for raw in source_parts:
        text = re.sub(r'={2,6}\s*[^=\n]+\s*={2,6}', '', str(raw.get('text', '')))
        text = re.sub(r'\s+', ' ', text).strip()
        heading = str(raw.get('title', '')).strip()
        if heading:
            current_title = heading
            skip_section = bool(excluded.search(heading))
        if skip_section:
            continue
        # Keep concise but meaningful sourced facts; reject only empty or
        # punctuation-only fragments.
        if not text or not re.search(r'[一-鿿ぁ-ヺA-Za-z0-9]', text):
            continue
        key = prose_key(text)
        if key and key not in seen:
            accepted.append({**raw, 'title': current_title if current_title != last_title else '', 'text': text})
            seen.add(key)
            last_title = current_title
    return accepted


def prototype_nodes(originals, legacy_to_node, canonical_pedigree):
    """Connect character prototypes to their explicitly maintained pedigree nodes."""
    result = {horse_identity(horse.get('jbis', '')): key for key, horse in originals.items()
              if horse.get('cids') and horse_identity(horse.get('jbis', ''))}
    for key, horse in originals.items():
        if not horse.get('cids') or key not in legacy_to_node:
            continue
        hid = legacy_to_node.get(canonical_pedigree(key))
        if hid:
            result.setdefault(hid, key)
    return result


def relation_path_details(route, nodes, edges, node_to_prototype):
    """Describe a known pedigree route without resolving identities by name."""
    path_nodes = []
    for hid in route:
        node = nodes.get(hid)
        path_nodes.append({'id': hid if node is not None else '',
                           'zh': node.get('zh', hid) if node is not None else hid,
                           'prototype_id': node_to_prototype.get(hid, '') if node is not None else ''})
    path_edges = []
    for left, right in zip(route, route[1:]):
        parent_slots = edges.get(left, [])
        child_slots = edges.get(right, [])
        upward = [i for i, parent in enumerate(parent_slots[:2]) if parent and parent == right]
        downward = [i for i, parent in enumerate(child_slots[:2]) if parent and parent == left]
        if bool(upward) == bool(downward):
            path_edges.append({'direction': '', 'parent_role': ''})
            continue
        slots = upward or downward
        path_edges.append({'direction': 'parent' if upward else 'child',
                           'parent_role': ('sire' if slots[0] == 0 else 'dam') if len(slots) == 1 else ''})
    return {'path_nodes': path_nodes, 'path_edges': path_edges}


def connect_result_parents(nodes, edges, hid, row, translate):
    """Create references only for parent identities explicitly linked by JBIS."""
    parents = list(edges.get(hid, ['', '']))
    while len(parents) < 2: parents.append('')
    for index, label in enumerate(['sire', 'dam']):
        parent = row.get(label) or {}
        name, url = parent.get('name', ''), parent.get('url', '')
        parsed = urlsplit(url)
        pid = horse_identity(url) if parsed.scheme in ('http', 'https') and parsed.hostname else ''
        if not name or not pid or pid == hid: continue
        nodes.setdefault(pid, {'id':pid, 'ja':name, 'zh':translate(name), 'source_url':url, 'profile':{}})
        if not parents[index]: parents[index] = pid
    if any(parents): edges[hid] = parents


def connect_search_pedigrees(nodes, edges, profiles, registered_to_node, translate):
    for key, record in profiles.items():
        node = nodes.get(key)
        if not node or pedigree_name(node.get('ja')) != pedigree_name(record['name']): continue
        profile = node.setdefault('profile', {})
        incoming = record.get('profile', {})
        dates = [re.findall(r'\d+', v) for v in (profile.get('生年月日',''), incoming.get('生年月日',''))]
        if all(len(parts) == 3 for parts in dates) and list(map(int,dates[0])) != list(map(int,dates[1])): continue
        year = re.match(r'\d{4}', str(profile.get('生年月日') or node.get('born') or ''))
        if not year or int(year[0]) != record['year']: continue
        if (profile.get('性別') in ('牝','牡','セ','セン','騸')
                and (profile['性別'] == '牝') != (record['sex'] == '牝')): continue
        jbis = horse_profile_identity(record['url'])
        child = jbis or horse_key(record['url'])
        if not child: continue
        identity = horse_profile_identity if jbis else horse_key
        registered = identity(node.get('source_url', ''))
        if registered and registered != child: continue
        if not jbis and key.startswith('registered-') and key != 'registered-'+child: continue
        parents = [record['sire'], record['dam']]
        if any(identity(parent.get('url','')) in (key, child) for parent in parents): continue
        registered_parents = [identity(parent.get('url','')) for parent in parents]
        if registered_parents[0] and registered_parents[0] == registered_parents[1]: continue
        refs, previous = node.get('parent_references', []), edges.get(key, [])
        for i, parent in enumerate(parents):
            registration = registered_parents[i]
            pid = registration if jbis else registered_to_node.get(registration, 'registered-'+registration)
            candidate = nodes.get(pid, {})
            if registration and (pid == key or not parent_birth_precedes_child(node,candidate)
                                 or not parent_sex_matches_role(candidate, ('父','母')[i])): break
            known = nodes.get(previous[i], {}) if i < len(previous) else {}
            if i < len(refs) and refs[i] and pedigree_name(refs[i]) != pedigree_name(parent['name']): break
            if known and known.get('id') != identity(parent.get('url','')) and pedigree_name(known.get('ja')) != pedigree_name(parent['name']): break
        else:
            if jbis:
                connect_result_parents(nodes, edges, key, record, translate)
            else:
                linked = list(previous) + [''] * (2-len(previous))
                for i, parent in enumerate(parents):
                    registration = horse_key(parent.get('url', ''))
                    if not registration or linked[i]: continue
                    pid = registered_to_node.get(registration, 'registered-'+registration)
                    if pid == key: continue
                    nodes.setdefault(pid, {'id':pid, 'ja':parent['name'], 'zh':translate(parent['name']),
                                           'source_url':parent['url'], 'profile':{}})
                    linked[i] = pid
                if any(linked): edges[key] = linked
            node['parent_references'] = [parent['name'] for parent in parents]
            for field, value in incoming.items():
                if not profile.get(field) or (field == '生年月日' and len(dates[0]) < len(dates[1])): profile[field] = value
            node['source_urls'] = list(dict.fromkeys([*node.get('source_urls', [node['source_url']] if node.get('source_url') else []), record['url'],
                                                      *(record[field] for field in ('search_url','profile_source') if record.get(field))]))


def connect_jra_registration_dates(horses, profiles):
    """Show a prototype's JRA registration cancellation separately from retirement."""
    for key, raw in profiles.items():
        item=horses.get(key)
        removed=raw.get('profile',{}).get('登録抹消日','')
        source=raw.get('source_url','')
        registered=re.search(r'pw01dud(?:00|10)(\d{10})',source)
        if (item is None or not isinstance(removed,str) or not re.fullmatch(r'\d{4}-\d{2}-\d{2}',removed)
                or urlsplit(source).hostname != 'www.jra.go.jp' or not registered
                or registered[1] != raw.get('id')):
            continue
        try: calendar_date.fromisoformat(removed)
        except ValueError: continue
        known=next((fact for fact in item.get('facts',[]) if fact[0] in ['竞赛登记注销','JRA 登记注销']),None)
        if known and known[1]!=removed: continue
        if known is None: item.setdefault('facts',[]).append(['JRA 登记注销',removed])
        sources=item.setdefault('sources',[])
        if not any(entry.get('url') == source for entry in sources):
            sources.append({'label':'JRA · 竞赛马登记资料','url':source})


def selected_race_course(manual, career, source):
    """Prefer a sourced venue over a career row that names only its country."""
    markers = {norm(value) for value in ['UAE', '香港', '米', '英', '仏', '仏国', '伊', '独', '独国',
               '沙', '豪', '新', '加', '愛', '海外', 'ドイツ', '德国', '德國', 'Germany', 'GER']}
    if manual:
        return manual
    if norm(career) in markers and source and norm(source) not in markers:
        return source
    return career or source or ''


def spelling_display_names(names):
    """Reuse unambiguous full-name translations across historical kana spellings."""
    labels = defaultdict(set)
    for original, chinese in names.items():
        if re.search(r'[\u3400-\u9fff]', chinese) and not re.search(r'[\u3040-\u30ff]', chinese):
            labels[pedigree_name(original)].add(chinese)
    return {key: next(iter(values)) for key, values in labels.items() if len(values) == 1}


def registered_display_aliases(profiles, aliases):
    """Reuse accepted Chinese display names without merging horse identities."""
    candidates = defaultdict(dict)
    births = defaultdict(set)
    for registered, raw in profiles:
        alias = aliases.get('registered-' + registered, {})
        birthday = re.fullmatch(r'(\d{4})年(\d{1,2})月(\d{1,2})日', raw.get('profile', {}).get('生年月日', ''))
        dated = '-'.join([birthday[1], birthday[2].zfill(2), birthday[3].zfill(2)]) if birthday else ''
        if raw.get('en'):
            births[norm(raw['en'])].add(dated or raw.get('profile', {}).get('生年月日', ''))
        chinese = alias.get('zh', '')
        if not (raw.get('en') and alias.get('source') and dated and dated == alias.get('birthday')
                and norm(raw.get('name')) == norm(alias.get('ja'))
                and re.search(r'[\u3400-\u9fff]', chinese) and not re.search(r'[\u3040-\u30ff]', chinese)):
            continue
        candidates[norm(raw['en'])][chinese] = alias['source']
    return {english: next(iter(labels.items())) for english, labels in candidates.items()
            if len(labels) == 1 and len(births[english]) == 1}


def source_display_alias(value, source_keys, aliases):
    """Apply a matched result-card name only while its recorded raw name agrees."""
    for key in source_keys:
        entry = aliases.get(key)
        if entry and (pedigree_name(value) == pedigree_name(entry.get('ja'))
                      or not entry.get('ja') and not entry.get('race_id')):
            return entry
    return None


def result_timing(margin):
    value = unicodedata.normalize('NFKC', str(margin or '')).strip()
    note = {'レコード': '纪录', '基準タイム': '基准时间', '基准タイム': '基准时间'}.get(value)
    if note:
        return {'margin': '', 'time_note': note, 'reported_margin': margin}
    for original, chinese in [('クビ', '颈差'), ('アタマ', '头差'), ('ハナ', '鼻差'), ('タイサ', '大差')]:
        value = value.replace(original, chinese)
    value = re.sub(r'(\d+)位降位', r'第\1名降位', value)
    value = re.sub(r'^(\d+)[・.](\d+/\d+)$', r'\1 \2', value)
    return {'margin': '' if value in ['---', '--'] else value}


def source_publisher(url):
    host = (urlsplit(url).hostname or '').lower()
    if host=='web.archive.org' and re.search(r'/https?://www\.france-galop\.com/',urlsplit(url).path):return 'France Galop'
    publishers = [('jra.go.jp', 'JRA'), ('jra.jp', 'JRA'), ('jra-van.jp', 'JRA-VAN'), ('keiba.go.jp', 'NAR'),
                  ('france-galop.com', 'France Galop'), ('deutscher-galopp.de', 'Deutscher Galopp'),
                  ('netkeiba.com', 'netkeiba'), ('jbis.or.jp', 'JBIS'), ('jbis.jp', 'JBIS'),
                  ('ibba.or.jp', '日本轻种马协会'), ('loveracing.nz', 'NZTR'),
                  ('coolmore.com', 'Coolmore'), ('equineline.com', 'Equineline'),
                  ('keeneland.com', 'Keeneland'), ('tjk.org', '土耳其赛马会'),
                  ('gestuet-ebbesloh.de', 'Ebbesloh牧场'), ('keibalab.jp', '竞马实验室'),
                  ('sports.yahoo.co.jp', 'Sportsnavi'),
                  ('ahonoora.com', '优骏足迹'), ('canalturf.com', 'Canalturf'),
                  ('racingpost.com', 'Racing Post'), ('thoroughbreddailynews.com', 'TDN'),
                  ('wikipedia.org', '维基百科'), ('phalarisproject.com', 'Phalaris Project'),
                  ('breednet.com.au', 'Breednet'),
                  ('emiratesracing.com', '阿联酋赛马管理局'),
                  ('irishracing.com', 'irishracing'),
                  ('gulfstreampark.com', '湾流园赛马场')]
    publishers.extend([('thevalley.com.au', 'The Valley'),
                       ('doncaster-racecourse.co.uk', 'Doncaster Racecourse')])
    return next((label for domain, label in publishers if host == domain or host.endswith('.' + domain)), '来源')


def source_identity(url):
    """Return a stable identity for equivalent desktop/mobile source URLs."""
    parsed = urlsplit(str(url or ''))
    host = (parsed.hostname or '').lower()
    if host == 'db.sp.netkeiba.com':
        host = 'db.netkeiba.com'
    elif host == 'jbis.jp':
        host = 'www.jbis.or.jp'
    path = quote((parsed.path or '/').rstrip('/'), safe="/:@%!-._~$&'()*+,;=")
    path = re.sub(r'%[0-9a-f]{2}', lambda match: match[0].upper(), path, flags=re.I)
    return host, path, parsed.query, parsed.fragment


def unique_source_urls(urls):
    seen = set()
    result = []
    for url in urls:
        key = source_identity(url)
        if key in seen:
            continue
        seen.add(key)
        result.append(url)
    return result


def normalize_distance_text(value):
    """Separate adjacent distance alternatives in imported course text."""
    text = str(value or '')
    return re.sub(r'(\d[\d,]*\s*m)\s+(?=\d[\d,]*\s*m)', r'\1、', text, flags=re.I)


def equivalent_result_rows(archive, primary):
    if archive['date'] != primary['date'] or archive.get('distance') != primary.get('distance'):
        return False
    left, right = archive['entrants'], primary['entrants']
    if not left or len(left) != len(right):
        return False
    a = {row.get('number'): row for row in left}
    b = {row.get('number'): row for row in right}
    if None in a or None in b or len(a) != len(left) or len(b) != len(right) or a.keys() != b.keys():
        return False
    for number, row in a.items():
        other = b[number]
        if str(row['place']) != str(other['place']) or row.get('weight') != other.get('weight') or row.get('weight') is None:
            return False
        # Comparable source names must agree. Japanese/English editions are checked through the registered prototype and field.
        name, other_name = norm(row['horse']['name']), norm(other['horse']['name'])
        if bool(re.search(r'[\u3040-\u30ff]', name)) == bool(re.search(r'[\u3040-\u30ff]', other_name)) and name != other_name:
            return False
    winner = next((row for row in left if str(row['place']) == '1'), None)
    if not winner or not winner.get('time'):
        return False
    def clock(value):
        match = re.fullmatch(r'R?(\d+)[:.](\d{2})[.](\d+)', str(value or ''))
        return (int(match[1]), int(match[2]), match[3].rstrip('0')) if match else None
    return clock(winner['time']) is not None and clock(winner['time']) == clock(b[winner['number']].get('time'))


def lineage_profile_key(node, parents, nodes):
    """Identify a named, dated horse through both explicitly recorded parents."""
    birthday = re.search(r'\d{4}', node.get('profile', {}).get('生年月日', ''))
    year = int(birthday[0]) if birthday else node.get('born')
    english = norm(node.get('en', ''))
    references = node.get('parent_references', [])
    names = []
    for index in range(2):
        parent = nodes.get(parents[index], {}) if index < len(parents) else {}
        name = parent.get('en') or (references[index] if index < len(references) else '')
        names.append(norm(name))
    if not english or not isinstance(year, int) or not all(names) or names[0] == names[1]: return None
    return english, year, *names


def connect_retired_facilities(catalog, profiles, originals, reference, memorial_sites=None):
    """Connect accepted locations and memorials by their registered facility URLs."""
    def relation_labels(previous, relation):
        labels = ['在籍记录' if value == '官网在籍名录' else value for value in previous
                  if value and value != '官方历史与纪念资料']
        return list(dict.fromkeys([*labels, relation]))

    by_source = defaultdict(set)
    for key, farm in catalog['farms'].items():
        for source in [farm.get('guide_source', ''), *(row['url'] for row in farm.get('sources', []))]:
            if re.fullmatch(r'https://uma-furusato.com/search_farm/(?:entry-)?\d+\.html', source):
                by_source[source].add(key)
    for key, profile in profiles.items():
        horse = catalog['horses'].get(key)
        if not horse or profile.get('jbis_id') != horse_identity(originals[key].get('jbis', '')): continue
        for location in profile.get('facilities', []):
            memorial = (memorial_sites or {}).get(location['source'])
            if memorial and location['type'] == 'memorial':
                facts = horse.setdefault('facts', [])
                existing = next((row for row in facts if row[0] == '纪念地点'), None)
                if existing:
                    existing[1] = '／'.join(dict.fromkeys([*existing[1].split('／'), memorial]))
                else:
                    position = next((index + 1 for index, row in enumerate(facts) if row[0] == '去世'), len(facts))
                    facts.insert(position, ['纪念地点', memorial])
                sources = horse.setdefault('sources', [])
                if not any(row['url'] == location['source'] for row in sources):
                    sources.append({'label': '纪念地点 · '+memorial, 'url': location['source']})
                continue
            matches = by_source.get(location['source'], set())
            if len(matches) != 1 or location['type'] not in ['resident', 'memorial']: continue
            farm_id = next(iter(matches)); farm = catalog['farms'][farm_id]
            deceased = any(label == '去世' and value for label, value in horse.get('facts', []))
            relation = '纪念场所' if location['type'] == 'memorial' else '历史安置' if deceased else '在籍记录'
            related = next((row for row in farm['related_horses'] if row['id'] == key), None)
            if related is None:
                related = {**reference(key), 'relations': [], 'participations': [], 'years': [], 'representative_races': []}
                farm['related_horses'].append(related)
            related['relations'] = relation_labels(related.get('relations', [related.get('relation', '')]), relation)
            related['relation'] = '／'.join(value for value in related['relations'] if value)
            existing = next((row for row in horse.setdefault('facilities', []) if row['id'] == farm_id), None)
            if existing:
                existing['relation'] = '／'.join(relation_labels(existing['relation'].split('／'), relation))
            else:
                horse['facilities'].append({'id': farm_id, 'zh': farm['zh'], 'relation': relation, 'period': ''})
            farm['related_horses'].sort(key=lambda row: row.get('order', 99999))
            farm['search_names'] = list(dict.fromkeys([*farm.get('search_names', []), horse['zh']]))


def supplement_career_record(row, official_rows):
    """Fill absent career facts from the same dated start without replacing recorded values."""
    country_only = row.get('track') in ['米', '英', '仏', '仏国', '伊', '独', '豪', '新', '海外']
    def same_distance(entry):
        if entry.get('distance') == row.get('distance'): return True
        distance = row.get('distance'); exact = entry.get('distance')
        if not country_only or not isinstance(distance, (int, float)) or not isinstance(exact, (int, float)):
            return False
        if distance % 100 or round(exact, -2) != distance or not re.search(r'弗隆|英里', entry.get('distance_text', '')):
            return False
        # JRA rounds some overseas distances; the same horse's other start facts must agree.
        if any(row.get(field) in (None, '') or row.get(field) != entry.get(field) for field in ['field', 'weight']):
            return False
        jockey = lambda value: norm(value.get('name', '') if isinstance(value, dict) else value)
        if not jockey(row.get('jockey')) or jockey(row.get('jockey')) != jockey(entry.get('jockey')):
            return False
        primary_time = re.fullmatch(r'(\d+)[:.](\d{2})\.(\d+)', row.get('time', ''))
        exact_time = re.fullmatch(r'(\d+)[:.](\d{2})\.(\d+)', entry.get('time', ''))
        return bool(primary_time and exact_time and primary_time.groups()[:2] == exact_time.groups()[:2]
                    and exact_time[3].startswith(primary_time[3]))
    matches = [entry for entry in official_rows if entry['date'] == row.get('date')
               and same_distance(entry) and entry['place'] == str(row.get('place'))
               and (not row.get('track') or country_only or norm(row['track']) == norm(entry['track']))]
    if len(matches) != 1: return row
    entry = matches[0]; enriched = dict(row)
    if country_only and entry.get('track') and entry['track'] not in ['米', '英', '仏', '仏国', '伊', '独', '豪', '新', '海外']:
        enriched['track'] = entry['track']
    for field in ['track', 'surface', 'condition', 'field', 'number', 'horse_number', 'popularity', 'time', 'last_3f']:
        if enriched.get(field) in (None, '') and entry.get(field) not in (None, ''):
            enriched[field] = entry[field]
    jockey = enriched.get('jockey') or {}
    if not (jockey.get('name') if isinstance(jockey, dict) else jockey) and entry.get('jockey'):
        enriched['jockey'] = entry['jockey']
    if enriched != row: enriched['supplement_source'] = entry['source_url']
    return enriched


def prototype_registrations(originals, profiles, registered_profiles):
    """Join real source names to fictional display identities through a verified JBIS profile."""
    matches = defaultdict(set)
    for key, horse in originals.items():
        raw = profiles.get(key, {})
        if not horse.get('cids') or raw.get('id') != horse_identity(horse.get('jbis', '')): continue
        profile = dict(raw.get('profile', {})); parents = raw.get('pedigree', [])
        if len(parents) >= 4: profile.update({'父': parents[0]['name'], '母': parents[3]['name']})
        identity = profile_identity(raw.get('name', ''), profile)
        candidates = registered_profiles.get(identity, set()) if identity else set()
        if len(candidates) == 1: matches[next(iter(candidates))].add(key)
    return {registered: next(iter(keys)) for registered, keys in matches.items() if len(keys) == 1}


def jbis_profile_registrations(profiles, registered_profiles, established, protected=()):
    """Join unique full identities while preserving established registrations."""
    by_identity = defaultdict(set)
    jbis_identities = defaultdict(set)
    for raw in profiles.values():
        hid = horse_identity(raw.get('source_url', ''))
        parents = raw.get('pedigree', [])
        if not hid or hid != raw.get('id') or len(parents) < 4:
            continue
        profile = {**raw.get('profile', {}), '父': parents[0].get('name', ''), '母': parents[3].get('name', '')}
        identity = profile_identity(raw.get('name', ''), profile)
        if identity:
            by_identity[identity].add(hid)
            jbis_identities[hid].add(identity)
    registered_identities = defaultdict(set)
    for identity, registrations in registered_profiles.items():
        for registered in registrations:
            registered_identities[registered].add(identity)
    known = defaultdict(set)
    for registered, hid in established.items():
        known[hid].add(registered)
    matches = {}
    for identity, hids in by_identity.items():
        registrations = registered_profiles.get(identity, set())
        if len(hids) != 1 or len(registrations) != 1:
            continue
        hid, registered = next(iter(hids)), next(iter(registrations))
        if (registered in protected or len(jbis_identities[hid]) != 1 or len(registered_identities[registered]) != 1
                or established.get(registered) not in [None, hid, 'registered-' + registered]
                or known[hid] - {registered}):
            continue
        matches[registered] = hid
    return matches


def person_history(records, role):
    """Summarize a person's dated riding or training records."""
    entries = {(row['date'], row['horse'], row['race']): row for row in records
               if re.fullmatch(r'\d{4}-\d{2}-\d{2}', row.get('date', ''))
               and str(row.get('place', '')).isdigit() and int(row['place']) > 0 and row.get('horse') and row.get('race')}
    winners = [row for row in entries.values() if str(row['place']) == '1']
    selected = sorted(winners or entries.values(), key=lambda row: (row.get('grade') not in ['GI', 'JpnI', 'J-GI'], int(row['place']), row['date']))[:3]
    sentences = []
    for row in sorted(selected, key=lambda row: row['date']):
        year, month, day = map(int, row['date'].split('-'))
        subject = ('策骑' if role == 'jockey' else '其训练的')+row['horse']
        result = '赢得'+row['race'] if str(row['place']) == '1' else '在'+row['race']+'获得第'+str(row['place'])+'名'
        sentences.append(f'{year}年{month}月{day}日，'+subject+result+'。')
    if not sentences:
        statuses = [row for row in records if re.fullmatch(r'\d{4}-\d{2}-\d{2}', row.get('date', ''))
                    and row.get('place') in ['取消', '除外', '中止', '失格'] and row.get('horse') and row.get('race')]
        for row in sorted(statuses, key=lambda row: row['date'])[:3]:
            year, month, day = map(int, row['date'].split('-'))
            when = f'{year}年{month}月{day}日'
            if row['place'] in ['取消', '除外']:
                subject = '原定于'+when+'策骑'+row['horse'] if role == 'jockey' else '其训练的'+row['horse']+'原定于'+when
                ending = '随后取消出赛' if row['place'] == '取消' else '随后被除外'
                sentences.append(subject+'参加'+row['race']+'，该马'+ending+'。')
            else:
                subject = ('策骑' if role == 'jockey' else '其训练的')+row['horse']
                sentences.append(when+'，'+subject+'参加'+row['race']+'，'+('该马未完成比赛' if row['place'] == '中止' else '该马被判失格')+'。')
    return [{'title': '骑乘经历' if role == 'jockey' else '训练经历', 'text': ''.join(sentences)}] if sentences else []


def connect_result_summaries(catalog):
    """Link event and course summaries to the accepted race's winning entrant."""
    for kind in ['events', 'courses']:
        for item in catalog.get(kind, {}).values():
            for summary in item.get('records', []):
                race = catalog.get('races', {}).get(summary.get('id'))
                if not race: continue
                summary['course_id'] = race['course_id']
                event = catalog.get('events', {}).get(race.get('event_id'))
                if event:
                    summary['event_id'] = event['id']
                    summary['event_name'] = event['zh']
                winners = [row for row in race['entrants'] if row['place'] == '1']
                if not winners: continue
                winner = winners[0]
                summary.update(winner='、'.join(row['zh'] for row in winners if row.get('zh')),
                               winner_id=winner.get('prototype_id', ''),
                               winner_ids=[row.get('prototype_id', '') for row in winners if row.get('prototype_id')],
                               winners=[{'zh': row.get('zh', ''), 'id': row.get('prototype_id', ''), 'card_id': row.get('horse_id', '')} for row in winners],
                               jockey=winner.get('jockey_name', ''), jockey_id=winner.get('jockey_id', ''))
                if winner.get('horse_id') in catalog.get('cards', {}):
                    summary['winner_card_id'] = winner['horse_id']


def apply_entrant_updates(race, updates, nonstarters=()):
    if not race.get('entrants'): return
    for row in race.get('entrants', []):
        change = updates.get(row.get('source_horse_id'), {})
        if not change and row.get('registered_id'):
            change = updates.get('registered-'+row['registered_id'], {})
        expected = change.get('expected_name')
        if expected is not None and norm(row.get('horse', {}).get('name', '')) != norm(expected):
            continue
        row.update({key: value for key, value in change.items() if key not in ('expected_name','field_sources')})
        if change.get('field_sources'):
            row.setdefault('field_sources', {}).update(change['field_sources'])
    numbers = {row.get('number') for row in race['entrants']}
    for row in nonstarters:
        if (row.get('place') in ['取消', '除外'] and row.get('number') is not None
                and row['number'] not in numbers and row.get('place_source') and row.get('horse', {}).get('name')):
            race['entrants'].append(deepcopy(row))
            numbers.add(row['number'])


def apply_parent_link_corrections(nodes, edges, corrections):
    """Replace a specified wrong parent link using a separately sourced identity."""
    for hid, change in corrections.items():
        child = nodes.get(hid, {})
        parents = list(edges.get(hid, []))
        while len(parents) < 2: parents.append('')
        index = 0 if change.get('role') == '父' else 1
        born = re.search(r'\d{4}', str(child.get('profile', {}).get('生年月日') or child.get('born') or ''))
        replacement = change.get('parent', {})
        replacement = {**nodes.get(replacement.get('id'), {}), **replacement}
        reported_name = change.get('reported_name')
        references = child.get('parent_references', [])
        if (change.get('role') not in ['父', '母'] or pedigree_name(child.get('ja')) != pedigree_name(change.get('name'))
                or not born or int(born[0]) != change.get('born')
                or parents[index] != change.get('reported_parent') or not change.get('source')
                or (not parents[index] and (not reported_name or len(references) <= index
                    or pedigree_name(references[index]) != pedigree_name(reported_name)))
                or not replacement.get('id') or not replacement.get('source_url')
                or replacement['id'] == hid or not parent_birth_precedes_child(child, replacement)
                or not parent_sex_matches_role(replacement, change['role'])):
            continue
        nodes[replacement['id']] = {**nodes.get(replacement['id'], {}), **replacement}
        parents[index] = replacement['id']
        edges[hid] = parents
        child['source_urls'] = list(dict.fromkeys([*child.get('source_urls', [child.get('source_url', '')]), change['source']]))


def remove_parent_link_corrections(edges, removals):
    """Drop an imported parent edge when the source only provides a colliding name."""
    for hid, roles in removals.items():
        parents = list(edges.get(hid, []))
        for role in roles if isinstance(roles, list) else [roles]:
            index = 0 if role == '父' else 1
            if index < len(parents):
                parents[index] = ''
        edges[hid] = parents


def remove_anachronistic_parent_links(nodes, edges):
    """Retain reported names when a linked identity has an impossible age or sex."""
    removed = []
    for hid, parents in edges.items():
        for index, parent in enumerate(parents):
            if not parent or (parent_birth_precedes_child(nodes.get(hid, {}), nodes.get(parent, {}))
                              and parent_sex_matches_role(nodes.get(parent, {}), '父' if index == 0 else '母')):
                continue
            node = nodes[hid]
            names = list(node.get('parent_names', []))
            while len(names) <= index: names.append('')
            if not names[index]: names[index] = nodes[parent].get('zh', '')
            node['parent_names'] = names
            parents[index] = ''
            removed.append((hid, parent))
    return removed


def serialize_racing_details(catalog, version, version_key='detail_version', indexed_keys=('events', 'races', 'people', 'farms', 'clubs', 'courses', 'horses')):
    """Record byte ranges while writing the same JSON that other catalog readers consume."""
    output = BytesIO()
    offsets = {}
    sections = {}
    def encode(value):
        return json.dumps(value, ensure_ascii=False, separators=(',', ':')).encode('utf-8')
    output.write(b'{' + encode(version_key) + b':' + encode(version))
    for kind, items in catalog.items():
        output.write(b',' + encode(kind) + b':')
        if kind not in indexed_keys:
            body = encode(items)
            if kind == 'japan_honors' and items:
                sections['awards'] = [output.tell(), len(body)]
            output.write(body)
            continue
        ranges = offsets[kind] = {}
        output.write(b'{')
        for index, (key, item) in enumerate(items.items()):
            if index: output.write(b',')
            output.write(encode(key) + b':')
            body = encode(item)
            ranges[key] = [output.tell(), len(body)]
            output.write(body)
        output.write(b'}')
    output.write(b'}\n')
    index = {'version': version, 'ranges': offsets}
    if sections: index['sections'] = sections
    return output.getvalue().decode('utf-8'), index


def hub_directory(catalog):
    fields = {'horses': ('id', 'zh', 'cid', 'photo'), 'people': ('id', 'roles', 'photo'),
              'courses': ('id', 'zh', 'country', 'photo'), 'clubs': ('id', 'photo'), 'farms': ('id', 'photo')}
    hub = {kind: [{key: item[key] for key in (*keys, 'cover_tint') if key in item} for item in catalog[kind].values()]
           for kind, keys in fields.items()}
    for row, horse in zip(hub['horses'], catalog['horses'].values()):
        row['honors'] = [{key: honor[key] for key in ('featured', 'category', 'title') if key in honor}
                         for honor in horse.get('honors', []) if honor.get('featured') or not catalog.get('japan_honors')]
    hub['counts'] = {kind: len(catalog[kind]) for kind in ('events', 'races')}
    hub['japan_honors'] = [{'category': entry['category']} for entry in catalog.get('japan_honors', [])]
    return hub


def list_directories(catalog):
    """Keep the list API's summary fields and the facts used for filtering."""
    omitted = {'records','entrants','honors','achievements','combinations','relations','pedigree','visits',
               'images','sources','paragraphs','related_horses','identities','major_wins','links'}
    def names(item):
        return [{'zh':horse['zh']} for horse in item.get('related_horses', [])]
    directories = {}
    for kind in ('events','races','people','farms','clubs','courses'):
        rows = directories[kind] = {}
        for key, item in catalog[kind].items():
            row = rows[key] = {field:value for field,value in item.items() if field not in omitted}
            row['related_horses'] = names(item)
            if kind == 'events' and not item.get('grade'):
                row['records'] = [{field:r.get(field) for field in ('grade','date')} for r in item.get('records', [])]
            if 'identities' in item:
                row['identities'] = {role:{**{k:profile[k] for k in ('facts','status') if k in profile},
                                           **({'related_horses':names(profile)} if 'related_horses' in profile else {})}
                                     for role,profile in item['identities'].items()}
    return directories


def connect_archive_pedigrees(nodes, edges, pedigrees, careers, legacy_to_node, translate):
    archive_nodes = {urlsplit(row['source_url']).path: legacy_to_node[key] for key, row in careers.items()
                     if row.get('source_url') and legacy_to_node.get(key) in nodes}
    def node_id(path):
        return archive_nodes.get(path) or 'ahonoora-' + path.rsplit('/', 1)[-1].removesuffix('.html')
    for path, parents in pedigrees.items():
        child_id = node_id(path)
        child = nodes.get(child_id)
        if not child or len(parents) != 2: continue
        previous = list(edges.get(child_id, []))
        pair = (previous + ['', ''])[:2]
        names = child.get('parent_references', [])
        for index, parent in enumerate(parents):
            if pair[index] or not parent or index >= len(names) or pedigree_name(names[index]) != pedigree_name(parent['name']): continue
            parent_id = node_id(urlsplit(parent['url']).path)
            if parent_id == child_id or parent_id in pair: continue
            existing = nodes.get(parent_id, {})
            birth = re.search(r'\d{4}', existing.get('profile', {}).get('生年月日', ''))
            known_year = int(birth[0]) if birth else existing.get('born')
            if known_year and known_year != parent['born']: continue
            if not parent_sex_matches_role(existing, '父' if index == 0 else '母'): continue
            nodes.setdefault(parent_id, {'id':parent_id, 'ja':parent['name'], 'zh':translate(parent['name']),
                             'born':parent['born'], 'profile':{'性別':'牡' if index == 0 else '牝'}, 'source_url':parent['url']})
            pair[index] = parent_id
        if any(pair) and pair != previous: edges[child_id] = pair


def build():
    from opencc import OpenCC
    simplified = OpenCC('t2s').convert
    originals = read_window(DATA / 'sources/horses/horses-details.js')
    corpus = read_json(DATA / 'sources/racing/source-records.json', {})
    regional=read_json(DATA/'sources/racing/regional-sources.json',{})
    historical=read_json(DATA/'sources/racing/historical-sources.json',{})
    overrides = read_json(DATA / 'sources/racing/overrides.json', {})
    editions = read_json(DATA / 'sources/racing/editions.json', {})
    corpus['netkeiba_entrants'] = corrected_entrant_profiles({**editions.get('registered_profiles', {}), **corpus.get('netkeiba_entrants', {})},
        overrides.get('source_identities', {}).get('netkeiba_profile_corrections', {}))
    curated_results={key:race for key,race in overrides.get('races',{}).items() if race.get('entrants')}
    edition_races = editions.get('races', {})
    historical['entrant_profiles'] = {**editions.get('entrant_profiles', {}), **historical.get('entrant_profiles', {})}
    edition_metadata = read_json(DATA / 'sources/racing/edition-metadata.json', {}).get('corrections', {})
    def corrected_race_sources(rows):
        result = {}
        for key, raw in rows.items():
            correction = editions.get('source_identity_corrections', {}).get(raw.get('source_url'))
            if correction:
                raw = {**raw, 'id': correction['id'], 'number': correction['number'],
                       'additional_sources': [*raw.get('additional_sources', []),
                           {'label': 'JBIS · 同日场次编号核对', 'url': correction['verification_source']}]}
                key = raw['id']
            raw = corrected_result_metadata(raw, edition_metadata.get(raw.get('source_url'), {}))
            key = raw['id']
            result[key] = raw
        return result
    edition_races = corrected_race_sources(edition_races)
    corrected_edition_ids = {}
    corrected_edition_cards = {}
    for previous_id, correction in overrides.get('edition_corrections', {}).items():
        raw = edition_races.get(previous_id)
        if not raw or raw['source_url'] != correction['archive']: continue
        target = correction['id']
        if target != previous_id and target in edition_races: raise ValueError('Conflicting corrected edition: ' + target)
        del edition_races[previous_id]
        edition_races[target] = {**raw, **{field:correction[field] for field in ('id','date','course','number','distance')},
                                 'additional_sources':[*raw.get('additional_sources', []),
                                     {'label':'当届比赛资料核对', 'url':correction['source']}]}
        if target != previous_id:
            corrected_edition_ids[previous_id] = target
            for i, entrant in enumerate(raw['entrants'], 1):
                previous_card = entrant.get('source_horse_id') or previous_id + '-entrant-' + str(i)
                if entrant.get('number') is not None: corrected_edition_cards[previous_card] = (target, entrant['number'])
    historical_races={**edition_races,**corrected_race_sources(corpus.get('netkeiba_races',{})),**corrected_race_sources(historical.get('supplemental_races',{})),**corrected_race_sources(historical.get('races',{})),**curated_results}
    for key, custom in overrides.get('races', {}).items():
        apply_entrant_updates(historical_races.get(key, {}), custom.get('entrant_updates', {}), custom.get('nonstarters', []))
        if key in historical_races and 'published_prizes' in custom:
            historical_races[key]['published_prizes'] = deepcopy(custom['published_prizes'])
    for raw in curated_results.values():
        for row in raw['entrants']:
            for field,default in {'number':None,'margin':'','time':'','earnings':None,'sex_age':'','jockey':{},'horse':{},'sire':{},'dam':{}}.items():
                row.setdefault(field,default)
            row['horse'].setdefault('url','');row['jockey'].setdefault('url','')
    official = read_json(DATA / 'sources/racing/official-profiles.json', {})
    pedigree = read_json(DATA / 'sources/horses/pedigree-source.json', {})
    pedigree_records,pedigree_by_id=source_index(pedigree)
    canonical_pedigree=make_canonicalizer(pedigree_by_id)
    prototype_names={key:pedigree_by_id.get(canonical_pedigree(key),{}).get('real_name_zh') or horse['zh'] for key,horse in originals.items()}
    character_index=read_window(DATA/'sources/characters/character-index-data.js')
    character_order={row['id']:index for index,row in enumerate(character_index)}
    character_names={row['id']:row['zh'] for row in character_index}
    names = {}
    for row in [*originals.values(), *(node for node in pedigree_records if not node.get('alias_of'))]:
        chinese=simplified(row.get('real_name_zh') or row.get('zh',''))
        if row.get('ja') and row.get('zh') and (re.search(r'[\u3400-\u9fff]',chinese) and not re.search(r'[\u3040-\u30ff]',chinese) or norm(row['ja']) not in names):
            names[norm(row['ja'])] = chinese
        if row.get('en') and row.get('zh'):
            names[norm(row['en'])] = chinese
        if row.get('real_name'):names[norm(row['real_name'])]=chinese
        if row.get('real_name_en'):names[norm(row['real_name_en'])]=chinese
    for key, value in {**overrides.get('names', {}),**overrides.get('person_names',{})}.items():
        names[norm(key)] = value
    for raw in [*corpus.get('jra_entrants',{}).values(), *corpus.get('netkeiba_entrants',{}).values()]:
        accepted=names.get(norm(raw.get('name',''))) or names.get(norm(raw.get('en','')))
        if accepted and not re.search(r'[\u3040-\u30ff]',accepted):
            names.setdefault(norm(raw.get('name','')),accepted)
        if raw.get('en') and accepted and not re.search(r'[\u3040-\u30ff]',accepted):
            names.setdefault(norm(raw['en']),accepted)
    inherited_name_sources = {}
    profiles = [*corpus.get('jra_entrants', {}).items(), *corpus.get('netkeiba_entrants', {}).items()]
    for english, (chinese, source) in registered_display_aliases(profiles, historical.get('name_aliases', {})).items():
        if english not in names:
            names[english] = simplified(chinese)
            inherited_name_sources[english] = source
    for key,raw in corpus.get('horses',{}).items():
        original=originals.get(key,{})
        old_date=re.search(r'(\d{4})[年.-]\s*(\d+)[月.-]\s*(\d+)',str(original.get('birthdate','')))
        source_date=re.search(r'(\d{4})[年.-]\s*(\d+)[月.-]\s*(\d+)',raw.get('profile',{}).get('生年月日',''))
        if old_date and source_date and tuple(map(int,old_date.groups()))==tuple(map(int,source_date.groups())) and raw['id']==horse_identity(original.get('jbis','')):
            names.setdefault(norm(raw['name']),simplified(prototype_names[key]))
    spelling_names = spelling_display_names(names)
    terms=sorted(overrides.get('terms',{}).items(),key=lambda pair:-len(pair[0]))
    term_lookup={norm(key):value for key,value in overrides.get('terms',{}).items()}

    @lru_cache(maxsize=65536)
    def zh(value):
        value = str(value or '').strip()
        if norm(value) in term_lookup:return term_lookup[norm(value)]
        fixed = {'牡':'牡马','牝':'牝马','セン':'阉马','セ':'阉马','騸':'阉马','芝':'草地','ダ':'泥地','ダート':'泥地','障':'障碍',
                 'TURF':'草地','DIRT':'泥地','JUMP':'障碍','FIRM':'良','GOOD':'稍重','SOFT':'重','HEAVY':'不良',
                 'FINE':'晴','CLOUDY':'阴','RAIN':'雨','LIGHT RAIN':'小雨','SNOW':'雪','LIGHT SNOW':'小雪','クビ':'颈差','アタマ':'头差','ハナ':'鼻差','NK':'颈差','HD':'头差','NS':'鼻差',
                 '栗 東':'栗东','美 浦':'美浦','RITTO':'栗东','MIHO':'美浦','JPN':'日本','USA':'美国','GB':'英国','IRE':'爱尔兰','FR':'法国','CAN':'加拿大','GER':'德国',
                 'JRA年度代表馬':'JRA 年度代表马','年度代表馬':'年度代表马','最優秀3歳牝馬':'最优秀三岁牝马','最優秀4歳牝馬':'最优秀四岁牝马'}
        if value in fixed: return fixed[value]
        accepted=names.get(norm(value))
        if accepted and not re.search(r'[\u3040-\u30ff]',accepted):return accepted
        result=value
        for original,chinese in terms:
            if len(original)<2 or original in ['セン','フリー','名古','条件'] or re.search(r'[\u3040-\u30ff]',original) and len(original)<=2 or re.fullmatch(r'[A-Za-z0-9.]+',original):continue
            result=result.replace(original,chinese)
        result=simplified(result)
        for original,chinese in [('辺','边'),('沢','泽'),('豊','丰'),('竜','龙'),('浜','滨'),('桜','樱'),('県','县'),('児','儿'),('瀬','濑'),('徳','德'),('広','广'),('薫','薰'),('郷','乡'),('嶋','岛'),('蔵','藏'),('満','满'),('譲','让'),('雑','杂'),('増','增')]:
            result=result.replace(original,chinese)
        for original,chinese in [('関','关'),('栄','荣'),('斉','齐'),('済','济'),('芸','艺'),('渓','溪'),('鉄','铁'),('亀','龟'),('応','应'),('専','专'),('帯','带'),('団','团'),('楽','乐'),('転','转'),('稲','稻'),('歳','岁'),('実','实'),('経','经'),('黒','黑'),('渋','涩'),('戸','户'),('亜','亚'),('塩','盐'),('脇','胁')]:
            result=result.replace(original,chinese)
        result=re.sub(r'([\u3400-\u9fff])々', r'\1\1', result)
        result=re.sub(r'(?<=\d)[戦戰战](?=\s*\d+勝|\s*\d+胜|$)', '场', result)
        result=result.replace('万円','万日元').replace('戦','战').replace('竞马场','赛马场').replace('骑师','骑手').replace('日圆','日元').replace('现・','现为')
        return result

    def grade(value):
        result=unicodedata.normalize('NFKC',str(value or '')).strip()
        result=re.sub(r'^J[.・·-]?\s*G', 'J-G', result, flags=re.I)
        for level in ['3','2','1']:result=re.sub(r'^(Jpn|J-G|G)'+level+r'$',lambda m:{'jpn':'Jpn','j-g':'J-G','g':'G'}[m[1].lower()]+{'1':'I','2':'II','3':'III'}[level],result,flags=re.I)
        return {'リステッド': 'L', '重賞': '重赏'}.get(result, result)

    def sourced_grade(raw):
        explicit = grade(raw.get('grade'))
        if explicit: return explicit
        conditions = unicodedata.normalize('NFKC', raw.get('conditions', ''))
        if re.search(r'新馬|未勝利|\bMAIDEN\b', conditions, re.I): return '新马·未胜利'
        if re.search(r'\d+万円?(?:以下|下)|[123]勝(?:クラス)?', conditions): return '条件赛'
        if re.search(r'オープン|\bOPEN\b', conditions, re.I): return 'OP'
        return ''

    def organization_text(value):
        value=unicodedata.normalize('NFKC',str(value or ''))
        for original,chinese in sorted(overrides.get('owner_names',{}).items(),key=lambda pair:-len(pair[0])):
            value=value.replace(unicodedata.normalize('NFKC',original),chinese)
        value=zh(value)
        corporate = re.search(r'\(\s*(株|有)\s*\)|株式会社|有限会社', value)
        if corporate:
            suffix = '股份公司' if corporate[0] == '株式会社' or corporate[1] == '株' else '有限公司'
            value = re.sub(r'\(\s*(?:株|有)\s*\)|株式会社|有限会社', '', value).strip()
            value = re.sub(r'公司$', '', value).strip()+suffix
        if re.fullmatch(r'[\u3400-\u9fff\s]{2,12}',value):value=re.sub(r'\s+','',value)
        return value

    def origin_text(value):
        countries = {'米':'美国','英':'英国','愛':'爱尔兰','爱':'爱尔兰','仏':'法国','独':'德国',
                     '伊':'意大利','豪':'澳大利亚','新':'新西兰','加':'加拿大','亜':'阿根廷',
                     '伯':'巴西','智':'智利','南阿':'南非','香':'中国香港',
                     'アメリカ':'美国','イギリス':'英国','アイルランド':'爱尔兰','フランス':'法国',
                     'ドイツ':'德国','イタリア':'意大利','オーストラリア':'澳大利亚','ニュージーランド':'新西兰',
                     'カナダ':'加拿大','アルゼンチン':'阿根廷','ブラジル':'巴西','チリ':'智利','南アフリカ':'南非',
                     'AUS':'澳大利亚','USA':'美国','ITA':'意大利','GBR':'英国','IRE':'爱尔兰','FRA':'法国','NZL':'新西兰','JPN':'日本'}
        translated = countries.get(str(value or '').strip(), zh(value)).replace('様似', '样似')
        return re.sub(r'产$', '', translated)

    def race_title(value):
        value=unicodedata.normalize('NFKC',str(value or ''))
        value=re.sub(r'\s+(?:G|Jpn)[IV123]+\s*$','',value)
        division=re.search(r'\s*[（(]分割(\d+)[）)]$',value)
        if division: value=value[:division.start()]
        result=zh(value)
        result = re.sub(r'\(グランプリ\)', '（大奖赛）', result)
        result = re.sub(r'\(オークス\)', '（橡树大赛）', result)
        result = result.replace('ディープインパクト', '大震撼')
        result=re.sub(r'(\d+)才',r'\1岁',result)
        if division: result+='（第'+division[1]+'组）'
        groups={'イ':'甲','ロ':'乙','ハ':'丙','ニ':'丁','ホ':'戊','ヘ':'己','ト':'庚'}
        result=re.sub(r'([ABC][1-9]?|岁|特别赛)\s*([イロハニホヘト])(?=\s|$)',lambda m:m[1]+' '+groups[m[2]]+'组',result)
        result=re.sub(r'\bOP\b','公开赛',result)
        result=re.sub(r'(\d+)万日元下',r'\1万日元以下',result)
        result=re.sub(r'(\d+)万下',r'\1万日元以下',result)
        result=re.sub(r'条件$', '条件赛', result)
        return ordinary_race_title(result)

    name_sources={**inherited_name_sources, **{norm(key):url for key,url in overrides.get('name_sources',{}).items()}}

    def horse_name(value,*source_keys):
        for approved in [names.get(norm(value)), spelling_names.get(pedigree_name(value)), overrides.get('terms',{}).get(value)]:
            if (approved and not re.search(r'[\u3040-\u30ff]',approved)
                    and (re.search(r'[\u3400-\u9fff]',approved) or re.fullmatch(r'[A-Z](?:[ .&/-]*[A-Z]){0,7}\.?',approved))):
                return approved,name_sources.get(norm(value),'')
        entry=source_display_alias(value, source_keys, historical.get('name_aliases', {}))
        if entry:return simplified(entry['zh']),entry['source']
        return str(value or '').strip() if re.search(r'[\u3040-\u30ff]', str(value or '')) else simplified(str(value or '').strip()),''

    def date_text(value):
        value=str(value or '')
        match=re.search(r'(\d{4})[./年-]\s*(\d{1,2})[./月-]\s*(\d{1,2})',value)
        return f'{int(match[1])}-{int(match[2]):02}-{int(match[3]):02}' if match else zh(value)

    def quantity(value):
        return f'{value:g}' if isinstance(value,(int,float)) else str(value or '')

    catalog = {kind: {} for kind in ['events','races','people','farms','clubs','courses','cards','horses']}
    prototype_by_jbis = {horse_identity(h.get('jbis', '')): key for key, h in originals.items()
                         if horse_identity(h.get('jbis', '')) and h.get('cids')}
    registered_to_node = {}
    for key,h in originals.items():
        registered = horse_key(h.get('netkeiba',''))
        if registered and horse_identity(h.get('jbis','')):
            registered_to_node[registered]=horse_identity(h['jbis'])
    legacy_jbis = shared_pedigree_ids(originals,pedigree_by_id,canonical_pedigree,corpus.get('horses',{}))
    legacy_to_node = {}
    legacy_profile_aliases = {}
    for node in pedigree.get('nodes',[]):
        target=pedigree_by_id[canonical_pedigree(node['id'])]
        profile_hid=horse_profile_identity(target.get('profile_url',''))
        hid = legacy_jbis.get(target['id']) or profile_hid
        registered = horse_key(target.get('profile_url',''))
        if not hid and registered: hid = registered_to_node.get(registered,'registered-'+registered)
        legacy_to_node[node['id']] = hid or 'pedigree-'+target['id']
        # Preserve former card URLs without using JBIS numbers as registered IDs.
        if profile_hid and hid:legacy_profile_aliases['registered-'+profile_hid]=hid
        if registered: registered_to_node[registered]=legacy_to_node[node['id']]
    prototype_by_registered = {registered:key for key,h in originals.items()
        if h.get('cids') and (registered:=horse_key(h.get('netkeiba','')))}
    prototype_by_nar={lineage:entry['prototype_id'] for lineage,entry in regional.get('identities',{}).items()}
    regional_profiles_by_url = {p['source_url']:p for p in regional.get('horses', {}).values() if p.get('source_url')}
    def parent_name(value):return norm(value).translate(str.maketrans('ぁぃぅぇぉっゃゅょァィゥェォッャュョ','あいうえおつやゆよアイウエオツヤユヨ'))
    def profile_key(name,profile):
        return profile_identity(name,profile)
    registered_profiles=defaultdict(set)
    for raw in [*corpus.get('jra_entrants',{}).values(),*corpus.get('jra_horses',{}).values(),*corpus.get('netkeiba_entrants',{}).values()]:
        identity=profile_key(raw.get('name',''),raw.get('profile',{}))
        if identity:registered_profiles[identity].add(raw['id'])
    for registered, key in prototype_registrations(originals, corpus.get('horses', {}), registered_profiles).items():
        if registered in prototype_by_registered and prototype_by_registered[registered] != key: continue
        prototype_by_registered[registered] = key
        registered_to_node[registered] = horse_identity(originals[key]['jbis'])
    jbis_registrations = jbis_profile_registrations(corpus.get('horses', {}), registered_profiles,
                                                 registered_to_node, prototype_by_registered)
    registered_to_node.update(jbis_registrations)
    for key, hid in legacy_to_node.items():
        if hid.startswith('registered-') and hid.removeprefix('registered-') in jbis_registrations:
            legacy_to_node[key] = jbis_registrations[hid.removeprefix('registered-')]
    nar_registered={}
    for lineage,raw in regional.get('horses',{}).items():
        candidates=registered_profiles.get(profile_key(raw.get('name',''),raw.get('profile',{})),set())
        if len(candidates)==1:nar_registered[lineage]=next(iter(candidates))
    nodes = {}; edges = {}; node_to_prototype = prototype_nodes(originals, legacy_to_node, canonical_pedigree)
    observed_birth_years=defaultdict(set);observed_sexes=defaultdict(set)

    def reference(key):
        horse = originals[key]
        cid=min(horse['cids'],key=lambda cid:character_order.get(cid,99999))
        return {'id':key,'zh':simplified(prototype_names[key]),'cid':cid,'order':character_order.get(cid,99999),
                'cids':horse['cids'],'photo':horse.get('photo','')}

    def attach(entity, key, relation,participation=None):
        row = reference(key); row['relation'] = relation
        previous=entity.get('related_horses',{}).get(key,{})
        if previous.get('period'): row['period'] = previous['period']
        row['relations']=list(dict.fromkeys([*previous.get('relations',[]),relation]))
        row['participations']=list(previous.get('participations',[]))
        if participation and participation not in row['participations']:row['participations'].append(participation)
        entity.setdefault('related_horses', {})[key] = row

    for key,h in originals.items():
        if not h.get('cids'): continue
        birthdate = h.get('birthdate') or ''
        year_only = re.fullmatch(r'\d{4}\s*年?', birthdate)
        birth_year = h.get('born') or (birthdate[:4] if year_only else '')
        birth_fact = ('生日', birthdate) if birthdate and not year_only else (
            '出生年份', f'{birth_year} 年' if birth_year else '')
        fields = [birth_fact,
                  ('性别',{'male':'牡马','female':'牝马','gelding':'阉马'}.get(h.get('sex'),'')),
                  ('毛色',h.get('colour')),('产地',h.get('country')),('去世',h.get('death'))]
        fields += [(label,h.get('facts',{}).get(field,'')) for label,field in [('马主','owner'),('生产者','breeder'),('调教师','trainer'),('厩舍／训练基地','stable'),('生涯成绩','record'),('总赏金','earnings')]]
        real=pedigree_by_id.get(canonical_pedigree(key),{})
        catalog['horses'][key]={'id':key,'kind':'horses','zh':simplified(prototype_names[key]),'ja':real.get('real_name') or h.get('ja',''),'en':real.get('real_name_en') or h.get('en',''),
            'cid':min(h['cids'],key=lambda cid:character_order.get(cid,99999)),'cids':h['cids'],'photo':h.get('photo',''),
            'facts':[[label,organization_text(value) if label in ['马主','生产者'] else origin_text(value) if label=='产地' else zh(value)] for label,value in fields if value],
            'paragraphs': translated_horse_chapters(h, simplified),
            'records':[],'honors':[],'images':[{'url':h['photo'],'label':simplified(prototype_names[key])+' · 资料图片','source':h.get('jbis','')}] if h.get('photo') else [],
            'sources':h.get('sources') or ([{'label':source_publisher(h['jbis'])+' 马匹资料','url':h['jbis']}] if h.get('jbis') else []),'related_horses':{},'links':{},'anime':[]}
    for row in pedigree.get('nodes',[]):
        if row.get('alias_of'):continue
        hid=legacy_to_node[row['id']]
        nodes[hid]={'id':hid,'ja':row.get('ja',''),'en':row.get('en',''),'zh':simplified(row.get('zh','')),
            'source_url':row.get('metadata_source_url') or row.get('profile_url',''),'profile':{},'born':row.get('born'),
            'breeding_partners':row.get('breeding_partners',[])}
        parents=row.get('parents',{})
        if parents.get('sire') and parents.get('dam'):
            edges[hid]=[legacy_to_node.get(parents['sire'],''),legacy_to_node.get(parents['dam'],'')]

    registered_to_node = parent_registration_links(corpus.get('netkeiba_entrants', {}), registered_to_node, nodes, edges)

    person_refs={};person_alias_ids={};registered_people={}
    from pipelines.racing_pipeline.hkjc import person_key as english_person_key
    bilingual_people = defaultdict(list)
    for page in historical.get('jbis_person_name_pages', {}).values():
        for row in page.get('people', []):
            bilingual_people[english_person_key(row['en'])].append({'zh': zh(row['ja']), 'source': page['source']})
    for page in historical.get('hkjc_name_pages', {}).values():
        for row in page.get('people', []):
            bilingual_people[english_person_key(row['en'])].append({'zh': simplified(row['zh']), 'source': page['source']})
    for rows in official.get('hkjc_jockey_standings', {}).values():
        for row in rows:
            bilingual_people[row['name_key']].append({'zh': simplified(row['zh']), 'source': row['source']})
    bilingual_people = {name: rows for name, rows in bilingual_people.items() if len({row['zh'] for row in rows}) == 1}
    def person_label(value):
        label=zh(value)
        if english_person_key(value) in bilingual_people and not re.search(r'[\u3400-\u9fff]', label):
            label = bilingual_people[english_person_key(value)][0]['zh']
        return re.sub(r'\s+','',label) if re.fullmatch(r'[\u3400-\u9fff\s]+',label) else label

    def person_spelling(value):
        return norm(value).translate(str.maketrans({'邊':'辺','澤':'沢','髙':'高','﨑':'崎','齋':'斎','齊':'斎','壽':'寿','德':'徳','濵':'浜'}))
    dated_people=defaultdict(set)
    registered_names={(role,str(license)):profile.get('ja') or key.removeprefix('person-')
                      for key,profile in overrides.get('people',{}).items()
                      for role,license in profile.get('registrations',{}).items()}
    for key,identities in official.get('people',{}).items():
        for role,profile in identities.items():
            born=date_text(profile.get('fields',{}).get('生年月日',''))
            if born:dated_people[(person_spelling(key.removeprefix('person-')),role,born)].add(key.removeprefix('person-'))
    def canonical_person(name,role,url=''):
        name=person_name(name)
        name=registered_names.get(registered_person(role,url),name)
        source=official.get('nar_people',{}).get(url,{})
        if source.get('role')==role:
            name=source['name']
            matches=dated_people.get((person_spelling(name),role,date_text(source['fields'].get('生年月日',''))),set())
            if len(matches)==1:name=next(iter(matches))
        aliases={norm(alias):target for alias,target in overrides.get('person_aliases',{}).get(role,{}).items()}
        return aliases.get(norm(name),name)

    def person(name, role, url='', affiliation=''):
        if not name or re.fullmatch(r'[\s―—‐–ー･・?？-]+',name):return '',{'related_horses':{},'records':[]}
        original_name=name;name=canonical_person(name,role,url)
        reference=(role,unquote(url))
        license_key=registered_person(role,url)
        key = registered_people.get(license_key) or (person_refs.get(reference,'person-' + norm(name)) if url else 'person-'+norm(name))
        item = catalog['people'].setdefault(key, {'id':key,'kind':'people','ja':name,'zh':person_label(name),
            'aliases':[],'roles':[],'facts':[], 'paragraphs':[], 'sources':[], 'images':[], 'records':[], 'related_horses':{}})
        if url:person_refs[reference]=key
        if license_key:registered_people[license_key]=key
        for alias in [original_name,name]:
            if alias!=item['ja'] and alias not in item['aliases']:item['aliases'].append(alias)
            if 'person-'+norm(alias)!=key:person_alias_ids['person-'+norm(alias)]=key
        if role not in item['roles']:
            item['roles'].append(role)
        if url:
            label = 'JBIS · '+('骑乘马匹检索' if role == 'jockey' else '管理马匹检索') if re.fullmatch(r'https://www\.jbis\.(?:or\.jp|jp)/horse/(?:jockey|trainer)/[^/]+/', url) else source_publisher(url)+' 人物资料'
            source={'label':label,'url':url}
            if 'keiba.go.jp/KeibaWeb/' in url:source['label']='NAR '+('骑手' if role=='jockey' else '调教师')+'档案'
            if 'jra.go.jp/JRADB/' in url and '?CNAME=' in url:
                base,cname=url.split('?CNAME=',1)
                source={'label':'JRA '+('骑手' if role=='jockey' else '调教师')+'档案','url':base,'method':'POST','fields':[['cname',unquote(cname)]]}
            if source not in item['sources']:item['sources'].append(source)
        for verified in bilingual_people.get(english_person_key(name), [])[:1]:
            if verified['zh'] == item['zh'] and not any(source.get('url') == verified['source'] for source in item['sources']):
                item['sources'].append({'label':source_publisher(verified['source'])+' 人物姓名对照','url':verified['source']})
        if affiliation and ['所属',person_label(affiliation)] not in item['facts']:
            item['facts'].append(['所属',person_label(affiliation)])
        return key, item

    from pipelines.racing_pipeline.france_galop import native_career_earnings
    french_prizes = {}
    for horse, registered in historical.get('france_galop_horses', {}).items():
        for start in registered['records']:
            amount = native_career_earnings(start)
            if amount is not None and start.get('race_id'):
                french_prizes[horse,start['race_id']] = start, amount, registered['source_url']
    records_by_race = defaultdict(dict)
    for key, rows in corpus.get('records', {}).items():
        if key not in originals or not originals[key].get('cids'):
            continue
        for row in rows:
            if row['race_id']:
                records_by_race[row['race_id']][key] = row
    for key,profile in corpus.get('jra_horses',{}).items():
        if key not in originals: continue
        for row in profile['records']:
            if row['race_id']:
                records_by_race[row['race_id']].setdefault(key,row)
    for key,rows in regional.get('records',{}).items():
        for row in rows:
            records_by_race[row['race_id']].setdefault(key,row)

    for key, raw in corpus.get('horses', {}).items():
        hid = raw['id']
        node = {**nodes.get(hid,{}),'id':hid,'ja':raw['name'],'zh':zh(raw['name']),
                'source_url':raw['source_url'],'profile':raw.get('profile', {})}
        nodes[hid] = node
        parents = raw.get('pedigree', [])
        if len(parents) >= 6:
            ids = [horse_identity(p['url']) for p in parents[:6]]
            edges[hid] = [ids[0], ids[3]]
            edges.setdefault(ids[0], [ids[1],ids[2]])
            edges.setdefault(ids[3], [ids[4],ids[5]])
            for entry in parents[:6]:
                pid = horse_identity(entry['url'])
                nodes.setdefault(pid, {'id':pid,'ja':entry['name'],'zh':zh(entry['name']),'source_url':entry['url'],'profile':{}})
        proto = prototype_by_jbis.get(hid)
        if not proto:
            continue
        h = originals[proto]; p = raw.get('profile', {})
        item = catalog['horses'][proto]
        for label, field in [('生日','生年月日'),('性别','性別'),('毛色','毛色'),('产地','産地'),('马主','馬主'),('生产者','生産牧場'),('总赏金','総賞金')]:
            if p.get(field):
                item['facts']=[fact for fact in item['facts'] if fact[0]!=label]+[[label,organization_text(p[field]) if label in ['马主','生产者'] else origin_text(p[field]) if label=='产地' else zh(p[field])]]
        trainer = p.get('調教師',''); trainer_name = re.sub(r'\([^)]*\)','',trainer).strip()
        if trainer_name:
            affiliation = re.search(r'\(([^)]+)\)',trainer)
            pid, pi = person(trainer_name,'trainer',raw.get('profile_links',{}).get('調教師',{}).get('url',''), affiliation[1] if affiliation else '')
            attach(pi,proto,'管理调教师'); item['links']['trainer'] = pid
            item['facts']=[fact for fact in item['facts'] if fact[0]!='调教师']+[['调教师',zh(trainer_name)]]
        breeder = raw.get('profile_links',{}).get('生産牧場',{})
        if breeder and re.search(r'牧場|農場|フ[ァア]ーム|スタ[ッツ]ド|ノースヒルズ|Farm|Stud',breeder['name'],re.I) and not re.search(r'&|\band\b|et al',breeder['name'],re.I):
            match = re.search(r'/breeder/([^/]+)/',breeder['url'])
            fid = 'farm-' + (match[1] if match else norm(breeder['name']))
            farm = catalog['farms'].setdefault(fid,{'id':fid,'kind':'farms','zh':zh(breeder['name']),
                'ja':breeder['name'],'facts':[['名称',zh(breeder['name'])]],'paragraphs':[],
                'sources':[{'label':'JBIS 生产牧场资料','url':breeder['url']}],'images':[],'visits':[],'related_horses':{}})
            attach(farm,proto,'生产牧场'); item['links']['farm'] = fid
        for definition in overrides.get('clubs',[]):
            if any(norm(alias)==norm(p.get('馬主','')) for alias in definition['owners']):
                club = catalog['clubs'].setdefault(definition['id'],{**definition,'kind':'clubs','related_horses':{}})
                attach(club,proto,'关联原型马'); item['links']['club'] = club['id']
        catalog['horses'][proto] = item

    # JRA's registered identity joins the existing external-ID mapping. A name
    # match is never used to merge two horses.
    for race_id,raw in corpus.get('jra_races',{}).items():
        for row in raw['entrants']:
            proto=prototype_by_registered.get(row.get('registered_id'))
            if proto and proto not in records_by_race[race_id]:
                old=next((r for r in originals[proto].get('races',[]) if r.get('date','').replace('.','-')==raw['date']),{})
                records_by_race[race_id][proto]={'name':raw['name'],'track':next((name for name,code in {'札幌':101,'函館':102,'福島':103,'新潟':104,'東京':105,'中山':106,'中京':107,'京都':108,'阪神':109,'小倉':110}.items() if str(code)==race_id.split('-')[-2]),''),
                    'earnings':float(re.sub(r'[^\d.]','',old.get('prize',''))) if re.search(r'\d',old.get('prize','')) else None,'jockey':row['jockey']}
    for race_id,raw in historical_races.items():
        for row in raw['entrants']:
            proto=row.get('prototype_id')
            if proto:
                records_by_race[race_id].setdefault(proto,{'name':raw['name'],'track':raw['course'],'earnings':None,'jockey':row['jockey']})
    local_jockeys={}
    for rows in corpus.get('records',{}).values():
        for record in rows:
            match=re.search(r'/jockey/(\d{6})/',record.get('jockey',{}).get('url',''))
            if match:local_jockeys[int(match[1])]=record['jockey']['name']
    supplements={}
    jra_jbis_urls = defaultdict(dict)
    for race_id,jra in corpus.get('jra_races',{}).items():
        jbis=corpus.get('races',{}).get(race_id)
        if not jbis:continue
        by_number={row['number']:row for row in jbis['entrants']}
        for row in jra['entrants']:
            other=by_number.get(row['number'])
            if not other or pedigree_name(other['horse']['name'])!=pedigree_name(row['horse']['name']):continue
            if other['place']!=row['place'] or other['time']!=row['time']:continue
            hid=horse_identity(other['horse']['url']);registered=row.get('registered_id')
            previous=registered_to_node.get(registered)
            if hid and registered and (not previous or previous==hid):
                registered_to_node[registered]=hid
                supplements[(race_id,row['number'])]=other
                jra_jbis_urls[race_id][row['number']] = other['horse']['url']
    venue_aliases={'パリロンシャン':'ロンシャン','シャンティイ':'シャンティ','MEY':'メイダン','SA':'サンタアニタパーク','ST':'沙田'}
    venue_codes={norm(record['track'].replace('競馬場','')):record['race_id'].split('-')[-2] for rows in regional.get('records',{}).values() for record in rows if record.get('track') and record.get('race_id')}
    venue_codes.update({norm(name):str(code) for name,code in {'札幌':101,'函館':102,'福島':103,'新潟':104,'東京':105,'中山':106,'中京':107,'京都':108,'阪神':109,'小倉':110}.items()})
    all_races = {**historical_races,**corpus.get('races',{}),**corpus.get('jra_races',{}),**regional.get('races',{})}
    prototype_careers = {
        identity: {'source_url': originals[key]['jbis'].rstrip('/') + '/record/',
                   'records': corpus.get('records', {}).get(key, [])}
        for identity, key in prototype_by_jbis.items() if corpus.get('records', {}).get(key)
    }
    for race in all_races.values():
        urls = jra_jbis_urls.get(race['id']) if race is corpus.get('jra_races', {}).get(race['id']) else None
        supplement_entrant_records(race, corpus.get('entrant_records', {}), urls)
        supplement_entrant_records(race, prototype_careers, urls)
    from pipelines.racing_pipeline.emirates import enrich_result
    for race_id, era_result in historical.get('era_races', {}).items():
        if race_id in all_races:
            try:
                all_races[race_id] = enrich_result(all_races[race_id], era_result)
            except ValueError:
                pass
    from pipelines.racing_pipeline.hkjc import apply_local_result
    for race_id, result in historical.get('hkjc_local_races', {}).items():
        if race_id in all_races:
            apply_local_result(all_races[race_id], result, historical.get('hkjc_local_profiles', {}))
    race_aliases = {old: target for old, target in corrected_edition_ids.items() if old not in all_races}
    former_cards = corrected_edition_cards
    archive_registrations = defaultdict(set)
    primary_by_day = defaultdict(list)
    honor_races = {race['id'] for horse in overrides.get('horses', {}).values()
                   for honor in horse.get('honors', []) for race in honor.get('races', [])}
    for race_id, raw in all_races.items():
        if re.fullmatch(r'jbis-\d{8}-(?:1\d{2}|2\d{2})-\d{2}', race_id):
            primary_by_day[raw['date']].append((race_id, raw))
    for old_id, archive in list(all_races.items()):
        if not old_id.startswith('archive-') or not records_by_race.get(old_id):
            continue
        old_owners = records_by_race[old_id]
        candidates = []
        for target_id, primary in primary_by_day[archive['date']]:
            owners = records_by_race.get(target_id, {})
            if not old_owners.keys() & owners.keys():
                continue
            old_track = norm(next(iter(old_owners.values())).get('track', ''))
            track = norm(next(iter(owners.values())).get('track', ''))
            old_name = next(iter(old_owners.values())).get('name') or archive['name']
            name = next(iter(owners.values())).get('name') or primary['name']
            if not old_track or old_track != track or race_name(old_name) != race_name(name):
                continue
            if equivalent_result_rows(archive, primary):
                candidates.append((target_id, primary))
        if len(candidates) != 1:
            continue
        target_id, primary = candidates[0]
        race_aliases[old_id] = target_id
        primary.setdefault('additional_sources', []).append({'label': '优骏足迹 · 同场历史赛果', 'url': archive['source_url']})
        for index, row in enumerate(archive['entrants'], 1):
            old_card = horse_identity(row['horse']['url']) or row.get('source_horse_id') or old_id + '-entrant-' + str(index)
            former_cards[old_card] = (target_id, row['number'])
            other = next(entrant for entrant in primary['entrants'] if entrant['number'] == row['number'])
            for field in ['horse', 'jockey']:
                source_name, source_value = row[field].get('name', ''), other[field].get('name', '')
                translated = zh(source_name)
                if source_value and re.search(r'[\u3400-\u9fff]', translated) and not re.search(r'[\u3040-\u30ff]', translated):
                    if re.fullmatch(r'[_—-]+', source_value):
                        other[field].update(name=source_name, reported_name=source_value, name_source=archive['source_url'])
                    else:
                        names.setdefault(norm(source_value), translated)
        del all_races[old_id]
    zh.cache_clear()
    for race_id, raw in all_races.items():
        correction = overrides.get('races', {}).get(race_id, {})
        for field in ('weather','condition'):
            source_value = correction.get(field)
            if source_value and not raw.get(field): raw[field] = source_value
        if correction.get('surface'):
            raw['surface'] = correction['surface']
        for row in raw['entrants']:normalize_result_status(row)
        owners = records_by_race.get(race_id,{})
        if (not owners and race_id not in honor_races and race_id not in edition_races
                and raw.get('source_url') not in editions.get('source_identity_corrections', {})):
            continue
        first = next(iter(owners.values()), {})
        course_name=selected_race_course(overrides.get('races',{}).get(race_id,{}).get('course'), first.get('track'), raw.get('course'))
        course_name=re.sub(r'\d+R$','',unicodedata.normalize('NFKC',course_name)).replace('競馬場','').strip()
        region=re.match(r'^(UAE|香港|米|英|仏|独|沙|豪|新|加|愛)・',course_name)
        region_country={'UAE':'阿联酋','香港':'中国香港','米':'美国','英':'英国','仏':'法国','独':'德国','沙':'沙特阿拉伯','豪':'澳大利亚','新':'新西兰','加':'加拿大','愛':'爱尔兰'}.get(region[1],'') if region else ''
        if region:course_name=course_name[region.end():]
        course_name=venue_aliases.get(course_name,course_name)
        code = race_id.split('-')[-2] if race_id.startswith('jbis-') else venue_codes.get(norm(course_name),norm(course_name))
        if code=='225':code='107';course_name='中京'
        if code=='224' and raw['date']<'2022-04-08':code='224-old';course_name='名古屋（旧址）'
        if code=='210' and raw['date']<'1996-03-18':code='210-old';course_name='盛岡（旧址）'
        course_id = 'course-' + code
        country='日本' if code in ['224-old','210-old'] or code.isdigit() and 101<=int(code)<=299 or 'jra.go.jp' in raw['source_url'] or 'keiba.go.jp' in raw['source_url'] else region_country
        country=country or overrides.get('courses',{}).get(course_id,{}).get('country','')
        member = corpus.get('netkeiba_races', {}).get(race_id) or historical.get('edition_field_results', {}).get(race_id)
        field_primary = raw
        if member and member.get('edition_id') == race_id and member['id'].startswith('jbis-'+raw['date'].replace('-','')+'-'+code.split('-')[0]+'-'):
            field_primary = {**raw, 'id':member['id']}
        if member and member is not raw: repair_archive_numbers(field_primary, member)
        conditions = race_conditions_supplement(field_primary, member) if member and member is not raw else {}
        if conditions:
            raw = {**raw, **conditions, 'field_sources': {**raw.get('field_sources', {}),
                   **dict.fromkeys(conditions, member['source_url'])}}
        condition_label=zh(raw.get('condition',''))
        if country=='日本':
            condition_label={'FAST':'良','MUDDY':'重','SLOPPY':'不良'}.get(str(raw.get('condition','')).upper(),condition_label)
        course = catalog['courses'].setdefault(course_id,{'id':course_id,'kind':'courses','zh':zh(course_name)+'赛马场','country':country,
            'ja':course_name,'facts':[['名称',zh(course_name)+'赛马场']], 'paragraphs':[],
            'sources':[{'label':source_publisher(raw['source_url'])+' 场地与比赛资料','url':raw['source_url']}], 'images':[], 'records':[], 'related_horses':{}})
        original_name = raw['name'] if raw.get('source_language')!='en' else first.get('name') or raw['name']
        if raw['source_url'].startswith('https://www.jra.go.jp/'):
            original_name = jra_race_title(original_name)
        if re.fullmatch(r'(?:サラ系)?\d+歳(?:以上)?',unicodedata.normalize('NFKC',original_name)) and raw.get('conditions'):
            original_name=raw['conditions']
        series_name = race_name(raw.get('series_name') or original_name,course_name,raw['date'])
        race = {**raw,'kind':'races','zh':race_title(original_name),'ja':original_name,'grade':sourced_grade(raw),'en':(raw.get('en') or (raw['name'] if not re.search(r'[\u3040-\u30ff]', raw['name']) else '')) if raw.get('source_language')=='en' else '', 'course_id':course_id,
                'course_name':course['zh'],'related_horses':{},'sources':[{'label':source_publisher(raw['source_url'])+' 正式赛果','url':raw['source_url']}],
                'facts':[['日期',raw['date']],['赛马场',course['zh']],['距离',raw.get('distance_text') or (quantity(raw['distance'])+' 米' if raw.get('distance') else '')],
                         ['场地',zh(raw.get('surface',''))],['天气',zh(raw.get('weather',''))],['场地状况',condition_label]],
                'paragraphs':[], 'images':[], 'anime':[], 'earnings_currency':raw.get('earnings_currency') or ('JPY' if country=='日本' else ''),
                'earnings_unit':raw.get('earnings_unit',10000 if country=='日本' else 1),'country':country,
                **({'odds_label': raw['odds_label']} if raw.get('odds_label') else {}),
                'hero_facts':[['日期',raw['date']],['赛马场',course['zh']],['距离',raw.get('distance_text') or (quantity(raw['distance'])+' 米' if raw.get('distance') else '')],['场地',zh(raw.get('surface',''))]],
                'source_type':raw.get('source_type') or ('jra' if 'jra.go.jp' in raw['source_url'] else 'nar' if 'keiba.go.jp' in raw['source_url'] else 'archive' if 'ahonoora.com' in raw['source_url'] else 'jbis')}
        if race['grade'] and not grade(raw.get('grade')):
            race['grade_basis'] = 'conditions'
        race['prize_conditions']=[schedule for schedule in raw.get('published_prizes',[]) if country=='日本' or schedule['currency']!='JPY']
        if correction.get('paragraphs'):
            race['paragraphs'] = correction['paragraphs']
        field_updates=result_field_supplements(field_primary,member) if member and member is not raw else {}
        if country == '日本' and raw['date'] < '1986-01-01' and (
                any('odds' in fields for fields in field_updates.values())
                or member is raw and any(row.get('odds') is not None for row in raw['entrants'])):
            race['odds_label'] = '单胜倍率（原载）'
        for row in race['entrants']:
            fields=field_updates.get(row.get('number'))
            if fields:
                row.update(fields)
                row.setdefault('field_sources', {}).update({key:member['source_url'] for key in fields if key not in ('earnings_currency','earnings_unit')})
        race['sources'][0]['label']=raw.get('source_label') or {'jra':'JRA 正式赛果','nar':'NAR 正式赛果','jbis':'JBIS 正式赛果','archive':'优骏足迹 · 赛果资料'}.get(race['source_type'],'赛果资料')
        race['sources']+=raw.get('additional_sources',[])
        if field_updates or conditions:race['sources'].append({'label':'netkeiba 赛果补充','url':member['source_url']})
        race['hero_facts'] += [[label,zh(value)] for label,value in [('届次',quantity(raw['edition'])+' 届' if raw.get('edition') else ''),('场次',quantity(raw['number'])+'R' if raw.get('number') else ''),('级别',race['grade']),('天气',raw.get('weather')),('场地状况',condition_label),('发走（当地时间）',raw.get('start_time')),('出走数量',quantity(sum(row['place'] not in ['取消','除外','競走除外','出走取消'] and row.get('started') is not False for row in raw['entrants'])))] if value]
        numbers=Counter(row.get('number') for row in race['entrants'] if row.get('number') is not None)
        for entrant_index,row in enumerate(race['entrants'],1):
            number=row.get('number')
            if number is not None and numbers[number]>1:
                row['reported_number']=number;row['number']=None;number=None
            row['row_id']=row.get('legacy_row_id') or (str(int(number)) if isinstance(number,(int,float)) and int(number)==number else str(number) if number is not None else 'h-'+str(entrant_index))
            supplement=supplements.get((race_id,row['number']))
            if supplement:
                for label in ['sire','dam']:
                    if supplement.get(label):row[label]=supplement[label]
            registered=row.get('registered_id')
            hid = horse_identity(row['horse']['url']) or (registered_to_node.get(registered,'registered-'+registered) if registered else row.get('source_horse_id','')) or race_id+'-entrant-'+str(entrant_index)
            if (race_id not in corpus.get('netkeiba_races', {}) and row.get('field_sources', {}).get('registered_id')
                    and row.get('source_horse_id','').startswith('ahonoora-')
                    and row['horse'].get('url') in historical.get('entrant_profiles', {})):
                # Preserve the existing card address and attach corroborated registration links to its pedigree.
                hid = row['source_horse_id']
                archive_registrations[hid].add(registered)
            regional_profile = regional_profiles_by_url.get(row.get('parent_source'))
            if regional_profile and (pedigree_name(regional_profile['name']) != pedigree_name(row['horse']['name'])
                    or any(pedigree_name(regional_profile['profile'].get(role)) != pedigree_name((row.get(field) or {}).get('name'))
                           for role,field in [('父','sire'),('母','dam')])):
                regional_profile = None
            if regional_profile and not registered and not row.get('prototype_id') and hid.startswith(race_id+'-entrant-') and number is not None:
                former_cards[hid] = (race_id, number)
                row['nar_id'] = regional_profile['id']
            nar_proto=prototype_by_nar.get(row.get('nar_id'))
            if row.get('nar_id'):
                registered=nar_registered.get(row['nar_id'])
                hid=horse_identity(originals[nar_proto].get('jbis','')) if nar_proto else registered_to_node.get(registered,'registered-'+registered) if registered else 'nar-'+row['nar_id']
            elif registered and number is not None and (not row['horse']['url'] or
                    row.get('source_horse_id', '').startswith('ahonoora-') and row.get('field_sources', {}).get('registered_id')):
                old_card = row.get('source_horse_id') or race_id+'-entrant-'+str(entrant_index)
                if old_card != hid:
                    former_cards[old_card] = (race_id, number)
            row['horse_id'] = hid; row['zh'] = zh(row['horse']['name']); row['prototype_id'] = nar_proto or row.get('prototype_id','') or prototype_by_jbis.get(hid,'') or prototype_by_registered.get(row.get('registered_id'),'')
            row['zh'],name_source=horse_name(row['horse']['name'],'registered-'+str(registered or ''),'nar-'+str(row.get('nar_id') or ''),hid)
            if row['prototype_id'] and row['place'] in ['**','--','-','']:
                statuses=[entry for entry in historical.get('careers',{}).get(row['prototype_id'],{}).get('records',[])
                    if entry['date']==raw['date'] and entry.get('distance')==raw.get('distance')
                    and entry.get('number')==row.get('number') and entry['place'] in ['取消','除外','中止','失格']]
                if len(statuses)==1:
                    row['place']=statuses[0]['place'];row['place_source']=statuses[0]['source_url']
            if hid:
                nodes.setdefault(hid,{'id':hid,'ja':row['horse']['name'],'zh':row['zh'],'source_url':row['horse']['url'] or raw['source_url'],'profile':{}})
                if row['horse'].get('en') and not nodes[hid].get('en'): nodes[hid]['en'] = row['horse']['en']
                if row['horse'].get('born'):nodes[hid].setdefault('born',row['horse']['born'])
                for field,value in row['horse'].get('profile',{}).items():
                    if field in ['生年月日','性別','毛色','産地'] and value:nodes[hid].setdefault('profile',{}).setdefault(field,value)
                if regional_profile:
                    for field,value in regional_profile['profile'].items():
                        if field in ('生年月日','性別','毛色','産地') and value:
                            nodes[hid].setdefault('profile',{}).setdefault(field,value)
                if name_source:nodes[hid].update(zh=row['zh'],name_source=name_source)
                parent_names = [(row.get(label) or {}).get('name', '') for label in ['sire','dam']]
                if any(parent_names):
                    nodes[hid].setdefault('parent_references',parent_names)
                    nodes[hid].setdefault('parent_names',[zh(name) for name in parent_names])
                evidence = [row[key] for key in ['parent_source', 'profile_source'] if row.get(key)]
                if row.get('field_sources', {}).get('registered_id'):
                    evidence.append(row['field_sources']['registered_id'])
                if row.get('field_sources', {}).get('registered_id') and row['horse']['url']:
                    evidence.append(row['horse']['url'])
                if evidence:
                    nodes[hid]['source_urls'] = list(dict.fromkeys([*nodes[hid].get('source_urls', [nodes[hid]['source_url']]), *evidence]))
                connect_result_parents(nodes, edges, hid, row, zh)
            row['jockey_name'] = person_label(row['jockey'].get('name',''))
            row.setdefault('earnings_currency',race['earnings_currency'])
            row.setdefault('earnings_unit',race['earnings_unit'])
            row['place']=zh(row['place'])
            license=re.search(r'k_riderLicenseNo=(\d+)',row['jockey'].get('url',''))
            if license and int(license[1]) in local_jockeys:
                row['jockey']['name']=local_jockeys[int(license[1])];row['jockey_name']=person_label(row['jockey']['name'])
            row['trainer_name'] = person_label(row.get('trainer',''))
            row.update(result_timing(row['margin']))
            row['margin'] = zh(row['margin'])
            original_age=unicodedata.normalize('NFKC',row.get('sex_age','')).replace('せん','セン')
            english_age=re.match(r'(Horse|Mare|Gelding)\.(\d+)',original_age)
            if english_age:original_age={'Horse':'牡','Mare':'牝','Gelding':'セ'}[english_age[1]]+english_age[2]
            age=re.match(r'(牡|牝|セン|セ|M|F|G)[\s-]*(\d+)',original_age)
            if age:
                old_age=int(raw['date'][:4])<=2000 and row.get('age_system','original') not in ['modern','unknown']
                if row.get('age_system')!='unknown':
                    observed_birth_years[hid].add(int(raw['date'][:4])-int(age[2])+(1 if old_age else 0))
                observed_sexes[hid].add({'牡':'牡','牝':'牝','セ':'セン','セン':'セン','M':'牡','F':'牝','G':'セン'}[age[1]])
                row['sex_age']={'牡':'牡马','牝':'牝马','セ':'阉马','セン':'阉马','M':'牡马','F':'牝马','G':'阉马'}[age[1]]+' · '+age[2]+' 岁'+('（旧制）' if old_age else '')
            else:row['sex_age']=zh(original_age)
            proto = row['prototype_id']
            if not proto:
                continue
            row['cid']=originals[proto]['cids'][0]; row['character']=simplified(originals[proto]['zh'])
            row['zh']=simplified(prototype_names[proto])
            participation={'date':race['date'],'race_id':race_id,'race':race['zh'],'place':row['place'],'grade':race['grade']}
            attach(race,proto,'参赛原型马',participation); attach(course,proto,'参赛原型马',participation)
            source_row = owners.get(proto)
            if source_row:
                if source_row.get('earnings') is not None:
                    if row.get('earnings') != source_row['earnings'] and source_row.get('record_source'):
                        row.setdefault('field_sources', {})['earnings'] = source_row['record_source']
                    row['earnings'] = source_row['earnings']
                    row['earnings_currency']=source_row.get('earnings_currency','JPY')
                    row['earnings_unit']=source_row.get('earnings_unit',10000)
                named_jockey=source_row.get('jockey',{})
                if raw.get('source_language')=='en' and 'jbis.jp/race/result/' in raw['source_url'] and re.search(r'[\u3400-\u9fff]',named_jockey.get('name','')) and not re.search(r'[\u3400-\u9fff\u3040-\u30ff]',row['jockey'].get('name','')):
                    row['reported_jockey']=row['jockey']
                    row['jockey']=dict(named_jockey)
                    row['jockey_name']=zh(named_jockey['name'])
                elif source_row.get('jockey') and not row['jockey'].get('name'):
                    row['jockey'] = source_row['jockey']
                    row['jockey_name'] = person_label(row['jockey'].get('name',''))
                elif norm(source_row.get('jockey',{}).get('name',''))==norm(row['jockey'].get('name','')) and not row['jockey'].get('url'):
                    row['jockey']['url']=source_row['jockey'].get('url','')
            french_prize = french_prizes.get((proto,race_id))
            if row.get('earnings') is None and french_prize:
                start, amount, url = french_prize
                if (start['date'],start['place'],start['distance']) == (race['date'],row['place'],race['distance']):
                    row.update(earnings=amount,earnings_currency='EUR',earnings_unit=1)
                    row.setdefault('field_sources', {})['earnings'] = url
                    if not any(s['url'] == url for s in race['sources']):
                        race['sources'].append({'label':'France Galop · 马匹登记赛绩与奖金','url':url})
            if row.get('earnings') is None and country == '日本':
                imported=next((record for record in originals[proto].get('races',[]) if record.get('date','').replace('.','-')==race['date']),{})
                prize=re.fullmatch(r'([\d,.]+)万円',imported.get('prize',''))
                if prize:
                    row['earnings']=float(prize[1].replace(',',''))
                    row['earnings_currency']='JPY';row['earnings_unit']=10000
                    row['earnings_source']=originals[proto].get('jbis','').rstrip('/')+'/record/'
            pid, pi = person(row['jockey'].get('name',''),'jockey',row['jockey'].get('url',''))
            if pid and row.get('reported_jockey',{}).get('name'):
                alias=row['reported_jockey']['name']
                if alias not in pi['aliases']:pi['aliases'].append(alias)
                person_alias_ids['person-'+norm(alias)]=pid
            if pid:row['jockey_name']=pi['zh']
            row['jockey_id'] = pid; attach(pi,proto,'骑乘原型马',{**participation,'role':'jockey'})
            if pid and not pi['sources']:pi['sources'].append({'label':'骑乘赛果资料','url':raw['source_url']})
            if row.get('trainer'):
                trainer_id,trainer=person(row['trainer'],'trainer',row.get('trainer_url',''))
                if trainer_id:
                    row['trainer_name']=trainer['zh']
                    if not trainer['sources']:trainer['sources'].append({'label':'管理马匹赛果资料','url':raw['source_url']})
                    attach(trainer,proto,'管理调教师',{**participation,'role':'trainer'});row['trainer_id']=trainer_id
            pi['records'].append({'race_id':race_id,'row_id':row['row_id'],'date':race['date'],'race':race['zh'],'horse_id':proto,'horse':row['zh'],'place':row['place'],**({'started':False} if row.get('started') is False else {}),
                'grade':race['grade'],'distance':race['distance'],'distance_text':race.get('distance_text',''),'course':course['zh'],'course_id':course_id,'jockey':row['jockey_name']})
            catalog['horses'][proto]['records'].append({'id':race_id,'date':race['date'],'race':race['zh'],'original_name':series_name,'grade':race['grade'],'place':row['place'],
                'number':row['number'], 'row_id':row['row_id'],**({'started':False} if row.get('started') is False else {}),
                'course':course['zh'],'course_id':course_id,'distance':race['distance'],'distance_text':race.get('distance_text',''),'surface':zh(race['surface']),
                'jockey':row['jockey_name'],'jockey_id':pid,'earnings':row['earnings'],
                'earnings_currency':row['earnings_currency'],'earnings_unit':row['earnings_unit']})
        if not overrides.get('races',{}).get(race_id,{}).get('single_race') and (grade(raw.get('grade')) or re.search(r'賞|記念|特別|大賞典|ダービー|ステークス|[SＣ]$',series_name) or 'event-'+norm(series_name) in overrides.get('events',{})):
            event_id = series_identity(original_name, raw['date'], 'event-' + norm(series_name))
            event = catalog['events'].setdefault(event_id,{'id':event_id,'kind':'events','zh':race_title(series_name),
                'ja':series_name,'aliases':[],'grade':race['grade'],'surface':zh(raw['surface']),'distance':raw['distance'],'country':country,
                'facts':[['名称',race_title(series_name)]],'paragraphs':[], 'sources':race['sources'], 'images':[], 'records':[], 'related_horses':{}, 'anime':[]})
            if original_name not in event['aliases']: event['aliases'].append(original_name)
            event.setdefault('grades',[])
            if race['grade'] and race['grade'] not in event['grades']:event['grades'].append(race['grade'])
            if race['date']>=event.get('latest_date',''):
                event.update(grade=race['grade'],surface=zh(raw['surface']),distance=raw['distance'],latest_date=race['date'])
            race['event_id'] = event_id
            winner = next((row for row in race['entrants'] if row['place']=='1'),{})
            event['records'].append({'id':race_id,'date':race['date'],'race':race['zh'],'grade':race['grade'],'course':course['zh'],
                'distance':race['distance'],'distance_text':race.get('distance_text',''),'winner':winner.get('zh',''),'winner_id':winner.get('prototype_id',''),'jockey':winner.get('jockey_name','')})
            for key,relation in race['related_horses'].items():
                for participation in relation['participations']:attach(event,key,'参赛原型马',participation)
        winner=next((row for row in race['entrants'] if row['place']=='1'),{})
        course['records'].append({'id':race_id,'date':race['date'],'race':race['zh'],'grade':race['grade'],'distance':race['distance'],
            'distance_text':race.get('distance_text',''),'course':course['zh'],'course_id':course_id,'winner':winner.get('zh',''),'winner_id':winner.get('prototype_id',''),'jockey':winner.get('jockey_name','')})
        for source in race['sources']:
            if source.get('label') == 'JBIS · 参赛马个人赛历':
                runner = next((row for row in race['entrants']
                               if source['url'] in row.get('field_sources', {}).values()), None)
                if runner:
                    source['label'] = 'JBIS · ' + runner['zh'] + '个人赛历'
        catalog['races'][race_id] = race

    for entries in official.get('replays',{}).values():
        for entry in entries:
            candidates=[race for race in catalog['races'].values() if race['date']==entry['date']
                and norm(race['course_name'].removesuffix('赛马场'))==norm(zh(entry['course']))
                and race['distance']==entry['distance']]
            title=race_name(re.sub(r'\((?:G|Jpn)[IV123]+\)','',unicodedata.normalize('NFKC',entry['name'])).strip())
            named=[race for race in candidates if race_name(race['ja'])==title]
            matches=named or candidates
            if len(matches)==1:
                race=matches[0]
                if not race.get('replay'):
                    race['replay']=entry
                    race['sources'].append({'label':'JRA 官方比赛回放','url':entry['url']})

    anime_catalog=read_json(DATA/'generated/anime-catalog.json',{})
    anime_units={unit['id']:unit for unit in anime_catalog.get('units',[])}
    anime_works={work['id']:work for work in anime_catalog.get('works',[])}
    for relation in read_json(DATA/'sources/anime/relations.json',{}).get('relations',[]):
        if relation.get('target_type')!='race' or not relation.get('date'): continue
        target=str(relation['target_id'])
        race_id='jbis-'+relation['date'].replace('-','')+'-'+str(100+int(target[4:6]))+'-'+target[-2:] if re.fullmatch(r'\d{12}',target) else target
        race=catalog['races'].get(race_id);unit=anime_units.get(relation['source_id'])
        if not race or not unit: continue
        work=anime_works.get(unit['work_id'],{})
        entry={'work_id':unit['work_id'],'work':work.get('title_zh',unit['work_id']),
            'unit_id':unit['id'],'unit_type':unit.get('unit_type','episode'),'episode':unit['label'],'edition':'网络版' if unit['work_id']=='anime-rttt' else '',
            'race_id':race_id,'race':race['date']+' '+race['zh'],'evidence_refs':relation.get('evidence_refs',[])}
        race['anime'].append(entry)
        if race.get('event_id'): catalog['events'][race['event_id']]['anime'].append(entry)
        for proto in race['related_horses']: catalog['horses'][proto]['anime'].append(entry)

    for race in historical_races.values():
        for row in race['entrants']:
            profile = historical.get('entrant_profiles', {}).get(row.get('profile_source') or row.get('horse', {}).get('url'))
            item = nodes.get(row.get('source_horse_id'))
            if not profile or not item or row.get('prototype_id'): continue
            for field, value in profile.get('profile', {}).items():
                if not item.setdefault('profile', {}).get(field): item['profile'][field] = value
            if not item.get('born'): item['born'] = profile['born']
            if not item.get('en'): item['en'] = profile['en']
            item['source_urls'] = list(dict.fromkeys([*item.get('source_urls', [item['source_url']]), profile['source_url'], *profile.get('additional_sources', [])]))
            references = list(item.get('parent_references', []))
            while len(references) < 2: references.append('')
            for index, parent in enumerate(profile['parents'][:2]):
                if not references[index]: references[index] = parent
            item['parent_references'] = references
            item.setdefault('parent_names', [zh(parent) for parent in profile['parents']])

    registered_to_node = parent_registration_links(corpus.get('netkeiba_entrants', {}), registered_to_node, nodes, edges)
    for registered, raw in corpus.get('netkeiba_entrants', {}).items():
        hid = registered_to_node.get(registered, 'registered-' + registered)
        item = nodes.setdefault(hid, {'id': hid, 'ja': raw['name'], 'zh': zh(raw['name']),
                                    'source_url': raw['source_url'], 'profile': {}})
        for field, value in raw.get('profile', {}).items():
            if field in ['生年月日', '性別', '毛色', '産地'] and value:
                if not item.setdefault('profile', {}).get(field): item['profile'][field] = value
        if raw.get('en') and not item.get('en'): item['en'] = raw['en']
        item['source_urls'] = list(dict.fromkeys([*item.get('source_urls', [item['source_url']]), raw['source_url'], *([raw['identity_source']] if raw.get('identity_source') else [])]))
        label,name_source=horse_name(raw['name'],'registered-'+registered)
        if name_source:item.update(zh=label,name_source=name_source)
        primary = corpus.get('jra_entrants', {}).get(registered, {}).get('profile', {})
        if not registered_parent_pair_matches(primary, raw.get('parents', []), corpus.get('netkeiba_entrants', {}),
                                             overrides.get('source_identities', {}).get('netkeiba_profile_aliases', {})): continue
        parents = list(edges.get(hid, ['', '']))
        while len(parents) < 2: parents.append('')
        for parent in raw.get('parents', []):
            parent_id = registered_to_node.get(parent['id'], 'registered-' + parent['id'])
            nodes.setdefault(parent_id, {'id': parent_id, 'ja': parent['name'], 'zh': zh(parent['name']),
                                        'source_url': parent['source_url'], 'profile': {}})
            index = 0 if parent['role'] == '父' else 1
            if not parents[index] and parent_id != hid: parents[index] = parent_id
        if any(parents): edges[hid] = parents
    for hid, registrations in archive_registrations.items():
        if len(registrations) != 1: continue
        registered = next(iter(registrations))
        profile = corpus.get('netkeiba_entrants', {}).get(registered)
        item = nodes[hid]
        references = item.get('parent_references', [])
        if not profile or len(references) != 2 or not all(references): continue
        if pedigree_name(profile['name']) != pedigree_name(item['ja']): continue
        if not registered_parent_pair_matches(dict(zip(('父','母'),references)), profile.get('parents', []),
                                              corpus['netkeiba_entrants'], overrides.get('source_identities', {}).get('netkeiba_profile_aliases', {})): continue
        verified = edges.get(registered_to_node.get(registered, 'registered-' + registered), [])
        if len(verified) == 2 and all(verified) and hid not in verified:
            existing = edges.get(hid, [])
            edges[hid] = [existing[i] if i < len(existing) and existing[i] else parent for i, parent in enumerate(verified)]
            item['source_urls'] = list(dict.fromkeys([*item.get('source_urls',[item['source_url']]), profile['source_url']]))
    for registered,raw in corpus.get('jra_entrants',{}).items():
        hid=registered_to_node.get(registered,'registered-'+registered)
        p=raw.get('profile',{})
        item=nodes.setdefault(hid,{'id':hid,'ja':'','zh':'','source_url':raw['source_url'],'profile':{}})
        if not item.get('ja') and raw.get('name') and raw['name']!='プロフィール':
            item.update(ja=raw['name'],zh=zh(raw['name']))
        item['profile'].update({key:value for key,value in {'生年月日':p.get('生年月日',''),'性別':p.get('性別',''),'毛色':p.get('毛色',''),'産地':p.get('産地','')}.items() if value})
        item['parent_names']=[zh(p.get('父','')),zh(p.get('母',''))]
        item['parent_references']=[p.get('父',''),p.get('母','')]
        item['source_urls']=list(dict.fromkeys([*item.get('source_urls', [item['source_url']]), raw['source_url']]))
        label,name_source=horse_name(raw.get('name') or item['ja'],'registered-'+registered)
        if name_source:item.update(zh=label,name_source=name_source)
        if raw.get('en'):item['en']=raw['en']
    for lineage,raw in regional.get('horses',{}).items():
        if lineage in prototype_by_nar:continue
        registered=nar_registered.get(lineage)
        hid=registered_to_node.get(registered,'registered-'+registered) if registered else 'nar-'+lineage
        p=raw['profile']
        item=nodes.setdefault(hid,{'id':hid,'ja':raw['name'],'zh':zh(raw['name']),'source_url':raw['source_url'],'profile':{}})
        item['profile'].update({key:value for key,value in p.items() if key in ['生年月日','毛色','産地','性別']})
        item['parent_names']=[zh(p.get('父','')),zh(p.get('母',''))]
        item['parent_references']=[p.get('父',''),p.get('母','')]
        item['source_urls']=list(dict.fromkeys([*item.get('source_urls',[item['source_url']]),raw['source_url']]))
        label,name_source=horse_name(item['ja'],'nar-'+lineage)
        if name_source:item.update(zh=label,name_source=name_source)
    edges.update(maternal_pedigree_edges([*corpus.get('jra_entrants',{}).values(),*corpus.get('jra_horses',{}).values()],registered_to_node,nodes,edges))
    connect_archive_pedigrees(nodes, edges, read_json(DATA/'sources/racing/archive-parent-links.json', {}),
                             historical.get('careers', {}), legacy_to_node, zh)
    # A reported name remains readable without implying a registered identity.
    for hid,node in nodes.items():
        if re.search(r'[\u3040-\u30ff]', node.get('zh', '')) or not re.search(r'[\u3400-\u9fff]',node.get('zh','')):
            node['zh'], name_source = horse_name(node.get('ja') or node['zh'], hid)
            if name_source: node['name_source'] = name_source
        if not node.get('born') and len(observed_birth_years[hid])==1:node['born']=next(iter(observed_birth_years[hid]))
        if not node.get('profile',{}).get('性別') and len(observed_sexes[hid])==1:node.setdefault('profile',{})['性別']=next(iter(observed_sexes[hid]))
    apply_parent_link_corrections(nodes, edges,
        overrides.get('source_identities', {}).get('parent_link_corrections', {}))
    remove_parent_link_corrections(edges,
        overrides.get('source_identities', {}).get('parent_link_removals', {}))
    for publisher in ('jbis','netkeiba'):
        connect_search_pedigrees(nodes, edges, read_json(DATA/f'sources/racing/{publisher}-entrant-pedigrees.json', {}), registered_to_node, zh)
    for node in nodes.values():
        if node.get('parent_references'):
            node['parent_names'] = [horse_name(parent)[0] for parent in node['parent_references']]
    # Reuse an established card only when name, birth year and both parents
    # identify one horse; complete birthdays must also agree when available.
    lineage_candidates = defaultdict(set)
    for hid, node in nodes.items():
        if hid.startswith('phalaris-') or hid in node_to_prototype: continue
        identity = lineage_profile_key(node, edges.get(hid, []), nodes)
        if identity: lineage_candidates[identity].add(hid)
    entrant_aliases = {}; profile_cards = {}
    for hid, node in sorted(list(nodes.items())):
        if not hid.startswith('phalaris-') or node.get('source_url') not in historical.get('entrant_profiles', {}): continue
        identity = lineage_profile_key(node, edges.get(hid, []), nodes)
        candidates = lineage_candidates.get(identity, set())
        target = next(iter(candidates)) if len(candidates) == 1 else profile_cards.setdefault(node['source_url'], hid)
        profile_cards[node['source_url']] = target
        if target == hid: continue
        known = nodes[target]
        current_birth = date_text(node.get('profile', {}).get('生年月日', ''))
        known_birth = date_text(known.get('profile', {}).get('生年月日', ''))
        if len(current_birth) == len(known_birth) == 10 and current_birth != known_birth: continue
        for field, value in node.get('profile', {}).items():
            previous = known.setdefault('profile', {}).get(field, '')
            if not previous or field == '生年月日' and re.fullmatch(r'\d{4}年?', previous.strip()) and len(date_text(value)) == 10:
                known['profile'][field] = value
        known['source_urls'] = list(dict.fromkeys([*known.get('source_urls', [known['source_url']]), *node.get('source_urls', [node['source_url']])]))
        entrant_aliases[hid] = target
        del nodes[hid]
        edges.pop(hid, None)
    if entrant_aliases:
        for hid, parents in edges.items(): edges[hid] = [entrant_aliases.get(parent, parent) for parent in parents]
        for race in catalog['races'].values():
            for row in race['entrants']: row['horse_id'] = entrant_aliases.get(row['horse_id'], row['horse_id'])
    remove_anachronistic_parent_links(nodes, edges)
    # Direct parent edges supply ancestor, descendant and sibling relations.
    children = defaultdict(dict)
    for child, parents in edges.items():
        for parent in parents:
            if parent: children[parent][child] = None
    role_nodes = set(node_to_prototype)
    def paths(start, graph, depth):
        found = {}; frontier = [[start]]
        for _ in range(depth):
            following = []
            for path in frontier:
                for target in sorted(graph.get(path[-1],[])):
                    if target and target not in path:
                        new = path+[target]; following.append(new)
                        if target in role_nodes: found.setdefault(target,[]).append(new)
            frontier = following
        return found
    for hid, node in nodes.items():
        if hid in role_nodes:
            continue
        relations = []
        for label, graph, depth in [('祖先',edges,3),('后代',children,2)]:
            for target, routes in paths(hid,graph,depth).items():
                for route in routes:
                    generation=len(route)-1
                    title=('父亲' if edges.get(hid,[''])[0]==target else '母亲') if label=='祖先' and generation==1 else ('祖父母辈' if generation==2 else '曾祖父母辈') if label=='祖先' else '子代' if generation==1 else '孙代'
                    relations.append({**reference(node_to_prototype[target]),'relation':title,
                        'path':[nodes.get(i,{}).get('zh',i) for i in route],
                        **relation_path_details(route, nodes, edges, node_to_prototype)})
        for target in sorted(role_nodes):
            left, right = edges.get(hid,[]), edges.get(target,[])
            if len(left)!=2 or len(right)!=2: continue
            same_sire = left[0] and left[0]==right[0]; same_dam = left[1] and left[1]==right[1]
            if same_sire or same_dam:
                label = '同父同母' if same_sire and same_dam else '同父' if same_sire else '同母'
                current_born=node.get('born')
                if not current_born:
                    birth=re.search(r'\d{4}',node.get('profile',{}).get('生年月日',''))
                    current_born=int(birth[0]) if birth else None
                other=originals[node_to_prototype[target]]
                if current_born and other.get('born') and int(current_born)!=int(other['born']):
                    older=int(other['born'])<int(current_born)
                    label += ('兄' if older else '弟') if other.get('sex')=='male' else ('姐' if older else '妹') if other.get('sex')=='female' else ''
                shared_parent = left[1] if same_dam else left[0]
                route = [hid, shared_parent, target]
                relations.append({**reference(node_to_prototype[target]),'relation':label,
                    'path':[node['zh'], nodes.get(shared_parent,{}).get('zh',''),reference(node_to_prototype[target])['zh']],
                    **relation_path_details(route, nodes, edges, node_to_prototype)})
        p=node.get('profile',{})
        card_parents=[]
        for index,label in enumerate(['父亲','母亲']):
            known=edges.get(hid,[])
            pid=known[index] if index<len(known) else ''
            named=node.get('parent_names',[])
            name=nodes.get(pid,{}).get('zh','') or (named[index] if index<len(named) else '')
            if name:
                parent = {'id':pid,'zh':name,'label':label}
                if pid in node_to_prototype: parent['prototype_id'] = node_to_prototype[pid]
                card_parents.append(parent)
        catalog['cards'][hid] = {'id':hid,'zh':node['zh'],'ja':node['ja'],'en':node.get('en',''),
            'facts':[['出生年份' if label=='生日' and re.fullmatch(r'\d{4}年?',p[field]) else label,date_text(p[field]) if label=='生日' else origin_text(p[field]) if label=='产地' else zh(p[field])] for label,field in [('生日','生年月日'),('性别','性別'),('毛色','毛色'),('产地','産地')] if p.get(field)],
            'parents':card_parents,
            'relations':relations,'breeding':[],'sources':[{'label':'JBIS 马匹资料','url':node['source_url']}]}
        if not p.get('生年月日') and node.get('born'):catalog['cards'][hid]['facts'].insert(0,['出生年份',str(node['born'])+' 年'])
        def card_source(url):
            publisher=source_publisher(url)
            if '/pdf/production-horse-list/' in url:
                subject='生产马名簿'
            elif '/pedigree/' in url or re.search(r'Pedigree\.pdf|dotFreePortfolioReport|/sales/.+\.pdf',url):
                subject='血统资料'
            else:
                subject='马匹资料' if re.search(r'/horse/|/Breeding/|RaceHorseInfo|accessU|\.wikipedia\.org/wiki/',url) else '参赛资料'
            return {'label':publisher+' '+subject,'url':url}
        card_sources=[card_source(url) for url in unique_source_urls(node.get('source_urls',[node['source_url']])) if url]
        duplicate_labels = Counter(source['label'] for source in card_sources)
        for source in card_sources:
            if duplicate_labels[source['label']] > 1:
                parsed = urlsplit(source['url'])
                marker = (parsed.path.rstrip('/').rsplit('/', 1)[-1] or parsed.hostname or '来源')
                source['label'] += ' · ' + marker
        catalog['cards'][hid]['sources']=card_sources
        if node.get('name_source'):catalog['cards'][hid]['sources'].append({'label':'马名资料','url':node['name_source']})
        for partner in node.get('breeding_partners',[]):
            pid=legacy_to_node.get(partner['horse_id'])
            if pid not in role_nodes: continue
            for record in partner.get('records',[]):
                if record.get('outcome')=='foal':
                    catalog['cards'][hid]['breeding'].append({'partner':reference(node_to_prototype[pid]),
                        'text':'与 '+reference(node_to_prototype[pid])['zh']+' 的繁育记录，产驹年份 '+str(record.get('year',''))+'。','source':partner.get('source_url','')})
        for child in children.get(hid, {}):
            parents = edges[child]
            if len(parents)!=2: continue
            partner=parents[1] if parents[0]==hid else parents[0]
            if partner in role_nodes:
                offspring=nodes.get(child,{})
                catalog['cards'][hid]['breeding'].append({'partner':reference(node_to_prototype[partner]),
                    'text':'与 '+reference(node_to_prototype[partner])['zh']+' 的繁育记录：'+offspring.get('zh',child)+(('，产驹年份 '+str(offspring['born'])) if offspring.get('born') else '')+'。',
                    'source':offspring.get('source_url','')})

    for key, profile in official.get('retired_horses', {}).items():
        item = catalog['horses'].get(key)
        if not item or profile.get('jbis_id') != horse_identity(originals[key].get('jbis', '')): continue
        existing_death = next((value for label, value in item['facts'] if label == '去世'), '')
        if profile.get('death') and (len(profile['death']) > 4 or not existing_death.strip()):
            item['facts'] = [row for row in item['facts'] if row[0] != '去世'] + [['去世', profile['death']]]
        item['sources'].append({'label': 'JBBA · 退役马档案', 'url': profile['source']})

    for notice in official.get('retirement_notices', {}).values():
        item = catalog['horses'].get(notice.get('prototype_id'))
        if not item: continue
        item['facts'] = [row for row in item['facts'] if row[0] != '去世'] + [['去世', notice['death']]]
        item['sources'].append({'label': '养老设施官方讣告', 'url': notice['source']})

    for key, profile in official.get('breeder_horses', {}).items():
        item = catalog['horses'].get(key)
        if not item: continue
        label = item['zh']+' · 北方牧场官方档案照片'
        if profile.get('credit'): label += '，摄影：'+profile['credit']
        item['images'].append({'url': profile['image'], 'label': label, 'source': profile['source']})
        item['sources'].append({'label': '北方牧场 · 马匹档案', 'url': profile['source']})

    for custom in overrides.get('additional_farms',[]):
        item={**custom,'related_horses':{}}
        if official.get('station_visits', {}).get(custom['id']):
            visits = official['station_visits'][custom['id']]
            if isinstance(visits, dict): visits = [visits]
            item['visits'] = [*visits, *(row for row in custom.get('visits', []) if not any(
                row['name'] == visit['name'] or (row['url'], row['type']) == (visit['url'], visit['type']) for visit in visits))]
        for key in custom.get('related_prototypes',[]):
            if key in originals: attach(item,key,'官方历史与纪念资料')
        for relation in custom.get('horse_history', []):
            key = relation['prototype_id']
            if key in catalog['horses']:
                attach(item, key, relation['relation'])
                item['related_horses'][key]['period'] = relation.get('period', '')
        history = official.get('station_histories', {}).get(custom['id'], {})
        if history and history.get('source') == custom.get('history_source'):
            for entry in history['entries']:
                candidates = [key for key, horse in catalog['horses'].items()
                              if pedigree_name(horse['ja']) == pedigree_name(entry['name'])
                              and int(originals[key].get('born') or 9999) < entry['year']]
                if len(candidates) != 1: continue
                key = candidates[0]
                attach(item, key, '历代种牡马')
                if not item['related_horses'][key].get('period'):
                    item['related_horses'][key]['period'] = str(entry['year'])+'年'+('开始繁育' if entry['type'] == 'stud_debut' else '迁入')
            item['sources'].append({'label': '运营方 · 历年种牡马引进记录', 'url': history['source']})
        for profile in official.get('station_horses', {}).values():
            key = profile.get('prototype_id')
            if profile.get('roster_source') != custom.get('station_source') or key not in catalog['horses']: continue
            roster = official.get('stations', {}).get(profile['roster_source'], {})
            if profile['year'] != roster.get('year') or not any(norm(row['name']) == norm(profile['name']) for row in roster.get('horses', [])): continue
            attach(item, key, '种牡马 · '+str(profile['year'])+'年名录')
            item['sources'].append({'label': 'JRHA '+str(profile['year'])+'年种牡马名录', 'url': profile['roster_source']})
        roster = official.get('retirement_rosters', {}).get(custom['id'], {})
        for resident in roster.get('horses', []):
            matches = [key for key, horse in catalog['horses'].items() if pedigree_name(horse['ja']) == pedigree_name(resident['name'])
                       and (prototype_by_jbis.get(resident['jbis_id']) == key if resident.get('jbis_id') else pedigree_name(horse['en']) == pedigree_name(resident.get('en')))]
            if len(matches) != 1: continue
            key = matches[0]
            attach(item, key, '在籍记录' if roster.get('label') else '官网在籍名录')
            if resident.get('image'): item.setdefault('images', []).append({'url': resident['image'], 'label': reference(key)['zh']+' · 牧场在籍档案照片', 'source': roster['source']})
        if roster:
            source_label = '日本轻种马协会 · 牧场与见学资料' if roster['source'].startswith('https://uma-furusato.com/search_farm/') else roster.get('label', '官方在籍马名录')
            item['sources'].append({'label': source_label, 'url': roster['source']})
        for notice in official.get('retirement_notices', {}).values():
            if custom.get('notice_source') != 'aeru' or notice.get('prototype_id') not in catalog['horses']: continue
            key = notice['prototype_id']
            if key not in item['related_horses']: attach(item, key, '养老记录')
            memorial = notice.get('memorial')
            if memorial and memorial.get('end_date'):
                memorial_ended = memorial['end_date'] < calendar_date.today().isoformat()
                item.setdefault('visits', []).append({'name': reference(key)['zh']+'纪念献花台'+('（历史项目）' if memorial_ended else ''), 'type': memorial['type'],
                    'paragraphs': [reference(key)['zh']+'的纪念献花台设于'+memorial['place']+'。'],
                    'facts': [['计划设置至', memorial['end_date']], ['地点', memorial['place']]], 'url': notice['source']})
        if custom.get('station_source') and not item['related_horses']: continue
        catalog['farms'][item['id']]=item
        for key, relation in item['related_horses'].items():
            catalog['horses'][key].setdefault('facilities', []).append({'id': item['id'], 'zh': item['zh'],
                'relation': '／'.join(relation.get('relations', [relation['relation']])), 'period': relation.get('period', '')})
    for course_id, custom in overrides.get('courses', {}).items():
        if course_id not in catalog['courses'] and custom.get('ja') and custom.get('sources'):
            catalog['courses'][course_id] = {'id': course_id, 'kind': 'courses', 'zh': custom['zh'], 'ja': custom['ja'],
                'en': custom.get('en', ''), 'country': custom.get('country', ''), 'aliases': custom.get('aliases', []),
                'facts': [], 'paragraphs': [], 'sources': [], 'images': [], 'records': [], 'related_horses': {}}
    course_lookup = defaultdict(set)
    for course_id, course in catalog['courses'].items():
        custom = overrides.get('courses', {}).get(course_id, {})
        for value in [course.get('ja'), course.get('zh', '').removesuffix('赛马场'), custom.get('en'), *custom.get('aliases', [])]:
            if value: course_lookup[norm(value)].add(course_id)
    for key,item in catalog['horses'].items():
        present={row['date'] for row in item['records']}
        present_races={row['id'] for row in item['records'] if row.get('id')}
        retrospective = official.get('retrospective_horses', {}).get(key, {})
        raw = corpus.get('horses', {}).get(key, {}); parents = raw.get('pedigree', [])
        expected_profile = dict(raw.get('profile', {}))
        if len(parents) >= 4: expected_profile.update({'父': parents[0]['name'], '母': parents[3]['name']})
        accepted = profile_identity(retrospective.get('name', ''), retrospective.get('profile', {}))
        retrospective_rows = retrospective.get('records', []) if accepted and accepted == profile_identity(originals[key]['ja'], expected_profile) else []
        if retrospective_rows: item['sources'].append({'label': 'JRA Racing Viewer · 生涯赛绩', 'url': retrospective['source']})
        source_rows=[*corpus.get('jra_horses',{}).get(key,{}).get('records',[]),*corpus.get('records',{}).get(key,[]),*regional.get('records',{}).get(key,[]),*corpus.get('netkeiba_records',{}).get(key,[])]
        archive_rows=historical.get('careers',{}).get(key,{}).get('records',[])
        totals=re.findall(r'(\d+)[戦戰战场]',originals[key].get('facts',{}).get('record',''))
        expected=sum(map(int,totals))
        calendars=[source_rows,corpus.get('records',{}).get(key,[]),regional.get('records',{}).get(key,[]),archive_rows]
        complete_calendar=expected>0 and any(len(rows)>=expected for rows in calendars)
        legacy=[] if complete_calendar else originals[key].get('races',[])
        # A domestic-only career total must not hide documented overseas starts.
        primary_size=max(len(corpus.get('jra_horses',{}).get(key,{}).get('records',[])),len(corpus.get('records',{}).get(key,[])))
        primary_calendar=expected>0 and primary_size>=max(expected,len(archive_rows))
        for row in [*source_rows,*([] if primary_calendar else archive_rows),*legacy]:
            linked=race_aliases.get(row.get('race_id'),row.get('race_id'))
            if linked and linked in present_races:continue
            row=corrected_career_record(row,historical.get('careers',{}).get(key,{}).get('source_url'),
                                        overrides.get('horses',{}).get(key,{}).get('career_updates',{}))
            local=overseas_local_reference(row,[entry for entry in archive_rows if entry.get('race_id') in catalog['races']])
            if local:
                row={**row,'reported_date':row['date'],'date':local['date'],'record_source':row.get('source_url',''),'date_source':local['source_url']}
            date=row.get('date','').replace('.','-')
            if row.get('track') in ['米', '英', '仏', '仏国', '伊', '独', '豪', '新', '海外']:
                row = supplement_career_record({**row, 'date': date}, archive_rows)
            row = supplement_career_record({**row, 'date': date}, retrospective_rows)
            name=norm(row.get('name','')).replace('・','')
            fuller=[entry for entry in archive_rows if entry['date']==date and str(entry['place'])==str(row.get('place'))
                and entry.get('distance')==row.get('distance') and len(name)>=4
                and norm(entry['name']).replace('・','').startswith(name) and len(norm(entry['name']).replace('・',''))>len(name)]
            if len(fuller)==1:
                row={**row,'name':fuller[0]['name'],'name_source':fuller[0]['source_url']}
            if row.get('place') in ['**','--','-','']:
                status=[entry for entry in archive_rows if entry['date']==date and entry.get('distance')==row.get('distance')
                    and entry.get('number')==row.get('number') and entry['place'] in ['取消','除外','中止','失格']]
                if len(status)==1:row={**row,'place':status[0]['place'],'place_source':status[0]['source_url']}
            local = jra_local_reference(row, archive_rows)
            if local:
                row={**row,'reported_date':date};date=local['date']
            if not date or date in present:continue
            present.add(date)
            if linked in catalog['races']:present_races.add(linked)
            jockey=row.get('jockey',{})
            if isinstance(jockey,str):jockey={'name':jockey,'url':''}
            pid=''
            if jockey.get('name'):
                pid,pi=person(jockey['name'],'jockey',jockey.get('url',''));attach(pi,key,'骑乘原型马')
            prize=re.fullmatch(r'([\d,.]+)万円',row.get('prize',''))
            earnings=row.get('earnings')
            if earnings is None and prize:earnings=float(prize[1].replace(',',''))
            courses = course_lookup.get(norm(row.get('track')), set())
            linked_course = next(iter(courses)) if len(courses) == 1 else ''
            item['records'].append({'id':row.get('race_id','') if row.get('race_id') in catalog['races'] else '',
                'record_id':key+'-'+date,'date':date,'race':race_title(row.get('name') or row.get('race','')),
                'original_name':race_name(row.get('name') or row.get('race',''),row.get('track','')),'grade':row.get('grade',''),'place':row.get('place',''),
                'course':catalog['courses'][linked_course]['zh'] if linked_course else zh(row.get('track','')),
                **({'course_id': linked_course} if linked_course else {}), 'distance':row.get('distance'),'surface':zh(row.get('surface','')),
                'distance_text':row.get('distance_text',''),
                **{field: row[field] for field in ('field', 'weight', 'popularity', 'odds')
                   if isinstance(row.get(field), (int, float)) and row[field] > 0},
                **({'time': row['time']} if re.fullmatch(r'R?(?:\d+[:.])?\d{1,2}\.\d+', str(row.get('time', ''))) else {}),
                **({'condition': zh(row['condition'])} if row.get('condition') and re.search(r'\w', row['condition']) else {}),
                'jockey':zh(jockey.get('name','')),'jockey_id':pid,'earnings':earnings,
                'earnings_currency':row.get('earnings_currency','JPY'),'earnings_unit':row.get('earnings_unit',10000),
                'source_url':row.get('source_url') or row.get('record_source') or originals[key].get('jbis',''),
                **({'supplement_source':row['supplement_source']} if row.get('supplement_source') else {}),
                **({'name_source':row['name_source']} if row.get('name_source') else {}),
                **({'place_source':row['place_source']} if row.get('place_source') else {}),
                **({'reported_date':row['reported_date'],'record_source':row['record_source']} if row.get('reported_date') else {})})
            if linked_course:
                course = catalog['courses'][linked_course]
                attach(course, key, '参赛原型马')
                existing = next((entry for entry in course['records'] if entry['date'] == date
                                 and norm(entry['race']) == norm(race_title(row.get('name') or row.get('race','')))), None)
                if not existing:
                    course['records'].append({**item['records'][-1], 'winner': item['zh'] if str(row.get('place')) == '1' else '—',
                                              'winner_id': key if str(row.get('place')) == '1' else ''})
            if pid:pi['records'].append({'race_id':'','record_id':key+'-'+date,'date':date,'race':race_title(row.get('name') or row.get('race','')),
                'horse_id':key,'horse':item['zh'],'place':row.get('place',''),'grade':grade(row.get('grade','')),'distance':row.get('distance'),
                'course':zh(row.get('track','')),'jockey':zh(jockey.get('name','')),'source_url':row.get('source_url') or row.get('record_source') or originals[key].get('jbis','')})
        awards=official.get('awards',{}).get(key,[])
        first_year=min((int(row['year']) for row in awards),default=3000)
        inherited_source=next((row['url'] for row in originals[key].get('sources',[]) if 'ja.wikipedia.org' in row['url']),originals[key].get('jbis',''))
        inherited=[{**row,'source':inherited_source} for row in originals[key].get('awards',[]) if str(row.get('year','')).isdigit() and int(row['year'])<first_year and 'NAR' not in unicodedata.normalize('NFKC',row.get('title',''))]
        awards=[*inherited,*awards,*official.get('nar_awards',{}).get(key,[]),*overrides.get('awards',{}).get(key,[])]
        career_totals=re.findall(r'(\d+)[戦戰战场]',originals[key].get('facts',{}).get('record',''))
        starts=[row for row in item['records'] if row['place'] not in ['取消','除外','競走除外','出走取消'] and row.get('started') is not False]
        complete=bool(career_totals and len(starts)==sum(map(int,career_totals)))
        archive_summary=unicodedata.normalize('NFKC',historical.get('careers',{}).get(key,{}).get('profile',{}).get('競走成績','')).strip()
        archive_total=re.fullmatch(r'(\d+)戦(\d+)勝',archive_summary)
        archive_counts=tuple(map(int,archive_total.groups())) if archive_total else None
        regional_total=re.fullmatch(r'中央(\d+)戦(\d+)勝\s+地方(\d+)戦(\d+)勝\s+海外(\d+)戦(\d+)勝(?:\(現役馬\))?',archive_summary)
        if regional_total:
            counts=tuple(map(int,regional_total.groups()))
            archive_counts=(sum(counts[::2]),sum(counts[1::2]))
        if archive_counts and len(starts)==archive_counts[0] and sum(row['place']=='1' for row in starts)==archive_counts[1]:
            complete=True
            item['facts']=[[label,f'{archive_counts[0]}场{archive_counts[1]}胜' if label=='生涯成绩' and archive_counts[0]>sum(map(int,career_totals)) else value] for label,value in item['facts']]
        item['major_wins']=[{'id':row['id'],'date':row['date'],'name':row['race'],
                            'grade':row['grade'] if not catalog['races'].get(row['id'], {}).get('grade_basis') else ''}
            for row in item['records'] if row['place']=='1' and row.get('id') and
            (row['grade'] and not catalog['races'].get(row['id'], {}).get('grade_basis') or
             row['original_name'] in ['東京優駿','皐月賞','菊花賞','桜花賞','優駿牝馬','天皇賞（春）','天皇賞（秋）','宝塚記念','有馬記念'])]
        item['honors']=achievements(item['records'],complete)+annual_awards(awards,zh)
        for region,entries in official.get('overseas_hall',{}).items():
            if key not in entries:continue
            entry=entries[key]
            item['honors'].append({'id':'hall-'+region+'-'+str(entry['year']),'category':'hall','title':'殿堂马',
                'years':[entry['year']],'definition':str(entry['year'])+' 年入选'+entry['institution']+'。',
                'races':[],'sources':[{'label':entry['institution']+' · 官方名单','url':entry['source']}],'featured':True})
        archive_profile=historical.get('careers',{}).get(key,{})
        if archive_profile.get('silk_url'):
            item['silks']=[{'url':archive_profile['silk_url'],'owner':organization_text(archive_profile.get('profile',{}).get('馬主','')),'source':archive_profile['source_url']}]
        hall=next((entry for name,entry in official.get('hall',{}).items() if norm(name)==norm(originals[key].get('ja'))),None)
        if hall:
            item['honors'].append({'id':'hall-'+str(hall['year']),'category':'hall','title':'殿堂马','years':[hall['year']],
                'definition':str(hall['year'])+' 年入选 JRA 竞马殿堂。','races':[],
                'sources':[{'label':'JRA 殿堂档案','url':hall['source']}],'featured':True})
            if hall.get('image'):item['images'].append({'url':hall['image'],'label':item['zh']+' · JRA 殿堂资料照片','source':hall['source']})
        if key=='mejiroramonu':
            item['honors'].insert(0,{'id':'complete-triple-1986','category':'achievement','title':'完全三冠','years':[1986],
                'definition':'三场三冠前哨战与三场三冠正赛全部获胜：报知四岁牝马特别赛、樱花赏、产经体育四岁牝马特别赛、优骏牝马、玫瑰锦标和伊丽莎白女王杯。',
                'races':[{'id':r['id'],'label':r['date']+' '+r['race']} for r in ramonu_complete_triple(item['records'])],
                'sources':[{'label':'官方历史资料','url':'https://www.lakevillafarm.com/about/history/mejirolamone/'}],'featured':True})
            for honor in item['honors']:
                if honor['title']=='牝马三冠': honor['featured']=False
        item['honors'].extend(overrides.get('horses',{}).get(key,{}).get('honors',[]))
        # Composite achievements take precedence over annual awards and basic wins.
        triple=any(h['title'] in ['经典三冠','不败三冠','完全三冠'] for h in item['honors'])
        def included_in_composite(honor):
            return included_achievement(honor,item['honors'],featured_only=True)
        ranked=sorted([h for h in item['honors'] if not included_in_composite(h) and not (triple and h['title'] in ['德比马','经典二冠','不败二冠','牝马三冠'])],key=lambda h:(0 if h.get('featured') and h['category']=='achievement' else 1 if h['category']=='hall' else 2 if h.get('featured') else 3 if h['category']=='achievement' else 5 if h['title']=='特别奖' else 4,-len(h['races']),-max(h['years'],default=0)))
        for honor in item['honors']: honor['featured']=honor in ranked[:3]
    for key,item in catalog['courses'].items():
        entry=official.get('courses',{}).get(key.removeprefix('course-'))
        if not entry: continue
        item['country']='日本';item['sources'].append({'label':'JRA 官方赛道资料','url':entry['source']})
        item['tracks']=[]
        for table in entry.get('tables',[]):
            headers=table['headers'];facts=[]
            named=bool(headers and ('コース' in headers[0] or '赛道' in headers[0]))
            vertical=len(headers)==1
            for row in table['rows'] if vertical else table['rows'][1:]:
                if vertical:
                    if len(row)>=2:facts.append([zh(row[0]),zh(row[1])])
                    continue
                for i,value in enumerate(row):
                    if not value or named and i==0:continue
                    label=headers[i] if i<len(headers) else '参数'
                    if named:label=row[0]+' · '+label
                    facts.append([zh(label),zh(value)])
            item['tracks'].append({'name':zh(table.get('title')) or '赛道参数','period':'官方现行版本','facts':facts,'source':entry['source']})
        item['images']=[{'url':url,'label':item['zh']+' · 官方现行赛道图','source':entry['source']} for url in entry.get('images',[])]
        if entry.get('images'):
            if not item['tracks']: item['tracks']=[{'name':'赛道图','period':'官方现行版本','facts':[],'source':entry['source']}]
            item['tracks'][0]['image']=entry['images'][0]
    for kind in catalog:
        for key, item in catalog[kind].items():
            custom = overrides.get(kind,{}).get(key,{}) if isinstance(overrides.get(kind,{}),dict) else {}
            sources=[*item.get('sources',[]),*custom.get('sources',[])]
            inherited_paragraphs = item.get('paragraphs', []) if kind == 'horses' else []
            item.update({field:value for field,value in custom.items() if kind!='horses' or field!='honors'})
            if kind == 'horses' and not custom.get('paragraphs'):
                item['paragraphs'] = inherited_paragraphs
            item['sources']=sources
            if kind == 'courses':
                if custom.get('official_url'):
                    item['sources'].insert(0, {'label': '官方网站', 'url': custom['official_url']})
                photographs = official.get('course_photos', {}).get(key, {})
                if photographs:
                    item['sources'].append({'label': photographs.get('source_label') or '日本赛马国际交流协会 · 官方场地介绍', 'url': photographs['source']})
                    for image in photographs.get('images', []):
                        if not any(existing['url'] == image['url'] for existing in item.get('images', [])):
                            item.setdefault('images', []).append({**image, 'label': item['zh']+' · '+image['label']})
                    if not item.get('photo') and photographs.get('images'):
                        item['photo'] = photographs['images'][0]['url']
                directory = official.get('course_directories', {}).get(key, {})
                if directory and custom.get('directory_source') == directory.get('source'):
                    item['sources'].append({'label': '新西兰赛马管理机构 · 场地目录', 'url': directory['source']})
                    if not any(label == '地址' for label, _ in item.get('facts', [])):
                        item.setdefault('facts', []).append(['地址', zh(directory['address'])])
                official_course = official.get('overseas_courses', {}).get(key, {})
                if official_course and custom.get('track_source') == official_course.get('source'):
                    item['sources'].append({'label': '赛马会年鉴 · 赛道资料' if official_course.get('page_source') else '运营方 · 赛道参数',
                                            'url': official_course.get('page_source') or official_course['source']})
                    if not custom.get('tracks'):
                        item['tracks'] = [{**track, 'period': custom.get('track_periods', {}).get(track['name']) or track.get('period') or official_course['period']}
                                          for track in official_course.get('tracks', [])]
                    item['tracks'].extend(custom.get('historical_tracks', []))
                    for track in item.get('tracks', []):
                        if track.get('image') and not any(image['url'] == track['image'] for image in item.get('images', [])):
                            item.setdefault('images', []).append({'url': track['image'], 'label': item['zh']+' · '+track['name'],
                                                                 'source': track.get('source') or official_course['source']})
                    for image in official_course.get('images', []):
                        if not any(existing['url'] == image['url'] for existing in item.get('images', [])):
                            item.setdefault('images', []).append({**image, 'label': item['zh']+' · '+image['label']})
            if kind == 'farms':
                for relation in custom.get('horse_history', []):
                    horse_id = relation['prototype_id']
                    if horse_id not in catalog['horses']: continue
                    attach(item, horse_id, relation['relation'])
                    item['related_horses'][horse_id]['relation'] = '／'.join(item['related_horses'][horse_id]['relations'])
                    item['related_horses'][horse_id]['period'] = relation.get('period', '')
                    catalog['horses'][horse_id].setdefault('facilities', []).append({
                        'id': key, 'zh': item['zh'], 'relation': relation['relation'], 'period': relation.get('period', '')})
            for label,value in custom.get('fact_overrides',{}).items():
                item['facts']=[row for row in item.get('facts',[]) if row[0]!=label]+([[label,value]] if value else [])
            item['sources']=list({source['url']:source for source in item.get('sources',[]) if source.get('url')}.values())
            if kind=='horses':
                retraining = official.get('retraining_guides', {}).get(key, {})
                expected = corpus.get('jra_horses', {}).get(key, {}).get('profile', {})
                if retraining and profile_identity(originals[key]['ja'], retraining['profile']) == profile_identity(originals[key]['ja'], expected) and profile_identity(originals[key]['ja'], expected):
                    if not any(re.search('退役|繁育', part.get('title', '')) for part in item.get('paragraphs', [])):
                        season = {'春': '春季', '夏': '夏季', '秋': '秋季', '冬': '冬季'}[retraining['retired_season']]
                        item.setdefault('paragraphs', []).append({'title': '退役后的生活', 'text':
                            f"{retraining['retired_year']}年{season}结束竞赛生涯，之后在札幌赛马场担任诱导马，并接受马术训练。"
                            f"{retraining['published'][:4]}年，JRA马事公苑的北原广之负责其马场马术训练，训练过程收录于《培养马场马术用马》系列文章。"})
                    if retraining.get('sex') == 'セン' and '性别' not in custom.get('fact_overrides', {}):
                        item['facts'] = [[label, '阉马' if label == '性别' else value] for label, value in item['facts']]
                    item['sources'].extend([{'label': 'JRA · 退役后的马场马术训练', 'url': retraining['directory']},
                                            {'label': 'JRA · 马场马术训练首篇', 'url': retraining['source']}])
                breeding = official.get('breeding_summaries', {}).get(key, {})
                if breeding.get('basis') == 'covering_year' and horse_identity(breeding.get('source', '')) == horse_identity(originals[key].get('jbis', '')):
                    if not any(re.search('退役|繁育', part.get('title', '')) for part in item.get('paragraphs', [])):
                        records = sorted((row for row in breeding['records'] if row['mares'] > 0), key=lambda row: row['year'])
                        if records:
                            first, last = records[0], records[-1]
                            sentence = f"{first['year']}年与{first['mares']}匹牝马配种"
                            if last['year'] != first['year']: sentence += f"，{last['year']}年与{last['mares']}匹牝马配种"
                            item.setdefault('paragraphs', []).append({'title': '繁育记录', 'text': sentence+'。'})
                    item['sources'].append({'label': 'JBIS · 配种年度登记', 'url': breeding['source']})
                trainer=catalog['people'].get(item.get('links',{}).get('trainer'),{})
                if trainer:
                    item['facts']=[[label,trainer['zh'] if label=='调教师' and norm(value) in [norm(trainer['ja']),norm(trainer['zh'])] else value] for label,value in item['facts']]
                if item.get('links',{}).get('club') and not any(row[0]=='俱乐部' for row in item['facts']):
                    item['facts'].append(['俱乐部',catalog['clubs'][item['links']['club']]['zh']])
                hall_profile = official.get('hall_horses', {}).get(key, {})
                parents = corpus.get('horses', {}).get(key, {}).get('pedigree', [])
                if (hall_profile.get('born') == originals[key].get('born')
                        and pedigree_name(hall_profile.get('name')) == pedigree_name(originals[key].get('ja'))
                        and len(parents) >= 4 and len(hall_profile.get('parents', [])) == 2
                        and [pedigree_name(value) for value in hall_profile['parents']]
                            == [pedigree_name(parents[index]['name']) for index in [0, 3]]):
                    facts = dict(item['facts']); updates = {}
                    owner = organization_text(hall_profile.get('owner'))
                    if owner and (not facts.get('马主') or owner.startswith(facts['马主']) and len(owner) > len(facts['马主'])):
                        updates['马主'] = owner
                    record = hall_profile.get('record', '')
                    if record and not facts.get('生涯成绩'): updates['生涯成绩'] = zh(record)
                    starts = [row for row in item['records'] if row.get('place') not in ['取消', '除外'] and row.get('started') is not False]
                    recorded_count = re.fullmatch(r'(\d+)戦\d+勝', record)
                    if (hall_profile.get('earnings_yen') and recorded_count and len(starts) == int(recorded_count[1])
                            and all(catalog['courses'].get(row.get('course_id'), {}).get('country') == '日本' for row in starts)
                            and (not facts.get('总赏金') or re.fullmatch(r'0(?:\.0+)?\s*万日元', facts['总赏金']))):
                        updates['总赏金'] = format_native_totals({'JPY': Decimal(hall_profile['earnings_yen'])})
                    updates = {label: value for label, value in updates.items() if label not in custom.get('fact_overrides', {})}
                    if updates:
                        item['facts'] = [[label, updates.pop(label, value)] for label, value in item['facts']]
                        item['facts'].extend([label, value] for label, value in updates.items())
                        item['sources'].append({'label': 'JRA · 殿堂马基本档案', 'url': hall_profile['source']})
                item['facts']=[[label,date_text(value) if label in ['生日','去世'] else value] for label,value in item['facts']
                    if not (label=='总赏金' and re.fullmatch(r'0(?:\.0+)?\s*万日元',value))]
                if '总赏金' not in custom.get('fact_overrides', {}):
                    summary = next((value for label, value in item['facts'] if label == '生涯成绩'), '')
                    counts = re.findall(r'(\d+)\s*[场战戰戦]', summary)
                    expected = sum(map(int, counts))
                    source_summary = zh(corpus.get('horses', {}).get(key, {}).get('profile', {}).get('戦績') or originals[key].get('facts', {}).get('record', ''))
                    domestic_count = re.search(r'国内[：:]\s*(\d+)\s*[场战戰戦]', source_summary)
                    overseas_count = re.search(r'海外[：:]\s*(\d+)\s*[场战戰戦]', source_summary)
                    published = next((value for label, value in item['facts'] if label == '总赏金'), '')
                    yen = re.fullmatch(r'([\d,.]+)\s*万日元', published)
                    domestic = [row for row in item['records'] if catalog['courses'].get(row.get('course_id'), {}).get('country') == '日本']
                    if domestic_count and overseas_count and int(overseas_count[1]) and yen:
                        domestic_totals = native_totals(domestic, int(domestic_count[1]))
                        if domestic_totals.get('JPY') == Decimal(yen[1].replace(',', '')) * 10000:
                            item['facts'] = [['日本赏金' if label == '总赏金' else label, value] for label, value in item['facts']]
                            overseas = native_totals([row for row in item['records'] if row not in domestic], int(overseas_count[1]))
                            if overseas and 'JPY' not in overseas:
                                position = next(index for index, fact in enumerate(item['facts']) if fact[0] == '日本赏金')
                                item['facts'].insert(position + 1, ['海外赏金', format_native_totals(overseas)])
                    elif not published:
                        totals = native_totals(item['records'], expected)
                        if totals:
                            item['facts'].append(['总赏金', format_native_totals(totals)])
                for section in custom.get('paragraphs',[]):
                    sentence=section.get('text','') if isinstance(section,dict) else section
                    death=re.search(r'(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日去世',sentence)
                    if death:
                        value=f'{int(death[1])}-{int(death[2]):02}-{int(death[3]):02}'
                        item['facts']=[row for row in item['facts'] if row[0]!='去世']+[['去世',value]]
                birthday = next((value for label, value in item['facts'] if label == '生日' and re.fullmatch(r'\d{4}-\d{2}-\d{2}', value)), '')
                if birthday:
                    item['facts'] = [row for row in item['facts'] if not (row[0] == '出生年份' and re.fullmatch(re.escape(birthday[:4]) + r'\s*年?', row[1]))]
                order = ['生日','出生年份','性别','毛色','产地','去世','马主','生产者','调教师','厩舍／训练基地','俱乐部','生涯成绩','总赏金','日本赏金','海外赏金']
                item['facts'].sort(key=lambda row: order.index(row[0]) if row[0] in order else len(order))
            item['facts']=[[label,value] for label,value in item.get('facts',[]) if value]
            if kind=='races':item['surface']=zh(item.get('surface',''))
            if kind=='events':
                if len(item['facts']) == 1 and item['facts'][0][0] == '名称' and item.get('records'):
                    edition = max(item['records'], key=lambda row: row['date'])
                    race = catalog['races'].get(edition['id'], {})
                    if race:
                        item['course_id'] = race['course_id']
                        item.setdefault('links', {})['edition'] = edition['id']
                        item['facts'] = [['对应比赛', race['date']], ['赛马场', edition['course']],
                                         ['地面', zh(race['surface'])]]
                        distance = race.get('distance_text') or (
                            f"{race['distance']:,.2f}".rstrip('0').rstrip('.')+' 米' if race.get('distance') else '')
                        if distance: item['facts'].append(['距离', distance])
                        if race.get('grade'): item['facts'].append(['级别', race['grade']])
                if item.get('country') and not item.get('hero_facts'):
                    item['hero_facts'] = [['国家／地区', item['country']]]
                dated_grades = [(int(match[1]), value) for label, value in item['facts']
                                if (match := re.fullmatch(r'级别[（(](\d{4})[）)]', label))]
                current=next((value for label,value in item['facts'] if label=='现行级别'), max(dated_grades, default=(0, ''))[1])
                if current:
                    item['grade']=current
                    if current not in item.setdefault('grades',[]):item['grades'].append(current)
            if kind=='farms':
                facility_photos = []
                for image in official.get('farm_images',{}).get(key,[]):
                    if not any(existing['url']==image['url'] for existing in item.get('images',[])):
                        facility_photos.append({'url':image['url'],'label':item['zh']+' · '+image['type']+
                            ('（'+image['context_year']+'年赛事报道配图）' if image.get('context_year') else ''),'source':image['source'],
                            **({'credit': image['credit']} if image.get('credit') else {})})
                item['images'] = [*facility_photos, *item.get('images', [])]
                if not item.get('photo') and item.get('images'):item['photo']=item['images'][0]['url']
            if kind=='clubs' and not item.get('images') and (logo:=official.get('club_logos',{}).get(key)):
                if not any(image['url']==logo['url'] for image in item.get('images',[])):
                    item.setdefault('images',[]).insert(0,{'url':logo['url'],'label':logo.get('label') or item['zh']+'标志','source':logo['source'],'tone':logo.get('tone','')})
                item.setdefault('photo',logo['url'])
                item['image_type']='logo'
                item['image_tone']=logo.get('tone','')
            if kind=='clubs' and not item.get('photo') and item.get('images'):
                item['photo']=item['images'][0]['url']
            if kind=='people':
                # Public roles are tied to a documented connection with a prototype.
                # Licences and biography sources enrich the roles with established links.
                trained_prototype = any(
                    '管理调教师' in horse.get('relations', [horse['relation']])
                    for horse in item.get('related_horses', {}).values())
                rode_prototype = any(record.get('started') is not False and
                                     record.get('place') not in {'取消', '除外', '未出赛', '退赛', '出走取消'}
                                     for record in item.get('records', []))
                item['roles'] = [role for role, linked in
                                 [('jockey', rode_prototype), ('trainer', trained_prototype)] if linked]
                established_roles = set(item['roles'])
                jra_profiles = official.get('people', {}).get(key, {})
                encyclopedia_profile = official.get('wikipedia_people', {}).get(key, {})
                encyclopedia_names = [item['ja'], *item.get('aliases', [])]
                for entry in official.get('nar_people', {}).values():
                    if (entry['role'] in established_roles and norm(canonical_person(entry['name'], entry['role'], entry['source'])) == norm(item['ja'])
                            and encyclopedia_profile.get('birthday') == date_text(entry['fields'].get('生年月日', ''))):
                        encyclopedia_names.append(entry.get('reading', ''))
                encyclopedia_matches = bool(encyclopedia_profile and norm(encyclopedia_profile['name']) in {norm(value) for value in encyclopedia_names if value})
                if encyclopedia_profile.get('language') == 'en':
                    from pipelines.racing_pipeline.hkjc import person_key
                    encyclopedia_matches = person_key(encyclopedia_profile['name']) in {person_key(value) for value in [item.get('en', ''), *item.get('aliases', [])] if value}
                if not encyclopedia_matches: encyclopedia_profile = {}
                role_data={}
                shared_profiles = [profile for role, profile in jra_profiles.items() if role in item['roles']]
                international_profiles = [official.get('wasj_people', {}).get(key, {}), *official.get('japancup_people', {}).get(key, {}).values()]
                for international in international_profiles:
                    if not international or international.get('role', 'jockey') not in item['roles']: continue
                    from pipelines.racing_pipeline.hkjc import person_key
                    spellings = {person_key(value) for value in [item.get('en', ''), *item.get('aliases', [])] if value}
                    known_births = [date_text(value) for label, value in [*item['facts'], *(fact for identity in item.get('identities', {}).values() for fact in identity.get('facts', []))] if label == '生日']
                    if person_key(international['en']) in spellings and all(not re.fullmatch(r'\d{4}-\d{2}-\d{2}', born) or born == international['birthday'] for born in known_births):
                        if not any(label == '生日' for label, value in item['facts']): item['facts'].append(['生日', international['birthday']])
                        item['sources'].append({'label': 'JRA · 日本杯人物资料' if international.get('role') else 'JRA · 国际骑手人物资料', 'url': international['source']})
                        if not item.get('photo') and international.get('image'):
                            item['images'].append({'url': international['image'], 'label': item['zh']+' · 人物资料照', 'source': international['source'], 'credit': international.get('credit', '')})
                            item['photo'] = international['image']
                for label, field in [('生日', '生年月日'), ('出身', '出身地')]:
                    values = {date_text(profile['fields'][field]) if label == '生日' else zh(profile['fields'][field])
                              for profile in shared_profiles if profile.get('fields', {}).get(field)}
                    if len(values) == 1 and not any(fact[0] == label for fact in item['facts']):
                        item['facts'].append([label, next(iter(values))])
                for role,profile in jra_profiles.items():
                    if role not in item['roles']: continue
                    if profile.get('image') and not any(image['url']==profile['image'] for image in item['images']):
                        item['images'].append({'url':profile['image'],'label':item['zh']+' · JRA '+('骑手' if role=='jockey' else '调教师')+'档案照片','source':profile['source']})
                if not item.get('photo') and item['images']:item['photo']=item['images'][0]['url']
                for role in item['roles']:
                    profile=jra_profiles.get(role,{})
                    fields=profile.get('fields',{})
                    relation='骑乘原型马' if role=='jockey' else '管理调教师'
                    role_data[role]={'related_horses':[{**row,'relation':relation,'participations':[entry for entry in row.get('participations',[]) if entry.get('role')==role]} for row in item.get('related_horses',{}).values() if relation in row.get('relations',[row['relation']])]}
                    if fields:
                        if profile.get('status'):role_data[role]['status']='已退役' if profile['status']=='retired' else '现役'
                        role_data[role]['facts']=[[label,date_text(fields[field]) if label in ['生日','退役'] else person_label(fields[field]) if label in ['所属','所属厩舍'] else zh(fields[field])] for label,field in [('生日','生年月日'),('出身','出身地'),('首次获照','初免許年'),('所属','所属'),('所属厩舍','所属厩舎'),('退役','引退年月日')] if fields.get(field)]
                        parts=[]
                        if fields.get('出身地'):parts.append('来自'+zh(fields['出身地']))
                        if fields.get('初免許年'):parts.append('于'+zh(fields['初免許年'])+'取得'+('骑手' if role=='jockey' else '调教师')+'执照')
                        if fields.get('引退年月日'):
                            retired = date_text(fields['引退年月日'])
                            retired = re.sub(r'^(\d{4})-(\d{2})-(\d{2})$', lambda m:f'{m[1]}年{int(m[2])}月{int(m[3])}日', retired)
                            parts.append('于'+retired+'退役')
                        if parts:role_data[role]['paragraphs']=[{'title':'人物资料','text':item['zh']+'，'.join(parts)+'。'}]
                        retrieval=profile.get('retrieval_url','')
                        if '?CNAME=' in retrieval:
                            base,cname=retrieval.split('?CNAME=',1)
                            item['sources'].append({'label':'JRA '+('骑手' if role=='jockey' else '调教师')+'档案','url':base,
                                'method':'POST','fields':[['cname',unquote(cname)]]})
                        else:item['sources'].append({'label':'JRA 人物资料','url':profile['source']})
                for role,profile in official.get('overseas_people',{}).get(key,{}).items():
                    if role not in role_data:continue
                    begin,end=profile['career'].split('-')
                    period=begin+'—'+end+'年' if end else begin+'年'
                    role_data[role].update(facts=[['生日',profile['birthday']],['出身',zh(profile['birthplace'])],
                        ['职业生涯' if end else '开始执业',period],['殿堂入选',str(profile['inducted'])+'年 · 美国赛马殿堂']],
                        paragraphs=[{'title':'人物资料','text':item['zh']+'于'+begin+'年开始'+('骑手' if role=='jockey' else '调教师')+'生涯，'+str(profile['inducted'])+'年入选美国赛马殿堂。'}])
                    if end:role_data[role]['status']='已退役'
                    item['sources'].append({'label':'美国国家赛马博物馆 · 官方人物档案','url':profile['source']})
                    if profile.get('image') and not any(image['url']==profile['image'] for image in item['images']):
                        item['images'].append({'url':profile['image'],'label':item['zh']+' · '+(profile['image_year']+'年' if profile.get('image_year') else '人物照片'),
                            'source':profile['source'],'credit':profile.get('credit','')})
                    if not item.get('photo') and item['images']:item['photo']=item['images'][0]['url']
                for entry in official.get('nar_people',{}).values():
                    role=entry['role']
                    if role not in role_data or norm(canonical_person(entry['name'],role,entry['source']))!=norm(item['ja']):continue
                    current=role_data[role];fields=entry['fields']
                    known_births = [value for label, value in [*item['facts'], *current.get('facts', [])] if label == '生日']
                    if any(re.fullmatch(r'\d{4}-\d{2}-\d{2}', date_text(value)) and date_text(value) != date_text(fields['生年月日']) for value in known_births): continue
                    item['sources'].append({'label': 'NAR '+('骑手' if role == 'jockey' else '调教师')+'档案', 'url': entry['source']})
                    values=current.setdefault('facts',list(item['facts']))
                    external_registration = bool(re.match(r'^(?:JRA|海外|外国)', fields.get('所属', ''), re.I))
                    for label,field in [('生日','生年月日'),('所属','所属'),('所属厩舍','所属厩舎')]:
                        if external_registration and label in ['所属', '所属厩舍']:
                            label = '地方登记所属' if label == '所属' else '地方登记厩舍'
                        if fields.get(field) and not any(row[0]==label for row in values):
                            values.append([label,date_text(fields[field]) if label=='生日' else person_label(fields[field]) if label in ['所属','所属厩舍','地方登记所属','地方登记厩舍'] else zh(fields[field])])
                    for field,label in [('初騎乗日','地方首次骑乘'),('初出走日','地方首次管理出赛'),('初勝利日','地方首次胜利')]:
                        if fields.get(field):values.append([label,date_text(fields[field])])
                    if entry.get('reading'):item.setdefault('aliases',[]).append(entry['reading'])
                    if not external_registration: current.setdefault('status','已退役' if entry['status']=='retired' else '现役')
                    if not external_registration and not current.get('paragraphs'):
                        current['paragraphs']=[{'title':'人物资料','text':item['zh']+'曾任'+person_label(fields.get('所属',''))+('骑手。' if role=='jockey' else '调教师。') if entry['status']=='retired' else item['zh']+'是'+person_label(fields.get('所属',''))+('所属骑手。' if role=='jockey' else '所属调教师。')}]
                for profile in official.get('hall_people', {}).values():
                    role = profile['role']
                    if role not in role_data or norm(canonical_person(profile['name'], role, profile['source'])) != norm(item['ja']): continue
                    known_births = [date_text(value) for label, value in [*item['facts'], *role_data[role].get('facts', [])] if label == '生日']
                    if any(len(birthday) == 10 and birthday != profile['birthday'] for birthday in known_births): continue
                    if not any(label == '生日' for label, value in item['facts']): item['facts'].insert(0, ['生日', profile['birthday']])
                    current = role_data[role]
                    values = current.setdefault('facts', [[label, value] for label, value in item['facts'] if label in ['生日', '出身']])
                    if not any(label == '生日' for label, value in values): values.insert(0, ['生日', profile['birthday']])
                    if profile.get('license_period'): values.append(['执照年份', profile['license_period']])
                    if profile.get('management_qualification'): values.append(['调教管理资格', str(profile['management_qualification'])+'年'])
                    values.append(['JRA殿堂表彰', str(profile['year'])+'年 · '+('骑手' if role == 'jockey' else '调教师')])
                    current.setdefault('status', '已退役')
                    current.setdefault('paragraphs', []).append({'title': '殿堂表彰', 'text': str(profile['year'])+'年以'+('骑手' if role == 'jockey' else '调教师')+'身份入选JRA殿堂。'})
                    item['sources'].append({'label': 'JRA · 殿堂人物档案', 'url': profile['source']})
                    item['sources'].append({'label': 'JRA · 殿堂表彰名单', 'url': profile['directory_source']})
                for role, section in [('jockey', 'hkjc_people'), ('trainer', 'hkjc_trainers')]:
                    if role not in role_data: continue
                    from pipelines.racing_pipeline.hkjc import person_key
                    spellings = {person_key(value) for value in [item.get('en',''),item.get('ja',''),*item.get('aliases',[])] if re.search(r'[A-Za-z]',value)}
                    biography = official.get(section, {}).get(key, {})
                    if biography and person_key(biography.get('en', '')) in spellings:
                        current = role_data[role]
                        values = current.setdefault('facts', list(item['facts']))
                        if biography.get('nationality') and not any(fact[0] == '国籍' for fact in values):
                            values.append(['国籍', simplified(biography['nationality'])])
                        alias = simplified(biography['name'])
                        if alias != item['zh'] and alias not in item['aliases']: item['aliases'].append(alias)
                        item['sources'].extend([{'label': '香港赛马会 · '+('骑手' if role == 'jockey' else '调教师')+'资料', 'url': biography['source']},
                                                {'label': '香港赛马会 · 英文身份资料', 'url': biography['identity_source']}])
                        if not any(image['url'] == biography['image'] for image in item['images']):
                            item['images'].append({'url': biography['image'], 'label': item['zh']+' · 香港赛马会资料照',
                                                   'source': biography['source'], 'credit': '香港赛马会'})
                        if not item.get('photo'): item['photo'] = item['images'][0]['url']
                if 'jockey' in role_data:
                    from pipelines.racing_pipeline.hkjc import person_key
                    spellings = {person_key(value) for value in [item.get('en',''),item.get('ja',''),*item.get('aliases',[])] if re.search(r'[A-Za-z]',value)}
                    results = [row for rows in official.get('hkjc_jockey_standings',{}).values() for row in rows if row['name_key'] in spellings]
                    if results:
                        entry = min(results, key=lambda row:(row['place'],-row['year']))
                        current = role_data['jockey']
                        values = current.setdefault('facts',list(item['facts']))
                        label = str(entry['year'])+'年国际骑手锦标赛'
                        if not any(fact[0]==label for fact in values):
                            values.append([label,('并列' if entry.get('tied') else '')+'第'+str(entry['place'])+'名 · '+str(entry['score'])+'分'])
                        alias = simplified(entry['zh'])
                        if alias!=item['zh'] and alias not in item['aliases']: item['aliases'].append(alias)
                        item['sources'].append({'label':'香港赛马会 · 国际骑手锦标赛资料','url':entry['source']})
                for role, profile in role_data.items():
                    if profile.get('paragraphs') or item.get('paragraphs') or 'paragraphs' in item.get('identities', {}).get(role, {}): continue
                    records = item['records'] if role == 'jockey' else [{**entry, 'horse': horse['zh']} for horse in profile['related_horses'] for entry in horse.get('participations', [])]
                    profile['paragraphs'] = person_history(records, role)
                    if not item['sources']:
                        source = next((row['source_url'] for row in records if row.get('source_url')), '')
                        if source: item['sources'].append({'label': '骑乘赛历资料' if role == 'jockey' else '管理马匹赛历资料', 'url': source})
                if 'jockey' in role_data:
                    for horse in [*item.get('related_horses', {}).values(), *role_data['jockey']['related_horses']]:
                        rides = [row for row in item['records'] if row.get('horse_id') == horse['id']]
                        if rides and all(row['place'] in ['取消', '除外'] for row in rides):
                            if horse['relation'] == '骑乘原型马': horse['relation'] = '预定骑乘原型马'
                            horse['relations'] = ['预定骑乘原型马' if relation == '骑乘原型马' else relation for relation in horse.get('relations', [])]
                if encyclopedia_profile:
                    item['sources'].append({'label': '维基百科 · 人物资料', 'url': encyclopedia_profile['source']})
                    for label, field in [('生日', 'birthday'), ('出身', 'birthplace'), ('去世', 'death')]:
                        if encyclopedia_profile.get(field) and not any(fact[0] == label for fact in item['facts']):
                            translated = origin_text(encyclopedia_profile[field]) if field == 'birthplace' else zh(encyclopedia_profile[field])
                            if field == 'birthplace' and re.search(r'[A-Za-zぁ-ヿ]', translated): continue
                            item['facts'].append([label, translated])
                    for current in role_data.values():
                        values = current.setdefault('facts', [])
                        for fact in item['facts']:
                            if fact[0] in ['生日', '出身', '去世'] and not any(known[0] == fact[0] for known in values):
                                values.append(list(fact))
                    for role, fields in encyclopedia_profile['identities'].items():
                        if role not in role_data:
                            continue
                        current = role_data[role]
                        values = current.setdefault('facts', list(item['facts']))
                        for label, field in [('首次获照', '初免許年'), ('退役', '引退年月日')]:
                            if fields.get(field) and not any(fact[0] == label for fact in [*values, *item.get('identities', {}).get(role, {}).get('facts', [])]):
                                values.append([label, date_text(fields[field])])
                        retired = date_text(fields.get('引退年月日', ''))
                        retired_now = retired <= calendar_date.today().isoformat() if re.fullmatch(r'\d{4}-\d{2}-\d{2}', retired) else bool(retired and int(retired[:4]) <= calendar_date.today().year)
                        if retired_now:
                            current.setdefault('status', '已退役')
                    if not item.get('photo') and encyclopedia_profile.get('image'):
                        item['images'].append({'url': encyclopedia_profile['image'], 'label': item['zh']+' · 人物照片',
                            'source': encyclopedia_profile.get('image_source') or encyclopedia_profile['source'],
                            **({'original':encyclopedia_profile['image_original']} if encyclopedia_profile.get('image_original') else {}),
                            **({'credit':encyclopedia_profile['image_credit']} if encyclopedia_profile.get('image_credit') else {})})
                        item['photo'] = encyclopedia_profile['image']
                french_retired = official.get('french_retired_people', {}).get(key, {})
                if 'jockey' in role_data and french_retired:
                    from pipelines.racing_pipeline.hkjc import person_key
                    spellings = {person_key(value) for value in [item.get('en', ''), *item.get('aliases', [])]}
                    birthdays = [date_text(value) for label, value in [*item['facts'], *role_data['jockey'].get('facts', [])] if label == '生日']
                    if person_key(french_retired['en']) in spellings and birthdays and all(value == french_retired['birthday'] for value in birthdays):
                        current = role_data['jockey']
                        values = current.setdefault('facts', list(item['facts']))
                        for label, field in [('首次骑乘', 'first_ride'), ('退役', 'retired')]:
                            if not any(fact[0] == label for fact in values): values.append([label, french_retired[field]])
                        current['status'] = '已退役'
                        current.setdefault('paragraphs', []).append({'title': '职业经历', 'text': item['zh']+'于'+french_retired['first_ride']+'首次参加正式比赛，'+french_retired['retired']+'结束骑手生涯。'})
                        item['sources'].append({'label': 'France Galop · 骑手退役公告', 'url': french_retired['source']})
                        if not any(image['url'] == french_retired['image'] for image in item['images']):
                            item['images'].append({'url': french_retired['image'], 'label': item['zh']+' · 官方退役公告照片', 'source': french_retired['source'], 'credit': french_retired.get('credit', '')})
                        if not item.get('photo'): item['photo'] = french_retired['image']
                shared_facts = [fact for fact in item['facts']
                                if len(role_data) == 1 or fact[0] in ['生日', '出身', '去世']]
                if len(role_data) == 1 and item.get('paragraphs'):
                    next(iter(role_data.values()))['paragraphs'] = item['paragraphs']
                item['identities'] = {role: merge_person_identity(
                    profile, item.get('identities', {}).get(role, {}), shared_facts)
                    for role, profile in role_data.items()}
                fact_order = {'生日': 0, '出身': 1, '国籍': 2, '所属': 3}
                for profile in [item, *item['identities'].values()]:
                    profile.get('facts', []).sort(key=lambda fact: fact_order.get(fact[0], 4))
            item['sources']=list({(source['url'],source.get('method','GET'),tuple(tuple(field) for field in source.get('fields',[]))):
                                  {**source, 'label': zh(source.get('label', '来源'))} for source in item.get('sources',[])}.values())
            if isinstance(item.get('related_horses'),dict):
                if kind == 'farms':
                    for related in item['related_horses'].values():
                        related['relation'] = '／'.join(related.get('relations', [related['relation']]))
                item['related_horses'] = list(item['related_horses'].values())
            for related in [*item.get('related_horses',[]),*(row for identity in item.get('identities',{}).values() for row in identity.get('related_horses',[]))]:
                entries=related.get('participations',[])
                related['years']=sorted({entry['date'][:4] for entry in entries})
                related['representative_races']=sorted([entry for entry in entries if entry.get('race_id')],key=lambda row:(0 if row['place']=='1' else 1,0 if row['grade'] in ['GI','JpnI','J-GI'] else 1,int(row['place']) if row['place'].isdigit() else 99,row['date']),reverse=False)[:3]
            item.get('related_horses',[]).sort(key=lambda row:row.get('order',99999))
            for identity in item.get('identities',{}).values():
                identity.get('related_horses',[]).sort(key=lambda row:row.get('order',99999))
            item.get('relations',[]).sort(key=lambda row:(row.get('order',99999),row['relation'],row.get('path',[])))
            item.get('major_wins',[]).sort(key=lambda row:row['date'])
            item['search_names'] = [h['zh'] for h in item.get('related_horses',[])]
            if item.get('records'):
                item['records'].sort(key=lambda row:(row.get('number') or int((row.get('race_id') or row.get('id','0')).split('-')[-1]) if re.search(r'-\d+$',row.get('race_id') or row.get('id','')) else row.get('number') or 0,row.get('race_id') or row.get('id','')))
                item['records'].sort(key=lambda row:row['date'],reverse=kind!='horses')
    people = catalog['people']
    published_jockeys = {key for key, item in people.items() if 'jockey' in item['roles']}
    catalog['people'] = {key: item for key, item in people.items() if item['roles']}
    for kind, field in [('horses', 'records'), ('events', 'records'), ('courses', 'records'), ('races', 'entrants')]:
        for item in catalog[kind].values():
            for row in item.get(field, []):
                if row.get('jockey_id') and row['jockey_id'] not in published_jockeys:
                    row['jockey_id'] = ''
    connect_jra_registration_dates(catalog['horses'],corpus.get('jra_horses',{}))
    connect_retired_facilities(catalog, official.get('retired_horses', {}), originals, reference,
                              overrides.get('source_identities', {}).get('memorial_sites', {}))
    for kind in ('farms', 'clubs'):
        for entity in catalog[kind].values():
            for related in entity.get('related_horses', []):
                records = catalog['horses'][related['id']]['records']
                candidates = [row for row in records if row.get('id') and str(row.get('place', '')).isdigit()]
                if not candidates:
                    continue
                race = min(candidates, key=lambda row: (
                    row['place'] != '1', row.get('grade') not in ('GI', 'JpnI', 'J-GI'), int(row['place']), row['date']))
                related['representative_races'] = [{'race_id': race['id'], **{
                    key: race[key] for key in ('date', 'race', 'place', 'grade', 'row_id') if key in race}}]
    catalog['lookup']={key:{'horse_id':hid,'prototype_id':node_to_prototype.get(hid,'')} for key,hid in legacy_to_node.items()}
    for hid, key in node_to_prototype.items():
        catalog['lookup'].setdefault(hid, {'horse_id':hid,'prototype_id':key})
    catalog['lookup'].update({'registered-'+registered: {'horse_id': hid, 'prototype_id': node_to_prototype[hid]}
                              for registered, hid in registered_to_node.items() if hid in node_to_prototype})
    catalog['card_aliases']={**entrant_aliases, **{alias:hid for alias,hid in legacy_profile_aliases.items() if hid in catalog['cards']},
        **{'pedigree-'+key:hid for key,hid in legacy_to_node.items() if hid in catalog['cards'] and hid!='pedigree-'+key},
        **{'nar-'+lineage:registered_to_node.get(registered,'registered-'+registered) for lineage,registered in nar_registered.items()
           if registered_to_node.get(registered,'registered-'+registered) in catalog['cards']},
        **{'registered-'+registered:hid for registered,hid in registered_to_node.items()
        if hid in catalog['cards'] and hid!='registered-'+registered}}
    # Some older result rows still open a card keyed by the JRA registration.
    # Reuse the verified pedigree on that card as well as on its JBIS address.
    for registered, hid in registered_to_node.items():
        alias = catalog['cards'].get('registered-' + registered)
        canonical = catalog['cards'].get(hid)
        if not alias or alias['parents'] or not canonical or not canonical['parents']: continue
        name = pedigree_name(alias['ja'])
        spellings = {pedigree_name(canonical[field]) for field in ('ja','en') if canonical.get(field)}
        if name not in spellings:
            registered_profile = corpus.get('netkeiba_entrants', {}).get(registered, {})
            registry_names = {pedigree_name(registered_profile[field]) for field in ('name','en') if registered_profile.get(field)}
            if not name or name not in registry_names or not registry_names.intersection(spellings): continue
        alias['parents'] = canonical['parents']
        alias['sources'] = list({source['url']: source for source in [*canonical['sources'], *alias['sources']]}.values())
    for old_card, (race_id, number) in former_cards.items():
        row = next((row for row in catalog['races'].get(race_id, {}).get('entrants', []) if row['number'] == number), None)
        if row and old_card not in catalog['cards'] and row['horse_id'] in catalog['cards']:
            catalog['card_aliases'][old_card] = row['horse_id']
        if row and row.get('prototype_id') and old_card not in catalog['cards']:
            catalog['lookup'].setdefault(old_card, {'horse_id':row['horse_id'], 'prototype_id':row['prototype_id']})
    catalog['race_aliases'] = race_aliases
    catalog['legacy_cards']={}
    for key,horse in originals.items():
        hid=horse_identity(horse.get('jbis',''))
        if not horse.get('cids') and hid in catalog['cards']:
            race=next((race['id'] for race in catalog['races'].values() if any(row['horse_id']==hid for row in race['entrants'])), '')
            catalog['legacy_cards'][key]={'card_id':hid,'race_id':race}
    dated_person_names = {}
    for original_id, page in historical.get('jbis_person_name_pages', {}).items():
        target = race_aliases.get(original_id, original_id)
        for entry in page.get('people', []):
            if entry.get('horse_id') and entry.get('number') is not None:
                dated_person_names[(target, entry['role'], entry['horse_id'], entry['number'], norm(entry['en']))] = (zh(entry['ja']), page['source'], entry['ja'])
    for race in catalog['races'].values():
        event = catalog['events'].get(race.get('event_id'))
        if event:
            race['hero_facts'].insert(1, ['赛事', event['zh']])
        for row in race['entrants']:
            card_name = catalog['cards'].get(row['horse_id'], {}).get('zh', '')
            if re.search(r'[\u3400-\u9fff]', card_name) and not re.search(r'[\u3040-\u30ff]', card_name):
                row['zh'] = card_name
            for field,role in [('jockey','jockey'),('trainer','trainer')]:
                name=row['jockey'].get('name','') if field=='jockey' else row.get('trainer','')
                url=row['jockey'].get('url','') if field=='jockey' else row.get('trainer_url','')
                pid=person_refs.get((role,unquote(url)),'person-'+norm(canonical_person(name,role,url)))
                row[field+'_name']=person_label(canonical_person(name,role,url))
                if pid in catalog['people'] and role in catalog['people'][pid]['roles']:
                    row[field+'_id']=pid;row[field+'_name']=catalog['people'][pid]['zh']
                matched = dated_person_names.get((race['id'], role, horse_identity(row['horse'].get('url', '')), row['number'], norm(name)))
                if matched and pid not in catalog['people']:
                    verified_id = 'person-'+norm(canonical_person(matched[2], role))
                    verified = catalog['people'].get(verified_id, {})
                    if role in verified.get('roles', []):
                        pid = verified_id
                        row[field+'_id'] = verified_id
                        row[field+'_name'] = verified['zh']
                        if not any(entry['url'] == matched[1] for entry in race['sources']):
                            race['sources'].append({'label': 'JBIS · 人物日英姓名', 'url': matched[1]})
                if matched and pid not in catalog['people'] and not names.get(norm(name)):
                    row[field+'_name'] = matched[0]
                    if not any(entry['url'] == matched[1] for entry in race['sources']):
                        race['sources'].append({'label': 'JBIS · 人物日英姓名', 'url': matched[1]})
                translations = bilingual_people.get(english_person_key(name), [])
                if translations and not matched and row[field+'_name'] == translations[0]['zh']:
                    source = translations[0]['source'].split('#', 1)[0]
                    if not any(entry['url'] == source for entry in race['sources']):
                        race['sources'].append({'label': source_publisher(source)+' · 人物姓名对照', 'url': source})
    connect_result_summaries(catalog)
    for kind in ['horses', 'events', 'courses', 'people']:
        for item in catalog[kind].values():
            for view in [item, *item.get('identities', {}).values()]:
                for record in view.get('records', []):
                    jockey = catalog['people'].get(record.get('jockey_id'), {})
                    if 'jockey' in jockey.get('roles', []):
                        record['jockey'] = jockey['zh']
    for role,aliases in overrides.get('person_aliases',{}).items():
        for alias,target in aliases.items():
            target_id='person-'+norm(target)
            target_id=person_alias_ids.get(target_id,target_id)
            item=catalog['people'].get(target_id)
            if not item or role not in item['roles']:continue
            if alias!=item['ja'] and alias not in item['aliases']:item['aliases'].append(alias)
            alias_id='person-'+norm(alias)
            if alias_id!=target_id and alias_id not in catalog['people']:person_alias_ids[alias_id]=target_id
    catalog['people_aliases'] = {alias: key for alias, key in person_alias_ids.items() if key in catalog['people']}
    event_aliases=defaultdict(set)
    for event in catalog['events'].values():
        for alias in event['aliases']:
            event_aliases['event-'+norm(alias)].add(event['id'])
    catalog['event_aliases']={alias:next(iter(ids)) for alias,ids in event_aliases.items()
        if len(ids)==1 and alias not in catalog['events']}
    catalog['event_aliases'].update({alias:target for alias,target in overrides.get('event_aliases',{}).items()
        if alias not in catalog['events'] and target in catalog['events']})
    connect_achievements(catalog)
    for horse in catalog['horses'].values():
        horse['career_summary']=career_summary(horse['records'],catalog['courses'])
    index=[]
    for key,item in catalog['horses'].items():
        base=originals[key]
        row={field:item.get(field,base.get(field,'')) for field in ['id','zh','ja','en','sex','born','country','birthdate','photo','cids','birth_precision']}
        facts=dict(item['facts'])
        sexes = {'牡马': 'male', '牝马': 'female', '阉马': 'gelding'}
        if facts.get('性别') in sexes: row['sex'] = sexes[facts['性别']]
        if facts.get('生日'):row['birthdate']=facts['生日']
        if re.fullmatch(r'\d{4}-\d{2}-\d{2}',row.get('birthdate','')):
            row['born']=int(row['birthdate'][:4]);row['birth_precision']='day'
        if facts.get('产地'):row['country']=facts['产地']
        row['aliases']=list(dict.fromkeys([base['zh'],base.get('ja',''),*(character_names.get(cid,cid) for cid in item['cids'])]))
        index.append(row)
    for identity, biography in read_json(DATA / 'sources/racing/biographies.json', {}).get('entities', {}).items():
        kind, key = identity.split(':', 1)
        item = catalog.get(kind, {}).get(key)
        if not item: continue
        parts = clean_sourced_biography(kind, item, biography)
        if not parts: continue
        # A sourced encyclopedia article describes the person, not each role.
        # Keep one shared copy on the entity so jockey/trainer tabs do not
        # render the same biography twice. Role-specific paragraphs remain
        # attached to their identity profiles.
        current = item.setdefault('paragraphs', [])
        seen = {part.get('text') for part in current}
        current.extend(part for part in parts if part['text'] not in seen)
        item['sources'].append({'label': source_publisher(biography['source']) + ' · ' + biography['title'],
                                'url': biography['source']})
    update_current_series(catalog, race_title)
    for kind, entries in read_json(DATA / 'sources/racing/presentation-overrides.json', {}).items():
        for key, fields in entries.items():
            if key in catalog.get(kind, {}):
                catalog[kind][key].update(fields)
    # Remote images with no CORS permission cannot be sampled by a browser canvas.
    cover_tints = read_json(DATA / 'sources/racing/cover-tints.json', {})
    for kind in ['horses', 'people', 'farms', 'clubs', 'courses', 'events']:
        for item in catalog[kind].values():
            if 'distance_text' in item:
                item['distance_text'] = normalize_distance_text(item['distance_text'])
            if kind == 'courses':
                for record in item.get('records', []):
                    if 'distance_text' in record:
                        record['distance_text'] = normalize_distance_text(record['distance_text'])
            seen_images = set()
            images = []
            def image_key(value):
                parsed = urlsplit(value or '')
                path = unquote(parsed.path)
                path = re.sub(r'/thumb/(.+?)/\d+px-[^/]+$', r'/\1', path)
                path = re.sub(r'_\d+x\d+(?=\.[a-z]+$)', '', path, flags=re.I)
                return (parsed.netloc + path).lower() if re.search(r'\.(?:jpe?g|png|webp|gif|svg)$', path, re.I) else (value or '')
            for image in item.get('images', []):
                if not image.get('url'): continue
                keys = {image_key(image.get('original') or image.get('url')), image_key(image.get('url'))} - {''}
                if keys and not keys.intersection(seen_images):
                    images.append(image)
                    seen_images.update(keys)
            if 'images' in item: item['images'] = images
            if not item.get('photo') and item.get('images'):
                item['photo'] = next((image['url'] for image in item['images'] if image.get('url')), '')
            if tint := cover_tints.get(item.get('photo')):
                item['cover_tint'] = tint
            if 'aliases' in item:
                seen = {norm(item.get(field, '')) for field in ['zh', 'ja', 'en']}
                aliases = []
                for alias in item['aliases']:
                    value = alias.strip()
                    if value and norm(value) not in seen:
                        aliases.append(value)
                        seen.add(norm(value))
                item['aliases'] = aliases
    for item in catalog.get('cards', {}).values():
        # Imported profiles occasionally repeat a full birth date as a
        # separate year. Keep the precise fact and remove only the redundant
        # rendering duplicate.
        facts = item.get('facts', [])
        has_full_birth = any(label == '生日' and re.search(r'\d{4}[-年]', str(value)) and re.search(r'[-月日]', str(value))
                              for label, value in facts)
        if has_full_birth:
            item['facts'] = [fact for fact in facts if fact[0] != '出生年份']
    connect_japan_honors(catalog, read_json(DATA / 'sources/racing/japan-honors.json', {}), zh)
    for hid, roles in overrides.get('source_identities', {}).get('parent_link_removals', {}).items():
        card = catalog['cards'].get(hid)
        if not card:
            continue
        unlinked = {'父亲' if role == '父' else '母亲' if role == '母' else role for role in roles}
        for parent in card.get('parents', []):
            if parent.get('label') in unlinked:
                parent.pop('id', None)
                parent.pop('prototype_id', None)
    for kind in ('horses', 'people', 'farms', 'clubs', 'courses', 'events', 'races', 'cards'):
        for item in catalog[kind].values():
            sources = {}
            for source in item.get('sources', []):
                sources.setdefault(source_identity(source.get('url')), source)
            if 'sources' in item:
                item['sources'] = list(sources.values())
    for row in index:
        row['photo'] = catalog['horses'][row['id']].get('photo', '')
    write_text(DATA/'generated/horses-list.js','window.HORSES = '+json.dumps(index,ensure_ascii=False,separators=(',',':'))+';\n')
    serialized = json.dumps(catalog,ensure_ascii=False,separators=(',',':'))+'\n'
    # Content-derived version keeps split assets cacheable and builds reproducible.
    version = int(hashlib.sha256(serialized.encode('utf-8')).hexdigest()[:12], 16)
    cards_json, card_index = serialize_racing_details({'items': catalog['cards']}, version, 'version', ('items',))
    write_text(DATA/'generated/racing/cards.json', cards_json)
    del cards_json
    serialized, detail_index = serialize_racing_details({**catalog, 'cards': {}, 'cards_file': 'cards.json', 'cards_version': version}, version)
    detail_index['hub'] = hub_directory(catalog)
    detail_index['aliases'] = {kind: {alias: key for alias, key in catalog[field].items()
                                     if alias not in catalog[kind] and key in catalog[kind]}
                               for kind, field in [('races','race_aliases'), ('people','people_aliases'), ('events','event_aliases')]}
    # Prototype redirects take priority over cards with the same address.
    card_ranges = {key: span for key, span in card_index['ranges']['items'].items()
                   if not catalog['lookup'].get(key, {}).get('prototype_id')}
    card_aliases = {alias: target for alias, target in catalog['card_aliases'].items()
                    if target in card_ranges and alias not in catalog['cards'] and not catalog['lookup'].get(alias, {}).get('prototype_id')}
    card_index = {'version': version, 'ranges': {'cards': card_ranges}, 'aliases': card_aliases, 'lookup':catalog['lookup']}
    write_text(DATA/'generated/racing/card-index.json', json.dumps(card_index, ensure_ascii=False, separators=(',', ':'))+'\n')
    directory_json, directory_index = serialize_racing_details(
        {'lists': list_directories(catalog)}, version, 'version', ('lists',))
    detail_index['directories'] = directory_index['ranges']['lists']
    detail_index['legacy_cards'] = catalog.get('legacy_cards', {})
    write_text(DATA/'generated/racing/directory-index.json', directory_json)
    write_text(DATA/'generated/racing/detail-index.json', json.dumps(detail_index, ensure_ascii=False, separators=(',', ':'))+'\n')
    write_text(DATA/'generated/racing/catalog.json',serialized)
    print({key:len(value) for key,value in catalog.items()})


if __name__ == '__main__':
    build()
