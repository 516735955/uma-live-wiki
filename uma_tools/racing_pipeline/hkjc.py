"""Read Chinese names from the HKJC's bilingual overseas race declarations."""
import re
import unicodedata
import shutil
import subprocess
from io import BytesIO
from zipfile import ZipFile, BadZipFile
from xml.etree import ElementTree
from functools import lru_cache
from pathlib import Path
from tempfile import TemporaryDirectory
from datetime import date
from urllib.parse import urljoin, urlsplit, parse_qs
from bs4 import BeautifulSoup


def person_key(value):
    parts = value.split(',')
    if len(parts) == 2: value = ' '.join(reversed(parts))
    return re.sub(r'[^a-z]', '', ''.join(c for c in unicodedata.normalize('NFKD', value).casefold() if not unicodedata.combining(c)))


def jockey_links(html, source):
    return person_links(html, source, 'jockey')


def trainer_links(html, source):
    return person_links(html, source, 'trainer')


def person_links(html, source, role):
    soup = BeautifulSoup(html, 'lxml')
    links = {}
    heading = soup.select_one('.'+role+'_right tr b, .'+role+'_right tr strong')
    if heading and urlsplit(source).hostname == 'racing.hkjc.com': links[source] = heading.get_text(' ', strip=True)
    for anchor in soup.select('a[href]'):
        url = urljoin(source, anchor['href']); parsed = urlsplit(url)
        code = [value for key, values in parse_qs(parsed.query).items() if key.casefold() == role+'id' for value in values]
        if parsed.hostname == 'racing.hkjc.com' and parsed.path == '/zh-hk/local/information/'+role+'profile' and len(code) == 1:
            name = anchor.get_text(' ', strip=True)
            if name and name not in ['簡歷','今季']: links[url] = name
    return links


def jockey_profile(chinese_html, english_html, source, english_source, expected):
    return person_profile(chinese_html, english_html, source, english_source, expected, 'jockey')


def trainer_profile(chinese_html, english_html, source, english_source, expected):
    return person_profile(chinese_html, english_html, source, english_source, expected, 'trainer')


def person_profile(chinese_html, english_html, source, english_source, expected, role):
    def code(url):
        return [value for key, values in parse_qs(urlsplit(url).query).items() if key.casefold() == role+'id' for value in values]
    if any(urlsplit(url).hostname != 'racing.hkjc.com' for url in [source, english_source]) or len(code(source)) != 1 or code(source) != code(english_source):
        raise ValueError('HKJC bilingual person identities differ')
    if any(urlsplit(url).path != '/'+language+'/local/information/'+role+'profile' for language,url in [('zh-hk',source),('en-us',english_source)]):
        raise ValueError('HKJC person profile role or language differs')
    chinese = BeautifulSoup(chinese_html, 'lxml'); english = BeautifulSoup(english_html, 'lxml')
    body, english_body = chinese.select_one('.'+role+'_right'), english.select_one('.'+role+'_right')
    if not body or not english_body: raise ValueError('HKJC person biography is missing')
    name = body.select_one('tr b, tr strong'); english_name = english_body.select_one('tr b, tr strong')
    if not name or not english_name or person_key(english_name.get_text(' ', strip=True)) != person_key(expected):
        raise ValueError('HKJC full English person name does not match the established person')
    fields = {}
    for cell in body.select('td'):
        label = cell.find(['b','strong'])
        if not label: continue
        key = label.get_text(' ', strip=True).strip('：: ')
        if key == '簡介': key = '背景'
        if key == '成就': key = '重要成就'
        if key not in ['年齡','背景','重要成就','國際騎師錦標賽往績']: continue
        fields[key] = cell.get_text(' ', strip=True)[len(label.get_text(' ', strip=True)):].strip()
    age = re.fullmatch(r'(\d+)歲', fields.get('年齡',''))
    nationality = next((cell.find_next_sibling('td').get_text(' ', strip=True).lstrip(':： ').strip()
                        for cell in chinese.select('td') if cell.get_text(strip=True) == '國籍' and cell.find_next_sibling('td')), '')
    photos = [urljoin(source, image['src']) for image in chinese.select('.'+role+'_left img[src]')
              if urlsplit(urljoin(source,image['src'])).hostname == 'consvc.hkjc.com'
              and urlsplit(urljoin(source,image['src'])).path.casefold().endswith('/'+code(source)[0].casefold()+'.jpg')]
    if len(photos) != 1 or not fields.get('背景'): raise ValueError('HKJC named portrait or biography is missing')
    return {'name':name.get_text(' ', strip=True),'en':expected,'nationality':nationality,
            'age':int(age[1]) if age else None,'image':photos[0],'fields':fields,
            'source':source,'identity_source':english_source}


