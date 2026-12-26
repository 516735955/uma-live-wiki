'use strict';

const { assetPath, songAnswer } = require('../battle/server/battle-store');
const { sliceAudio, sendSlice } = require('../battle/server/battle-audio-slice');
const { compareLetter, count, picked } = require('../web/frontend/club/cup-rules.js');

function check(ok,message='请检查每一票的选择',status=400) {
  if(!ok) throw Object.assign(new Error(message),{status});
}

// The listening manifest is keyed by work. Its chosen recording, cover and
// excerpt are one edition. Never accept a path or a seek time from a player.
const libraries = new WeakMap();
function library(store) {
  const rows=store.pool({mode:'song'});
  if(libraries.has(rows)) return libraries.get(rows);
  const works=new Map();
  for(const row of rows) {
    if(!row?.id || works.has(row.id) || !row.detail?.track_id || !row.source?.file ||
       !Number.isFinite(row.durationSec) || row.durationSec-(row.firstAudibleSec || 0)<12) continue;
    const asset=assetPath(store.assetsDir,row.source.file);
    if(!asset) continue;
    const {zh,aliases,readings}=songAnswer(row);
    const {track_id:recording,album_name:album,cover,character_ids:cast,year}=row.detail;
    const startSec=Math.max(row.firstAudibleSec || 0,Math.min(53,Math.floor(row.durationSec*.3),row.durationSec-12));
    const durationSec=12;
    const version=[recording,asset.revision,startSec,durationSec,row.coverPreview || cover].join('|');
    const info={id:row.id,name:row.label,zh,aliases,readings,recording,album,year,cast:cast || [],
      art:cover || row.coverPreview,avatar:row.coverPreview || cover,startSec,durationSec,version};
    works.set(row.id,{info,file:row.source.file,revision:asset.revision});
  }
  const result={works,songs:Array.from(works.values(),entry=>entry.info)};
  libraries.set(rows,result);
  return result;
}

function songsFor(store) {
  return library(store).songs;
}

async function listen(store,id,res,version,range) {
  const entry=library(store).works.get(id);
  check(entry,'这首歌暂时无法试听',404);
  const asset=assetPath(store.assetsDir,entry.file);
  check(asset && asset.revision===entry.revision && (!version || version===entry.info.version),
    '这个版本暂时无法试听',409);
  const {startSec,durationSec}=entry.info;
  const bytes=await sliceAudio(asset,res,{startSec,durationSec});
  check(bytes,'试听繁忙，请稍后再试',503);
  if(res.destroyed) return;
  // WebKit probes the clip with bytes=0-1. Byte positions are relative to
  // the encoded excerpt, never to the full recording on disk.
  const requested=/^bytes=(\d*)-(\d*)$/.exec(range);
  if(!requested) return sendSlice(res,bytes,startSec,()=>{});
  const n=bytes.length;
  const from=requested[1]?Number(requested[1]):Math.max(0,n-Number(requested[2]));
  const to=requested[1] && requested[2]?Math.min(n-1,Number(requested[2])):n-1;
  const headers={'Accept-Ranges':'bytes','Content-Type':'audio/mpeg','Cache-Control':'private, no-store',
    'X-Battle-Sliced':'1','X-Battle-Start-Sec':startSec,'X-Content-Type-Options':'nosniff',
    'Cross-Origin-Resource-Policy':'same-origin'};
  if(from>to) {
    res.writeHead(416,{...headers,'Content-Range':'bytes */'+n});
    return res.end();
  }
  res.writeHead(206,{...headers,'Content-Range':`bytes ${from}-${to}/${n}`,'Content-Length':to-from+1});
  res.end(bytes.subarray(from,to+1));
}

function answer(data,mode,reply) {
  const n=count(mode);
  check(Array.isArray(data?.votes) && data.votes.length===n && data.votes.every(v=>picked(v,mode)),'答完再揭晓吧');
  const votes=data.votes.slice();
  const pin=data.pin??-1;
  check(Number.isInteger(pin) && pin>=-1 && pin<n && (pin===-1 || votes[pin]>=0),'请把章盖在选过的票上');
  const notes=data.notes??[];
  check(Array.isArray(notes) && notes.length<=n && notes.every(s=>s==null || (typeof s==='string' && s.length<=60)));
  return {votes,notes:votes.map((v,i)=>v<0 || (reply && mode==='guess')?'':notes[i]?.trim() || ''),...(reply?{pin}:{})};
}

