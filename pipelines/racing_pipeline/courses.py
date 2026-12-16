"""Read published course specifications from racecourse operators."""
import re
import json
from io import BytesIO


def wikipedia_course_photo(page, expected_names):
    """Identify a named racecourse photograph without importing current track facts."""
    from urllib.parse import quote
    from pipelines.horses_pipeline.text import extract_template, split_top_level, strip_markup
    names = {course_name(name) for name in expected_names if name}
    title = page.get('title', '')
    if course_name(title) not in names:
        raise ValueError('Photograph article title conflicts with the racecourse')
    content = (page.get('revisions') or [{}])[0].get('slots', {}).get('main', {}).get('content', '')
    content = re.sub(r'<!--.*?-->|<ref\b[^>]*/>|<ref\b[^>]*>.*?</ref\s*>', '', content, flags=re.I | re.S)
    lead = re.search(r"'''([^']+)'''([^\n]+)", content)
    racing_lead = bool(lead and course_name(lead[1]) in names and re.search(
        r'\bhorse(?:[ -]racing\b.*?\b(?:venue|tracks?|racecourse)\b| race(?:course| ?tracks?)\b)|\bracecourse\b.*?\b(?:thoroughbred|racehorses)\b',
        strip_markup(lead[0]), re.I))
    match = re.search(r'\{\{\s*(Infobox (?:racecourse|venue))\b', content, re.I)
    fields = {}
    if match:
        if match[1].casefold() == 'infobox venue' and not racing_lead:
            raise ValueError('Named horse racing venue introduction is missing')
        template = extract_template(content[match.start():], match[1])
        for part in split_top_level(template[2:-2])[1:]:
            key, separator, value = part.partition('=')
            if separator: fields[key.strip().lower()] = value.strip()
        if course_name(strip_markup(fields.get('name', ''))) not in names:
            raise ValueError('Photograph infobox name conflicts with the racecourse')
        image = fields.get('image', '')
        file = re.search(r'\[\[(?:File|Image):([^|\]]+)', image, re.I)
        filename = file[1].strip() if file else re.sub(r'^(?:File|Image):\s*', '', image, flags=re.I).strip()
    else:
        if not racing_lead:
            raise ValueError('Named horse racing venue introduction is missing')
        images = re.findall(r'\[\[(?:File|Image):([^|\]]+)\|thumb\|', content[:lead.start()], re.I)
        images = [name for name in images if course_name(re.sub(r'\.[^.]+$', '', name)) in names]
        if len(images) != 1: raise ValueError('Named racecourse lead photograph is missing or ambiguous')
        filename = images[0].strip()
    if not re.fullmatch(r'[^{}|<>]+\.(?:jpg|jpeg|png|webp)', filename, re.I):
        raise ValueError('Racecourse photograph file is unavailable')
    return {'name': title, 'image_file': filename,
            'source': 'https://en.wikipedia.org/wiki/'+quote(title.replace(' ', '_'))}


def jra_course_photos(html, url, expected_name):
    """Read the named venue's scenery and aerial photograph from its official guide."""
    from bs4 import BeautifulSoup
    from urllib.parse import urljoin, urlsplit
    soup = BeautifulSoup(html, 'lxml')
    heading = soup.find('h1')
    page = re.fullmatch(r'/en/racing/go_racing/jra_racecourses/(j\d{2})\.html', urlsplit(url).path)
    title = 'Racecourses (JRA) '+expected_name+' Racecourse'
    if (urlsplit(url).hostname != 'japanracing.jp' or not page or not heading
            or re.sub(r'\s+', ' ', heading.get_text(' ', strip=True)) != title):
        raise ValueError('Official Japanese racecourse guide identity changed')
    images = []
    for image in soup.select('div.photo img[src]'):
        source = urljoin(url, image['src'])
        photo = re.fullmatch(r'/en/racing/go_racing/jra_racecourses/img/'+page[1]+r'_im0([12])\.jpg', urlsplit(source).path)
        if urlsplit(source).hostname != 'japanracing.jp' or not photo: continue
        label = '场地景观' if photo[1] == '1' else '场地鸟瞰'
        images.append({'url': source, 'label': label, 'source': url})
    if not images or len({image['url'] for image in images}) != len(images):
        raise ValueError('Official Japanese racecourse photographs are missing or duplicated')
    return {'name': expected_name, 'source': url, 'images': images}