def jockey_standings(payload, source):
    """Read bilingual names and scored rows from the official championship book."""
    from racing_pipeline.race_terms import pdf_text
    results = []
    for page_number, page in enumerate(pdf_text(payload).split('\f'), 1):
        year = re.search(r"International (?:Jockeys|Riders)[’']?\s+Championship\s*-\s*(\d{4})\s+Results", page)
        if not year: continue
        lines = page.splitlines()
        header = next((i for i, line in enumerate(lines) if 'Card No.' in line), None)
        if header is None: raise ValueError('HKJC jockey table columns are missing')
        boundary = lines[header].index('Card No.')
        legs = lines[header].count('Card No.')
        if legs not in [3, 4]: raise ValueError('HKJC championship leg count changed')
        current = {'zh': [], 'english': []}
        def save():
            if not all(current.get(field) for field in ['zh','english','place']) or current.get('score') is None: return
            if len(' '.join(current['english']).split()) < 2: return
            results.append({'year': int(year[1]), 'name_key': person_key(''.join(current['english'])),
                'zh': ''.join(current['zh']), 'place': current['place'], 'tied': current.get('tied',False),
                'score': current['score'], 'source': source.split('#')[0]+'#page='+str(page_number)})
        for line in lines[header+1:]:
            label = line[:boundary].strip()
            chinese = ''.join(re.findall(r'[\u3400-\u9fff]+', label))
            if chinese and current.get('place'):
                save(); current = {'zh': [], 'english': []}
            if chinese: current['zh'].append(chinese)
            rank = re.match(r'^\s*(\d{1,2})(?:\s+(DH))?\s*(.*)$', label)
            if rank: current.update(place=int(rank[1]), tied=bool(rank[2])); label=rank[3]
            english = re.sub(r'[^A-Za-z .\x27-]', '', label).strip()
            if re.search('[A-Za-z]', english): current['english'].append(english)
            values = [int(value) for value in re.findall(r'\d+', line[boundary:])]
            if current.get('place') and len(values) == legs*3+1:
                if sum(values[2:-1:3]) != values[-1]: raise ValueError('HKJC championship total conflicts with leg scores')
                current['score'] = values[-1]
        save()
    if not results: raise ValueError('HKJC championship standings are missing')
    return results


