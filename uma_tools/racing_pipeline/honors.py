"""Generate factual race achievements from dated wins and explicit award records."""
import re
import unicodedata

CLASSICS = ('皐月賞','東京優駿','菊花賞')
FRENCH_RACES = {
    'PRIX DU JOCKEY CLUB': '仏ダービー', 'QATAR PRIX DU JOCKEY CLUB': '仏ダービー',
    "PRIX DE L'ARC DE TRIOMPHE": '凱旋門賞', "QATAR PRIX DE L'ARC DE TRIOMPHE": '凱旋門賞',
    'PRIX DE DIANE': '仏オークス', 'PRIX DE DIANE LONGINES': '仏オークス',
    'PRIX VERMEILLE': 'ヴェルメイユ賞', 'QATAR PRIX VERMEILLE': 'ヴェルメイユ賞',
    'GRAND PRIX DE SAINT-CLOUD': 'サンクルー大賞', 'PRIX GANAY': 'ガネー賞',
    'PRIX EDMOND BLANC': 'エドモンブラン賞', 'PRIX HARCOURT': 'アルクール賞',
    'PRIX DU CONSEIL DE PARIS': 'コンセイユドパリ賞', 'PRIX GONTAUT-BIRON': 'ゴントービロン賞',
    "PRIX D'HEDOUVILLE": 'エドヴィル賞', "PRIX DU PRINCE D'ORANGE": 'プランスドランジュ賞',
    'PRIX ROYAL-OAK': 'ロワイヤルオーク賞'}
ALIASES = {'日本ダービー':'東京優駿','オークス':'優駿牝馬','ジャパンC':'ジャパンカップ',
           '天皇賞(春)':'天皇賞（春）','天皇賞(秋)':'天皇賞（秋）','天皇賞':'天皇賞',
           'スプリンターズS':'スプリンターズステークス','マイルチャンピオンシップ南部杯':'南部杯',
           '高松宮杯':'高松宮記念','サンケイ大阪杯':'大阪杯','産経大阪杯':'大阪杯','産經大阪杯':'大阪杯',
           'サンケイ賞オールカマー':'オールカマー','産経賞オールカマー':'オールカマー','産經賞オールカマー':'オールカマー',
           '共同通信杯4歳S':'共同通信杯','共同通信杯4歳ステークス':'共同通信杯',
           '共同通信杯3歳S':'共同通信杯','共同通信杯3歳ステークス':'共同通信杯',
           '報知杯弥生賞ディープインパクト記念':'弥生賞','報知杯弥生賞':'弥生賞',
           'サンスポ賞フローラS':'フローラステークス','フローラS':'フローラステークス',
           'ローズS':'ローズステークス','ローズステークス':'ローズステークス',
           '天皇赏(春)':'天皇賞（春）','天皇赏(秋)':'天皇賞（秋）',
           '皋月赏':'皐月賞','东京优骏':'東京優駿','菊花赏':'菊花賞','樱花赏':'桜花賞',
           '优骏牝马':'優駿牝馬','秋华赏':'秋華賞','宝冢纪念':'宝塚記念','有马纪念':'有馬記念',
           '柏纪念':'かしわ記念','帝王赏':'帝王賞','东京大赏典':'東京大賞典'}
ALIASES.update({'東京優駿(日本ダービー)':'東京優駿','東京優駿競走':'東京優駿',
    'ARIMA KINEN (GRAND PRIX)':'有馬記念',
    'QUEEN ELIZABETH 2 COMMEMORATIVE CUP':'エリザベス女王杯',
    'TOKYO YUSHUN (JAPANESE DERBY)':'東京優駿',
    'KIKUKA SHO (JAPANESE ST.LEGER)':'菊花賞',
    'クラスターC':'クラスターカップ', 'ダービーGP':'ダービーグランプリ',
    '横濱農林省賞典4歳呼馬':'皐月賞','横浜農林省賞典4歳呼馬':'皐月賞',
    '横濱農林省賞典四歳呼馬':'皐月賞','横浜農林省賞典四歳呼馬':'皐月賞',
    '京都農林省賞典四歳呼馬':'菊花賞','京都農林省賞典4歳呼馬':'菊花賞',
    '関西テレビ放送賞ローズステークス':'ローズステークス',
    '関西テレビ放送賞ローズS':'ローズステークス','ガネイ賞':'ガネー賞',
    'いちよう特別':'いちょう特別'})
