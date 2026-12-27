'use strict';
const { randomBytes,randomInt } = require('node:crypto');
const path = require('node:path');
const { kinds,visual,casual,duration,stage,points } = require('../../web/frontend/identify/rules.js');
const {readFile} = require('node:fs/promises');
const {existsSync} = require('node:fs');
const { createRecords } = require('./identify-records');
const { buildVisual, visualOptions, compareVisual } = require('./identify-visual');
const { buildQuestions,getVoice } = require('./identify-questions');

// HD files are produced from the same wardrobe records and part masks as
// the released layers. Resolve paths only from server-side wardrobe entries.
const hdRoot = process.env.UMA_IDENTIFY_HD_DIR || path.join(
  process.env.UMA_CHARACTER_ASSETS_DIR || '/var/www/umamusume/shared/character_assets', 'identify-hd');
function hdPortrait(character, costumeId) {
  const entry=compareVisual('colors',character,costumeId);
  if(!entry||entry.costumeId!==costumeId)return null;
  const file=path.join(hdRoot,character,costumeId,'portrait.webp');
  return existsSync(file)?file:null;
}
async function readClue(asset) {
  const pieces=asset.split('/');
  const variant=pieces.length===3;
  const part=pieces.at(-2), code=path.basename(pieces.at(-1),'.webp');
  const owner=variant?outfitOwners.get(code):code;
  if(owner) {
    const hd=path.join(hdRoot,owner,variant?code:'school',part+'.webp');
    try { return await readFile(hd); }
    catch(error) { if(error.code!=='ENOENT')throw error; }
  }
  return readFile(path.join(__dirname,'identify-layers',asset));
}
const outfitOwners = new Map(Object.entries(require('./identify-layers/outfits/index.json'))
  .map(([id,record])=>[id,record.owner]));

const uid = () => randomBytes(14).toString('base64url');
const key = owner => owner.accountId ? 'u'+owner.accountId : 'g'+owner.guestId;
const grace = 350;
const soloLoadMs = 12000;
const roomLoadMs = 45000;
const soloIdleMs = 150000;
const prefix = '/api/battle/identify/';
function check(ok, message='此操作已过期') {
  if (!ok) throw Object.assign(new Error(message), { game:true });
}

