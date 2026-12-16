"""Parse France Galop's registered horse search, careers and complete result tables."""
import re
import unicodedata
from collections import Counter
from datetime import date, datetime
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup

BASE = 'https://www.france-galop.com'
COURSES = {'PARISLONGCHAMP': 'ロンシャン', 'LONGCHAMP': 'ロンシャン', 'CHANTILLY': 'シャンティ',
           'SAINT-CLOUD': 'サンクルー', 'DEAUVILLE': 'ドーヴィル', 'MAIS-LAFFITTE': 'メゾンラフィット',
           'MAISONS-LAFFITTE': 'メゾンラフィット', 'EVRY': 'エヴリ', 'STRASBOURG': 'ストラスブール', 'SAINT-MALO': 'サンマロ'}


def text(node):
    return node.get_text(' ', strip=True) if node else ''


def norm(value):
    return re.sub(r'[^a-z0-9]', '', ''.join(character for character in unicodedata.normalize('NFKD', value)
                                          if not unicodedata.combining(character)).casefold())


def retired_jockey(html, url, expected_name, birthday):
    """Read a named retirement announcement without treating a debut as a licence date."""
    soup = BeautifulSoup(html, 'lxml')
    article = soup.select_one('article.article.full')
    body = article.select_one('.field--name-body') if article else None
    heading = unicodedata.normalize('NFKC', text(soup.find('h1')))
    title = re.search(r'jockey (.+?) qui prend sa retraite ce \w+ (\d+ \w+ \d{4})$', heading)
    if urlsplit(url).hostname != 'www.france-galop.com' or not body or not title or norm(title[1]) != norm(expected_name):
        raise ValueError('France Galop retirement announcement does not identify the expected jockey')
    months = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
    def day(value):
        number, month, year = value.split()
        return date(int(year), months.index(month)+1, int(number)).isoformat()
    retirement = day(title[2])
    born = date.fromisoformat(birthday)
    raw = unicodedata.normalize('NFKC', text(body))
    age = re.search(r'\bA (\d+) ans, '+re.escape(expected_name)+r', le jockey', raw)
    last = re.search(r'Ce \w+ (\d+ \w+ \d{4}), sur l’hippodrome de .+?, il monte sa dernière course\.', raw)
    debut = re.search(r'il débute en course officielle à (.+?), le (\d+ \w+ \d{4})', raw, re.I)
    age_at_retirement = int(retirement[:4])-born.year-((int(retirement[5:7]),int(retirement[8:])) < (born.month,born.day))
    if not age or int(age[1]) != age_at_retirement or not last or day(last[1]) != retirement or not debut:
        raise ValueError('France Galop jockey age, debut or last ride is missing or conflicting')
    first_ride = day(debut[2])
    if not birthday < first_ride <= retirement <= date.today().isoformat():
        raise ValueError('France Galop riding dates conflict with the recorded lifetime')
    images = [image for image in article.select('.field--name-field-image img[src][alt]') if norm(image['alt']) == norm(expected_name)]
    if len(images) != 1: raise ValueError('France Galop named jockey photograph is missing or ambiguous')
    image = urljoin(url, images[0]['src'])
    if urlsplit(image).hostname != 'www.france-galop.com' or not urlsplit(image).path.startswith('/sites/default/files/'):
        raise ValueError('France Galop jockey photograph is outside its published media directory')
    credit = [text(p).removeprefix('Photos ') for p in article.select('p') if re.fullmatch(r'Photos [A-Za-z0-9.-]+', text(p))]
    return {'en': expected_name, 'birthday': birthday, 'first_ride': first_ride, 'first_course': debut[1],
            'retired': retirement, 'image': image, 'credit': credit[0] if len(credit)==1 else '', 'source': url}


def native_career_earnings(row):
    """France Galop reports current and historical prizes in euros."""
    amount = row.get('reported_earnings', '')
    if row.get('date', '') < '2002-01-01' or not re.fullmatch(r'(?:\d{1,3}(?:\.\d{3})+|\d+)(?:,\d{1,2})?', amount):
        return None
    return float(amount.replace('.', '').replace(',', '.'))


def search(html, name, born):
    matches = []
    for link in BeautifulSoup(html, 'html.parser').select('a.nom-cheval[href]'):
        raw = text(link)
        match = re.fullmatch(r'Horses\s*-\s*(.*?)\s+([A-Z]{2,3})?\s*PS\s+[MFH](\d{4})', raw)
        if match and norm(match[1]) == norm(name) and int(match[3]) == born:
            matches.append(urljoin(BASE, link['href']))
    return list(dict.fromkeys(matches))


