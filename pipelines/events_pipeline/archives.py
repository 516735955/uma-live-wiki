"""Archives responsibilities for the canonical catalog pipeline."""
from __future__ import annotations

from . import common as pipeline_common
from . import text as pipeline_text


def plain_wikitext(value: str) -> str:
    text = pipeline_common.re.sub(r"<!--.*?-->", "", str(value or ""), flags=pipeline_common.re.S)
    text = pipeline_common.re.sub(r"<ref\b[^>]*>.*?</ref>|<ref\b[^>]*/>", "", text, flags=pipeline_common.re.I | pipeline_common.re.S)
    text = pipeline_common.re.sub(r"<br\s*/?>", " ", text, flags=pipeline_common.re.I)
    text = pipeline_common.re.sub(r"</?(?:del|s|small|span)\b[^>]*>", "", text, flags=pipeline_common.re.I)
    text = pipeline_common.re.sub(r"\[\[([^\]|]+)\|([^\]]+)\]\]", r"\2", text)
    text = pipeline_common.re.sub(r"\[\[([^\]]+)\]\]", r"\1", text)
    text = pipeline_common.re.sub(r"\[(?:https?://\S+)\s+([^\]]+)\]", r"\1", text)
    text = text.replace("'''", "").replace("''", "")
    return pipeline_common.re.sub(r"\s+", " ", pipeline_common.html.unescape(text)).strip()


def wiki_table_rows(source: str, caption: str) -> list[list[str]]:
    marker = "|+ " + caption
    marker_index = source.find(marker)
    if marker_index < 0:
        return []
    start = source.rfind("{|", 0, marker_index)
    end = source.find("|}", marker_index)
    if start < 0 or end < 0:
        return []
    rows = []
    for block in source[start:end].split("|-"):
        cells: list[str] = []
        current: str | None = None
        for line in block.splitlines():
            if line.startswith("|") and not line.startswith(("|}", '|+', '{|')):
                if current is not None:
                    cells.append(current)
                line_body = line[1:]
                attribute = pipeline_common.re.match(r'^\s*[^|=]+=[^|]*\|\s*', line_body)
                if attribute:
                    line_body = line_body[attribute.end():]
                pieces = line_body.split('||')
                cells.extend(piece.strip() for piece in pieces[:-1])
                current = pieces[-1].strip()
            elif current is not None:
                current += " " + line.strip()
        if current is not None:
            cells.append(current)
        if cells:
            rows.append(cells)
    return rows


def wiki_archive_date(value: str) -> str:
    text = plain_wikitext(value).replace("Sept ", "Sep ").replace("Sept. ", "Sep ")
    for pattern in ("%b %d, %Y", "%B %d, %Y", "%Y/%m/%d"):
        try:
            return pipeline_common.dt.datetime.strptime(text, pattern).date().isoformat()
        except ValueError:
            pass
    return pipeline_text.first_date(text)


def english_identity_key(value: str) -> str:
    return pipeline_common.re.sub(r"[^a-z0-9]", "", pipeline_common.unicodedata.normalize("NFKC", value or "").lower())


def historical_cast(value: str, characters: list[dict[str, pipeline_common.Any]], source_url: str) -> list[dict[str, str]]:
    by_english = {english_identity_key(str(row.get("en") or "")): row for row in characters if row.get("en")}
    aliases = {
        english_identity_key("Tazuna Hayakawa"): english_identity_key("Hayakawa Tazuna"),
        english_identity_key("Misato Akasaka"): english_identity_key("Akasaka Misato"),
        english_identity_key("Trainer"): english_identity_key("Spica's Trainer"),
        english_identity_key("Yamamin Zephyr"): english_identity_key("Yamanin Zephyr"),
    }
    supplementary = {
        english_identity_key("Belno Light"): ("瀬戸桃子", "ベルノライト"),
        english_identity_key("Fujimasa March"): ("伊瀬茉莉也", "フジマサマーチ"),
    }
    external_names = {
        "Yoohei Kawakami": "川上洋平",
        "Masaki Shirai": "白井眞輝",
        "Junnosuke Ito": "伊藤隼之介",
        "Akihiro Ishihara": "石原章弘",
        "Takeshi Itazu": "板津雄志",
        "Koichi Tsunoda": "角田晃一",
        "Naohide Fukuhara": "福原直英",
        "Tomoki Kondo": "近藤智樹",
        "Keita Matsumoto": "松本圭太",
        "Asakawa": "浅川",
    }
    text = plain_wikitext(value)
    pairs = pipeline_common.re.findall(r"([A-Za-zÀ-ž.'’\- ]+?)\s*\(([^()]*)\)", text)
    out: list[dict[str, str]] = []
    seen = set()
    for actor_english, role_english in pairs:
        actor_english = pipeline_common.re.sub(r"^(?:Part\s*\d+|Special guests?)\s*:\s*", "", actor_english, flags=pipeline_common.re.I).strip(" ,")
        role_english = pipeline_common.re.sub(r"^\?+\s*[-=]*>\s*", "", role_english).strip()
        role_key = aliases.get(english_identity_key(role_english), english_identity_key(role_english))
        character = by_english.get(role_key)
        # Historical archives record the actor explicitly; a current CV is not
        # evidence that the historical actor was replaced.
        if character and actor_english and pipeline_text.fold_name(actor_english) in {
            pipeline_text.fold_name(str(character.get("cv") or "")),
            pipeline_text.fold_name(str(character.get("cv_former") or "")),
        }:
            item = {
                "name": actor_english,
                "role": str(character.get("ja") or character.get("zh") or role_english),
                "source_kind": "community_archive",
                "source_url": source_url,
            }
        elif role_key in supplementary:
            actor, role = supplementary[role_key]
            item = {"name": actor, "role": role, "source_kind": "community_archive", "source_url": source_url}
        else:
            item = {
                "name": external_names.get(actor_english, actor_english),
                "role": plain_wikitext(role_english),
                "person_type": "external_guest",
                "source_kind": "community_archive",
                "source_url": source_url,
            }
        key = (pipeline_text.fold_name(item["name"]), pipeline_text.fold_name(item["role"]))
        if key not in seen:
            seen.add(key)
            out.append(item)
    special_match = pipeline_common.re.search(r"Special guests?:\s*Yoohei Kawakami and Masaki Shirai", text, pipeline_common.re.I)
    if special_match:
        for english_name in ("Yoohei Kawakami", "Masaki Shirai"):
            item = {
                "name": external_names[english_name],
                "role": "[Alexandros]",
                "person_type": "external_guest",
                "source_kind": "community_archive",
                "source_url": source_url,
            }
            key = (pipeline_text.fold_name(item["name"]), pipeline_text.fold_name(item["role"]))
            if key not in seen:
                seen.add(key)
                out.append(item)
    return out


