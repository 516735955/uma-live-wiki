#!/usr/bin/env python3
"""Collect full results and public entrant profiles through observed source links."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import time
from urllib.parse import parse_qs, urlsplit
from bs4 import BeautifulSoup

from pipelines.shared.knowledge_io import ROOT, read_json, read_window, write_text
from pipelines.racing_pipeline.netkeiba import career, result, horse_key, horse_profile, finishing_status, overseas_local_reference, jra_local_reference, normalized, published_start_prize
from pipelines.racing_pipeline.netkeiba import (registered_parent_pair_matches, registered_profile_identity_matches,
                                       corrected_entrant_profiles, parent_birth_precedes_child, parent_sex_matches_role)
from pipelines.racing_pipeline.honors import race_name
from pipelines.racing_pipeline.sources import horse_identity, corrected_career_record, profile_identity, pedigree_name
from pipelines.racing_pipeline.transport import fetch, public_result_html
from pipelines.horses_pipeline.common import CACHE_DIR
from pipelines.synchronization.sync_knowledge import update_lock

DESTINATION = ROOT / 'data/sources/racing/source-records.json'


def generated_racing_directory():
    """Keep the catalog injectable for isolated collection tests."""
    source_dir = DESTINATION.parent
    if source_dir.name == 'racing' and source_dir.parent.name == 'sources':
        return source_dir.parent.parent / 'generated/racing'
    return source_dir
HELPER = ROOT / 'pipelines/collectors/fetch-netkeiba-browser.js'
READY = ROOT / 'data/auto_update/netkeiba-browser/.session-ready'
CACHE = ROOT / 'data/horses_cache/netkeiba'


def source_plan(originals, corpus, historical, regional, overrides, include_fields=False, require_netkeiba=True):
    """Use raw, stable identities so newly added horses need no generated catalog."""
    by_jbis = {horse_identity(h.get('jbis','')):key for key,h in originals.items() if horse_identity(h.get('jbis',''))}
    by_registered = {horse_key(h.get('netkeiba','')):key for key,h in originals.items() if horse_key(h.get('netkeiba',''))}
    by_nar = {key:item['prototype_id'] for key,item in regional.get('identities',{}).items()}
    races = {**corpus.get('netkeiba_races',{}), **historical.get('supplemental_races',{}),
             **historical.get('races',{}), **corpus.get('races',{}), **corpus.get('jra_races',{}),
             **regional.get('races',{}), **{key:race for key,race in overrides.get('races',{}).items() if race.get('entrants')}}
    covered = set(); complete_starts = {}
    fields_needed = {}
    for race in races.values():
        for row in race['entrants']:
            proto = row.get('prototype_id') or by_registered.get(row.get('registered_id')) or by_jbis.get(horse_identity(row.get('horse',{}).get('url',''))) or by_nar.get(row.get('nar_id'))
            if proto:
                covered.add((proto,race['date'],str(row['place'])))
                complete_starts.setdefault((proto,race['date']), []).append(race)
                if include_fields and race.get('id') not in corpus.get('netkeiba_races',{}) and re.fullmatch(r'jbis-\d{8}-(?:1(?:0[1-9]|10)|2\d{2})-\d{2}',race.get('id','')) and any(
                        entrant.get(field) is None for entrant in race['entrants']
                        if entrant['place'] not in ['取消','除外'] for field in ['odds','popularity','earnings']):
                    fields_needed.setdefault(proto,{})[race['date']] = race
    pending = {}
    for key, horse in originals.items():
        registered = horse_key(horse.get('netkeiba',''))
        public_identity = bool(horse_identity(horse.get('jbis', '')))
        if not require_netkeiba and not registered and not public_identity:
            for archive in [historical.get('careers', {}).get(key, {}), corpus.get('horses', {}).get(key, {}),
                            corpus.get('jra_horses', {}).get(key, {})]:
                fields = dict(archive.get('profile', {}))
                parents = archive.get('parents', [])
                lineage = archive.get('pedigree', [])
                if not parents and len(lineage) >= 4: parents = [lineage[0], lineage[3]]
                fields.update(dict(zip(['父', '母'], [parent.get('name', '') for parent in parents])))
                fields['生年月日'] = re.sub(r'\s+', '', fields.get('生年月日', ''))
                identity = profile_identity(archive.get('name'), fields)
                english = horse.get('en', '')
                named = (pedigree_name(archive.get('name')) == pedigree_name(horse.get('ja'))
                         or bool(english and re.search(r'(?<![A-Za-z])'+re.escape(english)+r'(?![A-Za-z])', archive.get('name', ''), re.I)))
                if archive.get('source_url') and named and identity and (not parents or len(parents) == 2) and int(identity[1][:4]) == horse.get('born'):
                    public_identity = True; break
        if not horse.get('cids') or (not registered and (require_netkeiba or not public_identity)):
            continue
        calendar = {}
        references=[row for row in historical.get('careers',{}).get(key,{}).get('records',[]) if row.get('race_id') in races]
        for rows in [historical.get('careers',{}).get(key,{}).get('records',[]),
                     corpus.get('netkeiba_records',{}).get(key,[]), corpus.get('records',{}).get(key,[]),
                     regional.get('records',{}).get(key,[]), corpus.get('jra_horses',{}).get(key,{}).get('records',[])]:
            for row in rows:
                row = corrected_career_record(row, historical.get('careers',{}).get(key,{}).get('source_url'),
                                              overrides.get('horses',{}).get(key,{}).get('career_updates',{}))
                local=overseas_local_reference(row,references) or jra_local_reference(row,references)
                if local:row={**row,'reported_date':row['date'],'date':local['date']}
                day = row.get('date','').replace('.','-')
                if day:
                    useful = {field:value for field,value in row.items() if value not in (None,'',[],{}) and
                              not (field=='place' and value in ['**','--','-'])}
                    if useful.get('place'):
                        useful['place'],status_fields=finishing_status(str(useful['place']))
                        useful.update(status_fields)
                    calendar[day] = {**calendar.get(day,{}), **useful, 'date':day}
                if row.get('race_id') in races:
                    covered.add((key,day,str(row.get('place'))))
        def complete_same_start(row):
            matches = [race for race in complete_starts.get((key,row['date']), [])
                       if row.get('name') and race_name(row['name']) == race_name(race.get('series_name') or race.get('name',''))
                       and row.get('distance') and row['distance'] == race.get('distance')
                       and (not row.get('field') or not race.get('field') or row['field'] == race['field'])
                       and (row.get('track') in ['米','英','仏','仏国','伊','独','豪','新','海外']
                            or normalized(row.get('track')) == normalized(race.get('course')))]
            return len(matches) == 1
        missing = [row for row in calendar.values() if row.get('place') not in ['取消','除外'] and
                   (key,row['date'],str(row.get('place'))) not in covered and not complete_same_start(row)]
        expected = sum(map(int,re.findall(r'(\d+)[戦戰战场]',horse.get('facts',{}).get('record',''))))
        if missing or not calendar or expected > len(calendar) or fields_needed.get(key):
            pending[key] = {'url':f'https://db.sp.netkeiba.com/horse/result/{registered}/' if registered else '',
                            'registered_id':registered,'calendar':calendar,'missing':missing,'expected':expected,
                            'fields':fields_needed.get(key,{})}
    return pending, covered


def cached(url, *, public=False):
    path = CACHE / (hashlib.sha1(url.encode()).hexdigest()[:16] + '.txt')
    if public and not path.exists(): path = Path(CACHE_DIR) / path.name
    return path.read_text(encoding='utf-8') if path.exists() else ''


def browser_fetch(urls, refresh=False):
    requests = list(dict.fromkeys(urls))
    temporarily_unavailable = []
    for offset in range(0, len(requests), 40):
        batch = requests[offset:offset + 40]
        completed = subprocess.run(['node', str(HELPER), *(['--refresh'] if refresh else [])],
            input=json.dumps(batch), text=True, encoding='utf-8', cwd=ROOT, capture_output=True,
            timeout=max(60, len(batch) * 40 + 30), check=False)
        progress = [line for line in completed.stdout.splitlines()
                    if re.fullmatch(r'netkeiba cached \d+/\d+|netkeiba source pages saved \d+', line)]
        if progress:
            print(progress[-1], flush=True)
        for line in completed.stdout.splitlines():
            missing = re.fullmatch(r'netkeiba profile temporarily unavailable: (https://db\.sp\.netkeiba\.com/horse/[\da-z]+/)', line, re.I)
            if missing and missing[1] in batch:
                temporarily_unavailable.append(missing[1])
        if completed.returncode:
            status = re.search(r'netkeiba source unavailable \(HTTP (\d{3})\)', completed.stderr)
            reason = 'HTTP ' + status[1] if status else 'three temporarily unavailable profiles' if 'netkeiba temporary profile failures reached 3' in completed.stderr else 'member page unavailable' if 'netkeiba member page unavailable' in completed.stderr else 'network change' if 'ERR_NETWORK_CHANGED' in completed.stderr else 'browser protocol error' if 'SyntaxError' in completed.stderr and 'JSON' in completed.stderr else 'source session or transport error'
            source = re.search(r'netkeiba member page unavailable: (https://db\.sp\.netkeiba\.com/(?:horse|race)/[\da-z/]+/)', completed.stderr, re.I)
            if source: reason += '; ' + source[1]
            detail = re.search(r'netkeiba member page unavailable: https://db\.sp\.netkeiba\.com/(?:horse|race)/[\da-z/]+/; (registration incomplete|member preview|source redirected(?: to [a-z0-9.-]+)?)', completed.stderr, re.I)
            if detail: reason += '; ' + detail[1]
            diagnostic = re.search(r'\[home query=[01], healthy=[01], rawGate=[01], textGate=[01](?:, keys=[A-Za-z_,]{1,124})?(?:, pid=(?:absent|error|index|login|logout|other))?\]', completed.stderr)
            if diagnostic: reason += '; ' + diagnostic[0]
            request = re.search(r'netkeiba request failed: (https://db\.sp\.netkeiba\.com/(?:horse|race)/[\da-z/]+/) \((timeout|transport error)\)', completed.stderr, re.I)
            if request: reason = request[2] + '; ' + request[1]
            failure = RuntimeError('netkeiba browser stopped (' + reason + '); previously cached pages remain available')
            failure.temporarily_unavailable = temporarily_unavailable
            raise failure
    return temporarily_unavailable


def entrant_profile_plan(corpus, horse_ids=(), refresh=False, additional_races=()):
    """Follow result links and three parent generations without creating horse pages."""
    identities = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('source_identities', {})
    profiles = corrected_entrant_profiles(corpus.get('netkeiba_entrants', {}),
        identities.get('netkeiba_profile_corrections', {}))
    approved_aliases = identities.get('netkeiba_profile_aliases', {})
    queue = {}; conflicts = set()
    for race in [*corpus.get('netkeiba_races', {}).values(), *additional_races]:
        if horse_ids and not any(row.get('prototype_id') in horse_ids for row in race['entrants']):
            continue
        for row in race['entrants']:
            url = row.get('horse', {}).get('url', '')
            registered = horse_key(url)
            if not registered: continue
            name = row['horse']['name']
            if registered in queue and normalized(queue[registered]['name']) != normalized(name):
                conflicts.add(registered)
            queue.setdefault(registered, {'name': name, 'url': url, 'depth': 0})
    wanted = {corpus.get('jra_horses', {}).get(key, {}).get('id') for key in horse_ids} - {None, ''}
    for race in corpus.get('jra_races', {}).values():
        if horse_ids and not any(row.get('registered_id') in wanted or row.get('prototype_id') in horse_ids
                                 for row in race['entrants']):
            continue
        for row in race['entrants']:
            registered = row.get('registered_id', '')
            primary = corpus.get('jra_entrants', {}).get(registered, {})
            name = row.get('horse', {}).get('name', '')
            if not re.fullmatch(r'\d{10}', registered) or not profile_identity(primary.get('name', ''), primary.get('profile', {})):
                continue
            if pedigree_name(name) != pedigree_name(primary['name']): continue
            if registered in queue and pedigree_name(queue[registered]['name']) != pedigree_name(name):
                conflicts.add(registered)
            queue.setdefault(registered, {'name': name, 'url': 'https://db.sp.netkeiba.com/horse/'+registered+'/', 'depth': 0})
    for registered, item in list(queue.items()):
        if registered in profiles or registered in conflicts: continue
        failure = corpus.get('netkeiba_failures', {}).get(item['url'])
        if failure not in ['Entrant birthday or parent pair conflicts with the JRA profile',
                           'netkeiba profile identity does not match the observed horse']: continue
        primary = corpus.get('jra_entrants', {}).get(registered, {})
        established = profile_identity(primary.get('name', ''), primary.get('profile', {}))
        if not established: continue
        try:
            if failure == 'netkeiba profile identity does not match the observed horse':
                source = urlsplit(primary.get('source_url', ''))
                cname = parse_qs(source.query).get('CNAME', [])
                english = primary.get('en', '')
                if (primary.get('id') != registered or horse_key(item['url']) != registered
                        or source.scheme != 'https' or source.hostname not in ['www.jra.go.jp', 'jra.go.jp']
                        or source.path != '/JRADB/accessU.html' or len(cname) != 1
                        or not re.fullmatch(r'pw01dud(?:00|10)' + re.escape(registered) + r'/[0-9a-fA-F]+', cname[0])
                        or not re.search(r'[A-Za-z]', english)):
                    continue
                observed = horse_profile(cached(item['url'], public=True), item['url'], english)
                if (observed.get('id') != registered or pedigree_name(english) not in
                        {pedigree_name(observed.get('name', '')), pedigree_name(observed.get('en', ''))}):
                    continue
            else:
                observed = horse_profile(cached(item['url'], public=True), item['url'], item['name'])
            current = profile_identity(observed['name'], observed['profile'])
            year_only_match = (failure in ['Entrant birthday or parent pair conflicts with the JRA profile',
                                           'netkeiba profile identity does not match the observed horse']
                               and registered_profile_identity_matches(primary, observed, registered, profiles, approved_aliases))
            if (not year_only_match and (not current or current[1] != established[1])): continue
            if (not year_only_match and failure != 'netkeiba profile identity does not match the observed horse'
                    and current[0] != established[0]): continue
            for parent in observed['parents']:
                if not parent_birth_precedes_child(observed, profiles.get(parent['id'], {})): continue
                if not parent_sex_matches_role(profiles.get(parent['id'], {}), parent.get('role')): continue
                queue.setdefault(parent['id'], {'name': parent['name'], 'url': parent['source_url'], 'depth': 1, 'identity_dependency': True})
        except ValueError: continue
    for depth in range(3):
        for registered, item in list(queue.items()):
            if item['depth'] != depth: continue
            for parent in profiles.get(registered, {}).get('parents', []):
                if not parent_birth_precedes_child(profiles[registered], profiles.get(parent['id'], {})): continue
                if not parent_sex_matches_role(profiles.get(parent['id'], {}), parent.get('role')): continue
                queue.setdefault(parent['id'], {'name': parent['name'], 'url': parent['source_url'], 'depth': depth + 1})
    return {registered: item for registered, item in queue.items() if registered not in conflicts and (refresh or registered not in profiles)}


def fetch_public_profile(url, refresh=False):
    """Retry one interrupted connection before using the configured member session."""
    try:
        return fetch(url, refresh=refresh)
    except OSError as error:
        if not re.search(r'curl: \((?:5|6|7|28|35|52|55|56)\)', str(error)): raise
        time.sleep(1.2)
        return fetch(url, refresh=refresh)


def collect_entrant_profiles(corpus, args):
    saved = 0; error = ''
    regional = read_json(ROOT/'data/sources/racing/regional-sources.json', {})
    historical = read_json(ROOT/'data/sources/racing/historical-sources.json', {})
    approved_aliases = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('source_identities', {}).get('netkeiba_profile_aliases', {})
    additional_races = [*corpus.get('races', {}).values(), *historical.get('supplemental_races', {}).values(),
                        *historical.get('races', {}).values(), *regional.get('races', {}).values()]
    identity_profiles = [*corpus.get('jra_entrants', {}).values(), *regional.get('horses', {}).values()]
    # New parent links become eligible on the next incremental run.
    planned = entrant_profile_plan(corpus, args.horse or (), args.refresh, additional_races)
    failures = corpus.setdefault('netkeiba_failures', {})
    temporarily_unavailable = set()
    def record_unavailable(sources):
        for source in sources or ():
            temporarily_unavailable.add(source)
            failures[source] = 'Profile temporarily unavailable after homepage redirect retry'
    urls = [item['url'] for item in sorted(planned.values(), key=lambda item: (item['url'] in failures, not item.get('identity_dependency'))) if args.refresh or not cached(item['url'], public=True)]
    public_pages = {}
    consecutive_failures = 0
    member_batch = getattr(args, 'profiles_browser', False) or (getattr(args, 'fields', False) and READY.exists())
    if not args.cache_only and member_batch:
        if READY.exists():
            remaining = urls[:args.limit]
            while remaining:
                try:
                    record_unavailable(browser_fetch(remaining, args.refresh))
                    break
                except RuntimeError as failure:
                    record_unavailable(getattr(failure, 'temporarily_unavailable', ()))
                    error = str(failure)
                    source = re.search(r'https://db\.sp\.netkeiba\.com/horse/[\da-z]+/', error, re.I)
                    if source: failures[source[0]] = error
                    interrupted = re.match(r'netkeiba browser stopped \((?:timeout|transport error); ', error)
                    if not interrupted or not source or source[0] not in remaining: break
                    position = remaining.index(source[0])
                    consecutive_failures = consecutive_failures + 1 if position == 0 else 1
                    if consecutive_failures >= 3: break
                    remaining = remaining[position + 1:]
                    if remaining: time.sleep(1.2)
        else:
            error = 'netkeiba member collection is not configured; accepted profiles remain available'
    elif not args.cache_only:
        for index, url in enumerate(urls[:args.limit], 1):
            try:
                public_pages[url] = fetch_public_profile(url, refresh=args.refresh)
                body = BeautifulSoup(public_pages[url], 'lxml').get_text(' ', strip=True)
                if re.search(r'captcha|access denied|アクセスが集中|アクセスを制限', body, re.I):
                    public_pages.pop(url)
                    raise ValueError('Public source access check requires attention')
            except (OSError, ValueError) as failure:
                failures[url] = 'Public entrant profile could not be read'
                page_error = 'netkeiba public profile collection incomplete; accepted profiles remain available'
                interrupted = isinstance(failure, OSError) and re.search(r'curl: \((?:5|6|7|28|35|52|55|56)\)', str(failure))
                recovered = False
                if isinstance(failure, OSError) and READY.exists():
                    try:
                        record_unavailable(browser_fetch([url], args.refresh))
                        recovered = url not in temporarily_unavailable and bool(cached(url, public=True))
                    except RuntimeError as member_error:
                        record_unavailable(getattr(member_error, 'temporarily_unavailable', ()))
                        page_error = str(member_error)
                        interrupted = interrupted and re.search(r'\((?:transport error|timeout|network change)(?:;|\))', page_error)
                if not recovered:
                    error = page_error
                    consecutive_failures += 1
                    if not interrupted or consecutive_failures >= 3: break
                    time.sleep(1.2)
                    continue
            consecutive_failures = 0
            if index % 20 == 0: print(f'netkeiba public profiles read {index}/{min(len(urls),args.limit)}', flush=True)
            time.sleep(1.2)
    def official_jra_registration(primary, registered):
        source = urlsplit(primary.get('source_url', ''))
        cname = parse_qs(source.query).get('CNAME', [])
        return (primary.get('id') == registered
                and source.scheme == 'https' and source.hostname in ['www.jra.go.jp', 'jra.go.jp']
                and source.path == '/JRADB/accessU.html' and len(cname) == 1
                and bool(re.fullmatch(r'pw01dud(?:00|10)' + re.escape(registered) + r'/[0-9a-fA-F]+', cname[0])))
    for registered, item in sorted(planned.items(), key=lambda entry: -entry[1].get('depth', 0)):
        if item['url'] in temporarily_unavailable: continue
        html = public_pages.get(item['url']) or cached(item['url'], public=True)
        if not html: continue
        try:
            primary = corpus.get('jra_entrants', {}).get(registered, {})
            established = profile_identity(primary.get('name', ''), primary.get('profile', {}))
            try:
                profile = horse_profile(html, item['url'], item['name'], identity_profiles,
                                       corpus.get('netkeiba_entrants', {}), approved_aliases)
            except ValueError as original_error:
                if (str(original_error) != 'netkeiba profile identity does not match the observed horse'
                        or not established or not primary.get('en')):
                    raise
                try:
                    profile = horse_profile(html, item['url'], primary['en'], identity_profiles,
                                           corpus.get('netkeiba_entrants', {}), approved_aliases)
                except ValueError:
                    raise original_error
                if not registered_profile_identity_matches(primary, profile, registered,
                                                           corpus.get('netkeiba_entrants', {}), approved_aliases):
                    raise original_error
            if (established and primary.get('en')
                    and pedigree_name(item['name']) in {pedigree_name(primary.get('name')), pedigree_name(primary.get('en'))}
                    and normalized(profile.get('name')) != normalized(primary.get('name'))
                    and official_jra_registration(primary, registered)):
                try:
                    named_profile = horse_profile(html, item['url'], primary['name'], identity_profiles,
                                                  corpus.get('netkeiba_entrants', {}), approved_aliases)
                except ValueError:
                    named_profile = None
                named_identity = profile_identity(named_profile.get('name', ''), named_profile.get('profile', {})) if named_profile else None
                if (named_profile and named_profile.get('identity_source') == primary.get('source_url')
                        and named_profile.get('id') == registered and named_identity and named_identity[:2] == established[:2]
                        and registered_parent_pair_matches(primary.get('profile', {}), named_profile.get('parents', []),
                                                           corpus.get('netkeiba_entrants', {}), approved_aliases)):
                    profile = named_profile
            if profile['id'] != registered: raise ValueError('Entrant registration changed')
            incoming = profile_identity(profile['name'], profile['profile'])
            year_only_match = bool(established and registered_profile_identity_matches(
                primary, profile, registered, corpus.get('netkeiba_entrants', {}), approved_aliases))
            if established and (not year_only_match and
                                (not incoming or established[:2] != incoming[:2] or
                                 not registered_parent_pair_matches(primary.get('profile', {}), profile['parents'], corpus.get('netkeiba_entrants', {}), approved_aliases))):
                raise ValueError('Entrant birthday or parent pair conflicts with the JRA profile')
            corpus.setdefault('netkeiba_entrants', {})[registered] = profile
            failures.pop(item['url'], None); saved += 1
        except ValueError as failure:
            failures[item['url']] = str(failure)
    print(f'netkeiba entrant profiles saved {saved}; pending {len(entrant_profile_plan(corpus, args.horse or (), additional_races=additional_races))}', flush=True)
    return error


def collect_public_fields(limit, workers, regional=False):
    """Follow the public meeting index and verify each complete domestic result against its winner."""
    from concurrent.futures import ThreadPoolExecutor
    from collections import defaultdict
    from pipelines.racing_pipeline.netkeiba import result_field_supplements, race_conditions_supplement, confirmed_public_roster
    archive_path = DESTINATION.with_name('historical-sources.json')
    archive = read_json(archive_path)
    saved = archive.setdefault('edition_field_results', {})
    covered = set(read_json(DESTINATION)['netkeiba_races']) | set(saved)
    by_day = defaultdict(list)
    for key,race in read_json(generated_racing_directory()/'catalog.json')['races'].items():
        if key in covered: continue
        if regional:
            if not re.fullmatch(r'course-2\d{2}(?:-old)?', race.get('course_id','')): continue
        elif not re.fullmatch(r'jbis-\d{8}-1(?:0[1-9]|10)-\d{2}', key): continue
        if not race.get('distance'): continue
        if any(str(row['place']).isdigit() and (row.get('odds') is None or
               int(row['place']) <= 5 and row.get('earnings') is None) for row in race['entrants']):
            by_day[race['date']].append(race)
    days = sorted(by_day,reverse=True)[:limit]
    print('Public result dates:',len(days),'races:',sum(len(by_day[d]) for d in days),flush=True)
    def read(day):
        html = fetch('https://db.netkeiba.com/race/list/'+day.replace('-','')+'/',cache_html=False,timeout=12)
        page = BeautifulSoup(html,'lxml')
        ids = {m[1]:a.get_text(strip=True) for a in page.select('a[href]') if a.get_text(strip=True) and (m:=re.fullmatch(
            r'(?:https?://db(?:\.sp)?\.netkeiba\.com)?/race/(\d{12})/',a['href']))}
        accepted = []
        incomplete = False
        for race in by_day[day]:
            primary = race
            if regional:
                title = pedigree_name(re.split(r'[(（]',race['name'])[0])
                def same_title(name):
                    display = pedigree_name(re.split(r'[(（]',name)[0])
                    return display == title or len(display) >= 7 and title.startswith(display)
                candidates = [key for key,name in ids.items() if key[6:10]==day[5:].replace('-','') and same_title(name)]
                if len(candidates) == 1:
                    code = race['course_id'].split('-')[1]
                    primary = {**race,'id':'jbis-'+day.replace('-','')+'-'+code+'-'+candidates[0][-2:]}
            else:
                _,stamp,code,num = race['id'].split('-')
                candidates = [key for key in ids if key[:4] == stamp[:4] and key[4:6] == code[-2:] and key[-2:] == num]
            winner = next((r for r in race['entrants'] if r['place']=='1'),None)
            if len(candidates)!=1 or not winner: continue
            url = 'https://db.sp.netkeiba.com/race/'+candidates[0]+'/'
            starters = sum(r['place'] not in ('取消','除外','出走取消','競走除外') and r.get('started') is not False for r in race['entrants'])
            html = public_result_html(url)
            expected = {'date':day,'field':starters,'winner':winner}
            if regional: expected.update(race_id=primary['id'], track=race.get('course') or race.get('course_name', ''))
            try:
                match = result(html,url,expected)
            except ValueError as error:
                if 'winner does not match' not in str(error):
                    incomplete = True
                    continue
                try: match = result(html,url,{**expected,'public_primary':primary})
                except ValueError:
                    incomplete = True
                    continue
            if match['id'] != primary['id'] or match['distance'] != race['distance']: continue
            if regional and not confirmed_public_roster(primary,match): continue
            fields = result_field_supplements(primary,match)
            if not fields and not race_conditions_supplement(primary,match): continue
            # Keep the numbered field for identity checks when rebuilding against future catalog revisions.
            keep = ('number','place','horse','registered_id','weight','time','jockey','odds','popularity',
                    'earnings','earnings_currency','earnings_unit','passing','bodyweight','last_3f','margin','result_note')
            match['entrants'] = [{k:r[k] for k in keep if r.get(k) not in (None,'')} for r in match['entrants']]
            entry = {k:match[k] for k in ('id','date','distance','source_url','entrants','weather','condition','start_time')}
            if primary['id'] != race['id']: entry['edition_id'] = race['id']
            accepted.append(entry)
        return accepted, incomplete
    failed = added = 0
    with ThreadPoolExecutor(max_workers=max(1,min(workers,5))) as pool:
        for offset in range(0,len(days),25):
            futures = [pool.submit(read,day) for day in days[offset:offset+25]]
            modified = False
            denied = 0
            for future in futures:
                try:
                    results, incomplete = future.result()
                    failed += int(incomplete)
                    for race in results:
                        saved[race.get('edition_id',race['id'])] = race
                        added += 1
                        modified = True
                except (OSError,ValueError) as error:
                    failed += 1
                    if re.search(r'\b(?:401|403|429)\b|access verification',str(error),re.I): denied += 1
            if modified: write_text(archive_path,json.dumps(archive,ensure_ascii=False,separators=(',',':'))+'\n')
            print('Dates checked',offset+len(futures),'accepted races',added,'unreadable or conflicting dates',failed,flush=True)
            if denied == len(futures): break


def collect(args):
    originals = read_window(ROOT/'data/sources/horses/horses-details.js')
    corpus = read_json(DESTINATION,{})
    placing_corrections = read_json(ROOT/'data/sources/racing/overrides.json', {}).get('netkeiba_placing_corrections', {})
    historical = read_json(ROOT/'data/sources/racing/historical-sources.json',{})
    regional = read_json(ROOT/'data/sources/racing/regional-sources.json',{})
    pending, covered = source_plan(originals,corpus,
        historical, regional,
        read_json(ROOT/'data/sources/racing/overrides.json',{}),getattr(args,'fields',False))
    if args.horse:
        pending = {key:item for key,item in pending.items() if key in args.horse}
    if args.plan:
        additional_races = [*corpus.get('races', {}).values(), *historical.get('supplemental_races', {}).values(),
                            *historical.get('races', {}).values(), *regional.get('races', {}).values()]
        print(json.dumps({'horses':len(pending),'missing_known_starts':sum(len(item['missing']) for item in pending.values()),
                          'known_races_needing_fields':len({race['id'] for item in pending.values() for race in item['fields'].values()}),
                          'pending':{key:len(item['missing']) for key,item in pending.items()},
                          'entrant_profiles_pending':len(entrant_profile_plan(corpus,args.horse or (),args.refresh,additional_races))},ensure_ascii=False))
        return
    if args.profiles_only or getattr(args, 'profiles_browser', False):
        error = collect_entrant_profiles(corpus, args)
        write_text(DESTINATION,json.dumps(corpus,ensure_ascii=False,separators=(',',':'))+'\n')
        if error: raise RuntimeError(error)
        return
    if not READY.exists() and not args.cache_only:
        print('netkeiba member collection is not configured; public source updates continue')
        if getattr(args,'results_only',False):return
        error = collect_entrant_profiles(corpus, args)
        write_text(DESTINATION,json.dumps(corpus,ensure_ascii=False,separators=(',',':'))+'\n')
        if error: raise RuntimeError(error)
        return
    # Cached careers do not consume the network batch, so later horses progress too.
    uncached = [item['url'] for item in pending.values() if not cached(item['url'])]
    browser_error = ''
    if not args.cache_only:
        try:
            urls = [item['url'] for item in pending.values()] if args.refresh else uncached
            browser_fetch(urls[:args.limit],args.refresh)
        except RuntimeError as error:
            browser_error = str(error)
    failures = corpus.setdefault('netkeiba_failures',{})
    requests = {}
    for key, item in pending.items():
        try:
            html = cached(item['url'])
            if not html:
                continue
            profile = career(html,item['url'],originals[key]['ja'],[originals[key].get('en','')])
            if profile['registered_id'] != item['registered_id']:
                raise ValueError('Career registered identity does not match the established horse')
            # Partial source calendars may supply useful links, but cannot replace a full career.
            if len(profile['records']) >= item['expected']:
                corpus.setdefault('netkeiba_horses',{})[key] = profile
                corpus.setdefault('netkeiba_records',{})[key] = profile['records']
            for record in profile['records']:
                fields_race=item['fields'].get(record['date'])
                local=overseas_local_reference(record,item['calendar'].values())
                covered_day=local['date'] if local else record['date']
                if not fields_race and (record.get('place') in ['取消','除外'] or (key,covered_day,str(record.get('place'))) in covered):
                    continue
                established = item['calendar'].get(record['date'],{})
                corrections = placing_corrections.get(record['source_url'], {})
                correction = corrections.get(item['registered_id'], {})
                if established.get('place') and str(established['place']) != str(record['place']):
                    if not (correction.get('source') and correction.get('reported_place') == str(record['place']) and correction.get('place') == str(established['place'])):
                        failures[record['source_url']] = 'Career finish conflicts with the established source'
                        continue
                expected = {**record,**established,'date':record['date'],
                            'registered_id':item['registered_id'],'prototype_id':key,
                            'placing_corrections': corrections}
                expected['field'] = established.get('field') or record.get('field')
                if fields_race:
                    expected['field']=sum(row['place'] not in ['取消','除外'] and row.get('started') is not False for row in fields_race['entrants'])
                    expected['race_id']=fields_race['id']
                    expected['conditions']=fields_race.get('conditions','')
                    expected['needs_fields']=True
                requests.setdefault(record['source_url'],[]).append(expected)
            failures.pop(item['url'],None)
        except ValueError as error:
            failures[item['url']] = str(error)
    if args.cache_only:
        for race in corpus.get('netkeiba_races',{}).values():
            for row in race['entrants']:
                key = row.get('prototype_id')
                if not key or args.horse and key not in args.horse:
                    continue
                requests.setdefault(race['source_url'],[]).append({'date':race['date'],'field':race['field'],
                    'registered_id':row['registered_id'],'prototype_id':key,'place':row['place'],
                    'track':race['course'],'race_id':race['id'],'conditions':race.get('conditions',''),
                    'placing_corrections': placing_corrections.get(race['source_url'], {}),
                    'distance':race.get('distance'),'surface':race.get('surface','')})
    if not args.cache_only and not browser_error:
        try:
            urls = sorted((url for url in requests if args.refresh or not cached(url)),
                          key=lambda url: (url in failures, all(row.get('needs_fields') for row in requests[url])))
            browser_fetch(urls[:args.limit],args.refresh)
        except RuntimeError as error:
            browser_error = str(error)
    saved = 0
    for url, expected_records in requests.items():
        try:
            html = cached(url)
            if not html:
                continue
            race = result(html,url,expected_records[0])
            for expected in expected_records[1:]:
                verified = result(html,url,expected)
                for row in race['entrants']:
                    if row['registered_id'] == expected['registered_id']:
                        row['prototype_id'] = expected['prototype_id']
                if verified['id'] != race['id']:
                    raise ValueError('Race identity differs between prototype records')
            existing = corpus.setdefault('netkeiba_races', {}).get(race['id'], {})
            prototypes = {row['registered_id']: row['prototype_id'] for row in existing.get('entrants', [])
                          if row.get('registered_id') and row.get('prototype_id')}
            for row in race['entrants']:
                if row['registered_id'] in prototypes:
                    row.setdefault('prototype_id', prototypes[row['registered_id']])
            corpus['netkeiba_races'][race['id']] = race
            for records in corpus.get('netkeiba_records',{}).values():
                for record in records:
                    if record['source_race_id'] == race['source_race_id']:
                        record['race_id'] = race['id']
            failures.pop(url,None); saved += 1
        except ValueError as error:
            failures[url] = str(error)
    race_ids = {race['source_race_id']:key for key,race in corpus.get('netkeiba_races',{}).items()}
    for records in corpus.get('netkeiba_records',{}).values():
        for record in records:
            record['race_id'] = race_ids.get(record['source_race_id'],'')
            if record['race_id'] or record.get('place') in ['取消','除外']:
                failures.pop(record['source_url'],None)
    for key, records in corpus.get('netkeiba_records', {}).items():
        registered = corpus.get('netkeiba_horses', {}).get(key, {}).get('registered_id')
        for record in records:
            if record.get('race_id') or record.get('earnings') is not None: continue
            html = cached(record['source_url'])
            if not html: continue
            amount = published_start_prize(html, record['source_url'], record, registered)
            if amount is not None: record.update(earnings=amount, earnings_currency='JPY', earnings_unit=10000)
    profile_error = '' if getattr(args,'results_only',False) else collect_entrant_profiles(corpus, args)
    browser_error = browser_error or profile_error
    failed_request = re.search(r'netkeiba browser stopped \((?:timeout|transport error); (https://db\.sp\.netkeiba\.com/(?:horse|race)/[\da-z/]+/)', browser_error, re.I)
    if failed_request:
        failures[failed_request[1]] = browser_error
    write_text(DESTINATION,json.dumps(corpus,ensure_ascii=False,separators=(',',':'))+'\n')
    print(f'netkeiba full results saved {saved}; unresolved sources {len(failures)}',flush=True)
    if browser_error:
        raise RuntimeError(browser_error)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--plan',action='store_true',help='List missing work without opening a browser or changing data')
    parser.add_argument('--login',action='store_true',help='Save a dedicated member browser session after interactive sign-in')
    parser.add_argument('--managed',action='store_true')
    parser.add_argument('--cache-only',action='store_true')
    parser.add_argument('--profiles-only',action='store_true',help='Incrementally collect result entrants and their linked ancestors')
    parser.add_argument('--profiles-browser',action='store_true',help='Collect entrant profiles in batches through the configured member browser')
    parser.add_argument('--results-only',action='store_true',help='Collect race results without starting an entrant profile batch')
    parser.add_argument('--public-fields',action='store_true',help='Read complete public result pages for existing domestic races')
    parser.add_argument('--regional-fields',action='store_true',help='Follow dated regional meeting links and match the complete published roster')
    parser.add_argument('--workers',type=int,default=2)
    parser.add_argument('--fields',action='store_true',help='Also fill missing odds, popularity and actual earnings in established Japanese results')
    parser.add_argument('--refresh',action='store_true')
    parser.add_argument('--limit',type=int,default=12,help='Maximum new pages per incremental source batch')
    parser.add_argument('--horse',nargs='+',help='Restrict collection to prototype IDs')
    args = parser.parse_args()
    if args.results_only and (args.profiles_only or args.profiles_browser):
        parser.error('--results-only cannot be combined with a profile-only mode')
    if args.limit < 1:
        parser.error('--limit must be positive')
    if args.public_fields or args.regional_fields:
        with update_lock() as owned:
            if not owned: raise RuntimeError('A source updater is already running')
            collect_public_fields(args.limit,args.workers,args.regional_fields)
    elif args.login:
        with update_lock() as owned:
            if not owned:
                raise RuntimeError('A source updater is already running')
            subprocess.run(['node',str(HELPER),'--login'],cwd=ROOT,check=True)
    elif args.managed or args.plan:
        collect(args)
    else:
        with update_lock() as owned:
            if not owned:
                raise RuntimeError('A source updater is already running')
            collect(args)


if __name__ == '__main__':
    main()