ALIASES.update({
    'Manhattan Stakes': 'マンハッタンH',
    'Manhattan Handicap': 'マンハッタンH',
    'John Henry Turf Championship Stakes': 'オークツリー招待H',
    'Oak Tree Invitational Stakes': 'オークツリー招待H',
    'Christophe Clement Turf': 'ソードダンサーH',
    'Christophe Clement Turf Stakes': 'ソードダンサーH',
    'Sword Dancer Stakes': 'ソードダンサーH',
    'Sword Dancer Handicap': 'ソードダンサーH',
    'Sword Dancer Invitational': 'ソードダンサーH',
    'D. Wayne Lukas Stakes': 'サンタモニカハンデキャップ',
    'Santa Monica Stakes': 'サンタモニカハンデキャップ',
    'Santa Monica Handicap': 'サンタモニカハンデキャップ',
    '東海テレビ杯東海ステークス':'東海ステークス',
    '毎日放送賞スワンステークス':'スワンステークス','MBS賞スワンステークス':'スワンステークス',
    '農林水産省賞典札幌2歳ステークス':'札幌2歳ステークス',
    'テレビ西日本賞北九州記念':'北九州記念',
    '農林水産省賞典函館記念':'函館記念','農林水産省賞典小倉記念':'小倉記念',
    '農林水産省賞典新潟記念':'新潟記念','農林水産省賞典福島記念':'福島記念',
    '農林水産省賞典愛知杯':'愛知杯','トヨタ賞中京記念':'中京記念',
    'テレビ東京杯青葉賞':'青葉賞',
    'ニュージーランドトロフィー4歳ステークス':'ニュージーランドトロフィー',
    '日本短波賞':'ラジオNIKKEI賞','日本経済賞':'日経賞',
    '京王杯オータムハンデキャップ':'京成杯オータムハンデキャップ',
    'スポーツニッポン賞金杯':'京都金杯','日刊スポーツ賞金杯':'中山金杯',
    '京都3歳ステークス':'京都2歳ステークス',
    'ハリウッドターフクラブ賞':'京都大賞典',
    '名古屋優駿':'東海ダービー','東海優駿':'東海ダービー',
    '毎日放送賞京都4歳特別':'京都4歳特別',
    'ペガサスステークス':'チャーチルダウンズカップ','アーリントンカップ':'チャーチルダウンズカップ',
    '名古屋ChCシナモン賞(3':'名古屋ChCシナモン賞',
    '名古屋ChCミント賞(3)':'名古屋ChCミント賞',
    '名古屋ChCマスカット賞(':'名古屋ChCマスカット賞',
    '彩の国浦和記念':'浦和記念','NTV盃':'日本テレビ盃',
    '東海テレビ杯金鯱賞':'金鯱賞',
    '目黒記念(春)':'目黒記念',
    'デイリー杯3歳ステークス':'デイリー杯2歳ステークス',
    '東京3歳ステークス':'東京スポーツ杯2歳ステークス',
    '府中3歳ステークス':'東京スポーツ杯2歳ステークス',
    'ラジオたんぱ賞':'ラジオNIKKEI賞',
    'ラジオたんぱ杯3歳牝馬ステークス':'ホープフルステークス',
    'ラジオたんぱ杯3歳ステークス':'ホープフルステークス',
    'ラジオたんぱ杯2歳ステークス':'ホープフルステークス',
    'ラジオNIKKEI杯2歳ステークス':'ホープフルステークス',
    '朝日チャレンジカップ':'チャレンジカップ',
    'サンケイスポーツ賞4歳牝馬特別':'フローラステークス',
    'サンスポ賞4歳牝馬特別':'フローラステークス',
    'サンケイスポーツ賞フローラステークス':'フローラステークス',
    '報知杯4歳牝馬特別':'報知杯フィリーズレビュー',
    'フィリーズレビュー':'報知杯フィリーズレビュー',
    '中日スポーツ賞4歳ステークス':'ファルコンステークス',
    '阪神牝馬特別':'阪神牝馬ステークス',
    'サンケイスポーツ杯阪神牝馬特別':'阪神牝馬ステークス',
    'エンプレス杯(キヨフジ記念)':'エンプレス杯',
    'ジャパンダートダービー':'ジャパンダートクラシック',
    'ジャパンカップダート':'チャンピオンズカップ',
    '全日本3歳優駿':'全日本2歳優駿',
    'ラジオ日本賞セントライト記念':'セントライト記念',
    '東京中日スポーツ杯武蔵野ステークス':'武蔵野ステークス',
    'スポーツニッポン賞ステイヤーズステークス':'ステイヤーズステークス',
    'デイリー杯クイーンカップ':'クイーンカップ',
    'フジテレビ賞スプリングステークス':'スプリングステークス',
    'ローレル競馬場賞中山牝馬ステークス':'中山牝馬ステークス',
    '中日スポーツ賞ファルコンステークス':'ファルコンステークス',
    'サンケイスポーツ杯阪神牝馬ステークス':'阪神牝馬ステークス',
    '北海道新聞杯クイーンステークス':'クイーンステークス',
    'KBS京都賞ファンタジーステークス':'ファンタジーステークス',
    '農林水産省賞典阪神ジュベナイルフィリーズ':'阪神ジュベナイルフィリーズ',
    '農林水産省賞典鳴尾記念':'鳴尾記念',
    '朝日杯セントライト記念':'セントライト記念',
    'ラジオNIKKEI杯京都2歳ステークス':'京都2歳ステークス',
    '日刊スポーツ賞中山金杯':'中山金杯','スポーツニッポン賞京都金杯':'京都金杯',
    '東京スポーツ杯3歳ステークス':'東京スポーツ杯2歳ステークス',
    '京王杯3歳ステークス':'京王杯2歳ステークス',
    '京成杯3歳ステークス':'京王杯2歳ステークス',
    '函館3歳ステークス':'函館2歳ステークス',
    '新潟3歳ステークス':'新潟2歳ステークス',
    '札幌3歳ステークス':'札幌2歳ステークス',
    '小倉3歳ステークス':'小倉2歳ステークス',
    '京都牝馬特別':'京都牝馬ステークス',
    'テレビ東京賞3歳牝馬ステークス':'フェアリーステークス',
    '夕刊フジ賞クリスタルカップ':'クリスタルカップ',
    '夕刊フジ杯オパールステークス':'オパールステークス',
    '福島競馬場スタンド改築記念バーデンバーデンカップ':'バーデンバーデンカップ',
    '東京競馬場リニューアル記念':'メトロポリタンステークス',
    '東京競馬場グランドオープン記念':'メトロポリタンステークス',
    '近代競馬150周年記念2012フェアウェルステークス':'フェアウェルステークス',
    '青函トンネル開通記念':'巴賞',
    '時事通信杯フラワーカップ':'フラワーカップ',
    '阪神3歳牝馬ステークス':'阪神ジュベナイルフィリーズ',
    '阪神3歳ステークス':'阪神ジュベナイルフィリーズ',
    '朝日杯3歳ステークス':'朝日杯フューチュリティステークス',
    '朝日盃3歳ステークス':'朝日杯フューチュリティステークス',
    'アイルランドトロフィー府中牝馬ステークス':'府中牝馬ステークス',
    'ドバイワールドC':'ドバイワールドカップ','ドバイWC':'ドバイワールドカップ',
    '香港国際カップ':'香港カップ',
    'ドバイデューティーフリー':'ドバイターフ','ドバイデューティフリー':'ドバイターフ',
    'サウジC':'サウジカップ','BCクラシック':'ブリーダーズカップクラシック',
    'ブリーダーズCクラシック':'ブリーダーズカップクラシック',
    'BCフィリー&メアター':'ブリーダーズカップフィリー&メアターフ',
    'BCフィリー&メアターフ':'ブリーダーズカップフィリー&メアターフ',
    'BCF&Mターフ':'ブリーダーズカップフィリー&メアターフ',
    'ドバイシーマC':'ドバイシーマクラシック',
    'AJCC':'アメリカジョッキークラブカップ',
    'フラワーボウル招待':'フラワーボウル招待ステークス','フラワーボウル招待S':'フラワーボウル招待ステークス',
    'JCゴールドC':'ジョッキークラブゴールドカップ','ジョッキークラブゴールドC':'ジョッキークラブゴールドカップ',
    'キングジョージVI世&クイーンエリザベスダイヤモンドステークス':'キングジョージVI世&クイーンエリザベスステークス',
    '鳴尾記念':'鳴尾記念'})

