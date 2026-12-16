"""Read linked careers and full graded results in the public Ahonoora archive."""
import re
import unicodedata
from copy import copy
from datetime import date as calendar_date
from pathlib import PurePosixPath
from urllib.parse import urljoin,urlparse,urlsplit
from bs4 import BeautifulSoup, SoupStrainer
from pipelines.racing_pipeline.sources import text,number
from pipelines.racing_pipeline.history import COURSES


def irish_search_profiles(payload, source, horse):
    if urlsplit(source).hostname != 'www.irishracing.com' or payload.get('function') != 'search' or payload.get('status') != 'OK':
        raise ValueError('Irish horse search did not return accepted results')
    matches = set()
    for group in payload.get('results', []):
        if group.get('type') != 'Horses': continue
        for row in group.get('matched', []):
            url = urljoin(source, row.get('href', ''))
            if (row.get('name', '').casefold() == horse.get('en', '').casefold()
                    and re.match(str(horse['born']) + r'\b', row.get('xtra', ''))
                    and urlsplit(url).hostname == 'www.irishracing.com'
                    and re.fullmatch(r'/horse/[^/]+/' + re.escape(str(row.get('id', ''))) + r'/?', urlsplit(url).path)):
                matches.add(url)
    return sorted(matches)


def irish_result_reference(url):
    parsed = urlsplit(url)
    match = re.fullmatch(r'/raceresults/([A-Za-z]{3})-(\d{1,2})(?:st|nd|rd|th)-([A-Za-z]{3})-(\d{4})/([^/]+)/(\d{4})/?', parsed.path)
    if parsed.hostname != 'www.irishracing.com' or not match:
        raise ValueError('Irish result link does not identify a dated race')
    months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec']
    if match[3] not in months: raise ValueError('Irish result month is invalid')
    day = calendar_date(int(match[4]), months.index(match[3])+1, int(match[2]))
    if day.strftime('%a') != match[1]: raise ValueError('Irish result weekday conflicts with its date')
    return day.isoformat(), match[5], match[6]


def irish_horse_links(html, url, horse, career):
    """Discover race links only after checking the named, dated horse and both parents."""
    soup = BeautifulSoup(html, 'lxml')
    heading = soup.select_one('.hinfohdr h1')
    english = lambda value: re.sub(r'[^a-z0-9]', '', re.sub(r'\s*\([A-Z]{2,3}\)\s*$', '', value).casefold())
    if urlsplit(url).hostname != 'www.irishracing.com' or not re.fullmatch(r'/horse/[^/]+/\d+/?', urlsplit(url).path):
        raise ValueError('Irish horse profile URL is invalid')
    if not heading or english(text(heading)) != english(horse.get('en', '')):
        raise ValueError('Irish horse profile name conflicts with the prototype')
    if not re.search(r'\b' + str(horse['born']) + r'\b', text(heading.parent)):
        raise ValueError('Irish horse birth year conflicts with the prototype')
    fields = {}
    for label in soup.select('.hinfolbl'):
        sibling = label.find_next_sibling('div')
        if sibling: fields[text(label)] = text(sibling)
    parents = career.get('parents', [])
    for index, field in enumerate(['Sire', 'Dam']):
        expected = re.search(r"[A-Za-z][A-Za-z\s'.-]*$", parents[index]['name']) if len(parents) == 2 else None
        if not expected or english(fields.get(field, '')) != english(expected[0]):
            raise ValueError('Irish horse parents conflict with the accepted career')
    links = set()
    for anchor in soup.select('a[href]'):
        source = urljoin(url, anchor['href'])
        if '/raceresults/' not in urlsplit(source).path: continue
        try: irish_result_reference(source)
        except ValueError: continue
        links.add(source)
    return sorted(links)