def nar_course_photos(html, url, expected_name):
    """Read named venue photographs from the NAR racecourse directory."""
    from bs4 import BeautifulSoup
    from urllib.parse import urljoin, urlsplit
    soup = BeautifulSoup(html, 'lxml')
    page = re.fullmatch(r'/guide/(\d{2})/', urlsplit(url).path)
    headings = [heading for heading in soup.select('h3') if heading.get_text(' ', strip=True) == expected_name+'競馬場']
    if urlsplit(url).hostname != 'www.keiba.go.jp' or not page or len(headings) != 1:
        raise ValueError('NAR racecourse guide identity changed')
    photos = []
    for image in soup.select('img[src][alt]'):
        caption = re.fullmatch(re.escape(expected_name)+r'競馬場 写真([12])', image['alt'])
        original = urljoin(url, image['src'])
        if (not caption or urlsplit(original).hostname != 'www.keiba.go.jp'
                or urlsplit(original).path != '/img/guide/'+page[1]+'/course_detail_0'+caption[1]+'.jpg'): continue
        photos.append({'url': original, 'label': '场地景观 '+caption[1], 'source': url})
    if not photos or len({photo['url'] for photo in photos}) != len(photos):
        raise ValueError('NAR venue photographs are missing or duplicated')
    return {'name': expected_name, 'source': url, 'source_label': 'NAR · 赛马场指南', 'images': photos}