@lru_cache(maxsize=8)
def read_word(source):
    """Extract a published DOC or DOCX without opening Word."""
    from horses_pipeline.transport import http_get
    try: payload = http_get(source, binary=True, timeout=30)
    except Exception as error: raise ValueError('HKJC declaration document could not be read') from error
    if payload.startswith(b'PK'):
        try:
            with ZipFile(BytesIO(payload)) as archive:
                document = ElementTree.fromstring(archive.read('word/document.xml'))
        except (BadZipFile, KeyError, ElementTree.ParseError) as error:
            raise ValueError('HKJC attachment is not a readable DOCX document') from error
        namespace = '{http://schemas.openxmlformats.org/wordprocessingml/2006/main}'
        parents = {child: parent for parent in document.iter() for child in parent}
        def cell_text(node):
            if node.tag == namespace+'tbl': return ''
            if node.tag == namespace+'t': return node.text or ''
            return ''.join(cell_text(child) for child in node)
        parts = []
        for node in document.iter():
            if node.tag == namespace+'tr':
                parts.append('\x07'.join(cell_text(cell).strip() for cell in node.findall(namespace+'tc'))+'\x07\x07')
            elif node.tag == namespace+'p':
                ancestor = parents.get(node)
                while ancestor is not None and ancestor.tag != namespace+'tbl': ancestor = parents.get(ancestor)
                if ancestor is None: parts.append(cell_text(node))
        return '\n'.join(parts)
    textutil, antiword = shutil.which('textutil'), shutil.which('antiword')
    if not textutil and not antiword:
        raise ValueError('DOC extraction requires textutil on macOS or antiword on Windows/Linux')
    if not payload.startswith(bytes.fromhex('d0cf11e0a1b11ae1')):
        raise ValueError('HKJC attachment is not a Word binary document')
    with TemporaryDirectory(prefix='racing-declaration-') as directory:
        path = Path(directory)/'declarations.doc'; path.write_bytes(payload)
        command = [textutil, '-convert', 'txt', '-format', 'doc', '-stdout', str(path)] if textutil else [antiword, '-m', 'UTF-8.txt', '-x', 'db', str(path)]
        try:
            result = subprocess.run(command, capture_output=True, timeout=30)
        except subprocess.SubprocessError as error:
            raise ValueError('HKJC declaration document conversion failed') from error
    if result.returncode: raise ValueError('HKJC declaration document conversion failed')
    if textutil:
        try: return result.stdout.decode('utf-8')
        except UnicodeDecodeError as error: raise ValueError('HKJC declaration document is not UTF-8') from error
    document = BeautifulSoup(result.stdout, 'xml'); parts = []
    for node in document.find_all(['row', 'para']):
        if node.name == 'row': parts.append('\x07'.join(entry.get_text(' ', strip=True) for entry in node.find_all('entry', recursive=False))+'\x07\x07')
        elif not node.find_parent('row'): parts.append(node.get_text(' ', strip=True))
    return '\n'.join(parts)


def declaration_people(headers, values):
    people = []
    for role, english, chinese in [('jockey', 'Jockey', '騎師'), ('trainer', 'Trainer', '練馬師')]:
        if english not in headers or chinese not in headers or len(values) != len(headers): continue
        name, label = values[headers.index(english)].strip(), values[headers.index(chinese)].strip()
        if not re.fullmatch(r"[A-Za-zÀ-ÖØ-öø-ÿ][A-Za-zÀ-ÖØ-öø-ÿ'’.-]{1,}(?:\s+[A-Za-zÀ-ÖØ-öø-ÿ'’.-]+)+", name): continue
        if len(re.sub(r"[^A-Za-zÀ-ÖØ-öø-ÿ]", '', name.split()[0])) < 2: continue
        if re.search(r'[&/]|\band\b', name, re.I) or not re.search(r'[\u3400-\u9fff]', label) or re.search(r'[\u3040-\u30ff\ue000-\uf8ff]', label): continue
        people.append({'role': role, 'en': name, 'zh': label})
    return people


