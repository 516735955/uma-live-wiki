"""Read farm identities and published visitor projects from the JBBA guide."""
import re
import json
import unicodedata
from io import BytesIO
from datetime import date
import shutil
import subprocess
from urllib.parse import urljoin
from urllib.parse import urlsplit, unquote
from bs4 import BeautifulSoup
from pipelines.racing_pipeline.sources import text
from pipelines.racing_pipeline.sources import pedigree_name
from pipelines.racing_pipeline.transport import fetch

BASE='https://uma-furusato.com/'


def horse_memorial_article(html, url, names):
    """Read a named horse's memorial sentences from a public Gifu newspaper article."""
    source = urlsplit(url)
    if (source.scheme != 'https' or source.netloc != 'www.gifu-np.co.jp'
            or not re.fullmatch(r'/articles/-/\d+', source.path) or source.query or source.fragment):
        raise ValueError('Unsupported horse memorial article URL')
    soup = BeautifulSoup(html, 'lxml')
    article = soup.find('article')
    heading = article.select_one('h1.article-header__ttl') if article else None
    published = article.select_one('time.article-header-info__pubdate') if article else None
    body = article.select_one('.article-body') if article else None
    day = re.fullmatch(r'(\d{4})年(\d{1,2})月(\d{1,2})日(?:\s+\d{1,2}:\d{2})?',
                       text(published))
    if not text(heading) or not day or body is None:
        raise ValueError('Public memorial article title, date or full body is missing')
    published_day = date(*map(int, day.groups()))
    if published_day > date.today(): raise ValueError('Memorial article publication date is in the future')
    if body.select_one('[class*="paywall"], [hidden]') or re.search(
            r'この記事は(?:有料|会員)|続きを読むには|有料会員限定|会員登録すると', text(body)):
        raise ValueError('Memorial article requires restricted access')
    names = list(dict.fromkeys(name for name in names if name and re.search(r'[\u3040-\u30ff]', name)))
    memorial = r'(?:優勝レイ|優勝カップ|蹄鉄|記念碑|銅像|献花台|記念品|遺品)'
    sentences = []; matched_names = []
    for paragraph in body.select('p'):
        for sentence in re.findall(r'[^。！？]+[。！？]?', text(paragraph)):
            sentence = sentence.strip()
            normalized = pedigree_name(sentence)
            matched = next((name for name in names if re.search(
                re.escape(pedigree_name(name)) + r'の[^、。！？]{0,35}' + memorial, normalized)), '')
            if not matched or not re.search(r'展示|飾ら|保存|保管|設置|建立|公開|奉納', sentence): continue
            if sentence not in sentences: sentences.append(sentence)
            if matched not in matched_names: matched_names.append(matched)
    if not sentences: raise ValueError('Registered horse memorial sentences are missing from the article body')
    return {'names': matched_names, 'title': text(heading), 'published': published_day.isoformat(),
            'sentences': sentences, 'source': url}


def retraining_directory(html, url):
    """Discover the named horse and linked volumes in JRA's retraining series."""
    soup = BeautifulSoup(html, 'lxml')
    article = soup.select_one('.article')
    name = re.search(r'元競走馬の(.+?)を馬場馬術用馬に再調教', text(article))
    if urlsplit(url).hostname != 'www.jra.go.jp' or not name:
        raise ValueError('JRA retraining series or named horse is missing')
    volumes = {}
    for anchor in article.select('a[href]'):
        label = re.match(r'vol\.(\d+)\s', text(anchor))
        if not label: continue
        source = urljoin(url, anchor['href'])
        path = re.fullmatch(r'/facilities/bajikouen/pdf/dress(\d+)\.pdf', urlsplit(source).path)
        number = int(label[1])
        if urlsplit(source).hostname != 'www.jra.go.jp' or not path or int(path[1]) != number:
            raise ValueError('JRA retraining volume link conflicts with its label')
        if number in volumes and volumes[number] != source:
            raise ValueError('JRA retraining volume is duplicated')
        volumes[number] = source
    if 1 not in volumes: raise ValueError('JRA retraining first volume is missing')
    return {'name': name[1], 'source': url,
            'volumes': [{'number': number, 'source': source} for number, source in sorted(volumes.items())]}


def retraining_profile(raw, source, name, expected_profile):
    """Match the first article's full birthday and parent pair before reading retirement."""
    from pipelines.racing_pipeline.sources import profile_identity
    raw = unicodedata.normalize('NFKC', raw)
    birthday = re.search(r'(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日生まれ', raw)
    parents = re.search(r'主役は\s*《(.+?)》。\s*父[:：]\s*(.+?)、\s*母[:：]\s*(.+?)という血統', raw)
    published = re.search(r'(\d{4})\.\s*(\d{2})\s*馬術情報', raw)
    retired = re.search(r'(\d+)歳の(春|夏|秋|冬)にレースを引退', raw)
    if not birthday or not parents or not published or not retired:
        raise ValueError('JRA retraining identity, publication or retirement fields are missing')
    profile = {'生年月日': date(*map(int, birthday.groups())).isoformat(), '父': parents[2], '母': parents[3]}
    if not profile_identity(name, expected_profile) or profile_identity(parents[1], profile) != profile_identity(name, expected_profile):
        raise ValueError('JRA retraining name, birthday or parent pair conflicts with the horse')
    month = date(int(published[1]), int(published[2]), 1)
    year = int(birthday[1]) + int(retired[1])
    if not int(birthday[1]) < year <= month.year:
        raise ValueError('JRA retraining retirement year conflicts with its lifetime')
    roles = ['札幌競馬場で誘導馬', 'JRA 馬事公苑に転厩', '担当しているのは北原広之']
    if not all(role in raw for role in roles):
        raise ValueError('JRA retraining career details are missing')
    return {'name': parents[1], 'profile': profile, 'published': month.strftime('%Y-%m'),
            'retired_year': year, 'retired_season': retired[2],
            'sex': 'セン' if re.search(r'日生まれ\s*[(（]\d+歳[)）]\s*セン馬', raw) else '',
            'source': source}


def stallion_coverings(html, url, registered, names):
    """Read covering years and mare counts from the named JBIS stallion record."""
    from pipelines.racing_pipeline.sources import horse_identity
    if urlsplit(url).hostname != 'www.jbis.jp' or horse_identity(url) != registered:
        raise ValueError('JBIS breeding registration conflicts with the prototype')
    soup = BeautifulSoup(html, 'lxml')
    name = text(soup.find('h1'))
    clean = lambda value: re.sub(r'\s+|\([A-Z]{2,3}\)', '', unicodedata.normalize('NFKC', value)).casefold()
    if clean(name) not in {clean(value) for value in names if value}:
        raise ValueError('JBIS breeding name conflicts with the prototype')
    heading = next((h for h in soup.select('h2') if text(h) == 'By Covering Year'), None)
    table = heading.find_next('div', class_='data-7__inner') if heading else None
    rows = table.find_all('div', recursive=False) if table else []
    headers = [text(cell) for cell in rows[0].find_all('div', recursive=False)] if rows else []
    if headers[:3] != ['Year', 'Mares', 'Foals']:
        raise ValueError('JBIS covering-year columns are missing')
    records = []
    for row in rows[1:]:
        cells = [text(cell) for cell in row.find_all('div', recursive=False)]
        if not cells or not re.fullmatch(r'\d{4}', cells[0]): continue
        if len(cells) != len(headers) or not re.fullmatch(r'\d[\d,]*', cells[1]):
            raise ValueError('JBIS covering-year record is incomplete')
        records.append({'year': int(cells[0]), 'mares': int(cells[1].replace(',', ''))})
    if not any(row['mares'] > 0 for row in records) or len({row['year'] for row in records}) != len(records):
        raise ValueError('JBIS dated covering records are missing or duplicated')
    return {'name': name, 'basis': 'covering_year', 'records': sorted(records, key=lambda row: row['year']), 'source': url}


