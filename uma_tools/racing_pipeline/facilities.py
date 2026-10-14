"""Read farm identities and published visitor projects from the JBBA guide."""
import re
import unicodedata
from urllib.parse import urlencode,urljoin
from bs4 import BeautifulSoup
from racing_pipeline.sources import text
from racing_pipeline.transport import fetch

BASE='https://uma-furusato.com/'

def farm_name(value):
    value=unicodedata.normalize('NFKC',str(value or ''))
    value=re.sub(r'^(?:\(有\)|\(株\)|有限会社|株式会社)\s*','',value)
    return re.sub(r'\s+','',value).replace('フアーム','ファーム').replace('スタツド','スタッド')

def read_farm(name):
    name=farm_name(name)
    search=BASE+'search_farm/?'+urlencode({'q':name})
    soup=BeautifulSoup(fetch(search),'html.parser')
    links={urljoin(search,a['href']) for a in soup.select('a[href]')
        if re.search(r'/search_farm/\d+\.html$',a['href']) and farm_name(text(a))==name}
    if len(links)!=1:return None
    url=next(iter(links));soup=BeautifulSoup(fetch(url),'html.parser')
    fields={}
    for row in soup.select('tr'):
        th=row.find('th',recursive=False);td=row.find('td',recursive=False)
        if th and td and text(th) in ['所在地','見学期間','見学時間','事前連絡','見学資格','注意事項']:
            fields[text(th)]=text(td)
    if not fields.get('所在地'):raise ValueError('Farm guide address missing')
    notes=next((row for row in soup.select('tr') if row.find('th') and text(row.find('th'))=='注意事項'),None)
    official=next((urljoin(url,a['href']) for a in notes.select('a[href]') if re.match(r'^https?://',a['href']) and not any(host in a['href'] for host in ['uma-furusato.com','google.','maps.'])), '') if notes else ''
    return {'name':name,'source':url,'fields':fields,'official':official}