def operator_course_photos(html, url, expected_name):
    """Read venue photographs from named sections of the operator's facility guide."""
    from bs4 import BeautifulSoup
    from urllib.parse import urljoin, urlsplit
    soup = BeautifulSoup(html, 'lxml')
    guides = {
        'https://racingtearoha.co.nz/': ('テアロハ', 'Racing Te Aroha - Racing Te Aroha', {
            '/sites/tearoha/files/2024-10/LR_TeAroha_June24%27-7647.jpg': '草地赛道与山麓景观'}),
        'https://wellingtonracing.co.nz/': ('トレンサム', 'Wellington Racing Club - Wellington Racing', {
            '/sites/wellingtonracing/files/2026-09/LR_WellingtonCup-4776.jpg': '草地赛道与观赛区'}),
        'https://wingatui.co.nz/': ('ウィンガツイ', 'Otago Racing Club - Otago Racing Club', {
            '/sites/wingatui/files/2025-07/Website%20front%20.jpg': '草地赛道的起跑实景'}),
        'https://delawarepark.com/racing/': ('デラウェアパーク', 'Racing - Delaware Park', {
            '/wp-content/uploads/2022/12/StartingGate641x473_W.png': '泥地赛道的起跑实景'}),
        'https://www.ippodromisnai.it/domenica-7-dicembre-la-prima-sulla-nuova-pista-in-sabbia-per-il-galoppo/': ('サンシーロ', 'IL 7 DICEMBRE LA ‘PRIMA’ DI GALOPPO SULLA PISTA IN SABBIA : Ippodromi Snai', {
            '/wp-content/uploads/2025/12/3.jpg': '2025年启用的沙地赛道'}),
        'https://www.monmouthpark.com/about/history/': ('モンマスパーク', 'History - Monmouth Park', {
            '/wp-content/uploads/2019/04/about2.png': '历史赛场景观'}),
        'https://ladowns.com/about/': ('ルイジアナダウンズ', 'About - Louisiana Downs', {
            '/wp-content/uploads/2022/01/history-2.jpg': '历史看台外观',
            '/wp-content/uploads/2022/01/history-1.jpg': '历史看台与场外道路'}),
        'https://koeln-galopp.de/historie/': ('ケルン', 'Historie - Koeln Galopp', {
            '/wp-content/uploads/2025/11/02_Publikumsandrang.webp': '历史观众区',
            '/wp-content/uploads/2025/11/03_Musikpavillon.webp': '历史音乐亭'}),
        'https://www.thevalley.com.au/about/about-mvrc': ('ムーニーバレー', 'About MVRC | The Valley', {
            '/dam/jcr:4c577d14-a438-465b-b69f-348b8decab51/page-4---history.jpg': '历史赛道与观众区'}),
        'https://kemblagrangeracing.com.au/about/': ('ケンブラグランジ', 'About Us - Kembla Grange Racecourse', {
            '/wp-content/uploads/2023/12/THE_GONG_2023-332.jpg': '草地赛道的比赛'}),
        'https://www.doncaster-racecourse.co.uk/doncaster-racecourse/about-us': ('ドンカスター', 'About Us | Doncaster Racecourse', {
            '/DoncasterRacecourse/images/upload/bf37e6be-0d7c-400c-93de-0aa9c2008319.jpg': '从看台望向草地赛道',
            '/DoncasterRacecourse/images/upload/5e7a786e-95c6-4e49-9082-591b8e3615ce.jpg': '圣烈治马节的观众区'}),
        'https://hicbc.com/magazine/article/?id=post-5951': ('旧名古屋競馬場', 'さよなら「どんこ競馬場」　73年の歴史に幕を下ろした最後の1日 | CBC MAGAZINE（CBCマガジン）', {
            '/magazine/assets/images/post-5951/1649680728e3tob-medium.jpg.webp': '早期场内建筑（2022年报道）',
            '/magazine/assets/images/post-5951/1649680765x6w0g-medium.jpg.webp': '旧场鸟瞰（2022年报道）'}),
        'https://billetterie.france-galop.com/en/racecourses/saint-cloud/': ('サンクルー', 'Saint-Cloud racecourse | Event & ticketing', {
            '/app/uploads/2022/11/20220703elli002487-scaled-1-1024x683.webp': '赛场景观'}),
        'https://www.hippodrome-saintmalo.com/': ('サンマロ', 'hippodrome saint-malo', {
            '/public/l/d/o/temp-srxpobkuocwhaqizmgpa/dsc_1084-standard.jpg': '草地赛道与场内建筑',
            '/public/l/d/o/temp-srxpobkuocwhaqizmgpa/dsc_0908-high-r20v2l.jpg': '轻驾车跑道的比赛'}),
        'https://www.hippodrome-strasbourg.fr/': ('ストラスブール', 'Accueil', {
            '/odm/media/websites/odm-thumbnails/hippodrome-strasbourg/images/hippodrome/kopie_vondsc_3805_1200.webp': '草地赛道与看台'}),
        'https://www.france-galop.com/fr/hippodromedeauville': ('ドーヴィル', 'Deauville | France Galop', {
            '/sites/default/files/00158196-180-scoopdyga.jpg': '草地赛道与看台',
            '/sites/default/files/00214942-042-scoopdyga.jpg': '看台前的比赛',
            '/sites/default/files/00215651-056-scoopdyga.jpg': '场内建筑与观赛区'}),
        'https://www.ayr-racecourse.co.uk/about/history/': ('エア', 'History - Ayr Racecourse - Scotland’s Premier Racecourse, home to the Scottish Grand National and Ayr Gold Cup.', {
            '/wp-content/uploads/2023/05/ayr-33.jpg': '历史赛场建筑',
            '/wp-content/uploads/2023/05/ayr-35.jpg': '草地赛道与看台'}),
        'https://www.salisburyracecourse.co.uk/about/': ('ソールズベリー', 'About | Salisbury Racecourse', {
            '/wp-content/uploads/2022/02/240821-186-Start-800x548.jpg': '赛道与比赛场景'}),
        'https://www.thejockeyclub.co.uk/newmarket/about/': ('ニューマーケット', 'Find Out About Newmarket Racecourse', {
            '/globalassets/racecourses/newmarket/visitor-info/newmarket_accessibility.jpg': '赛道与观赛区'}),
        'https://www.thejockeyclub.co.uk/epsom/about/': ('エプソム', 'About Epsom Downs Racecourse', {
            '/globalassets/racecourses/epsom-downs/visitor-info/epsom_views_parking_paradering.jpg': '亮相圈',
            '/globalassets/racecourses/epsom-downs/about/epsom_downs_ariel_shot.jpg': '赛道与看台'}),
        'https://www.thejockeyclub.co.uk/haydock/about/': ('ヘイドック', 'Find Out About Haydock Park Racecourse', {
            '/globalassets/racecourses/haydock-park/haydock_park_parade_ring.jpeg': '亮相圈'}),
        'https://www.goodwood.com/horseracing/about/': ('グッドウッド', 'About Goodwood Racecourse | History of Horseracing | Goodwood', {
            '/bynderassets/7638/Large-RacecourseHistoric_02.jpg': '历史看台与观赛区',
            '/bynderassets/7719/Large-RacecourseHistoric_05.jpg': '历史赛场'}),
        'https://newburyracecourse.co.uk/': ('ニューベリー', 'Horse Racing, Hotel, Nursery & Events at Newbury Racecourse', {
            '/wp-content/uploads/2024/09/Plan-Your-Visit-at-Newbury-Racecourse-1.jpg': '亮相圈与看台'}),
        'https://www.curragh.ie/about/': ('カラ', 'About - The Curragh Where Champions are Made', {
            '/wp-content/uploads/2024/01/image-5.jpg': '草地赛道与观赛区'}),
        'https://waikatoracing.co.nz/about': ('テラパ', 'About - Waikato Thoroughbred Racing', {
            '/sites/terapa/files/2021-05/img_9353_1080x1080c1pcenter.jpg': '历史赛道景观'}),
        'https://racing.riccartonpark.nz/': ('リッカートン', 'Canterbury Jockey Club - New Zealand Horse Racing', {
            '/sites/riccartonpark/files/2024-06/villas%20stand%20back%20drop.JPG': '看台与草地观众区'})}
    if url in guides:
        name, title, scenes = guides[url]
        if expected_name != name or not soup.title or soup.title.get_text(strip=True) != title:
            raise ValueError('Operator venue guide identity changed')
        photos = {}
        candidates = [image['src'] for image in soup.select('img[src]')]
        if url in ['https://racingtearoha.co.nz/', 'https://wellingtonracing.co.nz/', 'https://wingatui.co.nz/']:
            candidates = [image['src'] for image in soup.select('.content-page-header__background-image img.image--bgn-image[src]')]
        if urlsplit(url).hostname == 'www.ippodromisnai.it':
            candidates = [entry.strip().split()[0] for image in soup.select('.news-thumb img.attachment-news-detail[srcset]')
                          for entry in image['srcset'].split(',') if entry.strip()]
        if url == 'https://www.thevalley.com.au/about/about-mvrc':
            initial = soup.select_one('script#__NEXT_DATA__')
            page = json.loads(initial.string or '{}').get('props', {}).get('pageProps', {}).get('page', {}) if initial else {}
            if page.get('@name') != 'about-mvrc' or page.get('title') != title:
                raise ValueError('Moonee Valley page data does not identify the venue guide')
            candidates = []
            for group in page.get('main', {}).values():
                if not isinstance(group, dict): continue
                for section in group.get('content', {}).values():
                    if not isinstance(section, dict): continue
                    body = BeautifulSoup(section.get('body', ''), 'lxml')
                    if 'Moonee Valley Racing Club' not in body.get_text(' ', strip=True): continue
                    candidates.extend(urljoin('https://public.thevalley.com.au/', image['src']) for image in body.select('figure img[src]'))
        if urlsplit(url).hostname == 'www.doncaster-racecourse.co.uk':
            candidates = [image['data-src'] for image in soup.select('img[data-src]')]
        if urlsplit(url).hostname == 'hicbc.com':
            candidates = [image['src'] for figure in soup.select('figure.wp-block-image')
                          if figure.find('figcaption') and figure.find('figcaption').get_text(' ', strip=True) == 'CBCテレビ：画像 『チャント！』'
                          for image in figure.select('img[src]')]
        if urlsplit(url).hostname == 'www.france-galop.com':
            candidates = [anchor['href'] for anchor in soup.select('#hippo-galerie-photo .photoswipe-gallery a.photoswipe[href]')]
        if url == 'https://waikatoracing.co.nz/about':
            main = soup.find('main')
            if main is None or 'Te Rapa Racecourse, Hamilton' not in main.get_text(' ', strip=True):
                raise ValueError('Te Rapa venue identity is missing from the club guide')
            candidates = [image['src'] for image in main.select('article img[src][alt="Old track view"]')]
        if url == 'https://racing.riccartonpark.nz/':
            main = soup.find('main')
            if main is None or 'Riccarton Park' not in main.get_text(' ', strip=True):
                raise ValueError('Riccarton Park identity is missing from the club guide')
            candidates = [image['src'] for image in main.select('.feature-tile img[src]')]
        if url == 'https://www.curragh.ie/about/':
            candidates.extend(match[1] for element in soup.select('main [style]')
                              for match in re.finditer(r'background-image\s*:\s*url\([\x22\x27]?([^\x22\x27)]+)[\x22\x27]?\)', element['style']))
        for candidate in candidates:
            original = urlsplit(urljoin(url, candidate))
            photo_host = 'primary.jwwb.nl' if url == 'https://www.hippodrome-saintmalo.com/' else urlsplit(url).hostname
            if url == 'https://www.thevalley.com.au/about/about-mvrc': photo_host = 'public.thevalley.com.au'
            if original.hostname != photo_host or original.path not in scenes: continue
            source = original._replace(fragment='').geturl() if url == 'https://www.hippodrome-saintmalo.com/' else original._replace(query='', fragment='').geturl()
            photos[source] = {'url': source, 'label': scenes[original.path], 'source': url}
            if urlsplit(url).hostname == 'hicbc.com':
                photos[source]['credit'] = ('爱知县赛马组合／' if original.path.endswith('1649680728e3tob-medium.jpg.webp') else '')+'CBC电视《Chant!》'
            if urlsplit(url).hostname == 'www.france-galop.com': photos[source]['credit'] = 'Scoopdyga'
        if len(photos) != len(scenes): raise ValueError('Operator venue photographs are incomplete')
        label = '英国赛马会 · 场地介绍' if urlsplit(url).hostname == 'www.thejockeyclub.co.uk' else '赛马场运营方 · 场地介绍'
        if urlsplit(url).hostname == 'hicbc.com': label = 'CBC电视 · 旧名古屋赛马场闭场报道'
        if urlsplit(url).hostname == 'www.france-galop.com': label = 'France Galop · 赛马场介绍'
        return {'name': expected_name, 'source': url, 'source_label': label, 'images': list(photos.values())}
    if url == 'https://bajibunka.or.jp/uma/about.html':
        if expected_name != '横浜' or not soup.title or soup.title.get_text(strip=True) != '馬の博物館' or not any(
                heading.get_text(' ', strip=True) == '根岸競馬場の歴史' for heading in soup.select('h2')):
            raise ValueError('Negishi racecourse museum history identity changed')
        scenes = {
            '根岸競馬場のレース風景（1934年5月18日）': ('image20130922_9.jpg', '比赛场景（1934年5月18日）'),
            '帝室御賞典競走当日の根岸競馬場の様子(1908年)': ('image20130922_8.jpg', '帝室御赏典赛日（1908年）')}
        images = []
        for image in soup.select('img[src]'):
            caption = image.parent.get_text(' ', strip=True)
            if caption not in scenes: continue
            filename, label = scenes[caption]; original = urlsplit(urljoin(url, image['src']))
            if original.hostname != 'bajibunka.or.jp' or original.path != '/uma/images/'+filename:
                raise ValueError('Negishi historical photograph does not match its caption')
            images.append({'url': original.geturl(), 'label': label, 'source': url})
        if len(images) != 2 or len({image['url'] for image in images}) != 2:
            raise ValueError('Negishi historical photographs are missing or duplicated')
        return {'name': expected_name, 'source': url, 'source_label': '马之博物馆 · 根岸赛马场历史', 'images': images}
    if url == 'https://www.keiba.go.jp/furlong/2024/20240110_01/':
        headings = [heading for heading in soup.select('h1')
                    if heading.get_text(' ', strip=True) == 'BAOO荒尾「福家」']
        if expected_name != '荒尾' or len(headings) != 1:
            raise ValueError('NAR Arao retrospective identity changed')
        photos = []
        for anchor in soup.select('a.pop-image[href]'):
            caption = anchor.find('div')
            image = anchor.find('img', src=True)
            if (caption is None or caption.get_text(' ', strip=True) != '荒尾競馬のゴールの装飾が移設されています'
                    or image is None):
                continue
            source = urljoin(url, anchor['href'])
            if (source != urljoin(url, image['src']) or
                    urlsplit(source).hostname != 'www.keiba.go.jp' or
                    urlsplit(source).path != '/furlong/2024/img/20240110_01_05.jpg'):
                raise ValueError('NAR Arao memorial photograph changed')
            photos.append({'url': source, 'label': '原终点装饰（迁移后）', 'source': url})
        if len(photos) != 1:
            raise ValueError('NAR Arao memorial photograph is missing or duplicated')
        return {'name': expected_name, 'source': url, 'source_label': 'NAR · 荒尾赛场旧址访问', 'images': photos}
    if url == 'https://www.f-keiba.com/guide/index.html':
        if (expected_name != '船橋' or not soup.title or soup.title.get_text(strip=True) != '船橋競馬場ガイド｜船橋ケイバ'
                or not any(heading.get_text(' ', strip=True) == '船橋競馬場ガイド' for heading in soup.select('h1'))):
            raise ValueError('Funabashi official facility guide identity changed')
        scenes = {'競馬場全景': ('pic_keibajo_full.jpg', '改建后全景'),
                  'スタンド全景': ('pic_stand_full.jpeg', '新看台外观')}
        photos = []
        for image in soup.select('img[src][alt]'):
            if image['alt'] not in scenes: continue
            filename, label = scenes[image['alt']]
            original = urljoin(url, image['src'])
            if urlsplit(original).hostname != 'www.f-keiba.com' or urlsplit(original).path != '/guide/images/guide/'+filename: continue
            photos.append({'url': original, 'label': label, 'source': url})
        if len(photos) != 2 or len({photo['url'] for photo in photos}) != 2:
            raise ValueError('Funabashi venue photographs are missing or duplicated')
        return {'name': expected_name, 'source': url, 'source_label': '船桥赛马场 · 场地指南', 'images': photos}
    if (url != 'https://www.kasamatsu-keiba.com/facilities' or expected_name != '笠松'
            or not soup.title or soup.title.get_text(strip=True) != '場内施設 | 笠松けいば'
            or not soup.h1 or soup.h1.get_text(strip=True) != 'FACILITIES'):
        raise ValueError('Operator facility guide identity changed')
    sections = {'Special Seating': ('特別観覧席', '西看台特别观览席', 'ss'),
                'U Hall': ('ユーホール', '东看台U Hall', 'y')}
    images = []; found = set()
    for heading in soup.select('div.t2'):
        title = heading.find('h2')
        section = title.get_text(' ', strip=True) if title else ''
        if section not in sections: continue
        japanese, label, prefix = sections[section]
        if japanese not in heading.get_text(' ', strip=True) or section in found:
            raise ValueError('Operator facility photo section is missing or duplicated')
        found.add(section)
        photos = []
        for sibling in heading.find_next_siblings():
            if 't2' in sibling.get('class', []): break
            for image in sibling.select('figure.float_img_fig img[src]'):
                source = urljoin(url, image['src'])
                if (urlsplit(source).hostname != urlsplit(url).hostname
                        or not re.fullmatch(r'/common/img/facilities/'+prefix+r'[12]\.jpg', urlsplit(source).path)):
                    continue
                view = '赛道视野' if section == 'U Hall' and source.endswith('y2.jpg') else '座席' if source.endswith('ss2.jpg') else '内景'
                photos.append({'url': source, 'label': label+' · '+view, 'source': url})
        if len(photos) != 2 or len({row['url'] for row in photos}) != 2:
            raise ValueError('Operator facility photographs are missing or duplicated')
        images.extend(photos)
    if found != set(sections): raise ValueError('Operator facility photo sections are incomplete')
    return {'name': expected_name, 'source': url, 'source_label': '笠松赛马场 · 场内设施', 'images': images}


