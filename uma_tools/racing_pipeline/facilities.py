"""Read farm identities and published visitor projects from the JBBA guide."""
import re
import unicodedata
from urllib.parse import urljoin
from urllib.parse import urlsplit
from bs4 import BeautifulSoup
from racing_pipeline.sources import text
from racing_pipeline.transport import fetch

BASE='https://uma-furusato.com/'

def farm_name(value):
    value=unicodedata.normalize('NFKC',str(value or ''))
    value=re.sub(r'^(?:\(有\)|\(株\)|有限会社|株式会社)\s*','',value)
    return re.sub(r'\s+','',value).replace('フアーム','ファーム').replace('スタツド','スタッド')

def read_farm(name,url):
    name=farm_name(name)
    if not re.fullmatch(r'https://uma-furusato.com/search_farm/(?:entry-)?\d+\.html',url):
        raise ValueError('Farm guide URL must identify a specific facility')
    soup=BeautifulSoup(fetch(url),'html.parser')
    fields={}
    for row in soup.select('tr'):
        th=row.find('th',recursive=False);td=row.find('td',recursive=False)
        if th and td and text(th) in ['所在地','見学期間','見学時間','事前連絡','見学資格','注意事項']:
            fields[text(th)]=text(td)
    if not fields.get('所在地'):raise ValueError('Farm guide address missing')
    notes=next((row for row in soup.select('tr') if row.find('th') and text(row.find('th'))=='注意事項'),None)
    official=next((urljoin(url,a['href']) for a in notes.select('a[href]') if re.match(r'^https?://',a['href']) and not any(host in a['href'] for host in ['uma-furusato.com','google.','maps.'])), '') if notes else ''
    return {'name':name,'source':url,'fields':fields,'official':official}


def farm_photos(html,url,name):
    soup=BeautifulSoup(html,'html.parser')
    if farm_name(name) not in farm_name(text(soup)):return []
    context=next((match for heading in soup.select('h1') if (match:=re.match(r'(\d{4})年\d+月\d+日',text(heading)))),None) if urlsplit(url).path.startswith('/winner_info/') else None
    categories=[(r'看板','牧场标志'),(r'入口|ゲート|正門|門扉','入口'),(r'放牧地','放牧地'),
                (r'厩舎','厩舍'),(r'坂路','训练坡道'),(r'施設','设施'),(r'牧場内|全景|風景','场内景观')]
    found=[]
    for caption in soup.select('.imageList .caption'):
        label=text(caption)
        if re.search(r'\d+歳|当歳|産駒|牡馬|牝馬|親仔|ポーズ|駆ける|牧場長|代表|会長|騎手|さん|氏',label):continue
        category=next((translation for pattern,translation in categories if re.search(pattern,label)),None)
        container=caption.find_parent('li')
        image=container.select_one('a[href] img[src]') if container else None
        if not category or not image:continue
        original=urljoin(url,image.find_parent('a')['href'])
        if urlsplit(original).hostname!='uma-furusato.com' or not re.search(r'\.(?:jpg|jpeg|png|webp)$',urlsplit(original).path,re.I):continue
        found.append({'url':original,'type':category,'reported_caption':label,'source':url,
                      'context_year':context[1] if context else ''})
    return found
