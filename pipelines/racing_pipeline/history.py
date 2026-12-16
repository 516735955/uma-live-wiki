"""Read complete result tables in JRA's public historical race archive."""
import re
import unicodedata
from bs4 import BeautifulSoup
from pipelines.racing_pipeline.sources import text,number

COURSES={'札幌':101,'函館':102,'福島':103,'新潟':104,'東京':105,'中山':106,'中京':107,'京都':108,'阪神':109,'小倉':110}

def official_edition_fields(html, race):
    """Read JRA's historical and current result layouts, including grouped weight columns."""
    from pipelines.racing_pipeline.sources import pedigree_name
    soup = BeautifulSoup(html, 'html.parser')
    clean = lambda value: unicodedata.normalize('NFKC', value).strip()
    page = clean(' '.join(soup.stripped_strings))
    year, month, day = map(int, race['date'].split('-'))
    date = re.search(rf'{year}年(?:\s*\d+回[^()\s]+\d+日\s*\()?\s*{month}月\s*{day}日', page)
    if not date or not race.get('distance') or race.get('course') not in COURSES:
        return {}, []
    header = page[date.start():date.end()+550]
    distance = re.search(r'([\d,]+)\s*(?:メートル|m)\b', header)
    if not distance or int(distance[1].replace(',', '')) != race['distance'] or race['course'] not in header:
        return {}, []
    for tr in soup.select('tr'):
        cells = tr.find_all(['td','th'], recursive=False)
        names = [re.sub(r'\s+', '', clean(text(c))) for c in cells]
        if not {'馬名','馬番','着順','タイム'}.issubset(names):
            continue
        headers = [name for name,c in zip(names,cells) for _ in range(int(c.get('colspan',1)))]
        table = tr.find_parent('table')
        break
    else:
        return {}, []
    observed = {}
    for tr in table.find_all('tr'):
        if tr.find_parent('table') is not table: continue
        values = [clean(text(c)) for c in tr.find_all('td',recursive=False) for _ in range(int(c.get('colspan',1)))]
        if len(values) != len(headers): continue
        row = {}
        for key,val in zip(headers,values):
            if val: row[key] = (row.get(key,'')+' '+val).strip()
        if not row.get('馬番','').isdigit() or not row.get('着順','').isdigit(): continue
        ident = (int(row['馬番']), row['着順'], pedigree_name(row.get('馬名','')))
        observed[ident] = row
    def identity(row):
        return (row.get('number'), str(row['place']), pedigree_name(row['horse']['name']))
    if not any(str(r['place']) == '1' and identity(r) in observed for r in race['entrants']):
        return {}, []
    conditions = {}
    for key,pattern in [('weather',r'天候\s*:?\s*(小雨|小雪|晴|曇|雨|雪)'),('condition',r'(?:芝|ダート)\s*:?\s*(稍重|不良|良|重)')]:
        match = re.search(pattern, header)
        if match and not race.get(key): conditions[key] = match[1]
    start = re.search(r'発走(?:時刻)?\s*:?\s*(\d{1,2})[:時](\d{2})', header)
    if start and not race.get('start_time'): conditions['start_time'] = f'{int(start[1]):02}:{start[2]}'
    updates = []
    for runner in race['entrants']:
        source = observed.get(identity(runner))
        if not source: continue
        fields = {}
        for key,title,pattern in [('time','タイム',r'\d+:\d{2}\.\d+'),('last_3f','推定上り',r'\d{2}\.\d+'),
                                  ('passing','コーナー通過順位',r'\d+(?:[-\s]+\d+)*'),('popularity','単勝人気',r'\d+')]:
            v = source.get(title,'')
            if runner.get(key) in (None,'','-','---') and re.fullmatch(pattern,v):
                fields[key] = int(v) if key == 'popularity' else v
        weight = source.get('馬体重(増減)',source.get('馬体重',''))
        body = re.fullmatch(r'(\d{3,4})(?:kg)?(?:\s*\(?([+-]?\d+)\)?)?',weight,re.I)
        if body and runner.get('bodyweight') in (None,'','-','---'):
            fields['bodyweight'] = body[1] + (f'({body[2]})' if body[2] is not None else '')
        if fields: updates.append((runner,fields))
    return conditions, updates

