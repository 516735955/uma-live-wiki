# -*- coding: utf-8 -*-
# auto_albums.py - automatic album maintenance (called periodically by server.js)
#   1) sync: fetch official microCMS music products -> register new albums as placeholders (catalog no./release date/cover)
#   2) enrich: for released albums without tracks, complete tracks/covers/album IDs from NetEase Cloud Music
# Usage: python pipelines/synchronization/auto_albums.py

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import json, os, re, sys, io, time, unicodedata, urllib.request, urllib.parse
from datetime import datetime, timedelta, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile
from pipelines.builders.catalog_publication import replace_current
from pipelines.shared.album_identity import stable_album_id
from pipelines.media.album_artwork import prepare_preview, store_cover

if sys.version_info[0] == 2:
    sys.exit('requires python3')

if __name__ == '__main__':
    sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')

BASE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(BASE))
DATA_DIR = os.path.join(ROOT, 'data')
ALBUMS_JSON = os.path.join(DATA_DIR, 'sources/music/albums.json')
STATE_JSON = os.path.join(DATA_DIR, 'auto_update', 'sources/music/albums.json')
LOG_FILE = os.path.join(BASE, 'albums_auto.log')

MICROCMS_URL = 'https://6azuq3sitt-aw4monxblm4y4x0oos66.microcms.io/api/v1/goods'
MICROCMS_KEY = 'xCZfLPNnbazeFHih87prlh1pomFsB1LFq6qZ'
NO_IMAGE = 'https://tis9kp3e0c.user-space.cdn.idcfcloud.net/bc/images/common/no_image.jpg'
PLACEHOLDER_COVERS = {None, '', NO_IMAGE, '/media/music/albums/placeholder.webp'}
NETEASE_SEARCH = 'https://music.163.com/api/search/get/web'
NETEASE_ALBUM = 'https://music.163.com/api/v1/album/'
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36'

MAX_ENRICH_PER_RUN = 6      # 每次运行最多补全几张（网易云限流）
RETRY_SKIP_HOURS = 12       # 同一张失败/空结果后，至少隔多久再试
SLEEP_AFTER_CALL = 1.0      # 网易云调用间隔（秒）


def log(msg):
    line = '[%s] %s' % (time.strftime('%Y-%m-%d %H:%M:%S'), msg)
    print(line, flush=True)
    try:
        if os.path.exists(LOG_FILE) and os.path.getsize(LOG_FILE) >= 2 * 1024 * 1024:
            os.replace(LOG_FILE, LOG_FILE + '.1')
        with io.open(LOG_FILE, 'a', encoding='utf-8') as f:
            f.write(line + '\n')
    except Exception:
        pass


def http_json(url, headers, tries=3, sleep_base=4.0):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=headers)
            data = urllib.request.urlopen(req, timeout=25).read()
            j = json.loads(data.decode('utf-8', errors='replace'))
            code = j.get('code') if isinstance(j, dict) else None
            if code in (405, -462, 429):
                log('  rate-limit code=%s sleep %ss' % (code, sleep_base * (i + 1)))
                if i + 1 < tries:
                    time.sleep(sleep_base * (i + 1))
                continue
            return j
        except Exception as e:
            log('  http err %r sleep' % (e,))
            if isinstance(e, urllib.error.HTTPError) and e.code not in (408, 425, 429, 500, 502, 503, 504):
                raise
            if i + 1 < tries:
                time.sleep(sleep_base)
    return None


def norm(s):
    return re.sub(u'[‘’`\'"「」『』\\[\\]（）()・ー\u3000\\s]', '', str(s or '')).lower()


def norm_key(s):
    return re.sub(r'op主題歌|ed主題歌|【通常盤】|【bd付限定盤】|【bd版】',
                  '', norm(s), flags=re.I)


SERIES_PREFIXES = [
    u'TVアニメ『ウマ娘 プリティーダービー』',
    u'アニメ『ウマ娘 プリティーダービー』',
    u'『ウマ娘 プリティーダービー』',
    u'ウマ娘 プリティーダービー ',
]


def core_title_key(s):
    """Build a core key ignoring series prefixes and disc types while retaining season and recording version."""
    t = s or ''
    for p in SERIES_PREFIXES:
        if t.startswith(p):
            t = t[len(p):]
            break
    t = norm_key(t)
    return t


def version_key(title):
    return re.findall(r'season\d+|(?:20\d\d)?remaster(?:ed)?(?:version)?|remix', norm(title))


def local_today():
    return datetime.now(timezone(timedelta(hours=8))).date().isoformat()


# ---------- Official products ----------