def historical_programs() -> list[dict[str, pipeline_common.Any]]:
    characters = pipeline_common.read_window_data(pipeline_common.DATA_DIR / "sources/characters/character-index-data.js", "CHAR_INDEX")
    programs: list[dict[str, pipeline_common.Any]] = []
    main_source = pipeline_common.fetch_text_url(pipeline_common.PAKALIVE_ARCHIVE_PAGES["paka-live-tv"] + "?action=raw")
    for cells in wiki_table_rows(main_source, "PakaLive TV Volumes"):
        volume = plain_wikitext(cells[0]) if cells else ""
        volume = pipeline_common.re.sub(r'^.*?\|\s*', '', volume).strip()
        if not volume.isdigit() or len(cells) < 5:
            continue
        number = int(volume)
        date = wiki_archive_date(cells[1])
        cast = historical_cast(" ".join(cells[3:5]), characters, pipeline_common.PAKALIVE_ARCHIVE_PAGES["paka-live-tv"])
        duration_match = pipeline_common.re.search(r"(\d+)\s*min", plain_wikitext(cells[8]) if len(cells) > 8 else "", pipeline_common.re.I)
        programs.append({
            "id": f"paka-live-tv-{number:03d}",
            "series_id": "paka-live-tv",
            "title": f"ぱかライブTV Vol.{number}",
            "date": date,
            "video_id": "",
            "url": "",
            "thumbnail": "",
            "duration": int(duration_match.group(1)) * 60 if duration_match else None,
            "cast_status": "verified",
            "cast": cast,
            "characters": [],
            "sessions": [],
            "summary": plain_wikitext(cells[2]),
            "source_kind": "community_archive",
            "source_url": pipeline_common.PAKALIVE_ARCHIVE_PAGES["paka-live-tv"],
        })
    for cells in wiki_table_rows(main_source, "Abema Stakes episodes"):
        volume = plain_wikitext(cells[0]) if cells else ""
        match = pipeline_common.re.fullmatch(r"(\d+)R", volume, pipeline_common.re.I)
        if not match or len(cells) < 4:
            continue
        number = int(match.group(1))
        date = wiki_archive_date(cells[1])
        cast = historical_cast(cells[3], characters, pipeline_common.PAKALIVE_ARCHIVE_PAGES["paka-live-tv"])
        duration_match = pipeline_common.re.search(r"(\d+)\s*m", plain_wikitext(cells[6]) if len(cells) > 6 else "", pipeline_common.re.I)
        programs.append({
            "id": f"official-special-abema-stakes-{number:02d}",
            "series_id": "official-special",
            "title": f"Abemaステークス 第{number}R",
            "date": date,
            "video_id": "",
            "url": "",
            "thumbnail": "",
            "duration": int(duration_match.group(1)) * 60 if duration_match else None,
            "cast_status": "verified",
            "cast": cast,
            "characters": [],
            "sessions": [],
            "summary": plain_wikitext(cells[2]),
            "source_kind": "community_archive",
            "source_url": pipeline_common.PAKALIVE_ARCHIVE_PAGES["paka-live-tv"],
        })
    dash_source = pipeline_common.fetch_text_url(pipeline_common.PAKALIVE_ARCHIVE_PAGES["paka-live-tv-prime"] + "?action=raw")
    for cells in wiki_table_rows(dash_source, "PakaLive TV Dash Volumes"):
        volume = plain_wikitext(cells[0]) if cells else ""
        if not volume.isdigit() or len(cells) < 6:
            continue
        number = int(volume)
        date = wiki_archive_date(cells[1])
        cast = historical_cast(" ".join(cells[3:5]), characters, pipeline_common.PAKALIVE_ARCHIVE_PAGES["paka-live-tv-prime"])
        guest_text = plain_wikitext(cells[5])
        if guest_text and guest_text.casefold() not in {"n/a", "na", "none", "-", "—"}:
            guest_name = pipeline_common.re.split(r"\s*\(", guest_text, maxsplit=1)[0].strip()
            guest_map = {"Takeshi Itazu": "板津雄志", "Koichi Tsunoda": "角田晃一", "Naohide Fukuhara": "福原直英", "Tomoki Kondo": "近藤智樹", "Keita Matsumoto": "松本圭太", "Asakawa": "浅川"}
            cast.append({
                "name": guest_map.get(guest_name, guest_name),
                "role": pipeline_common.re.search(r"\(([^)]+)\)", guest_text).group(1) if pipeline_common.re.search(r"\(([^)]+)\)", guest_text) else "现实嘉宾",
                "person_type": "external_guest",
                "source_kind": "community_archive",
                "source_url": pipeline_common.PAKALIVE_ARCHIVE_PAGES["paka-live-tv-prime"],
            })
        duration_match = pipeline_common.re.search(r"(\d+)\s*min", plain_wikitext(cells[9]) if len(cells) > 9 else "", pipeline_common.re.I)
        programs.append({
            "id": f"paka-live-tv-prime-{number:03d}",
            "series_id": "paka-live-tv-prime",
            "title": f"ぱかライブTV' #{number}",
            "date": date,
            "video_id": "",
            "url": "",
            "thumbnail": "",
            "duration": int(duration_match.group(1)) * 60 if duration_match else None,
            "cast_status": "verified",
            "cast": cast,
            "characters": [],
            "sessions": [],
            "summary": plain_wikitext(cells[2]),
            "source_kind": "community_archive",
            "source_url": pipeline_common.PAKALIVE_ARCHIVE_PAGES["paka-live-tv-prime"],
        })
    return programs


