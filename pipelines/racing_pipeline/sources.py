"""Read public JBIS records without conflating a horse record with a race result."""
from __future__ import annotations

import re
import unicodedata
from datetime import date as calendar_date
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup
from pipelines.racing_pipeline.prizes import published_prizes

BASE = 'https://www.jbis.or.jp'


def corrected_career_record(row, career_source, updates):
    """Apply a dated correction only to its recorded source, preserving the raw row."""
    update = updates.get(row.get('date'), {})
    source = row.get('source_url')
    if not source or not update.get('source') or source not in {career_source, update.get('record_source')}:
        return row
    return {**row, **{key: value for key, value in update.items() if key not in ['source', 'record_source']},
            'reported_date': row['date'], 'record_source': source, 'source_url': update['source']}


def text(element):
    return element.get_text(' ', strip=True) if element else ''


def number(value):
    match = re.search(r'-?\d+(?:\.\d+)?', str(value or '').replace(',', ''))
    return float(match[0]) if match else None


def person_name(value):
    name=re.sub(r'\s*[（(][^()（）]*[）)]\s*$','',unicodedata.normalize('NFKC',str(value or ''))).strip()
    name=re.sub(r'^\[(?:東|西|美浦|栗東)\]\s*','',name)
    return re.sub(r'^[▲△☆◇★◆]\s*','',name)


def registered_person(role, url):
    """Use the JRA license number shared by Japanese JBIS and netkeiba links."""
    from urllib.parse import urlsplit
    parsed=urlsplit(url)
    section={'jockey':'jockey','trainer':'trainer'}.get(role)
    if not section:return None
    match=None
    if parsed.hostname in ['www.jbis.or.jp','www.jbis.jp']:
        match=re.fullmatch(r'/horse/'+section+r'/J(\d{5})/',parsed.path)
    elif parsed.hostname in ['db.netkeiba.com','db.sp.netkeiba.com']:
        match=re.fullmatch('/'+section+r'/(\d{5})/',parsed.path)
    return (role,match[1]) if match else None


def normalize_result_status(row):
    if str(row.get('place','')) not in ['', '**', '--', '-']:
        return row
    reported = row.get('margin','')
    key = re.sub(r'\s+','',unicodedata.normalize('NFKC',str(reported))).upper()
    status = {'中止':'中止','競走中止':'中止','取消':'取消','出走取消':'取消',
        '除外':'除外','競走除外':'除外','失格':'失格','FAILTOFINISH':'中止',
        'DIDNOTFINISH':'中止','SCRATCHED':'取消','EXCLUDEDBYSTEWARDS':'除外',
        'DISQUALIFIED':'失格'}.get(key)
    if status:
        row.update(reported_place=row.get('place',''),reported_margin=reported,place=status,margin='')
    return row


def distance_measure(value):
    raw=str(value or '').strip()
    imperial=re.fullmatch(r'([\d.]+)\s*[Ff](?:\s*(\d+)\s*[Yy])?',raw)
    if imperial:
        return round(float(imperial[1])*201.168+int(imperial[2] or 0)*0.9144,3),imperial[1]+' 弗隆'+(' '+imperial[2]+' 码' if imperial[2] else '')
    return number(raw),''


def race_identity(url):
    match = re.search(r'/race/result/(\d{8})/(\d+)/(\d+)/', url)
    return 'jbis-' + '-'.join(match.groups()) if match else ''


def horse_identity(url):
    from urllib.parse import urlparse
    host=urlparse(url).hostname
    if host and host not in ['www.jbis.or.jp','jbis.or.jp','www.jbis.jp','jbis.jp']:
        return ''
    match = re.search(r'/horse/([0-9a-f]+)/', url)
    return match[1] if match else ''


def horse_profile_identity(url):
    """A JBIS horse's own profile, excluding its descendant pedigree pages."""
    from urllib.parse import urlsplit
    parsed = urlsplit(str(url or ''))
    if parsed.scheme not in ['http', 'https'] or parsed.hostname not in ['www.jbis.or.jp','jbis.or.jp','www.jbis.jp','jbis.jp']:
        return ''
    match = re.fullmatch(r'/horse/([0-9a-f]+)/?', parsed.path)
    return match[1] if match else ''