def breeder_portrait(html, url, horse, expected_profile):
    """Match a breeder's own horse portrait using its dated parent pair."""
    from pipelines.racing_pipeline.sources import profile_identity
    soup = BeautifulSoup(html, 'lxml')
    heading = soup.select_one('main h1')
    if pedigree_name(horse['ja']) not in pedigree_name(text(heading)):
        raise ValueError('Breeder portrait heading does not match the horse')
    summary = soup.select_one('main [class*="summary"][class*="_spec"]')
    raw = unicodedata.normalize('NFKC', text(summary))
    birthday = re.search(r'(\d{4})年\s*(\d{1,2})月\s*(\d{1,2})日生', raw)
    parents = re.search(r'父\s*[:：]?\s*(.+?)\s+母\s*[:：]?\s*(.+?)(?=\s+[〈［\[]|$)', raw)
    if not birthday or not parents: raise ValueError('Breeder portrait identity fields are missing')
    profile = {'生年月日': date(*map(int, birthday.groups())).isoformat(), '父': parents[1], '母': parents[2]}
    if not profile_identity(horse['ja'], expected_profile) or profile_identity(horse['ja'], profile) != profile_identity(horse['ja'], expected_profile):
        raise ValueError('Breeder portrait birthday or parent pair conflicts with the horse')
    for figure in soup.select('main figure'):
        image = figure.select_one('img[src]')
        source = urljoin(url, image['src']) if image else ''
        if urlsplit(source).hostname != 'www.northernfarm.jp' or not urlsplit(source).path.endswith('/ph-main.jpg'): continue
        credit = re.sub(r'^photo\s*/\s*', '', text(figure.select_one('em')), flags=re.I)
        return {'name': horse['ja'], 'profile': profile, 'source': url, 'image': source, 'credit': credit}
    raise ValueError('Breeder portrait image is missing')


def retired_horse(html, url, horse, expected_profile):
    """Read a retired horse's dated identity and published death record."""
    from pipelines.racing_pipeline.sources import profile_identity, horse_identity
    soup = BeautifulSoup(html, 'lxml')
    name = text(soup.title).split('|')[0].strip()
    if pedigree_name(name) != pedigree_name(horse['ja']):
        raise ValueError('Retired horse name conflicts with the prototype')
    detail = soup.select_one('.horseDetail')
    if not detail: raise ValueError('Retired horse profile is missing')
    links = {horse_identity(anchor['href']) for anchor in detail.select('.btn_img a[href]') if horse_identity(anchor['href'])}
    registered = horse_identity(horse.get('jbis', ''))
    if not registered or links != {registered}: raise ValueError('Retired horse registration conflicts with the prototype')
    fields = {text(row.find('dt')): text(row.find('dd')) for row in detail.select('dl') if row.find('dt') and row.find('dd')}
    profile = {'生年月日': fields.get('生年月日', ''), '父': fields.get('父', ''), '母': fields.get('母', '')}
    if not profile_identity(name, profile) or profile_identity(name, profile) != profile_identity(horse['ja'], expected_profile):
        raise ValueError('Retired horse birthday or parent pair conflicts with the prototype')
    reported = fields.get('没年月日', '')
    raw = re.sub(r'\s+', '', unicodedata.normalize('NFKC', reported))
    death = ''
    if raw not in ['', '-', '--', '不明', '未詳', '存命']:
        eras = {'R':2019, '令和':2019, 'H':1989, '平成':1989, 'S':1926, '昭和':1926, 'T':1912, '大正':1912, 'M':1868, '明治':1868}
        era_only = re.fullmatch(r'(R|H|S|T|M|令和|平成|昭和|大正|明治)(元|\d{1,2})[年./-]*', raw)
        if re.fullmatch(r'\d{4}年?', raw): death = raw[:4]
        elif era_only:
            era_year = 1 if era_only[2] == '元' else int(era_only[2])
            if era_year < 1: raise ValueError('Retired horse era year is invalid')
            death = str(eras[era_only[1]] + era_year - 1)
        else:
            match = re.fullmatch(r'(?:(R|H|S|T|M|令和|平成|昭和|大正|明治)(元|\d{1,2})|(\d{4}))[年./-](\d{1,2})[月./-](\d{1,2})日?', raw)
            if not match: raise ValueError('Retired horse death date format is unknown')
            era_year = 1 if match[2] == '元' else int(match[2] or '1')
            if era_year < 1: raise ValueError('Retired horse era year is invalid')
            year = int(match[3]) if match[3] else eras[match[1]] + era_year - 1
            death = date(year, int(match[4]), int(match[5])).isoformat()
        if not int(profile_identity(name, profile)[1][:4]) <= int(death[:4]) <= date.today().year:
            raise ValueError('Retired horse death year conflicts with its lifetime')
        if len(death) > 4 and not profile_identity(name, profile)[1] <= death <= date.today().isoformat():
            raise ValueError('Retired horse death day conflicts with its lifetime')
    facilities = []
    for item in detail.select('li'):
        label = text(item.find('em')).rstrip('：:')
        kind = {'繋養先': 'resident', '供養先': 'memorial'}.get(label)
        if not kind: continue
        for anchor in item.select('a[href]'):
            source = urljoin(url, anchor['href'])
            if re.fullmatch(r'https://uma-furusato.com/search_farm/(?:entry-)?\d+\.html', source):
                facilities.append({'name': text(anchor), 'type': kind, 'source': source})
    return {'name': name, 'jbis_id': registered, 'profile': profile, 'death': death, 'reported_death': reported,
            'facilities': facilities, 'source': url}