def irish_full_result(html, url, expected, horse):
    day, course, clock = irish_result_reference(url)
    soup = BeautifulSoup(html, 'lxml')
    english = lambda value: re.sub(r'[^a-z0-9]', '', re.sub(r'\s*\([A-Z]{2,3}\)\s*$', '', value).casefold())
    heading = text(soup.select_one('h1.race-title'))
    if day != expected['date'] or heading != course + ' Result' or english(course) != english(expected['course_english']):
        raise ValueError('Irish result date or course conflicts with the career')
    field_counts = {int(value) for value in re.findall(r'\b(\d+)\s+Ran\b', text(soup))}
    if field_counts != {int(expected['field'])}: raise ValueError('Irish result field count conflicts with the career')
    grades = {'G' + 'I' * int(value) for value in re.findall(r'\(Group ([123])\)', text(soup))}
    if expected.get('grade') and grades != {expected['grade']}:
        raise ValueError('Irish result grade conflicts with the career')
    entrants = []
    for row in soup.select('.runner-line'):
        place = re.fullmatch(r'(\d+)(?:st|nd|rd|th)', text(row.select_one('.sn')))
        runner = row.select_one('.runner')
        anchor = runner.select_one('a[href^="/horse/"]') if runner else None
        if not place or not anchor: raise ValueError('Irish finishing order contains an unsupported result status')
        source = urljoin(url, anchor['href'])
        identity = re.fullmatch(r'/horse/[^/]+/(\d+)/?', urlsplit(source).path)
        if not identity or urlsplit(source).hostname != 'www.irishracing.com': raise ValueError('Irish entrant identity is missing')
        sire = runner.select_one('a[href^="/sire/"]')
        # Parent names occupy their own line before comments and result timelines.
        lineage = ' '.join(str(node) for node in sire.next_siblings).split('<p', 1)[0] if sire else ''
        dam = BeautifulSoup(lineage, 'lxml').get_text(' ', strip=True).removeprefix('-').strip()
        age = re.fullmatch(r'(\d+),\s*([a-z/]+)\s+([cfgmh])', text(runner.find('strong')))
        sex = {'c':'牡','h':'牡','g':'セ','f':'牝','m':'牝'}.get(age[3], '') if age else ''
        entrants.append({'place': place[1], 'number': None, 'frame': None,
            'horse': {'name': text(anchor), 'en': text(anchor), 'url': source}, 'source_horse_id': 'irishracing-' + identity[1],
            'jockey': {'name': text(row.select_one('.jockey')), 'url': ''}, 'trainer': text(row.select_one('.trainer')),
            'weight': None, 'time': '', 'margin': text(row.select_one('.extdist')), 'sex_age': sex + age[1] if age else '',
            'age_system': 'modern', 'earnings': None, 'popularity': None, 'odds': None,
            'sire': {'name': text(sire), 'url': ''} if sire else {}, 'dam': {'name': dam, 'url': ''} if dam else {}})
    if (len(entrants) != int(expected['field']) or len({row['source_horse_id'] for row in entrants}) != len(entrants)
            or sorted(int(row['place']) for row in entrants) != list(range(1, len(entrants)+1))):
        raise ValueError('Irish result does not contain the complete finishing order')
    own = [row for row in entrants if english(row['horse']['name']) == english(horse['en'])]
    if len(own) != 1 or own[0]['place'] != str(expected['place']): raise ValueError('Irish prototype placing conflicts with the career')
    own_age = re.search(r'\d+', own[0]['sex_age'])
    if not own_age or int(day[:4]) - int(own_age[0]) != horse['born']:
        raise ValueError('Irish prototype age conflicts with its registered birth year')
    parents = expected.get('parents', [])
    if len(parents) != 2 or any(english(own[0].get(field, {}).get('name', '')) != english(parent)
                               for field, parent in zip(['sire', 'dam'], parents)):
        raise ValueError('Irish prototype parents conflict with the accepted career')
    for field in ['number', 'weight', 'jockey', 'popularity']:
        if expected.get(field) is not None: own[0][field] = expected[field]
    if expected.get('time') and re.search(r'\d', expected['time']): own[0]['time'] = expected['time']
    own[0]['prototype_id'] = horse['id']; own[0]['horse']['url'] = horse.get('jbis', '')
    return {'id': 'irishracing-' + day.replace('-', '') + '-' + course.casefold() + '-' + clock,
        'date': day, 'name': expected['name'], 'course': expected['track'], 'number': None,
        'grade': expected.get('grade', ''), 'distance': expected['distance'], 'distance_text': expected.get('distance_text', ''), 'surface': expected['surface'],
        'condition': expected.get('condition', ''), 'field': len(entrants), 'age_system': 'modern', 'entrants': entrants,
        'source_url': url, 'source_language': 'en', 'source_label': 'irishracing · 历史全场名单',
        'earnings_currency': 'GBP', 'earnings_unit': 1,
        'additional_sources': [{'label': '生涯赛历', 'url': expected['source_url']}]}


def table_with(soup,label):
    for table in soup.select('table'):
        first=table.find('tr')
        if first and first.find_parent('table') is not table:continue
        cells=[text(cell) for cell in first.find_all(['th','td'],recursive=False)] if first else []
        if label in cells:return table,cells
    raise ValueError('Public archive table missing: '+label)


def archive_entrant_profile(raw, expected_name, indexed_year, race, entrant):
    """Match a full horse profile through its explicitly recorded participation."""
    from pipelines.racing_pipeline.sources import pedigree_name
    raw_name = str(raw.get('name', '')).strip()
    suffix = r'\s*[（(]\s*(?:地方名|繁殖名)[^（）()]*[）)]\s*$'
    original_main_name = re.sub(suffix, '', raw_name).strip()
    raw_main_name = re.sub(suffix, '', unicodedata.normalize('NFKC', raw_name)).strip()
    spellings = [name for title in [original_main_name, raw_main_name]
                 for name in re.findall(r"[A-Za-z][A-Za-z\s'.-]*|[\u3040-\u30ff\u3400-\u9fff]+", title)]
    expected_pedigree_name = pedigree_name(expected_name)
    japanese = lambda value: bool(re.search(r'[\u3040-\u30ff\u3400-\u9fff]', value))
    direct_translation = (bool(raw.get('source_url'))
                          and entrant.get('horse', {}).get('url') == raw['source_url']
                          and japanese(raw_main_name) != japanese(expected_name)
                          and not re.search(r'[A-Za-z]', raw_main_name if japanese(raw_main_name) else expected_name)
                          and bool(re.fullmatch(r"[A-Za-z][A-Za-z\s'.-]*", expected_name if japanese(raw_main_name) else raw_main_name)))
    if not expected_pedigree_name or (expected_pedigree_name not in {pedigree_name(raw_name), pedigree_name(raw_main_name)}
                                      and expected_pedigree_name not in {pedigree_name(name) for name in spellings}
                                      and not direct_translation):
        raise ValueError('Archive entrant name conflicts with the result')
    fields = raw.get('profile', {})
    birthday = raw.get('birthday', '')
    if birthday:
        birthday = calendar_date.fromisoformat(birthday).isoformat()
        born = int(birthday[:4])
    else:
        year = re.fullmatch(r'(\d{4})\s*年?', unicodedata.normalize('NFKC', fields.get('生年月日', '')).strip())
        if not year or not raw.get('source_url') or entrant.get('horse', {}).get('url') != raw['source_url']:
            raise ValueError('Archive entrant birthday is missing')
        born = int(year[1])
    if born != int(indexed_year) or (birthday >= race['date'] if birthday else born >= int(race['date'][:4])):
        raise ValueError('Archive entrant birthday conflicts with the indexed identity')
    parents = [parent.get('name', '') for parent in raw.get('parents', [])]
    if len(parents) != 2 or not all(re.search(r'[A-Za-z\u3040-\u9fff]', name) and name.casefold() not in ['unknown', '不明', '不詳'] for name in parents):
        raise ValueError('Archive entrant parent pair is missing')
    def venue(value):
        value = re.sub(r'^(?:英|愛|仏|独|伊|米|加|豪|新|香港|UAE|沙)・', '', value)
        if value == 'シャンティイ': value = 'シャンティ'
        return pedigree_name(value)
    def same_field(row):
        expected = race.get('field')
        if not expected or not row.get('field'): return False
        if row['field'] == expected: return True
        if not race.get('source_url') or row.get('source_url') != race['source_url']:
            return False
        entrants = race.get('entrants', [])
        nonstarters = sum(entrant.get('place') in ('取消', '除外', '競走除外', '出走取消') for entrant in entrants)
        return nonstarters > 0 and row['field'] == len(entrants) and len(entrants)-nonstarters == expected
    def same_distance(row):
        distance, expected = row.get('distance'), race.get('distance')
        if not distance or not expected: return False
        if distance == expected: return True
        # Some careers describe a metric race in rounded furlongs. Only accept
        # that notation when the career links to this exact full result page.
        return (bool(race.get('source_url')) and row.get('source_url') == race['source_url']
                and bool(re.fullmatch(r'\d+(?:\.\d+)? 弗隆', row.get('distance_text', '')))
                and expected % 100 == 0 and round(distance / 100) * 100 == expected)
    matches = [row for row in raw.get('records', []) if row['date'] == race['date']
               and venue(row['track']) == venue(race.get('course', ''))
               and same_distance(row)
               and same_field(row)
               and str(row['place']) == str(entrant['place'])
               and (birthday or (race.get('source_url') and row.get('source_url') == race['source_url']))]
    if len(matches) != 1:
        raise ValueError('Archive entrant has no unique matching dated result')
    profile = {'生年月日': birthday} if birthday else {}
    for field, source in [('性別', '性別'), ('毛色', '毛色'), ('産地', '生産地')]:
        if fields.get(source): profile[field] = fields[source]
    english_name = expected_name if not re.search(r'[\u3040-\u30ff\u3400-\u9fff]', expected_name) else ''
    return {'name': expected_name, 'en': english_name, 'born': born,
            'profile': profile, 'parents': parents, 'source_url': raw['source_url']}


