#!/usr/bin/env python3
"""Collect existing Chinese horse names after matching the dated source identity."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import argparse
from collections import Counter
from datetime import date
import json
import re
import time
import unicodedata
from urllib.parse import quote, urlsplit, parse_qs

from pipelines.racing_pipeline.transport import wikipedia_api as api_get
from pipelines.shared.knowledge_io import ROOT,read_json,read_window,write_text
from pipelines.racing_pipeline.catalog import with_cards
from pipelines.synchronization.sync_pedigree_sources import plain
from bs4 import BeautifulSoup
from pipelines.racing_pipeline.transport import fetch
from pipelines.racing_pipeline.sources import pedigree_name

DESTINATION=ROOT/'data/sources/racing/historical-sources.json'
CHECKS=ROOT/'data/auto_update/racing_name_checks.json'
TRANSLATION_TABLE='https://www.wpstud.com/Translation/Horse/HorseList.html'


def generated_racing_path(name='catalog.json'):
    """Locate generated racing artifacts while keeping ROOT injectable."""
    return ROOT / 'data/generated/racing' / name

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

def display_name(title):
    return re.sub(r'\s*[（(](?:[^()（）]*(?:馬|马|馬匹|马匹)|\d{4}年(?:出生)?)[）)]$','',title)


def approved_names(originals, pedigree, overrides):
    approved = set()
    for row in [*originals.values(), *pedigree.get('nodes', [])]:
        chinese = row.get('real_name_zh') or row.get('zh', '')
        if re.search(r'[\u3400-\u9fff]', chinese) and not re.search(r'[\u3040-\u30ff]', chinese):
            approved.update(normalized(row[field]) for field in ['ja', 'real_name'] if row.get(field))
    for name, chinese in overrides.get('names', {}).items():
        if re.search(r'[\u3400-\u9fff]', chinese) and not re.search(r'[\u3040-\u30ff]', chinese):
            approved.add(normalized(name))
    return approved


def pending_names(candidates, aliases, checks, approved, today, refresh=False):
    grouped = {}
    for key, entry in candidates.items():
        known = aliases.get(key, {})
        if known.get('ja') == entry['ja'] and known.get('birthday') == entry['birthday']:
            continue
        if normalized(entry['ja']) in approved:
            continue
        checked = checks.get(key, {})
        if not refresh and checked.get('ja') == entry['ja'] and checked.get('birthday') == entry['birthday']:
            try:
                elapsed = (today - date.fromisoformat(checked.get('checked_at', ''))).days
                if 0 <= elapsed < 30:
                    continue
            except ValueError:
                pass
        grouped.setdefault(entry['ja'], []).append((key, entry))
    return grouped


def table_names(html):
    """Use published translations only alongside a full birthday and both parents."""
    entries = {}
    def forms(value):
        value = re.sub(r'\((?:JPN|USA|GB|IRE|FR|CAN|AUS|NZ)\)', '', value, flags=re.I)
        return {pedigree_name(part) for part in re.split(r'(?<=[\u3040-\u30ff])\s+(?=[A-Za-z])', value)}
    found = False
    for table in BeautifulSoup(html, 'lxml').select('table'):
        rows = table.select('tr')
        headers = [cell.get_text(' ', strip=True) for cell in rows[0].find_all(['th', 'td'])] if rows else []
        if headers[:3] != ['日文馬名', '英文馬名', '中文馬名'] or headers[7:11] != ['父', '母', '外祖父(母父)', '出生年份']:
            continue
        found = True
        for row in rows[1:]:
            cells = [cell.get_text(' ', strip=True) for cell in row.find_all('td', recursive=False)]
            if len(cells) != len(headers): continue
            day = birthday(cells[10]); chinese = cells[2]
            if not day or not re.search(r'[\u3400-\u9fff]', chinese) or re.search(r'[\u3040-\u30ff]', chinese): continue
            entry = {'zh': chinese, 'sire': forms(cells[7]), 'dam': forms(cells[8])}
            entries.setdefault((pedigree_name(cells[0]), day), []).append(entry)
    if not found: raise ValueError('Horse translation table columns changed')
    return entries


def collect_table_names(candidates, aliases, approved, html=None):
    entries = table_names(fetch(TRANSLATION_TABLE) if html is None else html)
    saved = 0
    for key, candidate in candidates.items():
        if key in aliases or normalized(candidate['ja']) in approved: continue
        matches = [entry for entry in entries.get((pedigree_name(candidate['ja']), candidate['birthday']), [])
                   if all(candidate.get(field) and
                          {pedigree_name(value) for value in [candidate[field], *candidate.get(field+'_aliases', [])] if value} & entry[field]
                          for field in ['sire', 'dam'])]
        names = {entry['zh'] for entry in matches}
        if len(names) != 1: continue
        aliases[key] = {**candidate, 'zh': next(iter(names)), 'source': TRANSLATION_TABLE,
                        'identity_source': candidate['profile_source']}
        saved += 1
    return saved


def registered_parent_aliases(horse, profiles, registered_id=None):
    from pipelines.racing_pipeline.netkeiba import horse_key, registered_parent_pair_matches
    hosts = {'db.netkeiba.com', 'db.sp.netkeiba.com', 'en.netkeiba.com'}
    source = urlsplit(horse.get('source_url', ''))
    if source.hostname not in hosts:
        if source.hostname not in ['www.jra.go.jp', 'jra.go.jp', 'www.jra.jp', 'jra.jp', 'sp.jra.jp'] or source.path != '/JRADB/accessU.html': return {}
        identities = [match[1] for key, values in parse_qs(source.query).items() if key.casefold() == 'cname'
                      for value in values if (match := re.match(r'^pw01dud(?:00|10)(\d{10})(?:/|$)', value))]
        expected = registered_id or horse.get('id')
        if identities != [expected] or horse.get('id') != expected: return {}
        accepted = profiles.get(expected, {})
        primary = horse.get('profile', {}); incoming = accepted.get('profile', {})
        day = birthday(primary.get('生年月日', ''))
        if (accepted.get('id') != expected or horse_key(accepted.get('source_url', '')) != expected
                or not day or birthday(incoming.get('生年月日', '')) != day
                or not all(primary.get(field) for field in ['父', '母'])
                or not registered_parent_pair_matches(primary, accepted.get('parents', []), profiles)): return {}
        horse = accepted
    aliases = {}
    for field, role in [('sire', '父'), ('dam', '母')]:
        parents = [parent for parent in horse.get('parents', []) if parent.get('role') == role]
        if len(parents) != 1: continue
        parent = parents[0]; source = parent.get('source_url', '')
        registered = horse_key(source)
        if (urlsplit(source).hostname not in hosts or not registered or parent.get('id') != registered
                or pedigree_name(parent.get('name')) != pedigree_name(horse.get('profile', {}).get(role))): continue
        accepted = profiles.get(registered, {})
        source = accepted.get('source_url', '')
        if (urlsplit(source).hostname not in hosts or horse_key(source) != registered
                or accepted.get('id', registered) != registered): continue
        values = list(dict.fromkeys(accepted.get(name, '') for name in ['name', 'en'] if accepted.get(name)))
        if values: aliases[field+'_aliases'] = values
    return aliases


def collect_hkjc_names(data, candidates, aliases, approved, limit=12):
    from pipelines.racing_pipeline.hkjc import declaration_links, declarations, matched_names, read_word
    generated = generated_racing_path()
    catalog = with_cards(read_json(generated, {}), generated.parent)
    sources = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('name_sources', {}).values()
    urls = {url for url in sources if re.match(r'https://racing\.hkjc\.com/racing/overseas/chinese/\d{8}/S\d+/\d+/(?:entries|reference-odds)\.aspx\?', url)}
    urls.update(read_json(ROOT/'data/sources/racing/overrides.json', {}).get('source_identities', {}).get('hkjc_declaration_pages', []))
    urls.update(url for url in sources if re.match(r'https://www\.hkjc\.com/chinese/corporate/racing_news_item\.asp\?in_file=', url))
    failures = data.setdefault('hkjc_name_failures', {})
    pages = data.setdefault('hkjc_name_pages', {})
    urls.update(pages)
    dates = {race['date'].replace('-', '') for race in catalog.get('races', {}).values()}
    for source in sorted(urls):
        try:
            html = fetch(source)
            urls.update(declaration_links(html, source, dates))
            pages[source] = declarations(html, source, read_word); failures.pop(source, None)
        except (OSError, ValueError) as error: failures[source] = str(error)[:150]
    pending = sorted(url for url in urls if url not in pages)
    for source in pending[:limit]:
        try:
            pages[source] = declarations(fetch(source), source, read_word); failures.pop(source, None)
        except (OSError, ValueError) as error: failures[source] = str(error)[:150]
    saved = 0
    for page in pages.values():
        for match in matched_names(page, catalog.get('races', {}), catalog.get('cards', {})):
            key = 'registered-'+match['registered_id'] if match['registered_id'] else match['horse_id']
            candidate = candidates.get(key)
            if not candidate:
                card = catalog.get('cards', {}).get(match['horse_id'], {})
                if (normalized(card.get('ja', '')) == normalized(match['ja'])
                        and re.search(r'[A-Za-z]', match['ja'])
                        and not re.search(r'[\u3040-\u9fff]', match['ja'])):
                    candidate = {'ja': match['ja'], 'en': match['en'], 'profile_source': match['identity_source']}
            if not candidate or key in aliases or normalized(candidate['ja']) in approved: continue
            aliases[key] = {**candidate, **{field:match[field] for field in ['zh', 'source', 'identity_source', 'race_id']}}
            saved += 1
    print('HKJC bilingual source pages', len(pages), 'new matched names', saved, flush=True)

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
        entries.append({'names':names,'birthday':day,'zh':display_name(title),
            'source':'https://zh.wikipedia.org/wiki/'+quote(title.replace(' ','_')),
            'identity_source':'https://ja.wikipedia.org/wiki/'+quote(page['title'].replace(' ','_'))})
    return entries


def collect_jbis_people(data, races, limit=120, refresh=False):
    from pipelines.racing_pipeline.sources import parse_result, bilingual_result_people
    pages = data.setdefault('jbis_person_name_pages', {})
    failures = data.setdefault('jbis_person_name_failures', {})
    pending = {}
    for race in races.values():
        source = race.get('source_url', '')
        parsed = urlsplit(source)
        if race.get('source_language') != 'en' or parsed.hostname != 'www.jbis.jp':
            continue
        if not re.fullmatch(r'/race/result/\d{8}/\d+/\d+/', parsed.path):
            continue
        if refresh or race['id'] not in pages:
            pending[race['id']] = race
    requests = list(pending.values())
    if limit:
        requests = requests[:limit]
    for index, race in enumerate(requests, 1):
        source = race['source_url'].replace('https://www.jbis.jp/', 'https://www.jbis.or.jp/')
        try:
            japanese = parse_result(fetch(source, refresh=refresh), source)
            people = bilingual_result_people(race, japanese)
            pages[race['id']] = {'source': source, 'english_source': race['source_url'], 'people': people}
            failures.pop(race['id'], None)
        except (OSError, ValueError) as error:
            failures[race['id']] = str(error)[:150]
        if index % 20 == 0:
            print('JBIS bilingual person fields', index, '/', len(requests), flush=True)
    print('JBIS bilingual person fields accepted', len(pages), 'unresolved', len(failures), flush=True)


def collect(limit=120, refresh=False, table_only=False, people_only=False):
    data=read_json(DESTINATION,{})
    corpus=read_json(ROOT/'data/sources/racing/source-records.json',{})
    regional=read_json(ROOT/'data/sources/racing/regional-sources.json',{})
    collect_jbis_people(data, {**corpus.get('races', {}), **regional.get('races', {})}, limit, refresh)
    if people_only:
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
        return
    candidates={}
    race_names={row['registered_id']:row['horse']['name'] for race in corpus.get('jra_races',{}).values() for row in race['entrants']}
    for hid,horse in {**corpus.get('netkeiba_entrants',{}), **corpus.get('jra_entrants',{})}.items():
        profile=horse.get('profile',{})
        candidates['registered-'+hid]={'ja':race_names.get(hid) or horse.get('name',''),'birthday':birthday(profile.get('生年月日','')),'sire':profile.get('父',''),'dam':profile.get('母',''),'profile_source':horse['source_url'],
                                      **registered_parent_aliases(horse, corpus.get('netkeiba_entrants', {}), hid)}
    for hid,horse in regional.get('horses',{}).items():
        candidates['nar-'+hid]={'ja':horse['name'],'birthday':birthday(horse['profile'].get('生年月日','')),'sire':horse['profile'].get('父',''),'dam':horse['profile'].get('母',''),'profile_source':horse['source_url']}
    candidates={key:value for key,value in candidates.items() if value['birthday'] and re.search(r'[\u3040-\u30ff]',value['ja'])}
    aliases=data.setdefault('name_aliases',{})
    for entry in aliases.values():
        entry['zh'] = display_name(entry['zh'])
    checks=read_json(CHECKS,{})
    approved=approved_names(read_window(ROOT/'data/sources/horses/horses-details.js'),
        read_json(ROOT/'data/sources/horses/pedigree-source.json',{}),read_json(ROOT/'data/sources/racing/overrides.json',{}))
    failures=[]
    try:
        print('Chinese translation table accepted',collect_table_names(candidates,aliases,approved),flush=True)
    except Exception as error:
        failures.append(str(error)[:140])
        print('Chinese translation table unavailable',str(error)[:140],flush=True)
    collect_hkjc_names(data, candidates, aliases, approved)
    if table_only:
        write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
        if failures: raise RuntimeError('Chinese name lookup incomplete: '+failures[0])
        return
    today=date.today()
    grouped=pending_names(candidates,aliases,checks,approved,today,refresh)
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
                        checks.pop(key,None)
                    else:
                        checks[key]={**candidate,'checked_at':today.isoformat()}
        except Exception as error:
            failures.append(str(error)[:140])
            print('Chinese name source',str(error)[:140],flush=True)
            if '429' in str(error):break
        if index%10==0 or index==len(batches):
            write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
            write_text(CHECKS,json.dumps(checks,ensure_ascii=False,separators=(',',':'))+'\n')
            print('Chinese names',index,'/',len(batches),'accepted source matches',len(aliases),flush=True)
    write_text(DESTINATION,json.dumps(data,ensure_ascii=False,separators=(',',':'))+'\n')
    write_text(CHECKS,json.dumps(checks,ensure_ascii=False,separators=(',',':'))+'\n')
    if failures:raise RuntimeError('Chinese name lookup incomplete: '+failures[0])

if __name__=='__main__':
    from pipelines.synchronization.sync_knowledge import update_lock
    parser=argparse.ArgumentParser()
    parser.add_argument('--limit',type=int,default=120,help='Maximum names per incremental batch; 0 collects all pending names')
    parser.add_argument('--refresh',action='store_true',help='Recheck names without a matching Chinese article before the 30-day cache expires')
    parser.add_argument('--managed',action='store_true')
    parser.add_argument('--table-only',action='store_true',help='Match public translation tables and declarations without requesting Wikipedia')
    parser.add_argument('--people-only',action='store_true',help='Match names in English and Japanese editions of the same JBIS result')
    args=parser.parse_args()
    if args.limit<0:parser.error('--limit must not be negative')
    if args.managed:
        collect(args.limit,args.refresh,args.table_only,args.people_only)
    else:
        with update_lock() as owned:
            if not owned:raise RuntimeError('A source updater is already running')
            collect(args.limit,args.refresh,args.table_only,args.people_only)
