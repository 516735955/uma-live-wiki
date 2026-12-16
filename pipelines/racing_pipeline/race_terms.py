"""Read the complete official meeting booklets for race names and history."""
from io import BytesIO
import re
import shutil
import subprocess
import unicodedata
from bs4 import BeautifulSoup
from urllib.parse import parse_qs, urljoin, urlsplit


def ordinary_race_title(value):
    """Give abbreviated ordinary races a readable title while retaining class codes."""
    if value == '未出走':
        return '首次出赛限定赛'
    earnings_class = re.fullmatch(r'(\d+)万([上下])', value)
    if earnings_class:
        threshold, bound = earnings_class.groups()
        return threshold+'万日元'+('以上' if bound == '上' else '以下')+'组'
    age_group = re.fullmatch(r'(\d+)岁\s*(\d+)', value)
    if age_group:
        return age_group[1]+'岁马赛（第'+age_group[2]+'组）'
    if re.fullmatch(r'\d+岁(?:以上)?', value):
        return value+'马赛'
    if re.fullmatch(r'[A-G]\d{0,2}', value):
        return '组别赛（'+value+'）'
    return value


def nar_introduction_link(html, source, read_fragment):
    base = source.rsplit('/', 1)[0]+'/'
    def links(content):
        return {urljoin(source, a['href']) for a in BeautifulSoup(content, 'lxml').select('a[href]')
                if urljoin(source, a['href']).startswith(base)
                and urlsplit(urljoin(source, a['href'])).path.endswith('/introduction.html')}
    found = links(html)
    if not found:
        menu = re.search(r'''\$\(["']#common_navigation["']\)\.load\(["']([^"']+)["']\)''', html)
        fragment = urljoin(source, menu[1]) if menu else ''
        if fragment.startswith(base):
            # Fragment links resolve beside the displayed page, as in the site's load().
            found = links(read_fragment(fragment))
    if len(found) != 1: raise ValueError('NAR race introduction link is missing or ambiguous')
    return next(iter(found))


def nar_history(html, source):
    """Read the dated official introduction without treating recent results as history."""
    soup = BeautifulSoup(html, 'lxml')
    year = re.search(r'/dirtgraderace/(\d{4})/', source)
    title = re.fullmatch(r'レース紹介[｜|](.+?)(?:\s+(\d{4})年)?[｜|]ダートグレード競走特設サイト', soup.title.get_text(strip=True) if soup.title else '')
    history = soup.select_one('section#history')
    if re.fullmatch(r'https://www\.keiba\.go\.jp/raceseries/race/(?:ds|3yo|future)\d{4}/\d{4}/introduction\.html', source):
        series_key = re.search(r'/(ds|3yo|future)(\d{4})/', source)
        series = {'ds': 'ダービーシリーズ', '3yo': '3歳秋のチャンピオンシップ',
                  'future': '未来優駿'+series_key[2]+'・2歳チャンピオンシリーズ'}[series_key[1]]
        year = re.search(r'/(?:ds|3yo|future)(\d{4})/', source)
        title = re.fullmatch(r'レース紹介[｜|](.+?)[｜|]'+series+r'(\d{4})[｜|]シリーズ競走特設サイト -10 RACE SERIES- 地方競馬', soup.title.get_text(strip=True) if soup.title else '')
        history = soup.select_one('#introduction section.race_contents')
    if not year or not title or (title[2] and year[1] != title[2]) or not history:
        raise ValueError('NAR race history identity or section is missing')
    for writer in history.select('.name_writer'): writer.decompose()
    selector = 'p.txt_read' if '/raceseries/race/' in source else 'p'
    paragraphs = [node.get_text(' ', strip=True) for node in history.select(selector) if node.get_text(strip=True)]
    if not paragraphs: raise ValueError('NAR race history text is missing')
    return {'name': title[1], 'year': int(year[1]), 'description': '\n'.join(paragraphs), 'source': source}