def english_horse_profile(html, url, expected_names, race_year):
    soup = BeautifulSoup(html, 'lxml')
    for reference in soup.select('sup.reference'): reference.decompose()
    name = re.sub(r'\s*\(horse\)$', '', text(soup.find('h1'))).strip()
    normalize = lambda value: re.sub(r'[^a-z0-9]', '', value.casefold())
    if not name or normalize(name) not in {normalize(value) for value in expected_names}:
        raise ValueError('English horse profile name conflicts with its result link')
    table = soup.select_one('table.infobox')
    fields = {text(row.find('th')): row.find('td') for row in table.select('tr') if row.find('th') and row.find('td')} if table else {}
    foaled = fields.get('Foaled')
    raw_birthday = text(foaled)
    iso = text(foaled.select_one('.bday')) if foaled else ''
    named = re.search(r'(\d{1,2})\s+(January|February|March|April|May|June|July|August|September|October|November|December)\s+(\d{4})', raw_birthday)
    year = re.search(r'\b(\d{4})\b', raw_birthday)
    if re.fullmatch(r'\d{4}-\d{2}-\d{2}', iso): birthday = calendar_date.fromisoformat(iso).isoformat()
    elif named:
        months = ['January','February','March','April','May','June','July','August','September','October','November','December']
        birthday = calendar_date(int(named[3]), months.index(named[2])+1, int(named[1])).isoformat()
    elif year: birthday = year[1]
    else: raise ValueError('English horse birth year is missing')
    if int(birthday[:4]) >= race_year: raise ValueError('English horse birth year conflicts with its race')
    profile = {'生年月日': birthday}
    sex = {'Gelding':'セン','Stallion':'牡','Horse':'牡','Colt':'牡','Mare':'牝','Filly':'牝'}.get(text(fields.get('Sex')))
    colour = {'Chestnut':'栗毛','Bay':'鹿毛','Grey':'芦毛','Gray':'芦毛','Black':'黑毛','Brown':'褐毛','Bay or Brown':'鹿毛或褐毛','Dark Bay':'深鹿毛'}.get(text(fields.get('Colour')))
    country = {'New Zealand':'新西兰','Australia':'澳大利亚','United States':'美国','United Kingdom':'英国','Ireland':'爱尔兰',
               'France':'法国','Japan':'日本','Germany':'德国','Canada':'加拿大','Argentina':'阿根廷','South Africa':'南非'}.get(text(fields.get('Country')))
    for field, value in [('性別',sex),('毛色',colour),('産地',country)]:
        if value: profile[field] = value
    parents = [re.sub(r'\s*\([A-Za-z]{2,3}\)$', '', text(fields.get(field))).strip() for field in ['Sire','Dam']]
    return {'name': name, 'en': name, 'born': int(birthday[:4]), 'profile': profile, 'parents': parents, 'source_url': url}