def parse_result(html,url):
    soup=BeautifulSoup(html,'html.parser')
    table=None;headers=[]
    for candidate in soup.select('table'):
        first=candidate.find('tr')
        names=[re.sub(r'\s+','',text(cell)) for cell in first.find_all(['th','td'],recursive=False)] if first else []
        if '馬名' in names and '着順' in names:
            table=candidate;headers=names;break
    if table is None:raise ValueError('JRA historical complete result table missing')
    metadata=table.find_previous('table')
    heading=unicodedata.normalize('NFKC',text(metadata))
    date=re.search(r'(\d{4})年.*?\(\s*(\d+)月\s*(\d+)日\)',heading)
    if not date:raise ValueError('JRA historical race date missing')
    day=f'{int(date[1])}-{int(date[2]):02}-{int(date[3]):02}'
    course=next((name for name in COURSES if name in heading),'')
    race_no=re.search(r'(\d+)\s*R',heading)
    if not course or not race_no:raise ValueError('JRA historical venue or race number missing')
    race_id=f'jbis-{day.replace("-","")}-{COURSES[course]}-{int(race_no[1]):02}'
    title=next((text(node) for node in metadata.select('b,h1,h2') if re.search(r'第\s*\d+回',unicodedata.normalize('NFKC',text(node)))),'')
    title=unicodedata.normalize('NFKC',title)
    edition=re.search(r'第\s*(\d+)回',title)
    name=re.sub(r'^第\s*\d+回\s*','',title)
    grade=re.search(r'\(?\s*(G[IV]+)\s*\)?',name)
    if grade:name=name[:grade.start()].strip()
    if not name:raise ValueError('JRA historical race title missing')
    series_name='天皇賞（春）' if name=='天皇賞' and '/haruten/' in url else '天皇賞（秋）' if name=='天皇賞' and '/akiten/' in url else name
    distance=re.search(r'([\d,]+)\s*m',heading)
    weather=re.search(r'天候[:：]\s*(\S+)',heading)
    condition=re.search(r'(?:芝|ダート)[:：]\s*(\S+)',heading)
    start=re.search(r'発走\s*(\d{1,2}:\d{2})',heading)
    published_prizes = []
    for cell in metadata.select('td:has(.syokin)'):
        caption = re.match(r'^(本賞金|付加賞)\s*:', unicodedata.normalize('NFKC', text(cell)))
        if not caption or not re.search(r'万\s*円$', text(cell)):
            continue
        amounts = [number(re.sub(r'万$', '', text(value).strip())) for value in cell.select('.syokin')]
        if not amounts or any(amount is None for amount in amounts):
            continue
        base = caption[1] == '本賞金'
        published_prizes.append({'kind': 'base' if base else 'additional', 'title': '本赏金' if base else '付加赏',
            'currency': 'JPY', 'unit': 10000, 'source_url': url,
            'amounts': [{'place': place, 'amount': amount} for place, amount in enumerate(amounts, 1)]})
    entrants=[]
    for index,row in enumerate(table.find_all('tr')[1:]):
        cells=row.find_all(['td','th'],recursive=False)
        expanded=[]
        for cell in cells:
            expanded.extend([cell]+[None]*(int(cell.get('colspan',1))-1))
        if len(expanded)!=len(headers):continue
        fields=dict(zip(headers,expanded))
        horse=text(fields.get('馬名'))
        if not horse:continue
        age=text(fields.get('齢'));sex=text(fields.get('性'))
        sex_age=sex+age if sex and age else text(fields.get('性齢'))
        entrants.append({'place':text(fields.get('着順')),'frame':number(text(fields.get('枠') or fields.get('枠番'))),
            'number':number(text(fields.get('馬番'))),'horse':{'name':horse,'url':''},
            'source_horse_id':race_id+'-entrant-'+str(index+1),'sex_age':sex_age,
            'jockey':{'name':text(fields.get('騎手')),'url':''},'trainer':text(fields.get('調教師')),
            'weight':number(text(fields.get('斤量'))),'time':text(fields.get('タイム')),'margin':text(fields.get('着差')),
            'popularity':number(text(fields.get('単勝人気') or fields.get('人気'))),
            'odds':number(text(fields.get('単勝'))) if '単勝人気' not in fields else None,
            'bodyweight':text(fields.get('馬体重')),'passing':'','last_3f':'','earnings':None,'sire':{},'dam':{}})
    if not entrants:raise ValueError('JRA historical result contains no entrants')
    field=sum(row['place'] not in ['取消','除外','競走除外','出走取消'] for row in entrants)
    return {'id':race_id,'date':day,'name':name,'series_name':series_name,'grade':grade[1] if grade else '',
        'edition':int(edition[1]) if edition else None,'number':int(race_no[1]),'course':course,
        'distance':int(distance[1].replace(',','')) if distance else None,'surface':'芝' if '芝' in heading else 'ダート',
        'weather':weather[1] if weather else '','condition':condition[1] if condition else '',
        'start_time':start[1] if start else '','source_url':url,'source_language':'ja','conditions':'',
        'field':field,'entrants':entrants,'published_prizes':published_prizes}
