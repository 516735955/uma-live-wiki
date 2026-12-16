"""Read named people from the published racing hall directories."""
import re
import unicodedata
from datetime import datetime, date
from urllib.parse import urljoin, urlsplit

from bs4 import BeautifulSoup
from pipelines.racing_pipeline.sources import text

BASE = 'https://www.racingmuseum.org'


def japanese_year(value):
    value = unicodedata.normalize('NFKC', value).strip()
    match = re.fullmatch(r'(明治|大正|昭和|平成|令和|M|T|S|H|R)?(元|\d+)年?', value)
    if not match: return None
    year = 1 if match[2] == '元' else int(match[2])
    return year + {'明治':1867, 'M':1867, '大正':1911, 'T':1911, '昭和':1925, 'S':1925,
                   '平成':1988, 'H':1988, '令和':2018, 'R':2018}.get(match[1], 0)


def jra_directory(html, url):
    soup = BeautifulSoup(html, 'lxml'); entries = {}
    for anchor in soup.select('a[href]'):
        source = urljoin(url, anchor['href'])
        role = re.fullmatch(r'/gallery/dendo/(trainer|jockey)\d+\.html', urlsplit(source).path)
        if not role: continue
        label = unicodedata.normalize('NFKC', text(anchor))
        year = re.search(r'\(((?:明治|大正|昭和|平成|令和)(?:元|\d+)年)選出\)', label)
        name = re.sub(r'\s+|\(.*', '', label)
        if not name or not year: raise ValueError('JRA hall directory identity or year is missing')
        entries[source] = {'name': name, 'role': role[1], 'year': japanese_year(year[1]), 'directory_source': url}
    if not entries: raise ValueError('JRA hall people directory is missing')
    return entries


def jra_person(html, url, expected):
    from pipelines.racing_pipeline.facilities import japanese_calendar_day
    soup = BeautifulSoup(html, 'lxml')
    heading = soup.find('h3')
    name = re.sub(r'\s+|\(.*', '', unicodedata.normalize('NFKC', text(heading)))
    if name != expected['name']: raise ValueError('JRA hall person does not match the directory name')
    table = soup.select_one('table.people_data')
    fields = {text(row.find('th')): row.find('td') for row in table.select('tr') if row.find('th') and row.find('td')} if table else {}
    birthday = japanese_calendar_day(text(fields.get('生年月日')))
    if not birthday or not 1800 <= int(birthday[:4]) <= date.today().year:
        raise ValueError('JRA hall birthday is missing or outside the recorded lifetime')
    fields_profile = fields.get('主なプロフィール')
    license_period = ''; management_qualification = None
    for label in fields_profile.select('dt') if fields_profile else []:
        if text(label).lstrip('・') != ('騎手免許' if expected['role'] == 'jockey' else '調教師免許'): continue
        period = re.fullmatch(r'((?:明治|大正|昭和|平成|令和)?(?:元|\d+)年)(以前)?(?:[~～〜]|から)((?:明治|大正|昭和|平成|令和)?(?:元|\d+)年)(?:\((.*)\))?',
                              re.sub(r'\s+', '', unicodedata.normalize('NFKC', text(label.find_next_sibling('dd')))))
        if period:
            start = japanese_year(period[1]); end = japanese_year(period[3])
            if end and end < 1800:
                era = re.match(r'明治|大正|昭和|平成|令和', period[1])
                end = japanese_year(era[0] + period[3]) if era else None
            if start and end and int(birthday[:4]) < start <= end <= date.today().year:
                license_period = str(start)+('年以前' if period[2] else '')+'—'+str(end)+'年'
            qualification = re.fullmatch(r'((?:明治|大正|昭和|平成|令和)?(?:元|\d+)年)調教管理者資格取得', period[4] or '')
            if qualification: management_qualification = japanese_year(qualification[1])
    return {**expected, 'birthday': birthday, 'license_period': license_period,
            'management_qualification': management_qualification, 'source': url}