def race_name(value,course='',day=''):
    value=unicodedata.normalize('NFKC',str(value or '')).strip()
    named_class=re.fullmatch(r'(.+?)\s+[123]勝(?:クラス)?',value)
    if named_class and not re.fullmatch(r'\d+歳(?:以上)?',named_class[1]):value=named_class[1]
    value=FRENCH_RACES.get(re.sub(r'\s+', ' ', value.replace('’', "'")).upper(), value)
    value=re.sub(r'^サマー(?:スプリント|マイル|2000)シリーズ\s*','',value)
    value=re.sub(r'^農林水産(?:大臣|省)賞典\s*','',value)
    value=re.sub(r'\s*[（(][^()（）]*トライアル[)）]\s*', '', value)
    value=re.sub(r'^Road to JBC\s*','',value)
    if re.fullmatch(r'\d{4}\s*フェアウェルステークス',value):
        return 'フェアウェルステークス'
    if value.startswith('中日新聞杯 ') and '名古屋大賞典' in value:value='名古屋大賞典'
    value=re.sub(r'[\[(【（(](?:中央交流|指定交流|国際交流|国際指定交流|トキノミノル記念)[\])】）)]','',value).strip()
    if value.startswith('JBC2歳優駿('):value='JBC2歳優駿'
    if value=='りんどう特別' and course=='大井':
        return 'りんどう特別（大井）'
    if (course in ['佐賀','荒尾','中津'] or course=='小倉' and day and day<'1997-01-01') and (value=='たんぽぽ賞' or value.startswith('たんぽぽ賞九州産馬')):
        return '九州産馬4歳ChS'
    if value=='金杯':
        if course in ['中山','東京']:return '中山金杯'
        if course=='京都':return '京都金杯'
    if value=='ホープフルステークス' and course=='中山' and day and day<'2014-01-01':
        return 'ホープフルステークス（中山・旧オープン）'
    if value=='3歳牝馬ステークス' and course=='中山' and '1984-01-01'<=day<'1994-01-01':
        return 'フェアリーステークス'
    return ALIASES.get(value,ALIASES.get(re.sub(r'\s+','',value),value))