def atc_tracks(payload, url, expected_name):
    """Separate racing layouts from the operator's adjoining training tracks."""
    from pypdf import PdfReader
    content = '\n'.join(page.extract_text() or '' for page in PdfReader(BytesIO(payload)).pages)
    content = re.sub(r'\s+', ' ', content)
    heading = expected_name.upper() + ' '
    if content.count(heading) != 1:
        raise ValueError('ATC course identity is absent or duplicated in the booklet')
    body = content.split(heading, 1)[1].split('TRAINING TRACKS', 1)[0]
    tracks = []
    sections = list(re.finditer(r'COURSE PROPER|KENSINGTON TRACK', body))
    for index, section in enumerate(sections):
        name = section[0]
        layout = body[section.end():sections[index+1].start() if index+1 < len(sections) else len(body)]
        circumference = re.search(r'Circumference\s*[–—-]\s*([\d,]+)m', layout)
        straight = re.search(r'Length of straight\s*[–—-]\s*([\d,]+)m', layout)
        width = re.search(r'Width of straight at winning post\s*[–—-]\s*([\d,]+)m', layout)
        if not all([circumference, straight, width]) or 'Fully Grassed' not in layout:
            raise ValueError('ATC racing layout specifications are incomplete')
        tracks.append({'name': '主赛道' if name == 'COURSE PROPER' else '肯辛顿赛道',
                       'facts': [['表面', '草地'], ['周长', circumference[1]+'米'],
                                 ['终点直道', straight[1]+'米'], ['终点处宽度', width[1]+'米']],
                       'source': url})
    if not tracks or len({track['name'] for track in tracks}) != len(tracks):
        raise ValueError('ATC racing layouts are missing or duplicated')
    return {'source': url, 'tracks': tracks}


