"""Read published prize conditions separately from each horse's earnings."""
import re
import unicodedata
from decimal import Decimal, InvalidOperation

from bs4 import BeautifulSoup


def native_totals(records, expected_starts):
    starts = [row for row in records if row.get('place') not in ['取消', '除外', '出走取消', '競走除外'] and row.get('started') is not False]
    if not expected_starts or len(starts) != expected_starts:
        return {}
    totals = {}
    for row in starts:
        currency = row.get('earnings_currency')
        if not currency or row.get('earnings') is None or row.get('earnings_unit') is None:
            return {}
        try:
            amount = Decimal(str(row['earnings']))
            unit = Decimal(str(row['earnings_unit']))
        except InvalidOperation:
            return {}
        if not amount.is_finite() or not unit.is_finite() or amount < 0 or unit <= 0:
            return {}
        totals[currency] = totals.get(currency, Decimal(0)) + amount * unit
    return totals


def career_summary(records, courses):
    """Summarize actual starts by year and racing region, keeping native currencies."""
    grouped = {}
    central = {'course-' + str(value) for value in range(101, 111)} | {'course-横浜'}
    for row in records:
        if str(row.get('place')) in ['取消', '除外', '出走取消', '競走除外'] or row.get('started') is False:
            continue
        year = str(row.get('date', ''))[:4]
        if not re.fullmatch(r'\d{4}', year):
            continue
        course_id = row.get('course_id', '')
        country = courses.get(course_id, {}).get('country', '')
        code = course_id.removeprefix('course-').removesuffix('-old')
        if course_id in central:
            scope = '中央'
        elif country == '日本':
            scope = '地方' if code.isdigit() and int(code) >= 200 else '日本'
        else:
            scope = '海外 · ' + country if country else '地区未详'
        grouped.setdefault((year, scope), []).append(row)
    summary = []
    order = {'中央': 0, '地方': 1, '日本': 2}
    for (year, scope), rows in sorted(grouped.items(), key=lambda pair: (pair[0][0], order.get(pair[0][1], 3), pair[0][1])):
        totals = native_totals(rows, len(rows))
        summary.append({'year': year, 'scope': scope, 'starts': len(rows),
                        'wins': sum(str(row.get('place')) == '1' for row in rows),
                        'seconds': sum(str(row.get('place')) == '2' for row in rows),
                        'thirds': sum(str(row.get('place')) == '3' for row in rows),
                        'earnings': [{'currency': currency, 'amount': str(amount), 'unit': 1}
                                     for currency, amount in sorted(totals.items())]})
    return summary


def format_native_totals(totals):
    labels = {'JPY': '日元', 'USD': '美元', 'EUR': '欧元', 'GBP': '英镑', 'HKD': '港元',
              'AUD': '澳元', 'NZD': '新西兰元', 'CAD': '加元', 'FRF': '法国法郎', 'DEM': '德国马克',
              'AED': '阿联酋迪拉姆'}
    amounts = []
    for currency, amount in sorted(totals.items()):
        value = format(amount, ',f')
        amounts.append((value.rstrip('0').rstrip('.') if '.' in value else value) + ' ' + labels.get(currency, currency))
    return '；'.join(amounts)


def published_prizes(markup, url):
    soup=BeautifulSoup(markup,'html.parser') if isinstance(markup,str) else markup
    schedules=[]
    labels={'本賞金':('base','本赏金'),'付加賞':('additional','付加赏'),'賞金':('published','公布赏金'),'Prizes':('base','本赏金')}
    for block in soup.select('.prize_unit'):
        caption=block.select_one('.cell.cap')
        heading=unicodedata.normalize('NFKC',caption.get_text(' ',strip=True)) if caption else ''
        name=next((name for name in ['本賞金','付加賞'] if heading.startswith(name)),None)
        unit=10000 if '万円' in heading else 1000 if '千円' in heading else 1 if '円' in heading else None
        if not name or unit is None:continue
        amounts=[]
        for row in block.select('li'):
            rank=row.select_one('.cap');amount=row.select_one('.num')
            rank=re.fullmatch(r'(\d+)着',unicodedata.normalize('NFKC',rank.get_text(strip=True))) if rank else None
            amount=unicodedata.normalize('NFKC',amount.get_text(strip=True)).replace(',','') if amount else ''
            if rank and re.fullmatch(r'\d+(?:\.\d+)?',amount):amounts.append({'place':int(rank[1]),'amount':float(amount)})
        if amounts:schedules.append({'kind':labels[name][0],'title':labels[name][1],'currency':'JPY','unit':unit,'amounts':amounts,'source_url':url})
    for block in soup.select('main p, li'):
        text=unicodedata.normalize('NFKC',block.get_text(' ',strip=True))
        heading=re.match(r'^(本賞金|賞金|Prizes)\s*',text)
        if not heading:continue
        pairs=re.findall(r'(\d+)(?:着|st|nd|rd|th)\s*[:：]?\s*([\d,]+(?:\.\d+)?)\s*(円|JPY|USD|EUR|GBP|HKD|AUD|CAD|FRF)(?![A-Z])',text[heading.end():])
        currencies={'JPY' if currency=='円' else currency for _,_,currency in pairs}
        if pairs and len(currencies)==1:
            kind,title=labels[heading[1]]
            schedules.append({'kind':kind,'title':title,'currency':next(iter(currencies)),'unit':1,
                'amounts':[{'place':int(rank),'amount':float(amount.replace(',',''))} for rank,amount,_ in pairs],'source_url':url})
    unique={}
    for schedule in schedules:
        key=(schedule['kind'],schedule['currency'],schedule['unit'],tuple((row['place'],row['amount']) for row in schedule['amounts']))
        unique.setdefault(key,schedule)
    return list(unique.values())