def document_declarations(content, day, source, page_source):
    numerals = str.maketrans('○〇零一二三四五六七八九', '000123456789')
    def integer(value):
        value = value.translate(numerals)
        if '十' in value:
            tens, ones = value.split('十')
            return int(tens or '1')*10+int(ones or '0')
        return int(value)
    dates = re.search(r'([0-9○〇零一二三四五六七八九十]+)年([0-9一二三四五六七八九十]+)月([0-9一二三四五六七八九十]+)日', re.sub(r'\s+', '', content[:1000]))
    if not dates or date(*(integer(part) for part in dates.groups())).isoformat() != day:
        raise ValueError('HKJC document date does not match the declaration page')
    groups = []; people = []
    for section in re.split(r'Saddle\s*Cloth\s*No\.?\s*/', content, flags=re.I)[1:]:
        if not all(word in section for word in ['Horse Name', '馬名', 'Trainer', 'Jockey']): continue
        headers = [cell.strip() for cell in section.split('\x07\x07', 1)[0].split('\x07')]
        if 'Horse Name' not in headers or '馬名' not in headers: continue
        entries = []
        for row in re.finditer(r'(?:^|\x07\x07)\s*(\d+)\x07', section):
            values = [row[1], *(cell.strip() for cell in section[row.end():].split('\x07', len(headers)-1)[:len(headers)-1])]
            if len(values) != len(headers): continue
            english, chinese = values[headers.index('Horse Name')], values[headers.index('馬名')]
            if not re.search(r'\((?:JPN|USA|GB|IRE|FR|CAN|AUS|NZ|GER|SAF|ARG|BRZ)\)$', english, re.I): continue
            if not re.search(r'[\u3400-\u9fff]', chinese) or re.search(r'[\u3040-\u30ff]', chinese): continue
            entries.append({'number': int(row[1]), 'en': english, 'zh': chinese})
            people.extend(declaration_people(headers, values))
        if entries and len({row['number'] for row in entries}) == len(entries): groups.append(entries)
    if not groups: raise ValueError('HKJC document has no numbered bilingual declarations')
    return {'date': day, 'entries': [], 'groups': groups, 'source': source, 'page_source': page_source,
            'people': list({(row['role'], row['en'], row['zh']): row for row in people}.values())}


def declaration_links(html, source, dates):
    links = set()
    paths = re.findall(r'''["'](/racing/overseas/chinese/(\d{8})/S\d+/\d+/(?:index|entries)\.aspx\?para=[^"']+)["']''', html)
    for path, day in paths:
        if day not in dates: continue
        links.add(urljoin(source, path.replace('/index.aspx?', '/entries.aspx?')))
    return sorted(links)


