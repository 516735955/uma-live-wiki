"""Generate factual race achievements from dated wins and explicit award records."""
import re
import unicodedata

CLASSICS = ('皐月賞','東京優駿','菊花賞')
ALIASES = {'日本ダービー':'東京優駿','オークス':'優駿牝馬','ジャパンC':'ジャパンカップ',
           '天皇賞(春)':'天皇賞（春）','天皇賞(秋)':'天皇賞（秋）','天皇賞':'天皇賞'}

def race_name(value):
    value=str(value or '').strip()
    return ALIASES.get(value,value)

def achievements(records,complete_career=False):
    wins=[r for r in records if str(r.get('place'))=='1']
    by_year={}
    for row in wins:
        year=int(row['date'][:4]);name=race_name(row.get('original_name',row.get('race','')))
        by_year.setdefault(year,{})[name]=row
    found=[]
    def add(key,title,definition,year,rows,featured=False):
        found.append({'id':key+'-'+str(year),'category':'achievement','title':title,'years':[year],
            'definition':definition,'races':[{'id':r['id'],'label':r['date']+' '+r['race']} for r in rows if r.get('id')],
            'sources':[],'featured':featured})
    for year,rows in sorted(by_year.items()):
        if '東京優駿' in rows:
            add('derby','德比马','赢得东京优骏（日本德比）。',year,[rows['東京優駿']])
        classics=[rows[n] for n in CLASSICS if n in rows]
        if len(classics)==3:
            final=rows['菊花賞']['date']
            before=[r for r in records if r['date']<=final]
            undefeated=complete_career and bool(before) and all(str(r.get('place'))=='1' for r in before)
            add('triple','不败三冠' if undefeated else '经典三冠',
                '同年赢得皋月赏、东京优骏和菊花赏。'+('截至三冠达成时保持生涯全胜。' if undefeated else ''),year,classics,True)
        elif len(classics)==2:
            add('double','经典二冠','同年赢得经典三冠中的两场比赛。',year,classics)
        female=('桜花賞','優駿牝馬','エリザベス女王杯' if year<1996 else '秋華賞')
        if all(n in rows for n in female):
            before=[r for r in records if r['date']<=rows[female[-1]]['date']]
            undefeated=complete_career and bool(before) and all(str(r.get('place'))=='1' for r in before)
            add('female-triple','不败牝马三冠' if undefeated else '牝马三冠',
                '同年赢得樱花赏、优骏牝马和'+('伊丽莎白女王杯。1996 年起第三关改为秋华赏。' if year<1996 else '秋华赏。')+('截至三冠达成时保持生涯全胜。' if undefeated else ''),year,[rows[n] for n in female],True)
        if all(n in rows for n in ['天皇賞（春）','天皇賞（秋）']):
            add('tenno-year','同年春秋天皇赏制霸','在同一年赢得春季与秋季天皇赏。',year,[rows[n] for n in ['天皇賞（春）','天皇賞（秋）']],True)
        autumn=('天皇賞（秋）','ジャパンカップ','有馬記念')
        if all(n in rows for n in autumn):
            add('autumn-triple','秋古马三冠','同年赢得秋季天皇赏、日本杯与有马纪念。',year,[rows[n] for n in autumn],True)
        spring=('大阪杯','天皇賞（春）','宝塚記念')
        if year>=2017 and all(n in rows for n in spring):
            add('spring-triple','春古马三冠','2017 年大阪杯升为 GI 后，同年赢得大阪杯、春季天皇赏与宝冢纪念。',year,[rows[n] for n in spring],True)
        grand=('天皇賞（春）','宝塚記念','天皇賞（秋）','ジャパンカップ','有馬記念')
        if 1984<=year<2017 and all(n in rows for n in grand):
            add('middle-distance-sweep','古马中长距离 GI 全制霸','同年赢得当时古马中长距离路线的五场 GI：春季天皇赏、宝冢纪念、秋季天皇赏、日本杯与有马纪念。',year,[rows[n] for n in grand],True)
    for name,label in [('天皇賞（春）','春季天皇赏连霸'),('天皇賞（秋）','秋季天皇赏连霸'),('宝塚記念','宝冢纪念连霸'),('有馬記念','有马纪念连霸')]:
        years=[y for y,rows in sorted(by_year.items()) if name in rows]
        groups=[]
        for year in years:
            if groups and year==groups[-1][-1]+1: groups[-1].append(year)
            else: groups.append([year])
        for group in groups:
            if len(group)>1:
                add('consecutive-'+name,label,'连续 '+str(len(group))+' 年赢得同一赛事。',group[-1],[by_year[y][name] for y in group],True)
                found[-1]['years']=group
    return found


def annual_awards(awards,zh):
    grouped={}
    for award in awards:
        year=str(award.get('year',''))
        if not re.fullmatch(r'\d{4}',year): continue
        original=str(award.get('title',''))
        # The imported profiles normalize Japanese racing ages to the modern
        # system. Restore the original award's age when it predates 2001.
        if int(year)<=2000:
            normalized=unicodedata.normalize('NFKC',original)
            original=re.sub(r'([234])歳',lambda m:str(int(m[1])+1)+'歳',normalized)
        title=zh(original)
        institution='优骏奖' if int(year)<1987 else 'JRA 奖'
        key=institution+title
        item=grouped.setdefault(key,{'id':'award-'+str(len(grouped)),'category':'award','title':title,
            'years':[],'definition':institution+' · '+title+('，采用当年旧制年龄名称。' if int(year)<=2000 else '。'),
            'races':[],'sources':[{'label':'JRA 历年表彰资料','url':'https://www.jra.go.jp/gallery/jrasho/backnumber.html'}],
            'featured':'年度代表' in title})
        item['years'].append(int(year))
    return list(grouped.values())