def pedigree_name(value):
    value = unicodedata.normalize('NFKC',str(value or '')).casefold()
    value = re.sub(r'\((?:jpn|usa|gb|ire|fr|can|aus|nz|ger|arg|brz|chi|ity)\)|\s+','',value)
    return value.translate(str.maketrans('ぁぃぅぇぉっゃゅょァィゥェォッャュョ','あいうえおつやゆよアイウエオツヤユヨ'))


def pedigree_spellings(node):
    return {pedigree_name(node.get(field)) for field in ['ja','en','real_name','real_name_en'] if node.get(field)}


def profile_identity(name, profile):
    birthday = re.search(r'(\d{4})[.年-](\d{1,2})[.月-](\d{1,2})',profile.get('生年月日',''))
    father = profile.get('父')
    mother = profile.get('母')
    if not name or name=='プロフィール' or not birthday or not father or not mother:
        return None
    try:
        day = calendar_date(*map(int,birthday.groups())).isoformat()
    except ValueError:
        return None
    return pedigree_name(name),day,pedigree_name(father),pedigree_name(mother)


def shared_pedigree_ids(originals, nodes, canonical, profiles):
    """Connect parent IDs through a verified shared child and ordered parent pairs."""
    links = {}
    for key, horse in originals.items():
        child = canonical(key)
        identity = horse_identity(horse.get('jbis',''))
        if child in nodes and identity:
            links[child] = identity
    profile_by_id = {}
    for raw in profiles.values():
        identity = horse_profile_identity(raw.get('source_url',''))
        if identity and raw.get('id') == identity:
            profile_by_id.setdefault(identity, []).append(raw)
    for key, node in nodes.items():
        own_identity = horse_profile_identity(node.get('profile_url',''))
        if own_identity:
            links.setdefault(canonical(key), own_identity)
            continue
        identity = horse_profile_identity(node.get('metadata_source_url',''))
        year = re.search(r'\b\d{4}\b', str(node.get('born') or node.get('birthdate') or ''))
        if not identity or not year: continue
        for raw in profile_by_id.get(identity, []):
            birth = re.search(r'\b\d{4}', raw.get('profile', {}).get('生年月日', ''))
            if birth and birth[0] == year[0] and pedigree_name(raw.get('name')) in pedigree_spellings(node):
                links.setdefault(canonical(key),identity)
                break

    def bind_pair(child, entries):
        parents = nodes.get(child,{}).get('parents',{})
        pair = [canonical(parents.get(role,'')) for role in ['sire','dam']]
        proposed = {}
        for parent, entry in zip(pair,entries):
            node = nodes.get(parent,{})
            aliases = pedigree_spellings(node)
            identity = horse_identity(entry.get('url',''))
            if not identity or pedigree_name(entry.get('name')) not in aliases or links.get(parent,identity) != identity:
                return False
            proposed[parent] = identity
        links.update(proposed)
        return True

    changed = True
    while changed:
        size = len(links)
        by_source = {}
        for key, identity in links.items():
            by_source.setdefault(identity,[]).append(key)
        for profile in profiles.values():
            pedigree = profile.get('pedigree',[])
            if len(pedigree) < 6:
                continue
            for child in by_source.get(profile['id'],[]):
                if not bind_pair(child,[pedigree[0],pedigree[3]]):
                    continue
                parents = nodes[child]['parents']
                bind_pair(canonical(parents['sire']),pedigree[1:3])
                bind_pair(canonical(parents['dam']),pedigree[4:6])
        changed = len(links) > size
    return links


