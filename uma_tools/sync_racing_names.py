#!/usr/bin/env python3
"""Collect existing Chinese horse names after matching the dated source identity."""
import argparse
from collections import Counter
from datetime import date
import json
import re
import time
import unicodedata
from urllib.parse import quote

from horses_pipeline.wikipedia import api_get
from knowledge_io import ROOT,read_json,write_text
from sync_pedigree_sources import plain

DESTINATION=ROOT/'data/racing/historical_sources.json'

def normalized(value):
    return re.sub(r'\s+|\((?:JPN|USA|GB|IRE|FR|CAN|AUS|NZ)\)','',unicodedata.normalize('NFKC',value)).casefold()

def birthday(value):
    raw=unicodedata.normalize('NFKC',value)
    template=re.search(r'\{\{\s*(?:生年月日(?:と馬齢)?|birth date(?: and age)?|bda)\s*\|([^{}]+)\}\}',raw,re.I)
    if template:
        parts=[part.strip() for part in template[1].split('|') if '=' not in part]
        found=parts[:3] if len(parts)>=3 and all(re.fullmatch(r'\d+',part) for part in parts[:3]) else None
    else:
        match=re.search(r'(\d{4})[年./-]\s*(\d+)[月./-]\s*(\d+)',plain(raw))
        found=match.groups() if match else None
    try:return date(*map(int,found)).isoformat() if found else ''
    except ValueError:return ''

def chinese_names(titles):
    requested=list(dict.fromkeys([*titles,*(title+' (競走馬)' for title in titles if '(競走馬)' not in title)]))
    pages=[]
    for index in range(0,len(requested),40):
        time.sleep(3)
        data=api_get('ja',{'action':'query','format':'json','formatversion':'2','redirects':'1',
            'prop':'langlinks','lllang':'zh','lllimit':'max','titles':'|'.join(requested[index:index+40])})
        pages.extend(page for page in data.get('query',{}).get('pages',[]) if page.get('langlinks'))
    pages=list({page['pageid']:page for page in pages}.values())
    if not pages:return []
    time.sleep(3)
    texts=api_get('ja',{'action':'query','format':'json','formatversion':'2','prop':'revisions',
        'rvprop':'content','rvslots':'main','pageids':'|'.join(str(page['pageid']) for page in pages)})
    by_id={page['pageid']:page for page in texts.get('query',{}).get('pages',[])}
    entries=[]
    for page in pages:
        source=by_id.get(page['pageid'],{})
        raw=source.get('revisions',[{}])[0].get('slots',{}).get('main',{}).get('content','')
        start=re.search(r'\{\{\s*(?:競走馬|Infobox racehorse)\b',raw,re.I)
        if not start:continue
        depth=0;end=len(raw)
        for token in re.finditer(r'\{\{|\}\}',raw[start.start():]):
            depth+=1 if token.group()=='{{' else -1
            if depth==0:end=start.start()+token.end();break
        box=raw[start.start():end]
        born=re.search(r'(?m)^\s*\|\s*(?:生|生年月日|foaled)\s*=\s*([^\n]+)',box)
        title=page['langlinks'][0]['title']
        if not born or re.search(r'[\u3040-\u30ff]',title) or not re.search(r'[\u3400-\u9fff]',title):continue
        day=birthday(born[1])
        name=re.search(r'(?m)^\s*\|\s*(?:名|name)\s*=\s*([^\n]+)',box)
        names={normalized(re.sub(r'\s*\(競走馬\)$','',page['title']))}
        if name:names.add(normalized(plain(name[1])))
        entries.append({'names':names,'birthday':day,'zh':re.sub(r'\s*[（(][^()（）]*(?:馬|马|馬匹|马匹)[）)]$','',title),
            'source':'https://zh.wikipedia.org/wiki/'+quote(title.replace(' ','_')),
            'identity_source':'https://ja.wikipedia.org/wiki/'+quote(page['title'].replace(' ','_'))})
    return entries

def collect(limit=0):
    data=read_json(DESTINATION,{})
    corpus=read_json(ROOT/'data/racing/source_records.json',{})
    regional=read_json(ROOT/'data/racing/regional_sources.json',{})
    candidates={}
    race_names={row['registered_id']:row['horse']['name'] for race in corpus.get('jra_races',{}).values() for row in race['entrants']}
    for hid,horse in corpus.get('jra_entrants',{}).items():
        candidates['registered-'+hid]={'ja':race_names.get(hid) or horse.get('name',''),'birthday':birthday(horse.get('profile',{}).get('生年月日','')),'profile_source':horse['source_url']}
    for hid,horse in regional.get('horses',{}).items():
        candidates['nar-'+hid]={'ja':horse['name'],'birthday':birthday(horse['profile'].get('生年月日','')),'profile_source':horse['source_url']}
    candidates={key:value for key,value in candidates.items() if value['birthday'] and re.search(r'[\u3040-\u30ff]',value['ja'])}
    aliases=data.setdefault('name_aliases',{})
    grouped={}
    for key,entry in candidates.items():
        known=aliases.get(key,{})
        if known.get('ja')==entry['ja'] and known.get('birthday')==entry['birthday']:continue
        grouped.setdefault(entry['ja'],[]).append((key,entry))
    frequency=Counter(row['horse']['name'] for source in [corpus.get('jra_races',{}),corpus.get('races',{}),regional.get('races',{})] for race in source.values() for row in race['entrants'])
    titles=sorted(grouped,key=lambda title:(-frequency[title],title))
    if limit:titles=titles[:limit]
    batches=[titles[index:index+40] for index in range(0,len(titles),40)]
    print('Chinese name candidates',len(titles),'batches',len(batches),flush=True)
    for index,batch in enumerate(batches,1):
        try:
            found=chinese_names(batch)
            for title in batch:
                for key,candidate in grouped[title]:
                    matches=[entry for entry in found if normalized(title) in entry['names'] and candidate['birthday']==entry['birthday']]
                    if len(matches)==1:
                        entry=matches[0]
                        aliases[key]={**candidate,**{field:entry[field] for field in ['zh','source','identity_source']}}
        except Exception as error:
            print('Chinese name source',str(error)[:140],flush=True)
            if '429' in str(error):break
        if index%10==0 or index==len(batches):
            write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
            print('Chinese names',index,'/',len(batches),'accepted source matches',len(aliases),flush=True)
    write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--limit',type=int,default=0)
    collect(parser.parse_args().limit)