def nar_winning_editions(html, source, expected_name):
    """Read dated winning editions without treating them as complete race results."""
    location = urlsplit(source)
    query = parse_qs(location.query)
    if (location.hostname != 'www.keiba.go.jp' or location.path != '/KeibaWeb/DataRoom/JyusyoRaceWinhorse'
            or set(query) != {'k_babaCode', 'k_raceNo'}
            or any(len(values) != 1 or not values[0].isdigit() for values in query.values())):
        raise ValueError('NAR winning-edition source identity is missing')
    soup = BeautifulSoup(html, 'lxml')
    plain = lambda value: re.sub(r'\s+', '', unicodedata.normalize('NFKC', value))
    selected = [node for node in soup.select('li') if plain(node.get_text()).startswith('競走:')]
    table = soup.select_one('table.JyusyoRaceWinhorse_table')
    if len(selected) != 1 or plain(selected[0].get_text()) != '競走:'+plain(expected_name) or not table:
        raise ValueError('NAR winning-edition race name or table changed')
    headers = [plain(cell.get_text()) for cell in table.select('tr')[0].find_all('th', recursive=False)]
    fields = {'年月日': 'date', '競馬場': 'course', '競走名': 'name', '格組': 'conditions',
              '距離': 'distance', '頭数': 'field', '優勝馬': 'winner'}
    if any(headers.count(key) != 1 for key in fields): raise ValueError('NAR winning-edition columns changed')
    editions = {}; other_named = []
    for row in table.select('tr')[1:]:
        cells = [cell.get_text(' ', strip=True) for cell in row.find_all('td', recursive=False)]
        if len(cells) != len(headers): raise ValueError('NAR winning-edition row is incomplete')
        values = {field: cells[headers.index(header)] for header, field in fields.items()}
        name = plain(values['name'])
        edition = re.match(r'^第(\d+)回', name)
        if not edition or not re.fullmatch(r'\d{4}/\d{2}/\d{2}', values['date']):
            raise ValueError('NAR winning-edition date or race conflicts with its archive')
        if not values['distance'].isdigit() or not values['field'].isdigit() or not values['winner']:
            raise ValueError('NAR winning-edition distance, field or winner is missing')
        values.update(date=values['date'].replace('/', '-'), edition=int(edition[1]),
                      distance=int(values['distance']), field=int(values['field']))
        if values['date'] in editions: raise ValueError('NAR winning-edition date is duplicated')
        if plain(expected_name) in name:
            editions[values['date']] = values
        else:
            other_named.append(values)
    if not editions: raise ValueError('NAR winning-edition archive is empty')
    return {'name': expected_name, 'editions': sorted(editions.values(), key=lambda row: row['date']), 'source': source,
            **({'other_named_records': other_named} if other_named else {})}


def local_operator_history(html, source, expected_name):
    """Read the race introduction section of a local operator's dated feature."""
    soup = BeautifulSoup(html, 'lxml')
    plain = lambda value: re.sub(r'\s+', '', unicodedata.normalize('NFKC', value))
    paragraphs = []
    if re.fullmatch(r'https://www\.f-keiba\.com/race/dirtgrade/heiwa(\d{4})\.html', source):
        year = int(re.search(r'(\d{4})\.html$', source)[1])
        heading = soup.select_one('.h2-dirtgrade h2')
        if expected_name != '平和賞' or not heading or not re.fullmatch(
                r'第\d+回平和賞\(S[ⅠⅡⅢIVX]+\)', plain(heading.get_text())):
            raise ValueError('Funabashi race feature identity changed')
        sections = [h for h in soup.select('h3') if h.select_one('img[alt="平和賞とは"]')]
        if len(sections) != 1: raise ValueError('Funabashi race introduction is missing')
        for node in sections[0].find_next_siblings():
            if node.name in ['h2', 'h3']: break
            if node.name == 'p' and node.get_text(strip=True): paragraphs.append(node.get_text(' ', strip=True))
    elif re.fullmatch(r'https://www\.kasamatsu-keiba\.com/news/detail/\d+', source):
        body = soup.select_one('.sec_in')
        heading = body.select_one('.l_title_h') if body else None
        issued = body.select_one('time') if body else None
        match = re.fullmatch(r'(\d{4})/\d{2}/\d{2}', issued.get_text(strip=True) if issued else '')
        if not heading or not match or not re.fullmatch(
                r'第\d+回'+re.escape(expected_name)+r'\(SP[ⅠⅡⅢIVX]+\)特設ページ', plain(heading.get_text())):
            raise ValueError('Kasamatsu race feature identity or date changed')
        year = int(match[1])
        sections = [h for h in body.select('h4') if plain(h.get_text()) == '2レース概要']
        if len(sections) != 1: raise ValueError('Kasamatsu race introduction is missing')
        for node in sections[0].find_next_siblings():
            if node.name in ['h2', 'h3', 'h4']: break
            paragraphs.extend(p.get_text(' ', strip=True) for p in node.select('p') if p.get_text(strip=True))
    else:
        raise ValueError('Unsupported local operator race introduction')
    if not paragraphs: raise ValueError('Local race introduction text is missing')
    return {'name': expected_name, 'year': year, 'description': '\n'.join(paragraphs), 'source': source}