def maternal_pedigree_edges(profiles, registered_to_node, nodes, edges):
    """Use JRA broodmare IDs after anchoring them through a shared child's parents."""
    known = {}
    for profile in profiles:
        child = registered_to_node.get(profile['id'],'registered-'+profile['id'])
        parents = edges.get(child,[])
        mother = profile.get('parent_links',{}).get('dam',{}).get('id','')
        fields = profile.get('profile',{})
        if not mother or len(parents)!=2 or not all(parents):
            continue
        if all(pedigree_name(fields.get(field)) in pedigree_spellings(nodes.get(parent,{}))
               for field,parent in zip(['父','母'],parents)):
            known.setdefault(mother,set()).add(parents[1])
    additions = {}
    for profile in profiles:
        child = registered_to_node.get(profile['id'],'registered-'+profile['id'])
        mother = profile.get('parent_links',{}).get('dam',{}).get('id','')
        candidates = known.get(mother,set())
        if child not in nodes or len(candidates)!=1:
            continue
        parent = next(iter(candidates))
        if child==parent or pedigree_name(profile.get('profile',{}).get('母')) not in pedigree_spellings(nodes.get(parent,{})):
            continue
        current = edges.get(child,['',''])
        if len(current)!=2 or current[1]:
            continue
        additions[child]=[current[0],parent]
    return additions


def link(element, selector):
    item = element.select_one(selector) if element else None
    return {'name': text(item), 'url': urljoin(BASE, item['href']) if item.get('href') else ''} if item else {}


def parse_record(html, url):
    soup = BeautifulSoup(html, 'html.parser')
    table = soup.select_one('.data-6-5')
    if table is None:
        if urlsplit(url).hostname == 'www.jbis.jp':
            return parse_english_record(soup, url)
        raise ValueError('JBIS record table missing: ' + url)
    rows = []
    for row in table.find_all('div', recursive=False)[1:]:
        cells = row.find_all('div', recursive=False)
        if len(cells) != 15:
            continue
        race = link(cells[2], 'a[href*="/race/result/"]')
        if not re.fullmatch(r'\d{4}\.\d{2}\.\d{2}', text(cells[0])):
            continue
        jockey = link(cells[10], 'a')
        timing = cells[11].find_all('span', recursive=False)
        weight = cells[10].select_one('.ta-right')
        distance,distance_text=distance_measure(text(cells[5]))
        rows.append({
            'race_id': race_identity(race.get('url', '')),
            'source_url': race.get('url', ''), 'record_source': url,
            'date': text(cells[0]).replace('.', '-'), 'track': text(cells[1]),
            'name': race.get('name', text(cells[2])),
            'grade': text(cells[2].select_one('[class^="tag-race-"]')),
            'place': text(cells[3]), 'surface': text(cells[4]),
            'distance': distance,'distance_text':distance_text,'condition': text(cells[6]),
            'field': number(text(cells[7])), 'number': number(text(cells[8])),
            'popularity': number(text(cells[9])), 'jockey': jockey,
            'weight': number(text(weight)), 'time': text(timing[0]) if timing else '',
            'time_difference': text(timing[1]) if len(timing) > 1 else '',
            'winner': link(cells[12], 'a'), 'bodyweight': text(cells[13]),
            'earnings': number(text(cells[14])), 'earnings_currency': 'JPY',
            'earnings_unit': 10000,
        })
    return rows


