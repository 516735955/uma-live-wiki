'use strict';

// Poll upstream indexes only. Media and its role mapping come from the site's asset directory.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createStore, configFrom, assetPath } = require('../battle-store');
const { createDeck } = require('../battle-anti-cheat');
const { extend } = require('../battle-catalog');
const { isDeepStrictEqual } = require('node:util');
const modes = ['models','chara-voice','chara-solo','song'];
const files = ['model_manifest','voice_manifest','solo_manifest','song_pool'];
const read = file => JSON.parse(fs.readFileSync(file,'utf8'));
function commit(file, body) {
  const tmp = file + '.new';
  fs.writeFileSync(tmp, JSON.stringify(body));
  fs.renameSync(tmp,file);
}
function check(ok, reason) {
  if (!ok) throw new Error(reason);
}

async function inspect(dir) {
  const get = async url => {
    const res = await fetch(url,{signal:AbortSignal.timeout(20000)});
    check(res.ok, url+' HTTP '+res.status);
    return res.json();
  };
  const [version,roles,live,models] = await Promise.all([
    get('https://uma.0xcjy.top/data/_version.json'), get('https://uma.0xcjy.top/api/characters'),
    get('https://uma.0xcjy.top/data/live/catalog.json'), get('https://umadle.me/models/index.json')
  ]);
  const current = { version:version.version, roles:roles.map(r=>r.id), voices:roles.map(r=>[r.id,r.voiceCount]),
    live:live.songs.map(s=>s.musicId), models };
  current.racewear = roles.flatMap(({id,stageImagePath}) =>
    stageImagePath?.endsWith('_'+id+'01.png') ? [[id,id*100+1]] : []);
  const file = path.join(dir,'sources.json');
  check(current.voices.every(([,count])=>Number.isInteger(count) && count>=0),'invalid voice counts');
  const previous = fs.existsSync(file) ? read(file) : {};
  for (const kind of ['roles','live','models']) {
    const names = new Set(current[kind]);
    check(names.size > 0 && (previous[kind]||[]).every(key=>names.has(key)),kind+' catalog decreased');
    console.log(kind,names.size,'added',names.size-(previous[kind]?.length||0));
  }
  const mapped = new Map(current.racewear);
  check(!previous.racewear?.some(([id,costume])=>mapped.get(id)!==costume),'racewear mapping changed');
  console.log('original racewear identifiers',mapped.size);
  const byId = new Map(current.voices);
  check(!previous.voices?.some(([id,count])=>byId.get(id)<count),'voice catalog decreased');
  check(current.version && roles.every(role=>Number.isInteger(role.id)),'invalid catalog');
  console.log('version',current.version,'voice counts changed',!isDeepStrictEqual(previous.voices,current.voices));
  if (!isDeepStrictEqual(previous,current)) commit(file,current);
  return current;
}

