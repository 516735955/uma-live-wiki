"""Read linked careers and full graded results in the public Ahonoora archive."""
import re
import unicodedata
from pathlib import PurePosixPath
from urllib.parse import urljoin,urlparse
from bs4 import BeautifulSoup
from racing_pipeline.sources import text,number
from racing_pipeline.history import COURSES

def table_with(soup,label):
    for table in soup.select('table'):
        first=table.find('tr',recursive=False)
        cells=[text(cell) for cell in first.find_all(['th','td'],recursive=False)] if first else []
        if label in cells:return table,cells
    raise ValueError('Public archive table missing: '+label)

def profile(html,url):
    soup=BeautifulSoup(html,'lxml')
    table,headers=table_with(soup,'馬名')
    facts={}
    for row in table.find_all('tr',recursive=False):
        cells=row.find_all(['th','td'],recursive=False)
        if len(cells)==2:facts[text(cells[0])]=text(cells[1])
    date=re.search(r'(\d{4})\s*[.]\s*(\d+)\s*[.]\s*(\d+)',facts.get('生年月日',''))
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
            cells.extend([cell]+[None]*(int(cell.get('colspan',1))-1))
        if len(cells)!=len(headers):continue
        fields=dict(zip(headers,cells));raw=text(fields['年月日'])
        date=re.fullmatch(r'(?:(\d{4})\s*[.]\s*)?(\d+)\s*[.]\s*(\d+)',raw)
        if not date:continue
        year=int(date[1]) if date[1] else year
        if not year:raise ValueError('Public career year missing')
        link=fields['レース名'].find('a',href=True)
        distance=re.search(r'([TDJS芝ダ障])\s*(\d+)',text(fields['距離']))
        records.append({'date':f'{year}-{int(date[2]):02}-{int(date[3]):02}',
            'name':text(fields['レース名']),'grade':text(fields.get('格')) if re.fullmatch(r'(?:G|Jpn)[IV]+',text(fields.get('格'))) else '',
            'conditions':text(fields.get('格')),
            'track':text(fields['競馬場']),'place':re.sub(r'着$','',text(fields['着順'])),
            'field':number(text(fields.get('頭数'))),'number':number(text(fields.get('枠順') or fields.get('馬番'))),
            'popularity':number(text(fields.get('人気'))),'jockey':{'name':text(fields.get('騎手')),'url':''},
            'weight':number(text(fields.get('斤量'))),'distance':int(distance[2]) if distance else None,
            'surface':{'T':'芝','D':'ダート','J':'障','S':'障'}.get(distance[1],distance[1]) if distance else '',
            'condition':text(fields.get('馬場')),'time':text(fields.get('タイム')),
            'source_url':urljoin(url,link['href']) if link else url,'race_id':''})
    return {'name':facts.get('馬名',''),'birthday':birthday,'parents':parents,'profile':facts,'records':records,'source_url':url}

def result(html,url):
    soup=BeautifulSoup(html,'lxml');table,headers=table_with(soup,'着順')
    metadata=unicodedata.normalize('NFKC',text(table.find_previous('table')))
    date=re.search(r'(\d{4})\s*[/.]\s*(\d+)\s*[/.]\s*(\d+)',metadata)
    if not date:raise ValueError('Public result date missing')
    day=f'{int(date[1])}-{int(date[2]):02}-{int(date[3]):02}'
    heading=table.find_previous('table').find('big')
    heading_text=next((unicodedata.normalize('NFKC',value).strip(' ■') for value in heading.stripped_strings if value.strip(' ■')),'') if heading else ''
    name=re.sub(r'^第\s*\d+回\s*','',(heading_text or metadata[:date.start()]).strip(' ■')).strip(' ■')
    if not name or name in ['優駿達の蹄跡']:raise ValueError('Public result name missing')
    grade=re.search(r'\((G[IV]+|Jpn[IV]+)\)',metadata)
    edition=re.search(r'第(\d+)回',metadata)
    distance=re.search(r'(芝|ダート|ダ|障害)\s*(\d+)(?:m|メートル)',metadata)
    imperial=re.search(r'(芝|ダート|ダ|障害)\s*(\d+)f(?:\s*(\d+)y)?',metadata)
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
    for index,row in enumerate(table.find_all('tr',recursive=False)[1:]):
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
            'frame':number(text(fields.get('枠番'))),'number':number(text(fields.get('馬番'))),
            'horse':{'name':text(horse),'url':horse_url},
            'source_horse_id':'ahonoora-'+PurePosixPath(urlparse(horse_url).path).stem if horse_url else race_id+'-entrant-'+str(index+1),
            'sex_age':text(fields.get('性齢')),'age_system':'modern',
            'weight':number(text(fields.get('斤量'))),'jockey':{'name':text(fields.get('騎手')),'url':''},
            'trainer':text(fields.get('調教師')),'time':timing if is_time else '',
            'margin':text(fields.get('着差')) if fields.get('着差') else '' if is_time else timing,
            'popularity':number(text(fields.get('人気'))),'odds':None,'earnings':None,
            'bodyweight':'','passing':'','last_3f':'','sire':{},'dam':{}})
    if not entrants:raise ValueError('Public full result missing')
    return {'id':race_id,'name':re.sub(r'\s*\((?:G|Jpn)[IV]+\)\s*$','',name),
        'date':day,'course':course,'number':race_no,'edition':int(edition[1]) if edition else None,
        'grade':grade[1] if grade else '', 'surface':distance[1] if distance else imperial[1] if imperial else '',
        'distance':int(distance[2]) if distance else round(int(imperial[2])*201.168+int(imperial[3] or 0)*0.9144,3) if imperial else None,
        'distance_text':f'{imperial[2]} 弗隆'+(f' {imperial[3]} 码' if imperial[3] else '') if imperial else '',
        'conditions':'','weather':'','condition':'',
        'source_url':url,'source_language':'ja','entrants':entrants,'age_system':'modern'}