def career(html, url):
    soup = BeautifulSoup(html, 'html.parser')
    heading = text(soup.select_one('h1'))
    countries = r'JPN|USA|CAN|GB|IRE|FR|GER|NZ|AUS'
    name = re.sub(r'(?:\s+(?:' + countries + r')|\s*\((?:' + countries + r')\))$', '', heading)
    birth = re.search(r'Born on\s+(\d{2}/\d{2}/\d{4})', text(soup))
    parent_line = next((p for p in soup.select('p') if re.match(r'^By\s', text(p))), None)
    parents = [{'name': text(a), 'url': urljoin(BASE, a['href'])} for a in parent_line.select('a[href]')[:2]] if parent_line else []
    table = soup.select_one('#performances_cheval')
    if not birth or len(parents) != 2 or table is None:
        raise ValueError('France Galop registered horse identity or career is incomplete')
    records = []
    for tr in table.select('tr'):
        cells = tr.select('td')
        if not cells:
            continue
        if len(cells) != 16:
            raise ValueError('France Galop career columns changed')
        link = cells[0].select_one('a[href]')
        if not link:
            continue  # Foreign and Japanese summary rows have no French result link.
        day = datetime.strptime(text(cells[0]), '%d/%m/%Y').date().isoformat()
        source = urljoin(BASE, link['href'])
        place, _ = placing(text(cells[2]))
        records.append({'date': day, 'track': COURSES.get(text(cells[1]), text(cells[1])), 'place': place,
                        'distance': int(text(cells[3]).replace('.', '')), 'surface': '',
                        'grade': text(cells[5]).replace('GR.', 'G'), 'source_url': source,
                        'jockey': text(cells[10]), 'reported_earnings': text(cells[11])})
    counts = Counter(row['source_url'] for row in records)
    for row in records:
        # Old careers can link every race in a year to the same absent-result placeholder.
        row['result_available'] = counts[row['source_url']] == 1
    return {'name': name, 'born': int(birth[1][-4:]), 'reported_birthdate': birth[1],
            'parents': parents, 'records': records, 'source_url': url}


def placing(raw):
    codes = {'NP': ('取消', ''), 'AR': ('中止', '比赛中止'), 'TB': ('中止', '摔倒／落马中止'),
             'RP': ('中止', '未离闸中止'), 'DI': ('失格', '正式失格')}
    if raw in codes:
        return codes[raw]
    match = re.fullmatch(r'(\d+)(?:\s*(?:ex|EX|DH))?', raw)
    if not match:
        raise ValueError('France Galop finishing status is not recognized')
    return match[1], ''


def person_name(value):
    return re.sub(r'^(?:(?:MR|MME|MLLE|SUC[.]?|SUCC[.]?)\s+)+', '', value).strip()


