"""Read NAR's public horse careers and complete official result tables."""
import re
import unicodedata
from urllib.parse import parse_qs,urljoin,urlsplit
from bs4 import BeautifulSoup
from pipelines.racing_pipeline.sources import text,number,normalize_result_status,person_name
from pipelines.racing_pipeline.prizes import published_prizes

BASE='https://www.keiba.go.jp'

def parse_person(html,url):
    soup=BeautifulSoup(html,'html.parser')
    heading=soup.select_one('h4.odd_title:not(.mini)')
    table=soup.select_one('table.trainerinfo')
    if not heading or not table:raise ValueError('NAR person profile missing')
    name=re.sub(r'\s+','',text(heading))
    fields={}
    for row in table.select('tr'):
        cells=row.find_all(['th','td'],recursive=False)
        if len(cells)==2 and text(cells[0]) in ['所属','所属厩舎','生年月日','初騎乗日','初出走日','初勝利日']:
            fields[text(cells[0])]=text(cells[1])
    if not fields.get('生年月日'):raise ValueError('NAR person birth date missing')
    reading=text(soup.select_one('h4.odd_title.mini')).strip('（）()')
    return {'name':name,'reading':reading,'fields':fields,'source':url,
        'role':'trainer' if '/TrainerMark?' in url else 'jockey',
        'status':'retired' if '引退' in text(heading.find_parent('ul',class_='horseinfo')) else 'active'}

def identity(url):
    query=parse_qs(urlsplit(url).query)
    date=query.get('k_raceDate',[''])[0].replace('/','')
    course=query.get('k_babaCode',[''])[0];race=query.get('k_raceNo',[''])[0]
    return f'jbis-{date}-{200+int(course)}-{int(race):02}' if date and course and race else ''

def horse_link(cell):
    anchor=cell.select_one('a[href*="k_lineageLoginCode"]')
    if not anchor:return {}
    url=urljoin(BASE,anchor['href']);key=parse_qs(urlsplit(url).query)['k_lineageLoginCode'][0]
    return {'name':text(anchor),'url':url,'nar_id':key}

def parse_record(html,url):
    soup=BeautifulSoup(html,'html.parser');table=soup.select_one('.HorseMarkInfo_table')
    if not table:raise ValueError('NAR horse career missing')
    rows=[]
    for row in table.select('tr'):
        cells=row.find_all('td',recursive=False)
        if len(cells)!=23:continue
        anchor=cells[3].select_one('a[href*="RaceMarkTable"]')
        target=urljoin(BASE,anchor['href']) if anchor else ''
        if not target:continue
        rows.append({'race_id':identity(target),'source_url':target,'record_source':url,
            'date':text(cells[0]).replace('/','-'),'track':text(cells[1]),'name':text(anchor),
            'grade':'','surface':'芝' if '芝' in text(cells[8]) else 'ダ','distance':number(text(cells[5])), 'weather':text(cells[6]),'condition':text(cells[7]),
            'field':number(text(cells[9])),'frame':number(text(cells[10])),'number':number(text(cells[11])),
            'popularity':number(text(cells[12])),'place':text(cells[13]),'time':text(cells[14]),
            'time_difference':text(cells[15]),'last_3f':text(cells[16]),'bodyweight':text(cells[17]),
            'jockey':{'name':person_name(text(cells[18])),'url':''},
            'weight':number(text(cells[19])),'trainer':text(cells[20]),
            'earnings':number(text(cells[21]))/10000 if number(text(cells[21])) is not None else None,
            'earnings_currency':'JPY','earnings_unit':10000})
    if not rows:raise ValueError('NAR horse career contains no linked records')
    return rows

def parse_heading(soup):
    original_name=text(soup.select_one('h3'))
    name=unicodedata.normalize('NFKC',original_name)
    edition=re.match(r'第(\d+)回\s*',name)
    if edition:name=name[edition.end():]
    formal=re.search(r'(?:Jpn|G)(?:III|II|I)(?=[A-G](?:\d|級)|[^A-Za-z]|$)',name)
    local=re.search(r'\(((?:S|H|M|KJ)(?:[123]|III|II|I))\)',name)
    marker=formal or local
    conditions=''
    if marker:
        conditions=name[marker.end():].lstrip(')） ').strip()
        name=name[:marker.start()].rstrip('(（ ')
        name=re.sub(r'\((?:S|H|M|KJ)(?:[123]|III|II|I)\)','',name).strip()
    else:
        suffix=re.search(r'(?:[A-G][1-9]\d?|\d+(?:歳|上)|オープン|一般)(?=\s|オープン|重賞|以上|下|\(|$)',name)
        if suffix and suffix.start():
            conditions=name[suffix.start():].strip();name=name[:suffix.start()].strip()
    return {'name':name,'grade':formal[0] if formal else local[1] if local else '',
            'conditions':conditions,'edition':int(edition[1]) if edition else None,
            'local_grade':local[1] if local else '', 'source_heading':original_name}


