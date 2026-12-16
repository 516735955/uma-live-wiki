"""Read published Australasian finishing orders against a dated career entry."""
import re
from datetime import date
from urllib.parse import parse_qs, urljoin, urlsplit

from bs4 import BeautifulSoup
from pipelines.racing_pipeline.sources import text, number
from pipelines.racing_pipeline.public_archive import english_race_key


def histories(html, source):
    soup = BeautifulSoup(html, 'lxml')
    found = {}
    for anchor in soup.select('a[href]'):
        url = urljoin(source, anchor['href'])
        parsed = urlsplit(url)
        if parsed.hostname != 'www.breednet.com.au' or parsed.path not in ['/stakes-race-results/race-history', '/stakes-race-results/race-history.aspx']: continue
        names = parse_qs(parsed.query).get('racename', [])
        if len(names) == 1 and names[0]: found[english_race_key(names[0])] = url
    if not found and not (soup.select_one('#RacesDisplay') and 'Stakes Race Results' in text(soup.title)):
        raise ValueError('Breednet race history links are missing')
    return found


def full_result(html, source, expected, horse, currency=''):
    soup = BeautifulSoup(html, 'lxml')
    names = parse_qs(urlsplit(source).query).get('racename', [])
    if len(names) != 1 or english_race_key(text(soup.title)) != english_race_key('History of '+names[0]+' Breednet'):
        raise ValueError('Breednet history title does not identify its race')
    months = {name: index for index, name in enumerate(['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'], 1)}
    matches = []
    for header in soup.select('.raceheader'):
        stamp = re.fullmatch(r'(\d{4}):\s*([A-Za-z]{3})\s+(\d{1,2})', text(header.select_one('.header-date')))
        if not stamp or stamp[2] not in months: continue
        day = date(int(stamp[1]), months[stamp[2]], int(stamp[3])).isoformat()
        if day == expected['date']: matches.append((header, header.find_next_sibling('div', class_='raceContent')))
    if len(matches) != 1 or not matches[0][1]: raise ValueError('Breednet dated edition is missing or ambiguous')
    header, content = matches[0]
    facts = text(content.select_one('.raceheader_sm'))
    distance = re.search(r'Distance:\s*([\d,]+)m\b', facts)
    clock = re.search(r'Time:\s*([\d:.]+)', facts)
    purse = re.search(r'Prize:\s*\$([\d,]+)', facts)
    if not distance or int(distance[1].replace(',', '')) != expected.get('distance'):
        raise ValueError('Breednet distance conflicts with the career')
    race_id = 'breednet-'+re.sub(r'[^a-z0-9]+', '-', names[0].lower()).strip('-')+'-'+expected['date'].replace('-', '')
    entrants = []
    for runner in content.select('.runnerWrapper'):
        place = text(runner.select_one('.finishpos'))
        anchor = runner.select_one('.horse a[href]')
        if not place.isdigit() or not anchor: raise ValueError('Breednet finishing order contains an unsupported result row')
        name = re.sub(r'\s*\([A-Za-z]{2,3}\)$', '', text(anchor))
        draw = re.search(r'\((\d+)\)\s*$', text(runner.select_one('.horse')))
        rider = re.fullmatch(r'(.+?)\s*\(([\d.]+)\)', text(runner.select_one('.jockey')))
        breeding = text(runner.select_one('.breeding'))
        parents = re.fullmatch(r'(\d+)([cghmf])\s+(.+?)\s+x\s+(.+?)\s*\(([^()]*)\)', breeding, re.I)
        odds = text(runner.select_one('.sp'))
        fraction = re.fullmatch(r'(\d+)\s*/\s*(\d+)', odds)
        margin = text(runner.select_one('.margin'))
        entrants.append({'place': place, 'number': None, 'frame': int(draw[1]) if draw else None,
            'horse': {'name': name, 'url': urljoin(source, anchor['href'])},
            'source_horse_id': race_id+'-entrant-'+place,
            'jockey': {'name': rider[1].strip() if rider else '', 'url': ''},
            'trainer': text(runner.select_one('.trainer')), 'weight': number(rider[2]) if rider else None,
            'time': clock[1] if place == '1' and clock else '',
            'margin': margin+' 马身' if place != '1' and re.fullmatch(r'\d+(?:\.\d+)?', margin) else '',
            'sex_age': ({'c':'M','h':'M','g':'G','m':'F','f':'F'}[parents[2].lower()]+parents[1]) if parents else '',
            'age_system': 'unknown', 'earnings': None, 'popularity': None,
            'odds': int(fraction[1])/int(fraction[2]) if fraction and int(fraction[2]) else None,
            'odds_format': 'fractional' if fraction and int(fraction[2]) else '', 'odds_fractional': odds if fraction else '',
            'sire': {'name': parents[3], 'url': ''} if parents else {},
            'dam': {'name': parents[4], 'url': ''} if parents else {}})
    if len(entrants) != expected.get('field') or sorted(int(row['place']) for row in entrants) != list(range(1, len(entrants)+1)):
        raise ValueError('Breednet finishing order does not match the complete career field')
    def horse_name(value): return re.sub(r'[^a-z0-9]', '', re.sub(r'\s*\([A-Za-z]{2,3}\)$', '', value).casefold())
    own = [row for row in entrants if horse_name(row['horse']['name']) == horse_name(horse['en'])]
    if len(own) != 1 or own[0]['place'] != str(expected['place']) or expected.get('weight') is not None and own[0]['weight'] != expected['weight']:
        raise ValueError('Breednet prototype name, placing or weight conflicts with its career')
    winner = next(row for row in entrants if row['place'] == '1')
    if horse_name(text(header.select_one('.header-winner b'))) != horse_name(winner['horse']['name']):
        raise ValueError('Breednet winner heading conflicts with the finishing order')
    def seconds(value):
        match = re.fullmatch(r'R?(\d+)[:.](\d{2})\.(\d+)', value)
        return (int(match[1]), int(match[2]), match[3].rstrip('0')) if match else None
    if own[0]['place'] == '1' and seconds(expected.get('time', '')) and seconds(expected['time']) != seconds(own[0]['time']):
        raise ValueError('Breednet winning time conflicts with the career')
    own[0].update(prototype_id=horse['id'], popularity=expected.get('popularity'))
    own[0]['horse']['url'] = horse.get('jbis', '')
    if not own[0]['time']: own[0]['time'] = expected.get('time', '')
    schedules = [{'kind': 'total', 'title': '赛事总赏金', 'currency': currency, 'unit': 1,
                  'amounts': [{'place': None, 'amount': int(purse[1].replace(',', ''))}]}] if purse and currency else []
    return {'id': race_id, 'date': expected['date'], 'name': expected['name'], 'en': names[0].upper(),
        'course': expected['track'], 'number': None, 'grade': expected.get('grade', ''),
        'surface': expected.get('surface', ''), 'distance': int(distance[1].replace(',', '')), 'field': len(entrants),
        'condition': expected.get('condition', ''), 'age_system': 'modern', 'entrants': entrants,
        'earnings_currency': currency, 'earnings_unit': 1, 'published_prizes': schedules,
        'source_url': source, 'source_language': 'en', 'source_label': 'Breednet · 历史全场名单',
        'additional_sources': [{'label': '生涯赛历', 'url': expected['source_url']}]}
