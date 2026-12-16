"""Parse member-visible racing facts without treating a preview as a full result."""
import re
import unicodedata
from collections import Counter
from datetime import date as calendar_date
from urllib.parse import parse_qs, urljoin, urlsplit

from bs4 import BeautifulSoup
from pipelines.racing_pipeline.sources import number, text, pedigree_name, profile_identity
from pipelines.racing_pipeline.honors import race_name

COURSES = {'01':('札幌','101'),'02':('函館','102'),'03':('福島','103'),
           '04':('新潟','104'),'05':('東京','105'),'06':('中山','106'),
           '07':('中京','107'),'08':('京都','108'),'09':('阪神','109'),'10':('小倉','110')}
PREVIEW = re.compile(r'続きは無料会員|無料登録して一覧を見る|アカウントの登録が完了していません')


def normalized(value):
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', str(value or ''))).casefold()


def corrected_entrant_profiles(profiles, corrections):
    """Apply sourced facts to the specified registration without altering raw records."""
    output = dict(profiles)
    for registered, change in corrections.items():
        raw = profiles.get(registered, {})
        fields = raw.get('profile', {})
        if (raw.get('id') != registered or raw.get('source_url') != 'https://db.sp.netkeiba.com/horse/'+registered+'/'
                or pedigree_name(raw.get('name')) != pedigree_name(change.get('name'))
                or fields.get('生年月日') not in [change.get('reported_birthday'), change.get('birthday')]
                or [pedigree_name(fields.get(role)) for role in ['父', '母']] !=
                   [pedigree_name(value) for value in change.get('parents', [])]
                or not change.get('source')):
            continue
        calendar_date.fromisoformat(change['birthday'])
        output[registered] = {**raw, 'profile': {**fields, '生年月日': change['birthday']},
                              'identity_source': change['source'],
                              **({'en': change['en']} if change.get('en') else {})}
    return output


def parent_birth_precedes_child(child, parent):
    """Keep unknown dates unresolved; a known parent must precede the child's year."""
    def year(raw):
        value = raw.get('profile', {}).get('生年月日') or raw.get('born') or ''
        match = re.search(r'\d{4}', str(value))
        return int(match[0]) if match else None
    child_year, parent_year = year(child), year(parent)
    return child_year is None or parent_year is None or parent_year < child_year


def parent_sex_matches_role(parent, role):
    """Reject a known mare as sire, or a known male as dam; retain unknown sex."""
    if role not in ['父', '母', 'sire', 'dam']: return True
    sex = str(parent.get('profile', {}).get('性別') or '').strip()
    if role in ['父', 'sire']:
        return sex not in ['牝', '牝馬', '牝马', '雌', 'F', 'Mare', 'Filly']
    return sex not in ['牡', '牡馬', '牡马', 'セ', 'セン', '騸', '阉', '阉马', 'M', 'G', 'Horse', 'Colt', 'Gelding']


def overseas_local_reference(record, references):
    """Match a Japan-dated overseas listing to an already sourced full result."""
    source_id=record.get('source_race_id','')
    if not re.fullmatch(r'\d{4}[A-Za-z0-9]+',source_id) or not re.search(r'[A-Za-z]',source_id):return None
    def title(value):
        value=unicodedata.normalize('NFKC',value)
        return race_name(re.sub(r'\s+(?:Jpn|G)(?:III|II|I)$','',value))
    matches=[]
    for other in references:
        if not other.get('race_id') or not other.get('source_url'):continue
        if title(record.get('name',''))!=title(other.get('name','')) or str(record.get('place'))!=str(other.get('place')):continue
        distance=other.get('distance')
        same_distance=distance and record.get('distance')==distance
        rounded_imperial=distance and '弗隆' in other.get('distance_text','') and record.get('distance')==round(distance/100)*100
        if not (same_distance or rounded_imperial):continue
        try:offset=(calendar_date.fromisoformat(record['date'])-calendar_date.fromisoformat(other['date'].replace('.','-'))).days
        except (ValueError,KeyError):continue
        if offset==1:matches.append(other)
    return matches[0] if len(matches)==1 else None


def jra_local_reference(record, references):
    """Match a Japan-dated JRA overseas summary to the same named local start."""
    if (not record.get('record_source', '').startswith('https://www.jra.go.jp/') or record.get('race_id')
            or record.get('track') in [course[0] for course in COURSES.values()]):
        return None
    title = race_name(re.sub(r'\(.*$', '', unicodedata.normalize('NFKC', record.get('name', ''))))
    if len(title) < 4: return None
    def grade(value):
        return normalized(value).translate(str.maketrans({'1':'I', '2':'II', '3':'III'})).casefold()
    matches = []
    for other in references:
        if (race_name(other.get('name', '')) != title or str(other.get('place')) != str(record.get('place'))
                or not record.get('distance') or other.get('distance') != record['distance']
                or grade(other.get('grade')) != grade(record.get('grade'))):
            continue
        try:
            offset = abs((calendar_date.fromisoformat(other['date'].replace('.', '-'))
                          - calendar_date.fromisoformat(record['date'].replace('.', '-'))).days)
        except (ValueError, KeyError): continue
        if offset <= 1: matches.append(other)
    return matches[0] if len(matches) == 1 and matches[0]['date'] != record['date'] else None


def race_key(url):
    found = re.search(r'/race/([\da-zA-Z]{12})/', urlsplit(url).path)
    return found[1] if found else ''


