"""Read the public JRA result archive and its registered horse identities."""
import re
import unicodedata
from datetime import date
from urllib.parse import urljoin
from bs4 import BeautifulSoup
from pipelines.racing_pipeline.sources import text, number
from pipelines.racing_pipeline.prizes import published_prizes


def race_title(value):
    """Decode the JRA archive's private-use spelling of 逢 in race titles."""
    return str(value or '').replace('\ue60e', '逢')


def wasj_news_links(html, source):
    """Discover the participant biographies linked from an annual JRA news index."""
    from urllib.parse import urlsplit
    soup = BeautifulSoup(html, 'lxml')
    if urlsplit(source).hostname != 'japanracing.jp' or not re.search(r'/news/20\d{2}\.html$', source):
        raise ValueError('JRA jockey news index is not an annual archive')
    if not soup.title or not re.search(r'News.*Horse Racing in Japan', text(soup.title)):
        raise ValueError('JRA annual news index is missing')
    years = {urljoin(source, option['value']) for option in soup.select('#selectVer option[value]')
             if re.fullmatch(r'20\d{2}\.html', option['value'])}
    articles = {urljoin(source, anchor['href']) for anchor in soup.select('a[href]')
                if re.fullmatch(r'20\d{2} World All-Star Jockeys\s*[-–]\s*outline and jockey profiles', text(anchor), re.I)
                and re.fullmatch(r'https://japanracing\.jp/_news20\d{2}/\d{6}\.html', urljoin(source, anchor['href']))}
    return sorted(years, reverse=True), sorted(articles)


def wasj_profiles(html, source, wanted=None):
    """Read named portraits and full birth dates; exclude season earnings and results."""
    from pipelines.racing_pipeline.hkjc import person_key
    from urllib.parse import urlsplit
    from datetime import datetime
    if not re.fullmatch(r'https://japanracing\.jp/_news(20\d{2})/\d{6}\.html', source):
        raise ValueError('JRA jockey biography URL is not a news article')
    soup = BeautifulSoup(html, 'lxml')
    if not re.search(r'20\d{2} World All-Star Jockeys\s*[-–]\s*outline and jockey profiles', text(soup), re.I):
        raise ValueError('JRA participant biography heading is missing')
    profiles = {}
    for label in soup.find_all('td'):
        if text(label) != 'Date of Birth': continue
        row = label.find_parent('tr')
        table = row.find_parent('table').find_parent('table') if row else None
        if not table: raise ValueError('JRA participant biography table is missing')
        names = [text(node) for node in table.select('strong')]
        cells = row.find_all('td', recursive=False)
        if len(names) != 1 or len(cells) != 3:
            raise ValueError('JRA participant name or birth date is ambiguous')
        if wanted is not None and person_key(names[0]) not in wanted: continue
        dated = re.sub(r'^([A-Za-z]+),\s*(\d{1,2},)', r'\1 \2', text(cells[-1]))
        try: birthday = datetime.strptime(dated, '%B %d, %Y').date().isoformat()
        except ValueError: raise ValueError('JRA participant full birth date is missing') from None
        portraits = [urljoin(source, image['src']) for image in table.select('img[src][alt]')
                     if person_key(image['alt']) == person_key(names[0])
                     and urlsplit(urljoin(source, image['src'])).hostname == 'japanracing.jp']
        if len(portraits) != 1:
            raise ValueError('JRA portrait name conflicts with the participant')
        name = person_key(names[0])
        if name in profiles: raise ValueError('JRA participant identity is duplicated')
        credit = next((text(cell)[6:].strip() for cell in table.select('td') if text(cell).startswith('Photo:')), '')
        profiles[name] = {'en': names[0], 'birthday': birthday, 'image': portraits[0], 'credit': credit, 'source': source}
    if not profiles and wanted is None: raise ValueError('JRA participant biographies are missing')
    return profiles