def parse_result(html,url):
    soup=BeautifulSoup(html,'html.parser');table=soup.select_one('table:has(th.d):has(th.p)')
    if not table:raise ValueError('NAR complete result table missing')
    entries=[]
    for row in table.select('tr'):
        raw_cells=row.find_all('td',recursive=False)
        columns={cell.get('class',[''])[0]:cell for cell in raw_cells}
        if not all(key in columns for key in ['a','b','c','d','f','g','h','i','j','k','l','o']):continue
        cells=[columns.get(key) for key in 'abcdefghijklmnop']
        horse=horse_link(cells[3])
        if not horse:raise ValueError('NAR result horse identity missing')
        jockey=cells[7].select_one('a[href]');trainer=cells[8].select_one('a[href]')
        entries.append({'place':text(cells[0]),'frame':number(text(cells[1])),'number':number(text(cells[2])),
            'horse':horse,'nar_id':horse['nar_id'],'affiliation':text(cells[4]),'sex_age':text(cells[5]),
            'weight':number(text(cells[6])),'jockey':{'name':person_name(text(jockey)),'url':urljoin(BASE,jockey['href']) if jockey else ''},
            'trainer':text(trainer),'trainer_url':urljoin(BASE,trainer['href']) if trainer else '',
            'bodyweight':text(cells[9]),'time':text(cells[10]),'margin':text(cells[11]),'last_3f':text(cells[12]),
            'passing':text(cells[13]),'popularity':number(text(cells[14])),'odds':number(text(cells[15])),
            'earnings':None,'sire':{},'dam':{}})
        normalize_result_status(entries[-1])
    if not entries:raise ValueError('NAR result contains no entrants')
    main=text(soup)
    distance=re.search(r'(ダート|芝)\s*(?:左|右)?\s*([\d,]+)[ｍm]',main)
    weather=re.search(r'天候[：:]\s*(\S+)',main);going=re.search(r'馬場[：:]\s*(\S+)',main)
    key=identity(url);date=key.split('-')[1]
    return {'id':key,'date':f'{date[:4]}-{date[4:6]}-{date[6:]}',**parse_heading(soup),
        'number':int(key.split('-')[-1]),'source_url':url,'source_language':'ja','heading':text(soup.select_one('h4')),
        'distance':int(distance[2].replace(',','')) if distance else None,
        'surface':distance[1] if distance else '', 'weather':weather[1] if weather else '',
        'condition':going[1] if going else '', 'published_prizes':published_prizes(soup,url), 'entrants':entries}

def parse_horse(html,url):
    soup=BeautifulSoup(html,'html.parser');table=soup.select_one('.horse_info_table')
    if not table:raise ValueError('NAR horse profile missing')
    fields={}
    heading=soup.select_one('h4')
    if heading:
        summary=text(heading.parent.parent)
        sex=re.search(r'(?:^|\s)(牡|牝|セン)(?:\s|$)',summary)
        if sex:fields['性別']=sex[1]
    for row in table.select('tr'):
        cells=row.find_all(['td','th'],recursive=False)
        for i,cell in enumerate(cells[:-1]):
            label=text(cell)
            if label in ['生年月日','毛色','産地','調教師','生産牧場']:fields[label]=text(cells[i+1])
    blood=next((t for t in soup.select('table') if '血統表' in text(t)),None)
    if blood:
        for row in blood.select('tr'):
            cells=row.find_all(['td','th'],recursive=False)
            for i,cell in enumerate(cells[:-1]):
                if text(cell) in ['父','母']:fields[text(cell)]=text(cells[i+1])
    return {'id':parse_qs(urlsplit(url).query).get('k_lineageLoginCode',[''])[0],
        'name':text(soup.select_one('h4')),'profile':fields,'source_url':url}