def course_name(value):
    return re.sub(r'[^a-z0-9]', '', value.casefold())


def australian_operator_tracks(html, url):
    """Read the operator's own named racing layouts and explicit metre units."""
    from bs4 import BeautifulSoup
    soup = BeautifulSoup(html, 'lxml')
    if url == 'https://kemblagrangeracing.com.au/about/':
        content = soup.get_text(' ', strip=True)
        heading = 'Racecourse TRACK DATA'
        if heading not in content or 'Kembla Grange Racecourse' not in content:
            raise ValueError('Kembla Grange track data section is missing')
        body = content.split(heading, 1)[1].split('ANNUAL REPORTS', 1)[0]
        values = re.search(r'(\d+)m in circumference,\s*(\d+)m in width.*?straight length of (\d+)m', body)
        if not values: raise ValueError('Kembla Grange track dimensions are incomplete')
        return {'source': url, 'tracks': [{'name': '主赛道', 'source': url,
                'facts': [['表面', '草地'], ['周长', values[1]+'米'], ['宽度', values[2]+'米'], ['终点直道', values[3]+'米']]}]}
    if url != 'https://thoroughbredpark.com.au/track-information/':
        raise ValueError('Unsupported Australian operator course source')
    payloads = [script.string.strip() for script in soup.select('script') if script.string and script.string.strip().startswith('window.__INITIAL_STATE__=')]
    if len(payloads) != 1: raise ValueError('Canberra track information state is missing or duplicated')
    data, _ = json.JSONDecoder().raw_decode(payloads[0].split('=', 1)[1])
    page = data.get('data', {}).get('page', {})
    if page.get('title', '').strip() != 'Track Information': raise ValueError('Canberra course information identity changed')
    tracks = {}; images = {}; layout = ''
    for block in page.get('content', []):
        item = block.get('entity', {})
        if item.get('title') in ['Turf Course Proper', 'Acton Track Data']:
            layout = item['title']
            image = item.get('image', {}).get('entity', {}).get('image', {}).get('url', '')
            if image.startswith('https://admin.thoroughbredpark.com.au/sites/default/files/'):
                images[layout] = image
        if item.get('__typename') != 'Drupal_ParagraphAccordionGroup' or not layout: continue
        for row in item.get('accordionItem', []):
            section = row.get('entity', {})
            if section.get('title', '').strip() != 'Track Statistics': continue
            body = BeautifulSoup(section.get('description', {}).get('processed', ''), 'lxml').get_text(' ', strip=True)
            if layout == 'Turf Course Proper':
                circle = re.search(r'(\d+) metres in circumference', body)
                width = re.search(r'(\d+) metres wide', body)
                straight = re.search(r'home straight is (\d+) metres', body, re.I)
                if not all([circle, width, straight]): raise ValueError('Canberra turf dimensions are incomplete')
                facts = [['表面', '草地'], ['周长', circle[1]+'米'], ['宽度', width[1]+'米'], ['终点直道', straight[1]+'米']]
                name = '草地主赛道'
            else:
                width = re.search(r'Width (\d+) metres', body)
                straight = re.search(r'Home straight (\d+) metres', body)
                if not width or not straight: raise ValueError('Canberra Acton dimensions are incomplete')
                facts = [['表面', '合成'], ['宽度', width[1]+'米'], ['终点直道', straight[1]+'米']]
                name = 'Acton合成赛道'
            if layout in tracks: raise ValueError('Canberra racing layout is duplicated')
            tracks[layout] = {'name': name, 'source': url, 'facts': facts}
            if layout == 'Turf Course Proper' and layout in images:
                tracks[layout]['image'] = images[layout]
    if len(tracks) != 2: raise ValueError('Canberra turf and Acton layouts are not both present')
    gallery = [{'url': images['Acton Track Data'], 'label': '场地景观', 'source': url}] if images.get('Acton Track Data') else []
    return {'source': url, 'tracks': list(tracks.values()), 'images': gallery}