def horse_key(url):
    parsed=urlsplit(url)
    if parsed.hostname not in ['db.netkeiba.com','db.sp.netkeiba.com','en.netkeiba.com']:return ''
    found = re.search(r'/horse/(?:result/)?([\da-zA-Z]+)/', parsed.path)
    return found[1] if found else ''


def registered_parent_pair_matches(primary, parents, profiles=(), name_aliases=None):
    """Resolve parent spellings through linked registrations and sourced identity aliases."""
    def parent_name(value):
        """Normalize only sourced parent apostrophe typography."""
        raw = str(value or '').replace('’', "'").replace('′', "'").replace('＇', "'")
        return pedigree_name(raw)

    def numbered_pair(left, right):
        """Recognize explicit Japanese-name 2/II typography without dropping the marker."""
        def split(value):
            raw = unicodedata.normalize('NFKC', str(value or ''))
            match = re.fullmatch(r'[\u3040-\u30ff\u3400-\u9fff\s]+(II|Ⅱ|2)', raw)
            if not match: return None
            if match[1] in ['II', 'Ⅱ']: return raw[:-2], 'ii'
            if match[1] == '2': return raw[:-1], '2'
            return None
        left, right = split(left), split(right)
        return bool(left and right and left[0] == right[0] and left[1] != right[1])

    if len(parents) != 2 or {parent.get('role') for parent in parents} != {'父', '母'}: return False
    known = profiles if isinstance(profiles, dict) else dict(profiles)
    for parent in parents:
        expected = parent_name(primary.get(parent['role'], ''))
        observed = parent_name(parent['name'])
        if not expected or expected == observed: continue
        own = known.get(parent['id'], {})
        spellings = {parent_name(own.get(field, '')) for field in ['name', 'en']} - {''}
        if own.get('id') != parent['id'] or horse_key(own.get('source_url', '')) != parent['id']:
            return False
        alias = (name_aliases or {}).get(parent['id'], {})
        alias_names = {parent_name(value) for value in alias.get('names', []) if value}
        own_profile = own.get('profile', {})
        born = re.match(r'^(\d{4})(?:年|[./-]|$)', str(own_profile.get('生年月日') or '').strip())
        own_parents = {item.get('role'): item for item in own.get('parents', [])}
        alias_source = urlsplit(alias.get('source', ''))
        if (alias_names and {expected, observed}.issubset(alias_names)
                and spellings.intersection(alias_names)
                and horse_key(alias.get('profile_url', '')) == parent['id']
                and born and str(alias.get('born', '')) == born[1]
                and len(alias.get('parents', [])) == 2
                and len(own.get('parents', [])) == 2 and set(own_parents) == {'父', '母'}
                and all(parent_name(value) and parent_name(value) == parent_name(own_profile.get(role, ''))
                        == parent_name(own_parents[role].get('name', ''))
                        for role, value in zip(['父', '母'], alias['parents']))
                and alias_source.scheme == 'https' and alias_source.hostname
                and parent_sex_matches_role(own, parent['role'])):
            spellings.update(alias_names)
        if {expected, observed}.issubset(spellings): continue
        numbered = numbered_pair(primary.get(parent['role'], ''), parent['name'])
        if numbered and parent['role'] == '父':
            own_identity = profile_identity(own.get('name', ''), own.get('profile', {}))
            if (own_identity and parent_name(own.get('name', '')) == observed
                    and len(own.get('parents', [])) == 2):
                continue
        dated = (profile_identity(own.get('name', ''), own_profile)
                 or re.fullmatch(r'\d{4}年?', own_profile.get('生年月日', '').strip()))
        grandparent_primary = {'父': primary.get('母の父', ''), '母': primary.get('母の母', '')}
        if any(parent_name(own_profile.get(role, '')) != parent_name(item.get('name', ''))
               for role, item in own_parents.items() if own_profile.get(role)):
            return False
        for item in own_parents.values():
            linked = known.get(item.get('id', ''), {})
            if linked.get('id') != item.get('id') or horse_key(linked.get('source_url', '')) != item.get('id'):
                return False
        if (parent['role'] != '母' or not numbered or parent_name(own.get('name', '')) != observed
                or not dated or not all(grandparent_primary.values())
                or not registered_parent_pair_matches(grandparent_primary, own.get('parents', []), known, name_aliases)):
            return False
    return True


def registered_profile_identity_matches(primary, incoming, registered, parent_profiles=(), name_aliases=None):
    """Accept only a strictly linked netkeiba profile whose source has year-only birth data."""
    if (not isinstance(primary, dict) or not isinstance(incoming, dict)
            or primary.get('id') != registered or incoming.get('id') != registered
            or horse_key(incoming.get('source_url', '')) != registered):
        return False
    if not profile_identity(primary.get('name', ''), primary.get('profile', {})):
        return False
    same_name = normalized(primary.get('name')) == normalized(incoming.get('name'))
    source = urlsplit(primary.get('source_url', ''))
    cname = parse_qs(source.query).get('CNAME', [])
    official_english = (source.scheme == 'https' and source.hostname in ['www.jra.go.jp', 'jra.go.jp']
                        and source.path == '/JRADB/accessU.html' and len(cname) == 1
                        and bool(re.fullmatch(r'pw01dud(?:00|10)' + re.escape(registered) + r'/[0-9a-fA-F]+', cname[0]))
                        and bool(primary.get('en')) and bool(re.search(r'[A-Za-z]', primary.get('en', '')))
                        and pedigree_name(primary.get('en')) in
                        {pedigree_name(incoming.get('name')), pedigree_name(incoming.get('en'))})
    if not (same_name or official_english):
        return False
    official = str(primary.get('profile', {}).get('生年月日', '')).strip()
    observed = str(incoming.get('profile', {}).get('生年月日', '')).strip()
    official_date = re.fullmatch(r'(\d{4})年\s*\d{1,2}月\s*\d{1,2}日', official)
    observed_year = re.fullmatch(r'(\d{4})年?', observed)
    if not official_date or not observed_year or official_date[1] != observed_year[1]:
        return False
    return registered_parent_pair_matches(primary.get('profile', {}), incoming.get('parents', []), parent_profiles, name_aliases)


