#!/usr/bin/env python3
"""Collect NAR careers and results using its public horse search and identities."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import unicodedata
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import parse_qs,urljoin,urlsplit,urlencode
from bs4 import BeautifulSoup
from pipelines.shared.knowledge_io import ROOT,read_json,read_window,write_text
from pipelines.racing_pipeline.transport import fetch
from pipelines.racing_pipeline.nar import parse_record,parse_result,parse_horse,parse_heading
from pipelines.synchronization.sync_knowledge import update_lock

DESTINATION=ROOT/'data/sources/racing/regional-sources.json'
BASE='https://www.keiba.go.jp'
SMALL_KANA=str.maketrans('ァィゥェォッャュョ','アイウエオツヤユヨ')

def normalize(value):
    return re.sub(r'\((?:JPN|USA|FR|GB|IRE)\)|[\s　]','',unicodedata.normalize('NFKC',str(value))).translate(SMALL_KANA)

def sources(urls,browser):
    pending=[]
    for url in dict.fromkeys(urls):
        cached=ROOT/'data/horses_cache'/(hashlib.sha1(url.encode()).hexdigest()[:16]+'.txt')
        if cached.exists() and time.time()-cached.stat().st_mtime<86400:continue
        pending.append(url)
    if pending and browser:
        command=[os.environ.get('NODE_BIN','node'),str(ROOT/'pipelines/collectors/fetch-racing-browser.js')]
        result=subprocess.run(command,input=json.dumps(pending),text=True,cwd=ROOT)
        if result.returncode:raise RuntimeError('Browser source collection failed')
    elif pending:
        def read(url):
            try:fetch(url)
            except (OSError,ValueError):pass
        with ThreadPoolExecutor(max_workers=3) as pool:list(pool.map(read,pending))

def save(data):write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')

def read_source(url,browser):
    if browser:
        cached=ROOT/'data/horses_cache'/(hashlib.sha1(url.encode()).hexdigest()[:16]+'.txt')
        if not cached.exists():raise OSError('Public browser source unavailable')
        return cached.read_text(encoding='utf-8')
    return fetch(url)

def run(browser):
    corpus=read_json(ROOT/'data/sources/racing/source-records.json',{})
    originals=read_window(ROOT/'data/sources/horses/horses-details.js')
    data=read_json(DESTINATION,{'identities':{},'records':{},'races':{},'horses':{},'failures':{}})
    keys={key for key,rows in corpus.get('records',{}).items() if originals.get(key,{}).get('cids') and any(r['race_id'] and 200<=int(r['race_id'].split('-')[2])<300 for r in rows)}
    tracks={'船橋','大井','川崎','浦和','笠松','名古屋','高知','園田','金沢','旭川','門別','盛岡','水沢'}
    keys|={key for key,h in corpus.get('jra_horses',{}).items() if any(not r['race_id'] and r['track'] in tracks for r in h['records'])}
    searches={key:BASE+'/KeibaWeb/DataRoom/RaceHorseList?'+urlencode({'k_horseName':originals[key]['ja'],'k_horseNameCondition':'start','k_dataKind':'*','k_birthYear':'*','k_activeCode':'1','k_horsebelong':'*'}) for key in keys if key not in data['records']}
    sources(searches.values(),browser)
    candidates={}
    for lineage,identity in data['identities'].items():
        candidates.setdefault(identity['prototype_id'],{})[lineage]=identity['profile_url']
    for key,url in searches.items():
        try:
            soup=BeautifulSoup(read_source(url,browser),'html.parser')
            for anchor in soup.select('a[href*="RaceHorseInfo"][href*="k_lineageLoginCode"]'):
                if normalize(text:=anchor.get_text(' ',strip=True))==normalize(originals[key]['ja']):
                    target=urljoin(BASE,anchor['href']);lineage=parse_qs(urlsplit(target).query)['k_lineageLoginCode'][0]
                    candidates.setdefault(key,{})[lineage]=target
            # A unique search result opens the horse profile directly.
            heading=soup.select_one('h4')
            mark=soup.select_one('a[href*="HorseMarkInfo"][href*="k_lineageLoginCode"]')
            if heading and mark and normalize(heading.get_text(' ',strip=True))==normalize(originals[key]['ja']):
                lineage=parse_qs(urlsplit(mark['href']).query)['k_lineageLoginCode'][0]
                candidates.setdefault(key,{})[lineage]=url
        except Exception as error:data['failures']['search:'+key]={'url':url,'error':str(error)[:150]}
    sources([url for matches in candidates.values() for url in matches.values()],browser)
    record_urls={}
    for key,matches in candidates.items():
        for lineage,url in matches.items():
            try:
                html=read_source(url,browser)
                profile=parse_horse(html,url)
                profile['id']=lineage
                birthday=re.search(r'(\d{4})[.年](\d{1,2})[.月](\d{1,2})',profile['profile'].get('生年月日',''))
                expected=re.search(r'(\d{4})[.年-](\d{1,2})[.月-](\d{1,2})',originals[key].get('birthdate',''))
                if not birthday or not expected or tuple(map(int,birthday.groups()))!=tuple(map(int,expected.groups())):continue
                pedigree=corpus.get('horses',{}).get(key,{}).get('pedigree',[])
                parents=[normalize(p['name']) for p in pedigree[:1]+pedigree[3:4]]
                if len(parents)==2 and [normalize(profile['profile'].get(p,'')) for p in ['父','母']]!=parents:continue
                data['identities'][lineage]={'prototype_id':key,'profile_url':url,'jbis':originals[key].get('jbis','')}
                data['horses'][lineage]=profile
                soup=BeautifulSoup(html,'html.parser')
                mark=soup.select_one('a[href*="HorseMarkInfo"][href*="k_lineageLoginCode"]')
                record_urls[key]=urljoin(BASE,mark['href']) if mark else BASE+'/KeibaWeb/DataRoom/HorseMarkInfo?'+urlencode({'k_lineageLoginCode':lineage})
            except Exception as error:data['failures']['profile:'+lineage]={'url':url,'error':str(error)[:150]}
    sources(record_urls.values(),browser)
    for key,url in record_urls.items():
        try:data['records'][key]=parse_record(read_source(url,browser),url)
        except Exception as error:data['failures']['records:'+key]={'url':url,'error':str(error)[:150]}
    save(data);print('NAR verified prototypes',len(data['records']),flush=True)
    requests={r['race_id']:r['source_url'] for rows in data['records'].values() for r in rows if r['race_id'] not in data['races']}
    sources(requests.values(),browser)
    for index,(key,url) in enumerate(requests.items(),1):
        try:data['races'][key]=parse_result(read_source(url,browser),url);data['failures'].pop('races:'+key,None)
        except Exception as error:data['failures']['races:'+key]={'url':url,'error':str(error)[:150]}
        if index%20==0 or index==len(requests):save(data)
    entrants={row['nar_id']:row['horse']['url'] for race in data['races'].values() for row in race['entrants'] if row['nar_id'] not in data['horses']}
    sources(entrants.values(),browser)
    for key,url in list(entrants.items()):
        if '/HorseMarkInfo?' not in url:continue
        try:
            soup=BeautifulSoup(read_source(url,browser),'html.parser')
            anchor=soup.select_one('a[href*="RaceHorseInfo"][href*="k_lineageLoginCode"]')
            if anchor:entrants[key]=urljoin(BASE,anchor['href'])
        except OSError:continue
    sources(entrants.values(),browser)
    for index,(key,url) in enumerate(entrants.items(),1):
        try:
            data['horses'][key]=parse_horse(read_source(url,browser),url)
            data['failures'].pop('horse:'+key,None)
        except Exception as error:data['failures']['horse:'+key]={'url':url,'error':str(error)[:150]}
        if index%20==0 or index==len(entrants):save(data)
    print('NAR races',len(data['races']),'horse profiles',len(data['horses']),flush=True)


def reparse_headings():
    data=read_json(DESTINATION,{})
    updated=0
    for race in data.get('races',{}).values():
        metadata=parse_heading(BeautifulSoup(read_source(race['source_url'],True),'html.parser'))
        if any(race.get(key)!=value for key,value in metadata.items()):
            race.update(metadata);updated+=1
    if updated:save(data)
    print('NAR cached headings updated',updated,flush=True)

def collect_edition_profiles():
    from pipelines.racing_pipeline.transport import public_result_html
    data = read_json(DESTINATION)
    profiles = data.setdefault('horses', {})
    requests = {}
    for race in read_json(DESTINATION.with_name('editions.json'))['races'].values():
        for row in race['entrants']:
            url = row.get('parent_source', '')
            if not url.startswith(BASE + '/KeibaWeb/DataRoom/RaceHorseInfo?'): continue
            key = parse_qs(urlsplit(url).query).get('k_lineageLoginCode', [''])[0]
            if key and key not in profiles: requests[key] = (url, row['horse']['name'])
    def read(item):
        key, (url, name) = item
        try: profile = parse_horse(public_result_html(url), url)
        except (OSError,ValueError): return None
        return profile if profile['id'] == key and normalize(profile['name']) == normalize(name) else None
    items = sorted(requests.items())
    with ThreadPoolExecutor(max_workers=4) as pool:
        for start in range(0, len(items), 100):
            profiles.update((r['id'],r) for r in pool.map(read,items[start:start+100]) if r)
            save(data)
    print('NAR edition profiles',sum(k in profiles for k in requests),'of',len(requests),flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--browser',action='store_true')
    parser.add_argument('--reparse-headings',action='store_true',help='Reparse race title, grades and eligibility from local snapshots only')
    parser.add_argument('--managed',action='store_true')
    parser.add_argument('--edition-profiles',action='store_true')
    args=parser.parse_args()
    def collect():
        if args.edition_profiles: return collect_edition_profiles()
        return reparse_headings() if args.reparse_headings else run(args.browser)
    if args.managed:collect()
    else:
        with update_lock() as owned:
            if not owned:raise RuntimeError('A source updater is already running')
            collect()