def station_visit(html, url, *, guide_html=''):
    """Read dated visitor schedules from the facilities' own visitor sections."""
    soup = BeautifulSoup(html, 'lxml')
    fields = {text(row.find('th')): text(row.find('td')) for row in soup.select('tr') if row.find('th') and row.find('td')}
    if url == 'https://www.breeders.co.jp/pages/113/detail=1/b_id=899/r_id=814#block899-814':
        section = soup.select_one('#block899-814')
        body = unicodedata.normalize('NFKC', text(section))
        year = re.search(r'(\d{4})年度は種牡馬見学を実施', body)
        rows = [[unicodedata.normalize('NFKC', text(cell)) for cell in row.find_all(['th', 'td'], recursive=False)]
                for row in section.select('tr')] if section else []
        published = {row[0]: row[1] for row in rows if len(row) == 2}
        seasons = re.findall(r'(\d+)月(\d+)日[~～〜](\d+)月(\d+)日:\s*(水曜日、日曜日以外|金曜日、土曜日、祝日)',
                             published.get('見学期間', ''))
        hours = re.search(r'(\d{1,2}:\d{2})[~～〜](\d{1,2}:\d{2})', published.get('見学時間', ''))
        entry = re.search(r'(\d{1,2}:\d{2})入場開始.*?入場は(\d{1,2}:\d{2})で終了', published.get('見学時間', ''))
        group = re.search(r'団体は(\d+)日前まで', published.get('事前連絡', ''))
        if not year or len(seasons) != 2 or not hours or not entry or not group or not all(
                value in body for value in ['直接訪問可能', '墓参も同条件', 'スタッフの許可', '撮影禁止']):
            raise ValueError('Breeders annual visitor conditions changed or are incomplete')
        year = int(year[1]); dates = [(date(year, int(a), int(b)), date(year, int(c), int(d)), days)
                                     for a, b, c, d, days in seasons]
        if any(end < start for start, end, _ in dates):
            raise ValueError('Breeders visitor season is reversed')
        facts = [['公布期间', dates[0][0].isoformat()+'—'+dates[-1][1].isoformat()]]
        for start, end, days in dates:
            facts.append([f'{start.month}月{start.day}日—{end.month}月{end.day}日',
                          '周三、周日休息' if days == '水曜日、日曜日以外' else '周五、周六及节假日开放'])
        facts.extend([['公布时间', hours[1]+'—'+hours[2]], ['入场时间', entry[1]+'—'+entry[2]],
                      ['预约', '个人无需预约；团体至少提前'+group[1]+'天联系故乡案内所']])
        if guide_html:
            guide = BeautifulSoup(guide_html, 'lxml')
            for month, day, weekday in re.findall(r'(\d+)月(\d+)日\(([月火水木金土日])\)は見学不可',
                                                unicodedata.normalize('NFKC', text(guide))):
                closed = date(year, int(month), int(day))
                if closed.weekday() != '月火水木金土日'.index(weekday):
                    raise ValueError('Breeders temporary closure conflicts with the announced year')
                label = closed.isoformat()+'（周'+dict(zip('月火水木金土日', '一二三四五六日'))[weekday]+'）'
                if ['临时关闭', label] not in facts: facts.append(['临时关闭', label])
        facts.append(['核验日期', date.today().isoformat()])
        return {'name': str(year)+'年种牡马见学与墓参'+('（历史项目）' if dates[-1][1] < date.today() else ''),
                'type': '牧场见学／墓参', 'paragraphs': ['入场后先听取工作人员说明，再按开放路线见学。墓参须先取得工作人员许可，时间与见学相同；禁止拍摄墓碑。'],
                'facts': facts, 'source_label': '运营方 · 年度见学安排', 'url': url,
                'conditions_source': 'https://uma-furusato.com/search_farm/1046.html'}
    if url == 'https://www.yushun-company.com/memorial-hall/':
        content = soup.select_one('.entry-content')
        body = unicodedata.normalize('NFKC', text(content))
        period = re.fullmatch(r'(\d{4})年(\d{1,2})月(\d{1,2})日\([^)]*\)[~～〜](?:同年|(\d{4})年)(\d{1,2})月(\d{1,2})日\([^)]*\)',
                              unicodedata.normalize('NFKC', fields.get('開館期間', '')))
        hours = re.fullmatch(r'午前(\d{1,2})時[~～〜]午後(\d{1,2})時', unicodedata.normalize('NFKC', fields.get('開館時間', '')))
        if not period or not hours or re.sub(r'\s+', '', fields.get('定 休 日', '')) != '毎週木曜日' or not all(
                phrase in body for phrase in ['優駿記念館', 'オグリキャップ', '入場料無料']):
            raise ValueError('Yushun memorial hall identity or published opening conditions changed')
        start = date(*map(int, period.group(1, 2, 3)))
        end = date(int(period[4] or period[1]), int(period[5]), int(period[6]))
        if end < start: raise ValueError('Yushun memorial hall opening period is reversed')
        ended = end < date.today()
        return {'name': str(start.year)+'年优骏纪念馆'+('（历史项目）' if ended else ''), 'type': '纪念设施',
                'paragraphs': ['馆内展出小栗帽的优胜披肩、马服、照片与纪念资料，室外纪念区设有小栗帽等身铜像及名马纪念碑。'],
                'facts': [['公布期间', start.isoformat()+'—'+end.isoformat()],
                          ['公布时间', hours[1]+':00—'+str(int(hours[2])+12)+':00'],
                          ['休馆日', '周四'], ['入场', '免费'], ['开放范围', '纪念馆与室外纪念区'],
                          ['核验日期', date.today().isoformat()]], 'url': url}
    if urlsplit(url).hostname == 'www.matha-farm.com' and unquote(urlsplit(url).path) == '/体験メニュー-1/':
        body = unicodedata.normalize('NFKC', text(soup))
        duration = re.search(r'お世話体験\s*(\d+)分程度', body)
        lunch = re.search(r'(\d{1,2})時[~～〜—-](\d{1,2})時はお昼休み', body)
        if not duration or not lunch or '体験メニュー' not in text(soup.find('h1')) or not all(
                value in body for value in ['要予約', '馬の指定はできません', 'ビジター騎乗', '経験者対象']):
            raise ValueError('Matha visitor experience duration or participation conditions changed')
        return {'name': '牧场参观与体验', 'type': '预约参观／骑乘体验',
                'paragraphs': ['参观日期通过牧场官网的预约入口安排。体验包括刷马、清理马房、牵行散步、喂食和牵马骑乘；照料项目及面向有经验者的骑乘需预约。'],
                'facts': [['预约', '官网预约入口'], ['照料体验', '约'+duration[1]+'分钟，不能指定马匹'],
                          ['午休', lunch[1]+':00—'+lunch[2]+':00'], ['核验日期', date.today().isoformat()]],
                'source_label': '牧场官方体验项目', 'url': url}
    if re.fullmatch(r'https://uma-furusato.com/search_farm/\d+\.html', url) and fields.get('見学期間') == '訪問・見学不可':
        return {'name': '见学安排', 'type': '未开放', 'paragraphs': ['牧场不对外开放见学。'],
                'facts': [], 'source_label': '日本轻种马协会 · 见学资料', 'url': url}
    if url == 'https://uma-furusato.com/search_farm/1127.html':
        hours = unicodedata.normalize('NFKC', fields.get('見学時間', ''))
        memorial = re.search(r'墓参\s*\[夏季・冬季とも\]\s*(\d{1,2}:\d{2})[~～〜—-](\d{1,2}:\d{2})', hours)
        booking = fields.get('事前連絡', '')
        if not memorial or fields.get('見学期間') != '年間見学可能' or '墓参のみの場合は直接訪問可能' not in booking:
            raise ValueError('Meiwa memorial visiting schedule changed')
        return {'name': '名马墓参', 'type': '墓参',
                'paragraphs': ['可前往海塞克与草上飞的墓碑致意。墓参者直接前往墓碑区域，牧场建筑与放牧地不开放。'],
                'facts': [['公布期间', '全年'], ['公布时间', memorial[1]+'—'+memorial[2]], ['预约', '墓参无需预约'],
                          ['开放范围', '墓碑区域'], ['核验日期', date.today().isoformat()]],
                'source_label': '日本轻种马协会 · 墓参资料', 'url': url}
    if url == 'https://uma-furusato.com/search_farm/1372.html':
        hours = unicodedata.normalize('NFKC', fields.get('見学時間', ''))
        period = unicodedata.normalize('NFKC', fields.get('見学期間', ''))
        seasons = re.findall(r'(\d{1,2}/\d{1,2})[~～〜—-](\d{1,2}/\d{1,2})\s+(\d{1,2}:\d{2})[~～〜—-](\d{1,2}:\d{2})', hours)
        closed = re.search(r'休園日\s*(\d{1,2}/\d{1,2})[~～〜—-](\d{1,2}/\d{1,2})', hours)
        if len(seasons) != 2 or not closed or '観光牧場' not in period:
            raise ValueError('Northern Horse Park seasonal visitor schedule changed')
        def month_day(value):
            month, day = map(int, value.split('/'))
            return f'{month}月{day}日'
        facts = [[month_day(start)+'—'+month_day(end), begin+'—'+finish] for start, end, begin, finish in seasons]
        facts.append(['固定休园期', month_day(closed[1])+'—'+month_day(closed[2])])
        sale = re.search(r'(\d{1,2})月(\d{1,2})日\([^)]*\)と(\d{1,2})日\([^)]*\)は「[^」]*ミックスセール(\d{4})」[^。]*休園', period)
        if sale:
            begin = date(int(sale[4]), int(sale[1]), int(sale[2]))
            end = date(int(sale[4]), int(sale[1]), int(sale[3]))
            if end >= date.today(): facts.append(['拍卖临时休园', begin.isoformat()+'—'+end.isoformat()])
        facts.append(['核验日期', date.today().isoformat()])
        return {'name': '园区见学与马术体验', 'type': '观光牧场',
                'paragraphs': ['参观园内的退役马与马主题展示，体验骑乘、马车和小型马表演。拍卖及马拉松活动期间休园。'],
                'facts': facts, 'source_label': '日本轻种马协会 · 园区见学资料', 'url': url}
    if url == 'https://www.versailles-resort.com/visit2':
        body = text(soup)
        hours = re.search(r'(\d{1,2}:\d{2})[〜～—-](\d{1,2}:\d{2})', body)
        if not hours or not re.search(r'見学・来場\s*について', body) or '見学予約不要' not in body or not re.search(r'木曜日が祝日の場合[、,]?\s*翌日休場日', body):
            raise ValueError('Versailles visitor hours or registration conditions changed')
        return {'name': '牧场见学', 'type': '牧场见学', 'paragraphs': ['无需提前预约。到场后先在室外马场旁的商品店登记，再按现场地图参观。'],
                'facts': [['公布时间', hours[1]+'—'+hours[2]], ['休园日', '周四；周四逢节假日时改为次日休园'],
                          ['登记地点', '本场商品店']], 'url': url}
    if url == 'https://uma-furusato.com/search_farm/105319.html':
        period = fields.get('見学期間', '')
        future = re.search(r'(\d{4})年(\d+)月以降', period)
        full = re.search(r'(\d+)月までの見学日', period)
        if not full or not future or '予約枠がすべて埋まり' not in period or '未定' not in period:
            raise ValueError('Northern Lake booking availability changed')
        return {'name': '北方湖牧场见学', 'type': '预约见学',
                'paragraphs': ['截至'+full[1]+'月的见学名额已满，'+future[1]+'年'+future[2]+'月起的安排待公布。'],
                'facts': [['预约状态', '暂停受理'], ['预约渠道', '竞赛马故乡日高案内所，电话申请']], 'url': url}
    if url == 'https://uma-furusato.com/search_farm/1360.html':
        days = re.search(r'(\d+)/(\d+)[～〜—-](\d+)/(\d+)', fields.get('見学期間', ''))
        times = re.findall(r'(\d{1,2}:\d{2})[～〜—-](\d{1,2}:\d{2})', fields.get('見学時間', ''))
        booking = re.search(r'前日の(\d+)時まで', fields.get('事前連絡', ''))
        if not days or len(times) != 2 or not booking: raise ValueError('East Stud visitor schedule changed')
        return {'name': '种牡马见学', 'type': '预约见学', 'paragraphs': ['通过官方X私信、在线表单或指定短信渠道预约，在见学者停车场登记入场。'],
                'facts': [['公布期间', f'{days[1]}月{days[2]}日—{days[3]}月{days[4]}日'], ['公布时间', '—'.join(times[0])],
                          ['入场登记', '—'.join(times[1])], ['预约截止', '前一天'+booking[1]+':00']], 'url': url}
    if url == 'https://www.yushun-company.com/field-trip/':
        if '優駿スタリオン種牡馬見学' not in text(soup.find('h1')):
            raise ValueError('Yushun visitor project heading is missing')
        dates = re.findall(r'(\d{4})年(\d+)月(\d+)日', fields.get('見学期間', ''))
        hours = re.findall(r'午後(\d+)時(\d+)分', fields.get('見学時間', ''))
        if len(dates) != 2 or len(hours) != 2 or '毎週木曜日を除く' not in fields['見学期間'] or '当日午前10時' not in fields.get('申込受付', '') or '午後3時まで' not in fields['申込受付']:
            raise ValueError('Yushun visitor schedule or registration conditions changed')
        begin, end = [date(*map(int, row)).isoformat() for row in dates]
        times = [f'{int(hour) % 12 + 12:02}:{int(minute):02}' for hour, minute in hours]
        return {'name': begin[:4]+'年种牡马见学', 'type': '牧场见学',
                'paragraphs': ['在优骏纪念馆办理当天登记，随工作人员前往厩舍外侧见学。'],
                'facts': [['公布期间', begin+'—'+end+'，周四除外'], ['公布时间', '—'.join(times)],
                          ['当天登记', '优骏纪念馆 10:00—15:00'], ['开放范围', '厩舍外侧']], 'url': url}
    if url == 'https://www.arrowstud.jp/about.html':
        section = next((heading.parent for heading in soup.select('h3') if text(heading) == '見学案内'), None)
        body = text(section)
        days = re.search(r'(\d+)月(\d+)日[～〜—-](\d+)月(\d+)日まで毎日', body)
        hours = re.search(r'(\d{1,2}:\d{2})[～〜—-](\d{1,2}:\d{2})まで', body)
        cutoff = re.search(r'最終受付時間\s*(\d{1,2}:\d{2})', body)
        if not days or not hours or not cutoff or '二十間道路牧場案内所' not in body:
            raise ValueError('Arrow visitor schedule or registration conditions changed')
        return {'name': '种牡马见学', 'type': '牧场见学', 'paragraphs': ['先在二十间道路牧场案内所登记，再前往牧场参加见学。'],
                'facts': [['公布期间', f'{days[1]}月{days[2]}日—{days[3]}月{days[4]}日'],
                          ['公布时间', hours[1]+'—'+hours[2]], ['登记截止', cutoff[1]]], 'url': url}
    raise ValueError('Unsupported official visitor project')


