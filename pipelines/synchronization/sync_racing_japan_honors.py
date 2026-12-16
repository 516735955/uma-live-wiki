#!/usr/bin/env python3
"""Collect Japanese horse awards and the complete JRA hall roster."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import argparse
import json
import re
from concurrent.futures import ThreadPoolExecutor, as_completed
from urllib.parse import urljoin

from bs4 import BeautifulSoup
from pipelines.shared.knowledge_io import ROOT, read_json, write_text
from pipelines.racing_pipeline.catalog import with_cards
from pipelines.racing_pipeline.transport import fetch
from pipelines.racing_pipeline.public_archive import profile
from pipelines.racing_pipeline.japan_honors import name_key

DESTINATION = ROOT / 'data/sources/racing/japan-honors.json'


def generated_racing_path(name='catalog.json'):
    """Locate generated racing artifacts while keeping ROOT injectable."""
    return ROOT / 'data/generated/racing' / name


def label(cell):
    return cell.get_text(' ', strip=True) if cell else ''


def profile_spelling(value):
    value = re.sub(r'[（(].*?[)）]', '', value)
    value = ''.join(chr(ord(char) + 0x60) if 'ぁ' <= char <= 'ゖ' else char for char in value)
    value = value.translate(str.maketrans('ァィゥェォッャュョヮヵヶ―', 'アイウエオツヤユヨワカケー'))
    return name_key(re.sub(r'[A-Za-z*＊\s]', '', value))


def read_profile(url, winner):
    html = fetch(url)
    try:
        result = profile(html, url)
    except (ValueError, KeyError):
        soup = BeautifulSoup(html, 'html5lib')
        facts = {}
        for table in soup.select('table'):
            rows = table.find_all('tr')
            if not any('馬名' in label(row) for row in rows):
                continue
            for row in rows:
                cells = row.find_all(['td', 'th'], recursive=False)
                if len(cells) == 2:
                    facts[label(cells[0])] = label(cells[1])
            if facts.get('馬名'):
                break
        if not facts.get('馬名'):
            raise ValueError('Linked award profile has no named horse facts')
        result = {'name': facts['馬名'], 'profile': facts, 'parents': [], 'source_url': url}
        for field, target in [('父', '父亲'), ('母', '母亲')]:
            if facts.get(field):
                result['parents'].append({'name': facts[field], 'url': ''})
        if facts.get('性'): facts['性別'] = facts['性']
    if profile_spelling(result['name']) != profile_spelling(winner['ja']):
        raise ValueError('Award horse profile name differs from the linked winner')
    facts = result['profile']
    birth = re.search(r'\d{4}', facts.get('生年月日') or facts.get('出生年', ''))
    if not birth or int(birth[0]) >= winner['year']:
        raise ValueError('Award horse birth year is missing or later than the award')
    if not result.get('birthday') and re.fullmatch(r'\d{4}年?', facts.get('生年月日', '')):
        facts['出生年'] = facts.pop('生年月日')
    if result.get('birthday'): facts['生年月日'] = result['birthday']
    result['canonical_name'] = re.sub(r'[（(].*?[)）]', '', result['name']).strip('*＊ ')
    return result


def archive_awards(url, institution):
    soup = BeautifulSoup(fetch(url), 'html5lib')
    entries = []
    for table in soup.select('table'):
        rows = table.find_all('tr')
        if not rows:
            continue
        headers = [label(cell) for cell in rows[0].find_all(['th', 'td'], recursive=False)]
        if not headers or headers[0] != '年':
            continue
        if any(any(term in heading for term in ['騎手', '調教師', '受賞者']) for heading in headers):
            continue
        for row in rows[1:]:
            cells = row.find_all(['th', 'td'], recursive=False)
            if not cells or not re.fullmatch(r'\d{4}', label(cells[0])):
                continue
            year = int(label(cells[0]))
            for title, cell in zip(headers[1:], cells[1:]):
                if not title or any(term in title for term in ['騎手', '調教師', '文化', '厩務', '表彰項目', '受賞者']):
                    continue
                if title == '受賞馬' and '表彰項目' in headers:
                    title = label(cells[headers.index('表彰項目')])
                links = cell.select('a[href]')
                if links:
                    for anchor in links:
                        name = label(anchor)
                        if name:
                            entries.append({'year': year, 'title': title, 'ja': name,
                                'institution': institution or ('启众社奖' if year < 1972 else '优骏奖' if year < 1987 else 'JRA 奖'),
                                'age_system': 'modern', 'category': 'award', 'source': url,
                                'profile_url': urljoin(url, anchor['href'])})
                elif re.fullmatch(r'[―－—\-\s]+|該当(?:馬)?なし', label(cell)):
                    entries.append({'year': year, 'title': title, 'ja': '', 'vacant': True,
                        'institution': institution or ('启众社奖' if year < 1972 else '优骏奖' if year < 1987 else 'JRA 奖'),
                        'age_system': 'modern', 'category': 'award', 'source': url})
                elif label(cell):
                    for name in cell.stripped_strings:
                        entries.append({'year': year, 'title': title, 'ja': name,
                            'institution': institution or ('启众社奖' if year < 1972 else '优骏奖' if year < 1987 else 'JRA 奖'),
                            'age_system': 'modern', 'category': 'award', 'source': url})
    return entries


def collect_profiles(limit):
    data = read_json(DESTINATION, {})
    generated = generated_racing_path()
    catalog = with_cards(read_json(generated, {}), generated.parent)
    known = {name_key(horse.get('ja', '')) for kind in ['horses', 'cards']
             for horse in catalog.get(kind, {}).values()
             if any(label in ['生日', '出生年份'] for label, _ in horse.get('facts', []))}
    winners = [*data.get('awards', []), *[{**row, 'profile_url': row['source']} for row in data.get('hall', [])]]
    pending = {row['profile_url']: row for row in winners
               if row.get('profile_url') and row['profile_url'] not in data.get('profiles', {})
               and name_key(row['ja']) not in known and not row.get('vacant')}
    failures = data.setdefault('profile_failures', {})
    urls = sorted(pending)
    if limit:
        urls = urls[:limit]
    def read(url):
        return read_profile(url, pending[url])
    with ThreadPoolExecutor(max_workers=2) as pool:
        tasks = {pool.submit(read, url): url for url in urls}
        for count, future in enumerate(as_completed(tasks), 1):
            url = tasks[future]
            try:
                data.setdefault('profiles', {})[url] = future.result()
                failures.pop(url, None)
            except Exception as error:
                failures[url] = str(error)[:180]
            if count % 20 == 0:
                write_text(DESTINATION, json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')
                print({'checked': count, 'planned': len(urls), 'profiles': len(data['profiles']), 'failures': len(failures)}, flush=True)
    write_text(DESTINATION, json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')
    print({'profiles': len(data.get('profiles', {})), 'remaining': len(pending) - len(urls), 'failures': len(failures)})


def collect():
    previous = read_json(DESTINATION, {})
    awards, failures = [], {}
    for page, organization in [('jrasyou.html', ''), ('jrasyou2.html', ''),
                               ('jrasyou3.html', ''), ('nargp.html', 'NAR 大奖'),
                               ('nargp2.html', 'NAR 大奖')]:
        url = 'https://ahonoora.com/' + page
        try:
            awards.extend(archive_awards(url, organization))
        except (OSError, ValueError) as error:
            failures[url] = str(error)[:180]
            awards.extend(row for row in previous.get('awards', []) if row['source'] == url)
    source = 'https://www.jra.go.jp/gallery/dendo/'
    hall = []
    try:
        soup = BeautifulSoup(fetch(source), 'html.parser')
        for block in soup.select('.horse_list .block_unit'):
            heading, year = block.find('h3'), re.search(r'(\d{4})年', label(block.select_one('.txt')))
            anchor = block.select_one('a[href]')
            image = block.select_one('img[src]')
            if heading and year and anchor:
                hall.append({'year': int(year[1]), 'title': '殿堂马', 'ja': label(heading),
                    'category': 'hall', 'institution': 'JRA', 'source': urljoin(source, anchor['href']),
                    'photo': urljoin(source, image['src']) if image else ''})
        if not hall:
            raise ValueError('JRA horse hall roster is empty')
    except (OSError, ValueError) as error:
        failures[source] = str(error)[:180]
        hall = previous.get('hall', [])
    unique = {(row['institution'], row['year'], row['title'], row['ja']): row for row in awards}
    value = {**previous, 'awards': list(unique.values()), 'hall': hall, 'profiles': previous.get('profiles', {}), 'failures': failures}
    if not value['awards'] or not hall:
        raise ValueError('Japanese awards or hall roster is unavailable')
    write_text(DESTINATION, json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n')
    print({'awards': len(unique), 'hall': len(hall), 'source_failures': failures})


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--profiles', action='store_true')
    parser.add_argument('--limit', type=int, default=80)
    args = parser.parse_args()
    if args.profiles:
        collect_profiles(args.limit)
    else:
        collect()
