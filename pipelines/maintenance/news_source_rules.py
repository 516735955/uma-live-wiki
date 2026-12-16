"""Editorial eligibility and normalization for supplemental news."""

from datetime import date
from html import unescape
import re
import unicodedata
from urllib.parse import parse_qsl, urlencode, urlsplit, urlunsplit


BRAND = re.compile(r'ウマ娘|うまゆる|うまよん|うまむすめし|シンデレラグレイ|ぱかライブ|ぱかチューブ|'
                   r'UMAMUSUME|UMA MUSUME|赛马娘|賽馬娘', re.I)
INTERVIEW = re.compile(r'インタビュー|制作秘話|制作背景|制作事例|対談|座談会|舞台裏|演出に込め|実装と演出|背景美術|'
                       r'できるまで|制作チーム|ディレクターが語る|担当者に.*聞く|スクリプター.*仕事|体験レポート|'
                       r'(?:制作|開発|動画配信).{0,5}事例|イベントリポート|見どころ.{0,5}ダイジェスト|'
                       r'(?:制作担当者|ライブ演出).{0,6}振り返る|'
                       r'(?:ライブ|公演|イベント|取材|現地).{0,5}(?:レポート|リポート)|DAY\s*\d+.{0,5}レポート|'
                       r'スタッフが語る|メイキング|CG制作|CGワーク|(?:制作|開発)の裏側|interview|behind.the.scenes', re.I)
PRODUCTION = re.compile(r'アニメ|楽曲|ライブ|制作|演出|収録|ステージ|サウンド|作品|映像|美術|'
                        r'anime|music|production|recording|performance|concert', re.I)
BOOK_DIGEST = re.compile(r'(?:紙書籍|電子書籍|単行本|コミックス).{0,14}(?:情報|予定|タイトル発売)|刊行.*一覧')

KINDS = (
    ('event', r'公演|舞台挨拶|トークショー|リアルイベント|イベント開催決定|出演のイベント|アリーナツアー|出走者|\b\d+(?:st|nd|rd|th)\s+EVENT|'
              r'World Tour|appearance|concert|lineup|cancell?ed'),
    ('cd', r'主題歌|サウンドトラック|新曲|楽曲|アルバム情報|WINNING LIVE|CD情報|ミュージックビデオ|'
           r'ストリーミング認定|soundtrack|theme song|music video|new songs'),
    ('manga', r'漫画|マンガ|コミック|コミカライズ|単行本|連載|最終巻|ノベライズ|うまむすめし|(?:コラボ|記念)冊子|manga'),
    ('anime', r'アニメ|劇場版|上映|Blu.ray|放送開始|予告映像|キービジュアル|ティザーPV|キャスト公開|'
              r'キャラクターポスター|ノンテロップ|再放送|一挙(?:放送|配信)|anime|trailer|streaming'),
    ('programme', r'オールナイトニッポン|番組|特番|ラジオ|ぱかライブ|生放送|broadcast|livestream'),
    ('exhibit', r'原画展|展示会|企画展|特設ブース|リアル脱出ゲーム|コラボレーションイベント|コラボ.*(?:開催|実施)|エキシビション|exhibition|collaboration event'),
)
RULES = [(key, re.compile(rule, re.I)) for key, rule in KINDS]
SUBSTANTIVE = re.compile(r'発売|発表|決定|出演|追加|延期|中止|公開|放送|配信|開催|開始|'
                         r'解禁|上映|変更|連載|完結|発行|創刊|スタート|実施|受賞|認定|開催|announce|release|cancel|premier|broadcast|'
                         r'launch|perform|showcase|opening|exhibit|coming|latest details|award', re.I)
ROUTINE = re.compile(r'新着グッズ|グッズページ|グッズ情報|通常販売|事後通販|在庫|再入荷|購入特典|受注|'
                     r'不具合|メンテナンス|ガチャ|ログインボーナス|リセマラ|クーポン|'
                     r'maintenance|scout|gacha|merchandise|restock|login bonus|discount', re.I)
TICKETS = re.compile(r'チケット|前売券|抽選|追加席|一般販売|先着|払い戻し|返金|'
                     r'ticket|presale|refund|reimbursement|seat availability', re.I)
IMPORTANT_EVENT = re.compile(r'出演決定|出演者発表|キャスト発表|開催決定|公演中止|開催延期|劇場公開決定|'
                             r'公演.*詳細を発表|出走者.*発表|ラインナップ|lineup|cancell?ed|postponed', re.I)