def netkeiba_race_introduction(html, source, expected_name):
    """Read the named editorial section without its lead, ads or winner widgets."""
    soup = BeautifulSoup(html, 'lxml')
    body = soup.select_one('.Column_Detail_Txt_Box_inner')
    updated = soup.select_one('.Jiten_Data_Time time')
    day = re.fullmatch(r'(\d{4})/(\d{1,2})/(\d{1,2}) \d{1,2}:\d{2}', updated.get_text(strip=True) if updated else '')
    if (not re.fullmatch(r'https://dir\.netkeiba\.com/keibamatome/detail\.html\?no=\d+', source)
            or not soup.title or not soup.title.get_text(strip=True).startswith(expected_name+'のレース概要')
            or body is None or not day):
        raise ValueError('Editorial race introduction identity or date changed')
    headings = [h for h in body.select('h1') if h.get_text(strip=True) == expected_name+'とは']
    if len(headings) != 1: raise ValueError('Named editorial race section is missing')
    paragraphs = []
    for node in headings[0].find_next_siblings():
        if node.name in ['h1', 'h2', 'h3']: break
        if node.name == 'p' and node.get_text(strip=True): paragraphs.append(node.get_text('', strip=True))
    if not paragraphs: raise ValueError('Editorial race introduction text is missing')
    return {'name': expected_name, 'updated_on': f'{day[1]}-{int(day[2]):02}-{int(day[3]):02}',
            'description': '\n'.join(paragraphs), 'source': source}


def jbba_kyushu_terms(payload, source):
    """Read the three race introductions from the breeders' Kyushu guide."""
    if source != 'https://jbba.jp/news/2020/pdf/kyushu_kitei.pdf#page=14':
        raise ValueError('JBBA Kyushu race guide identity is unsupported')
    body = unicodedata.normalize('NFKC', pdf_text(payload, page=14))
    if '九州産馬三大競走' not in re.sub(r'\s+', '', body):
        raise ValueError('JBBA Kyushu race introduction page changed')
    entries = []
    for name in ['ひまわり賞', 'たんぽぽ賞', '霧島賞']:
        match = re.search(r'^\s*「'+name+r'」\s*\n(.*?)(?=^\s*「|\Z)', body, re.M | re.S)
        if not match: raise ValueError('JBBA Kyushu race introduction is missing')
        description = re.sub(r'\n\s*\d+\s*$', '', match[1]).strip()
        if '九州産' not in description or len(description) < 80:
            raise ValueError('JBBA Kyushu race introduction is incomplete')
        entries.append({'name': name, 'year': 2020, 'description': description, 'source': source})
    return entries


def france_galop_history(html, source):
    """Keep the official history section apart from the latest edition report."""
    soup = BeautifulSoup(html, 'lxml')
    title = soup.select_one('h1')
    body = soup.select_one('article .field--name-body')
    if urlsplit(source).hostname != 'www.france-galop.com' or not title or not body:
        raise ValueError('France Galop history article is missing')
    headings = [node for node in body.find_all(['h2', 'h3'], recursive=False)
                if node.get_text(' ', strip=True).casefold() in ['history', 'historique']]
    if len(headings) != 1: raise ValueError('France Galop history section is missing or ambiguous')
    paragraphs = []
    for node in headings[0].find_next_siblings():
        if node.name in ['h2', 'h3']: break
        if node.name == 'p' and node.get_text(strip=True): paragraphs.append(node.get_text(' ', strip=True))
    name = body.find(['h2', 'h3'], recursive=False)
    if not name or name == headings[0] or not paragraphs:
        raise ValueError('France Galop race name or history text is missing')
    return {'name': name.get_text(' ', strip=True), 'title': title.get_text(' ', strip=True),
            'description': '\n'.join(paragraphs), 'source': source}


