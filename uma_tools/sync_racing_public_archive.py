#!/usr/bin/env python3
"""Supplement missing careers through observed public archive links."""
from concurrent.futures import ThreadPoolExecutor,as_completed
from datetime import date as calendar_date
import json
import argparse
import re
import unicodedata
from urllib.parse import urljoin, urlsplit
from knowledge_io import ROOT,read_json,read_window,write_text
from racing_pipeline.transport import fetch
from racing_pipeline.public_archive import profile,result,english_result_table,english_horse_profile
from racing_pipeline.sources import horse_identity

DESTINATION=ROOT/'data/racing/historical_sources.json'
BASE='https://www.ahonoora.com/'

def norm(value):return re.sub(r'\s+|\((?:JPN|USA|CAN|GB|IRE|FR|NZ|AUS)\)','',unicodedata.normalize('NFKC',str(value or ''))).casefold()

def collect_tables(data, originals):
    definitions = read_json(ROOT/'data/racing/overrides.json',{}).get('source_identities',{}).get('english_result_tables',[])
    for definition in definitions:
        source = definition['url']; key = definition['prototype_id']
        try:
            rows = [row for row in data.get('careers',{}).get(key,{}).get('records',[]) if row['date'] == definition['date']]
            if key not in originals or len(rows) != 1: raise ValueError('Verified career edition is missing or ambiguous')
            race = english_result_table(fetch(source), source, {**rows[0], 'english_name': definition['english_name']}, originals[key])
            data.setdefault('supplemental_races',{})[race['id']] = race
            rows[0]['race_id'] = race['id']
            data.setdefault('failures',{}).pop(source,None)
        except (OSError, ValueError) as error: data.setdefault('failures',{})[source] = str(error)[:160]
    print('English complete result tables',sum(race.get('source_label') == '维基百科 · 历史全场名单' for race in data.get('supplemental_races',{}).values()),flush=True)
    requests = {}
    for race in data.get('supplemental_races',{}).values():
        for row in race['entrants']:
            url = row.get('horse',{}).get('url','')
            if row.get('prototype_id') or urlsplit(url).hostname != 'en.wikipedia.org' or not urlsplit(url).path.startswith('/wiki/'): continue
            item = requests.setdefault(url, {'names': set(), 'year': int(race['date'][:4])})
            item['names'].add(row['horse']['name']); item['year'] = min(item['year'], int(race['date'][:4]))
    profiles = data.setdefault('entrant_profiles', {})
    for url, item in requests.items():
        try:
            profiles[url] = english_horse_profile(fetch(url), url, item['names'], item['year'])
            data.setdefault('failures',{}).pop(url,None)
        except (OSError, ValueError) as error: data.setdefault('failures',{})[url] = str(error)[:160]
    print('English entrant profiles', len(profiles), flush=True)