MAJOR_ANIME = re.compile(r'Blu.ray|シーズン|クール|劇場版|主題歌|メインPV|ティザーPV|新作|最終回|'
                         r'放送開始|配信開始|延期|cast|premiere|season', re.I)
BOILERPLATE = re.compile(r'^(?:株式会社|ゲームの企画・開発|お問い合わせ|会社概要|©|※画像|https?://|'
                         r'このプレスリリース|メディアユーザー登録|メディア関係者|※内容はプレスリリース)')
EPISODE_PREVIEW = re.compile(r'第\s*\d+\s*話|episode\s*\d+', re.I)
PREVIEW_ONLY = re.compile(r'あらすじ|先行カット|WEB予告|synopsis|preview', re.I)
STORE_ONLY = re.compile(r'入場者(?:プレゼント|特典)|店舗特典|封入シリアルコード|物販|一般販売|アイコン配布|'
                        r'カウントダウンイラスト|メディア露出情報|スタンプラリー|LINEスタンプ|対象店|'
                        r'グッズ販売情報|限定ショップ|ポップアップストア|プレゼントキャンペーン|コンセッション|'
                        r'公式X開設|採用セミナー|放送時間変更のお知らせ|'
                        r'WebStore|bonus star piece|racing carnival|transfer requests|champions meeting|'
                        r'legend race|race rally|career scenario|known issues|connection issues|error code|'
                        r'celebration \w+ now|regarding .+ skill|update announcement|the story event|'
                        r'issue with|followers on X|members on the official Discord|(?:周年|holiday|off|割引).*セール|タイアップキャンペーン', re.I)
PLATFORM_LAUNCH = re.compile(r'(?:ゲーム|PC版|簡体字版|繁体字版|Steam|Google Play|App Store|Nintendo Switch|PlayStation).{0,40}'
                              r'(?:正式サービス開始|配信(?:開始|を開始)|リリース決定|発売決定|配信が決定)|'
                              r'(?:download|launch|available on).{0,42}(?:Steam|App Store|Google Play)', re.I)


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


def publication_evidence(row):
    """Use source-specific facts that a campaign headline often omits."""
    title, body = row.title, row.evidence or row.body
    if row.source == 'global-portal':
        if re.search(r'new Career Scenario,.{1,100}has been added|new item.{0,75}unlock previous story events|'
                     r'now possible to redeem Google Play Points for|plans for the English version', body, re.I):
            return 'game'
        if re.search(r'the song .{1,130}has been added to the Uma Jukebox|'
                     r'(?:brand new song|main theme song).{1,230}Concert Theater|'
                     r'obtain the song .{1,90}concert performances', body, re.I):
            return 'cd'
        if 'ADVICE' in title and re.search(r'(?:new )?(?:series of videos|video series)', body, re.I):
            return 'programme'
    if row.source == 'cygames-press' and BRAND.search(title):
        if re.search(r'DLC|ダウンロードコンテンツ', title) and re.search(r'チーム.{1,18}を公開|コラボ.{0,15}収録|配信日.{0,5}決定', body):
            return 'game'
        if re.search(r'DLC.{0,55}の配信を.{0,15}月.{0,5}日.{0,9}予定|新育成シナリオ.{0,72}をリリース', body):
            return 'game'
        if re.search(r'新作アニメ', title) and re.search(r'の配信がスタート', body):
            return 'anime'
        if re.search(r'特撮|エクササイズ動画|記念動画', title) and re.search(r'公開|配信', title):
            return 'programme'
    if row.source == 'cygames-magazine' and BRAND.search(title):
        if re.search(r'インタビュー|こだわったポイント|企画を担当|制作.{0,20}こだわ|Live2Dで制作|マーケティング担当', body):
            return 'behind'
        if re.search(r'試遊ブースを出展', body) and re.search(r'企画展|博物館', title):
            return 'exhibit'
    if row.source == 'anime-season-one' and re.search(r'参戦決定|出演が決定', title) and re.search(r'役の|出演', body):
        return 'programme' if 'Abema' in title else 'event'
    if row.source == 'nippon-broadcast' and BRAND.search(title) and re.search(r'作品.{0,80}おすすめポイント.{0,10}紹介', body):
        return 'programme'
    return None