def get_official_goods():
    # The album and credit jobs in one scheduled pass share a complete
    # product listing. Failed or interrupted pagination leaves no snapshot.
    snapshot = os.environ.get('UMA_MUSIC_GOODS_SNAPSHOT')
    if not snapshot:
        return fetch_official_goods()
    from pipelines.shared.knowledge_io import write_json
    path = Path(snapshot)
    if path.is_file():
        return json.loads(path.read_text(encoding='utf-8'))
    items = fetch_official_goods()
    write_json(path, items)
    return items


def fetch_official_goods():
    items = []
    offset = 0
    limit = 100
    for _ in range(20):
        q = urllib.parse.urlencode({
            'limit': str(limit), 'offset': str(offset),
            'fields': 'id,title,image,html',
            'filters': 'category[equals]music'})
        j = http_json(MICROCMS_URL + '?' + q,
                      {'user-agent': UA, 'X-MICROCMS-API-KEY': MICROCMS_KEY}, tries=2, sleep_base=3.0)
        if not j:
            raise RuntimeError('official music goods request failed at offset %d' % offset)
        if not isinstance(j.get('contents'), list):
            raise ValueError('official music goods layout was not recognized')
        items.extend(j.get('contents') or [])
        total = j.get('totalCount')
        if isinstance(total, int) and len(items) >= total:
            return items
        if len(j['contents']) < limit:
            if isinstance(total, int) and len(items) < total:
                raise RuntimeError('official music goods ended before totalCount')
            return items
        offset += limit
    raise RuntimeError('official music goods exceeded 2000-item request budget; no partial import was saved')


def parse_goods_meta(html):
    catalog = None
    release = None
    company = None
    m = re.search(r'品番[:：]\s*([A-Za-z0-9\-_]+)', html)
    if m:
        catalog = m.group(1)
    m = re.search(r'発売日[:：]\s*(\d{4})年(\d{1,2})月(\d{1,2})日', html)
    if m:
        release = '%04d-%02d-%02d' % (int(m.group(1)), int(m.group(2)), int(m.group(3)))
    m = re.search(r'発売元[:：]\s*([^<\n]+)', html)
    if m:
        raw = m.group(1).strip()
        company = 'Lantis' if u'バンダイナムコミュージックライブ' in raw or u'ランティス' in raw else raw
    return catalog, release, company


def infer_type(title):
    if u'サウンドトラック' in title or re.search(r'(?i)sound\s*track|(?<![A-Za-z])OST(?![A-Za-z])', title):
        return u'原声带'
    if re.search(r'主題歌|(?:デジタル)?シングル|digital\s+single', title, re.I):
        return u'单曲'
    return u'专辑'


# ---------- NetEase Cloud Music ----------

def search_queries(title):
    qs = [title]
    t2 = re.sub(r'[『』]', '', title).replace(u'ウマ娘 プリティーダービー', '').strip()
    if t2 and t2 != title:
        qs.append(t2)
    runs = re.findall(r'([A-Za-z][A-Za-z0-9 ]+)', title)
    for r in runs:
        r = re.sub(r'\s+', ' ', r).strip()
        if re.search(r'\d', r) and len(r) >= 4:
            qs.append(r)
    out = []
    for q in qs:
        q = q.strip()
        if q and q not in out:
            out.append(q)
    return out[:4]


def score_album(title, a_name):
    if version_key(title) != version_key(a_name):
        return 0
    if re.findall(r'\d+', unicodedata.normalize('NFKC', title)) != re.findall(r'\d+', unicodedata.normalize('NFKC', a_name)):
        return 0
    target = norm_key(title)
    s = norm_key(a_name)
    if target and s == target:
        return 100
    if len(target) >= 8 and len(s) >= 8 and (s in target or target in s):
        return 80
    return 0


def netease_search(title):
    for q in search_queries(title):
        j = http_json(NETEASE_SEARCH + '?' + urllib.parse.urlencode({'s': q, 'type': '10', 'limit': '8'}),
                      {'user-agent': UA, 'referer': 'https://music.163.com/'}, tries=2, sleep_base=3.0)
        if not isinstance(j, dict) or j.get('code', 200) != 200:
            raise RuntimeError('NetEase album search is temporarily unavailable')
        best = None
        best_score = 0
        best_ids = set()
        for a in (j.get('result') or {}).get('albums') or []:
            sc = score_album(title, a.get('name', ''))
            if sc > best_score:
                best_score = sc
                best = a
                best_ids = {a.get('id')}
            elif sc == best_score and sc > 0:
                best_ids.add(a.get('id'))
        if best and best_score >= 50 and len(best_ids) == 1:
            return best, best_score
        time.sleep(SLEEP_AFTER_CALL)
    return None, 0