def ramonu_complete_triple(records):
    """Select Ramonu's six 1986 wins using the shared historical race aliases."""
    names = {race_name(name) for name in ['報知杯4歳牝馬特別', '桜花賞', 'サンケイスポーツ賞4歳牝馬特別',
                                         '優駿牝馬', 'ローズステークス', 'エリザベス女王杯']}
    return [row for row in records if row.get('id') and row['date'].startswith('1986-')
            and str(row.get('place')) == '1' and race_name(row.get('original_name', row.get('race', ''))) in names]


def achievements(records,complete_career=False):
    records = [row for row in records if str(row.get('place')) not in ['取消', '除外', '競走除外', '出走取消'] and row.get('started') is not False]
    wins=[r for r in records if str(r.get('place'))=='1']
    by_year={}
    for row in wins:
        year=int(row['date'][:4]);name=race_name(row.get('original_name',row.get('race','')))
        by_year.setdefault(year,{})[name]=row
    found=[]
    def add(key,title,definition,year,rows,featured=False):
        found.append({'id':key+'-'+str(year),'category':'achievement','title':title,'years':[year],
            'definition':definition,'races':[{'id':r['id'],'label':r['date']+' '+r['race']} for r in rows if r.get('id')],
            'sources':list({r['source_url']:{'label':'生涯赛绩来源','url':r['source_url']}
                            for r in rows if not r.get('id') and r.get('source_url')}.values()),'featured':featured})
    for year,rows in sorted(by_year.items()):
        for name, key, title, definition in [
            ('仏ダービー', 'french-derby', '法国德比马', '赢得法国德比（赛马俱乐部赏）。'),
            ('愛ダービー', 'irish-derby', '爱尔兰德比马', '赢得爱尔兰德比。'),
            ('英ダービー', 'british-derby', '英国德比马', '赢得英国德比。'),
            ('独ダービー', 'german-derby', '德国德比马', '赢得德国德比。'),
            ('伊ダービー', 'italian-derby', '意大利德比马', '赢得意大利德比。'),
            ('NZダービー', 'nz-derby', '新西兰德比马', '赢得新西兰德比。'),
            ('AJCダービー', 'australian-derby', '澳洲德比马', '赢得澳洲德比。'),
            ('英2000ギニー', 'british-guineas', '英国二千坚尼冠军', '赢得英国经典赛二千坚尼锦标。'),
            ('英セントレジャー', 'british-stleger', '英国圣烈治锦标冠军', '赢得英国经典赛圣烈治锦标。'),
            ('仏オークス', 'french-oaks', '法国橡树大赛冠军', '赢得法国橡树大赛（黛安赏）。'),
            ('凱旋門賞', 'arc-winner', '凯旋门赏冠军', '赢得凯旋门赏。')]:
            if name in rows:
                add(key, title, definition, year, [rows[name]])
        for name, key, title, definition in [
            ('仏ダービー', 'french-irish-derby', '法爱德比双冠', '同年赢得法国德比与爱尔兰德比。'),
            ('英ダービー', 'british-irish-derby', '英爱德比双冠', '同年赢得英国德比与爱尔兰德比。')]:
            if name in rows and '愛ダービー' in rows:
                add(key, title, definition, year, [rows[name], rows['愛ダービー']], True)
        if '東京優駿' in rows:
            before = [row for row in records if row['date'] <= rows['東京優駿']['date']]
            undefeated = complete_career and bool(before) and all(str(row.get('place')) == '1' for row in before)
            add('derby','不败德比马' if undefeated else '德比马','赢得东京优骏（日本德比）。'+('截至德比夺冠时保持生涯全胜。' if undefeated else ''),year,[rows['東京優駿']])
        for name, key, title in [('皐月賞','satsuki','皋月赏马'),('桜花賞','sakura','樱花赏马'),
                                 ('優駿牝馬','oaks','橡树马'),('菊花賞','kikuka','菊花赏马')]:
            if name in rows:
                add(key,title,'赢得'+{'皐月賞':'皋月赏','桜花賞':'樱花赏','優駿牝馬':'优骏牝马（日本橡树大赛）','菊花賞':'菊花赏'}[name]+'。',year,[rows[name]])
        classics=[rows[n] for n in CLASSICS if n in rows]
        if len(classics)==3:
            final=rows['菊花賞']['date']
            before=[r for r in records if r['date']<=final]
            undefeated=complete_career and bool(before) and all(str(r.get('place'))=='1' for r in before)
            add('triple','不败三冠' if undefeated else '经典三冠',
                '同年赢得皋月赏、东京优骏和菊花赏。'+('截至三冠达成时保持生涯全胜。' if undefeated else ''),year,classics,True)
        elif len(classics)==2:
            final=max(r['date'] for r in classics)
            before=[r for r in records if r['date']<=final]
            undefeated=complete_career and bool(before) and all(str(r.get('place'))=='1' for r in before)
            spring = all(name in rows for name in CLASSICS[:2])
            title = ('不败春季二冠' if undefeated else '春季二冠') if spring else ('不败二冠' if undefeated else '经典二冠')
            definition = '同年赢得皋月赏与东京优骏（日本德比）。' if spring else '同年赢得经典三冠中的两场比赛。'
            add('double',title,definition+('截至二冠达成时保持生涯全胜。' if undefeated else ''),year,classics,True)
        female=('桜花賞','優駿牝馬','エリザベス女王杯' if year<1996 else '秋華賞')
        if all(n in rows for n in female):
            before=[r for r in records if r['date']<=rows[female[-1]]['date']]
            undefeated=complete_career and bool(before) and all(str(r.get('place'))=='1' for r in before)
            add('female-triple','不败牝马三冠' if undefeated else '牝马三冠',
                '同年赢得樱花赏、优骏牝马和'+('伊丽莎白女王杯。1996 年起第三关改为秋华赏。' if year<1996 else '秋华赏。')+('截至三冠达成时保持生涯全胜。' if undefeated else ''),year,[rows[n] for n in female],True)
        elif len([name for name in female if name in rows])==2:
            pair=[rows[name] for name in female if name in rows]
            before=[row for row in records if row['date']<=max(entry['date'] for entry in pair)]
            undefeated=complete_career and bool(before) and all(str(row['place'])=='1' for row in before)
            add('female-double','不败牝马二冠' if undefeated else '牝马二冠','同年赢得牝马三冠中的两场比赛。'+('截至二冠达成时保持生涯全胜。' if undefeated else ''),year,pair,True)
        if all(name in rows for name in ['NHKマイルカップ','東京優駿']):
            add('mile-derby','变则二冠','同年赢得NHK一哩杯与东京优骏（日本德比）。',year,[rows[name] for name in ['NHKマイルカップ','東京優駿']],True)
        if all(name in rows for name in ['桜花賞','NHKマイルカップ']):
            add('spring-mile-double','三岁春季一哩二冠','同年赢得樱花赏与 NHK 一哩杯。',year,[rows[name] for name in ['桜花賞','NHKマイルカップ']],True)
            found[-1]['sources'].append({'label':'JRA · 三岁春季一哩二冠','url':'https://www.jra.go.jp/datafile/seiseki/g1/nmc/result/nmc2005.html'})
        if all(n in rows for n in ['天皇賞（春）','天皇賞（秋）']):
            add('tenno-year','同年春秋天皇赏制霸','在同一年赢得春季与秋季天皇赏。',year,[rows[n] for n in ['天皇賞（春）','天皇賞（秋）']],True)
        for key,title,names,definition in [
            ('grandprix-year','春秋大奖赛制霸',('宝塚記念','有馬記念'),'同年赢得宝冢纪念与有马纪念。'),
            ('mile-year','春秋一哩制霸',('安田記念','マイルチャンピオンシップ'),'同年赢得安田纪念与一哩冠军赛。'),
            ('sprint-year','春秋短途制霸',('高松宮記念','スプリンターズステークス'),'同年赢得高松宫纪念与短途马锦标。高松宫赛于 1996 年改为短途 GI。')]:
            if all(n in rows for n in names) and (key!='sprint-year' or year>=1996):
                add(key,title,definition,year,[rows[n] for n in names],True)
        autumn=('天皇賞（秋）','ジャパンカップ','有馬記念')
        if all(n in rows for n in autumn):
            add('autumn-triple','秋古马三冠','同年赢得秋季天皇赏、日本杯与有马纪念。',year,[rows[n] for n in autumn],True)
        spring=('大阪杯','天皇賞（春）','宝塚記念')
        if year>=2017 and all(n in rows for n in spring):
            add('spring-triple','春古马三冠','2017 年大阪杯升为 GI 后，同年赢得大阪杯、春季天皇赏与宝冢纪念。',year,[rows[n] for n in spring],True)
        grand=('天皇賞（春）','宝塚記念','天皇賞（秋）','ジャパンカップ','有馬記念')
        if 1984<=year<2017 and all(n in rows for n in grand):
            add('middle-distance-sweep','古马中长距离 GI 全制霸','同年赢得当时古马中长距离路线的五场 GI：春季天皇赏、宝冢纪念、秋季天皇赏、日本杯与有马纪念。',year,[rows[n] for n in grand],True)
    for key, title, names, definition, first_year in [
        ('tenno-career','生涯春秋天皇赏制霸',('天皇賞（春）','天皇賞（秋）'),'生涯先后赢得春季与秋季天皇赏，跨年达成。',0),
        ('grandprix-career','生涯大奖赛双制霸',('宝塚記念','有馬記念'),'生涯先后赢得宝冢纪念与有马纪念，跨年达成。',0),
        ('mile-career','生涯春秋一哩制霸',('安田記念','マイルチャンピオンシップ'),'生涯先后赢得安田纪念与一哩冠军赛，跨年达成。',1984),
        ('sprint-career','生涯春秋短途制霸',('高松宮記念','スプリンターズステークス'),'生涯先后赢得高松宫纪念与短途马锦标，跨年达成。只计算高松宫纪念自 1996 年改为短途 GI 后的胜利。',1996)]:
        first = [min((row for year, rows in by_year.items() for name, row in rows.items()
                      if name == target and year >= first_year), key=lambda row: row['date'], default=None) for target in names]
        if all(first) and first[0]['date'][:4] != first[1]['date'][:4]:
            first.sort(key=lambda row: row['date'])
            years = sorted({int(row['date'][:4]) for row in first})
            add(key,title,definition,years[-1],first,True)
            found[-1]['years'] = years
    grandprix=sorted((2*year+(0 if name=='宝塚記念' else 1),row) for year,rows in by_year.items() for name,row in rows.items() if name in ['宝塚記念','有馬記念'])
    streak=[]
    for season,row in grandprix:
        if streak and season!=streak[-1][0]+1:streak=[]
        streak.append((season,row))
        if len(streak)==3:
            add('grandprix-three','大奖赛三连霸','连续三个春秋大奖赛档期获胜，按每年宝冢纪念、有马纪念的顺序计算。',int(row['date'][:4]),[entry[1] for entry in streak],True)
            found[-1]['years']=sorted({int(entry[1]['date'][:4]) for entry in streak})
    tennos=sorted((2*year+(0 if name=='天皇賞（春）' else 1),row) for year,rows in by_year.items() for name,row in rows.items() if name in ['天皇賞（春）','天皇賞（秋）'])
    groups=[]
    for season,row in tennos:
        if groups and season==groups[-1][-1][0]+1:groups[-1].append((season,row))
        else:groups.append([(season,row)])
    for group in groups:
        if len(group)<2 or len(group)==2 and group[0][0]//2==group[1][0]//2:continue
        add('tenno-consecutive','天皇赏连霸','连续 '+str(len(group))+' 个春秋天皇赏档期获胜，按每年春季、秋季的顺序计算。',int(group[-1][1]['date'][:4]),[entry[1] for entry in group],True)
        found[-1]['years']=sorted({int(entry[1]['date'][:4]) for entry in group})
    for name,label in [('天皇賞（春）','春季天皇赏连霸'),('天皇賞（秋）','秋季天皇赏连霸'),('宝塚記念','宝冢纪念连霸'),('有馬記念','有马纪念连霸'),
                       ('安田記念','安田纪念连霸'),('マイルチャンピオンシップ','一哩冠军赛连霸'),('スプリンターズステークス','短途马锦标连霸'),
                       ('エリザベス女王杯','伊丽莎白女王杯连霸'),('ジャパンカップ','日本杯连霸'),('東京大賞典','东京大赏典连霸'),('帝王賞','帝王赏连霸'),('かしわ記念','柏纪念连霸'),
                       ('凱旋門賞','凯旋门赏连霸'),('共和国大統領賞','共和国大统领赏连霸'),('ミラノ大賞','米兰大赏连霸')]:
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


