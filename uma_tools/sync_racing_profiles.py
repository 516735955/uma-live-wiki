#!/usr/bin/env python3
"""Collect official hall, course and person profile material for the racing pages."""
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import argparse
import re
import unicodedata
from urllib.parse import urljoin
from bs4 import BeautifulSoup
from knowledge_io import ROOT, read_json, read_window, write_text
from racing_pipeline.transport import fetch
from racing_pipeline.sources import text

DESTINATION=ROOT/'data/racing/official_profiles.json'

def norm(value):
    return re.sub(r'[\s　]','',unicodedata.normalize('NFKC',str(value or ''))).casefold()

def collect(farms_only=False,terms_only=False):
    data=read_json(DESTINATION,{'hall':{},'courses':{},'people':{}})
    if not farms_only:
        from racing_pipeline.race_terms import read_terms
        url='https://www.jra.go.jp/datafile/tokubetsu/'
        index=BeautifulSoup(fetch(url),'html.parser')
        links=sorted({urljoin(url,a['href']) for a in index.select('a[href]')
                      if re.search(r'/datafile/tokubetsu/\d{4}/\d+\.pdf$',urljoin(url,a['href']))})
        data.setdefault('race_terms',{});data.setdefault('race_term_failures',{})
        with ThreadPoolExecutor(max_workers=3) as pool:
            tasks={pool.submit(lambda link:read_terms(fetch(link,binary=True),link),link):link for link in links}
            for future in as_completed(tasks):
                link=tasks[future]
                try:
                    data['race_terms'][link]=future.result()
                    data['race_term_failures'].pop(link,None)
                except Exception as error:data['race_term_failures'][link]=str(error)[:150]
        print('race name booklets',len(data['race_terms']),flush=True)
    if terms_only:
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n');return
    horses=read_window(ROOT/'data/horses_details.js')
    corpus=read_json(ROOT/'data/racing/source_records.json',{})
    from racing_pipeline.facilities import read_farm
    farms={}
    for key,horse in corpus.get('horses',{}).items():
        if not horses.get(key,{}).get('cids'):continue
        producer=horse.get('profile_links',{}).get('生産牧場',{})
        match=re.search(r'/breeder/([^/]+)/',producer.get('url',''))
        if match and re.search(r'牧場|農場|フ[ァア]ーム|スタ[ッツ]ド|ノースヒルズ',producer['name']):
            farms['farm-'+match[1]]=producer['name']
    data.setdefault('farms',{});data.setdefault('farm_failures',{})
    with ThreadPoolExecutor(max_workers=3) as pool:
        tasks={pool.submit(read_farm,name):key for key,name in farms.items()}
        for future in as_completed(tasks):
            key=tasks[future]
            try:
                item=future.result()
                if item:data['farms'][key]=item
                data['farm_failures'].pop(key,None)
            except Exception as error:data['farm_failures'][key]=str(error)[:150]
    print('farm guide profiles',len(data['farms']),flush=True)
    if farms_only:
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n');return
    by_name={norm(h['ja']):key for key,h in horses.items() if h.get('cids')}
    url='https://www.jra.go.jp/gallery/dendo/'
    soup=BeautifulSoup(fetch(url),'html.parser')
    for anchor in soup.select('a[href]'):
        if not re.fullmatch(r'/gallery/dendo/horse\d+/',anchor['href']): continue
        item=anchor.find_parent(class_='item')
        if not item: continue
        heading=item.parent.find(['h2','h3','h4'])
        year=re.search(r'(\d{4})年',text(item.select_one('.txt')))
        image=item.select_one('img[src]')
        if heading and year:
            data['hall'][text(heading)]={'year':int(year[1]),'source':urljoin(url,anchor['href']),
                'image':urljoin(url,image['src']) if image else ''}
    url='https://www.jra.go.jp/gallery/jrasho/backnumber.html'
    soup=BeautifulSoup(fetch(url),'html.parser')
    data['awards']={}
    for heading in soup.select('#jra_sho_bn .block_header h3'):
        year=re.search(r'(\d{4})年度',text(heading))
        block=heading.find_parent(class_='block_header').find_next_sibling(class_='people_list')
        table=block.select_one('table') if block else None
        if not year or not table: continue
        for row in table.select('tr'):
            th,td=row.find('th'),row.find('td')
            if not th or not td: continue
            for raw_name in td.stripped_strings:
                proto=by_name.get(norm(raw_name))
                if proto: data['awards'].setdefault(proto,[]).append({'year':year[1],'title':text(th),'source':url})
    url='https://www.jra.go.jp/gallery/jrasho/index.html'
    current=BeautifulSoup(fetch(url),'html.parser')
    current_year=re.search(r'(\d{4})年度',text(current.find('title')))
    if current_year:
        for block in current.select('.block_unit'):
            heading=block.select_one('h3.sub_header')
            horse=block.select_one('h4 a[href*="accessU"]')
            proto=by_name.get(norm(text(horse))) if horse else None
            if not proto or not heading:continue
            for title in text(heading).split('・'):
                data['awards'].setdefault(proto,[]).append({'year':current_year[1],'title':title,'source':url})
    url='https://www.keiba.go.jp/about/grandprix_award.html'
    try:
        nar=BeautifulSoup(fetch(url),'html.parser');awards={}
        for table in nar.select('table.award'):
            if text(table.find_previous('h4'))!='表彰馬':continue
            year=re.search(r'(\d{4})年',text(table.find_previous('h3')))
            if not year:continue
            for row in table.select('tr'):
                th,td=row.find('th'),row.find('td')
                if not th or not td:continue
                for raw_name in td.stripped_strings:
                    name=re.sub(r'[（(].*','',raw_name).strip()
                    proto=by_name.get(norm(name))
                    if proto:awards.setdefault(proto,[]).append({'year':year[1],'title':text(th),'institution':'NAR 大奖','age_system':'original','source':url})
        if awards:data['nar_awards']=awards
    except OSError:pass
    courses={'101':'sapporo','102':'hakodate','103':'fukushima','104':'niigata','105':'tokyo','106':'nakayama','107':'chukyo','108':'kyoto','109':'hanshin','110':'kokura'}
    def course_source(entry):
        code,slug=entry;url=f'https://www.jra.go.jp/facilities/race/{slug}/course/'
        soup=BeautifulSoup(fetch(url),'html.parser')
        content=soup.select_one('#main') or soup.select_one('#contents') or soup
        tables=[]
        for table in content.select('table'):
            first=table.find('tr')
            headers=[text(th) for th in first.find_all('th',recursive=False)] if first else []
            if not any('コース' in value or '一周' in value or '直線' in value for value in headers): continue
            heading=table.find('caption') or table.find_previous(['h2','h3','h4','h5'])
            tables.append({'title':text(heading),'headers':headers,'rows':[[text(cell) for cell in row.select('th,td')] for row in table.select('tr')]})
        images=[urljoin(url,img['src']) for img in content.select('img[src]') if 'heimen' in img['src'] or 'course' in img['src'] and 'pic_' in img['src']]
        return code,{'source':url,'tables':tables,'images':images}
    with ThreadPoolExecutor(max_workers=3) as pool:
        for future in as_completed([pool.submit(course_source,item) for item in courses.items()]):
            try:
                code,item=future.result();data['courses'][code]=item
            except Exception as error: print('course source',str(error)[:100])
    corpus=read_json(ROOT/'data/racing/source_records.json',{})
    people={}
    for horse in corpus.get('jra_horses',{}).values():
        for record in horse['records']:
            if record['jockey'].get('url'):
                people.setdefault('person-'+norm(record['jockey']['name']),{})['jockey']=record['jockey']['url']
    registered={re.search(r'/horse/(\d{10})/',h.get('netkeiba',''))[1] for h in horses.values() if h.get('cids') and re.search(r'/horse/(\d{10})/',h.get('netkeiba',''))}
    for race in corpus.get('jra_races',{}).values():
        for row in race['entrants']:
            if row.get('registered_id') in registered and row.get('trainer_url'):
                people.setdefault('person-'+norm(row['trainer']),{})['trainer']=row['trainer_url']
    def person_source(entry):
        key,roles=entry;output={}
        for role,url in roles.items():
            try:
                soup=BeautifulSoup(fetch(url),'html.parser')
                fields={text(dl.find('dt')):text(dl.find('dd')) for dl in soup.select('dl') if dl.find('dt') and dl.find('dd')}
                allowed=['生年月日','初免許年','出身地','所属','所属厩舎','引退年月日']
                fields={k:v for k,v in fields.items() if k in allowed and v}
                image=next((img for img in soup.select('img[src]') if re.search(r'(騎手|調教師).*写真',img.get('alt','')) and not re.search(r'no.?image|dummy',img['src'],re.I)),None)
                if fields: output[role]={'fields':fields,'retrieval_url':url,'source':'https://www.jra.go.jp/datafile/meikan/','image':urljoin(url,image['src']) if image else ''}
            except Exception: continue
        return key,output
    with ThreadPoolExecutor(max_workers=3) as pool:
        for future in as_completed([pool.submit(person_source,entry) for entry in people.items()]):
            key,item=future.result()
            if item: data['people'][key]=item
    write_text(DESTINATION,json.dumps(data,ensure_ascii=False,indent=2)+'\n')
    print('official hall',len(data['hall']),'courses',len(data['courses']),'people',len(data['people']),'awarded prototypes',len(data['awards']))

if __name__=='__main__':
    parser=argparse.ArgumentParser();parser.add_argument('--farms-only',action='store_true')
    parser.add_argument('--terms-only',action='store_true')
    options=parser.parse_args()
    collect(options.farms_only,options.terms_only)