def resort_roster(html, url):
    """Read paired original names from actual resident cards, excluding menu lists."""
    soup = BeautifulSoup(html, 'lxml')
    if not soup.title or '在籍馬' not in text(soup.title): raise ValueError('Resident horse directory is missing')
    horses = []
    for item in soup.select('.wixui-repeater__item'):
        names = [text(part).replace('\u200b', '').strip() for part in item.select('[data-testid="richTextElement"]')]
        image = item.select_one('img[src][alt]')
        if len(names) != 2 or not image or not re.search(r'[\u3040-\u30ff]', names[0]) or not re.fullmatch(r"[A-Za-z .’'-]+", names[1]): continue
        if pedigree_name(re.sub(r'\.(?:jpg|png|webp)$', '', image['alt'], flags=re.I)) != pedigree_name(names[0]): continue
        horses.append({'name': names[0], 'en': names[1], 'image': wix_original_image(image, url)})
    if not horses: raise ValueError('Resident horse cards are missing')
    return {'source': url, 'horses': horses}


def farm_residents(html, url):
    soup = BeautifulSoup(html, 'lxml')
    sections = [heading.parent for heading in soup.select('.farmDetail .section h2') if text(heading) == '繋養馬情報']
    if not sections: raise ValueError('JBBA resident horse section is missing')
    horses = []
    for section in sections:
        for anchor in section.select('a[href]'):
            source = urljoin(url, anchor['href'])
            found = re.fullmatch(r'https://uma-furusato.com/search_horse/(\d{10}|entry-\d+)\.html', source)
            if found:
                horses.append({'name': text(anchor), 'jbis_id': found[1] if found[1].isdigit() else '', 'source': source})
    return {'source': url, 'label': 'JBBA 在籍资料', 'horses': horses}


def wix_original_image(image, url):
    source = urljoin(url, image['src'])
    if urlsplit(source).hostname != 'static.wixstatic.com': raise ValueError('Wix image CDN changed')
    return source.split('/v1/', 1)[0]


def resort_photos(html, url):
    soup = BeautifulSoup(html, 'lxml')
    photos = []
    for image in soup.select('img[src][alt]'):
        label = image['alt']
        category = '场内景观' if '牧場風景' in label else '接待楼' if '受付グッズ棟' in label else ''
        if category: photos.append({'url': wix_original_image(image, url), 'type': category, 'reported_caption': label, 'source': url})
    return photos