def collect(tables_only=False):
    data=read_json(DESTINATION,{'races':{},'failures':{}})
    originals=read_window(ROOT/'data/horses_details.js')
    if tables_only:
        collect_tables(data, originals)
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n');return
    corpus=read_json(ROOT/'data/racing/source_records.json',{})
    established=read_json(ROOT/'data/racing/overrides.json',{}).get('source_identities',{}).get('public_archive',{})
    regional=read_json(ROOT/'data/racing/regional_sources.json',{})
    primary={**data.get('races',{}),**corpus.get('races',{}),**corpus.get('jra_races',{}),**regional.get('races',{})}
    by_jbis={horse_identity(horse.get('jbis','')):key for key,horse in originals.items() if horse.get('cids') and horse_identity(horse.get('jbis',''))}
    by_registered={match[1]:key for key,horse in originals.items() if horse.get('cids') and (match:=re.search(r'/horse/(\d{10})/',horse.get('netkeiba','')))}
    by_nar={lineage:entry['prototype_id'] for lineage,entry in regional.get('identities',{}).items()}
    performances={}
    for race_id,race in primary.items():
        for row in race['entrants']:
            proto=row.get('prototype_id') or by_jbis.get(horse_identity(row['horse']['url'])) or by_registered.get(row.get('registered_id')) or by_nar.get(row.get('nar_id'))
            if proto:performances[(proto,race['date'],str(row['place']))]=race_id
    covered=set()
    for key,rows in corpus.get('records',{}).items():
        covered.update((key,row['date'].replace('.','-')) for row in rows if row.get('race_id') in primary)
    for key,item in corpus.get('jra_horses',{}).items():
        covered.update((key,row['date']) for row in item['records'] if row.get('race_id') in primary)
    for key,rows in regional.get('records',{}).items():
        covered.update((key,row['date']) for row in rows if row.get('race_id') in primary)
    for race in primary.values():
        covered.update((row['prototype_id'],race['date']) for row in race['entrants'] if row.get('prototype_id'))
    data.setdefault('careers',{});data.setdefault('supplemental_races',{})
    data['supplemental_races']={key:race for key,race in data['supplemental_races'].items() if key not in primary and not any(
        (row.get('prototype_id'),race['date'],str(row['place'])) in performances for row in race['entrants'])}
    links={}
    for index in ['jpn_index.txt','intl_index.txt']:
        raw=fetch(urljoin(BASE,index),html_required=False)
        for path,name,year in re.findall(r'\["([^"]+)","([^"]+)","(\d{4})"',raw):
            links[(norm(name),int(year))]=urljoin(BASE,path)
    pending={key:links.get((norm(horse['ja']),horse.get('born'))) or links.get((norm(horse.get('en')),horse.get('born')))
        for key,horse in originals.items() if horse.get('cids')}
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
                known_parents=corpus.get('horses',{}).get(key,{}).get('pedigree',[])
                same_parents=len(known_parents)>=6 and len(item.get('parents',[]))==2 and all(norm(item['parents'][i]['name'])==norm(known_parents[j]['name']) for i,j in [(0,0),(1,3)])
                accepted=established.get(key,{})
                if accepted.get('url')==url and accepted.get('born')==horse.get('born') and len(item.get('parents',[]))==2:
                    same_parents=same_parents or all(norm(item['parents'][i]['name'])==norm(accepted['parents'][i]) for i in range(2))
                dated=item['birthday']==birthday and bool(birthday)
                matched_parents=same_parents and item['birthday'][:4]==str(horse.get('born'))
                if not spellings.intersection({norm(horse['ja']),norm(horse.get('en'))}) or not (dated or matched_parents):
                    raise ValueError('Horse name or full birth date does not match the established identity')
                if matched_parents and birthday and item['birthday']!=birthday:
                    data.setdefault('profile_conflicts',{})[key]={'field':'birthdate','primary_value':birthday,'secondary_value':item['birthday'],
                        'primary_source':horse.get('jbis',''),'secondary_source':url,'identity_basis':'same name, birth year and both parents'}
                data['careers'][key]=item;data['failures'].pop(url,None)
            except Exception as error:data['failures'][url]=str(error)[:160]
    verified={item['source_url']:key for key,item in data['careers'].items()}
    existing={race['source_url']:race for race in data['supplemental_races'].values() if race.get('source_label') != '维基百科 · 历史全场名单'}
    requests=set(existing) | {row['source_url'] for key,item in data['careers'].items() for row in item['records'] if (key,row['date']) not in covered and (key,row['date'],str(row['place'])) not in performances and row['source_url']!=item['source_url'] and row['source_url'] not in existing}
    fields={}
    for item in data['careers'].values():
        for row in item['records']:
            if row.get('field'):fields.setdefault(row['source_url'],set()).add(row['field'])
    def read_result(url):
        expected=fields.get(url,set())
        return result(fetch(url),url,next(iter(expected)) if len(expected)==1 else None)
    with ThreadPoolExecutor(max_workers=3) as pool:
        tasks={pool.submit(read_result,url):url for url in requests}
        for index,future in enumerate(as_completed(tasks),1):
            url=tasks[future]
            try:
                race=future.result()
                if race.get('stated_field') and race['stated_field']!=race['field']:
                    race['field_source']=next(item['source_url'] for item in data['careers'].values() if any(row['source_url']==url for row in item['records']))
                for row in race['entrants']:
                    proto=verified.get(row['horse']['url'])
                    if not proto:continue
                    calendar=data['careers'][proto]['records']
                    matched=next((entry for entry in calendar if entry['source_url']==url and str(entry['place'])==str(row['place'])
                        and abs((calendar_date.fromisoformat(entry['date'])-calendar_date.fromisoformat(race['date'])).days)<=1),None)
                    if matched:
                        if matched['date']!=race['date']:
                            matched.update(reported_date=matched['date'],date=race['date'],date_source=url)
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
    for key,item in data['careers'].items():
        for row in item['records']:
            race=existing.get(row['source_url'])
            row['race_id']=performances.get((key,row['date'],str(row['place']))) or (race['id'] if race else '')
    collect_tables(data, originals)
    write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
    print('Public archive careers',len(data['careers']),'full results',len(data['supplemental_races']),flush=True)

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--tables-only',action='store_true')
    collect(parser.parse_args().tables_only)