function publish(data, assetsDir, source, incoming) {
  const file = path.join(assetsDir,'_manifests','published.json');
  const previous = fs.existsSync(file) ? read(file) : {};
  const updated = structuredClone(previous);
  const catalog = read(path.join(data,'battle','model_manifest.json'));
  const codes = new Map(catalog.characters.map(c=>[c.character_id,c.chara_num_id]));
  const has = id => codes.has(id) && source.roles.includes(codes.get(id));
  const audio = name => {
    const item = assetPath(assetsDir,name);
    check(item,'missing track');
    const dur = Number(execFileSync('ffprobe',['-v','error','-show_entries','format=duration','-of','csv=p=0',item.file],{timeout:20000}));
    check(dur>0 && dur<1800,'bad duration');
    const pcm = execFileSync('ffmpeg',['-nostdin','-v','error','-xerror','-i',item.file,'-map','0:a:0','-ac','1','-ar','4000','-f','s16le','-'],{timeout:60000,maxBuffer:16*1024*1024});
    const loud = new Set();
    for(let i=0;i+1<pcm.length;i+=2) if(Math.abs(pcm.readInt16LE(i))>400) loud.add(Math.floor(i/800));
    check(loud.size>2,'silent track');
    return { dur, loud };
  };
  const poolIds = new Set(read(path.join(data,'battle','song_pool.json')).songs.map(row=>row.id));
  for (const [id,name] of Object.entries(incoming.portraits || {})) {
    check(has(id) && ['png','webp'].some(ext=>name==='portraits/'+codes.get(id)+'01.'+ext),'invalid portrait mapping');
    if (previous.portraits?.[id]===name) continue;
    const img = assetPath(assetsDir,name,{ '.png':'image/png','.webp':'image/webp' });
    check(img,'missing portrait');
    execFileSync('ffmpeg',['-v','error','-xerror','-i',img.file,'-frames:v','1','-f','null','-'],{timeout:10000});
    updated.portraits ??= {};
    check(!updated.portraits[id] || updated.portraits[id] === name,'changed portrait');
    updated.portraits[id] = name;
  }
  for (const [i,mode] of modes.entries()) {
    if (!incoming[mode]?.length) continue;
    const key = ['models','voices','songs','songs'][i];
    const rows = extend(read(path.join(data,'battle',files[i]+'.json')),mode,previous)[key];
    const identities = row => mode==='models' ? row.character_id : mode==='chara-solo' ? String(row.live_id) : row.id;
    const seen = new Map(rows.map(r=>[identities(r),r]));
    for (const row of incoming[mode]) {
      const id = identities(row);
      check(id && !row.answerId && !row.characterId && !row.file && !row.path, 'invalid row');
      if (previous[mode]?.some(r=>isDeepStrictEqual(r,row))) continue;
      const known = seen.get(id);
      if (mode==='models' || mode==='chara-voice')
        check(has(row.character_id) && codes.get(row.character_id)===row.chara_num_id,'unknown character');
      if (mode==='models') {
        const previousNames = new Set(known?.variants.map(v=>v.outfit));
        check(row.variants.length,'empty model');
        for (const item of row.variants) {
          const model = assetPath(assetsDir,item.path,{'.glb':'model/gltf-binary'});
          const name = path.basename(item.path,'.glb');
          check(model && name.startsWith(row.chara_num_id+' ') && name.endsWith(' - '+item.outfit)
            && source.models.includes(name) && !previousNames.has(item.outfit),'ambiguous model');
          const bytes = fs.readFileSync(model.file);
          check(bytes.toString('ascii',0,4)==='glTF' && bytes.readUInt32LE(4)===2 && bytes.readUInt32LE(8)===bytes.length,'invalid GLB');
          const body = JSON.parse(bytes.toString('utf8',20,20+bytes.readUInt32LE(12)));
          check(body.skins?.length && body.meshes?.length && !body.buffers.some(b=>b.uri) && !body.images?.some(b=>b.uri),'invalid model resources');
          if (item.originalLabel) check(item.costumeId===row.chara_num_id*100+1 && typeof item.originalLabel==='string','invalid costume');
          previousNames.add(item.outfit);
        }
      } else if (mode==='chara-solo') {
        check(source.live.some(v=>String(v)===id) && row.singers.length && row.song_id &&
          (!known || (known.song_id===row.song_id && known.oke_path===row.oke_path)), 'unknown song');
        const singers = new Set(known?.singers.map(s=>s.character_id));
        const backing = audio(row.oke_path);
        for (const singer of row.singers) {
          check(has(singer.character_id) && codes.get(singer.character_id)===singer.chara_num_id &&
            !singers.has(singer.character_id) && singer.audio_path==='solo/'+id+'/chara_'+singer.chara_num_id+'.mp3','invalid singer');
          singers.add(singer.character_id);
          const {dur,loud} = audio(singer.audio_path);
          check(singer.active_segments?.length && singer.active_segments.every(([start,end])=>
            start>=0 && end>start && end<=Math.min(dur,backing.dur)+0.1 && [...loud].some(n=>n>=start*10 && n<=start*10+4)), 'invalid vocal window');
        }
      } else if (mode==='chara-voice') {
        check(!known && row.audio_path.startsWith('voice/'+row.chara_num_id+'/') && row.japanese,'invalid voice');
        const {dur,loud} = audio(row.audio_path);
        check(Math.abs(dur-row.duration_sec)<0.25 && Math.min(...loud)<6,'invalid voice onset');
      } else {
        const track = read(path.join(assetsDir,'song','index.json')).tracks[row.track_id];
        check(!known && /^\d+$/.test(row.track_id) && row.title && track && !track.excerpt && !row.preview,'invalid recording');
        const {dur} = audio(track.file);
        check(dur>10 && Math.abs(dur-track.duration_sec)<0.25,'short recording');
      }
      seen.set(id,row);
      (updated[mode] ??= []).push(row);
    }
  }
  if (isDeepStrictEqual(updated,previous)) return false;
  const store = createStore(data,{assetsDir,additions:updated});
  const original = createStore(data,{assetsDir,additions:previous});
  try {
    const playable = new Set(store.umaAnswers().map(row=>row.id));
    for (const row of [...(incoming.models||[]), ...(incoming['chara-voice']||[])])
      check(playable.has(row.character_id),'missing role or model');
    for (const row of incoming['chara-solo']||[])
      check(poolIds.has(row.song_id) && row.singers.every(s=>playable.has(s.character_id)),'unmapped solo');
    for (const mode of modes.slice(1)) for (const timeLimit of [0,2,5,10]) {
      const pool = {mode,timeLimit};
      check(store.pool(pool).length>=original.pool(pool).length,'pool decreased');
      for (const answerMode of ['choice','blind']) for (const play of mode==='chara-solo'?['standard','race']:['standard']) {
        const config = configFrom({mode,timeLimit,answerMode,play});
        const round = createDeck(store.pool(config),config,mode==='song'?[]:store.umaAnswers())();
        check(round && round.correct.length===(play==='race'?2:1) && round.options.length===(answerMode==='choice'?4:0),'invalid question');
      }
    }
    commit(file,updated);
    return true;
  } finally { original.close(); store.close(); }
}
async function main() {
  const root = process.env.UMA_BATTLE_ASSETS_DIR;
  const dir = path.join(root,'_manifests');
  fs.mkdirSync(dir,{recursive:true});
  const source = await inspect(dir);
  const input = path.join(dir,'additions.json');
  const incoming = fs.existsSync(input) ? read(input) : {};
  const data = path.resolve(__dirname,'../../data');
  const wardrobe = new Map(source.racewear);
  const catalog = read(path.join(data,'battle','model_manifest.json'));
  for (const {character_id:id,chara_num_id:num} of catalog.characters) {
    if (!wardrobe.has(num) || incoming.portraits?.[id]) continue;
    const files = ['png','webp'].map(ext=>'portraits/'+wardrobe.get(num)+'.'+ext)
      .filter(file=>fs.existsSync(path.join(root,file)));
    check(files.length < 2,'duplicate portrait for '+num);
    if (files.length) (incoming.portraits ??= {})[id]=files[0];
  }
  if (Object.keys(incoming).length) console.log('published',publish(data,root,source,incoming));
  else console.log('No additional site assets staged');
}
module.exports = { publish, inspect };
if (require.main===module) main().catch(e=>{ console.error(e.message);process.exitCode=1; });