def included_achievement(honor, honors, featured_only=False):
    """Keep family milestones distinct and prefer specific overlapping achievements."""
    if honor['category'] != 'achievement':
        return False
    ids = {row['id'] for row in honor['races']}
    if not ids:
        return False
    for other in honors:
        if other is honor or other['category'] != 'achievement' or other.get('scope') != honor.get('scope'):
            continue
        if featured_only and not other.get('featured'):
            continue
        other_ids = {row['id'] for row in other['races']}
        if ids < other_ids or ids == other_ids and honor['id'].startswith('tenno-career-') and other['id'].startswith('tenno-consecutive-'):
            return True
    return False


def connect_achievements(catalog):
    """Link achieved honors to their actual races and constituent race series."""
    races, events = catalog['races'], catalog['events']
    combinations = {}
    for race in races.values():
        race.pop('achievements', None)
    for event in events.values():
        event.pop('combinations', None)
    for horse in catalog['horses'].values():
        honors = [honor for honor in horse.get('honors', []) if honor['category'] == 'achievement']
        race_sets = {honor['id']: {row['id'] for row in honor['races']} for honor in honors}
        for honor in honors:
            ids = race_sets[honor['id']]
            if not ids:
                continue
            if not included_achievement(honor, honors):
                for race_id in sorted(ids):
                    if race_id in races:
                        races[race_id].setdefault('achievements', []).append({
                            'horse_id': horse['id'], 'horse': horse['zh'], 'honor_id': honor['id'],
                            'title': honor['title'], 'years': honor['years']})
            series = tuple(dict.fromkeys(races[row['id']]['event_id'] for row in honor['races']
                                         if row['id'] in races and races[row['id']].get('event_id') in events))
            if len(series) < 2:
                continue
            key = (honor['title'], honor['definition'], tuple(sorted(series)))
            entry = combinations.setdefault(key, {'title': honor['title'], 'definition': honor['definition'],
                'events': [{'id': event_id, 'label': events[event_id]['zh']} for event_id in series]})
    for (_, _, series), entry in combinations.items():
        for event_id in series:
            events[event_id].setdefault('combinations', []).append(entry)


