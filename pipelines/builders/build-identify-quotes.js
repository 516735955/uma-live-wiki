'use strict';
const fs=require('node:fs');
const path=require('node:path');
const base=path.resolve(__dirname,'../../data/sources');
const {voices}=require(path.join(base,'battle/voice-manifest.json'));
const {playableUma}=require(path.join(base,'battle/allowlists.json'));
const characters=JSON.parse(fs.readFileSync(path.join(base,'characters/character-index-data.js'),'utf8')
  .replace(/^window\.CHAR_INDEX\s*=\s*/,'').replace(/;\s*$/,''));
const names=characters.flatMap(c=>[c.ja,c.zh,c.en]).filter(n=>n?.length>1);
const everyday=new Set(['83289','83297','83298','83684','83685','83694','83700','83704']);
const exclude=/トレーナー|训练员|君の名前|你的名字|私の名前|我的名字|通知|任务|活动|登录|排行榜|商店|点击|按钮|礼物|数据|抽奖|好友|房间|购买|编成|ログイン|ストーリー|ミッション|お知らせ|新しい仲間|プレゼント|サポートカード|華麗なる一族|王国|一族|前辈|先輩|ちゃん[はがの]|[一-龥]同学|[一-龥]酱/;
const clean=s=>s?.replace(/<[^>]*>/g,'').replace(/\s+/g,' ').replace(/(?<=[^\x00-\x7F]) (?=[^\x00-\x7F])/g,'').trim();
const bank={};
const seen=new Set();
for(const id of playableUma){
  const list=[];
  for(const r of voices){
    if(r.character_id!==id||!r.audio_path)continue;
    const exception=everyday.has(r.id.split('-').at(-1));
    if(!exception&&!['home','outgame','training'].includes(r.category))continue;
    const ja=clean(r.japanese),zh=clean(r.chinese);
    const short=['v-1075-53651','v-1138-83245','v-1140-83282'].includes(r.id);
    if(!ja||!zh||ja===zh||(!short&&(ja.length<16||zh.length<9))||Math.max(ja.length,zh.length)>66||ja.length+zh.length>114)continue;
    if(exclude.test(ja+zh)||names.some(n=>ja.includes(n)||zh.includes(n))||seen.has(ja))continue;
    seen.add(ja);
    list.push({id:r.id,ja,zh,asset:r.audio_path});
  }
  if(!list.length)throw Error('No lines: '+id);
  bank[id]=list.sort((a,b)=>b.ja.length-a.ja.length).slice(0,18);
}
fs.writeFileSync(path.join(base,'battle/identify-voice-lines.json'),JSON.stringify(bank)+'\n');
console.log(Object.keys(bank).length,'speakers,',Object.values(bank).flat().length,'bilingual lines');
