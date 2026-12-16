"""Text responsibilities for the canonical catalog pipeline."""
from __future__ import annotations

from . import common as pipeline_common


def strip_markup(text):
    text = pipeline_common.re.sub(r'<!--.*?-->', '', text, flags=pipeline_common.re.S)
    text = pipeline_common.re.sub(r'<ref[^>]*/>', '', text)
    text = pipeline_common.re.sub(r'<ref[^>]*>.*?</ref>', '', text, flags=pipeline_common.re.S)
    text = pipeline_common.re.sub(r'<(?:br|/p|/div|/li|/dt|/dd)\s*/?>', '\n', text, flags=pipeline_common.re.I)
    text = pipeline_common.re.sub(r'<[^>]+>', '', text)
    text = pipeline_common.re.sub(r'&nbsp;', ' ', text)
    text = pipeline_common.re.sub(r'&amp;', '&', text)
    # Keep only the code for flag placeholder templates.
    text = pipeline_common.re.sub(r'\{\{\s*flag\s*icon\s*\|\s*([^|{}]+?)\s*\}\}', r'\1', text)
    # Collapse templates: take the first parameter (form name/link text); preserve the code text when absent.
    text = collapse_templates(text)
    text = pipeline_common.re.sub(r'\[\[(?:[^|\]]*\|)?([^\]]+)\]\]', r'\1', text)
    text = pipeline_common.re.sub(r"'''", '', text)
    text = pipeline_common.re.sub(r'\s+', ' ', text).strip()
    return text


def extract_template(wikitext, name):
    """Extract a complete named template from wikitext by balanced braces (return None when absent)."""
    match = pipeline_common.re.search(r'\{\{\s*' + pipeline_common.re.escape(name) + r'(?=\s*[|}])', wikitext)
    start = match.start() if match else -1
    if start == -1:
        return None
    pos = start + 2
    depth = 1
    while pos < len(wikitext):
        open_pos = wikitext.find('{{', pos)
        close_pos = wikitext.find('}}', pos)
        if close_pos == -1:
            break
        if open_pos != -1 and open_pos < close_pos:
            depth += 1
            pos = open_pos + 2
        else:
            depth -= 1
            pos = close_pos + 2
            if depth == 0:
                return wikitext[start:pos]
    return wikitext[start:]


def infobox_fields(wikitext):
    infobox = extract_template(wikitext, 'Infobox racehorse') or extract_template(wikitext, '競走馬')
    if not infobox:
        return {}
    fields = {}
    body = infobox[infobox.find('|') + 1:-2]
    for line in split_top_level(body):
        match = pipeline_common.re.match(r'\s*([^=|]+?)\s*=\s*(.*)$', line, flags=pipeline_common.re.S)
        if match:
            fields[match.group(1).strip()] = match.group(2).strip()
    return fields


def field_match(fields, aliases):
    for alias in aliases:
        if alias in fields and fields[alias].strip():
            return strip_markup(fields[alias])
    return ''


def valid_date(value):
    """Date fields must contain a four-digit year; filter parser noise such as p=0 and JBIS age suffixes."""
    text = strip_markup(value or '')
    if not pipeline_common.re.search(r'\d{4}', text):
        return ''
    return pipeline_common.re.sub(r'\s*\(?\d+歳\)?\s*$', '', text).strip()


def split_top_level(text, separator='|'):
    """Split on top-level separators while skipping inner pipes in {{...}} templates and [[links|labels]]."""
    parts = []
    depth = 0
    link = 0
    current = []
    i = 0
    while i < len(text):
        if text.startswith('[[', i):
            link += 1
            current.append('[[')
            i += 2
            continue
        if text.startswith(']]', i):
            link = max(link - 1, 0)
            current.append(']]')
            i += 2
            continue
        char = text[i]
        if char == '{':
            depth += 1
        elif char == '}':
            depth -= 1
        elif char == separator and depth == 0 and link == 0:
            parts.append(''.join(current).strip())
            current = []
            i += 1
            continue
        current.append(char)
        i += 1
    parts.append(''.join(current).strip())
    return parts


def collapse_templates(text):
    """Repeatedly collapse the innermost {{...}} to its first parameter."""
    for _ in range(6):
        changed = pipeline_common.re.sub(r'\{\{[^{}]*\}\}', _collapse_simple, text)
        if changed == text:
            break
        text = changed
    return text