def classify(row):
    title, body = row.title, row.body
    evidence = row.evidence or body
    if row.reference_only:
        return 'rejected', '索引仅链接至作品资料或商品页面'
    if not row.assigned and not BRAND.search(title):
        return 'rejected', '标题主体没有明确指向赛马娘'
    fact = publication_evidence(row)
    if fact:
        return fact, ''
    if row.source == 'global-portal' and row.body_html:
        if (re.fullmatch(r'(?:An )?Increased Bond Points event is here[!.]?', title, re.I)
                and re.search(r'rewards other than Bond Points will not be increased', evidence, re.I)):
            return 'rejected', '英文服限时亲密度加成，未新增剧情或玩法'
        if re.search(r"Rookie Starter Packs|Uma Outing|Fall G1 Celebration|Dream Team|New title missions|"
                     r"G1 Celebration|Valentine's Day celebration|launch countdown illustrations", title, re.I):
            return 'rejected', '正文仅涉及例行活动、奖励或宣传物料'
        if re.search(r'new beginnings|holiday celebration|anniversary celebration|unity cup', title, re.I) and re.search(
                r'login bonus|halved TP|special holiday Home screen|free.{0,8}scout|double.{0,20}(?:rewards|gains)', evidence, re.I):
            return 'rejected', '正文仅含当期福利、界面装饰或育成加成'
        if title.lower() == 'data update' and re.search(r'issue|fixed|corrected', evidence, re.I):
            return 'rejected', '数据更新仅修正客户端问题'
    if TICKETS.search(title) and not IMPORTANT_EVENT.search(title):
        return 'rejected', '仅票务信息'
    if (PLATFORM_LAUNCH.search(title)
            or re.search(r'メインストーリー.{0,35}(?:開幕|完結|新章)', title)
            or re.search(r'(?:Nintendo Switch|PlayStation|Steam).{0,55}(?:登場|発表)', title, re.I)):
        return 'game', ''
    if re.search(r'ポータル|アプリ|公式サイト|特設サイト', title) and re.search(r'オープン|開設|開場', title):
        if re.search(r'公演|アリーナツアー|\b\d+(?:st|nd|rd|th)\s+EVENT', title, re.I):
            return 'event', ''
    if STORE_ONLY.search(title) and not re.search(r'劇場公開決定|上映決定|初公開|公演中止|ライブ.*開催決定|会場.*出演者.*決定', title):
        return 'rejected', '商品、观众特典或例行更新'
    if EPISODE_PREVIEW.search(title) and PREVIEW_ONLY.search(title) and not re.search(r'最終回|初回放送決定|受賞', title):
        return 'rejected', '单集例行前瞻'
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
    if re.search(r'(?:新[^！。]*|TVCM|特別)\s*[CＣ][MＭ]|新テレビCM', title) and not re.search(r'コラボイベント開催|主題歌|制作秘話', title):
        return 'rejected', '游戏广告'
    if row.assigned:
        if re.search(r'発売延期|発売日変更', title) and re.search(r'Blu-ray|ブルーレイ|収録話|映像特典', title + ' ' + body, re.I):
            return 'anime', ''
        if re.search(r'コラボ(?:動画)?企画|コラボ(?:決定|ビジュアル)', title) and re.search(r'競馬|番組|ドラマ|劇場', title) and re.search(r'放送|テレビ|番組|配信|ドラマ|動画|TVアニメ', title + ' ' + body):
            return 'programme', ''
        if re.search(r'表紙.*巻頭特集', title):
            return 'media', ''
        if re.search(r'(?:挿入歌|主題歌|テーマ曲).{0,55}(?:配信|発売|リリース)', title):
            return 'cd', ''
        if re.search(r'(?:設定画|勝負服ビジュアル|クールイントロダクション).{0,12}(?:公開|解禁)|放送が決定', title):
            return 'anime', ''
        if re.search(r'(?:ED|OP)テーマ|CD収録|リリースイベント', title, re.I):
            return ('event' if 'イベント' in title else 'cd'), ''
        if re.search(r'配信(?:開始|決定)', title) and re.search(r'楽曲|主題歌|歌唱|シングル|挿入歌|各音楽サービス', body):
            return 'cd', ''
        if re.search(r'公演再開|公演に関する重要|レンタル配信', title) and '舞台' in title:
            return 'event', ''
        if re.search(r'キャスト(?:情報|コメント)|キャラクタービジュアル|(?:衣装|幼少期).*設定画|クール.*ビジュアル', title):
            return 'anime', ''
        if re.search(r'ドキュメンタリ\s*ー', title):
            return 'behind', ''
    if INTERVIEW.search(title) and (PRODUCTION.search(title) or PRODUCTION.search(body) or re.search(r'舞台|イベント', title)):
        return 'behind', ''
    if re.search(r'オールナイトニッポン|ぱかライブ|PakaLive|生放送|特別番組', title, re.I) and (
        re.search(r'お届け|登場|詳細|出演|放送|配信|時間変更|休止', title)
    ):
        return 'programme', ''
    if ROUTINE.search(title) and not IMPORTANT_EVENT.search(title) and not MAJOR_ANIME.search(title):
        return 'rejected', '商品或游戏常规动态'
    if re.search(r'(?<![A-Za-z])map(?![A-Za-z])|会場マップ', title, re.I) and re.search(r'更新|update', title, re.I) and not SUBSTANTIVE.search(title):
        return 'rejected', '会场页面局部变更'
    if re.search(r'ファウンディングパートナー|企業協賛|ネーミングライツ|オフィシャルイベントパートナー', title):
        return ('exhibit', '') if re.search(r'特設ブース|ステージイベント|スペシャルステージ|コラボイベント|'
                                            r'ウマ娘.*フォトスポット|ウマ娘.*チェッカーフラッグ', body) \
            else ('review', '合作公告需确认有赛马娘企划内容')
    if re.search(r'原画展|企画展|特設ブース|展示ゾーン|コラボイベント開催|collaboration event', title, re.I) and (
        SUBSTANTIVE.search(title) or re.search(r'展示.*登場', title)
    ):
        return 'exhibit', ''
    if re.search(r'プロモーター.*就任|(?:大賞|(?:game|anime) awards).*(?:受賞|年間)', title, re.I):
        return 'media', ''
    if re.search(r'年間大賞|満足度大賞|寄付', title):
        return 'media', ''
    if re.search(r'主題歌.*アルバム情報', title):
        return 'cd', ''
    if re.search(r'映画化|劇場公開決定|放送決定|新キャラクター.{0,24}(?:情報|キャスト)|(?:放送|配信)情報|最新予告映像|'
                 r'放送スケジュール|放送局.*追加|本編冒頭映像|独占.*(?:配信|レンタル)|先行上映|'
                 r'完成披露プレミア|メインキャスト.*コメント|本人役.*本編.*登場', title) and (
        row.assigned or re.search(r'アニメ|映画|劇場版', title)
    ):
        return 'anime', ''
    for kind, rule in RULES:
        if rule.search(title) and (SUBSTANTIVE.search(title) or kind == 'manga' and BOOK_DIGEST.search(title)):
            return kind, ''
    if row.assigned:
        if re.search(r'応援(?:コメント|メッセージ)', title) and re.search(r'就任|騎手|オーナー', body):
            return 'media', ''
        if 'プロジェクト' in title and re.search(r'ラッピング(?:電車|列車)|企画展', body):
            return 'exhibit', ''
        if re.search(r'POP\s*UP\s*SHOP|ご利用案内|販売|発売決定|入荷|くじ|グッズ|ジャケット|展開図|商品化|'
                     r'予約開始|キャンペーン|先行受付|スポットCM|楽しみ方動画|応援イラスト|カウントダウン動画|'
                     r'公式TikTok開設|第\d+話は.{1,30}放送|コラボ(?:詳細|追加情報)', title, re.I):
            return 'rejected', '例行宣传、零售或观众服务'
        if 'コラボ決定' in title and re.search(r'グッズ|店舗|用品店|入浴|商品|購入|詳細は特設ページ', body):
            return 'rejected', '门店合作或商品促销'
    return 'review', '没有可确认的新闻类型或事实变更'