def annual_awards(awards,zh):
    grouped={}
    expanded=[]
    for award in awards:
        for title in re.split(r'[/／]',str(award.get('title',''))):
            expanded.append({**award,'title':title})
    for award in expanded:
        year=str(award.get('year',''))
        if not re.fullmatch(r'\d{4}',year): continue
        original=str(award.get('title',''))
        # The imported profiles normalize Japanese racing ages to the modern
        # system. Restore the original award's age when it predates 2001.
        normalized=unicodedata.normalize('NFKC',original)
        dirt_special=bool(re.fullmatch(r'(?:D|ダート)グレード競走特別賞(?:馬)?',normalized))
        nar='NAR' in normalized or dirt_special or award.get('institution')=='NAR 大奖'
        if dirt_special:original='ダートグレード競走特別賞馬'
        if int(year)<=2000 and not nar and award.get('age_system')!='original' and not award.get('institution'):
            normalized=unicodedata.normalize('NFKC',original)
            original=re.sub(r'([234])歳',lambda m:str(int(m[1])+1)+'歳',normalized)
        original=re.sub(r'^NAR\s*','',unicodedata.normalize('NFKC',original)) if nar else original
        original=re.sub(r'^(?:サラブレッド)?(\d+歳(?:以上)?)最優秀(牡馬|牝馬|馬)$',r'最優秀\1\2',original)
        title=zh(original)
        institution=award.get('institution') or ('NAR 大奖' if nar else '启众社奖' if int(year)<=1971 else '优骏奖' if int(year)<1987 else 'JRA 奖')
        key=institution+title
        item=grouped.setdefault(key,{'id':'award-'+str(len(grouped)),'category':'award','title':title,
            'years':[],'definition':institution+' · '+title+('，采用当年旧制年龄名称。' if int(year)<=2000 and institution in ['JRA 奖','优骏奖','启众社奖','NAR 大奖'] else '。'),
            'races':[],'sources':[{'label':'年度表彰资料','url':award.get('source') or 'https://www.jra.go.jp/gallery/jrasho/backnumber.html'}],
            'featured':'年度代表' in title})
        if int(year) not in item['years']:item['years'].append(int(year))
        source={'label':'年度表彰资料','url':award.get('source') or 'https://www.jra.go.jp/gallery/jrasho/backnumber.html'}
        if source not in item['sources']:item['sources'].append(source)
    for award in grouped.values():award['years'].sort()
    return list(grouped.values())
