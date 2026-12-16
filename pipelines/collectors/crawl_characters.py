# -*- coding: utf-8 -*-
"""Daily incremental pipeline: new characters + new voice actors.
Process corresponding to the character/voice-actor collection workflow:
  Stage 0 gate: the Moegirlpedia appearances page must list the new character (including Chinese name/CV).
  Stage 1 intake: download official art/avatar, append CHAR_INDEX, and reorder by official order.
  Stage 1.5: save the transparent uma_moe illustration; avatars default to the official icon from Stage 1.
  Stage 2: append localized character details (intro) to sources/characters/character-detail-data.js.
  Stage 3: prompt maintenance of sources/horses/pedigree-source.json, then generate and validate browser pedigree data.
  Stage 4: add new voice-actor portraits/birthdays (Moegill first) to sources/characters/va-photos-data.js.
Usage: python crawl_characters.py
"""

if __name__ == "__main__" and not __package__:
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[2]))

import io, re, json, sys, os, time, urllib.request, urllib.parse, tempfile
from pathlib import Path
from pipelines.synchronization.sync_character_sources import official_card_assets, official_character_ids, save_art
sys.stdout = io.TextIOWrapper(sys.stdout.buffer, encoding='utf-8')
from PIL import Image, ImageDraw, ImageChops
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)'}
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DATA_DIR = os.path.join(ROOT, 'data')
OFFICIAL = 'https://umamusume.jp/character/'
MOE_LIST = ('https://mobile.moegirl.org.cn/%E8%B5%9B%E9%A9%AC%E5%A8%98_Pretty_Derby/'
            '%E7%99%BB%E5%9C%BA%E4%BA%BA%E7%89%A9')
DATE_RE = re.compile(r'(19|20)\d{2}年\d{1,2}月\d{1,2}日')
# Whitelist of manually translated/reviewed character introductions; the crawler must not overwrite these details.
MANUAL_DESC = {'genuine', 'efforia', 'phalaenopsis'}
OFFICIAL_COLOR_RE = re.compile(
    r'href="/character/([a-z0-9_]+)/?"[^>]*'
    r'style="[^"]*--color-main:\s*(#[0-9a-fA-F]{6});'
    r'\s*--color-sub:\s*(#[0-9a-fA-F]{6});?"'
)

def write_text_atomic(path, content):
    fd, tmp = tempfile.mkstemp(prefix='.characters-', suffix='.tmp', dir=os.path.dirname(path))
    try:
        with os.fdopen(fd, 'w', encoding='utf-8') as f:
            f.write(content)
        os.chmod(tmp, 0o644)
        os.replace(tmp, path)
    except Exception:
        try:
            os.unlink(tmp)
        except OSError:
            pass
        raise

def get(url, binary=False, timeout=60):
    req = urllib.request.Request(url, headers=UA)
    raw = urllib.request.urlopen(req, timeout=timeout).read()
    return raw if binary else raw.decode('utf-8', 'replace')

def hex2rgb(hx):
    hx = hx.lstrip('#')
    return tuple(int(hx[i:i+2], 16) for i in (0, 2, 4))

def trim(im):
    bb = im.split()[3].point(lambda v: 255 if v > 60 else 0).getbbox()
    return im.crop(bb) if bb else im

def row_spans(im):
    a = im.split()[3]
    w, h = im.size
    px = a.load()
    out = []
    for y in range(h):
        lo = hi = None
        for x in range(w):
            if px[x, y] > 60:
                if lo is None: lo = x
                hi = x
        out.append((lo, hi) if lo is not None else None)
    return out

def balanced_div(h, start):
    depth, pos, n = 0, start, len(h)
    while pos < n:
        no = h.find('<div', pos); nc = h.find('</div>', pos)
        if nc == -1: break
        if no != -1 and no < nc: depth += 1; pos = no + 4
        else:
            depth -= 1; pos = nc + 6
            if depth == 0: return h[start:pos]
    return ''

