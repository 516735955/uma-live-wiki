#!/usr/bin/env python3
"""Supplement horse careers and complete results from the official JRA archive."""
import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import re
from urllib.parse import quote_from_bytes, urljoin
from bs4 import BeautifulSoup
from knowledge_io import ROOT, read_json, read_window, write_text
from racing_pipeline.transport import fetch
from racing_pipeline.jra import parse_jra_horse, parse_jra_result
from sync_knowledge import update_lock

DATA = ROOT/'data/racing'

def save(corpus):
    write_text(DATA/'source_records.json',json.dumps(corpus,ensure_ascii=False,separators=(',',':'))+'\n')

def collect(requests,parser,target,corpus,workers):
    failures=corpus.setdefault('failures',{})
    def read(entry):
        key,url=entry
        return key,parser(fetch(url),url,key)
    pending=[(key,url) for key,url in requests.items() if target=='jra_horses' or key not in corpus.setdefault(target,{}) or target=='jra_entrants' and corpus[target][key].get('name') in ['プロフィール','']]
    with ThreadPoolExecutor(max_workers=workers) as pool:
        tasks={pool.submit(read,entry):entry for entry in pending}
        for index,future in enumerate(as_completed(tasks),1):
            key,url=tasks[future]
            try:
                key,item=future.result();corpus[target][key]=item;failures.pop(target+':'+key,None)
            except Exception as error: failures[target+':'+key]={'url':url,'error':str(error)[:180]}
            if index%20==0 or index==len(tasks):
                save(corpus);print(target,index,'/',len(tasks),'stored',len(corpus[target]),flush=True)

def run(args):
    corpus=read_json(DATA/'source_records.json',{})
    corpus.pop('calendars',None)
    originals=read_window(ROOT/'data/horses_details.js')
    profiles={}
    for key,horse in originals.items():
        match=re.search(r'/horse/(\d{10})/',horse.get('netkeiba',''))
        if not horse.get('cids') or not match: continue
        known=corpus.get('jra_horses',{}).get(key,{})
        if known.get('source_url'):
            profiles[key]=known['source_url'];continue
        try:
            command='pw02uliD10002'+horse['ja']
            search='https://www.jra.go.jp/JRADB/accessR.html?cname='+quote_from_bytes(command.encode('cp932'))
            soup=BeautifulSoup(fetch(search),'html.parser')
            anchor=next((a for a in soup.select('a[href*="accessU"]') if re.search(r'pw01dud(?:00|10)'+match[1],a['href'])),None)
            if anchor: profiles[key]=urljoin(search,anchor['href'])
        except Exception as error:
            corpus.setdefault('failures',{})['jra_horses:'+key]={'url':horse.get('netkeiba'),'error':str(error)[:180]}
    print('JRA prototype profile links',len(profiles),flush=True)
    collect(profiles,lambda html,url,key:parse_jra_horse(html,url),'jra_horses',corpus,args.workers)
    requests={row['race_id']:row['source_url'] for horse in corpus['jra_horses'].values()
        for row in horse['records'] if row['race_id']}
    collect(requests,lambda html,url,key:parse_jra_result(html,url,key),'jra_races',corpus,args.workers)
    if not args.prototypes_only:
        entrants={row['registered_id']:row['horse']['url'] for race in corpus['jra_races'].values() for row in race['entrants']}
        collect(entrants,lambda html,url,key:parse_jra_horse(html,url,include_records=False),'jra_entrants',corpus,args.workers)

def main():
    parser=argparse.ArgumentParser();parser.add_argument('--workers',type=int,default=3)
    parser.add_argument('--prototypes-only',action='store_true');parser.add_argument('--managed',action='store_true');args=parser.parse_args()
    args.workers=min(4,max(1,args.workers))
    if args.managed: run(args)
    else:
        with update_lock() as owned:
            if not owned: raise RuntimeError('A source updater is already running')
            run(args)

if __name__=='__main__': main()