def parse_english_record(soup, url):
    table = soup.select_one('.data-6-31')
    headers = [text(cell) for cell in table.find('div', recursive=False).find_all('div', recursive=False)] if table else []
    if len(headers) != 14 or headers[7:10] != ['Entry', 'PP', 'WR'] or headers[-1] != 'Earnings(JPY)':
        raise ValueError('JBIS English career columns or earnings unit are missing')
    months = {name: index for index, name in enumerate(['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], 1)}
    courses = dict(zip(['SAPPORO', 'HAKODATE', 'FUKUSHIMA', 'NIIGATA', 'TOKYO', 'NAKAYAMA', 'CHUKYO', 'KYOTO', 'HANSHIN', 'KOKURA'], range(101, 111)))
    courses.update({'MORIOKA': 210, 'MIZUSAWA': 211, 'KAMINOYAMA': 212, 'FUNABASHI': 219,
                    'OHI': 220, 'KASAMATSU': 223, 'NAGOYA': 224, 'KOCHI': 231, 'SAGA': 232, 'ARAO': 233})
    rows = []
    for row in table.find_all('div', recursive=False)[1:]:
        cells = row.find_all('div', recursive=False)
        day = re.fullmatch(r'([A-Z][a-z]{2})\s+(\d{1,2}),\s*(\d{4})', text(cells[0])) if len(cells) == 14 else None
        if not day or day[1] not in months:
            continue
        date = calendar_date(int(day[3]), months[day[1]], int(day[2])).isoformat()
        anchor = cells[2].select_one('a[href*="/race/result/"]')
        race_url = urljoin(url, anchor['href']) if anchor else ''
        timing = cells[10].find_all('span', recursive=False)
        distance, distance_text = distance_measure(text(cells[5]))
        rows.append({'race_id': race_identity(race_url), 'source_url': race_url, 'record_source': url,
                     'date': date, 'track': text(cells[1]), 'course_code': courses.get(text(cells[1])),
                     'name': text(cells[2]), 'place': text(cells[3]), 'surface': text(cells[4]),
                     'distance': distance, 'distance_text': distance_text, 'condition': text(cells[6]),
                     'field': number(text(cells[7])), 'number': number(text(cells[8])), 'popularity': number(text(cells[9])),
                     'time': text(timing[0]) if timing else '', 'bodyweight': text(cells[12]),
                     'earnings': number(text(cells[13])), 'earnings_currency': 'JPY', 'earnings_unit': 1})
    return rows


def supplement_entrant_records(race, profiles, jbis_urls=None):
    """Fill result fields from the same registered runner's JBIS career row."""
    if not re.fullmatch(r'jbis-\d{8}-(?:1(?:0[1-9]|10)|2\d{2})-\d{2}', race.get('id', '')):
        return
    entrants = race.get('entrants', [])
    places = [normalize_result_status(dict(row)).get('place') for row in entrants]
    starters = sum(place not in ['取消', '除外'] for place in places)
    for row, place in zip(entrants, places):
        identity = horse_identity(row.get('horse', {}).get('url', ''))
        if not identity and jbis_urls:
            identity = horse_identity(jbis_urls.get(row.get('number'), ''))
        profile = profiles.get(identity, {})
        source = profile.get('source_url', '')
        def career_source(value):
            parsed = urlsplit(value)
            return (identity and parsed.scheme == 'https'
                    and parsed.netloc in ['www.jbis.or.jp', 'www.jbis.jp']
                    and re.fullmatch('/horse/' + re.escape(identity) + r'/record/(?:all/)?', parsed.path))
        if not career_source(source):
            continue
        number = row.get('number')
        if number is None or sum(other.get('number') == number for other in entrants) != 1:
            continue
        course_code = int(race['id'].split('-')[2])
        matches = [record for record in profile.get('records', [])
                   if career_source(record.get('record_source', ''))
                   and record.get('date') == race.get('date') and (record.get('race_id') == race['id']
                       or not record.get('race_id') and urlsplit(record['record_source']).hostname == 'www.jbis.jp'
                       and record.get('course_code') == (107 if course_code == 225 else course_code))]
        if len(matches) != 1:
            continue
        record = matches[0]
        source = record['record_source']
        same_place = str(record.get('place')) == str(place) or (
            record.get('place') == '**' and place in ['取消', '除外', '中止', '失格'])
        if (record.get('number') != number
                or not same_place
                or record.get('field') not in [len(entrants), starters]
                or not race.get('distance') or record.get('distance') != race['distance']
                or row.get('time') and record.get('time') and row['time'] != record['time']):
            continue
        changed = False
        for field in ['popularity', 'earnings']:
            value = record.get(field)
            if row.get(field) is not None or not isinstance(value, (int, float)) or isinstance(value, bool) or value < 0:
                continue
            if field == 'earnings':
                unit = record.get('earnings_unit')
                if record.get('earnings_currency') != 'JPY' or unit not in [1, 10000]:
                    continue
                value = value / 10000 if unit == 1 else value
                row.update(earnings_currency='JPY', earnings_unit=10000)
            row[field] = value
            row.setdefault('field_sources', {})[field] = source
            changed = True
        if changed:
            sources = race.setdefault('additional_sources', [])
            if not any(item.get('url') == source for item in sources):
                sources.append({'label': 'JBIS · 参赛马个人赛历', 'url': source})


def parse_result(html, url):
    soup = BeautifulSoup(html, 'html.parser')
    table = soup.select_one('.data-6-11')
    if table is None:
        raise ValueError('JBIS result table missing: ' + url)
    title = soup.select_one('main h2')
    if title is None:
        raise ValueError('JBIS race title missing: ' + url)
    grade = text(title.select_one('[class^="tag-race-"]'))
    name = text(title).removesuffix(grade).strip()
    race_number = re.match(r'(\d+)R\s*', name)
    name = re.sub(r'^\d+R\s*', '', name)
    heading = text(soup.select_one('main h1'))
    main_text = text(soup.select_one('main'))
    position = main_text.find(text(title))
    english = soup.html and soup.html.get('lang') == 'en'
    conditions = main_text[position + len(text(title)):].split('Prizes' if english else '本賞金')[0].split('Race Details' if english else 'レース詳細')[0].strip()
    date = re.search(r'/result/(\d{4})(\d{2})(\d{2})/', url)
    distance = re.search(r'(芝|ダート|ダ|障害|障|TURF|DIRT|JUMP)[,\s]*(\d+)[Mmｍ]', conditions)
    weather = re.search(r'(?:天候|Weather)\s*[：:]\s*(.+?)(?=\s+(?:芝|ダート|ダ|TURF|DIRT)\s*[：:]|$)', conditions)
    condition = re.search(r'(?:芝|ダート|ダ|TURF|DIRT)\s*[：:]\s*(\S+)', conditions)
    rows = []
    for row in table.find_all('div', recursive=False)[1:]:
        cells = row.find_all('div', recursive=False)
        if len(cells) != (14 if english else 15):
            continue
        horse = link(cells[3], 'a[href^="/horse/"]')
        if not horse:
            continue
        parents = [link(p, 'a') for p in cells[3].select('.data-6__small p')[:2]]
        offset = -1 if english else 0
        trainer_span = cells[13+offset].select_one('.txt-overflow')
        trainer = text(trainer_span or cells[13+offset])
        affiliation = re.search(r'\(([^)]+)\)', trainer)
        rows.append({
            'place': text(cells[0]), 'frame': number(text(cells[1])),
            'number': number(text(cells[2])), 'horse': horse,
            'sire': parents[0] if parents else {}, 'dam': parents[1] if len(parents) > 1 else {},
            'sex_age': text(cells[4]), 'jockey': link(cells[5], 'a'),
            'weight': number(text(cells[5].select_one('.ta-right'))),
            'time': text(cells[6]), 'margin': text(cells[7]),
            'passing': text(cells[8]), 'last_3f': text(cells[9]),
            'popularity': number(text(cells[11+offset])), 'bodyweight': text(cells[12+offset]),
            'trainer': re.sub(r'\([^)]*\)', '', trainer).strip(),
            'affiliation': affiliation[1].strip() if affiliation else '',
            'odds': None, 'earnings': None,
        })
        normalize_result_status(rows[-1])
    if not rows:
        raise ValueError('JBIS result contains no entrants: ' + url)
    return {'id': race_identity(url), 'date': '-'.join(date.groups()) if date else '',
            'name': name, 'grade': grade, 'number': int(race_number[1]) if race_number else int(race_identity(url).split('-')[-1]),
            'heading': heading, 'conditions': conditions,
            'distance': int(distance[2]) if distance else None,
            'surface': distance[1] if distance else '',
            'weather': weather[1] if weather else '', 'condition': condition[1] if condition else '',
            'source_url': url.replace('www.jbis.or.jp','www.jbis.jp') if english else url,
            'source_language': 'en' if english else 'ja', 'published_prizes':published_prizes(soup,url.replace('www.jbis.or.jp','www.jbis.jp') if english else url), 'entrants': rows}


def bilingual_result_people(english, japanese):
    """Match person spellings through the same registered horse and result row."""
    if english.get('source_language') != 'en' or japanese.get('source_language') != 'ja':
        raise ValueError('JBIS person names require English and Japanese result editions')
    if any(not english.get(field) or english[field] != japanese.get(field)
           for field in ['id', 'date', 'distance']):
        raise ValueError('JBIS result editions refer to different races')
    def indexed(result):
        rows = {}
        for row in result['entrants']:
            identity = horse_identity(row.get('horse', {}).get('url', ''))
            key = (identity, row.get('number'))
            if not identity or key[1] is None or key in rows:
                raise ValueError('JBIS result edition has an ambiguous entrant identity')
            rows[key] = row
        return rows
    left, right = indexed(english), indexed(japanese)
    if not left or left.keys() != right.keys():
        raise ValueError('JBIS result editions have different fields')
    people = []
    for key, original in left.items():
        translated = right[key]
        unknown_status = (original.get('place') in ['', '**', '--', '-']
                          and translated.get('place') in ['取消', '除外', '中止', '失格']
                          and not re.search(r'\d', str(original.get('time', ''))))
        if (original.get('place') != translated.get('place') and not unknown_status
                or any(original.get(field) != translated.get(field) for field in ['weight', 'time'])):
            raise ValueError('JBIS result editions disagree on an entrant result')
        for role in ['jockey', 'trainer']:
            raw = original.get(role, {}) if role == 'jockey' else original.get(role, '')
            local = translated.get(role, {}) if role == 'jockey' else translated.get(role, '')
            en = person_name(raw.get('name', '') if isinstance(raw, dict) else raw)
            ja = person_name(local.get('name', '') if isinstance(local, dict) else local)
            if (re.fullmatch(r'[A-Za-z .\u2019\'-]+', en) and re.search(r'[\u3400-\u9fff]', ja)
                    and re.fullmatch(r'[\u3400-\u9fff々〆ヶケノ\s]+', ja)):
                entry = {'en': en, 'ja': re.sub(r'\s+', '', ja), 'role': role,
                         'horse_id': key[0], 'number': key[1]}
                if entry not in people:
                    people.append(entry)
    return people


def wikipedia_english_person(page, expected_names):
    """Read full dates and a portrait from an explicitly named racing biography."""
    from datetime import date, datetime
    from urllib.parse import quote
    from pipelines.racing_pipeline.hkjc import person_key
    from pipelines.horses_pipeline.text import extract_template, split_top_level, strip_markup
    title = page.get('title', '')
    short = re.sub(r'\s*\((?:jockey|horse trainer|racehorse trainer|horse racing)\)$', '', title)
    names = {key for name in expected_names if name and (key := person_key(name))}
    if person_key(short) not in names:
        raise ValueError('English biography title conflicts with the racing person')
    content = (page.get('revisions') or [{}])[0].get('slots', {}).get('main', {}).get('content', '')
    cleaned = re.sub(r'<ref\b[^>]*/>|<ref\b[^>]*>.*?</ref\s*>|<!--.*?-->', '', content, flags=re.I | re.S)
    template_name = re.search(r'\{\{\s*(Infobox horseracing personality)\b', cleaned, re.I)
    template = extract_template(cleaned[template_name.start():], template_name[0][2:]) if template_name else ''
    fields = {}
    if template:
        for part in split_top_level(template[2:-2])[1:]:
            key, separator, value = part.partition('=')
            if separator: fields[key.strip()] = value.strip()
    else:
        lead = re.search(r"'''\s*([^']+?)\s*'''\s*\(born\s+([^\n)]+)\)\s+(?:is|was)\s+([^\n]+)", cleaned)
        if not lead or person_key(strip_markup(lead[1])) not in names:
            raise ValueError('English named racing biography lead is missing')
        born = strip_markup(lead[2])
        dated = re.match(r'(?:\d{1,2}\s+[A-Za-z]+\s+\d{4}|[A-Za-z]+\s+\d{1,2},\s+\d{4})(?=\s|,|$)', born)
        if not dated: raise ValueError('English biography lead full birth date is missing')
        fields = {'name': strip_markup(lead[1]), 'occupation': strip_markup(lead[3]), 'birth_date': dated[0],
                  'birth_place': re.sub(r'^[,\s]*(?:in\s+)?', '', born[dated.end():])}
    name = strip_markup(fields.get('name', '')) or short
    if person_key(name) not in names:
        raise ValueError('English biography infobox name conflicts with the racing person')
    occupation = strip_markup(fields.get('occupation', ''))
    roles = [role for label, role in [('jockey', 'jockey'), ('trainer', 'trainer')] if re.search(r'\b'+label+r'\b', occupation, re.I)]
    if not roles: raise ValueError('English racing biography does not identify a jockey or trainer')
    def day(raw):
        dated = re.search(r'\{\{\s*(?:birth date(?: and age)?|death date(?: and age)?)\s*\|([^{}]+)\}\}', raw, re.I)
        if dated:
            parts = [part.strip() for part in dated[1].split('|') if '=' not in part]
            try: return date(*map(int, parts[:3])).isoformat() if len(parts) >= 3 else ''
            except ValueError: return ''
        value = strip_markup(raw)
        for pattern in ['%d %B %Y', '%B %d, %Y', '%d %b %Y']:
            try: return datetime.strptime(value, pattern).date().isoformat()
            except ValueError: pass
        return ''
    birthday = day(fields.get('birth_date', ''))
    if not birthday: raise ValueError('English racing biography full birth date is missing')
    image = fields.get('image', '')
    file = re.search(r'\[\[(?:File|Image):([^|\]]+)', image, re.I)
    image_file = file[1].strip() if file else re.sub(r'^(?:File|Image):\s*', '', image, flags=re.I).strip()
    if not re.fullmatch(r'[^{}|<>]+\.(?:jpg|jpeg|png|webp)', image_file, re.I): image_file = ''
    return {'name': name, 'birthday': birthday, 'death': day(fields.get('death_date', '')),
            'birthplace': strip_markup(fields.get('birth_place', '')), 'identities': {role: {} for role in roles},
            'image_file': image_file, 'language': 'en', 'source': 'https://en.wikipedia.org/wiki/'+quote(title.replace(' ', '_'))}


def wikipedia_person(page, expected_name, aliases=()):
    """Read only a named racing professional's structured biographical fields."""
    from datetime import date
    from urllib.parse import quote
    from pipelines.horses_pipeline.text import extract_template, split_top_level, strip_markup
    title = page.get('title', '')
    names = {re.sub(r'\s+', '', name) for name in [expected_name, *aliases] if name}
    if re.sub(r'\s+', '', re.sub(r'\s*\((?:競馬|騎手|調教師)\)$', '', title)) not in names:
        raise ValueError('Biographical page title conflicts with the racing person')
    content = (page.get('revisions') or [{}])[0].get('slots', {}).get('main', {}).get('content', '')
    template = next((extract_template(content, name) for name in ['騎手', '調教師'] if extract_template(content, name)), '')
    template = re.sub(r'<ref\b[^>]*/>|<ref\b[^>]*>.*?</ref\s*>|<!--.*?-->', '', template, flags=re.I | re.S)
    fields = {}; roles = []
    if template:
        for part in split_top_level(template[2:-2])[1:]:
            key, separator, value = part.partition('=')
            if separator: fields[key.strip()] = value.strip()
    else:
        lead = re.sub(r'<ref\b[^>]*/>|<ref\b[^>]*>.*?</ref\s*>|<!--.*?-->', '', content, flags=re.I | re.S)
        lead = re.search(r"'''([^']+)'''\s*[（(]([^）)]+)[）)]\s*は[、,]?([^\n]+)", lead)
        if not lead or re.sub(r'\s+', '', strip_markup(lead[1])) not in names:
            raise ValueError('Named jockey or trainer biography is missing')
        roles = [role for label, role in [('騎手', 'jockey'), ('調教師', 'trainer')]
                 if re.search(r'\[\['+label+r'(?:\|[^\]]+)?\]\]', lead[3])]
        if not roles: raise ValueError('Named biography does not identify a jockey or trainer')
        lifetime = re.split(r'\s*[-–—－]\s*', strip_markup(lead[2]), maxsplit=1)
        born = re.findall(r'\d{4}年\s*\d+月\s*\d+日', lifetime[0])
        died = re.findall(r'\d{4}年\s*\d+月\s*\d+日', lifetime[1]) if len(lifetime) == 2 else []
        if len(born) != 1 or len(died) > 1: raise ValueError('Biographical lead full dates are missing or ambiguous')
        fields = {'名': lead[1], '生': born[0], '死': died[0] if died else ''}
    name = strip_markup(fields.get('名', ''))
    if re.sub(r'\s+', '', name) not in names:
        raise ValueError('Biographical infobox name conflicts with the racing person')
    def day(raw, death=False):
        dated = re.search(r'\{\{\s*(生年月日(?:と年齢)?|死亡年月日と没年齢)\s*\|([^{}]+)\}\}', raw)
        if dated:
            parts = [part.strip() for part in dated[2].split('|') if '=' not in part]
            values = parts[-3:] if death and dated[1] == '死亡年月日と没年齢' else parts[:3]
        else:
            matched = re.search(r'(\d{4})年\s*(\d+)月\s*(\d+)日', strip_markup(raw))
            values = matched.groups() if matched else []
        try: return date(*map(int, values)).isoformat() if len(values) == 3 else ''
        except ValueError: return ''
    birthday = day(fields.get('生', ''))
    if not birthday: raise ValueError('Biographical infobox full birth date is missing')
    roles = roles or (['jockey'] if template.startswith('{{騎手') else ['trainer'])
    if re.match(r'^\d{4}(?:年|$)', strip_markup(fields.get('調初', ''))): roles.append('trainer')
    identities = {}
    for role in dict.fromkeys(roles):
        prefix = '調' if role == 'trainer' and roles[0] == 'jockey' else ''
        identities[role] = {label: value for label, raw in [('初免許年', fields.get(prefix+'初', '')),
                              ('引退年月日', fields.get(prefix+'引', ''))]
                            if (value := re.match(r'^\d{4}(?:年(?:\d{1,2}月(?:\d{1,2}日)?)?)?', strip_markup(raw)))}
        identities[role] = {label: value[0]+('年' if re.fullmatch(r'\d{4}', value[0]) else '') for label, value in identities[role].items()}
    image = fields.get('画', '')
    file = re.search(r'\[\[(?:File|ファイル):([^|\]]+)', image, re.I)
    image_file = file[1].strip() if file else image.strip() if re.fullmatch(r'[^{}|<>]+\.(?:jpg|jpeg|png|webp)', image, re.I) else ''
    return {'name': name, 'birthday': birthday, 'death': day(fields.get('死', ''), True),
            'birthplace': strip_markup(fields.get('出', '')), 'identities': identities,
            'image_file': image_file, 'source': 'https://ja.wikipedia.org/wiki/'+quote(title.replace(' ', '_'))}


def parse_horse(html, url):
    soup = BeautifulSoup(html, 'html.parser')
    title = soup.select_one('main h1')
    if title is None:
        raise ValueError('JBIS horse title missing: ' + url)
    profile = {}
    for dl in soup.select('main dl.data-4-1'):
        for dt in dl.find_all('dt'):
            dd = dt.find_next_sibling('dd')
            if dd is not None:
                profile[text(dt)] = text(dd)
    pedigree = []
    segment = re.search(r'<h2[^>]*>血統情報.*?</h2>(.*?)<h2[^>]*>プロフィール', html, re.S)
    if segment:
        blood = BeautifulSoup(segment[1], 'html.parser')
        pedigree = [{'name': text(a), 'url': urljoin(BASE, a['href'])}
                    for a in blood.select('a[href^="/horse/"]')
                    if re.fullmatch(r'/horse/[0-9a-f]+/', a['href'])]
    profile_links = {}
    for dt in soup.select('main dl.data-4-1 dt'):
        dd = dt.find_next_sibling('dd')
        if dd and dd.select_one('a[href]'):
            profile_links[text(dt)] = link(dd, 'a[href]')
    if not profile:
        raise ValueError('JBIS horse profile missing: ' + url)
    return {'id': horse_identity(url), 'name': text(title), 'profile': profile,
            'pedigree': pedigree, 'profile_links': profile_links, 'source_url': url}