def horse_profile(html, url, expected_name, identity_profiles=(), parent_profiles=(), approved_aliases=None):
    """Read basic facts and directly linked parents from the horse's own profile."""
    registered = horse_key(url)
    soup = BeautifulSoup(html, 'lxml')
    header = soup.select_one('.ProfileHeader')
    heading = header.find('h1') if header else None
    english = next((text(a) for a in header.select('a[href]')
                    if urlsplit(urljoin(url, a['href'])).hostname == 'en.netkeiba.com' and horse_key(urljoin(url, a['href'])) == registered), '') if header else ''
    if not registered or not heading or not pedigree_name(expected_name):
        raise ValueError('netkeiba profile identity does not match the observed horse')
    direct_name = pedigree_name(expected_name) in {pedigree_name(text(heading)), pedigree_name(english)}
    profile = {}; parents = []
    for row in soup.select('table tr'):
        label = row.find('th', recursive=False); cell = row.find('td', recursive=False)
        if not label or not cell:
            continue
        field = text(label)
        if field in ['生年月日', '産地']:
            profile[field] = text(cell)
        if field in ['父', '母']:
            anchor = cell.find('a', href=True)
            link = urljoin(url, anchor['href']) if anchor else ''
            if not horse_key(link) or horse_key(link) == registered or not text(anchor):
                raise ValueError('netkeiba parent registration is missing or circular')
            parents.append({'role': field, 'id': horse_key(link), 'name': text(anchor), 'source_url': link})
            profile[field] = text(anchor)
    if {parent['role'] for parent in parents} != {'父', '母'} or len(parents) != 2:
        raise ValueError('netkeiba profile does not publish both parents')
    identity_source = ''
    if not direct_name:
        alias = (approved_aliases or {}).get(registered, {})
        born = re.fullmatch(r'\s*(\d{4})(?:年(?:\s*\d{1,2}月\s*\d{1,2}日)?|[./-]\d{1,2}[./-]\d{1,2})\s*', profile.get('生年月日', ''))
        ordered_parents = sorted(parents, key=lambda parent: parent['role'] != '父')
        alias_parents = alias.get('parents', [])
        source = urlsplit(alias.get('source', ''))
        reviewed_names = {normalized(name) for name in alias.get('names', []) if name}
        reviewed_spelling = (len(reviewed_names) >= 2 and normalized(expected_name) in reviewed_names
                             and normalized(text(heading)) in reviewed_names)
        reviewed_english = (normalized(expected_name) == normalized(alias.get('ja', ''))
                and re.search(r'[A-Za-z]', alias.get('en', ''))
                and not re.search(r'[\u3040-\u30ff]', alias.get('en', ''))
                and normalized(alias['en']) in {normalized(text(heading)), normalized(english)})
        if ((reviewed_spelling or reviewed_english)
                and born and str(alias.get('born', '')) == born[1]
                and len(alias_parents) == 2
                and all(normalized(parent['name']) == normalized(name) and normalized(name)
                        for parent, name in zip(ordered_parents, alias_parents))
                and horse_key(alias.get('profile_url', '')) == registered
                and source.scheme == 'https' and source.hostname):
            identity_source = alias['source']
            if reviewed_english and normalized(text(heading)) == normalized(alias['en']): english = text(heading)
    if not direct_name and not identity_source:
        def birthday(value):
            match = re.search(r'(\d{4})[年./-]\s*(\d+)[月./-]\s*(\d+)', value)
            try: return calendar_date(*map(int, match.groups())).isoformat() if match else ''
            except ValueError: return ''
        day = birthday(profile.get('生年月日', ''))
        references = [item for item in identity_profiles
                      if pedigree_name(item.get('name')) == pedigree_name(expected_name)
                      and day and birthday(item.get('profile', {}).get('生年月日', '')) == day
                      and registered_parent_pair_matches(item.get('profile', {}), parents, parent_profiles, approved_aliases)
                      and urlsplit(item.get('source_url', '')).hostname in ['www.keiba.go.jp', 'www.jra.go.jp', 'jra.jp']]
        if not re.search(r'[A-Za-z]', text(heading)) or re.search(r'[\u3040-\u30ff]', text(heading)) or len(references) != 1:
            raise ValueError('netkeiba profile identity does not match the observed horse')
        identity_source = references[0]['source_url']
        english = english or text(heading)
    data = header.select_one('.Data')
    for span in data.find_all('span', recursive=False) if data else []:
        value = text(span)
        if value in ['牡', '牝', 'セ', '騸']: profile['性別'] = value
        if re.fullmatch(r'(?:黒鹿|青鹿|鹿|栗|栃栗|青|芦|白|尾花栗)毛', value): profile['毛色'] = value
    result = {'id': registered, 'name': expected_name if identity_source else text(heading), 'en': english, 'source_url': url,
              'profile': profile, 'parents': sorted(parents, key=lambda parent: parent['role'] != '父')}
    if identity_source: result['identity_source'] = identity_source
    return result