def breeders_station_history(html, url):
    """Read the facility's dated introductions, keeping arrivals distinct from stud debuts."""
    if url != 'https://www.breeders.co.jp/pages/28/detail=1/b_id=548/r_id=86#block548-86':
        raise ValueError('Breeders facility history source does not identify the station')
    soup = BeautifulSoup(html, 'lxml')
    section = soup.select_one('#block548-86')
    title = section.select_one('.record-title') if section else None
    if farm_name(text(title)).replace('・', '') != 'ブリーダーズスタリオンステーション':
        raise ValueError('Breeders facility history heading is missing')
    heading = next((h for h in section.select('.text-title')
                    if re.fullmatch(r'ブリーダーズスタリオンに導入された種牡馬[（(]過去\d+年[）)]',
                                    unicodedata.normalize('NFKC', text(h)))), None)
    table = heading.find_next('table') if heading else None
    if not table or section not in table.parents:
        raise ValueError('Breeders dated stallion introduction table is missing')
    entries = []; year = None
    for row in table.select('tr'):
        cells = [text(cell) for cell in row.find_all(['th', 'td'], recursive=False)]
        if len(cells) != 3: raise ValueError('Breeders introduction row has changed')
        if cells[0]:
            found = re.fullmatch(r'(\d{4})年?', unicodedata.normalize('NFKC', cells[0]))
            if not found: raise ValueError('Breeders introduction year is missing')
            year = int(found[1])
        if not year or cells[1] not in ['新種牡馬', '新入厩馬'] or not cells[2]:
            raise ValueError('Breeders introduction date or category is missing')
        for name in cells[2].split('、'):
            if not name.strip(): raise ValueError('Breeders introduced stallion name is missing')
            entries.append({'name': name.strip(), 'year': year,
                            'type': 'stud_debut' if cells[1] == '新種牡馬' else 'arrival'})
    if not entries: raise ValueError('Breeders introduction table is empty')
    return {'name': text(title), 'source': url, 'entries': entries}


def jrha_station(html, url):
    """Read the selected stud's annual roster without absorbing the site navigation."""
    soup = BeautifulSoup(html, 'lxml')
    title = text(soup.title)
    year = re.search(r'Stallions in Japan\s*(\d{4})', title)
    name = title.split('|', 1)[0].strip()
    rows = soup.select('.horsetab ul.namelist > li > a[href]')
    if not year or not name or not rows: raise ValueError('JRHA selected stud roster is missing')
    horses = []
    for anchor in rows:
        station = anchor.select_one('span')
        if not station or farm_name(text(station).strip('()（）')).replace('・','') != farm_name(name).replace('・',''):
            raise ValueError('JRHA roster includes another facility')
        paragraph = anchor.find('p')
        horse_name = next(paragraph.stripped_strings, '') if paragraph else ''
        source = urljoin(url, anchor['href'])
        if not horse_name or urlsplit(source).hostname != 'www.jrha.or.jp' or urlsplit(source).path != '/stallion/horse/':
            raise ValueError('JRHA horse profile link is missing')
        horses.append({'name': horse_name, 'source': source})
    return {'name': name, 'year': int(year[1]), 'source': url, 'horses': horses}


def jrha_horse_document(html, url):
    soup = BeautifulSoup(html, 'lxml')
    links = {urljoin(url, anchor['href']) for anchor in soup.select('a[href]')
             if re.search(r'/stallion_\d{4}/pdf/black/[^/]+\.pdf(?:\?|$)', anchor['href'])}
    if len(links) != 1: raise ValueError('JRHA horse identity document is missing or ambiguous')
    return next(iter(links))


def jrha_pdf_header(payload):
    if shutil.which('pdftotext'):
        result = subprocess.run(['pdftotext', '-f', '1', '-l', '1', '-raw', '-', '-'], input=payload, capture_output=True, check=True)
        content = result.stdout.decode('utf-8')
    else:
        from pypdf import PdfReader
        page = PdfReader(BytesIO(payload)).pages[0]
        parts = []
        def header_text(value, cm, tm, *_):
            x = tm[4] * cm[0] + tm[5] * cm[2] + cm[4]
            y = tm[4] * cm[1] + tm[5] * cm[3] + cm[5]
            if float(page.cropbox.left) <= x < float(page.cropbox.right) and float(page.cropbox.top) - 55 < y < float(page.cropbox.top):
                parts.append(value)
        page.extract_text(visitor_text=header_text)
        content = ''.join(parts)
    # Cropped JRHA PDFs retain hidden text for other horses below this header.
    return [line.strip().rstrip('/／ ') for line in content.splitlines() if line.strip()][:3]


def jrha_horse_identity(lines, url, horse, station):
    head = '\n'.join(lines)
    born = re.search(r'(\d{4})(?:年生|生年)', head)
    location = re.search(r'繋養場所[：:]\s*([^\n]+)', head)
    if not born: raise ValueError('JRHA horse birth year is missing')
    if not location or farm_name(location[1]).replace('・','') != farm_name(station).replace('・',''):
        raise ValueError('JRHA horse document does not match the selected facility')
    japanese = re.split(r'[A-Za-z]', lines[0], maxsplit=1)[0].strip() if lines else ''
    if not japanese or pedigree_name(japanese) != pedigree_name(horse.get('ja')) or int(born[1]) != int(horse.get('born') or 0):
        raise ValueError('JRHA horse name or birth year conflicts with the prototype')
    english = re.search(r'[A-Za-z][A-Za-z0-9 .\x27’-]*[（(](?:JPN|USA|GB|IRE|FR|CAN|AUS|NZ)[）)]', lines[0])
    english = english[0] if english else ''
    if horse.get('en') and pedigree_name(english) != pedigree_name(horse['en']):
        raise ValueError('JRHA horse English identity conflicts with the prototype')
    return {'name': japanese, 'en': english, 'born': int(born[1]), 'station': location[1], 'source': url}


def japanese_calendar_day(value):
    found = re.search(r'(令和|平成|昭和|大正|明治)?(元|\d+)年\s*(\d+)月\s*(\d+)日', unicodedata.normalize('NFKC', value))
    if not found: return ''
    year = 1 if found[2] == '元' else int(found[2])
    year += {'令和': 2018, '平成': 1988, '昭和': 1925, '大正': 1911, '明治': 1867}.get(found[1], 0)
    return date(year, int(found[3]), int(found[4])).isoformat()


def aeru_retirement_notice(html, url, horse):
    soup = BeautifulSoup(html, 'lxml')
    heading = text(soup.find('h1')); content = soup.select_one('article .entry-content')
    name = horse['ja']
    if not re.match(re.escape(name) + r'(?:逝去|死亡)', heading) or content is None:
        raise ValueError('AERU notice does not identify the expected horse')
    body = text(content)
    event = re.search(re.escape(name) + r'が[、,\s]*([^。]+?(?:永眠|死亡))', body)
    day = japanese_calendar_day(event[1]) if event else ''
    if not day or int(day[:4]) < int(horse.get('born') or 0):
        raise ValueError('AERU actual death date is missing or invalid')
    result = {'name': name, 'death': day, 'source': url}
    memorial = re.search(r'設置期間は[、,\s]*([^。]+?)まで', body)
    end_date = japanese_calendar_day(memorial[1]) if memorial else ''
    if end_date and '献花台' in body and '再現厩舎内' in body:
        result['memorial'] = {'end_date': end_date, 'place': '复原厩舍内',
                              'type': '献花台', 'source': url}
    return result

def farm_name(value):
    value=unicodedata.normalize('NFKC',str(value or ''))
    value=re.sub(r'^(?:\(有\)|\(株\)|有限会社|株式会社)\s*','',value)
    return re.sub(r'\s+','',value).replace('フアーム','ファーム').replace('スタツド','スタッド')