def loveracing_courses(html, url, preferred_hosts=None):
    """Read each venue's address independently of its host club's contact address."""
    from bs4 import BeautifulSoup
    profiles = {}
    for element in BeautifulSoup(html, 'lxml').select('[component_data]'):
        try: rows = json.loads(element['component_data']).get('clubCourseInfo', [])
        except (ValueError, AttributeError): continue
        for club in rows:
            for venue in club.get('club_courses', []):
                name = venue.get('course_name', '').strip()
                address = re.sub(r'\s+', ' ', venue.get('course_address', '')).strip()
                if not name or address in ['', 'NA']: continue
                host = (preferred_hosts or {}).get(course_name(name))
                if host and club.get('club_name') != host: continue
                entry = profiles.setdefault(course_name(name), {'name': name, 'addresses': set(), 'hosts': set(), 'source': url})
                entry['addresses'].add(address)
                if club.get('club_name'): entry['hosts'].add(club['club_name'])
    result = {}
    for key, entry in profiles.items():
        if len(entry['addresses']) != 1: continue
        result[key] = {**entry, 'address': next(iter(entry['addresses'])), 'hosts': sorted(entry['hosts'])}
        del result[key]['addresses']
    if not result: raise ValueError('LOVERACING venue directory is missing or ambiguous')
    return result