def parent_registration_links(profiles, registered_to_node, nodes, edges):
    """Anchor parent registrations through an established child and ordered parent pair."""
    links = dict(registered_to_node)

    def ordered(raw):
        parents = raw.get('parents', [])
        if len(parents) != 2: return []
        roles = [parent.get('role') for parent in parents]
        if not any(roles): return parents
        if set(roles) != {'父', '母'}: return []
        return sorted(parents, key=lambda parent: parent['role'] != '父')

    def facts(raw):
        profile = raw.get('profile', {})
        value = str(profile.get('生年月日') or raw.get('birthdate') or raw.get('birthday') or raw.get('born') or '')
        match = re.search(r'(\d{4})(?:[年./-]\s*(\d{1,2})[月./-]\s*(\d{1,2}))?', value)
        birthday = tuple(int(part) for part in match.groups() if part) if match else ()
        sex = str(profile.get('性別') or raw.get('sex') or '').lower()
        sex = {'牡':'male', '牡馬':'male', 'male':'male', '牝':'female', '牝馬':'female', 'female':'female',
               '騸':'gelding', 'セン':'gelding', 'セ':'gelding', 'gelding':'gelding'}.get(sex, '')
        return birthday, sex

    def conflicts(first, second):
        (a, sa), (b, sb) = facts(first), facts(second)
        if a and b and (a[0] != b[0] or len(a) == len(b) == 3 and a != b): return True
        return bool(sa and sb and (sa == 'female') != (sb == 'female'))

    def compatible(registered, hid, peers):
        raw = profiles.get(registered, {})
        if conflicts(raw, nodes.get(hid, {})): return False
        for other in peers:
            previous = profiles.get(other, {})
            if conflicts(raw, previous): return False
            first, second = ordered(raw), ordered(previous)
            if first and second:
                for a, b in zip(first, second):
                    aid, bid = a.get('id'), b.get('id')
                    if aid and bid and aid != bid and (not links.get(aid) or links.get(aid) != links.get(bid)):
                        return False
        return True

    while True:
        proposed = {}
        for registered, raw in profiles.items():
            child = links.get(registered)
            parents = edges.get(child, [])
            incoming = ordered(raw)
            if (len(parents) != 2 or not all(parents) or len(incoming) != 2
                    or child in parents or parents[0] == parents[1]
                    or registered in [parent.get('id') for parent in incoming]
                    or incoming[0].get('id') == incoming[1].get('id')): continue
            if not all(pedigree_name(parent['name']) in {pedigree_name(nodes.get(hid, {}).get(field)) for field in ['ja', 'en']}
                       and links.get(parent['id'], hid) == hid for parent, hid in zip(incoming, parents)):
                continue
            for parent, hid in zip(incoming, parents): proposed.setdefault(parent['id'], set()).add(hid)
        additions = {registered: next(iter(candidates)) for registered, candidates in proposed.items()
                     if len(candidates) == 1 and registered not in links}
        peers = {}
        for registered, hid in {**links, **additions}.items(): peers.setdefault(hid, []).append(registered)
        additions = {registered: hid for registered, hid in additions.items()
                     if compatible(registered, hid, [other for other in peers[hid] if other != registered])}
        if not additions: return links
        links.update(additions)


def finishing_status(value):
    value=unicodedata.normalize('NFKC',value).strip()
    demoted=re.fullmatch(r'(\d+)\s*\(\s*(?:降|降着)\s*\)',value)
    if demoted:return demoted[1],{'reported_place':value,'result_note':'降位'}
    return {'取':'取消','除':'除外','中':'中止','失':'失格'}.get(value,value),{}


def confirmed_public_roster(primary, member):
    if (primary.get('id') != member.get('id') or primary.get('date') != member.get('date')
            or not primary.get('distance') or primary['distance'] != member.get('distance')):
        return False
    field = lambda race: [row for row in race['entrants'] if row.get('started') is not False
                          and row['place'] not in ('取消','除外','出走取消','競走除外')]
    left, right = field(primary), field(member)
    if len(left) < 3 or len(left) != len(right): return False
    def clock(row):
        value = re.sub(r'^(\d+)\.(\d{2}\.)', r'\1:\2', normalized(row.get('time')).lstrip('r'))
        return value if re.fullmatch(r'\d+:\d{2}\.\d+', value) else ''
    a = next((row for row in left if row['place'] == '1'), {})
    b = next((row for row in right if row['place'] == '1'), {})
    if not clock(a) or clock(a) != clock(b) or not a.get('weight') or a['weight'] != b.get('weight'): return False
    def identity(row):
        return row['place'], pedigree_name(re.sub(r'\([A-Z]{2,3}\)$', '', row['horse']['name']))
    if Counter(map(identity, left)) == Counter(map(identity, right)): return True
    if primary.get('source_language') != 'en' or urlsplit(primary.get('source_url', '')).hostname != 'www.jbis.jp': return False
    numbered = {row['number']:row for row in right}
    if None in numbered or len(numbered) != len(right) or {row.get('number') for row in left} != numbered.keys(): return False
    for row in left:
        other = numbered[row['number']]
        if (row['place'] != other['place'] or not row.get('weight') or row['weight'] != other.get('weight')
                or (str(row['place']).isdigit() and not clock(row)) or clock(row) != clock(other) or not normalized(row.get('bodyweight'))
                or normalized(row['bodyweight']) != normalized(other.get('bodyweight'))): return False
    return True