def english_result_table(html, url, expected, horse):
    """Join a published full finishing order to an already verified career entry."""
    soup = BeautifulSoup(html, 'lxml')
    for reference in soup.select('sup.reference'): reference.decompose()
    body = re.sub(r'[^a-z0-9]', '', text(soup).casefold())
    title = re.sub(r'[^a-z0-9]', '', expected['english_name'].casefold())
    if not title or title not in body or expected['date'][:4] not in body:
        raise ValueError('English full result does not identify the career edition')
    aliases = {'Pos.': 'Place', 'Horse (bred)': 'Horse', 'Trainer (Country)': 'Trainer', 'Marg.': 'Margin'}
    candidates = []
    for candidate in soup.select('table'):
        first = candidate.find('tr')
        columns = [aliases.get(text(cell), text(cell)) for cell in first.find_all(['th', 'td'], recursive=False)] if first else []
        if all(field in columns for field in ['Place', 'Horse', 'Jockey', 'Trainer']):
            candidates.append((candidate, columns))
    if len(candidates) != 1:
        raise ValueError('English finishing order columns are missing')
    table, headers = candidates[0]
    dated = []
    for row in soup.select('table.infobox tr'):
        if text(row.find('th')) == 'Date': dated.append(text(row.find('td')))
    if dated:
        day = calendar_date.fromisoformat(expected['date'])
        if len(dated) != 1 or dated[0] != day.strftime('%d %B %Y').lstrip('0'):
            raise ValueError('English full result date conflicts with the career')
    race_id = 'wikipedia-'+re.sub(r'[^a-z0-9]+', '-', urlparse(url).path.removeprefix('/wiki/').casefold()).strip('-')+'-'+expected['date'].replace('-', '')
    entrants = []
    for row in table.find_all('tr')[1:]:
        cells = row.find_all(['td', 'th'], recursive=False)
        if len(cells) != len(headers): continue
        fields = dict(zip(headers, cells))
        place = text(fields['Place'])
        name = re.sub(r'\s*\([A-Z]{2,3}\)$', '', text(fields['Horse'])).strip()
        if not place.isdigit() or not name: continue
        anchor = fields['Horse'].find('a', href=True)
        horse_url = urljoin(url, anchor['href']) if anchor else ''
        odds = re.fullmatch(r'(\d+)\s*/\s*(\d+)(?:\s+fav)?', text(fields.get('Odds')))
        trainer = text(fields['Trainer'])
        trainer_country = re.search(r'\s*\(([A-Z]{2,3})\)$', trainer)
        if trainer_country: trainer = trainer[:trainer_country.start()].strip()
        entrants.append({'place': place, 'number': None, 'frame': None, 'horse': {'name': name, 'url': horse_url},
            'source_horse_id': race_id+'-entrant-'+place, 'jockey': {'name': re.sub(r'\s*\(a\)$', '', text(fields['Jockey'])), 'url': ''},
            'trainer': trainer, 'trainer_country': trainer_country[1] if trainer_country else '',
            'weight': number(text(fields.get('Weight'))), 'time': '', 'margin': text(fields.get('Margin')),
            'sex_age': '', 'earnings': None, 'popularity': None,
            'odds': int(odds[1])/int(odds[2]) if odds and int(odds[2]) else None,
            'odds_format': 'fractional' if odds and int(odds[2]) else '',
            'odds_fractional': odds[1]+'/'+odds[2] if odds and int(odds[2]) else '',
            'sire': {}, 'dam': {}})
        if name.casefold() == horse['en'].casefold() and fields.get('Age'):
            if number(text(fields['Age'])) != int(expected['date'][:4]) - int(horse['born']):
                raise ValueError('English entrant age conflicts with the registered birth year')
    if len(entrants) != int(expected['field']) or sorted(int(row['place']) for row in entrants) != list(range(1, len(entrants)+1)):
        raise ValueError('English finishing order does not match the complete career field')
    own = [row for row in entrants if re.sub(r'[^a-z0-9]', '', row['horse']['name'].casefold()) == re.sub(r'[^a-z0-9]', '', horse['en'].casefold())]
    if (len(own) != 1 or own[0]['place'] != str(expected['place'])
            or 'Weight' in headers and own[0]['weight'] != expected.get('weight')):
        raise ValueError('English entrant name, placing or carried weight conflicts with the career')
    own[0]['prototype_id'] = horse['id']; own[0]['horse']['url'] = horse.get('jbis', '')
    own[0]['career_source'] = expected['source_url']
    if own[0]['weight'] is None: own[0]['weight'] = expected.get('weight')
    own[0]['time'] = expected.get('time', '')
    own[0]['popularity'] = expected.get('popularity')
    return {'id': race_id, 'date': expected['date'], 'name': expected['name'], 'en': expected['english_name'],
            'course': expected['track'], 'number': None, 'grade': expected.get('grade', ''), 'surface': expected['surface'],
            'distance': expected['distance'], 'field': len(entrants), 'age_system': 'modern', 'entrants': entrants,
            'condition': expected.get('condition', ''),
            'source_url': url, 'source_language': 'en', 'source_label': '维基百科 · 历史全场名单',
            'additional_sources': [{'label': '生涯赛历', 'url': expected['source_url']}]}

def english_race_key(value):
    value = unicodedata.normalize('NFKC', str(value or '')).casefold()
    value = re.sub(r'\bstakes\b', 's', value)
    value = re.sub(r'\bhandicap\b', 'h', value)
    return re.sub(r'[^a-z0-9]', '', value)


def annual_finishing_orders(html, url):
    soup = BeautifulSoup(html, 'lxml')
    heading = re.search(r'All Starters\s*\((\d{4})\)', text(soup.find('h1')))
    if not heading: raise ValueError('Annual finishing order year is missing')
    year = int(heading[1]); orders = []
    for table in soup.select('table'):
        if [text(cell) for cell in table.select('th')] != ['Finish', 'Name']: continue
        title = re.fullmatch(r'(\d{4})\s*-\s*(.+)', text(table.find_previous('p')))
        if not title or int(title[1]) != year: raise ValueError('Annual race heading conflicts with its season')
        cells = [cell for cell in table.select('td') if cell.find_parent('table') is table]
        if len(cells) % 2: raise ValueError('Annual finishing order columns are incomplete')
        rows = []
        for index in range(0, len(cells), 2):
            anchor = cells[index+1].find('a', href=True)
            rows.append({'place': text(cells[index]), 'name': text(cells[index+1]),
                         'url': urljoin(url, anchor['href']) if anchor else ''})
        orders.append({'year': year, 'name': title[2], 'rows': rows, 'source': url})
    if not orders: raise ValueError('Annual finishing order tables are missing')
    return orders