def pdf_text(payload, page=None):
    if shutil.which('pdftotext'):
        pages = ['-f', str(page), '-l', str(page)] if page else []
        result=subprocess.run(['pdftotext','-layout',*pages,'-','-'],input=payload,capture_output=True,check=True)
        pages=result.stdout.decode('utf-8')
    else:
        from pypdf import PdfReader
        reader=PdfReader(BytesIO(payload))
        selected = [reader.pages[page-1]] if page else reader.pages
        pages='\n'.join(node.extract_text(extraction_mode='layout') or '' for node in selected)
    return pages


def wikipedia_race_history(page, expected, *, section='history', language='en'):
    """Read the selected prose section of an identified race article."""
    from pipelines.horses_pipeline.text import extract_template, split_top_level, strip_markup
    from urllib.parse import quote
    def clean(raw):
        while (media := re.search(r'\[\[(?:File|Image):', raw, re.I)):
            depth = 0; end = None
            for link in re.finditer(r'\[\[|\]\]', raw[media.start():]):
                depth += 1 if link[0] == '[[' else -1
                if depth == 0:
                    end = media.start()+link.end(); break
            if end is None: break
            raw = raw[:media.start()]+raw[end:]
        raw = re.sub(r'\{\{\s*(?:citation needed|cn|fact|main|see also|further|short description|refimprove|about|for|distinguish|other uses|redirect)\b[^{}]*\}\}', '', raw, flags=re.I)
        raw = re.sub(r'\{\{\s*(?:frac|sfrac)\s*\|\s*(\d+)\s*\|\s*(\d+)(?:\s*\|\s*(\d+))?\s*\}\}',
                     lambda m: m[1]+' '+m[2]+'/'+m[3] if m[3] else m[1]+'/'+m[2], raw, flags=re.I)
        return strip_markup(re.sub(r'<br\s*/?>', ' ', raw, flags=re.I))
    if language not in ['en', 'ja']: raise ValueError('Race article language is unsupported')
    key = lambda value: re.sub(r'\s+' if language=='ja' else r'[^a-z0-9]', '', unicodedata.normalize('NFKC', value).casefold())
    title = page.get('title', '')
    if not expected or key(title) != key(expected):
        raise ValueError('Race article title conflicts with the expected event')
    revision = (page.get('revisions') or [{}])[0]
    content = revision.get('slots', {}).get('main', {}).get('content', '')
    template = extract_template(content, '競馬の競走' if language=='ja' else 'Infobox horseraces')
    if not template: raise ValueError('Race infobox is missing')
    fields = {}
    for part in split_top_level(template[2:-2])[1:]:
        field, separator, value = part.partition('=')
        if separator: fields[field.strip()] = value.strip()
    name = clean(re.split(r'<br\s*/?>', fields.get('競走名' if language=='ja' else 'horse race', ''), flags=re.I)[0])
    horse_race = (clean(fields.get('主催者',''))=='日本中央競馬会' and 'サラブレッド' in clean(fields.get('条件',''))
                  and clean(fields.get('馬場','')) in ['芝','ダート']) if language=='ja' else re.search(
                      r'Flat|Thoroughbred|Hurdle|Steeplechase', fields.get('race type', ''), re.I)
    if key(name) != key(expected) or not horse_race:
        raise ValueError('Race infobox does not identify the expected horse race')
    if section in ['history', 'race details']:
        heading = '歴史' if language=='ja' and section=='history' else section
        history = re.search(r'^==\s*'+re.escape(heading)+r'\s*==\s*\n(.*?)(?=^==[^=]|\Z)', content, re.M | re.S | re.I)
        if not history: raise ValueError('Race '+section+' section is missing')
        raw = history[1]
    elif section == 'lead':
        raw = re.split(r'^==[^=]', content.replace(template, '', 1), maxsplit=1, flags=re.M)[0]
    else:
        raise ValueError('Race article prose section is unsupported')
    raw = re.sub(r'<ref\b[^>]*/>|<ref\b[^>]*>.*?</ref\s*>', '', raw, flags=re.I | re.S)
    description = clean(raw)
    if len(description) < 100: raise ValueError('Race history text is missing')
    field_names = {'class':'格付け','location':'競馬場','distance':'距離','surface':'馬場','qualification':'条件'} if language=='ja' else {
        field:field for field in ['class','location','race type','distance','surface','qualification']}
    current = {label:clean(fields[field]) for label,field in field_names.items() if fields.get(field)}
    year = re.search(r'(?<!\d)(\d{4})(?!\d)', fields.get('創設' if language=='ja' else 'inaugurated', ''))
    return {'name': name, 'title': title, 'first_year': int(year[1]) if year else None,
            'description': description, 'current_conditions': current,
            'revision_id': revision.get('revid'), 'revised_at': revision.get('timestamp', ''),
            'source': 'https://'+language+'.wikipedia.org/wiki/'+quote(title.replace(' ', '_')),
            **({'language':language} if language!='en' else {}),
            **({'section': section} if section != 'history' else {})}