def race_conditions_supplement(primary, member):
    """Use the dated domestic race and its winner to verify the reported conditions."""
    if (not re.fullmatch(r'jbis-\d{8}-(?:1(?:0[1-9]|10)|2\d{2})-\d{2}', primary.get('id', ''))
            or primary['id'] != member.get('id') or primary['date'] != member.get('date')
            or not primary.get('distance') or primary['distance'] != member.get('distance')):
        return {}
    winners = [row for row in member['entrants'] if row['place'] == '1']
    if not any(row['place'] == '1' and row.get('number') is not None
               and row['number'] == winner.get('number')
               and normalized(row['horse']['name']) == normalized(winner['horse']['name'])
               for row in primary['entrants'] for winner in winners) and not confirmed_public_roster(primary, member):
        return {}
    return {key: member[key] for key in ('start_time', 'weather', 'condition')
            if not primary.get(key) and member.get(key)}


def repair_archive_numbers(primary, member):
    if urlsplit(primary.get('source_url', '')).hostname not in ('ahonoora.com', 'www.ahonoora.com'): return
    counts = Counter(row.get('number') for row in primary['entrants'])
    if None not in counts and max(counts.values(), default=0) <= 1: return
    if not confirmed_public_roster(primary, member): return
    def identity(row):
        return row['place'], pedigree_name(row['horse']['name'])
    numbers = {identity(row): row.get('number') for row in member['entrants']}
    if len(numbers) != len(member['entrants']) or len(set(numbers.values())) != len(numbers) or None in numbers.values(): return
    for i, row in enumerate(primary['entrants'], 1):
        old = row.get('number')
        if old is not None and counts[old] == 1: continue
        new = numbers.get(identity(row))
        if new is None or new != old and counts[new] == 1: continue
        row.setdefault('legacy_row_id', 'h-' + str(i))
        row.update(number=new, reported_number=old)
        row.setdefault('field_sources', {})['number'] = member['source_url']


def result_field_supplements(primary, member):
    """Fill Japanese result gaps only after matching the race and individual runner."""
    if primary.get('id') != member.get('id') or primary.get('date') != member.get('date'):
        return {}
    if not re.fullmatch(r'jbis-\d{8}-(?:1(?:0[1-9]|10)|2\d{2})-\d{2}',primary.get('id','')):
        return {}
    if primary.get('distance') and member.get('distance') and primary['distance'] != member['distance']:
        return {}
    rows=primary['entrants']; other_rows=member['entrants']
    if sum(row['place'] not in ['取消','除外'] for row in rows) != sum(row['place'] not in ['取消','除外'] for row in other_rows):
        return {}
    counts=Counter(row.get('number') for row in other_rows)
    primary_counts=Counter(row.get('number') for row in rows)
    by_number={row['number']:row for row in other_rows if row.get('number') is not None and counts[row['number']]==1}
    regional_starters = [row for row in rows if row['place'] not in ['取消', '除外']]
    bilingual_field = (
        re.fullmatch(r'jbis-\d{8}-2\d{2}-\d{2}', primary['id'])
        and primary.get('source_language') == 'en'
        and urlsplit(primary.get('source_url', '')).hostname == 'www.jbis.jp'
        and primary.get('distance') and primary['distance'] == member.get('distance')
        and len(regional_starters) >= 3
        and all(row.get('number') in by_number and primary_counts[row['number']] == 1
                and row['place'] == by_number[row['number']]['place'] for row in regional_starters)
    )
    bilingual_field = bilingual_field or (primary.get('source_language') == 'en' and confirmed_public_roster(primary, member))
    updates={}
    for row in rows:
        number=row.get('number'); other=by_number.get(number)
        if not other or primary_counts[number]!=1 or row['place']!=other['place']:
            continue
        if row.get('registered_id') and other.get('registered_id'):
            if row['registered_id']!=other['registered_id']:continue
        else:
            primary_name = row['horse']['name']
            source_name = other['horse']['name']
            same_spelling = normalized(re.sub(r'\([A-Z]{2,3}\)$', '', primary_name)) == normalized(source_name)
            historical_kana = (row.get('time') and row['time'] == other.get('time')
                               and re.fullmatch(r'[ァ-ヺー]+', primary_name)
                               and re.fullmatch(r'[ァ-ヺー]+', source_name)
                               and pedigree_name(primary_name) == pedigree_name(source_name))
            bilingual_runner = (
                bilingual_field
                and re.fullmatch(r"[A-Za-z][A-Za-z .’'&-]*\([A-Z]{2,3}\)", primary_name)
                and re.search(r'[ァ-ヺー]', source_name)
                and re.fullmatch(r'\d+:\d{2}\.\d+', row.get('time') or '')
                and row['time'] == other.get('time')
                and row.get('weight') is not None and row['weight'] == other.get('weight')
                and re.fullmatch(r'\d{3,4}(?:\([+-]?\d+\))?', normalized(row.get('bodyweight') or ''))
                and normalized(row['bodyweight']) == normalized(other.get('bodyweight') or '')
            )
            if not same_spelling and not historical_kana and not bilingual_runner:
                continue
        archive_source = urlsplit(primary.get('source_url', ''))
        horse_source = urlsplit(row['horse'].get('url', ''))
        linked_archive_runner = (
            archive_source.hostname in ('ahonoora.com','www.ahonoora.com')
            and horse_source.hostname in ('ahonoora.com','www.ahonoora.com')
            and re.fullmatch(r'/[a-z0-9_]+\.html', horse_source.path)
            and row.get('source_horse_id') == 'ahonoora-' + horse_source.path[1:-5]
            and primary.get('distance') and primary['distance'] == member.get('distance')
            and row.get('weight') is not None and row['weight'] == other.get('weight')
            and bool(row.get('jockey', {}).get('name'))
            and normalized(row['jockey']['name']) == normalized(other.get('jockey', {}).get('name'))
        )
        primary_time = row.get('time')
        if primary_time and archive_source.hostname in ('ahonoora.com','www.ahonoora.com'):
            primary_time = re.sub(r'^R(?=\d+[:.]\d{2}\.\d+$)', '', primary_time)
            primary_time = re.sub(r'^(\d+)\.(\d{2}\.\d+)$', r'\1:\2', primary_time)
        if primary_time and other.get('time') and primary_time != other['time']:
            continue
        fields={key:other[key] for key in ['odds','popularity','earnings','weight']
                if row.get(key) in (None,'') and other.get(key) not in (None,'')}
        if str(row['place']).isdigit():
            for key, pattern in [('time', r'\d+:\d{2}\.\d+'), ('passing', r'\d+(?:[-\s]+\d+)*'),
                                 ('bodyweight', r'\d{3,4}(?:\s*\([+-]?\d+\))?'), ('last_3f', r'\d{2}\.\d+')]:
                if row.get(key) in (None, '', '-', '---') and re.fullmatch(pattern, str(other.get(key) or '')):
                    fields[key] = other[key]
            if row['place'] != '1' and not row.get('margin') and other.get('margin') not in (None, '', '-', '---'):
                fields['margin'] = other['margin']
        registered = other.get('registered_id')
        if (not row.get('registered_id') and not row.get('nar_id')
                and (not row['horse'].get('url') or linked_archive_runner)
                and not row.get('profile_source') and registered and horse_key(other['horse'].get('url', '')) == registered):
            fields['registered_id'] = registered
        if other.get('result_note') and not row.get('result_note'):fields['result_note']=other['result_note']
        if 'earnings' in fields:
            if other.get('earnings_currency')!='JPY':fields.pop('earnings')
            else:fields.update(earnings_currency='JPY',earnings_unit=other.get('earnings_unit',10000))
        if fields:updates[number]=fields
    return updates