def netease_detail(album_id):
    j = http_json(NETEASE_ALBUM + str(album_id),
                  {'user-agent': UA, 'referer': 'https://music.163.com/', 'cookie': 'appver=2.0.2'},
                  tries=4, sleep_base=6.0)
    alb = (j or {}).get('album') or {}
    if not isinstance(j, dict) or j.get('code', 200) != 200:
        raise RuntimeError('NetEase album detail is temporarily unavailable')
    tracks = (j or {}).get('songs') or alb.get('songs') or []
    if not tracks:
        return None
    return dict(alb, songs=tracks)


def build_songs(tracks, cover):
    out = []
    for t in tracks:
        arts = [a.get('name', '') for a in (t.get('ar') or t.get('artists') or [])]
        track_id = str(t.get('id') or '')
        track_id = track_id if re.fullmatch(r'[1-9][0-9]*', track_id) else ''
        duration = t.get('dt') or t.get('duration')
        track = {
            'name': t.get('name'),
            'artist': u'、'.join(a for a in arts if a),
            # Playback resolves the current member session and quality at request time.
            'url': '/api/audio?track=' + track_id if track_id else '',
            'pic': cover}
        if track_id:
            track['netease_id'] = str(track_id)
        if duration:
            track['duration_ms'] = duration
        out.append(track)
    return out


def is_placeholder_cover(image):
    return image in PLACEHOLDER_COVERS or bool(re.search(
        r'comingsoon|no[_-]?image|placeholder', urllib.parse.urlsplit(image).path, re.I))


def fill_album_cover(album, image):
    if is_placeholder_cover(image):
        return False
    changed = False
    if is_placeholder_cover(album.get('cover')):
        album['cover'] = image
        changed = True
    for track in album.get('songs') or []:
        if is_placeholder_cover(track.get('pic')):
            track['pic'] = album['cover']
            changed = True
    return changed


def enrich_entry(ent):
    before = json.dumps(ent, ensure_ascii=False, sort_keys=True)
    album_id = ent.get('neteaseAlbumId')
    if not album_id:
        best, _ = netease_search(ent.get('name') or '')
        time.sleep(SLEEP_AFTER_CALL)
        if not best:
            return 'no_match'
        album_id = best.get('id')
    alb = netease_detail(album_id)
    if not alb:
        return 'no_match'
    tracks = alb.get('songs') or []
    cover = ent.get('cover') or ''
    if alb.get('picUrl') and cover in PLACEHOLDER_COVERS:
        cover = re.sub(r'^http://', 'https://', alb['picUrl'])
        ent['cover'] = cover
    if not ent.get('count'):
        ent['count'] = str(len(tracks)) + u' 曲'
    fill_album_cover(ent, cover)
    if not ent.get('neteaseAlbumId'):
        ent['neteaseAlbumId'] = str(album_id)
    incoming = build_songs(tracks, cover)
    if ent.get('songs'):
        existing_counts = {}
        for track in ent['songs']:
            key = norm_key(track.get('name'))
            existing_counts[key] = existing_counts.get(key, 0) + 1
        by_name = {}
        for track in incoming:
            by_name.setdefault(norm_key(track['name']), []).append(track)
        for track in ent['songs']:
            matches = by_name.get(norm_key(track.get('name')), [])
            if existing_counts.get(norm_key(track.get('name'))) != 1 or len(matches) != 1:
                continue
            match = matches[0]
            if track.get('netease_id') and str(track['netease_id']) != match.get('netease_id'):
                continue
            if track.get('url') and track['url'] not in (match['url'], '/api/audio?track=' + match.get('netease_id', '')):
                continue
            for field in ('url', 'netease_id', 'duration_ms'):
                if not track.get(field) and match.get(field):
                    track[field] = match[field]
    else:
        ent['songs'] = incoming
    return 'changed' if before != json.dumps(ent, ensure_ascii=False, sort_keys=True) else 'unchanged'


# ---------- Main flow ----------

def load_list(path):
    try:
        with io.open(path, encoding='utf-8') as f:
            return json.load(f)
    except Exception:
        return []


def save_atomic(path, obj, expected=None):
    target = Path(path)
    target.parent.mkdir(parents=True, exist_ok=True)
    with NamedTemporaryFile(mode='w', encoding='utf-8', dir=target.parent, delete=False) as handle:
        json.dump(obj, handle, ensure_ascii=False, indent=1)
    temporary = Path(handle.name)
    try:
        temporary.chmod(0o644)
        if expected is None:
            os.replace(temporary, target)
        elif not replace_current(target, temporary, expected):
            raise RuntimeError('专辑目录在采集期间已更新，请重试')
    finally:
        temporary.unlink(missing_ok=True)