def japancup_people(payload, source):
    """Read only the named trainer and jockey birth dates in Japan Cup profiles."""
    from datetime import datetime
    from pipelines.racing_pipeline.hkjc import person_key
    from pipelines.racing_pipeline.race_terms import pdf_text
    if not re.fullmatch(r'https://japanracing\.jp/(?:_news20\d{2}/(?:pdf/)?|en/japancup/news_results/news20\d{2}/pdf/)\d{6}(?:-\d+)?\.(?:html|pdf)(?:\?[^#]*)?', source):
        raise ValueError('Japan Cup person source is not an official profile article')
    entries = []
    if isinstance(payload, bytes):
        body = pdf_text(payload)
        if not re.search(r'The\s+(?:\d+(?:st|nd|rd|th)\s+)?(?:Running of\s+The\s+)?Japan Cup', body[:500], re.I) or not any(label in body[:500] for label in ['THE JAPAN RACING ASSOCIATION', 'Profile of Japanese Horses']):
            raise ValueError('Japan Cup press information title is missing')
        for marker in re.finditer(r'^\[(Trainer|Jockey)\]\s+([^\n]+)\n\s*Date of Birth\s*:\s*([^\n]+)', body, re.M):
            entries.append((marker[1].lower(), marker[2].strip(), marker[3].strip(), ''))
    else:
        soup = BeautifulSoup(payload, 'lxml')
        if not soup.title or not re.search(r'Japan Cup.*Profile', text(soup.title), re.I):
            raise ValueError('Japan Cup horse profile title is missing')
        for heading in soup.select('strong'):
            named = re.fullmatch(r'\[(Trainer|Jockey)\]\s+(.+)', text(heading))
            if not named: continue
            table = heading.find_next_sibling('table')
            if not table: raise ValueError('Japan Cup named person table is missing')
            dates = [row for row in table.select('tr') if row.find('td', recursive=False) and text(row.find('td', recursive=False)) == 'Date of Birth']
            if len(dates) != 1: raise ValueError('Japan Cup person full birth date is missing or ambiguous')
            cells = dates[0].find_all('td', recursive=False)
            if len(cells) < 3 or text(cells[1]) != ':': raise ValueError('Japan Cup birth date columns changed')
            images = [urljoin(source, image['src']) for image in table.select('img[src][alt]') if person_key(image['alt']) == person_key(named[2])]
            entries.append((named[1].lower(), named[2], text(cells[2]), images[0] if len(images) == 1 else ''))
    profiles = {}
    for role, name, dated, image in entries:
        try: birthday = datetime.strptime(dated, '%B %d, %Y').date().isoformat()
        except ValueError: raise ValueError('Japan Cup full person birth date is invalid') from None
        key = (role, person_key(name))
        if key in profiles and profiles[key]['birthday'] != birthday:
            raise ValueError('Repeated Japan Cup person birth dates conflict')
        profiles[key] = {'en': name, 'role': role, 'birthday': birthday, 'image': image, 'source': source}
    if not profiles: raise ValueError('Japan Cup named person biographies are missing')
    return profiles


def retrospective_horse(html, url, horse, expected_profile):
    """Read a horse's own career from the Racing Viewer memorial collection."""
    from pipelines.racing_pipeline.sources import profile_identity, pedigree_name
    soup = BeautifulSoup(html, 'lxml')
    heading = soup.find('h2')
    name = heading.get_text('\n', strip=True).splitlines()[-1] if heading else ''
    if pedigree_name(name) != pedigree_name(horse['ja']):
        raise ValueError('Racing Viewer horse heading conflicts with the prototype')
    summary = next((p for p in soup.select('p') if re.search(r'\d{4}年.*生', text(p)) and re.search(r'母\s', text(p))), None)
    lines = [unicodedata.normalize('NFKC', line) for line in summary.stripped_strings] if summary else []
    body = '\n'.join(lines)
    birthday = re.search(r'(\d{4})年\s*(\d+)月\s*(\d+)日?生', body)
    father = re.search(r'^父\s+(.+)$', body, re.M)
    mother = re.search(r'^母\s+(.+?)(?:\(父|$)', body, re.M)
    if not birthday or not father or not mother: raise ValueError('Racing Viewer horse identity is incomplete')
    profile = {'生年月日': date(*map(int, birthday.groups())).isoformat(), '父': father[1], '母': mother[1].strip()}
    identity = profile_identity(name, profile)
    if not identity or identity != profile_identity(horse['ja'], expected_profile):
        raise ValueError('Racing Viewer birthday or parent pair conflicts with the prototype')
    table = soup.select_one('table.table_race')
    labels = [text(th) for th in table.select('th')] if table else []
    expected = ['映像', '日付', '開催', 'R', 'レース名', '距離', '芝・ダート', '馬場状態', '頭数', '馬番', '人気', '着順', 'タイム', '騎手', '上り3F', '1(2)着馬']
    if labels != expected: raise ValueError('Racing Viewer career columns changed')
    records = []
    for row in table.select('tr'):
        cells = row.find_all('td', recursive=False)
        if not cells: continue
        if len(cells) != len(expected): raise ValueError('Racing Viewer career row is incomplete')
        values = [unicodedata.normalize('NFKC', text(cell)) for cell in cells]
        day = re.fullmatch(r'(\d{4})\.(\d+)\.(\d+)', re.sub(r'\s+', '', values[1]))
        if not day or not values[4] or not number(values[5]): raise ValueError('Racing Viewer race identity is incomplete')
        records.append({'date': date(*map(int, day.groups())).isoformat(), 'track': values[2], 'race_number': number(values[3]),
                        'name': values[4], 'distance': number(values[5]), 'surface': values[6], 'condition': values[7],
                        'field': number(values[8]), 'number': number(values[9]), 'popularity': number(values[10]),
                        'place': values[11], 'time': values[12], 'jockey': {'name': values[13], 'url': ''},
                        'last_3f': values[14], 'source_url': url})
    if not records or len({row['date'] for row in records}) != len(records):
        raise ValueError('Racing Viewer career is empty or contains duplicate dates')
    return {'name': name, 'profile': profile, 'records': records, 'source': url}