function createGame(options) {
  const {store, guard, now, json, readBody, serveAsset, release} = options;
  const records = createRecords(options);
  const roster = store.identificationRoster().map(row=>({
    ...row,img:portraitUrl(row.id,'school',row.img),
  }));
  const allowed = new Set(roster.map(row=>row.id));
  const favorites=store.identificationFavorites?.() || roster;
  const companions=new Set(favorites.map(row=>row.id));
  const ended=new Map();
  const games = new Map(), members = new Map(), codes = new Map(), exampleCache = new Map();
  const statePrefix = 'identify:';
  const pendingResult=(g,p)=>Boolean(p.accountId && !p.saved && !g.practice && g.finished!=null);
  let nextCleanup=now()+60000;
  function stateKey(value) { return statePrefix + (typeof value === 'string' ? value : key(value)); }
  function stateExpiry(g,p) {
    if(pendingResult(g,p))return g.finished+86400000;
    if(g.phase==='end')return g.until;
    if(g.phase==='reveal')return g.until+(g.index===g.count-1?300000:0);
    return g.until+soloIdleMs;
  }
  function statePlayer(p) {
    return { id:p.id, key:p.key, accountId:p.accountId ?? null, nickname:p.nickname, favorite:p.favorite, avatar:p.avatar,
      total:p.total, rows:p.rows, seen:p.seen, ready:p.ready, done:p.done, saved:p.saved,
      saveError:Boolean(p.saveError), client:p.client || null, maxExposedStep:p.maxExposedStep || 0,
      answerOrder:p.answerOrder || null, progress:p.progress || null };
  }
  function stateGame(g,p) {
    return { id:g.id, previousId:g.previousId || null, release, version:g.version,
      type:g.type, mode:g.mode, created:g.created, preload:Boolean(g.preload), ownerIp:null, count:g.count,
      index:g.index, step:g.step, phase:g.phase, start:g.start, until:g.until, started:Boolean(g.started),
      deck:g.deck, practice:Boolean(g.practice),
      standings:g.standings || null, finished:g.finished || null, answerOrder:g.answerOrder || 0,
      people:[statePlayer(p)] };
  }
  function clearSaved(g) {
    if (typeof store.writeIdentifyState !== 'function') return;
    for (const p of g.people) {
      try {
        if (typeof p.persistRev !== 'string') continue;
        store.writeIdentifyState(stateKey(p.key), now(), now(), null, p.persistRev);
      } catch { /* A stale cleanup must never break a live game. */ }
    }
  }
  function persist(g) {
    if (typeof store.writeIdentifyState !== 'function' || !g.people?.length) return;
    for (const p of g.people) {
      try {
        if (g.code && !pendingResult(g,p) && !p.persistRev) continue;
        const expires=stateExpiry(g,p), at=now();
        const value={version:1,game:stateGame(g,p),updatedAt:at};
        const rev=store.writeIdentifyState(stateKey(p.key),at,expires,value,
          p.persistUntil>at?p.persistRev:null);
        if (rev) { p.persistRev=rev; p.persistUntil=expires; }
        else g.displaced=true;
      } catch (error) {
        g.persistError = error.code || error.name || 'storage_error';
      }
    }
  }
  function restore(owner) {
    if (typeof store.readIdentifyState !== 'function') return null;
    let stored;
    try { stored = store.readIdentifyState(stateKey(owner), now()); } catch { return null; }
    const saved = stored?.value;
    const raw = saved?.game;
    if (raw?.mode==='daily') {
      // Retired sessions can occupy the player's save slot until expiry.
      // Replace only the stale slot we read, never another request's newer game.
      store.writeIdentifyState?.(stateKey(owner),now(),now(),null,stored.rev);
      return null;
    }
    if (!raw || saved.version !== 1 ||
        !Array.isArray(raw.people) || !Array.isArray(raw.deck) || raw.index < -1) return null;
    const player = raw.people.find(row => row.key === key(owner));
    if (!player) return null;
    const p={...player,persistRev:stored.rev,persistUntil:stored.expires,
      accountId:owner.accountId??null,nickname:owner.account?.nickname||player.nickname};
    const g = {...raw,ownerIp:owner.ip||null,ticket:uid(),people:[p],watches:new Set(),startTimer:null};
    // A pending room score is private. Restoring it cannot re-create a room
    // or attach anyone else's seat, even if both players have pending writes.
    if (g.mode==='room') {
      g.recoveryKey=g.id+':'+p.id;
      g.phase='end';
      g.until=g.finished+300000;
    }
    members.set(p.key,g);
    games.set(g.recoveryKey||g.id,g);
    return g;
  }
  const touch = g => {
    g.version++;
    // Only single-player state is resumable mid-round. Rooms write a final
    // result snapshot for an individual save retry, while their live seat and
    // clock remain owned by the active process.
    if ((!g.code || g.phase==='end' || g.finished!=null) && members.get(g.people[0]?.key)===g) persist(g);
  };
  function flushWatches(g, payload = g) {
    for (const w of [...g.watches]) {
      try { w.respond(payload); }
      catch { g.watches.delete(w); }
    }
  }
  function limit(bucket, max, span) {
    if (guard?.limited?.(bucket, max, span))
      throw Object.assign(new Error('操作过于频繁，请稍后重试'), { status: 429, code: 'rate_limited' });
  }
  function me(owner, input={}) {
    const favorite = owner.account?.favoriteCharacterId || (typeof input.favorite === 'string' ? input.favorite : '');
    const guestNick = !owner.accountId && typeof input.nickname === 'string' ? input.nickname.trim() : '';
    return {id:uid(), key:key(owner), accountId:owner.accountId,
      nickname:owner.account?.nickname || guestNick || '游客'+owner.guestId.slice(0,3),
      avatar:owner.account?.avatarUrl||'',favorite:companions.has(favorite) ? favorite : 'daringtact', total:0, rows:[], seen:now(),
      client:typeof input.client==='string'&&input.client.length<=100 ? input.client : null,
      preload:input.preload===true,
      maxExposedStep:0, saveError:false};
  }
  function portraitUrl(character,look,original) {
    return hdPortrait(character,look)
      ? prefix+'portrait?'+new URLSearchParams({character,look})
      : original;
  }
  function resultAt(g,p,index) {
    const q=g.deck[index], row=p.rows[index];
    check(q && row,'题目记录不存在');
    const url=prefix+'image?'+new URLSearchParams({ticket:g.ticket,index,id:g.id,battle_release:release});
    const visual = q.visual?.asset ? {kind:'layer',asset:url} : q.visual;
    const reveal=q.visual?{...q.reveal,full:portraitUrl(q.answer,q.reveal.costumeId,q.reveal.full)}:q.reveal;
    const outline=q.reveal?.costumeId && q.reveal.costumeId!=='school' && reveal.full===q.reveal.full
      ? (g.type==='silhouette'?url:url+'&outline=1') : undefined;
    const alternatives = q.choiceLooks && q.choices.map((id,i)=>{
      const look=compareVisual(g.type,id,q.choiceLooks[id]);
      return {id, outfit:look.outfit, colors:look.colors,
        asset:look.asset ? id===q.answer ? visual.asset : url+'&option='+i : undefined};
    });
    return {type:g.type,answer:q.answer, alternatives, choices:q.choices, correctIndex:q.correctIndex,
      clues:q.clues, profile:q.profile, lines:q.lines, target:q.target, visual, outline, reveal,...row};
  }
  function expose(g,p) {
    const q=g.deck?.[g.index], at=now();
    const finished = g.phase==='end', revealed=finished || g.phase==='reveal';
    const state = { id:g.id, code:g.code, type:g.type, mode:g.mode, phase:g.phase, release,
      version:g.version, index:g.index, count:g.count, start:g.start, until:g.until,
      me:p.id, seat:p.id, client:p.client || null, host:g.people[0]?.id, ready:p.ready, practice:g.practice,
      submitted:p.done, saved:p.saved, saveStatus:p.saved?'saved':p.saveError?'failed':(!g.practice?'pending':'practice'), now:at, players:g.standings || g.people.map(t=>({
        id:t.id, nickname:t.nickname, favorite:t.favorite, avatar:t.avatar, total:g.type==='match'&&!finished?0:t.total, ready:t.ready,
        status:t.done?(t.rows[g.index]?.timeout?'超时':'已作答'):'思考中', answerOrder:t.answerOrder || null,
        ...(revealed && {score:t.rows[g.index]?.score,elapsed:t.rows[g.index]?.elapsed})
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
    // A rejoining seat can recover its own selection and the exact clues
    // already displayed. Other players only see the public status above.
    if (p.done) state.lockedPick=p.rows[g.index]?.pick;
    const preStart = g.phase==='play' && g.start!=null && at < g.start;
    // During loading only the anonymous binary is available. Readable fields
    // are scheduled once, after the last seat has decoded its artwork.
    if(q.visual?.asset)state.visual={kind:'layer',asset:prefix+'image?ticket='+g.ticket+'&battle_release='+release};
    if (g.phase==='play' && (!preStart || (p.preload??g.preload))) {
      if(q.visual && !q.visual.asset)state.visual=q.visual;
      state.choices=q.choices;
      if (q.clues) state.clues=q.clues.slice(0,preStart ? 1 : (p.done?p.maxExposedStep:g.step)+1);
      if (q.profile) state.profile=q.profile;
      if (q.lines) state.lines=q.lines.map(({ja,zh})=>({ja,zh}));
      if (g.type==='reverse') state.target=q.target;
    }
    if (g.phase==='load' || preStart || p.done) return state;
    if (q.clues && g.step>p.maxExposedStep){
      p.maxExposedStep=g.step;
      if(!g.code)persist(g);
    }
    return state;
  }
  function remove(g,reason,park=false) {
    if (g.startTimer) { clearTimeout(g.startTimer); g.startTimer = null; }
    if(!park)clearSaved(g);
    if(reason)for (const p of g.people)rememberEnd(p,reason);
    for (const p of g.people) if (members.get(p.key)===g) members.delete(p.key);
    games.delete(g.recoveryKey||g.id);
    if (g.code) codes.delete(g.code);
    flushWatches(g, null);
  }
  function rememberEnd(p,reason){
    if(p.client)ended.set(p.key,{reason,until:now()+60000});
  }
  function detach(g,p,reason) {
    if(reason)rememberEnd(p,reason);
    if (members.get(p.key)===g) members.delete(p.key);
    if (!g.code) return remove(g);
    if (p===g.people[0] && g.phase==='lobby') return remove(g,'房主已关闭房间');
    if(p.persistRev)clearSaved({people:[p]});
    const idx = g.people.indexOf(p);
    if (idx >= 0) g.people.splice(idx, 1);
    for (const w of [...g.watches]) {
      if (w.player===p) {
        try { w.respond(null); } catch { g.watches.delete(w); }
      }
    }
    if (!g.people.length) return remove(g);
    if (g.phase!=='lobby' && g.phase!=='end' && !g.standings && g.people.length<2) {
      // Protect a remaining player who already finished the final round from
      // opponent rage-quit griefing wiping out their win and discoveries.
      const survivor = g.people[0];
      if (g.index === g.count - 1 && survivor.done) {
        const lastRow = survivor.rows[g.index];
        if (lastRow && g.phase === 'play') survivor.total += lastRow.score;
        g.standings = [survivor, p].map(t => ({
          id: t.id, nickname: t.nickname, favorite: t.favorite, avatar:t.avatar,total: t.total, ready: t.ready,
          status: t.done ? '已作答' : '已离场', answerOrder: t.answerOrder || null,
          score: t.rows[g.index]?.score ?? 0, elapsed: t.rows[g.index]?.elapsed,
        }));
        complete(g);
        return;
      }
      return remove(g,g.phase==='load'?'就绪人数不足，本场结束':'对手已离场，本场未计胜负');
    }
    touch(g);
    flushWatches(g);
  }
  function prepare(g) {
    g.phase='load'; g.index++; g.step=0; g.start=null; g.started=false; g.ticket=uid();
    g.assetError=g.retriedAsset=g.delayed=false;
    g.until=now()+(g.code?roomLoadMs:soloLoadMs); g.answerOrder=0;
    for (const t of g.people) Object.assign(t,{done:false,ready:false,answerOrder:null,maxExposedStep:0,saveError:false});
    touch(g);
  }
  function deal(g) {
    const build=visual.includes(g.type)?buildVisual:buildQuestions;
    g.deck=build({type:g.type,count:g.count,seed:uid(),balance:g.mode==='solo',
      feedback:g.mode==='solo'?records.feedback:undefined});
    check(g.deck?.length===g.count && g.deck.every(q=>q?.choices?.length===4 &&
      new Set(q.choices).size===4 && (g.type==='reverse' ? q.choices.includes(q.correctIndex)
        : q.choices.includes(q.answer) && q.choices.every(id=>allowed.has(id)))),'题库正在整理，请稍后再试');
    prepare(g);
  }
  function commit(g,p) {
    if (!p.accountId || p.saved || g.practice) return;
    const saved=records.finish({accountId:p.accountId,runId:g.id,startedAt:g.created,finishedAt:g.finished,type:g.type,
      score:p.total,room:g.mode==='room',practice:g.practice,completed:true,
      won:g.mode==='room' && p.total>0 && g.standings?.every(other=>p.id===other.id || p.total>=other.total),rounds:p.rows});
    p.saved=!!saved;
    p.saveError=!p.saved;
    if(saved) p.progress={level:saved.level,points:saved.points,awards:saved.earned||[],gain:saved.gain||0,best:saved.best||false,collected:saved.collected||0,discoveries:saved.discoveries||[]};
  }
  function finishScores(g) {
    g.finished??=now();
    if (g.people.some(p=>pendingResult(g,p))) persist(g);
    for (const t of g.people) {
      try { commit(g,t); } catch(e) { t.saveError=true; console.error('[identify] result',e.code || e.name); }
    }
    if(g.people.some(t=>t.saveError))g.retryAfter=now()+5000;
  }
  function complete(g) {
    g.phase='end'; g.until=now()+300000;
    finishScores(g); touch(g); flushWatches(g);
  }
  function submit(g,p,value,elapsed=duration(g.type),timing={}) {
    const q=g.deck[g.index];
    const correct=value!=null && value===(g.type==='reverse'?q.correctIndex:q.answer);
    if (value!=null) p.answerOrder=++g.answerOrder;
    const score=correct ? points(g.type,elapsed) : 0;
    const costumeId=q.reveal?.costumeId;
    p.rows.push({score,elapsed,answer:q.answer,correct,pick:value??null,timeout:value==null,...timing,
      ...(costumeId!=null && {costumeId:String(costumeId)})});
    p.done=true;
    touch(g);
  }
  function tick(g) {
    const at=now();
    if(g.displaced)return remove(g,null,true);
    if(g.finished!=null && g.people.some(p=>pendingResult(g,p)) && at>=(g.retryAfter||0) && (g.retries||0)<3){
      g.retries=(g.retries||0)+1;
      finishScores(g); touch(g);
      g.retryAfter=at+5000*4**g.retries;
    }
    if (g.phase==='lobby' || g.phase==='end') {
      if (at>=g.until){
        if(!g.people.some(p=>pendingResult(g,p)))return remove(g,
          g.phase==='end'?'五分钟回看时间已到':'等待时间已到，房间已关闭');
        if(g.code)for(const p of [...g.people])if(!pendingResult(g,p)){
          detach(g,p,'五分钟回看时间已到');
        }
      }
    } else if (g.phase==='load') {
      if (at>=g.until) {
        if(!g.code && !g.people[0].ready){
          if(at>=stateExpiry(g,g.people[0]))return remove(g,'准备已过期，未开始的题目不计失误');
          // Keep the original question across a failed image and a page reload.
          if(!g.delayed){g.delayed=true;touch(g);flushWatches(g);}
          if(at-g.people[0].seen>soloIdleMs && g.people[0].persistRev)return remove(g,null,true);
        }
        const ready=g.people.filter(t=>t.ready).length;
        if(g.code && !ready && g.assetError && !g.retriedAsset){
          g.retriedAsset=true;g.until=at+roomLoadMs;touch(g);flushWatches(g);return;
        }
        for(const t of g.code?g.people.filter(t=>!t.ready):[]){
          detach(g,t,ready>=2?'准备时间已到，本场由其余'+ready+'人继续':'就绪人数不足，本场结束');
          if(!games.has(g.id))return;
        }
      }
      if (g.people.every(t=>t.ready)) {
        // A ready response is the common preparation barrier. Never move the
        // start backwards based on when a binary image was sent. The short
        // lead is only a scheduling cushion for the shared first frame.
        const startAt = at + (g.code ? 1100 : 320);
        g.phase='play'; g.start=startAt; g.started=at>=startAt;
        g.until=g.start+duration(g.type);
        for (const t of g.people) t.seen = at;
        touch(g);
        if (!g.started) {
          if (g.startTimer) clearTimeout(g.startTimer);
          g.startTimer = setTimeout(() => {
            g.startTimer = null;
            if (games.has(g.id) && g.phase === 'play' && !g.started) {
              try { tick(g); } catch (e) { console.error('[identify] start-tick', e.name); }
            }
          }, Math.max(1, startAt - at));
          g.startTimer.unref?.();
        }
      }
    } else if (g.phase==='play') {
      if (!g.started && g.start!=null && at>=g.start) {
        g.started=true;
        touch(g);
      }
      const s=g.type==='history' && g.started && g.people.some(t=>!t.done) ? stage(at-g.start) : g.step;
      if (s!==g.step) {g.step=s;touch(g);}
      if (at>g.until+grace) {
        for (const t of g.people) if (!t.done) submit(g,t,null);
      }
      if (g.people.every(t=>t.done)) {
        for (const t of g.people) t.total+=t.rows[g.index].score;
        if (g.type==='match') {
          if(g.index+1===g.count) complete(g);
          else prepare(g);
          flushWatches(g);
          return;
        }
        if (!g.practice && !g.code) {
          try { records.observe?.({type:g.type,question:g.deck[g.index],rows:g.people.map(t=>t.rows[g.index]),
            source:g.people[0].accountId?'solo':'guest',runId:g.id,index:g.index}); }
          catch (error) { console.error('[identify] statistics',error.code||error.name); }
        }
        g.phase='reveal';g.until=at+(g.code?7500:300000);
        if (g.index===g.count-1) {
          if (g.code) g.standings=expose(g,g.people[0]).players;
          finishScores(g);
        }
        touch(g);
      }
    } else if (g.phase==='reveal' && at>=g.until) {
      if (g.index===g.count-1) return complete(g);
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
    for (const w of [...g.watches]) {
      if (w.v!==g.version || at>=w.until) {
        try { w.respond(g); } catch { g.watches.delete(w); }
      }
    }
  }
  function answerElapsed(g,p,input) {
    const serverElapsed=now()-g.start;
    check(serverElapsed>=0,'本题尚未开始');
    const submitted=Number.isFinite(input.pressMs) ? input.pressMs :
      (Number.isFinite(input.ms) ? input.ms : serverElapsed);
    check(submitted>=0 && (input.pressMs==null || Number.isFinite(input.pressMs)) &&
      (input.ms==null || Number.isFinite(input.ms)),'答题时间无效');
    // The client timestamp is a press estimate. It may arrive after the press,
    // but it can never move into the future or beyond the fixed window.
    if (submitted >= duration(g.type) || serverElapsed > duration(g.type)+grace) return null;
    const exposed=g.type==='history'?p.maxExposedStep*4000:0;
    const observed=Math.min(duration(g.type)-1,serverElapsed);
    return Math.floor(Math.min(observed,Math.max(exposed,serverElapsed-grace,submitted)));
  }
  function begin(owner,b) {
    check(b && typeof b==='object','参数无效');
    check(!b.instantResult||b.rules===2,'玩法已更新，请刷新页面后开始');
    if (owner.ip) limit(owner.accountId ? 'identify-begin:'+owner.ip : 'identify-begin-guest:'+owner.ip,
      owner.accountId ? 60 : 30, 60000);
    const old=members.get(key(owner)) || restore(owner);
    if(old)tick(old);
    check(!old?.people.some(p=>p.key===key(owner)&&pendingResult(old,p)),'成绩还没保存，请重试保存');
    if(old?.phase==='end' && members.get(key(owner))===old) detach(old,old.people.find(t=>t.key===key(owner)));
    check(!members.has(key(owner)),'还有未结束的对局');
    let input = b;
    if (input.code != null) check(typeof input.code === 'string', '房间号格式无效');
    if (input.nickname != null && typeof input.nickname !== 'string') input = { ...input, nickname: '' };
    try {
      options.validateGuest(input,owner);
    } catch {
      // Stale guest nicknames shared with the listening game must never lock
      // guests out of the identification challenge where no nickname editor exists.
      if (!owner.accountId && input?.nickname) input = { ...input, nickname: '' };
      else throw Object.assign(new Error('该昵称不可用，请换一个'), { game: true });
    }
    const p=me(owner,input);
    ended.delete(p.key);
    if (input.code) {
      if (owner.ip) limit('identify-join:'+owner.ip, 30, 60000);
      const g=codes.get(input.code.trim().toUpperCase());
      check(g && g.phase==='lobby' && g.people.length<4,'房间已满或已关闭');
      g.people.push(p); touch(g); members.set(p.key,g); flushWatches(g);
      return expose(g,p);
    }
    check(Object.hasOwn(kinds,input.type) && typeof input.type==='string' && ['solo','room'].includes(input.mode),'请选择题型');
    check(!casual.includes(input.type)||input.mode==='solo','专题仅供单人练习');
    check(games.size<1000,'当前比赛较多，请稍后再试');
    const room=input.mode==='room';
    if (owner.ip) {
      let openByIp = 0, totalByIp = 0, guestByIp = 0;
      for (const existing of games.values()) {
        if (existing.ownerIp !== owner.ip) continue;
        totalByIp++;
        if (existing.code && existing.phase==='lobby') openByIp++;
        if (!existing.people[0]?.accountId) guestByIp++;
      }
      if (room) check(openByIp < 8, '同一网络待开始房间过多，请稍后再试');
      check(totalByIp < 16, '同一网络进行中的对局过多，请稍后再试');
      if (!owner.accountId) check(guestByIp < 8, '同一网络游客对局过多，请稍后再试');
    }
    const created=now();
    const g={id:uid(),people:[p],version:0,type:input.type,mode:input.mode,created,preload:Boolean(input.preload),
      ownerIp:owner.ip||null,tickErrors:0,
      count:casual.includes(input.type)?3:10,index:-1,watches:new Set(),practice:casual.includes(input.type)};
    if (room) {
      do {g.code=String(randomInt(100000,1000000));} while(codes.has(g.code));
      g.phase='lobby';g.until=created+900000;codes.set(g.code,g);
    } else {
      deal(g);
    }
    games.set(g.id,g);members.set(p.key,g);
    if(!room){
      persist(g);
      if(g.displaced){remove(g,null,true);check(false,'已有对局，请继续原局');}
    }
    return expose(g,p);
  }
  function action(g,p,b,owner) {
    check(b && typeof b==='object','参数无效');
    if (b.action==='takeover') {
      check(typeof b.client==='string' && b.client.length>0 && b.client.length<=100,'接管设备无效');
      check(b.id===g.id && b.index===g.index && b.version===g.version,'这局进度已更新，请刷新后重试');
      p.client=b.client; p.seen=now(); touch(g); flushWatches(g); return expose(g,p);
    }
    check(!p.client || b.client===p.client,'这局已在另一台设备上继续');
    check(b.seat==null || b.seat===p.id,'席位已变化');
    p.seen=now();
    // A lost response can leave the client retrying a transition after the
    // server has already moved on. These retries are idempotent for old and
    // new clients alike.
    if (b.action==='rematch' && b.id===g.previousId && g.phase==='lobby' && g.people[0]===p)
      return expose(g,p);
    check(b.id===g.id);
    if (b.action==='start' && g.phase!=='lobby' && g.people[0]===p && b.index===-1)
      return expose(g,p);
    if (b.action==='leave') {
      check((b.phase==null || b.phase===g.phase) && (b.done==null || Boolean(b.done)===Boolean(p.done)) &&
        (b.index==null || b.index===g.index),'这局进度已更新，请刷新后重试');
      check(!pendingResult(g,p),'成绩还没保存，请重试保存');
      check(!(g.index===g.count-1 && g.phase!=='end' && (p.done || g.phase==='reveal')),'最后一题已完成，不能退出');
      detach(g,p);return null;
    }
    if (b.action==='start' && g.phase==='lobby') {
      check(p===g.people[0] && g.people.length>=2,'至少两人才能开始');
      deal(g); flushWatches(g); return expose(g,p);
    }
    if (b.action==='rematch' && g.phase==='end' && g.code) {
      check(p===g.people[0],'等待房主再战');
      check(!g.people.some(t=>pendingResult(g,t)),'还有成绩未保存，请稍后再战');
      clearSaved(g);
      check(!options.isDraining?.(),'服务已更新，请返回首页重新开房');
      const at=now();
      for (const t of g.people) Object.assign(t,{total:0,rows:[],ready:false,done:false,saved:false,progress:null,seen:at,answerOrder:null,maxExposedStep:0,saveError:false});
      games.delete(g.id);g.previousId=g.id;g.id=uid();games.set(g.id,g);
      g.standings=null;g.finished=null;g.created=at;g.phase='lobby';g.until=at+900000;
      g.index=-1;g.deck=null;g.start=null;g.started=false;g.step=0;g.answerOrder=0;
      if (owner?.ip) g.ownerIp=owner.ip;
      touch(g); flushWatches(g);
      return expose(g,p);
    }
    // The response to "next" may be lost after the server has already moved
    // to the next loading phase. Retrying that exact transition is harmless.
    if ((b.action==='next' && g.phase==='load' || b.action==='answer' && g.type==='match') &&
        b.index===g.index-1 && !g.code)
      return expose(g,p);
    check(b.index===g.index && b.id===g.id);
    if(b.action==='ready' && g.phase==='load' && !p.ready) {p.ready=true;touch(g);}
    if(b.action==='answer' && g.phase==='play' && !p.done) {
      const q=g.deck[g.index];
      check(q.choices.includes(b.value),'请从本题的四个选项中选择');
      const elapsed=answerElapsed(g,p,b);
      submit(g,p,elapsed == null ? null : b.value,elapsed ?? duration(g.type),{
        pressMs:b.pressMs??b.ms??now()-g.start,receivedMs:now()-g.start,
        ...(g.type==='history' && {exposedStep:p.maxExposedStep}),
        ...(elapsed==null && {late:true})});
    }
    if(b.action==='next' && g.phase==='reveal' && !g.code) {
      if(g.index+1===g.count) complete(g);else prepare(g);
    }
    if(b.action==='save' && g.phase==='end') {
      const wasSaved=p.saved;
      commit(g,p);
      if(!wasSaved && p.saved) touch(g);
    }
    tick(g);
    return members.get(p.key)===g ? expose(g,p) : null;
  }
  function takeoverView(g,p) {
    return { takeover:true, id:g.id, type:g.type, mode:g.mode, index:g.index, count:g.count,
      phase:g.phase, version:g.version, submitted:Boolean(p.done), total:g.type==='match'&&g.phase!=='end'?0:p.total };
  }
  const timer=setInterval(()=>{
    if(now()>=nextCleanup){
      nextCleanup=now()+60000;
      for(const [id,row] of ended)if(row.until<=now())ended.delete(id);
      try{store.purgeIdentifyState?.(now());}catch(e){console.error('[identify] expiry',e.name);}
    }
    // Isolate clocks so one malformed or stale game cannot starve every
    // other room until the next interval, and evict repeatedly throwing games.
    for (const g of [...games.values()]) {
      try { tick(g); g.tickErrors = 0; }
      catch(e) {
        g.tickErrors = (g.tickErrors || 0) + 1;
        console.error('[identify] clock',e.name);
        if (g.tickErrors >= 3) remove(g,'对局暂时中断，请刷新后继续',true);
      }
    }
  },80);
  timer.unref();
  async function handle(req,res,op,owner,params) {
    try {
      const out=data=>json(res,200,data);
      const player=key(owner);
      const g=members.get(player) || (['act','state','watch','review','image','voice'].includes(op)?restore(owner):null);
      const p=g?.people.find(t=>t.key===player);
      const controls=()=>!p?.client || params.get('client')===p.client;
      function closed(){
        const entry=ended.get(player);
        if(!params.get('client') || !entry || entry.until<=now())return null;
        ended.delete(player);
        return {ended:true,reason:entry.reason};
      }
      if(p&&controls()&&(op==='watch'||op==='state'))p.seen=now();
      if (req.method==='GET') {
        if (op==='home') {
          const mine=owner.accountId?records.profile(owner.accountId):null;
          const pet=store.initialCompanion(owner.account?.favoriteCharacterId||params.get('favorite'));
          const preferred=owner.account?.favoriteCharacterId||params.get('favorite');
          const slot=g?null:store.readIdentifyState?.(stateKey(owner),now())?.value.game;
          const saved=slot?.mode==='daily'?null:slot;
          return out({roster,favorites,mine,pet,
            animations:store.companionAnimations?.() || [],
            favorite:companions.has(preferred)?preferred:undefined,
            nickname:owner.account?.nickname, accountId:owner.accountId,
            active:g?.id||saved?.id,activeRelease:g?release:saved?.release,release,now:now()});
        }
        if(op==='portrait') {
          const file=hdPortrait(params.get('character'),params.get('look'));
          check(file,'造型不存在');
          const bytes=await readFile(file);
          if (res.destroyed || res.writableEnded) return;
          res.writeHead(200,{'Content-Type':'image/webp','Cache-Control':'private, max-age=3600',
            'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin'});
          return res.end(bytes);
        }
        if(op==='example'||op==='detail') {
          if (owner.ip) limit('identify-example:'+owner.ip, 90, 60000);
          const type=params.get('type');
          check(visual.includes(type));
          const id=params.get('character');
          const requestedLook=op==='detail'?params.get('look'):null;
          let costume;
          if(id){
            check(allowed.has(id)&&owner.accountId);
            const found=records.profile(owner.accountId).discoveries[id];
            check(found?.parts?.includes(type));
            costume=found.lastByPart?.[type];
            check(costume && (!requestedLook || requestedLook===costume),'该部位的原造型暂不可用');
          }
          let sample=null;
          if (!id) {
            if (!exampleCache.has(type)) exampleCache.set(type, buildVisual({type,seed:'club',count:1})[0]);
            sample = exampleCache.get(type);
          }
          const example=id||sample.answer;
          const preferredLook = id ? costume : sample.reveal.costumeId;
          const part=compareVisual(type,example,preferredLook);
          check(part,'该造型的原图暂不可用');
          if(op==='detail'){
            const selected=params.has('outline')?compareVisual('silhouette',example,part.costumeId):part;
            check(selected?.asset);
            let bytes;
            try { bytes=await readClue(selected.asset); }
            catch { check(false,'示例图暂不可用'); }
            if (res.destroyed || res.writableEnded) return;
            const cacheable = requestedLook && requestedLook === String(part.costumeId);
            res.writeHead(200,{
              'Content-Type':'image/webp',
              'X-Content-Type-Options':'nosniff',
              'Cross-Origin-Resource-Policy':'same-origin',
              'Cache-Control':cacheable?'private, max-age=3600':'private, no-cache',
            });
            return res.end(bytes);
          }
          const detail=prefix+'detail?'+new URLSearchParams({type,...(id&&{character:id}),look:part.costumeId});
          const full=portraitUrl(example,part.costumeId,part.full);
          return out({id:example,full,box:part.box,
            outline:full===part.full&&part.costumeId!=='school'?detail+'&outline=1':undefined,
            colors:part.colors,samples:part.samples,costumeId:part.costumeId,outfit:part.outfit,
            image:part.asset&&detail});
        }
        if(op==='album') {
          if (owner.ip) limit('identify-album:'+owner.ip, 90, 60000);
          const id=params.get('character');
          check(allowed.has(id),'请选择角色');
          const available=visualOptions(id);
          const found=owner.accountId?records.profile(owner.accountId).discoveries[id]:null;
          return out({parts:available.parts,outfits:available.outfits.filter(o=>found?.outfits?.includes(String(o.id)))
            .map(o=>({...o,full:portraitUrl(id,o.id,o.full)}))});
        }
        if(op==='board') {
          if (owner.ip) limit('identify-board:'+owner.ip, 60, 60000);
          const board=params.get('board'),type=params.get('type');
          check(['overall','type'].includes(board) && (board==='overall'||Object.hasOwn(kinds,type)));
          return out(records.ranking({board,type,viewerId:owner.accountId}));
        }
        if(op==='card') {
          if (owner.ip) limit('identify-card:'+owner.ip, 90, 60000);
          const id=params.get('account');
          check(/^\d{1,20}$/.test(id));
          const card=records.card(id);
          check(card.nickname && (id===owner.accountId||card.points||store.hasIdentifyProfile?.(id,'identifyV2')||store.hasIdentifyProfile?.(id)));
          return out(card);
        }
        if(op==='state') {
          if (g) tick(g);
          if(!g || members.get(player)!==g || !g.people.includes(p))return out(closed());
          return out(controls()?expose(g,p):takeoverView(g,p));
        }
        check(g && p,'对局已结束');
        if(op==='review') {
          tick(g);
          check(members.get(player)===g && now()<g.until,'五分钟回看时间已到');
          const rawIndex = params.get('index');
          check(g.phase==='end' && params.get('id')===g.id && rawIndex!=null && rawIndex!=='','对局尚未结束');
          const index=Number(rawIndex);
          check(Number.isInteger(index) && index>=0 && index<g.count,'题目不存在');
          return out(resultAt(g,p,index));
        }
        if(op==='watch') {
          tick(g);
          if (members.get(player)!==g || !g.people.includes(p)) return out(closed());
          if (!controls())
            return out(takeoverView(g,p));
          if (params.has('id')) {
            const reqId = params.get('id');
            if (reqId === g.previousId) return out(expose(g,p));
            check(reqId===g.id,'对局已切换');
          }
          const v=Number(params.get('v'));
          if(v!==g.version) return out(expose(g,p));
          for (const existing of [...g.watches]) if (existing.player === p) {
            try { existing.respond(g); } catch { g.watches.delete(existing); }
          }
          const watch={v,player:p,until:now()+12000,respond:cur=>{
            g.watches.delete(watch);
            if(!res.destroyed && !res.writableEnded) out(cur&&cur.people.includes(p)?
              controls()?expose(cur,p):takeoverView(cur,p):closed());
          }};
          g.watches.add(watch);
          res.once('close',()=>g.watches.delete(watch));return;
        }
        if(op==='image') {
          const rawIndex = params.get('index');
          const reviewIndex=rawIndex!=null && rawIndex!=='' ? Number(rawIndex) : g.index;
          const question=g.deck?.[reviewIndex];
          const reviewing=params.get('id')===g.id && (g.phase==='end' || (g.phase==='reveal' && reviewIndex===g.index));
          check(Number.isInteger(reviewIndex) && g.ticket===params.get('ticket') && question?.visual &&
            (reviewing || (reviewIndex===g.index && (g.phase==='load'||g.phase==='play'))));
          let asset=question.visual.asset;
          if(params.has('outline')) {
            check(reviewing && question.reveal?.costumeId);
            asset=compareVisual('silhouette',question.answer,question.reveal.costumeId)?.asset;
          } else if(params.has('option')) {
            const id=question.choices[params.get('option')];
            check(reviewing && typeof id==='string' && question.choiceLooks?.[id]);
            asset=compareVisual(g.type,id,question.choiceLooks[id])?.asset;
          }
          check(asset);
          let bytes;
          try { bytes=await readClue(asset); }
          catch { if(g.phase==='load' && question===g.deck[g.index])g.assetError=true; check(false,'题图暂不可用'); }
          if (res.destroyed || res.writableEnded) return;
          res.writeHead(200,{
            'Content-Type':'image/webp',
            'X-Content-Type-Options':'nosniff',
            'Cross-Origin-Resource-Policy':'same-origin',
            'Cache-Control':'private, no-store',
          });
          return res.end(bytes);
        }
        if(op==='voice') {
          const id=params.get('voice');
          check(['reveal','end'].includes(g.phase) && g.deck.slice(0,g.index+1).some(q=>q.lines?.some(l=>l.voiceId===id)));
          const asset = options.audio(getVoice(id));
          if (!asset) return json(res,404,{error:'audio_unavailable',message:'原声暂不可用'});
          return serveAsset(req,res,asset);
        }
      }
      if (req.method!=='POST') {
        res.setHeader('Allow','GET, POST');
        return json(res,405,{error:'method_not_allowed',message:'不支持的请求方式'});
      }
      const b=await readBody(req);
      if(op==='begin')return out(begin(owner,b));
      if(op==='feature'){
        if (owner.ip) limit('identify-feature:'+owner.ip, 20, 60000);
        check(owner.accountId && Array.isArray(b?.ids) && b.ids.length<=3);
        records.feature(owner.accountId,b.ids);return out(records.profile(owner.accountId));
      }
      check(g && p && op==='act' && members.get(player)===g && g.people.includes(p),'对局已结束');
      check(['start','ready','answer','next','leave','rematch','save','takeover'].includes(b?.action),'未知操作');
      return out(action(g,p,b,owner));
    }catch(e){
      if(e.status)return json(res,e.status,{error:e.code,message:e.message});
      if(!e.game)throw e;
      return json(res,409,{message:e.message});
    }
  }
  // A finished game still owns the original clues and replay tickets until
  // everyone leaves or the five-minute results window closes.
  return { handle,active:()=>[...games.values()].some(g=>
    !g.delayed||g.phase!=='load'||!g.people[0]?.persistRev),close(){
    clearInterval(timer);
    for(const g of games.values())remove(g,null,true);
    records.close?.();
  } };
}
module.exports={createGame};