def official_radio_programs(existing_programs: list[dict[str, pipeline_common.Any]]) -> list[dict[str, pipeline_common.Any]]:
    """Read explicit numbered announcements from a series' broadcaster."""
    from pipelines.shared.news_source_adapters import radio
    from .program_text import parse_intro_cast, parse_program_cast

    series = pipeline_common.read_json(pipeline_common.EVENTS_DIR / "series.json")["series"]
    sources = pipeline_common.read_json(pipeline_common.DATA_DIR / "sources/news/news-sources.json")["sources"]
    source_by_id = {source["id"]: source for source in sources}
    known = {row["id"]: row for row in existing_programs if row.get("date")}
    rows = []
    for programme in series:
        source_id = programme.get("broadcaster_news_source")
        if not source_id:
            continue
        source = source_by_id[source_id]
        articles = radio(pipeline_common.fetch_text_url(source["url"]), source)
        if not articles:
            raise ValueError("Broadcaster index returned no recognizable articles")
        for article in articles:
            if programme["name_ja"] not in article.title:
                continue
            episode = pipeline_common.re.search(r"第\s*(\d+)\s*回", article.title)
            if not episode or int(episode[1]) < 1:
                continue
            series_id = programme["id"]
            number = int(episode[1])
            event_id = f"{series_id}-{number:03d}"
            if event_id in known:
                continue
            date_and_time = pipeline_common.re.search(
                r"(?:(20\d{2})年\s*)?(\d{1,2})月\s*(\d{1,2})日"
                r"(?:\s*[（(][^）)]{1,4}[）)])?\s*(\d{1,2})(?:時|[:：](\d{2}))"
                r"(?=[^。！？]{0,40}(?:放送|お送り))",
                article.body,
            )
            if not date_and_time:
                continue
            year, month, day, hour, minute = date_and_time.groups()
            announced = pipeline_common.dt.date.fromisoformat(article.published)
            try:
                broadcast = pipeline_common.dt.date(int(year) if year else announced.year, int(month), int(day))
                if not year and broadcast < announced and announced.month == 12 and broadcast.month == 1:
                    broadcast = broadcast.replace(year=broadcast.year + 1)
                air_time = pipeline_common.dt.time(int(hour), int(minute or 0))
            except ValueError:
                continue
            if broadcast < announced:
                continue
            cast = parse_program_cast(article.body) or parse_intro_cast(article.body)
            rows.append({
                "id": event_id, "series_id": series_id, "title": f"{programme['name_ja']} 第{number}回",
                "date": broadcast.isoformat(), "start_time": air_time.strftime("%H:%M"),
                "cast": cast, "cast_status": "verified" if cast else "pending",
                "summary": article.body, "source_kind": "official_broadcaster", "source_url": article.url,
            })
            known[event_id] = rows[-1]
    return rows