def career(html, url, expected_name, aliases=()):
    soup = BeautifulSoup(html, 'lxml')
    accepted = {normalized(name) for name in [expected_name,*aliases] if name}
    heading = next((text(h) for h in soup.select('h1') if normalized(text(h)) in accepted), '')
    if not heading:
        raise ValueError('netkeiba horse name does not match the registered prototype')
    if PREVIEW.search(text(soup)):
        raise ValueError('netkeiba free membership is required for the complete career')
    records = {}
    for anchor in soup.select('a[href]'):
        link = urljoin(url, anchor['href'])
        if not race_key(link):
            continue
        raw = unicodedata.normalize('NFKC', text(anchor))
        day = re.search(r'(\d{4})/(\d{1,2})/(\d{1,2})', raw)
        if not day:
            continue
        place = re.search(r'(?:m|メートル)\s*(\d+|取消|除外|中止|失格)\s*\(', raw)
        rank = text(anchor.select_one('[class*="ResultRank"]'))
        rank, status_fields = finishing_status(rank or (place[1] if place else ''))
        distance = re.search(r'(芝|ダート|ダ|障害|障)(\d+)m', raw)
        records[race_key(link)] = {
            'source_race_id':race_key(link), 'source_url':link,
            'date':f'{int(day[1]):04}-{int(day[2]):02}-{int(day[3]):02}',
            'name':text(anchor.find('h2')) or raw[:day.start()].strip(), 'place':rank, **status_fields,
            'distance':int(distance[2]) if distance else None,
            'surface':distance[1] if distance else '',
        }
    # Desktop careers expose dates and field sizes as table columns.
    for table in soup.select('table'):
        rows = table.select('tr')
        headers = [normalized(text(c)) for c in rows[0].find_all(['th','td'])] if rows else []
        if 'レース名' not in headers or '頭数' not in headers:
            continue
        for row in rows[1:]:
            cells = row.find_all('td', recursive=False)
            if len(cells) != len(headers):
                continue
            fields = dict(zip(headers,cells))
            anchor = fields['レース名'].find('a',href=True)
            if not anchor:
                continue
            link = urljoin(url,anchor['href']); key = race_key(link)
            day = re.search(r'(\d{2,4})/(\d{1,2})/(\d{1,2})',text(fields.get('日付') or fields['レース名']))
            if not key or not day:
                continue
            year = int(day[1]) if len(day[1]) == 4 else int(key[:2] + day[1])
            length = re.search(r'(芝|ダート|ダ|障害|障)(\d+)', text(fields.get('距離')))
            jockey = fields.get('騎手'); jockey_link = jockey.find('a', href=True) if jockey else None
            course = COURSES.get(key[4:6], ('', ''))[0]
            rank,status_fields=finishing_status(text(fields.get('着順')))
            records[key] = {'source_race_id':key,'source_url':link,
                'date':f'{year:04}-{int(day[2]):02}-{int(day[3]):02}',
                'name':text(anchor),'place':rank,**status_fields,
                'field':number(text(fields.get('頭数'))), 'track':course,
                'distance':int(length[2]) if length else None, 'surface':length[1] if length else '',
                'grade':text(fields['レース名'].select_one('[class*="Grade"]')),
                'jockey':{'name':text(jockey),'url':urljoin(url,jockey_link['href']) if jockey_link else ''},
                'weight':number(text(fields.get('斤量'))), 'time':text(fields.get('タイム')),
                'earnings':None, 'record_source':url, 'race_id':''}
    if not records:
        raise ValueError('netkeiba complete career list is missing')
    total = re.search(r'(\d+)戦\d+勝', unicodedata.normalize('NFKC', text(soup)))
    if total and len(records) < int(total[1]):
        raise ValueError('netkeiba career list is truncated')
    return {'registered_id':horse_key(url),'name':heading,'source_url':url,
            'records':sorted(records.values(),key=lambda row:(row['date'],row['source_race_id']))}