def annual_horse_profile(html, url, expected_names, race_year):
    soup = BeautifulSoup(html, 'lxml')
    fragment = urlsplit(url).fragment
    anchor = soup.find('a', attrs={'name': fragment}) if fragment else None
    heading = anchor.find_parent('h3') if anchor else None
    normalize = lambda name: re.sub(r'[^a-z0-9]', '', re.sub(r'\s*\([A-Za-z]{2,3}\)$', '', name).casefold())
    if not heading or normalize(text(anchor)) not in {normalize(name) for name in expected_names}:
        raise ValueError('Annual horse profile anchor does not identify the entrant')
    year = re.fullmatch(r'\s*(\d{4})\s*', text(heading).removeprefix(text(anchor)))
    if not year or int(year[1]) >= race_year:
        raise ValueError('Annual horse profile birth year conflicts with its race')
    english = next(name for name in expected_names if normalize(name) == normalize(text(anchor)))
    english = re.sub(r'\s*\([A-Za-z]{2,3}\)$', '', english)
    return {'name': text(anchor), 'en': english, 'born': int(year[1]),
            'profile': {'生年月日': year[1]}, 'parents': [], 'source_url': url}


def ranked_post_order(html, url, expected_title, race_date, english_name):
    """Read an explicitly ranked finishing list from one dated archive post."""
    soup = BeautifulSoup(html, 'lxml')
    normalize = lambda value: re.sub(r'\s+', ' ', unicodedata.normalize('NFKC', value)).strip()
    posts = [post for post in soup.select('.post')
             if normalize(text(post.select_one('.post-title'))) == normalize(expected_title)]
    if not expected_title or len(posts) != 1:
        raise ValueError('Ranked result post title is missing or ambiguous')
    post = posts[0]
    canonical = post.select_one('meta[itemprop="url"][content]')
    published = post.select_one('abbr.published[title]')
    if not canonical or canonical['content'] != url or not published:
        raise ValueError('Ranked result post identity or publication date is missing')
    day = calendar_date.fromisoformat(race_date)
    reported = calendar_date.fromisoformat(published['title'][:10])
    if not 0 <= (reported - day).days <= 7:
        raise ValueError('Ranked result post publication conflicts with the race date')
    body = post.select_one('.post-body')
    rows = []
    for line in body.get_text('\n', strip=True).splitlines() if body else []:
        match = re.fullmatch(r'(\d+)(?:º|°|st|nd|rd|th|[.)])\s+([A-Za-z][A-Za-z .\x27’()-]*)', line.strip())
        if match: rows.append({'place': match[1], 'name': match[2].strip(), 'url': ''})
    slug = re.sub(r'[^a-z0-9]+', '-', urlsplit(url).path.rsplit('/', 1)[-1].removesuffix('.html').casefold()).strip('-')
    return {'id': 'post-'+day.strftime('%Y%m%d')+'-'+slug, 'year': day.year,
            'name': english_name, 'rows': rows, 'source': url,
            'source_label': '赛马影像档案 · 全场名次', 'source_language': 'es'}


def annual_order_result(order, expected, horse):
    if calendar_date.fromisoformat(expected['date']).year != order['year'] or not expected.get('distance') or not expected.get('track') or not expected.get('source_url'):
        raise ValueError('Annual finishing order lacks a matching dated career')
    if not expected.get('english_name') or english_race_key(expected['english_name']) != english_race_key(order['name']):
        raise ValueError('Annual race title conflicts with the career edition')
    normalize = lambda name: re.sub(r'[^a-z0-9]', '', re.sub(r'\s*\([A-Za-z]{2,3}\)$', '', name).casefold())
    race_id = order.get('id') or 'phalaris-'+str(order['year'])+'-'+re.sub(r'[^a-z0-9]+', '-', order['name'].casefold()).strip('-')
    entrants = []; names = set()
    statuses = {'DNF': '中止', 'DQ': '失格', 'DSQ': '失格', 'SCR': '取消'}
    for row in order['rows']:
        place = row['place']; name = normalize(row['name'])
        if not (place.isdigit() or place in statuses) or not name or name in names:
            raise ValueError('Annual finishing order has an ambiguous placing or horse')
        names.add(name)
        entrants.append({'place': statuses.get(place, place), 'number': None, 'frame': None,
            'horse': {'name': row['name'], 'url': row['url']}, 'source_horse_id': race_id+'-horse-'+name,
            'jockey': {}, 'trainer': '', 'weight': None, 'time': '', 'margin': '', 'sex_age': '',
            'earnings': None, 'popularity': None, 'odds': None, 'sire': {}, 'dam': {}})
    starters = [row for row in entrants if row['place'] != '取消']
    finishes = [int(row['place']) for row in starters if row['place'].isdigit()]
    if len(starters) != int(expected.get('field') or 0) or sorted(finishes) != list(range(1, len(finishes)+1)):
        raise ValueError('Annual finishing order does not match the complete career field')
    own = [row for row in entrants if normalize(row['horse']['name']) == normalize(horse['en'])]
    if len(own) != 1 or own[0]['place'] != str(expected['place']):
        raise ValueError('Annual entrant name or placing conflicts with the career')
    own[0]['prototype_id'] = horse['id']; own[0]['horse']['url'] = horse.get('jbis', '')
    own[0]['career_source'] = expected['source_url']
    for field in ['time', 'popularity', 'weight']:
        if expected.get(field) is not None and not (field == 'time' and re.fullmatch(r'[\s―—‐–-]+', str(expected[field]))):
            own[0][field] = expected[field]
    jockey = expected.get('jockey')
    if jockey: own[0]['jockey'] = jockey if isinstance(jockey, dict) else {'name': jockey, 'url': ''}
    return {'id': race_id, 'date': expected['date'], 'name': expected['name'], 'en': order['name'],
            'course': expected['track'], 'number': None, 'grade': expected.get('grade', ''), 'surface': expected.get('surface', ''),
            'distance': expected['distance'], 'distance_text': expected.get('distance_text', ''),
            'field': len(starters), 'age_system': 'modern', 'entrants': entrants,
            'condition': expected.get('condition', ''), 'source_url': order['source'], 'source_language': order.get('source_language', 'en'),
            'source_label': order.get('source_label', 'Phalaris Project · 历史全场名单'),
            'additional_sources': [{'label': '生涯赛历', 'url': expected['source_url']}]}


