'use strict';
const fs=require('node:fs');
const path=require('node:path');
const candidateRoot=path.resolve(process.argv[2] || path.resolve(__dirname,'../../data'));
const base=path.join(candidateRoot,'sources');
const {voices}=require(path.join(base,'battle/voice-manifest.json'));
const {playableUma}=require(path.join(base,'battle/allowlists.json'));
const characters=JSON.parse(fs.readFileSync(path.join(base,'characters/character-index-data.js'),'utf8')
  .replace(/^window\.CHAR_INDEX\s*=\s*/,'').replace(/;\s*$/,''));
const names=characters.flatMap(c=>[c.ja,c.zh,c.en]).filter(n=>n?.length>1);
const everyday=new Set(['83289','83297','83298','83684','83685','83694','83700','83704']);
// Names are filtered from the character index below. These colloquial aliases
// occur in otherwise suitable lines but still disclose the answer, so keep
// them in the same anonymisation boundary as official names.
const exclude=/トレーナー|训练员|君の名前|你的名字|私の名前|我的名字|通知|任务|活动|登录|排行榜|商店|点击|按钮|礼物|数据|抽奖|好友|房间|购买|编成|ログイン|ストーリー|ミッション|お知らせ|新しい仲間|プレゼント|サポートカード|華麗なる一族|王国|一族|前辈|先輩|ちゃん[はがの]|[一-龥]同学|[一-龥]酱|トップロード|Topload|托普罗德|カフェ|ブライアン|フラッシュ|ダイヤ|ファル子|ヘリオス|キング|ウララ|スペちゃん|アヤベ|ダンツ|タクト|タキオン|タルマエ|オルフェ|ブエナ|ライス|フジさん|ファイン|デジタル|ユキノ|ウインディ|マルゼン|マヤノ|グラス|エルちゃん|スズカ|ロイス|フライト|クリスエス|メサイア|クラウン|シオン|ミラクル|チャリングバク|バブル|ナカヤマ|グラン|ドトウ/;
const clean=s=>s?.replace(/<[^>]*>/g,'').replace(/\s+/g,' ').replace(/(?<=[^\x00-\x7F]) (?=[^\x00-\x7F])/g,'').trim();
// Reject identifying lines as a unit so the reveal and voice always agree.
const aliases=/マヤ|Maya|テイオー|帝王|マックイーン|麦昆|ターボ|涡轮|ルドルフ|鲁道夫|ゴルシ|小金船|マチタン|诗歌剧|スペさん|エルさん|(?<![ァ-ヴー])エル(?![ァ-ヴー])|小鹰|カレン|机伶|飞鹰子|バーボン|波旁|小特|小草|阿船|黄金船|オグリ|小栗|小玉|オペラオー|オペラさん|パーマー|タンホイザ|スカーレット|スカイさん|スカイちゃん|キタちゃん|キタサン|トウカイ|チケゾー|ネイチャ|バクシンオー|ゴールドシップ|ブルボン|ボーノ|ウオッカ|エアグルーヴ|アグネス|エアシャカール|シャカール|ドーベル|グルーヴ|シンボリ|ハヤヒデ|ダスカ|ゼファー|メジロ|目白|素质|鲁铎|好歌剧|皇帝|东商|大和|特别周|铃鹿|西野花|小北|小钻|神鹰|ヒシアマ|ハルウララ|ローレル/i;
const bank={};
const seen=new Set();
const seenIds=new Set();
const assetsRoot=process.env.UMA_BATTLE_ASSETS_DIR ? path.resolve(process.env.UMA_BATTLE_ASSETS_DIR) : null;
function checkAudio(asset,id) {
  if (!assetsRoot) return;
  const file=path.resolve(assetsRoot,asset);
  if (!file.startsWith(assetsRoot+path.sep) || !fs.statSync(file,{throwIfNoEntry:false})?.isFile())
    throw Error(`Missing voice asset ${id}: ${asset}`);
  if (fs.statSync(file).size < 32) throw Error(`Empty voice asset ${id}: ${asset}`);
}
for(const id of playableUma){
  const list=[];
  for(const r of voices){
    if(r.character_id!==id||!r.audio_path)continue;
    const exception=everyday.has(r.id.split('-').at(-1));
    if(!exception&&!['home','outgame','training'].includes(r.category))continue;
    const ja=clean(r.japanese),zh=clean(r.chinese);
    const short=['v-1075-53651','v-1138-83245','v-1140-83282'].includes(r.id);
    if(!ja||!zh||ja===zh||(!short&&(ja.length<16||zh.length<9))||Math.max(ja.length,zh.length)>66||ja.length+zh.length>114)continue;
    if(exclude.test(ja+zh)||aliases.test(ja+zh)||names.some(n=>ja.includes(n)||zh.includes(n))||seen.has(ja)||seen.has(zh))continue;
    if (seenIds.has(r.id)) throw Error(`Duplicate voice id ${r.id}`);
    checkAudio(r.audio_path,r.id);
    seen.add(ja);
    seen.add(zh);
    seenIds.add(r.id);
    list.push({id:r.id,ja,zh,asset:r.audio_path});
  }
  if(!list.length)throw Error('No lines: '+id);
  bank[id]=list.sort((a,b)=>b.ja.length-a.ja.length).slice(0,18);
}
const output=path.join(base,'battle/identify-voice-lines.json');
const temp=fs.mkdtempSync(path.join(path.dirname(output),'.identify-quotes-'));
try {
  const staged=path.join(temp,path.basename(output));
  fs.writeFileSync(staged,JSON.stringify(bank)+'\n',{mode:0o644,flag:'wx'});
  fs.renameSync(staged,output);
} finally { fs.rmSync(temp,{recursive:true,force:true}); }
console.log(Object.keys(bank).length,'speakers,',Object.values(bank).flat().length,'bilingual lines',assetsRoot?'with audio checks':'');