function validateLetter(data,characters,songs) {
  const {mode}=data;
  const source=data.publicData?.questions;
  check(['guess','match'].includes(mode) && Array.isArray(source) && source.length===count(mode));
  const people=new Set(characters.map(c=>c.id));
  const tracks=new Map(songs.map(c=>[c.id,c]));
  const used=new Set();
  const questions=source.map(q=>{
    check(typeof q?.text==='string' && q.text.trim() && q.text.trim().length<=42,'题目请写1到42个字');
    check(Array.isArray(q.pair) && q.pair.length===2 && q.pair.every(id=>typeof id==='string'));
    const pair=q.pair.slice();
    const kind=q.kind??(pair.every(id=>people.has(id))?'role':'song');
    check(kind==='song' || kind==='role');
    for(const id of pair) {
      check(!used.has(kind+':'+id),'每个候选只能出现一次');
      used.add(kind+':'+id);
      check(kind==='song'?tracks.has(id):people.has(id),'名单有变化，请重新选人或选歌',409);
    }
    const question={text:q.text.trim(),pair,kind};
    if(kind==='song') {
      const versions=pair.map(id=>tracks.get(id).version);
      check(!q.versions || (Array.isArray(q.versions) && q.versions.length===2 &&
        versions.every((v,i)=>v===q.versions[i])),'录音版本有变化，请重新选歌',409);
      question.versions=versions;
    }
    return question;
  });
  const kinds=questions.map(q=>q.kind).join();
  check(mode==='guess'?questions.every(q=>q.kind===questions[0].kind):
    kinds==='role,role,role,song,song' || questions.every(q=>q.kind==='role'));
  data.publicData={questions};
  data.secret=answer(data.secret,mode,false);
  if(mode==='match' && typeof data.previous==='string' && /^[\w-]{22}$/.test(data.previous)) {
    data.secret.previous=data.previous;
  }
  if(data.relay) {
    const {id,line}=data.relay;
    check(mode==='guess' && questions[0].kind==='role' && id===questions[0].pair[data.secret.votes[0]]);
    check(typeof line==='string' && line.trim().length>0 && line.length<=36,'请给海报留1到36个字');
    data.relay={id,line:line.trim()};
  } else data.relay=null;
  return data;
}

function validateReply(reply,row,publicData) {
  check(publicData.questions?.length===count(row.mode),'这张题单不完整',409);
  return answer(reply,row.mode,true);
}

// Only two people who already submitted both times can compare their choices.
// The first invitation's answers and the identifier never leave the server.
function compareAgain(db,row,response,cutoff) {
  const secret=JSON.parse(row.sealed);
  if(!secret.previous || !response?.player) return [];
  const previous=db.prepare(`SELECT l.face,l.sealed,r.answer FROM club_letters l
    JOIN club_replies r ON r.letter=l.id
    WHERE l.id=? AND l.game='cup' AND l.mode='match' AND l.created>=? AND
    ((l.author=? AND r.player=?) OR (l.author=? AND r.player=?))`)
    .get(secret.previous,cutoff,row.author,response.player,response.player,row.author);
  if(!previous) return [];
  const before=JSON.parse(previous.face).questions;
  const left=JSON.parse(previous.sealed).votes, right=JSON.parse(previous.answer).votes;
  const answer=JSON.parse(response.answer);
  return JSON.parse(row.face).questions.flatMap((q,i)=>{
    const v=secret.votes[i];
    if(!picked(v) || v!==answer.votes[i]) return [];
    const j=before.findIndex(p=>p.kind===q.kind && p.pair.every((id,k)=>{
      const side=q.pair.indexOf(id);
      return side!==-1 && p.versions?.[k]===q.versions?.[side];
    }));
    return j>=0 && picked(left?.[j]) && left[j]===right?.[j] && before[j].pair[left[j]]!==q.pair[v]?[i]:[];
  });
}

module.exports={songsFor,listen,validateLetter,validateReply,compareLetter,compareAgain};