def newspaper_report_result(html, url, expected_title, expected, horse):
    """Read a dated newspaper report with an explicit complete finishing order."""
    from fractions import Fraction
    soup = BeautifulSoup(html, 'lxml')
    parsed = urlsplit(url)
    published = soup.select_one('meta[property="article:published_time"][content]')
    canonical = soup.select_one('link[rel="canonical"][href]')
    archive_date = re.fullmatch(r'/archives/la-xpm-(\d{4}-\d{2}-\d{2})-[^/]+-story\.html', parsed.path)
    if (parsed.hostname != 'www.latimes.com' or not archive_date or not published or not canonical
            or canonical['href'] != url or text(soup.find('h1')) != expected_title):
        raise ValueError('Newspaper report identity, headline or publication is missing')
    day = calendar_date.fromisoformat(expected['date'])
    reported = calendar_date.fromisoformat(published['content'][:10])
    if archive_date[1] != reported.isoformat() or (reported - day).days != 1:
        raise ValueError('Newspaper report does not follow the dated career start')
    body = soup.select_one('article [data-element="story-body"]')
    paragraphs = [text(p) for p in body.select('p')] if body else []
    name = r"[A-Z][A-Za-z’'.]*(?:[ -][A-Z][A-Za-z’'.]*)*"
    course = expected.get('course_english', '')
    race_name = expected.get('english_name', '')
    if not course or not race_name: raise ValueError('Newspaper race or course identity is missing')
    intro = [match for p in paragraphs if (match := re.search(
        rf'\b({name}) (?:fought|held) off (?:favored )?({name}) .*?\bto win the \$[\d,]+ '
        rf'{re.escape(race_name)} by (a head|a neck|a nose) {day.strftime("%A")} at {re.escape(course)}\.', p))]
    finish = [match for p in paragraphs if (match := re.fullmatch(
        rf'({name}), .*?was .*? ahead of ({name}), who .*?better than ({name})\. '
        r'(.+?) completed the order of finish(?: after (.+?) (?:were|was) scratched)?\.', p))]
    if len(intro) != 1 or len(finish) != 1 or intro[0][2] != finish[0][1]:
        raise ValueError('Newspaper report has no unique, linked complete finishing order')
    winner = intro[0][1]
    performance = [match for p in paragraphs if (match := re.search(
        rf'\b{re.escape(winner)}, .*?\bcovered the (\d+(?: \d+/\d+)?|\d+/\d+) miles on (turf|dirt) '
        rf'in (\d+:\d{{2}}(?:\.\d+)?) in his first collaboration with ({name})\.$', p))]
    if len(performance) != 1: raise ValueError('Newspaper winner distance, surface or timing is missing')
    detail = performance[0]
    distance = float(sum(Fraction(part) for part in detail[1].split())) * 1609.344
    if abs(distance - float(expected.get('distance') or 0)) > 0.01 or expected.get('surface') != {'turf':'芝','dirt':'ダート'}[detail[2]]:
        raise ValueError('Newspaper distance or surface conflicts with the career')
    def names(raw):
        values = re.split(r',\s*(?:and\s+)?|\s+and\s+', raw)
        if not values or any(not re.fullmatch(name, value) for value in values):
            raise ValueError('Newspaper finishing list contains an unsupported name or status')
        return values
    ordered = [winner, finish[0][1], finish[0][2], finish[0][3], *names(finish[0][4])]
    rows = [{'place':str(index), 'name':value, 'url':''} for index, value in enumerate(ordered, 1)]
    if finish[0][5]: rows.extend({'place':'SCR', 'name':value, 'url':''} for value in names(finish[0][5]))
    slug = re.sub(r'[^a-z0-9]+', '-', race_name.casefold()).strip('-')
    order = {'id':'report-'+day.strftime('%Y%m%d')+'-'+slug, 'year':day.year, 'name':race_name,
             'rows':rows, 'source':url, 'source_label':'洛杉矶时报 · 同期全场名次'}
    race = annual_order_result(order, expected, horse)
    race['entrants'][0].update(time=detail[3], jockey={'name':detail[4], 'url':''})
    race['entrants'][1]['margin'] = {'a head':'头差','a neck':'颈差','a nose':'鼻差'}[intro[0][3]]
    return race


def distance_value(value):
    raw=unicodedata.normalize('NFKC',value).strip()
    match=re.fullmatch(r'(AW|[TDAJS芝ダ障])\s*(\d+(?:\.\d+)?)\s*([Ff])?(?:\s*(\d+)\s*[Yy])?',raw)
    if not match:return '',None,''
    surface={'T':'芝','D':'ダート','A':'オールウェザー','AW':'オールウェザー','J':'障','S':'障'}.get(match[1],match[1])
    if match[3]:
        distance=round(float(match[2])*201.168+int(match[4] or 0)*0.9144,3)
        label=match[2]+' 弗隆'+(' '+match[4]+' 码' if match[4] else '')
    else:distance=float(match[2]);label=''
    return surface,distance,label

def linked_archive_parents(html, source, expected):
    """Read links on the two first-generation cells of an already identified horse."""
    page = BeautifulSoup(html, 'lxml', parse_only=SoupStrainer('td', rowspan='8'))
    cells = page.select('td[rowspan="8"]')
    if len(cells) != 2 or len(expected.get('parents', [])) != 2:
        raise ValueError('No unique two-parent pedigree')
    result = []
    for cell, parent in zip(cells, expected['parents']):
        name = re.split(r'\d{4}', text(cell))[0].strip().lstrip('*')
        # Imported horses can have an asterisk before either language's name.
        if name.replace('*', '') != parent.replace('*', ''):
            raise ValueError('Parent names differ from the verified profile')
        anchor = cell.find('a', href=True)
        url = urljoin(source, anchor['href']) if anchor else ''
        year = re.search(r'\b(\d{4})\b', text(cell))
        born = int(year[1]) if year else None
        if (not anchor or text(anchor).strip().lstrip('*') != name or not born or born >= expected['born']
                or urlsplit(url).hostname not in ('ahonoora.com', 'www.ahonoora.com')
                or not re.fullmatch(r'/[\w-]+\.html', urlsplit(url).path) or urlsplit(source).path == urlsplit(url).path):
            result.append(None)
        else:
            result.append({'name':name, 'born':born, 'url':url})
    return result