def jra_horse(html, url, expected_name, expected_year, expected_parents):
    """Read a hall profile after checking its name, birth year and ordered parents."""
    from pipelines.racing_pipeline.sources import pedigree_name
    parsed = urlsplit(url)
    if parsed.hostname not in ['www.jra.go.jp', 'jra.jp'] or not re.fullmatch(r'/gallery/dendo/horse\d+/', parsed.path):
        raise ValueError('JRA hall horse profile URL is invalid')
    soup = BeautifulSoup(html, 'lxml')
    tables = [table for table in soup.select('table') if text(table.find('caption')) == 'プロフィール']
    if len(tables) != 1: raise ValueError('JRA hall horse profile table is missing or ambiguous')
    fields = {text(row.find('th')): text(row.find('td')) for row in tables[0].select('tr') if row.find('th') and row.find('td')}
    birth = re.fullmatch(r'(\d{4})年(?:[（(].*[）)])?', fields.get('出生年', ''))
    parents = [fields.get('父', ''), fields.get('母', '')]
    if (pedigree_name(fields.get('馬名')) != pedigree_name(expected_name) or not birth
            or int(birth[1]) != expected_year or len(expected_parents) != 2
            or not all(parents) or any(pedigree_name(a) != pedigree_name(b) for a, b in zip(parents, expected_parents))):
        raise ValueError('JRA hall horse name, birth year or parents conflict with the prototype')
    earnings = re.fullmatch(r'([\d,]+)円', fields.get('獲得賞金', ''))
    record = re.fullmatch(r'\d+戦\d+勝', fields.get('競走成績', ''))
    owner = re.sub(r'氏$', '', fields.get('馬主', '')).strip()
    return {'name': fields['馬名'], 'born': int(birth[1]), 'parents': parents, 'owner': owner,
            'record': record[0] if record else '', 'earnings_yen': int(earnings[1].replace(',', '')) if earnings else None,
            'source': url}


def name_key(value):
    return re.sub(r'[^a-z0-9]', '', unicodedata.normalize('NFKD', value).casefold())


def directory(html, url):
    found = {}
    for link in BeautifulSoup(html, 'html.parser').select('a[href]'):
        target = urljoin(url, link['href'])
        role = re.fullmatch(r'/hall-of-fame/(jockey|trainer)/[^/]+/?', urlsplit(target).path)
        name = link.get_text(' ', strip=True)
        if urlsplit(target).hostname == 'www.racingmuseum.org' and role and name:
            found.setdefault((role[1], name_key(name)), set()).add(target)
    if not found:
        raise ValueError('American museum person directory is unavailable')
    return found


def person(html, url, expected_name):
    soup = BeautifulSoup(html, 'html.parser')
    heading = soup.find('h1')
    name = heading.get_text(' ', strip=True) if heading else ''
    if name_key(name) != name_key(expected_name):
        raise ValueError('American museum person does not match the full registered name')
    fields = {}
    for row in soup.select('.row'):
        cells = row.find_all('div', recursive=False)
        if len(cells) == 2 and cells[1].find('h4'):
            label = cells[0].get_text(' ', strip=True)
            if label in ['Born', 'Career', 'Inducted']:
                fields[label] = cells[1].get_text(' ', strip=True)
    birth = re.fullmatch(r'([A-Za-z.]+,?\s+\d{1,2},\s*\d{4})(?:,\s*(.+))?', fields.get('Born', ''))
    if not birth or not re.fullmatch(r'\d{4}', fields.get('Inducted', '')):
        raise ValueError('American museum birth or induction fields are missing')
    raw = re.sub(r'^([A-Za-z]+),\s*', r'\1 ', birth[1].replace('.', ''))
    birthday = None
    for pattern in ['%B %d, %Y', '%b %d, %Y']:
        try:
            birthday = datetime.strptime(raw, pattern).date().isoformat()
            break
        except ValueError:
            continue
    if not birthday:
        raise ValueError('American museum birth date is not recognized')
    career = fields.get('Career', '').replace('–', '-').replace('—', '-')
    if not re.fullmatch(r'\d{4}-(?:\d{4})?', career):
        raise ValueError('American museum career years are not recognized')
    images = [image for image in soup.select('img[src]')
              if '/sites/default/files/hall-of-fame/' in image['src'] and image.get('alt', '').strip()]
    portrait = next((image for image in images if not re.search(r'\b(?:and|at|in|aboard)\b', image['alt'], re.I)),
                    images[0] if images else None)
    caption = portrait['alt'] if portrait else ''
    credit = re.search(r'\(([^()]+)\)\s*$', caption)
    image_year = re.search(r'\b(?:18|19|20)\d{2}\b', caption)
    return {'name': name, 'birthday': birthday, 'birthplace': birth[2] or '', 'career': career,
            'inducted': int(fields['Inducted']), 'source': url,
            'image': urljoin(url, portrait['src']) if portrait else '', 'reported_caption': caption,
            'image_year': image_year[0] if image_year else '', 'credit': credit[1] if credit else ''}