def result(html, url, expected):
    soup = BeautifulSoup(html, 'html.parser')
    title = text(soup.select_one('h1'))
    preface = text(soup)
    metadata = re.search(r'\(([POH])/\s*(\d+)\),\s*[—-]\s*(\d{2}/\d{2}/\d{4})\s+(\d{2}h\d{2}),\s*([^,]+?)\s+(?:Flat|Hurdle|Steeple)', preface)
    distance = re.search(r'(?:Flat|Hurdle|Steeple)[^,]*,\s*([\d.]+)\s+meters', preface)
    table = next((table for table in soup.select('table') if [text(cell) for cell in table.select('tr th')][:3] == ['Place', 'Horse', '#']), None)
    if not metadata or not distance or table is None or not title:
        raise ValueError('France Galop result metadata or columns are unavailable')
    day = datetime.strptime(metadata[3], '%d/%m/%Y').date().isoformat()
    if day != expected['date'] or int(distance[1].replace('.', '')) != expected['distance']:
        raise ValueError('France Galop result date or distance disagrees with the career')
    race_id = 'france-galop-' + day.replace('-', '') + '-' + metadata[1].lower() + metadata[2]
    rows = []
    for tr in table.select('tr'):
        cells = tr.select('td')
        if not cells:
            continue
        if len(cells) != 17:
            raise ValueError('France Galop complete result columns changed')
        link = cells[1].select_one('a[href]')
        description = re.fullmatch(r'(.*?)(?:\s+\(?([A-Z]{2,3})\)?)?\s+([MFH])\.PS\.\s*(\d+)\s+A\.', text(link), re.I)
        parents = re.fullmatch(r'Par:\s*(.*?)\s+et\s+(.*?)\s+\((.*?)\)', text(cells[3]))
        place, note = placing(text(cells[0]))
        if not link or (place != '取消' and (not description or not parents)):
            raise ValueError('France Galop entrant identity or parents are missing')
        if place == '取消' and text(cells[3]) == 'CERTIFICAT VETERINAIRE':
            note = '凭兽医证明退赛'
        margin = re.sub(r'\s*\(Corde:\s*\d+\)', '', text(cells[4])).strip()
        margin = {'NEZ': '鼻差', 'CTT': '短头差', 'CTE': '短颈差', 'T': '头差', 'ENC': '颈差', 'LON': '大差'}.get(margin, margin)
        margin = re.sub(r'^(\d+)\.L$', r'\1马身', margin)
        draw = re.search(r'Corde:\s*(\d+)', text(cells[4]))
        gender = {'M': '牡', 'F': '牝', 'H': 'セン'}[description[3].upper()] if description else ''
        amount = text(cells[11])
        native = int(day[:4]) >= 2002
        number = text(cells[2])
        rider = person_name(text(cells[9]))
        row = {'place': place, 'number': int(number) if number.isdigit() and int(number) > 0 else None,
               'frame': int(draw[1]) if draw else None, 'source_horse_id': 'france-galop-horse-' + link['href'].rstrip('/').split('/')[-1],
               'horse': {'name': description[1].strip() if description else text(link), 'url': urljoin(BASE, link['href']),
                         **({'born': int(day[:4]) - int(description[4])} if description else {}),
                         'profile': {'性別': gender, '産地': (description[2] or 'FR').upper() if description else ''}},
               'sire': {'name': parents[1], 'url': ''} if parents else {}, 'dam': {'name': parents[2], 'url': ''} if parents else {},
               'sex_age': ('セ' if gender == 'セン' else gender) + description[4] if description else '', 'age_system': 'modern',
               'jockey': {'name': rider, 'url': ''}, 'trainer': person_name(text(cells[7])),
               'weight': float(text(cells[10]).removesuffix('kg').strip().replace(',', '.')) if text(cells[10]) else None,
               'time': '', 'margin': margin, 'reported_margin': text(cells[4]), 'odds': None, 'popularity': None,
               'earnings': float(amount.replace('.', '').replace(',', '.')) if native and re.fullmatch(r'[\d.,]+', amount) else None,
               'earnings_currency': 'EUR' if native else '', 'earnings_unit': 1,
               'reported_earnings': amount, 'reported_earnings_currency': 'EUR',
               'reported_earnings_basis': 'native' if native else 'source-converted'}
        if note:
            row['result_note'] = note
        rows.append(row)
    starters = [row for row in rows if row['place'] != '取消']
    if len({row['source_horse_id'] for row in rows}) != len(rows):
        raise ValueError('France Galop full result contains duplicate registered horses')
    if not starters or (expected.get('field') and len(starters) != expected['field']):
        raise ValueError('France Galop result field disagrees with the accepted career')
    stated = re.search(r'(\d+)\s+Definite runners', preface)
    if stated and len(starters) != int(stated[1]):
        raise ValueError('France Galop result field disagrees with the official runner count')
    numbers = [int(row['place']) for row in starters if row['place'].isdigit()]
    if not numbers or min(numbers) != 1 or max(numbers) > len(starters):
        raise ValueError('France Galop result ranks are incomplete')
    previous = None
    for index, rank in enumerate(sorted(numbers), 1):
        if rank != previous and rank != index:
            raise ValueError('France Galop result ranks have an unexplained gap')
        previous = rank
    name = expected.get('name') or title
    if name in ['一般競走', '一般競争', '一般赛', '条件赛']:
        name = title
    ground = re.search(r'\bTerrain\s+([A-ZÀ-Ü]+(?:\s+[A-ZÀ-Ü]+)*)', preface)
    ground_labels = {'BON': '良', 'BON SOUPLE': '稍软', 'SOUPLE': '软', 'TRÈS SOUPLE': '很软',
                     'TRES SOUPLE': '很软', 'LOURD': '重', 'TRÈS LOURD': '很重', 'TRES LOURD': '很重', 'BON LÉGER': '稍快'}
    condition = ground_labels.get(ground[1], ground[1]) if ground else expected.get('condition', '')
    surface = '芝' if ground and ground[1] in ground_labels else expected.get('surface', '')
    if re.search(r'\bP\.?S\.?F\.?\b|fibre sand|sable fibr', preface, re.I):
        surface = 'オールウェザー'
    winning_time = re.search(r'Time first horse\s*:\s*(\d+)[.](\d{2})[.](\d+)', preface)
    if winning_time:
        rows[0]['time'] = winning_time[1] + ':' + winning_time[2] + '.' + winning_time[3]
    return {'id': race_id, 'date': day, 'name': name, 'reported_name': title,
            'course': expected['track'], 'grade': expected.get('grade', ''), 'surface': surface,
            'condition': condition,
            'distance': expected['distance'], 'field': len(starters), 'entrants': rows, 'age_system': 'modern',
            'source_url': url, 'official_url': url, 'source_label': 'France Galop 官方赛果', 'source_type': 'france-galop',
            'additional_sources': expected.get('additional_sources', []),
            'earnings_currency': 'EUR' if int(day[:4]) >= 2002 else '', 'earnings_unit': 1}