def profile(html,url):
    soup=BeautifulSoup(html,'lxml')
    table,headers=table_with(soup,'馬名')
    facts={}
    silk_url=''
    for row in table.find_all('tr',recursive=False):
        cells=row.find_all(['th','td'],recursive=False)
        if len(cells)==2:facts[text(cells[0])]=text(cells[1])
        if len(cells)==2 and text(cells[0])=='勝負服':
            image=cells[1].find('img',src=True)
            if image:silk_url=urljoin(url,image['src'])
    date=re.search(r'(\d{4})\s*年?\s*[.,]\s*(\d+)\s*[.,]\s*(\d+)',facts.get('生年月日',''))
    birthday=f'{int(date[1])}-{int(date[2]):02}-{int(date[3]):02}' if date else ''
    parents=[]
    for pedigree in soup.select('table'):
        cells=pedigree.select('td[rowspan="8"]')
        if len(cells)!=2:continue
        for cell in cells:
            link=cell.find('a',href=True)
            parents.append({'name':re.split(r'\d{4}',text(cell))[0].strip().lstrip('*'),
                'url':urljoin(url,link['href']) if link else ''})
        break
    table,headers=table_with(soup,'年月日')
    records=[];year=None
    for row in table.find_all('tr',recursive=False)[1:]:
        cells=[]
        for cell in row.find_all(['th','td'],recursive=False):
            try: span=int(cell.get('colspan',1))
            except (TypeError,ValueError): span=1
            span=max(span,1)
            cells.extend([cell]+[None]*(span-1))
        if len(cells)!=len(headers):continue
        fields=dict(zip(headers,cells));raw=text(fields['年月日'])
        reported_year=re.match(r'^(\d{4})(?:年|\s*[.]\s*\d+\s*月)',raw)
        if reported_year:year=int(reported_year[1])
        date=re.fullmatch(r'(?:(\d{4})\s*[.,]\s*)?(\d+)\s*[.,]\s*(\d+)',raw)
        if not date:continue
        year=int(date[1]) if date[1] else year
        if not year:raise ValueError('Public career year missing')
        link=fields['レース名'].find('a',href=True)
        surface,distance,distance_text=distance_value(text(fields['距離']))
        records.append({'date':f'{year}-{int(date[2]):02}-{int(date[3]):02}',
            'name':text(fields['レース名']),'grade':text(fields.get('格')) if re.fullmatch(r'(?:G|Jpn)[IV]+',text(fields.get('格'))) else '',
            'conditions':text(fields.get('格')),
            'track':text(fields['競馬場']),'place':re.sub(r'着$','',text(fields['着順'])),
            'field':number(text(fields.get('頭数'))),'number':number(text(fields.get('枠順') or fields.get('馬番'))),
            'popularity':number(text(fields.get('人気'))),'jockey':{'name':text(fields.get('騎手')),'url':''},
            'weight':number(text(fields.get('斤量'))),'distance':distance,'distance_text':distance_text,
            'surface':surface,
            'condition':text(fields.get('馬場')),'time':text(fields.get('タイム')),
            'source_url':urljoin(url,link['href']) if link else url,'race_id':''})
    return {'name':facts.get('馬名',''),'birthday':birthday,'parents':parents,'profile':facts,'records':records,'source_url':url,'silk_url':silk_url}