def action_url(element,url):
    action=element.get('onclick','') if element else ''
    command=re.search(r"'([^']+)',\s*'([^']+)'",action)
    return urljoin(url,command[1])+'?CNAME='+command[2] if command else ''

def parse_jra_person(html,url):
    soup=BeautifulSoup(html,'html.parser')
    fields={text(dl.find('dt')):text(dl.find('dd')) for dl in soup.select('dl') if dl.find('dt') and dl.find('dd')}
    if fields.get('免許取得年') and not fields.get('初免許年'): fields['初免許年'] = fields['免許取得年']
    allowed=['生年月日','初免許年','出身地','所属','所属厩舎']
    fields={key:value for key,value in fields.items() if key in allowed and value}
    if not fields.get('生年月日'):raise ValueError('JRA person birth date missing')
    retired=re.search(r'(\d{4}年\s*\d{1,2}月\s*\d{1,2}日)引退',text(soup))
    if retired:fields['引退年月日']=retired[1]
    image=next((img for img in soup.select('img[src]') if re.search(r'(騎手|調教師).*写真',img.get('alt','')) and not re.search(r'no.?image|dummy',img['src'],re.I)),None)
    heading = soup.select_one('h1 .txt')
    name = ''.join(heading.find_all(string=True, recursive=False)).strip() if heading else ''
    return {'name':name,'fields':fields,'retrieval_url':url,'source':'https://www.jra.go.jp/datafile/meikan/',
        'image':urljoin(url,image['src']) if image else '',
        'status':'retired' if soup.select_one('.retired') else 'active'}


def parse_jra_result(html, url, race_id):
    soup = BeautifulSoup(html, 'html.parser')
    table = soup.select_one('table:has(th.horse)')
    if not table:
        raise ValueError('JRA complete result table missing')
    header = table.select_one('.race_header')
    entrants = []
    for row in table.select('tbody > tr'):
        cells = {cell.get('class', [''])[0]:cell for cell in row.find_all('td', recursive=False)}
        if 'horse' not in cells:
            continue
        anchor = cells['horse'].select_one('a[href]')
        horse_url = urljoin(url,anchor['href']) if anchor else ''
        registered = re.search(r'pw01dud(?:00|10)(\d{10})', horse_url)
        if not registered:
            raise ValueError('JRA entrant has no registered horse identity')
        frame = cells.get('waku').select_one('img[alt]') if cells.get('waku') else None
        entrants.append({'place':text(cells.get('place')),'frame':number(frame['alt']) if frame else None,
            'number':number(text(cells.get('num'))),'horse':{'name':text(anchor),'url':horse_url},
            'registered_id':registered[1], 'sex_age':text(cells.get('age')),
            'jockey':{'name':text(cells.get('jockey')),'url':action_url(cells['jockey'].select_one('a'),url)},'trainer':text(cells.get('trainer')),
            'trainer_url':action_url(cells['trainer'].select_one('a'),url),
            'weight':number(text(cells.get('weight'))),'time':text(cells.get('time')),
            'margin':text(cells.get('margin')),'passing':text(cells.get('corner')),
            'last_3f':text(cells.get('f_time')),'bodyweight':text(cells.get('h_weight')),
            'popularity':number(text(cells.get('pop'))),'odds':number(text(cells.get('odds'))),
            'earnings':None,'sire':{},'dam':{},'affiliation':''})
    if not entrants:
        raise ValueError('JRA result contains no entrants')
    name = race_title(text(header.select_one('.race_name')))
    grade = header.select_one('.grade_icon img')
    course = text(header.select_one('.course'))
    surface = '芝' if '芝' in course else 'ダート' if 'ダート' in course else '障害' if '障' in course else ''
    distance = re.search(r'([\d,]+)\s*メートル',course)
    start = text(header.select_one('.time strong')).replace('時',':').replace('分','')
    return {'id':race_id,'name':name,'grade':grade['alt'] if grade else '',
        'date':race_id.split('-')[1][:4]+'-'+race_id.split('-')[1][4:6]+'-'+race_id.split('-')[1][6:],
        'number':int(race_id.split('-')[-1]),'heading':text(header.select_one('.date')),
        'conditions':text(header.select_one('.type')),'distance':int(distance[1].replace(',','')) if distance else None,
        'surface':surface,'weather':text(header.select_one('.weather .txt')),
        'condition':text(header.select_one('.turf .txt') or header.select_one('.dirt .txt')),
        'start_time':start,'source_url':url,'source_language':'ja','published_prizes':published_prizes(soup,url),'entrants':entrants}


