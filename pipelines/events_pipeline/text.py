"""Text responsibilities for the canonical catalog pipeline."""
from __future__ import annotations

from html.parser import HTMLParser

from . import common as pipeline_common


def clean_text(value: pipeline_common.Any) -> str:
    class _VisibleText(HTMLParser):
        def __init__(self):
            super().__init__(convert_charrefs=True)
            self.parts = []
            self.hidden = False
        def handle_data(self, data):
            if not self.hidden:
                self.parts.append(data)
        def handle_starttag(self, tag, attrs):
            if tag in {'script', 'style'}:
                self.hidden = True
            if tag.lower() in {'br', 'p', 'div', 'li', 'tr', 'td', 'dd', 'dt'}:
                self.parts.append('\n')
        def handle_endtag(self, tag):
            if tag in {'script', 'style'}:
                self.hidden = False
            if tag.lower() in {'p', 'div', 'li', 'tr', 'td', 'dd', 'dt'}:
                self.parts.append('\n')
    parser = _VisibleText()
    parser.feed(str(value or ''))
    parser.close()
    return pipeline_common.re.sub(r"\s+", " ", ''.join(parser.parts)).strip()


def concise_program_summary(value: pipeline_common.Any, limit: int = 300) -> str:
    """Keep the editorial introduction and discard channel-wide YouTube boilerplate."""
    text = clean_text(value)
    if not text:
        return ""
    text = pipeline_common.re.split(
        r"\s+(?:https?://|[-+]{5,}|チャンネル登録はこちら|"
        r"【ウマ娘 プリティーダービー(?:公式| 公式)|【ぱかチューブっ！公式)",
        text,
        maxsplit=1,
    )[0].strip()
    if len(text) <= limit:
        return text
    shortened = text[:limit].rstrip()
    sentence_end = max(shortened.rfind("。"), shortened.rfind("！"), shortened.rfind("？"))
    return shortened[: sentence_end + 1] if sentence_end >= limit // 2 else shortened + "……"


def fold_name(value: str) -> str:
    return pipeline_common.unicodedata.normalize("NFKC", value or "").translate(pipeline_common.VFOLD).replace(" ", "").strip()


def first_date(value: pipeline_common.Any) -> str:
    return next(iter(all_dates(value)), "")


def all_dates(value: pipeline_common.Any) -> list[str]:
    current_year = None
    previous_month = None
    dates = []
    pattern = r"(20\d{2})[.年/-](\d{1,2})[.月/-](\d{1,2})|\b(\d{1,2})月(\d{1,2})日"
    for match in pipeline_common.re.finditer(pattern, str(value or "")):
        year, month, day, short_month, short_day = match.groups()
        if not year and current_year is None:
            continue
        month = int(month or short_month)
        day = int(day or short_day)
        year = int(year) if year else current_year + int(month == 1 and previous_month in (10, 11, 12))
        try:
            date = pipeline_common.dt.date(year, month, day).isoformat()
        except ValueError:
            continue
        current_year, previous_month = year, month
        if date not in dates:
            dates.append(date)
    return dates


def event_date_for_day(value: pipeline_common.Any, offset: int) -> str:
    dates = all_dates(value)
    if 0 <= offset < len(dates):
        return dates[offset]
    if not dates:
        return ""
    try:
        return (pipeline_common.dt.date.fromisoformat(dates[0]) + pipeline_common.dt.timedelta(days=offset)).isoformat()
    except OverflowError:
        return dates[0]


def venue_from_date_text(value: pipeline_common.Any) -> str:
    text = str(value or "").strip()
    text = pipeline_common.re.sub(r"^20\d{2}[./-]\d{1,2}[./-]\d{1,2}(?:\s*[-–—]\s*\d{1,2})?\s*", "", text)
    return text.strip(" -–—./")


def stable_suffix(value: str) -> str:
    ascii_words = pipeline_common.re.findall(r"[A-Za-z0-9]+", pipeline_common.unicodedata.normalize("NFKC", value or ""))
    text = "-".join(word.lower() for word in ascii_words[:8])
    text = pipeline_common.re.sub(r"-+", "-", text).strip("-")
    return text[:64]


def stable_title_suffix(value: str) -> str:
    readable = stable_suffix(value)
    if readable:
        return readable
    normalized = pipeline_common.unicodedata.normalize("NFKC", value or "").strip()
    return "title-" + pipeline_common.hashlib.sha1(normalized.encode("utf-8")).hexdigest()[:12] if normalized else ""


def unique_id(base: str, used: set[str]) -> str:
    candidate = pipeline_common.re.sub(r"[^a-z0-9-]+", "-", base.lower()).strip("-")
    candidate = pipeline_common.re.sub(r"-+", "-", candidate) or "event"
    if candidate not in used:
        used.add(candidate)
        return candidate
    number = 2
    while f"{candidate}-{number}" in used:
        number += 1
    candidate = f"{candidate}-{number}"
    used.add(candidate)
    return candidate
