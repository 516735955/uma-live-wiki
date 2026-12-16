"""Connect Japan-wide awards to real horse identities independently of characters."""
import re
import unicodedata
from collections import defaultdict

from pipelines.racing_pipeline.honors import annual_awards


def name_key(value):
    return re.sub(r'[\s*＊]|\([A-Z]{2,3}\)$', '',
                  unicodedata.normalize('NFKC', value or '')).casefold()


def connect_japan_honors(catalog, source, translate):
    def source_key(value):
        return value.replace('https://www.', 'https://').rstrip('/')
    identities = defaultdict(set)
    for kind in ['horses', 'cards']:
        for key, horse in catalog[kind].items():
            for field in ['ja', 'en']:
                if horse.get(field):
                    identities[name_key(horse[field])].add((kind, key))
    entries = []
    resolved = defaultdict(set)
    for raw in [*source.get('awards', []), *source.get('hall', [])]:
        name = raw['ja']
        candidates = identities.get(name_key(name), set())
        profile = source.get('profiles', {}).get(raw.get('profile_url') or raw['source'], {})
        if profile.get('canonical_name'):
            candidates = candidates | identities.get(name_key(profile['canonical_name']), set())
        prototypes = [key for kind, key in candidates if kind == 'horses']
        cards = [key for kind, key in candidates if kind == 'cards']
        profile_url = raw.get('profile_url') or (raw['source'] if raw['category'] == 'hall' else '')
        linked = [key for key in cards if profile_url and any(
            source_key(item.get('url', '')) == source_key(profile_url)
            for item in catalog['cards'][key].get('sources', []))]
        if len(linked) == 1: cards = linked
        elif len(linked) > 1:
            birthdays = {dict(catalog['cards'][key].get('facts', [])).get('生日') for key in linked}
            if len(birthdays) == 1 and None not in birthdays:
                cards = [max(linked, key=lambda key: (
                    sum(bool(parent.get('id')) for parent in catalog['cards'][key].get('parents', [])),
                    len(catalog['cards'][key].get('relations', [])),
                    len(catalog['cards'][key].get('facts', [])), key.startswith('registered-'), key))]
        if not linked and len(resolved[name_key(name)]) == 1:
            kind, key = next(iter(resolved[name_key(name)]))
            if kind == 'horses': prototypes = [key]
            else: cards = [key]
        prototype = prototypes[0] if len(prototypes) == 1 else ''
        card_id = '' if prototype or raw.get('vacant') else cards[0] if len(cards) == 1 else 'japan-award-' + name_key(name)
        if card_id and card_id not in catalog['cards']:
            facts = profile.get('profile', {})
            catalog['cards'][card_id] = {'id': card_id, 'ja': name, 'zh': translate(name), 'en': '',
                'facts': [[title, translate(facts[field])] for title, field in [('生日', '生年月日'), ('出生年份', '出生年'), ('性别', '性別'), ('毛色', '毛色'), ('产地', '生産地')]
                          if facts.get(field)],
                'parents': [{'id': '', 'ja': parent['name'], 'zh': translate(parent['name']), 'label': label}
                            for parent, label in zip(profile.get('parents', []), ['父亲', '母亲'])],
                'relations': [], 'breeding': [], 'sources': [{'label': raw['institution'] + ' · 表彰资料', 'url': raw['source']}],
                'search_names': [name]}
            if raw.get('profile_url'):
                catalog['cards'][card_id]['sources'].append({'label': '优骏足迹 · 马匹档案', 'url': raw['profile_url']})
            identities[name_key(name)].add(('cards', card_id))
        if card_id and profile:
            card = catalog['cards'][card_id]
            facts = profile.get('profile', {})
            labels = {row[0] for row in card.get('facts', [])}
            card.setdefault('facts', []).extend([[title, translate(facts[field])]
                for title, field in [('生日', '生年月日'), ('出生年份', '出生年'), ('性别', '性別'), ('毛色', '毛色'), ('产地', '生産地')]
                if facts.get(field) and title not in labels])
            if not card.get('parents'):
                card['parents'] = [{'id': '', 'ja': parent['name'], 'zh': translate(parent['name']), 'label': label}
                    for parent, label in zip(profile.get('parents', []), ['父亲', '母亲'])]
        horse = catalog['horses'].get(prototype) or catalog['cards'].get(card_id, {})
        if prototype or (card_id and any(label in ['生日', '出生年份'] for label, _ in horse.get('facts', []))):
            resolved[name_key(name)].add(('horses', prototype) if prototype else ('cards', card_id))
        title = raw['title']
        if raw['category'] == 'award':
            title = re.sub(r'\s+', '', title)
            for original, chinese in [('（サラブレッド系）', '纯血马组'), ('サラブレッド系', '纯血马组'),
                                      ('アラブ系', '阿拉伯马组'), ('ばんえい', '挽曳赛'), ('アラブ', '阿拉伯马'),
                                      ('ダートグレード競走', '泥地分级赛'), ('ドリーム', '梦想'),
                                      ('マスコミ', '媒体'), ('スプリンター', '短途马'), ('マイラー', '一哩马')]:
                title = title.replace(original, chinese)
            if raw.get('age_system') == 'modern' and raw['year'] <= 2000:
                title = re.sub(r'([234])歳', lambda match: str(int(match[1]) + 1) + '歳', title)
            title = annual_awards([{**raw, 'title': title, 'age_system': 'original'}], translate)[0]['title']
        entry = {'key': ':'.join([raw['institution'], str(raw['year']), raw['title'], name]),
            'horse_id': prototype, 'card_id': card_id, 'horse_zh': horse.get('zh') or ('无获奖马' if raw.get('vacant') else translate(name)),
            'horse_ja': name, 'cid': horse.get('cid', ''), 'photo': raw.get('photo') or horse.get('photo', ''),
            'category': raw['category'], 'title': title, 'year': raw['year'], 'organization': raw['institution'],
            'vacant': raw.get('vacant', False), 'definition': raw['institution'] + ' · ' + title,
            'sources': [{'label': raw['institution'] + ' · 表彰资料', 'url': raw['source']}]}
        entries.append(entry)
    for entry in entries:
        targets = resolved.get(name_key(entry['horse_ja']), set())
        if len(targets) != 1: continue
        kind, key = next(iter(targets))
        horse = catalog[kind][key]
        entry.update(horse_id=key if kind == 'horses' else '', card_id=key if kind == 'cards' else '',
                     horse_zh=horse.get('zh') or entry['horse_zh'], cid=horse.get('cid', ''),
                     photo=entry.get('photo') or horse.get('photo', ''))
    used_cards = {entry['card_id'] for entry in entries if entry['card_id']}
    award_targets = defaultdict(set)
    for entry in entries:
        award_targets['japan-award-' + name_key(entry['horse_ja'])].add(entry['card_id'])
    for legacy_id, targets in award_targets.items():
        if len(targets) == 1:
            target = next(iter(targets))
            if target and target != legacy_id:
                catalog.setdefault('card_aliases', {})[legacy_id] = target
    for key in list(catalog['cards']):
        if key.startswith('japan-award-') and key not in used_cards:
            del catalog['cards'][key]
    for card in catalog['cards'].values():
        if not card['id'].startswith('japan-award-'):
            continue
        for parent in card['parents']:
            matches = identities.get(name_key(parent.get('ja') or parent['zh']), set())
            if len(matches) == 1:
                kind, key = next(iter(matches))
                parent['id'] = key
                if kind == 'horses': parent['prototype_id'] = key
    catalog['japan_honors'] = entries
    card_honors = defaultdict(set)
    for entry in entries:
        if entry['card_id']:
            card_honors[entry['card_id']].add((entry['year'], entry['organization'], entry['title']))
    for key, honors in card_honors.items():
        card = catalog['cards'][key]
        card['facts'] = [row for row in card.get('facts', []) if row[0] != '日本表彰']
        card['facts'].append(['日本表彰', '；'.join(str(year) + '年 ' + institution + ' · ' + title
                                             for year, institution, title in sorted(honors, reverse=True))])
