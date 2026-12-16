'use strict';

// Poll upstream indexes only. Media and its role mapping come from the site's asset directory.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');
const { createStore, configFrom, assetPath } = require('../../src/battle/server/battle-store.js');
const { createDeck } = require('../../src/battle/server/battle-anti-cheat.js');
const { extend } = require('../../src/battle/server/battle-catalog.js');
const { isDeepStrictEqual } = require('node:util');
const modes = ['models','chara-voice','chara-solo','song'];
const files = ['model-manifest','voice-manifest','solo-manifest','song-pool'];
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
  const current = { version:version.version,
    characters:roles.map(({id,name,voiceActor})=>({id,name,voiceActor})),
    roles:roles.map(r=>r.id), voices:roles.map(r=>[r.id,r.voiceCount]),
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
  const catalog = read(path.join(data,'sources/battle','model-manifest.json'));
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
  const poolIds = new Set(read(path.join(data,'sources/battle','song-pool.json')).songs.map(row=>row.id));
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
    const rows = extend(read(path.join(data,'sources/battle',files[i]+'.json')),mode,previous)[key];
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
        const track = read(path.join(assetsDir,'song','full','index.json')).tracks[row.track_id];
        check(!known && /^\d+$/.test(row.track_id) && row.title && track?.complete && track.bitrate===128000 && !row.preview,'invalid recording');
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
    for (const mode of modes.slice(1).filter(key=>incoming[key]?.length)) for (const timeLimit of [0,2,5,10]) {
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
// Collect additions from the site's existing import manifests. A catalog entry
// without a local media file must never become a playable question.
function collect(data, root, source, cursor) {
  const dir = path.join(root,'_manifests');
  const at = name => path.join(dir,name+'.json');
  const previous = fs.existsSync(at('published')) ? read(at('published')) : {};
  const saved = cursor && fs.existsSync(at('inventory')) ? read(at('inventory')) : null;
  const stamps = {};
  function changed(key,file) {
    const info = fs.statSync(file,{throwIfNoEntry:false});
    stamps[key] = info ? [info.ino,info.size,info.mtimeMs].join('/') : null;
    if (!saved) return true;
    if (!saved.stamps) return !!info && info.mtimeMs>fs.statSync(at('inventory')).mtimeMs;
    return stamps[key]!==saved.stamps[key];
  }
  const incoming = changed('additions',at('additions')) && fs.existsSync(at('additions')) ? read(at('additions')) : {};
  const catalog = read(path.join(data,'sources/battle','model-manifest.json'));
  const codes = new Map(catalog.characters.map(c=>[c.character_id,c.chara_num_id]));
  const counts = {...saved?.files};
  const gaps = structuredClone(saved?.missing || {});
  const pending = {};
  const modelFilesChanged = changed('modelFiles',path.join(root,'3d','models'));
  if (saved) {
    // Recheck unresolved paths only. Published files are audited manually with --full.
    for (const [key,paths] of Object.entries(gaps)) {
      if (key==='song' || key==='portraits' || (key==='models' && !modelFilesChanged)) continue;
      delete gaps[key];
      for (const name of paths) present(key,name);
    }
  }
  function present(group,name) {
    const info = typeof name==='string' && !/^(?:[\\/]|.*:)|(?:^|[\\/])\.\.(?:[\\/]|$)/.test(name)
      && fs.lstatSync(path.join(root,name),{throwIfNoEntry:false});
    if (info && info.isFile() && info.size>0) {
      counts[group] = (counts[group]||0)+1;
      return true;
    }
    (gaps[group] ??= []).push(name);
    return false;
  }
  const roster = new Set();
  for (const [i,mode] of modes.entries()) {
    const name = files[i];
    const key = ['models','voices','songs','songs'][i];
    const baseline = path.join(data,'sources/battle',name+'.json');
    const updated = changed(name,at(name));
    if (saved && mode==='song') {
      const index = read(path.join(root,'song','full','index.json'));
      counts.song = Object.keys(index.tracks).length;
      gaps.song = Object.keys(index.missing || {}).map(id=>'song/full/'+id+'.mp3');
      continue;
    }
    const retry = saved?.pending?.[mode];
    if (saved && !updated && !retry) continue;
    const current = extend(read(baseline),mode,previous)[key];
    if (mode==='song') {
      const index = path.join(root,'song','full','index.json');
      const tracks = fs.existsSync(index) ? read(index).tracks : {};
      for (const row of current) {
        const name = 'song/full/'+row.track_id+'.mp3';
        const track = tracks[row.track_id];
        if (!track?.complete || track.bitrate!==128000 || track.file!==name ||
            !(Math.abs(track.duration_sec-row.duration_sec)<=1) ||
            fs.statSync(path.join(root,name),{throwIfNoEntry:false})?.size!==track.bytes) {
          (gaps.song ??= []).push(name);
        } else present('song',name);
      }
      continue;
    }
    const identify = row => mode==='models' ? row.character_id : mode==='chara-solo' ? String(row.live_id) : row.id;
    // The server often holds an identical copy of the 70k-row voice manifest.
    // Compare on disk before allocating a second copy of every transcript.
    const compare = fs.existsSync(at(name)) && (mode!=='chara-voice' ||
      spawnSync('cmp',['-s',baseline,at(name)],{stdio:'ignore'}).status!==0);
    const known = new Map();
    for (const row of current) {
      if (compare) known.set(identify(row),mode==='chara-voice' ? true : row);
      if (saved) continue;
      if (mode==='models') {
        for (const variant of row.variants) {
          if (present('models',variant.path)) roster.add(row.character_id);
        }
      } else if (mode==='chara-solo') {
        present('backing',row.oke_path);
        for (const singer of row.singers) present('solo',singer.audio_path);
      } else present('voice',row.audio_path);
    }
    if (!compare) continue;
    function available(group,file) {
      if (!assetPath(root,file,group==='models'?{'.glb':'model/gltf-binary'}:{'.mp3':'audio/mpeg'})) return false;
      counts[group] = (counts[group]||0)+1;
      return true;
    }
    const explicit = new Set((incoming[mode]||[]).map(identify));
    for (const row of (updated ? read(at(name))[key] : retry)) {
      const id = identify(row);
      if (explicit.has(id)) continue;
      const orig = known.get(id);
      if (mode==='chara-voice') {
        if (!orig) {
          const target = available('voice',row.audio_path) ? incoming : pending;
          (target[mode] ??= []).push(row);
        }
      } else {
        const [field,label,asset] = mode==='models' ? ['variants','outfit','path'] : ['singers','character_id','audio_path'];
        const old = new Set(orig?.[field].map(item=>item[label]));
        const candidates = row[field].filter(item=>!old.has(item[label]));
        if (!candidates.length) continue;
        if (mode==='chara-solo' && !orig && !available('backing',row.oke_path)) {
          (pending[mode] ??= []).push(row);
          continue;
        }
        const items = candidates.filter(item=>available(mode==='models'?'models':'solo',item[asset]));
        const waiting = candidates.filter(item=>!items.includes(item));
        if (waiting.length) (pending[mode] ??= []).push({...row,[field]:waiting});
        if (!items.length && mode==='chara-solo' && !orig) counts.backing--;
        if (items.length) (incoming[mode] ??= []).push({...row,[field]:items});
      }
    }
  }

  // Import the site's own artwork by character and costume number. Never
  // accept a portrait merely because the corresponding model is present.
  const portraits = path.join(root,'portraits');
  fs.mkdirSync(portraits,{recursive:true});
  const img = path.join(data,'..','media','interface','backgrounds');
  const known = new Set(codes.values());
  for (const entry of fs.readdirSync(img,{withFileTypes:true})) {
    const match = /-stand-(\d{4})01\.(png|webp)$/.exec(entry.name);
    if (!entry.isFile() || !match || !known.has(Number(match[1]))) continue;
    const src = path.join(img,entry.name);
    const target = path.join(portraits,match[1]+'01.'+match[2]);
    if (fs.existsSync(target)) {
      if (saved && Object.values(previous.portraits || {}).includes('portraits/'+path.basename(target))) continue;
      check(fs.readFileSync(src).equals(fs.readFileSync(target)),'conflicting illustration '+match[1]);
      continue;
    }
    try { fs.linkSync(src,target); }
    catch (error) {
      if (!['EXDEV','EPERM'].includes(error.code)) throw error;
      const tmp = target+'.new';
      fs.copyFileSync(src,tmp);
      fs.renameSync(tmp,target);
    }
  }
  if (saved) {
    const missing = new Set(gaps.models);
    for (const row of extend(catalog,'models',previous).models)
      if (row.variants.some(v=>!missing.has(v.path))) roster.add(row.character_id);
    delete gaps.portraits;
  }
  for (const [id,num] of codes) {
    if (!Number.isInteger(num) || !roster.has(id) || (saved && previous.portraits?.[id])) continue;
    const files = ['png','webp'].map(ext=>'portraits/'+num+'01.'+ext)
      .filter(name=>fs.existsSync(path.join(root,name)));
    check(files.length<2,'multiple racewear portraits '+num);
    if (present('portraits',files[0] || 'portraits/'+num+'01.png') && !previous.portraits?.[id]) {
      (incoming.portraits ??= {})[id]=files[0];
    }
  }
  const inventory = {sourceVersion:source.version,files:counts,missing:gaps,stamps,pending};
  if (cursor) {
    cursor.save = () => {
      if (!isDeepStrictEqual(saved,inventory)) commit(at('inventory'),inventory);
    };
  } else commit(at('inventory'),inventory);
  console.log('local files', JSON.stringify(counts),'missing',
    JSON.stringify(Object.fromEntries(Object.entries(gaps).map(([k,v])=>[k,v.length]))));
  return incoming;
}

async function main() {
  const root = process.env.UMA_BATTLE_ASSETS_DIR;
  const dir = path.join(root,'_manifests');
  fs.mkdirSync(dir,{recursive:true});
  const data = path.resolve(__dirname,'../../data');
  const cursor = process.argv.includes('--full') ? null : {};
  execFileSync(process.env.PYTHON || 'python3', [path.join(__dirname,'prepare_song_audio.py'),
    path.join(data,'sources/battle','song-pool.json'),root,...(cursor?['--incremental']:[])], {stdio:'inherit'});
  const source = await inspect(dir);
  const incoming = collect(data,root,source,cursor);
  console.log('published',Object.keys(incoming).length>0 && publish(data,root,source,incoming));
  cursor?.save();
}
module.exports = { publish, inspect, collect };
if (require.main===module) main().catch(e=>{ console.error(e.message);process.exitCode=1; });