def _collapse_simple(match):
    inner = match.group(0)[2:-2]
    parts = [part.strip() for part in inner.split('|')]
    name = parts[0].casefold()
    if name in ['生年月日', '生年月日と馬齢', 'birth date', 'birth date and age', 'bda',
                '死亡年月日', '死亡年月日と没馬齢', '死亡年月日と没年齢', 'death date', 'death date and age']:
        values = [part for part in parts[1:] if '=' not in part]
        values = values[-3:] if name.startswith('死亡年月日') else values[:3]
        if len(values) == 3 and all(pipeline_common.re.fullmatch(r'\d+', value) for value in values):
            from datetime import date
            try:
                return date(*map(int, values)).isoformat()
            except ValueError:
                return ''
    if '|' in inner:
        return inner.split('|', 1)[1].split('|', 1)[0].strip()
    return inner.strip()


def template_span(text, start):
    """Return the balanced template text beginning with `{{` at start."""
    depth = 0
    pos = start
    while pos < len(text):
        if text.startswith('{{', pos):
            depth += 1
            pos += 2
        elif text.startswith('}}', pos):
            depth -= 1
            pos += 2
            if depth == 0:
                return text[start:pos]
        else:
            pos += 1
    return text[start:]


def parse_medals(infobox):
    wins = []
    for grade, tag in (
        ('G1', 'MedalGI'), ('G2', 'MedalGII'), ('G3', 'MedalGIII'),
        ('G1', 'MedalI'), ('G2', 'MedalII'), ('G3', 'MedalIII'),
    ):
        for match in pipeline_common.re.finditer(r'\{\{\s*%s\b' % tag, infobox):
            full = template_span(infobox, match.start())
            inner = full[len(match.group(0)):]
            if inner.rstrip().endswith('}}'):
                inner = inner.rstrip()[:-2]
            params = split_top_level(inner)
            race = strip_markup(params[1] if len(params) > 1 else '')
            year = strip_markup(params[2] if len(params) > 2 else '')
            wins.append({'grade': grade, 'race': race, 'year': year})
    seen, out = set(), []
    for win in wins:
        key = (win['grade'], win['race'], win['year'])
        if key in seen:
            continue
        seen.add(key)
        out.append(win)
    return out


def split_extract_sections(extract, *, nested=False):
    sections = {}
    headings = []
    current = () if nested else ''
    for line in extract.splitlines():
        match = pipeline_common.re.match(r'^(=+)\s*(.*?)\s*\1\s*$', line.strip())
        if match:
            depth = len(match.group(1))
            while headings and headings[-1][0] >= depth:
                headings.pop()
            headings.append((depth, match.group(2).strip()))
            current = tuple(title for _, title in headings) if nested else headings[-1][1]
        elif line.strip():
            parts = sections.setdefault(current, [])
            parts.append(line.strip())
    return sections


def bucket_for_header(header, patterns):
    if header in ('記念', '纪念', '紀念'):
        return 'retirement'
    if header in ('引退レース', '退役战', '退役戰'):
        return 'career'
    for bucket, needles in patterns.items():
        for needle in needles:
            if needle in header:
                return bucket
    return None


def collect_paragraphs(sections, patterns):
    result = {'intro': [], 'career': [], 'retirement': [], 'breeding': [],
              'blood': [], 'origins': []}
    for path, paragraphs in sections.items():
        headers = path if isinstance(path, tuple) else ((path,) if path else ())
        if any(skip in header for header in headers for skip in pipeline_common.SKIP_HEADERS):
            continue
        if not headers:
            result['intro'].extend(paragraphs)
            continue
        for header in reversed(headers):
            bucket = bucket_for_header(header, patterns)
            if bucket:
                result[bucket].extend(paragraphs)
                break
    return result


def trim_paragraphs(items, limit, width):
    out = []
    for item in items:
        if len(out) >= limit:
            break
        text = item.strip()
        if len(text) < 8:
            continue
        if len(text) > width:
            text = text[:width].rstrip() + '…'
        out.append(text)
    return out


def strip_tags(value):
    return pipeline_common.re.sub(r'\s+', ' ', pipeline_common.html_lib.unescape(pipeline_common.re.sub(r'<[^>]+>', '', value or ''))).strip()


def plain_lines(html_text):
    """Flatten into plain-text lines while preserving line-break structure."""
    text = pipeline_common.re.sub(r'<(?:/div|/tr|/li|/dd|/dt|br|/table)[^>]*>', '\n', html_text)
    text = pipeline_common.re.sub(r'<[^>]+>', '', text)
    text = pipeline_common.html_lib.unescape(text)
    return [line.strip() for line in text.splitlines() if line.strip()]
