"""Editorial eligibility and normalization for supplemental news."""

from datetime import date
from html import unescape
import re
import unicodedata
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit


BRAND = re.compile(r'ウマ娘|うまゆる|うまよん|うまむすめし|シンデレラグレイ|ぱかライブ|ぱかチューブ|'
                   r'UMAMUSUME|UMA MUSUME|赛马娘|賽馬娘', re.I)
INTERVIEW = re.compile(r'インタビュー|制作秘話|制作背景|対談|舞台裏|演出に込め|実装と演出|背景美術|'
                       r'(?:制作担当者|ライブ演出).{0,6}振り返る|'
                       r'interview|behind.the.scenes', re.I)
PRODUCTION = re.compile(r'アニメ|楽曲|ライブ|制作|演出|収録|ステージ|サウンド|作品|映像|美術|'
                        r'anime|music|production|recording|performance|concert', re.I)
BOOK_DIGEST = re.compile(r'(?:紙書籍|単行本|コミックス).{0,8}(?:情報|予定)|刊行.*一覧')

KINDS = (
    ('event', r'公演中止|イベント中止|開催延期|開催決定|追加公演|出演決定|出演者発表|出走者|公演.*詳細を発表|World Tour|appearance|concert|lineup|cancell?ed'),
    ('cd', r'主題歌|サウンドトラック|新曲|楽曲|WINNING LIVE|CD情報|ミュージックビデオ|soundtrack|theme song|music video|new songs'),
    ('manga', r'漫画|マンガ|コミックス|単行本|連載|最終巻|うまむすめし|manga'),
    ('anime', r'アニメ|劇場版|上映|Blu.ray|放送開始|ティザーPV|配信スタート|配信開始|anime|trailer|streaming'),
    ('programme', r'オールナイトニッポン|番組|ラジオ|ぱかライブ|生放送|broadcast|livestream'),
    ('exhibit', r'原画展|展示会|特設ブース|コラボレーションイベント|コラボ.*(?:開催|実施)|エキシビション|exhibition|collaboration event'),
)
RULES = [(key, re.compile(rule, re.I)) for key, rule in KINDS]
SUBSTANTIVE = re.compile(r'発売|発表|決定|出演|追加|延期|中止|公開|放送|配信|開催|開始|'
                         r'解禁|上映|変更|連載|完結|発行|スタート|実施|announce|release|cancel|premier|broadcast|'
                         r'launch|perform|showcase|opening|exhibit|coming|latest details', re.I)
ROUTINE = re.compile(r'新着グッズ|グッズページ|グッズ情報|通常販売|事後通販|在庫|再入荷|購入特典|受注|'
                     r'不具合|メンテナンス|ガチャ|ログインボーナス|リセマラ|クーポン|'
                     r'maintenance|scout|gacha|merchandise|restock|login bonus|discount', re.I)
TICKETS = re.compile(r'チケット|抽選|追加席|一般販売|先着|払い戻し|返金|'
                     r'ticket|presale|refund|reimbursement|seat availability', re.I)
IMPORTANT_EVENT = re.compile(r'出演決定|出演者発表|キャスト発表|開催決定|公演中止|開催延期|'
                             r'公演.*詳細を発表|出走者.*発表|ラインナップ|lineup|cancell?ed|postponed', re.I)
MAJOR_ANIME = re.compile(r'Blu.ray|シーズン|クール|劇場版|主題歌|メインPV|ティザーPV|新作|最終回|'
                         r'放送開始|配信開始|延期|cast|premiere|season', re.I)
BOILERPLATE = re.compile(r'^(?:株式会社|ゲームの企画・開発|お問い合わせ|会社概要|©|※画像|https?://)')


def clean(value):
    return re.sub(r'\s+', ' ', unescape(str(value or ''))).strip()


def canonical_url(value):
    url = urlsplit(value)
    if url.scheme != 'https' or not url.hostname or url.username or url.password:
        raise ValueError('News source URL must be an ordinary HTTPS address')
    query = sorted((key, item) for key, item in parse_qsl(url.query, keep_blank_values=True)
                   if not key.lower().startswith('utm_') and key.lower() not in {'fbclid', 'gclid', 'msockid'})
    return urlunsplit((url.scheme, url.netloc.lower(), url.path or '/', urlencode(query), url.fragment))