def published_start_prize(html, url, record, registered):
    if not registered or race_key(url) != record.get('source_race_id') or url != record.get('source_url'): return None
    soup = BeautifulSoup(html, 'lxml')
    day = re.search(r'(\d{4})[年/](\d{1,2})[月/](\d{1,2})', unicodedata.normalize('NFKC', text(soup)))
    if not day or f'{day[1]}-{int(day[2]):02}-{int(day[3]):02}' != record['date']: return None
    for table in soup.select('table'):
        rows = table.find_all('tr')
        if not rows: continue
        headers = [normalized(text(cell)) for cell in rows[0].find_all(['th','td'])]
        if not {'馬名','着順','賞金(万円)'}.issubset(headers): continue
        amounts = []
        for row in rows[1:]:
            cells = dict(zip(headers, row.find_all('td', recursive=False)))
            if text(cells.get('着順')) != str(record['place']): continue
            horse = cells['馬名'].find('a', href=True) if '馬名' in cells else None
            if not horse or horse_key(urljoin(url, horse['href'])) != registered: continue
            amount = text(cells.get('賞金(万円)')).replace(',', '')
            if re.fullmatch(r'\d+(?:\.\d+)?', amount): amounts.append(float(amount))
        if len(amounts) == 1: return amounts[0]
    return None