def result(html,url,expected_field=None):
    soup=BeautifulSoup(html,'html5lib');table,headers=table_with(soup,'着順')
    metadata=unicodedata.normalize('NFKC',text(table.find_previous('table')))
    date=re.search(r'(\d{4})\s*[/.]\s*(\d+)\s*[/.]\s*(\d+)',metadata)
    if not date:raise ValueError('Public result date missing')
    day=f'{int(date[1])}-{int(date[2]):02}-{int(date[3]):02}'
    heading=table.find_previous('table').find('big')
    if heading:
        title=copy(heading)
        for small in title.select('small'):small.decompose()
        heading_text=unicodedata.normalize('NFKC',text(title)).strip(' ■')
    else:heading_text=''
    name=re.sub(r'^第\s*\d+回\s*','',(heading_text or metadata[:date.start()]).strip(' ■')).strip(' ■')
    if not name or name in ['優駿達の蹄跡']:raise ValueError('Public result name missing')
    grade=re.search(r'\(((?:J[・.-]?)?G[IV]+|Jpn[IV]+)\)',metadata)
    edition=re.search(r'第(\d+)回',metadata)
    distance=re.search(r'(芝|ダート|ダ|障害|オールウェザー)\s*(\d+)(?:m|メートル)',metadata)
    imperial=re.search(r'(芝|ダート|ダ|障害|オールウェザー)\s*(\d+(?:\.\d+)?)(?:f|ハロン)(?:\s*(\d+)y)?',metadata)
    course_no=next(((course,re.search(re.escape(course)+r'\s*(\d+)R',metadata)) for course in COURSES if re.search(re.escape(course)+r'\s*\d+R',metadata)),None)
    if course_no:
        course,match=course_no;race_no=int(match[1]);race_id=f'jbis-{day.replace("-","")}-{COURSES[course]}-{race_no:02}'
    else:
        # The archive URL identifies a foreign edition; no race number is inferred.
        course='';race_no=None;race_id='archive-'+PurePosixPath(urlparse(url).path).stem
        venue=re.search(r'([^\s■]+)競馬場',metadata)
        course=venue[1] if venue else ''
        if not course:
            venue=re.match(r'\s*([^\s]+?)\d+R(?:\s|$)',metadata[date.end():])
            course=venue[1] if venue else ''
        if not course:
            venue=re.match(r'\s*((?:UAE|香港|米|英|仏|独|沙|豪|新|加|愛)・[^\s]+)',metadata[date.end():])
            course=venue[1] if venue else ''
        if not course:raise ValueError('Public result venue missing')
    entrants=[]
    rows=[row for row in table.find_all('tr') if row.find_parent('table') is table]
    if '着順' in headers and '枠順' in headers:
        places=headers.index('着順');draws=headers.index('枠順')
        values=[[text(cell) for cell in row.find_all(['th','td'],recursive=False)] for row in rows[1:]]
        values=[cells for cells in values if len(cells)==len(headers)]
        if values and all(re.fullmatch(r'\d+番',cells[places]) and re.fullmatch(r'\d+着',cells[draws]) for cells in values):
            headers=headers.copy();headers[places],headers[draws]=headers[draws],headers[places]
    for index,row in enumerate(rows[1:]):
        cells=[]
        for cell in row.find_all(['th','td'],recursive=False):
            cells.extend([cell]+[None]*(int(cell.get('colspan',1))-1))
        if len(cells)!=len(headers):continue
        fields=dict(zip(headers,cells));horse=fields.get('馬名')
        if not horse or not text(horse):continue
        link=horse.find('a',href=True);horse_url=urljoin(url,link['href']) if link else ''
        timing=text(fields.get('タイム（着差）') or fields.get('タイム'))
        is_time=bool(re.fullmatch(r'R?\d+[:.]\d{2}[.]\d+',timing))
        entrants.append({'place':re.sub(r'着$','',text(fields.get('着順'))),
            'frame':number(text(fields.get('枠番') or fields.get('枠順'))),'number':number(text(fields.get('馬番'))),
            'horse':{'name':text(horse),'url':horse_url},
            'source_horse_id':'ahonoora-'+PurePosixPath(urlparse(horse_url).path).stem if horse_url else race_id+'-entrant-'+str(index+1),
            'sex_age':text(fields.get('性齢')),'age_system':'modern',
            'weight':number(text(fields.get('斤量'))),'jockey':{'name':text(fields.get('騎手')),'url':''},
            'trainer':text(fields.get('調教師')),'time':timing if is_time else '',
            'margin':text(fields.get('着差')) if fields.get('着差') else '' if is_time else timing,
            'popularity':number(text(fields.get('人気'))),'odds':None,'earnings':None,
            'bodyweight':'','passing':'','last_3f':'','sire':{},'dam':{}})
    if not entrants:raise ValueError('Public full result missing')
    field=re.search(r'\(\s*(\d+)\s*頭\s*\)',unicodedata.normalize('NFKC',text(soup)))
    started=sum(row['place'] not in ['取消','除外','競走除外','出走取消'] for row in entrants)
    accepted_counts = {started}
    if expected_field is None and started < len(entrants):
        accepted_counts.add(len(entrants))
    if (expected_field or field) and int(expected_field or field[1]) not in accepted_counts:
        raise ValueError('Public full result does not match the stated field size')
    announcements=re.sub(r'(\d+)着賞金\s*',r'\1着',metadata)
    headings=list(re.finditer(r'本賞金|付加賞|賞金',announcements))
    sections=[('published','公布赏金',announcements)] if not headings else [
        (*{'本賞金':('base','本赏金'),'付加賞':('additional','付加赏')}.get(heading[0],('published','公布赏金')),
         announcements[heading.end():headings[index+1].start() if index+1<len(headings) else len(announcements)])
        for index,heading in enumerate(headings)]
    schedules=[];rank_currencies={};currencies=set()
    for kind,title,section in sections:
        prizes={}
        for rank,amount,currency in re.findall(r'(\d+)着([\d,万億.]+)(USD|EUR|GBP|HKD|AUD|CAD|JPY|円)',section):
            parts=re.fullmatch(r'(?:(\d+(?:\.\d+)?)億)?(?:(\d+(?:\.\d+)?)万)?([\d.]*)',amount.replace(',',''))
            if not parts:continue
            value=float(parts[1] or 0)*100000000+float(parts[2] or 0)*10000+float(parts[3] or 0)
            currency='JPY' if currency=='円' else currency
            if rank in rank_currencies and rank_currencies[rank]!=currency:
                raise ValueError('Public result prize components use different currencies')
            rank_currencies[rank]=currency;currencies.add(currency)
            prizes[rank]=prizes.get(rank,0)+value
        if prizes:
            for currency in sorted({rank_currencies[rank] for rank in prizes}):
                schedules.append({'kind':kind,'title':title,'currency':currency,
                                  'unit':1,'amounts':[{'place':int(rank),'amount':value} for rank,value in prizes.items() if rank_currencies[rank]==currency],
                                  'source_url':url})
    return {'id':race_id,'name':re.sub(r'\s*\((?:(?:J[・.-]?)?G|Jpn)[IV]+\)\s*$','',name),
        'date':day,'course':course,'number':race_no,'edition':int(edition[1]) if edition else None,
        'grade':re.sub(r'^J[・.-]?G', 'J-G', grade[1]) if grade else '', 'surface':distance[1] if distance else imperial[1] if imperial else '',
        'distance':int(distance[2]) if distance else round(float(imperial[2])*201.168+int(imperial[3] or 0)*0.9144,3) if imperial else None,
        'distance_text':f'{imperial[2]} 弗隆'+(f' {imperial[3]} 码' if imperial[3] else '') if imperial else '',
        'conditions':'','weather':'','condition':(found[1] if (found:=re.search(r'\((?:左|右|直線)\)\s*(堅良|稍重|不良|良|重|速)(?:\s|$)',metadata)) else ''),
        'source_url':url,'source_language':'ja','entrants':entrants,'age_system':'modern',
        'field':started,'stated_field':int(field[1]) if field else None,'earnings_currency':next(iter(currencies)) if len(currencies)==1 else '',
        'earnings_unit':1, **({'published_prizes': schedules} if schedules else {})}