def parse_jra_horse(html,url,include_records=True):
    soup=BeautifulSoup(html,'html.parser')
    registered=re.search(r'pw01dud(?:00|10)(\d{10})',url)
    title=soup.select_one('h1 .txt:has(.name_en)')
    name=''.join(title.find_all(string=True,recursive=False)).strip() if title else ''
    english=text(title.select_one('.name_en')) if title else ''
    table=soup.select_one('table:has(td.date):has(td.race)')
    if not registered or include_records and table is None: raise ValueError('JRA horse career missing')
    profile={};parent_links={}
    for dl in soup.select('dl'):
        dt,dd=dl.find('dt'),dl.find('dd')
        if dt and dd:
            if text(dt)=='母':
                source=action_url(dd.select_one('.sanku a'),url)
                identity=re.search(r'pj01snk(?:00|10)(\d+)',source)
                if identity:
                    parent_links['dam']={'id':'jra-broodmare-'+identity[1],'source_url':source}
            for extra in dd.select('.sanku'): extra.decompose()
            profile[text(dt)]=text(dd)
    heading=title.find_parent('h1') if title else None
    for notice in heading.select('.opt > span') if heading else []:
        removed=re.fullmatch(r'抹消年月日\s*(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日',
                             unicodedata.normalize('NFKC',text(notice)))
        if removed:
            try: profile['登録抹消日']=date(*map(int,removed.groups())).isoformat()
            except ValueError: pass
    records=[]
    if not include_records:
        return {'id':registered[1],'source_url':url,'profile':profile,'name':name,'en':english,'records':[],'parent_links':parent_links}
    for row in table.select('tbody > tr'):
        cells=row.find_all('td',recursive=False)
        if len(cells)<14: continue
        race_date=re.search(r'(\d{4})年(\d+)月(\d+)日',text(cells[0]))
        if not race_date: continue
        anchor=cells[2].select_one('a[href*="accessS"]')
        target=urljoin(url,anchor['href']) if anchor else ''
        identity=re.search(r'pw01sde10(\d{2})(\d{4})(\d{2})(\d{2})(\d{2})(\d{8})',target)
        race_id=f'jbis-{identity[6]}-{100+int(identity[1])}-{identity[5]}' if identity else ''
        grade=cells[2].select_one('img[alt]')
        distance=re.search(r'(芝|ダ|障)(\d+)',text(cells[3]))
        jockey=cells[8].select_one('a')
        action=jockey.get('onclick','') if jockey else ''
        command=re.search(r"'([^']+)',\s*'([^']+)'",action)
        jockey_url=urljoin(url,command[1])+'?CNAME='+command[2] if command else ''
        records.append({'race_id':race_id,'source_url':target,'record_source':url,
            'date':f'{int(race_date[1])}-{int(race_date[2]):02}-{int(race_date[3]):02}',
            'track':text(cells[1]),'name':race_title(text(anchor or cells[2])),'grade':grade['alt'] if grade else '',
            'surface':distance[1] if distance else '', 'distance':int(distance[2]) if distance else None,
            'condition':text(cells[4]),'field':number(text(cells[5])),'popularity':number(text(cells[6])),
            'place':text(cells[7]),'jockey':{'name':text(jockey or cells[8]),'url':jockey_url},
            'weight':number(text(cells[9])),'bodyweight':text(cells[10]),'time':text(cells[11]),
            'earnings':None,'earnings_currency':'JPY','earnings_unit':10000})
    return {'id':registered[1],'source_url':url,'profile':profile,'name':name,'en':english,'records':records,'parent_links':parent_links}