def title_key(title):
    value = unicodedata.normalize('NFKC', clean(title)).casefold()
    value = re.sub(r'[^\w]+', '', value)
    return re.sub(r'^(?:ウマ娘プリティーダービー|umamusumeprettyderby|赛马娘prettyderby)', '', value)


def nearby_day(left, right):
    return abs((date.fromisoformat(left) - date.fromisoformat(right)).days) <= 3


def classify(row):
    title, body = row.title, row.body
    evidence = row.evidence or body
    if not row.assigned and not BRAND.search(title):
        return 'rejected', '标题主体没有明确指向赛马娘'
    if TICKETS.search(title) and not IMPORTANT_EVENT.search(title):
        return 'rejected', '仅票务信息'
    if row.language == 'en' and re.search(r'celebration event|support event|giveaway|regarding player|latest updates|guidelines', title, re.I):
        return 'rejected', '地区服游戏活动、抽奖或常规公告'
    if re.search(r'new\b[^.!?]{0,35}\bsongs\b|\bsongs\b.{0,25}\b(?:coming|added|release)', title, re.I) and re.search('new songs|set list|track list', body, re.I):
        return 'cd', ''
    if row.language == 'en' and re.search(r'\bconcert\b', title, re.I) and re.search(r'performance of the song.{0,90}unveiled', body, re.I):
        return 'cd', ''
    if row.language == 'en' and re.search(r'World Tour', title, re.I) and re.search(r'visas have yet to be approved|final decision on whether', body, re.I):
        return 'event', ''
    if row.language == 'en' and re.search(r'in.game collaboration event|giveaway event', evidence, re.I):
        return 'rejected', '地区服游戏活动或抽奖'
    if re.search(r'新CM|新テレビCM', title) and not re.search(r'コラボイベント開催|主題歌|制作秘話', title):
        return 'rejected', '游戏广告'
    if INTERVIEW.search(title) and (PRODUCTION.search(title) or PRODUCTION.search(body)):
        return 'behind', ''
    if re.search(r'オールナイトニッポン|ぱかライブ|PakaLive|生放送|特別番組', title, re.I) and (
        re.search(r'お届け|登場|詳細|出演|放送|配信|時間変更|休止', title)
    ):
        return 'programme', ''
    if ROUTINE.search(title) and not IMPORTANT_EVENT.search(title) and not MAJOR_ANIME.search(title):
        return 'rejected', '商品或游戏常规动态'
    if re.search(r'第\s*\d+\s*話.*(?:あらすじ|先行カット|WEB予告)', title) and not MAJOR_ANIME.search(title):
        return 'rejected', '单集例行前瞻'
    if re.search(r'(?<![A-Za-z])map(?![A-Za-z])|会場マップ', title, re.I) and re.search(r'更新|update', title, re.I) and not SUBSTANTIVE.search(title):
        return 'rejected', '会场页面局部变更'
    if re.search(r'ファウンディングパートナー|企業協賛|ネーミングライツ|オフィシャルイベントパートナー', title):
        return ('exhibit', '') if re.search(r'特設ブース|ステージイベント|スペシャルステージ|コラボイベント|'
                                            r'ウマ娘.*フォトスポット|ウマ娘.*チェッカーフラッグ', body) \
            else ('review', '合作公告需确认有赛马娘企划内容')
    if re.search(r'原画展|コラボイベント開催|collaboration event', title, re.I) and SUBSTANTIVE.search(title):
        return 'exhibit', ''
    for kind, rule in RULES:
        if rule.search(title) and (SUBSTANTIVE.search(title) or kind == 'manga' and BOOK_DIGEST.search(title)):
            return kind, ''
    return 'review', '没有可确认的新闻类型或事实变更'


def editorial(row, categories=()):
    kind, reason = classify(row)
    if categories and kind not in ('rejected', 'review') and kind not in categories:
        return 'rejected', '超出该来源的收录类型'
    return kind, reason