def declarations(html, source, read_document=None):
    path = re.fullmatch(r'/racing/overseas/chinese/(\d{4})(\d{2})(\d{2})/S\d+/\d+/(?:entries|reference-odds)\.aspx', urlsplit(source).path)
    soup = BeautifulSoup(html, 'lxml')
    if path:
        day = date(*map(int, path.groups())).isoformat()
    else:
        parsed = urlsplit(source)
        article = parse_qs(parsed.query).get('in_file', [])
        body = soup.get_text(' ', strip=True)
        dated = set(re.findall(r'(\d{4})年\s*(\d+)月\s*(\d+)日\s*星期[一二三四五六日天]', body))
        if (parsed.hostname != 'www.hkjc.com' or parsed.path != '/chinese/corporate/racing_news_item.asp'
                or len(article) != 1 or not re.fullmatch(r'/chinese/news/\d{4}-\d{2}/news_\d+\.html', article[0])
                or '最後宣佈出賽馬匹名單及排位' not in body or len(dated) != 1):
            raise ValueError('Unsupported HKJC declaration source or ambiguous race date')
        day = date(*map(int, next(iter(dated)))).isoformat()
    tables = []; nominations = False; people = []
    for table in soup.select('table'):
        rows = table.find_all('tr', recursive=False) or table.select('tbody > tr')
        if not rows: continue
        cells = rows[0].find_all(['td', 'th'], recursive=False)
        headers = [cell.get_text(' ', strip=True) for cell in cells]
        if table.find_parent(id='simRefOddsTable') and len(headers) == 4 and headers[0] in ['馬號及排位', '馬號'] and headers[1:] == ['馬名', '', '參考賠率']:
            entries = []
            for row in rows[1:]:
                values = [cell.get_text(' ', strip=True) for cell in row.find_all(['td', 'th'], recursive=False)]
                if len(values) != 4 or not values[0].isdigit(): continue
                if not re.search(r'[\u3400-\u9fff]', values[2]) or re.search(r'[\u3040-\u30ff]', values[2]): continue
                chinese = re.sub(r'[（(](?:日|英|法|美|愛|澳|紐|德|加|南非|港)[）)]$', '', values[2])
                entries.append({'number': int(values[0]), 'en': values[1], 'zh': chinese})
            if entries and len({entry['number'] for entry in entries}) == len(entries): tables.append(entries)
            continue
        if len(headers) <= 4 and '馬名' in headers and '練馬師' in headers:
            nominations = True
        if not all(name in headers for name in ['Horse Name', '馬名', 'Jockey', 'Trainer']): continue
        if not headers[0].startswith('Saddle Cloth No.'): continue
        english, chinese = headers.index('Horse Name'), headers.index('馬名')
        entries = []
        for row in rows[1:]:
            values = [cell.get_text(' ', strip=True) for cell in row.find_all(['td', 'th'], recursive=False)]
            if len(values) != len(headers) or not values[0].isdigit(): continue
            if not re.search(r'[\u3400-\u9fff]', values[chinese]) or re.search(r'[\u3040-\u30ff]', values[chinese]): continue
            entries.append({'number': int(values[0]), 'en': values[english], 'zh': values[chinese]})
            people.extend(declaration_people(headers, values))
        if entries and len({entry['number'] for entry in entries}) == len(entries): tables.append(entries)
    if not tables and read_document:
        documents = {urljoin(source, anchor['href']) for anchor in soup.select('.simInsideContent a[href]')
                     if re.fullmatch(r'https://(?:racing|corporate)\.hkjc\.com/(?:image|racing/content)/[^?#]+\.docx?', urljoin(source, anchor['href']), re.I)}
        if len(documents) == 1:
            document = next(iter(documents))
            return document_declarations(read_document(document), day, document, source)
    if not tables and nominations: return {'date': day, 'entries': [], 'source': source}
    if len(tables) != 1: raise ValueError('HKJC bilingual numbered declaration table is missing or ambiguous')
    return {'date': day, 'entries': tables[0], 'source': source,
            'people': list({(row['role'], row['en'], row['zh']): row for row in people}.values())}


def matched_names(page, races, cards):
    if page.get('groups'):
        found = [row for group in page['groups'] for row in matched_names({**page, 'groups': [], 'entries': group}, races, cards)]
        return list({(row['race_id'], row['horse_id'], row['zh']): row for row in found}.values())
    def english(value):
        return re.sub(r'\s+|\((?:JPN|USA|GB|IRE|FR|CAN|AUS|NZ|GER)\)', '', unicodedata.normalize('NFKC', value), flags=re.I).casefold()
    source = {entry['number']: entry for entry in page['entries']}
    candidates = []
    for race in races.values():
        if race['date'] != page['date']: continue
        matches = []; conflict = False
        for row in race['entrants']:
            counterpart = source.get(row.get('number'))
            name = cards.get(row.get('horse_id'), {}).get('en', '')
            if not name:
                original = row.get('horse', {}).get('name', '')
                if re.search(r'[A-Za-z]', original) and not re.search(r'[\u3040-\u9fff]', original):
                    name = original
            if not counterpart or not name: continue
            if english(name) != english(counterpart['en']):
                conflict = True; break
            matches.append((row, counterpart))
        if not conflict and len(matches) >= 2: candidates.append((race, matches))
    if len(candidates) != 1: return []
    race, matches = candidates[0]
    return [{'horse_id': row['horse_id'], 'registered_id': row.get('registered_id', ''),
             'ja': row['horse']['name'], 'en': entry['en'], 'zh': entry['zh'],
             'race_id': race['id'], 'identity_source': race['sources'][0]['url'], 'source': page['source']}
            for row, entry in matches]