def jockey_club_history(html, source, expected, heading):
    """Read a named history section without importing ticketing or sponsor copy."""
    soup = BeautifulSoup(html, 'lxml')
    if urlsplit(source).hostname != 'www.thejockeyclub.co.uk' or not expected or not heading:
        raise ValueError('Jockey Club race history identity is missing')
    body = soup.select_one('article .body') or soup.select_one('main')
    if not body: raise ValueError('Jockey Club history body is missing')
    headings = [node for node in body.find_all(['h2', 'h3', 'p'])
                if node.get_text(' ', strip=True) == heading]
    if len(headings) != 1: raise ValueError('Jockey Club history heading is missing or ambiguous')
    start = headings[0]
    paragraphs = []
    for node in start.find_next_siblings():
        text = node.get_text(' ', strip=True)
        if node.name in ['h2', 'h3'] or node.name == 'p' and len(text) > 3 and text.isupper(): break
        if node.name == 'p' and text: paragraphs.append(text)
    description = '\n'.join(paragraphs)
    if len(description) < 100 or expected.casefold() not in description.casefold():
        raise ValueError('Jockey Club history does not identify the expected race')
    return {'name': expected, 'title': soup.title.get_text(' ', strip=True) if soup.title else heading,
            'description': description, 'source': source}


def australian_history(payload, source, expected):
    parsed = urlsplit(source)
    normalized = lambda value: re.sub(r'\s+', '', unicodedata.normalize('NFKC', value)).casefold()
    if parsed.path.lower().endswith('.pdf'):
        page = re.fullmatch(r'page=(\d+)', parsed.fragment)
        if not page or int(page[1]) < 1: raise ValueError('Official race booklet page is not specified')
        description = pdf_text(payload, int(page[1])).strip()
        heading = ' '.join([line.strip() for line in description.splitlines() if line.strip()][:4])
        if not expected or normalized(expected) not in normalized(heading):
            raise ValueError('Official race booklet heading does not identify the expected race')
        title = heading
    else:
        soup = BeautifulSoup(payload, 'lxml')
        if parsed.hostname == 'www.vrc.com.au':
            title = soup.select_one('h1.pagetitle__heading')
            body = soup.select_one('.content .rte.container--narrow')
        elif parsed.hostname == 'www.australianturfclub.com.au':
            title = soup.select_one('h1, h2.entry-title')
            body = soup.select_one('.entry-content')
        else: raise ValueError('Unsupported official racing history site')
        if not title or not body: raise ValueError('Official race history article is missing')
        title = title.get_text(' ', strip=True)
        description = '\n'.join(p.get_text(' ', strip=True) for p in body.select('p') if p.get_text(strip=True))
    if not expected or normalized(expected) not in normalized(description) or len(description) < 120:
        raise ValueError('Official race history does not identify the expected race')
    return {'name': expected, 'title': title, 'description': description, 'source': source}


