"""Resolve dated Japanese race names without merging the 2025 name exchanges."""
from pipelines.racing_pipeline.honors import race_name
from pipelines.racing_pipeline.history import COURSES
import re


CURRENT_SERIES = {
    'event-東海ステークス': ('プロキオンステークス', 'GII', 'https://www.jra.go.jp/keiba/thisweek/2026/0125_2/race.html'),
    'event-プロキオンステークス-2024': ('東海ステークス', 'GIII', 'https://jra.jp/keiba/thisweek/2025/0727_2/race.html'),
    'event-府中牝馬ステークス': ('アイルランドトロフィー', 'GII', 'https://www.jra.go.jp/keiba/race/093.html'),
    'event-マーメイドステークス': ('府中牝馬ステークス', 'GIII', 'https://www.jra.go.jp/keiba/thisweek/2026/0621_1/race.html'),
}


def corrected_result_metadata(raw, record):
    verified = record.get('verified', {})
    if record.get('status') != 'needs_correction' or not verified.get('result_url'):
        return raw
    if race_name(raw.get('name')) != race_name(verified.get('name')):
        return raw
    day, course, number = verified.get('date', ''), verified.get('course'), verified.get('race_number')
    year = re.search(r'_(\d{4})\.html$', raw.get('source_url', ''))
    if (not re.fullmatch(r'\d{4}-\d{2}-\d{2}', day) or course not in COURSES
            or not isinstance(number, int) or not 1 <= number <= 12
            or year and year[1] != day[:4]):
        return raw
    return {**raw, **{key: verified[key] for key in ['date', 'course', 'grade', 'distance'] if key in verified},
            'id': f'jbis-{day.replace("-", "")}-{COURSES[course]}-{number:02}', 'number': number,
            'additional_sources': [*raw.get('additional_sources', []),
                {'label': 'JRA · 当届比赛资料核对', 'url': verified['result_url']}]}


def series_identity(name, day, default):
    name = race_name(name)
    if name == '東海ステークス':
        return 'event-東海ステークス' if day < '2025-01-01' else 'event-プロキオンステークス-2024'
    if name == 'プロキオンステークス':
        return 'event-プロキオンステークス-2024' if day < '2025-01-01' else 'event-東海ステークス'
    if name == '府中牝馬ステークス':
        return 'event-府中牝馬ステークス' if day < '2025-01-01' else 'event-マーメイドステークス'
    if name == 'アイルランドトロフィー' and day >= '2025-01-01':
        return 'event-府中牝馬ステークス'
    return default


def update_current_series(catalog, translate):
    for key, (name, grade, source) in CURRENT_SERIES.items():
        event = catalog['events'].get(key)
        if not event:
            continue
        if event['ja'] != name and event['ja'] not in event['aliases']:
            event['aliases'].append(event['ja'])
        event.update(ja=name, zh=translate(name), grade=grade)
        event['sources'].append({'label': 'JRA · 赛事名称与条件沿革', 'url': source})
        if key == 'event-府中牝馬ステークス':
            note = {'title': '赛事名称与条件承接', 'text': '2025年起使用爱尔兰杯名称并重新起算届次，承接2024年以前府中牝马锦标的竞赛条件。本页保留前后资料，具体比赛的届次与名称按当年记录显示。'}
            if note not in event['paragraphs']: event['paragraphs'].append(note)