def read_farm(name,url):
    name=farm_name(name)
    if not re.fullmatch(r'https://uma-furusato.com/search_farm/(?:entry-)?\d+\.html',url):
        raise ValueError('Farm guide URL must identify a specific facility')
    soup=BeautifulSoup(fetch(url),'html.parser')
    fields={}
    for row in soup.select('tr'):
        th=row.find('th',recursive=False);td=row.find('td',recursive=False)
        if th and td and text(th) in ['所在地','見学期間','見学時間','事前連絡','見学資格','注意事項']:
            fields[text(th)]=text(td)
    if not fields.get('所在地'):raise ValueError('Farm guide address missing')
    notes=next((row for row in soup.select('tr') if row.find('th') and text(row.find('th'))=='注意事項'),None)
    official=next((urljoin(url,a['href']) for a in notes.select('a[href]') if re.match(r'^https?://',a['href']) and not any(host in a['href'] for host in ['uma-furusato.com','google.','maps.'])), '') if notes else ''
    return {'name':name,'source':url,'fields':fields,'official':official}


def club_logo(html, url, selector, required_title, publisher=''):
    """Read the named official header logo without recreating its artwork."""
    soup = BeautifulSoup(html, 'html.parser')
    matches = soup.select(selector)
    if len(matches) != 1:
        raise ValueError('Official club logo is missing or ambiguous')
    logo = matches[0]
    normalize = lambda value: re.sub(r'\s+', ' ', unicodedata.normalize('NFKC', str(value or ''))).strip().casefold()
    if logo.name == 'script' and logo.get('type') == 'application/ld+json':
        application = json.loads(logo.string or logo.get_text())
        if isinstance(application, dict) and application.get('@type') == 'ProfilePage':
            entity = application.get('mainEntity', {})
            if not isinstance(entity, dict):
                raise ValueError('Official profile identity is missing')
            image = entity.get('image', {})
            if (not publisher or entity.get('url') != publisher
                    or normalize(required_title) not in normalize(entity.get('name', ''))
                    or not isinstance(image, dict) or not str(image.get('url', '')).startswith('https://')):
                raise ValueError('Official profile name, publisher or image changed')
            return {'url': image['url'], 'reported_title': entity['name']}
        if (not isinstance(application, dict) or application.get('@type') != 'SoftwareApplication' or not publisher
                or not isinstance(application.get('author'), dict)
                or application.get('author', {}).get('url') != publisher
                or not isinstance(application.get('image'), str)
                or normalize(required_title) not in normalize(application.get('name', ''))
                or not application.get('image', '').startswith('https://')):
            raise ValueError('Official application name, publisher or icon changed')
        return {'url': application['image'], 'reported_title': application['name']}
    title = text(logo.find('title')) if logo.name == 'svg' else logo.get('alt', '')
    if normalize(required_title) not in normalize(title):
        raise ValueError('Official club logo title changed')
    if logo.name == 'img' and logo.get('src'):
        return {'url': urljoin(url, logo['src']), 'reported_title': title}
    if logo.name != 'svg' or not logo.get('viewbox') or not logo.find('path') or logo.find(['script', 'foreignobject']):
        raise ValueError('Official club logo is not a standalone SVG')
    svg = str(logo).replace('viewbox=', 'viewBox=').replace('preserveaspectratio=', 'preserveAspectRatio=')
    return {'svg': svg + '\n', 'reported_title': title}


def local_history_farm_photo(payload, url, name):
    """Extract the photograph immediately above the named caption in the local history."""
    from xml.etree import ElementTree
    from pypdf import PdfReader
    from pipelines.racing_pipeline.race_terms import pdf_text
    if url != 'https://www.ktr.mlit.go.jp/ktr_content/content/000831403.pdf' or farm_name(name) != '千明牧場':
        raise ValueError('Local history does not identify the expected farm')
    if not shutil.which('pdftotext'):
        raise ValueError('Reading the local history photograph requires pdftotext')
    page_number = 78
    prose = pdf_text(payload, page_number)
    if not all(part in prose for part in ['【千明牧場】', '片品村東小川地区', '2022/05/24']):
        raise ValueError('Local history farm section, location or edition is missing')
    result = subprocess.run(['pdftotext', '-f', str(page_number), '-l', str(page_number), '-bbox', '-', '-'],
                            input=payload, capture_output=True, check=True)
    document = ElementTree.fromstring(result.stdout)
    captions = [word for word in document.iter() if (word.text or '').startswith('千明牧場の現在のよ')]
    if len(captions) != 1: raise ValueError('Local history farm photograph caption is ambiguous')
    caption = captions[0]; x = float(caption.attrib['xMin']); y = float(caption.attrib['yMin'])
    page = PdfReader(BytesIO(payload)).pages[page_number-1]
    height = float(page.mediabox.height); candidates = set()
    def image_position(operator, arguments, matrix, text_matrix):
        if operator != b'Do' or not arguments: return
        resource = page['/Resources'].get('/XObject', {}).get(arguments[0])
        if not resource or resource.get_object().get('/Subtype') != '/Image': return
        width, rotate_x, rotate_y, image_height, left, bottom = matrix
        if rotate_x or rotate_y or width < 50 or image_height < 40: return
        gap = y-(height-bottom)
        if left <= x <= left+width and 0 <= gap <= 24: candidates.add(arguments[0])
    page.extract_text(visitor_operand_before=image_position)
    if len(candidates) != 1: raise ValueError('Local history caption has no unique adjoining photograph')
    image = page.images[next(iter(candidates))]
    if not image.name.lower().endswith(('.jpg', '.jpeg')):
        raise ValueError('Local history photograph is not a JPEG original')
    return {'type': '群马片品场区', 'reported_caption': '千明牧場の現在のようす（片品村東小川地区）',
            'context_year': '', 'credit': '国土交通省关东地方整备局 · 2022年地方教材',
            'source': url+'#page='+str(page_number)}, image.data


