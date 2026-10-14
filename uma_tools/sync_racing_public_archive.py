#!/usr/bin/env python3
"""Supplement missing careers through observed public archive links."""
from concurrent.futures import ThreadPoolExecutor,as_completed
import json
import re
import unicodedata
from urllib.parse import urljoin
from knowledge_io import ROOT,read_json,read_window,write_text
from racing_pipeline.transport import fetch
from racing_pipeline.public_archive import profile,result

DESTINATION=ROOT/'data/racing/historical_sources.json'
BASE='https://www.ahonoora.com/'

def norm(value):return re.sub(r'\s+','',unicodedata.normalize('NFKC',str(value or ''))).casefold()

def collect():
    data=read_json(DESTINATION,{'races':{},'failures':{}})
    originals=read_window(ROOT/'data/horses_details.js')
    corpus=read_json(ROOT/'data/racing/source_records.json',{})
    regional=read_json(ROOT/'data/racing/regional_sources.json',{})
    primary={**data.get('races',{}),**corpus.get('races',{}),**corpus.get('jra_races',{}),**regional.get('races',{})}
    covered=set()
    for key,rows in corpus.get('records',{}).items():
        covered.update((key,row['date']) for row in rows if row.get('race_id') in primary)
    for key,item in corpus.get('jra_horses',{}).items():
        covered.update((key,row['date']) for row in item['records'] if row.get('race_id') in primary)
    for key,rows in regional.get('records',{}).items():
        covered.update((key,row['date']) for row in rows if row.get('race_id') in primary)
    for race in primary.values():
        covered.update((row['prototype_id'],race['date']) for row in race['entrants'] if row.get('prototype_id'))
    data.setdefault('careers',{});data.setdefault('supplemental_races',{})
    data['supplemental_races']={key:race for key,race in data['supplemental_races'].items() if key not in primary}
    links={}
    for index in ['jpn_index.txt','intl_index.txt']:
        raw=fetch(urljoin(BASE,index),html_required=False)
        for path,name,year in re.findall(r'\["([^"]+)","([^"]+)","(\d{4})"',raw):
            links[(norm(name),int(year))]=urljoin(BASE,path)
    pending={key:links.get((norm(horse['ja']),horse.get('born'))) or links.get((norm(horse.get('en')),horse.get('born')))
        for key,horse in originals.items() if horse.get('cids') and key not in data['careers']}
    pending={key:url for key,url in pending.items() if url}
    with ThreadPoolExecutor(max_workers=3) as pool:
        tasks={pool.submit(lambda url:profile(fetch(url),url),url):(key,url) for key,url in pending.items()}
        for future in as_completed(tasks):
            key,url=tasks[future]
            try:
                item=future.result();horse=originals[key]
                raw_date=horse.get('birthdate','')
                date=re.search(r'(\d{4})[年.-]\s*(\d+)[月.-]\s*(\d+)',raw_date)
                if not date:
                    raw_date=corpus.get('horses',{}).get(key,{}).get('profile',{}).get('生年月日','')
                    date=re.search(r'(\d{4})[年.-]\s*(\d+)[月.-]\s*(\d+)',raw_date)
                birthday=f'{int(date[1])}-{int(date[2]):02}-{int(date[3]):02}' if date else ''
                display=re.sub(r'\([^)]*\)','',unicodedata.normalize('NFKC',item['name'])).replace('*','').strip()
                spellings={norm(display)}
                spellings.update(norm(value) for value in re.findall(r'[A-Za-z][A-Za-z\s\x27.-]*|[\u3040-\u30ff\u3400-\u9fff々]+',display))
                if not spellings.intersection({norm(horse['ja']),norm(horse.get('en'))}) or not birthday or item['birthday']!=birthday:
                    raise ValueError('Horse name or full birth date does not match the established identity')
                data['careers'][key]=item;data['failures'].pop(url,None)
            except Exception as error:data['failures'][url]=str(error)[:160]
    verified={item['source_url']:key for key,item in data['careers'].items()}
    existing={race['source_url']:race for race in data['supplemental_races'].values()}
    requests=set(existing) | {row['source_url'] for key,item in data['careers'].items() for row in item['records'] if (key,row['date']) not in covered and row['source_url']!=item['source_url'] and row['source_url'] not in existing}
    with ThreadPoolExecutor(max_workers=3) as pool:
        tasks={pool.submit(lambda url:result(fetch(url),url),url):url for url in requests}
        for index,future in enumerate(as_completed(tasks),1):
            url=tasks[future]
            try:
                race=future.result()
                for row in race['entrants']:
                    proto=verified.get(row['horse']['url'])
                    if not proto:continue
                    calendar=data['careers'][proto]['records']
                    matched=next((entry for entry in calendar if entry['source_url']==url and entry['date']==race['date'] and str(entry['place'])==str(row['place'])),None)
                    if matched:
                        row['prototype_id']=proto
                        row['horse']['url']=originals[proto].get('jbis','')
                        registered=re.search(r'/horse/(\d{10})/',originals[proto].get('netkeiba',''))
                        if registered:row['registered_id']=registered[1]
                if any(row.get('prototype_id') for row in race['entrants']):
                    data['supplemental_races'][race['id']]=race;existing[url]=race
                data['failures'].pop(url,None)
            except Exception as error:data['failures'][url]=str(error)[:160]
            if index%20==0:
                write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
                print('public archive',index,'/',len(tasks),'careers',len(data['careers']),'full results',len(data['supplemental_races']),flush=True)
    for item in data['careers'].values():
        for row in item['records']:
            race=existing.get(row['source_url'])
            if race:row['race_id']=race['id']
    write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
    print('Public archive careers',len(data['careers']),'full results',len(data['supplemental_races']),flush=True)

if __name__=='__main__':collect()