def main():
    original = Path(ALBUMS_JSON).read_bytes()
    albums = json.loads(original)
    if not albums:
        log('sources/music/albums.json 读取失败，终止')
        return 1

    state = load_list(STATE_JSON) or {}
    if not isinstance(state, dict):
        state = {}
    now_ts = time.time()

    log('== albums auto ==')
    changed = False
    existing = set(core_title_key(a.get('name', '')) for a in albums)
    catalogs = {a['catalog']: a for a in albums if a.get('catalog')}

    # 1) New official products -> placeholders.
    goods = get_official_goods()
    log('官网音乐商品: %d 个' % len(goods))
    added = 0
    tried = 0
    enriched = 0
    failures = []
    def attempt(entry):
        key = norm_key(entry.get('name', ''))
        try:
            result = enrich_entry(entry)
        except (OSError, ValueError, RuntimeError) as error:
            failures.append(key)
            state[key] = now_ts - RETRY_SKIP_HOURS * 3600 + 3600
            log('  补全来源失败，一小时后重试: ' + type(error).__name__)
            return 'error'
        state[key] = now_ts
        log('  补全结果: ' + result)
        return result
    for g in goods:
        title = (g.get('title') or '').strip()
        if not title:
            continue
        html = g.get('html') or ''
        catalog, release, company = parse_goods_meta(html)
        img = (g.get('image') or {}).get('url') or NO_IMAGE
        if catalog in catalogs:
            if fill_album_cover(catalogs[catalog], img):
                changed = True
            continue
        if core_title_key(title) in existing:
            continue
        entry = {
            'name': title,
            'count': '',
            'cover': img,
            'release': release or '',
            'company': company or '',
            'songs': [],
            'neteaseAlbumId': '',
            'catalog': catalog or '',
            'type': infer_type(title)}
        albums.append(entry)
        existing.add(core_title_key(title))
        if catalog:
            catalogs[catalog] = entry
        added += 1
        log('新增占位: %s (%s)' % (title, release or '?'))
        # Newly registered released items are enriched immediately.
        if release and release <= local_today() and tried < MAX_ENRICH_PER_RUN:
            tried += 1
            if attempt(entry) == 'changed':
                enriched += 1
                log('  补全成功 -> %s 曲' % entry['count'])
            else:
                log('  网易云未匹配，稍后自动重试')
        changed = True
        time.sleep(SLEEP_AFTER_CALL)

    # 2) Released but incomplete -> enrich from NetEase Cloud Music.
    def last_attempt(row):
        value = state.get(norm_key(row.get('name', '')))
        return value if isinstance(value, (int, float)) else 0

    for ent in sorted(albums, key=last_attempt):
        if tried >= MAX_ENRICH_PER_RUN:
            break
        release = ent.get('release') or ''
        if not release or release > local_today():
            continue
        if ent.get('songs') and all(track.get('url') for track in ent['songs']):
            continue
        key = norm_key(ent.get('name', ''))
        last = state.get(key) or 0
        if isinstance(last, (int, float)) and now_ts - last < RETRY_SKIP_HOURS * 3600:
            continue
        tried += 1
        outcome = attempt(ent)
        if outcome == 'changed':
            enriched += 1
            log('补全: %s -> %s' % (ent.get('name'), ent['count']))
            changed = True
        else:
            log('未匹配网易云(稍后重试): %s' % ent.get('name'))

    for ent in albums:
        if not ent.get('id'):
            ent['id'] = stable_album_id(ent)
            changed = True

    remote = [album for album in albums if (album.get('cover') or '').startswith('https://')
              and not is_placeholder_cover(album['cover'])]
    cover_attempts = state.setdefault('cover_attempts', {})
    prepared_covers = set()
    remote.sort(key=lambda album: cover_attempts.get(album['id'], 0))
    for album in remote[:MAX_ENRICH_PER_RUN]:
        cover_attempts[album['id']] = now_ts
        try:
            if store_cover(ROOT, album, album['cover']):
                cover_attempts.pop(album['id'], None)
                prepared_covers.add(album['id'])
                changed = True
        except (OSError, ValueError) as error:
            log('封面稍后重试: %s (%s)' % (album['id'], type(error).__name__))

    for album in albums:
        if not album.get('cover_previews') or album['id'] in prepared_covers:
            changed = prepare_preview(ROOT, album) or changed

    if changed:
        save_atomic(ALBUMS_JSON, albums, original)
        log('已写入 sources/music/albums.json | 新增 %d | 补全 %d | 共 %d 张' % (added, enriched, len(albums)))
    else:
        log('无变化 | 共 %d 张' % len(albums))
    save_atomic(STATE_JSON, state)
    return 1 if failures else 0


if __name__ == '__main__':
    import urllib.parse
    raise SystemExit(main())