def farm_photos(html,url,name):
    soup=BeautifulSoup(html,'html.parser')
    if url == 'https://ryoso-b.jp/horse-history/volume2/':
        if farm_name(name) != '下総御料牧場':raise ValueError('Local history farm identity changed')
        captions={
            '下総御料牧場で使われていた大型農耕機具':('牧场使用的大型农具','宫内省御料牧场收藏'),
            '下総御料牧場のせり風景':('牧场拍卖现场','御料牧场收藏'),
            '下総御料牧場での発馬機練習':('牧场起跑闸训练','两总马匹农业协同组合资料')}
        photos=[];seen=set()
        for group in soup.select('.c-group-feature'):
            caption=text(group.select_one('h3'))
            if caption not in captions:continue
            images=group.select('figure img[src]')
            if len(images)!=1:continue
            asset=urljoin(url,images[0]['src']);parsed=urlsplit(asset)
            if (parsed.scheme!='https' or parsed.netloc!='ryoso-b.jp'
                    or not re.fullmatch(r'/wp-content/uploads/\d{4}/\d{2}/[^/]+\.(?:jpg|png)',parsed.path,re.I)
                    or asset in seen):continue
            seen.add(asset)
            label,credit=captions[caption]
            photos.append({'url':asset,'type':label,'reported_caption':caption,'context_year':'','credit':credit,'source':url})
        if not photos:raise ValueError('Captioned historical farm photographs are missing')
        return photos
    if url == 'https://www.cosmoviewfarm.com/blank-5':
        if farm_name(name) != 'コスモヴューファーム' or text(soup.title) != 'コスモヴューファーム牧場紹介':
            raise ValueError('Cosmo View farm identity changed')
        from urllib.parse import parse_qs
        model=json.loads(text(soup.select_one('#wix-viewer-model')))
        pages=[page for page in model.get('siteFeaturesConfigs',{}).get('router',{}).get('pagesMap',{}).values()
               if page.get('pageUriSEO')=='blank-5' and page.get('title')=='牧場紹介']
        if len(pages)!=1:raise ValueError('Official farm page registration is missing')
        filename=pages[0]['pageJsonFileName']+'.json'
        published=set()
        for link in soup.select('link[href]'):
            parsed=urlsplit(link['href']);query=parse_qs(parsed.query)
            if (parsed.hostname=='siteassets.parastorage.com' and parsed.path=='/pages/pages/thunderbolt'
                    and query.get('pageId')==[filename] and query.get('module')==['thunderbolt-features']
                    and query.get('externalBaseUrl')==['https://www.cosmoviewfarm.com']):published.add(link['href'])
        if len(published)!=1:raise ValueError('Published farm gallery link is missing or ambiguous')
        gallery=json.loads(fetch(next(iter(published)),html_required=False))
        groups=gallery.get('props',{}).get('tpa',{}).get('tpaGalleriesImageItems',{})
        labels={'新事務所':'主场事务所外观','エルフ正門':'埃尔夫分场正门','角馬場.1':'场内围栏与训练场'}
        photos=[];seen=set()
        for image in [image for group in groups.values() for image in group]:
            caption=image.get('title','');asset=image.get('uri','')
            if (caption not in labels or image.get('metaData',{}).get('isHidden')
                    or not re.fullmatch(r'[^/?#]+\.(?:jpg|png)',asset,re.I) or asset in seen):continue
            seen.add(asset)
            photos.append({'url':'https://static.wixstatic.com/media/'+asset,'type':labels[caption],
                           'reported_caption':caption,'source':url,'context_year':''})
        if not photos:raise ValueError('Cosmo View facility photographs are missing')
        return photos
    if url == 'https://www.loveuma.jp/post/nld_221227':
        expected = '波乱万丈の2022年❗️ノーザンレイクニュース📰ベスト10を一挙にご紹介✨'
        if farm_name(name).removeprefix('合同会社') != 'ノーザンレイク' or text(soup.title) != expected:
            raise ValueError('Northern Lake diary does not identify the expected facility')
        captions = [p for p in soup.select('article p') if text(p) == '6月22日、念願の看板を設置']
        if len(captions) != 1 or not re.search(r'文[:：]\s*佐々木\s*祥恵', text(soup)):
            raise ValueError('Northern Lake diary sign caption or attribution is missing')
        image = captions[0].find_previous('wow-image')
        try: info = json.loads(image.get('data-image-info', '')) if image else {}
        except (TypeError, ValueError): info = {}
        filename = info.get('imageData', {}).get('uri', '')
        img = image.select_one('img[src]') if image else None
        source = urlsplit(img['src']) if img else None
        if not re.fullmatch(r'[a-f\d]{6}_[a-f\d]{32}~mv2\.(?:jpg|png)', filename) or not source or source.hostname != 'static.wixstatic.com' or not source.path.startswith('/media/'+filename+'/'):
            raise ValueError('Northern Lake diary sign image is missing or conflicts with its original')
        return [{'url': 'https://static.wixstatic.com/media/'+filename, 'type': '入口标牌（2022年）',
                 'reported_caption': text(captions[0]), 'source': url, 'context_year': '',
                 'credit': 'Loveuma.《北方湖日记》'}]
    if url == 'https://www.breeders.co.jp/pages/28/detail=1/b_id=548/r_id=86#block548-86':
        section = soup.select_one('#block548-86')
        heading = section.select_one('.record-title') if section else None
        expected = 'ブリーダーズスタリオンステーション'
        if farm_name(name).replace('・', '') != expected: return []
        if farm_name(text(heading)).replace('・', '') != expected:
            raise ValueError('Breeders Stallion Station facility section is missing')
        photos = {}
        scenes = {'/files/libs/752/20210910092927255.JPG': '厩舍外观',
                  '/files/libs/790/20210917153910131.JPG': '入口与通道'}
        for anchor in section.select('.photo-swipe-box a.media-link[href]'):
            if not anchor.select_one('img'): continue
            original = urljoin(url, anchor['href'])
            location = urlsplit(original)
            if location.hostname != 'www.breeders.co.jp' or not re.fullmatch(
                    r'/files/libs/\d+/[^/]+\.(?:jpe?g|png|webp)', location.path, re.I): continue
            photos[original] = {'url': original, 'type': scenes.get(location.path, '设施景观'), 'reported_caption': '',
                               'source': url, 'context_year': ''}
        if not photos: raise ValueError('Breeders Stallion Station facility photographs are missing')
        return list(photos.values())
    if farm_name(name) not in farm_name(text(soup)):return []
    if url == 'https://z-stable.com/':
        if farm_name(name) != '橋本牧場' or text(soup.title) != 'Z-STABLE|橋本牧場 北海道勇払郡安平町':
            raise ValueError('Hayakita Hashimoto Farm website identity changed')
        if not re.search(r'北海道勇払郡安平町早来守田\s*[6６][3３]', text(soup)):
            raise ValueError('Hayakita Hashimoto Farm address is missing')
        scenes = {'/img/top/top_gallery3.jpg': 'Z-STABLE场区与训练跑道',
                  '/img/top/top_gallery5.jpg': 'Z-STABLE放牧围栏'}
        photos = {}
        for image in soup.select('img[src][alt="風景"]'):
            original = urlsplit(urljoin(url, image['src']))
            if original.hostname != 'z-stable.com' or original.path not in scenes: continue
            source = original._replace(query='', fragment='').geturl()
            photos[source] = {'url': source, 'type': scenes[original.path], 'reported_caption': image['alt'],
                              'source': url, 'context_year': ''}
        if len(photos) != len(scenes): raise ValueError('Hayakita Hashimoto Farm scenery photographs are missing')
        return list(photos.values())
    if url == 'https://shimizubokujooo1.my.canva.site/':
        if farm_name(name) != '清水牧場' or text(soup.title) != '有限会社 清水牧場':
            raise ValueError('Shimizu Farm official website identity changed')
        scenes = {'images/a4be2ca3a4e8464a35510dc6147647f6.jpg': '放牧地',
                  'images/9172da67291e9ad060621f102c46c1c7.jpg': '厩舍外观'}
        photos = {image['src']: {'url': urljoin(url, image['src']), 'type': scenes[image['src']],
                  'reported_caption': '', 'source': url, 'context_year': ''}
                  for image in soup.select('img[src]') if image['src'] in scenes}
        if len(photos) != len(scenes): raise ValueError('Shimizu Farm scenery photographs are missing')
        return list(photos.values())
    if url == 'https://uma-furusato.com/column/entry-67100.html':
        if farm_name(name) != '伏木田牧場' or not soup.title or not text(soup.title).startswith('ファインモーションを訪ねて～伏木田牧場 |'):
            raise ValueError('Fushikida Farm report identity changed')
        label = '日高地方にも、もう間もなく冬の便りが届く'
        captions = [node for node in soup.select('.imageList .caption') if text(node) == label]
        container = captions[0].find_parent('li') if len(captions) == 1 else None
        anchor = container.select_one('a[href]') if container else None
        original = urljoin(url, anchor['href']) if anchor and anchor.select_one('img') else ''
        if original != 'https://uma-furusato.com/archives/011/202511/copy_5l-e422a3020a585596c0c00b6ea885ca953c5c2ceabae0066a44d99c8171f7f3c8.jpg':
            raise ValueError('Fushikida Farm pasture photograph is missing')
        return [{'url': original, 'type': '秋季放牧地', 'reported_caption': label, 'source': url, 'context_year': ''}]
    wix_guides = {
        'https://www.bigredfarm.jp/blank-301': ('ビッグレッドファーム', '一般見学のご案内 | ビッグレッドファーム',
            '_MG_3312.JPG', '/media/7fda23_8d684c05c0db4b8db83763abab1d87f3~mv2.jpg', '牧场入口与设施'),
        'https://gattyadatteva.wixsite.com/akitabokujo': ('秋田牧場', '馬、秋田牧場、サラブレッド、生産 | (有)秋田牧場 公式サイト | 新冠町',
            '10777.jpg', '/media/bd4c4f_aa3826f72a004c4290dcec10e43a4c78~mv2.jpg', '官网形象图')}
    if url in wix_guides:
        expected, title, filename, scene, label = wix_guides[url]
        if farm_name(name) != expected or text(soup.title) != title:
            raise ValueError('Official farm website identity changed')
        photos = {}
        for image in soup.select('img[src][alt]'):
            if image['alt'] != filename: continue
            source = urlsplit(urljoin(url, image['src']))
            if source.hostname != 'static.wixstatic.com' or source.path.split('/v1/')[0] != scene: continue
            original = 'https://static.wixstatic.com'+scene
            photos[original] = {'url': original, 'type': label, 'reported_caption': '',
                               'source': url, 'context_year': ''}
        if len(photos) != 1: raise ValueError('Official farm scene photograph is missing')
        return list(photos.values())
    if url == 'https://watanabeuma.jp/':
        from urllib.parse import quote
        if farm_name(name) != '渡辺牧場' or text(soup.title) != '浦河　渡辺牧場':
            raise ValueError('Watanabe Farm official website identity changed')
        scene = '/img/mov_0519_000000正方形近く加工.jpg'
        photos = []
        for image in soup.select('img[src]'):
            original = urlsplit(urljoin(url, image['src']))
            if original.hostname != 'watanabeuma.jp' or unquote(original.path) != scene: continue
            photos.append({'url': 'https://watanabeuma.jp'+quote(scene), 'type': '放牧地',
                           'reported_caption': '', 'source': url, 'context_year': ''})
        if len(photos) != 1: raise ValueError('Watanabe Farm pasture photograph is missing or duplicated')
        return photos
    if url == 'https://www.koiwai.co.jp/history':
        if farm_name(name) != '小岩井農場' or not soup.title or text(soup.title) != '小岩井農場の歴史｜小岩井農牧株式会社':
            raise ValueError('Koiwai official history identity changed')
        photos = [image for image in soup.select('.p-top__wrap > img[src]')
                  if urljoin(url, image['src']) == 'https://www.koiwai.co.jp/wp-content/themes/koiwai_official/assets/img/history/history_top.png']
        if len(photos) != 1: raise ValueError('Koiwai historical farm photograph is missing or duplicated')
        return [{'url': urljoin(url, photos[0]['src']), 'type': '历史牧场景观',
                 'reported_caption': '', 'source': url, 'context_year': ''}]
    if url in ['http://www.eaststud.com/', 'https://www.eaststud.com/']:
        if farm_name(name) != 'イーストスタッド' or not soup.title or '株式会社ジャパンレースホースエージェンシー' not in text(soup.title):
            raise ValueError('East Stud official facility identity changed')
        scenes = {'2022slide_10.jpg': '厩舍外观', '2022slide_07.jpg': '放牧地与厩舍'}
        photos = []
        for image in soup.select('.slider > div > img[src]'):
            original = urljoin(url, image['src'])
            path = urlsplit(original).path
            filename = path.rsplit('/', 1)[-1]
            if (urlsplit(original).hostname != 'www.eaststud.com' or filename not in scenes
                    or path != '/wp/wp-content/uploads/2022/03/'+filename): continue
            photos.append({'url': original, 'type': scenes[filename], 'reported_caption': '',
                           'source': url, 'context_year': ''})
        if len(photos) != 2 or len({photo['url'] for photo in photos}) != 2:
            raise ValueError('East Stud facility scenery photographs are missing or duplicated')
        return photos
    if url == 'https://www.yushun-company.com/company/':
        heading = next((entry for entry in soup.select('.entry-content h2')
                        if farm_name(text(entry)) == farm_name(name)+'概要'), None)
        photos = []
        for sibling in heading.find_next_siblings() if heading else []:
            if sibling.name in ['h1', 'h2']: break
            if sibling.name != 'img': continue
            original = urljoin(url, sibling.get('src', ''))
            if urlsplit(original).hostname != 'www.yushun-company.com' or not re.search(
                    r'/wp-content/uploads/[^?#]+\.(?:jpe?g|png|webp)$', urlsplit(original).path, re.I):
                continue
            photos.append({'url': original, 'type': '设施景观', 'reported_caption': text(heading),
                           'source': url, 'context_year': ''})
        if not photos: raise ValueError('Named Yushun facility photograph is missing')
        return list({photo['url']: photo for photo in photos}.values())
    if url == 'https://shadai-ss.com/aboutus/':
        photos = []
        for heading in soup.select('h4.ttl'):
            if farm_name(text(heading)) != farm_name(name): continue
            block = heading.find_parent(class_='outer')
            image = block.select_one('.photo img') if block else None
            original = urljoin(url, image.get('data-src') or image.get('src', '')) if image else ''
            if urlsplit(original).hostname == 'shadai-ss.com' and re.search(r'\.(?:jpg|jpeg|png|webp)$', urlsplit(original).path, re.I):
                photos.append({'url': original, 'type': '设施景观', 'reported_caption': text(heading), 'source': url, 'context_year': ''})
        if not photos: raise ValueError('Named Shadai facility photograph is missing')
        return list({photo['url']: photo for photo in photos}.values())
    if url == 'https://www.northern-horsepark.jp/':
        captions = {'きゅう舎': '厩舍', 'ガーデン': '花园'}
        photos = [{'url': urljoin(url, image['src']), 'type': captions[image['alt']],
                   'reported_caption': image['alt'], 'source': url, 'context_year': ''}
                  for image in soup.select('.contents .mod-panel-img img[src][alt]') if image['alt'] in captions
                  and urlsplit(urljoin(url, image['src'])).hostname == 'www.northern-horsepark.jp']
        if not photos: raise ValueError('Northern Horse Park labeled facility photographs are missing')
        return photos
    if url == 'https://shimokobe.info/contents/bokujo_annai/index.html':
        scenery = {'img/b2.jpg': '入口', 'img/b1.JPG': '放牧地', 'img/b3.jpg': '场内景观'}
        photos = [{'url': urljoin(url, image['src']), 'type': scenery[image['src']], 'source': url,
                   'reported_caption': '', 'context_year': ''}
                  for image in soup.select('img[src]') if image['src'] in scenery]
        if not photos: raise ValueError('Shimokobe facility scenery images are missing')
        return photos
    context=next((match for heading in soup.select('h1') if (match:=re.match(r'(\d{4})年\d+月\d+日',text(heading)))),None) if urlsplit(url).path.startswith('/winner_info/') else None
    categories=[(r'看板','牧场标志'),(r'入口|ゲート|正門|門扉','入口'),(r'放牧地','放牧地'),
                (r'厩舎','厩舍'),(r'坂路','训练坡道'),(r'施設','设施'),(r'牧場内|全景|風景','场内景观')]
    found=[]
    for caption in soup.select('.imageList .caption'):
        label=text(caption)
        if re.search(r'\d+歳|当歳|産駒|牡馬|牝馬|親仔|ポーズ|駆ける|過ご|表情|牧場長|代表|会長|騎手|さん|氏',label):continue
        category=next((translation for pattern,translation in categories if re.search(pattern,label)),None)
        if not category:
            facility=re.escape(farm_name(name))
            if re.fullmatch(facility+r'(?:繁殖分場|分場|本場)?(?:[~～〜―－-].+)?',farm_name(label)):
                category='牧场景观'
            elif re.fullmatch(r'一般見学が(?:はじまった|始まった)'+facility,farm_name(label)):
                category='见学设施'
        container=caption.find_parent('li')
        image=container.select_one('a[href] img[src]') if container else None
        if not category or not image:continue
        original=urljoin(url,image.find_parent('a')['href'])
        if urlsplit(original).hostname!='uma-furusato.com' or not re.search(r'\.(?:jpg|jpeg|png|webp)$',urlsplit(original).path,re.I):continue
        found.append({'url':original,'type':category,'reported_caption':label,'source':url,
                      'context_year':context[1] if context else ''})
    return found
