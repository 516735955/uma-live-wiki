'use strict';
const { randomBytes,randomInt } = require('node:crypto');
const path = require('node:path');
const { kinds,visual,casual,duration,stage,points } = require('../../web/frontend/identify/rules.js');
const {readFile} = require('node:fs/promises');
const { createRecords } = require('./identify-records');
const { buildVisual, visualOptions, compareVisual } = require('./identify-visual');
const { buildQuestions,getVoice } = require('./identify-questions');
const { dailyQuestion } = require('./identify-daily');

const uid = () => randomBytes(14).toString('base64url');
const day = ms => new Date(ms + 28800000).toISOString().slice(0,10);
const key = owner => owner.accountId ? 'u'+owner.accountId : 'g'+owner.guestId;
const inputMs = 6000;
const grace = 350;
const prefix = '/api/battle/identify/';
function check(ok, message='此操作已过期') {
  if (!ok) throw Object.assign(new Error(message), { game:true });
}

function createGame(options) {
  const {store, guard, now, json, readBody, serveAsset, release} = options;
  const records = createRecords(options);
  const roster = store.identificationRoster();
  const allowed = new Set(roster.map(row=>row.id));
  const games = new Map(), members = new Map(), codes = new Map();
  const touch = g => { g.version++; };
  function limit(bucket, max, span) {
    if (guard?.limited?.(bucket, max, span))
      throw Object.assign(new Error('操作过于频繁，请稍后重试'), { status: 429, code: 'rate_limited' });
  }
  function me(owner, input={}) {
    const favorite = owner.account?.favoriteCharacterId || input.favorite;
    return {id:uid(), key:key(owner), accountId:owner.accountId,
      nickname:owner.account?.nickname || input.nickname || '游客'+owner.guestId.slice(0,3),
      favorite:allowed.has(favorite) ? favorite : 'daringtact', total:0, rows:[], seen:now()};
  }
  function comparisonAt(g,p,index) {
    const row=p.rows[index];
    return row && !row.correct && !row.timeout && typeof row.pick==='string' && visual.includes(g.type)
      ? compareVisual(g.type,row.pick) : null;
  }
  function resultAt(g,p,index) {
    const q=g.deck[index], row=p.rows[index];
    check(q && row,'题目记录不存在');
    const url=prefix+'image?'+new URLSearchParams({ticket:g.ticket,index,id:g.id,battle_release:release});
    const visual = q.visual?.asset ? {kind:'layer',asset:url} : q.visual;
    const outline=q.reveal?.costumeId && q.reveal.costumeId!=='school'
      ? (g.type==='silhouette'?url:url+'&outline=1') : undefined;
    const other=comparisonAt(g,p,index);
    const comparison=other?.asset ? {asset:visual.asset+'&compare=1'} : other?.colors ? {colors:other.colors} : undefined;
    return {type:g.type,answer:q.answer, comparison, choices:q.choices, correctIndex:q.correctIndex,
      clues:q.clues, profile:q.profile, lines:q.lines, target:q.target, visual, outline, reveal:q.reveal,...row};
  }
  function expose(g,p) {
    const q=g.deck?.[g.index], at=now();
    const finished = g.phase==='end', revealed=finished || g.phase==='reveal';
    const state = { id:g.id, code:g.code, type:g.type, mode:g.mode, phase:g.phase, release,
      version:g.version, index:g.index, count:g.count, start:g.start, until:g.until,
      me:p.id, host:g.people[0].id, ready:p.ready, practice:g.practice, date:g.date,
      lock:p.lock, submitted:p.done, saved:p.saved, now:at, players:g.standings || g.people.map(t=>({
        id:t.id, nickname:t.nickname, favorite:t.favorite, total:t.total, ready:t.ready,
        status:t.done?'已作答':t.lock?'作答中':'未作答', answerOrder:t.answerOrder || null,
        ...(revealed && {score:t.rows[g.index]?.score,elapsed:t.lock?.ms})
      })) };
    if (!q) return state;
    if (revealed) {
      state.result=resultAt(g,p,g.index);
      if (finished) {
        state.review=p.rows;
        state.progress=p.progress;
      }
      return state;
    }
    if (p.done) return state;
    const finalHint = g.type==='history' && (p.lock ? stage(p.lock.ms) : g.step)===4;
    if (finalHint) state.choices=q.choices;
    if (p.lock) return state;
    if (q.visual) state.visual = q.visual.asset ? {kind:'layer',asset:prefix+'image?ticket='+g.ticket+'&battle_release='+release} : q.visual;
    // Only images need preloading. Text clues wait for the shared start.
    if (g.phase==='load') return state;
    if (q.clues) state.clues=q.clues.slice(0,g.step+1);
    if (q.profile) state.profile=q.profile;
    if (q.lines) state.lines=q.lines.map(({ja,zh})=>({ja,zh}));
    if (casual.includes(g.type)) Object.assign(state,{choices:q.choices,target:q.target});
    return state;
  }
  function remove(g) {
    for (const p of g.people) if (members.get(p.key)===g) members.delete(p.key);
    games.delete(g.id);
    if (g.code) codes.delete(g.code);
    for (const watch of g.watches) watch.respond(null);
  }
  function detach(g,p) {
    if (members.get(p.key)===g) members.delete(p.key);
    if (!g.code || (p===g.people[0] && g.phase==='lobby')) return remove(g);
    g.people.splice(g.people.indexOf(p),1);
    for(const w of g.watches)if(w.player===p)w.respond(null);
    if (!g.people.length || (g.phase!=='lobby' && g.phase!=='end' && !g.standings && g.people.length<2)) return remove(g);
    touch(g);
  }
  function prepare(g) {
    g.phase='load'; g.index++; g.step=0; g.start=null; g.ticket=uid(); g.until=now()+45000; g.answerOrder=0;
    for (const t of g.people) Object.assign(t,{lock:null,done:false,ready:false,answerOrder:null});
    touch(g);
  }
  function deal(g) {
    const build=visual.includes(g.type)?buildVisual:buildQuestions;
    g.deck=g.mode==='daily' ? [dailyQuestion(g.type,g.date)] : build({type:g.type,count:g.count,seed:uid()});
    check(g.deck?.length===g.count && g.deck.every(Boolean),'题库正在整理，请稍后再试');
    prepare(g);
  }
  function commit(g,p) {
    if (!p.accountId || p.saved || g.practice) return;
    const saved=records.finish({accountId:p.accountId,runId:g.id,startedAt:g.created,finishedAt:g.finished,type:g.type,
      score:p.total,daily:g.mode==='daily',room:g.mode==='room',practice:g.practice,completed:true,
      won:!!g.code && p.total>0 && g.standings?.every(other=>p.id===other.id || p.total>=other.total),rounds:p.rows});
    p.saved=!!saved;
    if(saved) p.progress={level:saved.level,points:saved.points,awards:saved.earned||[],gain:saved.gain||0,best:saved.best||false,collected:saved.collected||0,discoveries:saved.discoveries||[]};
  }
  function finishScores(g) {
    g.finished??=now();
    for (const t of g.people) {
      try { commit(g,t); } catch(e) { console.error('[identify] result',e.code || e.name); }
    }
  }
  function complete(g) {
    g.phase='end'; g.until=now()+300000;
    finishScores(g);touch(g);
  }
  function submit(g,p,value) {
    const q=g.deck[g.index], elapsed=p.lock?.ms ?? duration(g.type);
    const correct=value!=null && (g.type==='reverse' ? value===q.correctIndex :
      g.type==='match' ? Array.isArray(value) && value.length===q.answer.length && q.answer.every((id,i)=>id===value[i]) :
      value===q.answer);
    const score=correct ? points(g.type,elapsed) : 0;
    const costumeId=q.reveal?.costumeId;
    p.rows.push({score,elapsed,answer:q.answer,correct,pick:value??null,timeout:value==null,
      ...(costumeId!=null && {costumeId:String(costumeId)})});
    p.done=true;
    touch(g);
  }
  function tick(g) {
    const at=now();
    if (g.phase==='lobby' || g.phase==='end') {
      if (at>=g.until) return remove(g);
    } else if (g.phase==='load') {
      if (at>=g.until) {
        for(const t of g.people.filter(t=>!t.ready)){
          detach(g,t);
          if(!games.has(g.id))return;
        }
      }
      if (g.people.every(t=>t.ready)) {
        g.phase='play'; g.start=at+(g.code?1100:320);
        g.until=g.start+duration(g.type); touch(g);
      }
    } else if (g.phase==='play') {
      const s=g.type==='history'?stage(at-g.start):0;
      if (s!==g.step) {g.step=s;touch(g);}
      for (const t of g.people) if (!t.done && at>(t.lock?.until || g.until)+grace) submit(g,t,null);
      if (g.people.every(t=>t.done)) {
        for (const t of g.people) t.total+=t.rows[g.index].score;
        g.phase='reveal';g.until=at+(g.code?7500:300000);
        if (g.index===g.count-1) {
          if(g.instantResult)return complete(g);
          if (g.code) g.standings=expose(g,g.people[0]).players;
          finishScores(g);
        }
        touch(g);
      }
    } else if (g.phase==='reveal' && at>=g.until) {
      if (g.index===g.count-1) complete(g);
      else if (g.code) prepare(g);
      else return remove(g);
    }
    if (g.code && g.phase!=='end' && g.phase!=='load') {
      // Hosts on mobile often switch apps briefly to share an invite link; keep
      // waiting rooms resilient longer than active timed rounds.
      const idleLimit = g.phase==='lobby' ? 180000 : 35000;
      for (const t of [...g.people]) if(at-t.seen>idleLimit) {
        detach(g,t);
        if (!games.has(g.id)) return;
      }
    }
    for (const w of g.watches) if (w.v!==g.version || at>=w.until) w.respond(g);
  }
  function lock(g,p,input) {
    check(g.phase==='play' && !p.done);
    if (p.lock) return;
    const elapsed=now()-g.start;
    check(elapsed>=0 && elapsed<=duration(g.type)+grace,'观察时间已结束');
    const ms=Math.round(Math.min(duration(g.type),elapsed,Math.max(0,elapsed-grace,Number.isFinite(input.ms)?input.ms:elapsed)));
    p.answerOrder=++g.answerOrder;
    p.lock={ms,score:points(g.type,ms),until:g.start+ms+inputMs};
    touch(g);
  }
  function begin(owner,b) {
    if (owner.ip) limit('identify-begin:'+owner.ip, 60, 60000);
    const old=members.get(key(owner));
    if(old?.phase==='end') detach(old,old.people.find(t=>t.key===key(owner)));
    check(!members.has(key(owner)),'还有未结束的对局');
    let input = b;
    try {
      options.validateGuest(input,owner);
    } catch {
      // Stale guest nicknames shared with the listening game must never lock
      // guests out of the identification challenge where no nickname editor exists.
      if (!owner.accountId && input?.nickname) input = { ...input, nickname: '' };
      else throw Object.assign(new Error('该昵称不可用，请换一个'), { game: true });
    }
    const p=me(owner,input);
    if (input.code) {
      if (owner.ip) limit('identify-join:'+owner.ip, 30, 60000);
      const g=codes.get(String(input.code).trim().toUpperCase());
      check(g && g.phase==='lobby' && g.people.length<4,'房间已满或已关闭');
      g.people.push(p); touch(g); members.set(p.key,g);
      return expose(g,p);
    }
    check(Object.hasOwn(kinds,input.type) && typeof input.type==='string' && ['solo','daily','room'].includes(input.mode),'请选择题型');
    check(!casual.includes(input.type)||input.mode==='solo','专题仅供单人练习');
    check(games.size<1000,'当前比赛较多，请稍后再试');
    const daily=input.mode==='daily', room=input.mode==='room';
    if (room && owner.ip) {
      let openByIp = 0;
      for (const existing of games.values()) if (existing.code && existing.phase==='lobby' && existing.ownerIp===owner.ip) openByIp++;
      check(openByIp < 8, '同一网络待开始房间过多，请稍后再试');
    }
    const g={id:uid(),people:[p],version:0,type:input.type,mode:input.mode,date:day(now()),created:now(),
      ownerIp:owner.ip||null,
      count:daily?1:casual.includes(input.type)?3:10,index:-1,watches:new Set(),practice:casual.includes(input.type),
      instantResult:daily&&input.instantResult===true};
    if (room) {
      do {g.code=String(randomInt(100000,1000000));} while(codes.has(g.code));
      g.phase='lobby';g.until=now()+900000;codes.set(g.code,g);
    } else deal(g);
    if (daily) {
      if (p.accountId) g.practice=!records.reserveDaily({accountId:p.accountId,type:g.type,at:g.created,runId:g.id});
      else g.practice=true;
    }
    games.set(g.id,g);members.set(p.key,g);
    return expose(g,p);
  }
  function action(g,p,b) {
    // A lost response can leave the client retrying a transition after the
    // server has already moved on. These retries are idempotent for old and
    // new clients alike.
    if (b.action==='rematch' && b.id===g.previousId && g.phase==='lobby' && g.people[0]===p)
      return expose(g,p);
    check(b.id===g.id);
    if (b.action==='start' && g.phase!=='lobby' && g.people[0]===p && b.index===-1)
      return expose(g,p);
    if (b.action==='leave') {
      check(!(g.index===g.count-1 && g.phase!=='end' && (p.done || g.phase==='reveal')),'最后一题已完成，不能退出');
      detach(g,p);return null;
    }
    if (b.action==='start' && g.phase==='lobby') {
      check(p===g.people[0] && g.people.length>=2,'至少两人才能开始');
      deal(g);return expose(g,p);
    }
    if (b.action==='rematch' && g.phase==='end' && g.code) {
      check(p===g.people[0],'等待房主再战');
      for (const t of g.people) Object.assign(t,{total:0,rows:[],ready:false,done:false,lock:null,saved:false,progress:null});
      games.delete(g.id);g.previousId=g.id;g.id=uid();games.set(g.id,g);
      g.standings=null;g.finished=null;g.created=now();g.phase='lobby';g.until=now()+900000;g.index=-1;g.deck=null;touch(g);
      return expose(g,p);
    }
    // The response to "next" may be lost after the server has already moved
    // to the next loading phase. Retrying that exact transition is harmless.
    if (b.action==='next' && b.id===g.id && b.index===g.index-1 && g.phase==='load' && !g.code)
      return expose(g,p);
    check(b.index===g.index && b.id===g.id);
    if(b.action==='ready' && g.phase==='load' && !p.ready) {p.ready=true;touch(g);}
    if(b.action==='lock' && !casual.includes(g.type) && !p.done) lock(g,p,b);
    if(b.action==='answer' && g.phase==='play' && !p.done) {
      if (casual.includes(g.type)) lock(g,p,b);
      if (p.lock && now()>p.lock.until+grace) {
        submit(g,p,null);
        tick(g);
        return expose(g,p);
      }
      check(p.lock,'请先锁定作答');
      const choice=b.value, q=g.deck[g.index];
      check(g.type==='reverse'?Number.isInteger(choice)&&choice>=0&&choice<3:
        g.type==='match'?Array.isArray(choice)&&choice.length===3&&new Set(choice).size===3&&choice.every(id=>q.choices.includes(id)):
        allowed.has(choice) && (g.type!=='history'||stage(p.lock.ms)<4||q.choices.includes(choice)),'请重新选择');
      submit(g,p,choice);
    }
    if(b.action==='next' && g.phase==='reveal' && !g.code) {
      if(g.index+1===g.count) complete(g);else prepare(g);
    }
    if(b.action==='save' && g.phase==='end') {commit(g,p);touch(g);}
    tick(g);
    return members.get(p.key)===g ? expose(g,p) : null;
  }
  const timer=setInterval(()=>{
    // Isolate clocks so one malformed or stale game cannot starve every
    // other room until the next interval.
    for (const g of games.values()) {
      try { tick(g); }
      catch(e) { console.error('[identify] clock',e.name); }
    }
  },80);
  timer.unref();
  async function handle(req,res,op,owner,params) {
    try {
      const out=data=>json(res,200,data);
      const player=key(owner);
      const g=members.get(player);
      const p=g?.people.find(t=>t.key===player);
      if(p) p.seen=now();
      if (req.method==='GET') {
        if (op==='home') {
          const mine=owner.accountId?records.profile(owner.accountId):null;
          const pet=store.initialCompanion(owner.account?.favoriteCharacterId||params.get('favorite'));
          return out({roster, mine, pet,day:day(now()),nickname:owner.account?.nickname, accountId:owner.accountId,
            active:g?.id,release,now:now()});
        }
        if(op==='example'||op==='detail') {
          const type=params.get('type');
          check(visual.includes(type));
          const id=params.get('character');
          const requestedLook=op==='detail'?params.get('look'):null;
          let costume;
          if(id){
            check(allowed.has(id)&&owner.accountId);
            const found=records.profile(owner.accountId).discoveries[id];
            check(found?.parts?.includes(type));
            const allowedLook = requestedLook && (
              requestedLook === found.lastByPart?.[type] ||
              found.outfits?.includes(requestedLook) ||
              requestedLook === 'school'
            ) ? requestedLook : null;
            costume=allowedLook || found.lastByPart?.[type] || (type==='colors'?found.outfits?.[0]:'school');
          }
          const sample=id?null:buildVisual({type,seed:'club',count:1})[0];
          const example=id||sample.answer;
          const preferredLook = id ? costume : sample.reveal.costumeId;
          const part=compareVisual(type,example,preferredLook) || compareVisual(type,example);
          check(part);
          if(op==='detail'){
            check(part.asset);
            let bytes;
            try { bytes=await readFile(path.join(__dirname,'identify-layers',part.asset)); }
            catch { check(false,'示例图暂不可用'); }
            const cacheable = requestedLook && requestedLook === String(part.costumeId);
            res.writeHead(200,{'Content-Type':'image/webp','Cache-Control':cacheable?'private, max-age=3600':'private, no-cache'});
            return res.end(bytes);
          }
          return out({id:example,full:part.full,box:part.box,
            colors:part.colors,samples:part.samples,costumeId:part.costumeId,outfit:part.outfit,
            image:part.asset&&prefix+'detail?'+new URLSearchParams({type,...(id&&{character:id}),look:part.costumeId})});
        }
        if(op==='album') {
          const id=params.get('character');
          check(allowed.has(id),'请选择角色');
          return out(visualOptions(id));
        }
        if(op==='board') {
          const board=params.get('board'),type=params.get('type');
          check(['overall','type','daily'].includes(board) && (board==='overall'||Object.hasOwn(kinds,type)));
          return out(records.ranking({board,type,viewerId:owner.accountId}));
        }
        if(op==='card') {
          if (owner.ip) limit('identify-card:'+owner.ip, 90, 60000);
          const id=params.get('account');
          check(/^\d{1,20}$/.test(id));
          const card=records.card(id);
          check(card.nickname && (id===owner.accountId||card.points || store.identifyAccounts().includes(id)));
          return out(card);
        }
        if(op==='state') return out(g?expose(g,p):null);
        check(g && p,'对局已结束');
        if(op==='review') {
          check(g.phase==='end' && params.get('id')===g.id && params.has('index'),'对局尚未结束');
          const index=Number(params.get('index'));
          check(Number.isInteger(index) && index>=0 && index<g.count,'题目不存在');
          return out(resultAt(g,p,index));
        }
        if(op==='watch') {
          if (params.has('id')) check(params.get('id')===g.id,'对局已切换');
          const v=Number(params.get('v'));
          if(v!==g.version) return out(expose(g,p));
          for (const existing of [...g.watches]) if (existing.player === p) existing.respond(g);
          const watch={v,player:p,until:now()+12000,respond:cur=>{
            g.watches.delete(watch);
            if(!res.destroyed)out(cur&&cur.people.includes(p)?expose(cur,p):null);
          }};
          g.watches.add(watch);
          res.once('close',()=>g.watches.delete(watch));return;
        }
        if(op==='image') {
          const reviewIndex=params.has('index') ? Number(params.get('index')) : g.index;
          const question=g.deck?.[reviewIndex];
          const reviewing=params.get('id')===g.id && (g.phase==='end' || (g.phase==='reveal' && reviewIndex===g.index));
          check(Number.isInteger(reviewIndex) && g.ticket===params.get('ticket') && question?.visual &&
            (reviewing || (!p.lock && !p.done && reviewIndex===g.index)));
          let asset=question.visual.asset;
          if(params.has('outline')) {
            check(reviewing && question.reveal?.costumeId);
            asset=compareVisual('silhouette',question.answer,question.reveal.costumeId)?.asset;
          } else if(params.has('compare'))asset=reviewing && comparisonAt(g,p,reviewIndex)?.asset;
          check(asset);
          const file=path.join(__dirname,'identify-layers',asset);
          let bytes;
          try { bytes=await readFile(file); }
          catch { check(false,'题图暂不可用'); }
          res.writeHead(200,{'Content-Type':'image/webp','Cache-Control':'private, no-store'});
          return res.end(bytes);
        }
        if(op==='voice') {
          const id=params.get('voice');
          check(['reveal','end'].includes(g.phase) && g.deck.slice(0,g.index+1).some(q=>q.lines?.some(l=>l.voiceId===id)));
          return serveAsset(req,res,options.audio(getVoice(id)));
        }
      }
      check(req.method==='POST');
      const b=await readBody(req);
      if(op==='begin')return out(begin(owner,b));
      if(op==='feature'){
        check(owner.accountId && Array.isArray(b.ids) && b.ids.length<=3);
        records.feature(owner.accountId,b.ids);return out(records.profile(owner.accountId));
      }
      check(g && p && op==='act' && members.get(player)===g && g.people.includes(p),'对局已结束');
      check(['start','ready','lock','answer','next','leave','rematch','save'].includes(b.action),'未知操作');
      return out(action(g,p,b));
    }catch(e){
      if(e.status)return json(res,e.status,{error:e.code,message:e.message});
      if(!e.game)throw e;
      return json(res,409,{message:e.message});
    }
  }
  // A finished game still owns the original clues and replay tickets until
  // everyone leaves or the five-minute results window closes.
  return { handle,active:()=>games.size>0,close(){clearInterval(timer);for(const g of games.values())remove(g);records.close?.();} };
}
module.exports={createGame};