def hkjc_history(payload, source, expected):
    """Read one race's history page from an official dated HKJC media guide."""
    parsed = urlsplit(source)
    page = re.fullmatch(r'page=(\d+)', parsed.fragment)
    if (not parsed.hostname or not parsed.hostname.endswith('.hkjc.com')
            or not parsed.path.lower().endswith('.pdf') or not page or int(page[1]) < 1):
        raise ValueError('HKJC race history booklet page is not specified')
    content = pdf_text(payload, int(page[1]))
    year = re.search(r'\b(\d{4})\s+LONGINES HKIR MEDIA GUIDE', content)
    section = re.search(r'(?m)^\s*Race History\s*\n([^\n]+)\n', content)
    if not section and re.search(r'(?m)^\s*歷史\s*$', content):
        cover = pdf_text(payload, 1)
        edition = re.search(r'(?m)^\s*(\d{4})\s*$', cover)
        heading = re.match(r'^\s*([^\n(（]+)\s*[(（]', content)
        if 'CHAMPIONS DAY' not in cover or not edition or not heading or heading[1].strip() != expected:
            raise ValueError('HKJC Champions Day edition or race heading conflicts with the expected race')
        history = re.split(r'(?m)^\s*歷史\s*$', content, maxsplit=1)[1]
        ending = re.search(r'(?m)^\s*紀錄彩金\s*$', history)
        if not ending or len(history[:ending.start()].strip()) < 120:
            raise ValueError('HKJC Champions Day history text is missing')
        return {'name': expected, 'title': heading[1].strip(), 'year': int(edition[1]),
                'description': re.sub(r'\n(?=\S)', ' ', history[:ending.start()]).strip(), 'source': source}
    if not year or not section:
        raise ValueError('HKJC media guide edition or race history section is missing')
    title = section[1].strip()
    name = re.sub(r'^LONGINES\s+', '', title, flags=re.I)
    if not expected or name.casefold() != expected.casefold():
        raise ValueError('HKJC history heading does not identify the expected race')
    body = re.sub(r'\n\s*\d{3}\s*$', '', content[section.end():]).strip()
    paragraphs = [re.sub(r'\s+', ' ', paragraph).strip() for paragraph in re.split(r'\n\s*\n', body)]
    if not paragraphs or len(paragraphs[0]) < 120:
        raise ValueError('HKJC race history text is missing')
    return {'name': name, 'title': title, 'year': int(year[1]),
            'description': '\n'.join(paragraphs), 'source': source}


def read_terms(payload, source):
    if isinstance(payload, str):
        soup = BeautifulSoup(payload, 'lxml')
        if (urlsplit(source).hostname not in ['www.jra.go.jp', 'jra.jp'] or not soup.title
                or not any(title in soup.title.get_text() for title in ['特別競走名解説', '特別レース名解説'])):
            raise ValueError('Official historical race-name page is missing')
        sections = []
        for heading in soup.select('td.gray12 > b'):
            label = heading.get_text(' ', strip=True)
            if not label.startswith('●'): continue
            paragraphs = []
            for node in heading.next_siblings:
                if getattr(node, 'name', None) == 'b' and node.get_text(strip=True).startswith('●'): break
                paragraphs.append(node.get_text(' ', strip=True) if hasattr(node, 'get_text') else str(node).strip())
            body = ' '.join(value for value in paragraphs if value)
            if body: sections.append(label+'\n'+body)
        if not sections: raise ValueError('Historical race-name explanations are missing')
        pages = '\n'.join(sections)
    else:
        pages = pdf_text(payload)
    content=unicodedata.normalize('NFKC',pages)
    headings=list(re.finditer(r'(?m)^\s*[〇○◯●]\s*([^\n]+)',content))
    if not headings:
        raise ValueError('Official race-name explanations are missing')
    year=re.search(r'/([0-9]{4})(?:/|\d+\.html)',source)
    entries=[]
    for index,heading in enumerate(headings):
        label=re.sub(r'\s+','',heading[1])
        body=content[heading.end():headings[index+1].start() if index+1<len(headings) else len(content)]
        commemorative = ''
        subtitle = re.match(r'\s*([^\n]+?\(((?:J[・.]?)?G[ⅠⅡⅢIV123]+|L)\))[^\n]*\n', body)
        if label.endswith('記念') and subtitle:
            commemorative, label = label, re.sub(r'\s+', '', subtitle[1])
            body = body[subtitle.end():]
        level=re.search(r'\(((?:J[・.]?)?G[ⅠⅡⅢIV123]+|L)\)',label)
        name=label[:level.start()].strip() if level else label
        name=re.sub(r'\([ぁ-ゖー]+\)', '', name)
        body=re.sub(r'<第\s*\d+\s*日>','',body).strip()
        entries.append({'name':name,'grade':level[1] if level else '',
                        'description':body,'year':int(year[1]) if year else None,'source':source,
                        **({'commemorative_name': commemorative} if commemorative else {})})
    return entries