def result(html, url, expected):
    soup = BeautifulSoup(html,'lxml')
    if PREVIEW.search(text(soup)):
        raise ValueError('netkeiba free membership is required for the complete result')
    source_id = race_key(url)
    if not source_id:
        raise ValueError('netkeiba race identity is missing')
    table = None; headers = []
    for candidate in soup.select('table'):
        first = candidate.find('tr')
        labels = [normalized(text(c)) for c in first.find_all(['th','td'])] if first else []
        if '着順' in labels and '馬名' in labels:
            table = candidate; headers = labels; break
    if table is None:
        raise ValueError('netkeiba result table is missing')
    visible = unicodedata.normalize('NFKC',text(soup))
    dates = {f'{int(y):04}-{int(m):02}-{int(d):02}' for y,m,d in re.findall(r'(\d{4})[年/](\d{1,2})[月/](\d{1,2})', visible)}
    day = expected['date']
    if day not in dates:
        raise ValueError('netkeiba result date does not match the career record')
    title = soup.select_one('.RaceName, .race_title h1, .race_head h1') or soup.find('h2') or soup.find('h1')
    name = text(title)
    grade = re.search(r'\b(GI{1,3}|G[123]|JpnI{1,3})\b',unicodedata.normalize('NFKC',name))
    name = re.sub(r'\s+(?:GI{1,3}|G[123]|JpnI{1,3}|OP)\s*$','',unicodedata.normalize('NFKC',name))
    if not name:
        raise ValueError('netkeiba race title is missing')
    entrants = []
    for row in table.find_all('tr')[1:]:
        cells = row.find_all('td',recursive=False)
        if not cells:
            continue
        if len(cells) != len(headers):
            raise ValueError('netkeiba result column count changed')
        fields = dict(zip(headers,cells)); horse = fields['馬名'].find('a',href=True)
        horse_name = text(horse) if horse else text(fields['馬名'])
        if not horse_name or re.fullmatch(r'[-—–]+',horse_name):
            raise ValueError('netkeiba entrant name is missing')
        horse_url = urljoin(url,horse['href']) if horse else ''
        registered = horse_key(horse_url)
        jockey = fields.get('騎手'); jockey_link = jockey.find('a',href=True) if jockey else None
        trainer = fields.get('調教師'); trainer_link = trainer.find('a',href=True) if trainer else None
        original_place = text(fields['着順'])
        place,status_fields = finishing_status(original_place)
        if not re.fullmatch(r'\d+(?:\([^)]*\))?|取消|除外|中止|失格|降着',place):
            raise ValueError('netkeiba finishing status needs review')
        entrants.append({'place':place,**({'reported_place':original_place} if original_place!=place else {}),**status_fields,'frame':number(text(fields.get('枠番'))),
            'number':number(text(fields.get('馬番'))),'horse':{'name':horse_name,'url':horse_url},
            **({'source_horse_id':'netkeiba-'+source_id+'-entrant-'+str(len(entrants)+1)} if not registered else {}),
            'registered_id':registered,'sex_age':text(fields.get('性齢')),'age_system':'original',
            'weight':number(text(fields.get('斤量'))),
            'jockey':{'name':text(jockey),'url':urljoin(url,jockey_link['href']) if jockey_link else ''},
            'trainer':text(trainer),'trainer_url':urljoin(url,trainer_link['href']) if trainer_link else '',
            'time':text(fields.get('タイム')),'margin':text(fields.get('着差')),
            'odds':number(text(fields.get('単勝'))),'popularity':number(text(fields.get('人気'))),
            'earnings':number(text(fields.get('賞金(万円)'))),'earnings_currency':'JPY','earnings_unit':10000,
            'bodyweight':text(fields.get('馬体重')),'passing':text(fields.get('通過')),
            'last_3f':text(fields.get('上り')),'sire':{},'dam':{}})
    registered_ids = [row['registered_id'] for row in entrants if row['registered_id']]
    if len(set(registered_ids)) != len(registered_ids):
        raise ValueError('netkeiba entrant identities are duplicated')
    corrections = expected.get('placing_corrections', {})
    correction_sources = {}
    for row in entrants:
        correction = corrections.get(row['registered_id'])
        if not correction:
            continue
        if not correction.get('source') or not correction.get('place') or row['place'] not in [correction.get('reported_place'), correction['place']]:
            raise ValueError('netkeiba placing correction no longer matches the source result')
        if correction.get('started') is False and row['place'] != correction.get('reported_place'):
            raise ValueError('netkeiba nonstarter correction no longer matches the source result')
        if row['place'] != correction['place']:
            row['reported_place'] = row['place']
        row.update(place=correction['place'], place_source=correction['source'], result_note=correction.get('note', ''))
        if correction.get('started') is False:
            row['started'] = False
        correction_sources[correction['source']] = {'label': '历史赛绩名次核对', 'url': correction['source']}
    started = sum(row['place'] not in ['取消','除外'] and row.get('started') is not False for row in entrants)
    field = expected.get('field')
    if not field or started != int(field):
        raise ValueError('netkeiba full result does not match the career field size')
    if 'winner' in expected and not expected.get('public_primary'):
        winner = expected['winner']
        if not any(row['place'] == '1' and row['number'] == winner['number']
                   and normalized(row['horse']['name']) == normalized(winner['horse']['name']) for row in entrants):
            raise ValueError('netkeiba winner does not match the established result')
    elif 'winner' not in expected:
        target = next((row for row in entrants if row['registered_id']==expected['registered_id']),None)
        if not target or expected.get('place') and target['place']!=str(expected['place']):
            raise ValueError('netkeiba prototype finish does not match the established career')
        target['prototype_id'] = expected['prototype_id']
    course,code = COURSES.get(source_id[4:6],('',''))
    regional=re.fullmatch(r'jbis-'+day.replace('-','')+r'-(2\d{2})-(\d{2})',expected.get('race_id',''))
    if not code and regional and source_id[-2:]==regional[2]:
        course,code=expected.get('track',''),regional[1]
    if not code:
        course = expected.get('track','')
        # This source reports converted yen, not the original foreign currency.
        for row in entrants:
            if row['earnings'] is not None:
                row['reported_earnings'] = {'value':row['earnings'],'currency':'JPY','unit':10000,'source_url':url}
            row.update(earnings=None, earnings_currency='', earnings_unit=1, age_system='unknown')
    number_value = int(source_id[-2:]) if source_id[-2:].isdigit() else None
    identifier = f'jbis-{day.replace("-","")}-{code}-{number_value:02}' if code and number_value else 'netkeiba-'+source_id
    distance = re.search(r'(芝|ダート|ダ|障害|障)(\d+)m',visible)
    weather = re.search(r'(?:芝|ダート|ダ|障害|障)\d+m\s+(晴|曇|雨|小雨|小雪|雪)',visible)
    condition = re.search(r'(?:芝|ダート|ダ|障害|障)\d+m\s+(?:晴|曇|雨|小雨|小雪|雪)\s+(良|稍重|稍|重|不良)',visible)
    start = re.search(r'(\d{1,2}:\d{2})発走',visible)
    conditions = text(soup.select_one('.RaceHeader_Value_Others > span'))
    conditions = re.sub(r'^.*?日目\s*','',unicodedata.normalize('NFKC',conditions))
    output = {'id':identifier,'source_race_id':source_id,'date':day,'name':name,
        'course':course,'number':number_value,'grade':grade[1] if grade else '',
        'surface':distance[1] if distance else expected.get('surface',''),
        'distance':int(distance[2]) if distance else expected.get('distance'),
        'weather':weather[1] if weather else '', 'condition':{'稍':'稍重'}.get(condition[1],condition[1]) if condition else '',
        'start_time':start[1] if start else '', 'conditions':expected.get('conditions') or conditions,
        'field':started,'entrants':entrants,'earnings_currency':'JPY' if code else '', 'earnings_unit':10000 if code else 1,
        'source_url':url,'source_type':'netkeiba','source_label':'netkeiba 完整赛果','source_language':'ja',
        **({'additional_sources': list(correction_sources.values())} if correction_sources else {})}
    if expected.get('public_primary') and not confirmed_public_roster(expected['public_primary'], output):
        raise ValueError('Public source roster does not match the established edition')
    return output
