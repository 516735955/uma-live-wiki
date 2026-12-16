#!/usr/bin/env python3
"""Supplement pre-1987 races from linked public JRA historical result pages."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

from concurrent.futures import ThreadPoolExecutor,as_completed
import json
import re
import unicodedata
from urllib.parse import urljoin
from bs4 import BeautifulSoup
from pipelines.shared.knowledge_io import ROOT,read_json,read_window,write_text
from pipelines.racing_pipeline.transport import fetch
from pipelines.racing_pipeline.history import parse_result

DESTINATION=ROOT/'data/sources/racing/historical-sources.json'

def norm(value):return re.sub(r'\s+','',unicodedata.normalize('NFKC',str(value or '')))

def referenced_result_urls(overrides):
    """Include historical races explicitly cited as part of a family achievement."""
    return {source['url'] for horse in overrides.get('horses', {}).values()
            for honor in horse.get('honors', []) for source in honor.get('sources', [])
            if re.fullmatch(r'https://www\.jra\.go\.jp/datafile/seiseki/g1/[^/]+/result/[^/]+\d{4}\.html', source.get('url', ''))}

def collect():
    data=read_json(DESTINATION,{'races':{},'failures':{}})
    referenced=referenced_result_urls(read_json(ROOT/'data/sources/racing/overrides.json',{}))
    horses=read_window(ROOT/'data/sources/horses/horses-details.js')
    before={row['date'].replace('.','-') for horse in horses.values() if horse.get('cids') for row in horse.get('races',[]) if row.get('date','')[:4].isdigit() and int(row['date'][:4])<1987}
    years={int(day[:4]) for day in before}
    root='https://www.jra.go.jp/datafile/seiseki/replay/g1.html'
    soup=BeautifulSoup(fetch(root),'html.parser')
    indexes={urljoin(root,a['href']) for a in soup.select('a[href]') if re.search(r'/datafile/seiseki/g1/[^/]+/index.html$',a['href'])}
    urls=[]
    for index in sorted(indexes):
        try:
            page=BeautifulSoup(fetch(index),'html.parser')
            for anchor in page.select('a[href]'):
                match=re.search(r'/?(?:result/)[^/]*?(\d{4})\.html$',anchor['href'])
                if match and int(match[1]) in years:urls.append(urljoin(index,anchor['href']))
        except Exception as error:data['failures'][index]=str(error)[:150]
    existing={race['source_url'] for race in data['races'].values()}
    def read(url):return parse_result(fetch(url),url)
    with ThreadPoolExecutor(max_workers=3) as pool:
        tasks={pool.submit(read,url):url for url in set(urls)|existing|referenced}
        for index,future in enumerate(as_completed(tasks),1):
            url=tasks[future]
            try:
                race=future.result()
                if race['date'] not in before and url not in referenced:continue
                for row in race['entrants']:
                    age=re.fullmatch(r'(牡|牝|セ)(\d+)',row['sex_age'])
                    birth=int(race['date'][:4])-int(age[2])+1 if age else None
                    matches=[(key,h) for key,h in horses.items() if h.get('cids') and norm(h.get('ja'))==norm(row['horse']['name']) and h.get('born')==birth and any(r.get('date','').replace('.','-')==race['date'] and str(r.get('place'))==str(row['place']) for r in h.get('races',[]))]
                    if len(matches)==1:
                        key,horse=matches[0];row['prototype_id']=key;row['horse']['url']=horse.get('jbis','')
                        registered=re.search(r'/horse/(\d{10})/',horse.get('netkeiba',''))
                        if registered:row['registered_id']=registered[1]
                if url in referenced or any(row.get('prototype_id') for row in race['entrants']):data['races'][race['id']]=race
                data['failures'].pop(url,None)
            except Exception as error:data['failures'][url]=str(error)[:150]
            if index%20==0:
                write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
                print('historical sources',index,'/',len(tasks),'relevant races',len(data['races']),flush=True)
    write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
    print('JRA historical relevant races',len(data['races']),flush=True)

if __name__=='__main__':collect()
