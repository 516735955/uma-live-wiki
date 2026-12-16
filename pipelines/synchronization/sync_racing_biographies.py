#!/usr/bin/env python3
"""Preserve sourced encyclopedic prose for real people and racing facilities."""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import argparse
from concurrent.futures import ThreadPoolExecutor, as_completed
import json
import re
from urllib.parse import unquote, urlsplit, quote

from pipelines.shared.knowledge_io import ROOT, read_json, write_text
from pipelines.racing_pipeline.transport import wikipedia_api

DESTINATION = ROOT / 'data/sources/racing/biographies.json'


def paragraphs(extract, language, title='人物与沿革资料'):
    output = []
    excluded_level = None
    marker = re.compile(r'(?<![=])(={2,6})(?![=])\s*([^=\n]+?)\s*\1(?![=])')
    for line in marker.sub(r'\n\g<0>\n', extract).splitlines():
        heading = marker.fullmatch(line.strip())
        if heading:
            level = len(heading[1])
            if excluded_level is not None and level > excluded_level:
                continue
            title = heading[2].strip()
            excluded_level = level if re.search(r'脚注|参考文献|関連項目|外部リンク|出典|参考资料|外部[連链]接|外部連結|References|External links|See also', title, re.I) else None
            continue
        if excluded_level is not None or not line.strip():
            continue
        text = re.sub(r'\s+', ' ', line).strip()
        # Short factual sentences (for example a single-date achievement)
        # are still valid biography content; only blank/punctuation-only
        # fragments are noise.
        if not re.search(r'[一-鿿ぁ-ヺA-Za-z0-9]', text):
            continue
        output.append({'title': title, 'text': text, 'language': language})
        title = ''
    return output


def collect(limit):
    catalog = read_json(ROOT / 'data/generated/racing/catalog.json', {})
    data = read_json(DESTINATION, {'entities': {}, 'failures': {}})
    pending = []
    for kind in ['people', 'farms', 'clubs', 'courses']:
        for key, item in catalog[kind].items():
            identity = kind + ':' + key
            if identity in data['entities']:
                continue
            if kind == 'people' and any(part.get('title') != '人物资料' for role in item.get('identities', {}).values() for part in role.get('paragraphs', [])):
                continue
            sources = [row['url'] for row in item.get('sources', []) if re.fullmatch(r'(ja|zh|en)\.wikipedia\.org', urlsplit(row['url']).hostname or '') and '/wiki/' in row['url']]
            discovered = not sources
            if not sources and item.get('ja'):
                sources = ['https://ja.wikipedia.org/wiki/' + quote(re.sub(r'\s+', '', item['ja']))]
            if not sources and item.get('en'):
                sources = ['https://en.wikipedia.org/wiki/' + quote(item['en'])]
            if sources:
                pending.append((identity, sources[0], discovered))
    if limit: pending = pending[:limit]
    def read(identity, source, discovered):
        url = urlsplit(source)
        language = url.hostname.split('.')[0]
        title = unquote(url.path.split('/wiki/', 1)[1])
        response = wikipedia_api(language, {'action': 'query', 'format': 'json', 'formatversion': 2,
            'prop': 'extracts', 'explaintext': 1, 'redirects': 1, 'titles': title})
        pages = response.get('query', {}).get('pages', [])
        if len(pages) != 1 or pages[0].get('missing') or not pages[0].get('extract'):
            raise ValueError('Linked encyclopedia page has no article extract')
        lead = pages[0]['extract'].split('\n', 1)[0]
        entity_kind = identity.split(':', 1)[0]
        vocabulary = {
            'people': r'騎手|調教師|jockey|trainer|rider',
            'farms': r'牧場|ファーム|farm|stud|breeding',
            'clubs': r'競馬|クラブ|レーシング|racing|horse',
            'courses': r'競馬場|レースコース|racecourse|racetrack|horse racing track',
        }
        if not re.search(vocabulary[entity_kind], lead, re.I):
            raise ValueError('Linked article lead does not identify the requested entity type')
        lead_titles = {'people': '人物与沿革资料', 'farms': '牧场概况', 'courses': '赛场概况', 'clubs': '俱乐部概况'}
        prose = paragraphs(pages[0]['extract'], language, lead_titles[entity_kind])
        if not prose: raise ValueError('Linked article has no biographical prose')
        return {'source': source, 'title': pages[0]['title'], 'paragraphs': prose}
    print({'pending': len(pending)}, flush=True)
    with ThreadPoolExecutor(max_workers=2) as pool:
        tasks = {pool.submit(read, identity, source, discovered): (identity, source) for identity, source, discovered in pending}
        for count, future in enumerate(as_completed(tasks), 1):
            identity, source = tasks[future]
            try:
                data['entities'][identity] = future.result()
                data['failures'].pop(identity, None)
            except Exception as error:
                data['failures'][identity] = {'source': source, 'error': str(error)[:180]}
            if count % 10 == 0:
                write_text(DESTINATION, json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')
                print({'checked': count, 'accepted': len(data['entities']), 'failures': len(data['failures'])}, flush=True)
    write_text(DESTINATION, json.dumps(data, ensure_ascii=False, separators=(',', ':')) + '\n')
    print({'accepted': len(data['entities']), 'failures': len(data['failures'])})


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--limit', type=int, default=0)
    collect(parser.parse_args().limit)