ORIGINAL_FORMATS = {
    'performance': re.compile(r'(?=.*(?:公演|ライブ|舞台|EVENT|イベント|上映|トークショー|原画展|展示|展覧会|EXHIBITION))'
                              r'(?=.*(?:レポート|リポート|現地取材|現地から|密着|会場の模様))', re.I),
    'interview': re.compile(r'インタビュー|対談|鼎談|座談会|キャストに聞|監督に聞|制作陣に聞'),
    'production': re.compile(r'CG制作|CGワーク|プリビズ|メイキング|(?:制作|開発)の裏側|スタッフが語る|制作秘話|制作事例'),
}


def editorial(row, categories=(), formats=()):
    if categories == ['behind'] and re.search(r'公式(?:ライブ)?レポート(?:が|を)到着|'
                                              r'インタビュー(?:など)?を収録.{0,40}特典', row.title):
        return 'rejected', '转发官方稿或介绍其他出版物，非独立报道'
    if formats:
        if not BRAND.search(row.title) or not any(ORIGINAL_FORMATS[form].search(row.title) for form in formats):
            return 'rejected', '不属于本站收录的原创采访、现场报道或制作专题'
        return 'behind', ''
    kind, reason = classify(row)
    if categories and kind not in ('rejected', 'review') and kind not in categories:
        return 'rejected', '超出该来源的收录类型'
    return kind, reason