def profile_from_intro(block):
    """Extract the localized profile facts from one Moegirl character block."""
    table = re.search(r'<table[^>]*class="[^"]*uma-info-table[^"]*"[^>]*>(.*?)</table>', block, re.S)
    if not table:
        return {}
    text = re.sub(r'<[^>]+>', ' ', table.group(1))
    text = re.sub(r'\s+', ' ', text).strip()
    labels = (
        ('birth', '生日', '身高|体重|三围'),
        ('height', '身高', '体重|三围'),
        ('weight', '体重', '三围'),
        ('sankak', '三围', '$'),
    )
    profile = {}
    for field, label, next_labels in labels:
        match = re.search(label + r'[：:]\s*(.*?)(?=\s*(?:' + next_labels + r')[：:]|$)', text)
        value = match.group(1).strip() if match else ''
        if field == 'height':
            value = re.sub(r'\s*cm$', '', value, flags=re.I)
        # Unknown placeholders do not count as published profile facts.
        if value and not ('？' in value and not re.search(r'\d', value)):
            profile[field] = value
    return profile

def main():
    import datetime
    today = datetime.date.today().isoformat()

    # ---- Existing characters ----
    idx_path = os.path.join(DATA_DIR, 'sources/characters/character-index-data.js')
    t = io.open(idx_path, encoding='utf-8').read()
    _i = t.find('['); _j = t.rfind(']')
    chars = json.loads(t[_i:_j + 1])
    existing = {c['id'] for c in chars}

    # ---- Stage 0: official-site detection ----
    off = get(OFFICIAL)
    categories = official_character_ids(off)
    order = []
    for m in re.finditer(r'href="/character/([a-z0-9_]+)/?"', off):
        if m.group(1) not in order:
            order.append(m.group(1))
    official_colors = {
        match.group(1): (match.group(2).upper(), match.group(3).upper())
        for match in OFFICIAL_COLOR_RE.finditer(off)
    }
    color_updates = 0
    category_updates = 0
    for character in chars:
        category = categories.get(character['id'])
        if category and character.get('role_type') != category:
            character['role_type'] = category
            category_updates += 1
        pair = official_colors.get(character['id'])
        if not pair:
            continue
        if character.get('main', '').upper() != pair[0] or character.get('sub', '').upper() != pair[1]:
            character['main'], character['sub'] = pair
            color_updates += 1
    news_ids = [i for i in order if i not in existing]
    print(
        '官方角色:', len(order), '| 官方双色:', len(official_colors),
        '| 本地:', len(existing), '| 颜色更新:', color_updates, '| 新增:', len(news_ids),
        flush=True,
    )
    if not news_ids:
        pos = {character_id: index for index, character_id in enumerate(order)}
        ordered = sorted(chars, key=lambda character: pos.get(character['id'], len(pos)))
        if color_updates or category_updates or ordered != chars:
            write_text_atomic(
                idx_path,
                'window.CHAR_INDEX = ' + json.dumps(ordered, ensure_ascii=False, separators=(',', ':')) + ';',
            )
        print('无新角色，官方双色同步完成。', flush=True)
        return 0

    # ---- Stage 0.5: Moegirlpedia appearances-page gate ----
    list_h = get(MOE_LIST)
    moe_pages = {}   # jp_name -> intro block
    pending_gate = []
    for cid in news_ids:
        ph = get(OFFICIAL + cid)
        jm = re.search(r'<title>([^｜<]+)', ph)
        jp = jm.group(1).strip() if jm else cid
        i = list_h.find(jp)
        ok = False
        info = {}
        if i >= 0:
            blk_s = list_h.rfind('<div', 0, list_h.rfind('umamusume-intro', max(0, i - 3000), i))
            block = balanced_div(list_h, blk_s)
            zm = re.search(r'title="([^"]+)"><span[^>]*>[^<]+<br />', block)
            if zm:
                ok = True
                info['block'] = block
                info['zh'] = zm.group(1)
                cvm = re.search(r'CV：<a[^>]*title="([^"]+)"', block)
                info['cv'] = cvm.group(1) if cvm else ''
                cm = re.search(r'umamusume-intro" style="color:([#0-9a-fA-F]+)', block)
                info['color'] = (cm.group(1) if cm else '').lower()
                am = re.search(r'src="(https://storage\.moegirl\.org\.cn/moegirl/commons/[^"]+?\.png)', block)
                info['updch'] = (am.group(1).split('!')[0]) if am else ''
        if ok:
            moe_pages[cid] = info
            print('  [门禁通过]', cid, '=', info['zh'], flush=True)
        else:
            pending_gate.append(cid)
            print('  [等待萌百]', cid, '(' + jp + ')', flush=True)
    if not moe_pages:
        print('萌百尚未更新任何新角色，结束。', flush=True)
        return 0
    whitelisted = [cid for cid in moe_pages if cid in MANUAL_DESC]
    if whitelisted:
        print('  [白名单保护] 跳过人工翻译角色详情:', ', '.join(whitelisted), flush=True)
        moe_pages = {cid: info for cid, info in moe_pages.items() if cid not in MANUAL_DESC}
    if not moe_pages:
        print('新角色均在人工翻译白名单内，管线结束。', flush=True)
        return 0

    # ---- Stages 1, 1.5, and 2: per-character intake ----
    det_path = os.path.join(DATA_DIR, 'sources/characters/character-detail-data.js')
    t2 = io.open(det_path, encoding='utf-8').read().rstrip()
    head2 = t2[:-2].rstrip()
    if not head2.endswith(','):
        head2 += ','
    add_detail = []
    va_targets = []

    for cid, info in moe_pages.items():
        ph = get(OFFICIAL + cid)
        u_art, u_icon = official_card_assets(ph, cid)

        def shrink(src_im, dst, box_w=None, box_h=None, quality=None):
            w, hh = src_im.size
            s = min((box_w / w) if box_w else 9e9, (box_h / hh) if box_h else 9e9,
                    9e9 if quality is None else 9e9)
            s = min(s, 9e9)
            out_im = src_im.resize((int(w * s), int(hh * s)), Image.LANCZOS) if s < 1 else src_im
            if quality:
                rgb = out_im.convert('RGB')
                rgb.save(dst, 'JPEG', quality=quality, optimize=True)
            else:
                out_im.save(dst, optimize=True)

        tmp = os.path.join(ROOT, '_tmp_char.img')
        if u_art:
            save_art(u_art, Path(ROOT) / 'media/characters/official' / (cid + '.png'), (296, 389))
        if u_icon:
            main_color = official_colors.get(cid, (info['color'] or '#8C83FF', '#FFFFFF'))[0]
            save_art(u_icon, Path(ROOT) / 'media/characters/avatars' / (cid + '.png'), (200, 200), background=main_color)
        os.path.exists(tmp) and os.remove(tmp)

        # Transparent uma_moe illustration (operate on a copy, preserving the source invariant).
        upd = info.get('updch')
        if upd:
            raw = get(upd, binary=True)
            moe = Image.open(io.BytesIO(raw)).convert('RGBA')
            moe = trim(moe)
            mw, mh = moe.size
            s = min(600.0 / mw, (1056 * 0.84) / mh, 1.0)
            moe = moe.resize((int(mw*s), int(mh*s)), Image.LANCZOS)
            canvas = Image.new('RGBA', (600, 1056), (0, 0, 0, 0))
            canvas.paste(moe, ((600 - moe.size[0]) // 2, (1056 - moe.size[1]) // 2), moe)
            canvas.save(os.path.join(ROOT, 'media/characters/illustrations', '%s.png' % cid))

        # Detail-page entry.
        block = info['block'].replace('\r', '')
        block = re.sub(r'src="https://storage\.moegirl\.org\.cn/moegirl/commons/[^"]+"',
                       'src="/media/characters/illustrations/%s.png"' % cid, block)
        block = re.sub(r'href="/(?!%)', 'href="https://mobile.moegirl.org.cn/', block)
        obj = {'html': block, 'zh': info['zh'], 'ja': '', 'en': '',
               'cv_zh': info['cv'], 'color': info['color']}
        jm2 = re.search(r'<span lang="ja">\s*([^<]+?)\s*</span>', info['block'])
        if jm2: obj['ja'] = jm2.group(1).strip()
        enm = re.search(r'>([A-Za-z][A-Za-z\s]{3,30})<', info['block'])
        if enm: obj['en'] = enm.group(1).strip()
        add_detail.append("  '%s': %s" % (cid, json.dumps(obj, ensure_ascii=False)))

        # CHAR_INDEX entry.
        official_main, official_sub = official_colors.get(cid, (info['color'] or '#8C83FF', '#FFFFFF'))
        chars.append({'id': cid, 'zh': info['zh'], 'ja': obj['ja'], 'en': obj['en'],
                      'role_type': categories[cid],
                      'cv_zh': info['cv'], 'cv': info['cv'],
                      'img': '/media/characters/official/%s.png' % cid,
                      **({'av': '/media/characters/avatars/%s.png' % cid} if os.path.isfile(os.path.join(ROOT, 'media/characters/avatars', cid + '.png')) else {}),
                      'page': 'https://zh.moegirl.org.cn/' + urllib.parse.quote(info['zh']),
                      'main': official_main, 'sub': official_sub,
                      **profile_from_intro(info['block'])})
        va_targets.append(info['cv'])

    # Reorder by official order and write back.
    pos = {c: i for i, c in enumerate(order)}
    chars.sort(key=lambda c: pos.get(c['id'], 999))
    write_text_atomic(idx_path,
                      'window.CHAR_INDEX = ' + json.dumps(chars, ensure_ascii=False, separators=(',', ':')) + ';')
    t2 = head2 + '\n' + ',\n'.join(add_detail) + '\n};\n'
    write_text_atomic(det_path, t2)
    print('CHAR_INDEX:', len(chars), '| 详情追加:', len(add_detail), flush=True)

    # ---- Stage 4: new voice actors ----
    man_path = os.path.join(DATA_DIR, 'sources/characters/va-photos-data.js')
    man_raw = io.open(man_path, encoding='utf-8').read()
    man_j = man_raw.find('{'); man_J = man_raw.rfind('}') + 1
    manifest = json.loads(man_raw[man_j:man_J])

    def api_quote(x):
        return urllib.parse.quote(x.replace(' ', '_'), safe='')

    for name in dict.fromkeys(va_targets):
        if not name or name in manifest and manifest[name].get('img'):
            continue
        title = None
        try:
            r = json.loads(get('https://zh.moegirl.org.cn/api.php?action=opensearch&search=%s&limit=3&format=json'
                               % api_quote(name)))
            for cand in (r[1] if len(r) > 1 else []):
                if name in cand: title = cand; break
            if not title and r[1]: title = r[1][0]
        except Exception as ex:
            print('VA搜索失败', name, str(ex)[:50]); continue
        if not title:
            print('VA无萌百词条:', name); continue
        birth = ''
        ph = None
        try:
            rr = json.loads(get('https://zh.moegirl.org.cn/api.php?action=query&titles=%s'
                                '&prop=pageimages&piprop=thumbnail&pithumbsize=560&format=json'
                                % api_quote(title)))
            for _, pg in rr.get('query', {}).get('pages', {}).items():
                th = (pg.get('thumbnail') or {}).get('source')
                if th: ph = th
        except Exception:
            pass
        try:
            html = get('https://zh.moegirl.org.cn/' + api_quote(title))
            for row in re.findall(r'<tr[^>]*>((?:(?!</tr>).)*?(?:出生|生日)(?:(?!</tr>).)*?)</tr>', html, re.S):
                mm = DATE_RE.search(re.sub(r'<[^>]+>', ' ', row))
                if mm: birth = mm.group(0); break
        except Exception:
            pass
        if ph:
            fn = 'va_%s.jpg' % name
            data = urllib.request.urlopen(urllib.request.Request(ph, headers=UA), timeout=60).read()
            tmp = os.path.join(ROOT, 'media/voice-actors/portraits', '_tmp.jpg')
            open(tmp, 'wb').write(data)
            img = Image.open(tmp)
            if img.mode != 'RGB':
                bg = Image.new('RGB', img.size, (255, 255, 255))
                bg.paste(img.convert('RGBA'), mask=img.convert('RGBA').split()[-1])
                img = bg
            if max(img.size) > 300:
                img.thumbnail((300, 300), Image.LANCZOS)
            img.save(os.path.join(ROOT, 'media/voice-actors/portraits', fn), 'JPEG', quality=75, optimize=True)
            os.remove(tmp)
            e = manifest.setdefault(name, {})
            e.update({'img': '/media/voice-actors/portraits/' + fn, 'page': 'https://zh.moegirl.org.cn/' + api_quote(title),
                      'title': title, 'birth': birth})
            print('VA入库:', name, '|', fn, flush=True)
        time.sleep(0.4)

    out = ['// Generated by pipelines/collectors/crawl_characters.py']
    out.append('window.VA_PHOTOS = %s;' % json.dumps(manifest, ensure_ascii=False))
    write_text_atomic(man_path, '\n'.join(out))

    # ---- Stage 3: pedigree-source follow-up prompt ----
    if moe_pages:
        print('\n[待人工] 请在 data/sources/horses/pedigree-source.json 补充以下角色的节点、原型映射和亲本事实:')
        for cid in moe_pages:
            print('   -', cid, '(' + moe_pages[cid]['zh'] + ')')
        print('完成后运行:')
        print('   python3 pipelines/builders/build_pedigree.py')
        print('   python3 pipelines/maintenance/check_pedigree.py')

    print('DONE total_chars=%d' % len(chars), flush=True)
    return 0

if __name__ == '__main__':
    sys.exit(main())