def chronicle_directory(payload, url):
    """Read the bounded racetrack directory rather than results or financial tables."""
    from pypdf import PdfReader
    reader = PdfReader(BytesIO(payload))
    headings = []
    def walk(entries):
        for entry in entries:
            if isinstance(entry, list): walk(entry)
            else: headings.append((entry.get('/Title', '').strip(), reader.get_destination_page_number(entry)))
    walk(reader.outline)
    start = next((page for title, page in headings if title == 'North American Racetracks'), None)
    if start is None: raise ValueError('Chronicle racetrack directory bookmark is missing')
    end = min((page for _, page in headings if page > start), default=len(reader.pages))
    profiles = {}
    for index in range(start, end):
        content = reader.pages[index].extract_text() or ''
        lines = [line.strip() for line in content.splitlines() if line.strip()]
        if len(lines) < 3 or lines[0].casefold() != 'north american racetracks' or not lines[1].isdigit(): continue
        name = lines[2]
        paragraph = re.search(r'Track Data:\s*(.*?)(?=\n(?:Opened|When |In \d{4}|The renovated|Leading|\d[^\n]{0,20}furs?\.)|$)', content, re.S)
        if not paragraph: continue
        data = re.sub(r'\s+', ' ', paragraph[1])
        profiles.setdefault(course_name(name), []).append({'name': name, 'track_data': data, 'source': url,
                                                          'page_source': url+'#page='+str(index+1)})
    if not profiles: raise ValueError('Chronicle racetrack directory is empty')
    return {key: entries[0] for key, entries in profiles.items() if len(entries) == 1}


def chronicle_tracks(profile):
    """Translate explicit dimensions without applying later layouts to earlier races."""
    data = profile['track_data']; source = profile['page_source']
    def length(value):
        value = value.strip().casefold().replace('-', ' ')
        units = {'one mile': '1英里', '1 1/8 mile': '1又1/8英里', 'seven furlong': '7弗隆',
                'seven furlongs': '7弗隆', '7 furlongs': '7弗隆', '7 furlong': '7弗隆',
                '7/8 of a mile': '7/8英里', 'nine tenths of a mile': '0.9英里',
                '7 furlongs and 50 feet': '7弗隆又50英尺'}
        for original, translated in sorted(units.items(), key=lambda item: -len(item[0])):
            if value == original or value.startswith((original+' oval', original+' with')): return translated
        return ''
    circle = re.match(r'(?:Main Course,\s*)?(One[ -]mile|1 1/8-mile|Seven furlong)', data, re.I)
    if not circle or not length(circle[1]): raise ValueError('Chronicle main course circumference is unsupported')
    main = re.split(r'(?:Outer |Inner )?[Tt]urf [Cc]ourse', data, maxsplit=1)[0]
    facts = [['周长', length(circle[1])]]
    straight = re.search(r'Distance from last turn to finish[, ]+([\d,]+) feet', main, re.I)
    if straight: facts.append(['终点直道', straight[1]+'英尺'])
    if 'Tapeta surface' in main: facts.append(['表面', 'Tapeta合成表面'])
    elif re.search(r'sandy loam|dirt oval', main, re.I): facts.append(['表面', '泥地'])
    tracks = [{'name': '平地赛道', 'facts': facts, 'source': source}]
    for turf in re.finditer(r'(?:(Outer|Inner) )?[Tt]urf [Cc]ourse\s*[:,]\s*([^.;]+)', data):
        circle = length(turf[2].split(',')[0])
        if not circle: continue
        label = {'Outer': '草地外环', 'Inner': '草地内环'}.get(turf[1], '草地赛道')
        tracks.append({'name': label, 'facts': [['周长', circle], ['表面', '草地']], 'source': source})
    return {**profile, 'tracks': tracks}
