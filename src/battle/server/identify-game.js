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
const grace = 350;
const inputAllowanceMs = 350;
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
  const roster = store.identificationRoster();
  const allowed = new Set(roster.map(row=>row.id));
  const games = new Map(), members = new Map(), codes = new Map(), exampleCache = new Map();
  const touch = g => { g.version++; };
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
      favorite:allowed.has(favorite) ? favorite : 'daringtact', total:0, rows:[], seen:now(),
      maxExposedStep:0, imageServedAt:null};
  }
  function resultAt(g,p,index) {
    const q=g.deck[index], row=p.rows[index];
    check(q && row,'题目记录不存在');
    const url=prefix+'image?'+new URLSearchParams({ticket:g.ticket,index,id:g.id,battle_release:release});
    const visual = q.visual?.asset ? {kind:'layer',asset:url} : q.visual;
    const outline=q.reveal?.costumeId && q.reveal.costumeId!=='school'
      ? (g.type==='silhouette'?url:url+'&outline=1') : undefined;
    const alternatives = q.choiceLooks && q.choices.map((id,i)=>{
      const look=compareVisual(g.type,id,q.choiceLooks[id]);
      return {id, outfit:look.outfit, colors:look.colors,
        asset:look.asset ? id===q.answer ? visual.asset : url+'&option='+i : undefined};
    });
    return {type:g.type,answer:q.answer, alternatives, choices:q.choices, correctIndex:q.correctIndex,
      clues:q.clues, profile:q.profile, lines:q.lines, target:q.target, visual, outline, reveal:q.reveal,...row};
  }
  function expose(g,p) {
    const q=g.deck?.[g.index], at=now();
    const finished = g.phase==='end', revealed=finished || g.phase==='reveal';
    const state = { id:g.id, code:g.code, type:g.type, mode:g.mode, phase:g.phase, release,
      version:g.version, index:g.index, count:g.count, start:g.start, until:g.until,
      me:p.id, host:g.people[0]?.id, ready:p.ready, practice:g.practice, date:g.date,
      submitted:p.done, saved:p.saved, now:at, players:g.standings || g.people.map(t=>({
        id:t.id, nickname:t.nickname, favorite:t.favorite, total:g.type==='match'&&!finished?0:t.total, ready:t.ready,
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
    if (p.done) return state;
    const preStart = g.phase==='play' && g.start!=null && at < g.start;
    // Binary visual layers need preloading in load; swatches have no binary fetch
    // so withhold them until g.start just like text clues.
    if (q.visual) {
      if (q.visual.asset) state.visual = {kind:'layer',asset:prefix+'image?ticket='+g.ticket+'&battle_release='+release};
      else if (g.phase==='play' && !preStart) state.visual = q.visual;
    }
    if (g.phase==='load' || preStart) return state;
    state.choices=q.choices;
    if (q.clues) {
      state.clues=q.clues.slice(0,g.step+1);
      p.maxExposedStep=Math.max(p.maxExposedStep||0,g.step);
    }
    if (q.profile) state.profile=q.profile;
    if (q.lines) state.lines=q.lines.map(({ja,zh})=>({ja,zh}));
    if (g.type==='reverse') state.target=q.target;
    return state;
  }
  function remove(g) {
    if (g.startTimer) { clearTimeout(g.startTimer); g.startTimer = null; }
    for (const p of g.people) if (members.get(p.key)===g) members.delete(p.key);
    games.delete(g.id);
    if (g.code) codes.delete(g.code);
    flushWatches(g, null);
  }
  function detach(g,p) {
    if (members.get(p.key)===g) members.delete(p.key);
    if (!g.code || (p===g.people[0] && g.phase==='lobby')) return remove(g);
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
          id: t.id, nickname: t.nickname, favorite: t.favorite, total: t.total, ready: t.ready,
          status: t.done ? '已作答' : '已离场', answerOrder: t.answerOrder || null,
          score: t.rows[g.index]?.score ?? 0, elapsed: t.rows[g.index]?.elapsed,
        }));
        complete(g);
        return;
      }
      return remove(g);
    }
    touch(g);
    flushWatches(g);
  }
  function prepare(g) {
    g.phase='load'; g.index++; g.step=0; g.start=null; g.started=false; g.ticket=uid();
    g.until=now()+(g.code?roomLoadMs:soloLoadMs); g.answerOrder=0;
    for (const t of g.people) Object.assign(t,{done:false,ready:false,answerOrder:null,maxExposedStep:0,imageServedAt:null});
    touch(g);
  }
  function deal(g) {
    const build=visual.includes(g.type)?buildVisual:buildQuestions;
    // Guests practicing daily mode receive yesterday's puzzle so today's live
    // ranked daily question cannot be spoiled via incognito windows.
    const dailyDate = g.mode==='daily' && !g.people[0]?.accountId ? day(g.created - 86400000) : g.date;
    g.deck=g.mode==='daily'
      ? [dailyQuestion(g.type, dailyDate, { secret: options.dailySecret })]
      : build({type:g.type,count:g.count,seed:uid(),feedback:g.mode==='solo'?records.feedback:undefined});
    check(g.deck?.length===g.count && g.deck.every(q=>q?.choices?.length===4 &&
      new Set(q.choices).size===4 && (g.type==='reverse' ? q.choices.includes(q.correctIndex)
        : q.choices.includes(q.answer) && q.choices.every(id=>allowed.has(id)))),'题库正在整理，请稍后再试');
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
    finishScores(g); touch(g); flushWatches(g);
  }
  function submit(g,p,value,elapsed=duration(g.type)) {
    const q=g.deck[g.index];
    const correct=value!=null && value===(g.type==='reverse'?q.correctIndex:q.answer);
    if (value!=null) p.answerOrder=++g.answerOrder;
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
        let startAt = at + (g.code ? 1100 : 320);
        // Penalize intentional ready-holding after a solo visual asset was already served.
        if (!g.code && g.people[0]?.imageServedAt != null) {
          const excess = Math.max(0, at - g.people[0].imageServedAt - 1800);
          if (excess > 0) startAt = at - Math.min(duration(g.type) - 1000, excess);
        }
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
          try { records.observe?.({type:g.type,question:g.deck[g.index],rows:g.people.map(t=>t.rows[g.index])}); }
          catch (error) { console.error('[identify] statistics',error.code||error.name); }
        }
        g.phase='reveal';g.until=at+(g.code?7500:300000);
        if (g.index===g.count-1) {
          if(g.instantResult)return complete(g);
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
    } else if (!g.code && (g.phase==='reveal' || g.phase==='end')) {
      if (at - g.people[0].seen > soloIdleMs) return remove(g);
    }
    for (const w of [...g.watches]) {
      if (w.v!==g.version || at>=w.until) {
        try { w.respond(g); } catch { g.watches.delete(w); }
      }
    }
  }
  function answerElapsed(g,p,input) {
    const elapsed=now()-g.start;
    check(elapsed>=0,'本题尚未开始');
    const submitted=Number.isFinite(input.ms)?input.ms:elapsed;
    // A press across a clue boundary cannot precede a clue already delivered.
    const exposed=g.type==='history'?p.maxExposedStep*4000:0;
    return Math.round(Math.min(duration(g.type),elapsed,
      Math.max(0,elapsed-inputAllowanceMs,submitted,exposed)));
  }
  function begin(owner,b) {
    check(b && typeof b==='object','参数无效');
    check(!b.instantResult||b.rules===2,'玩法已更新，请刷新页面后开始');
    if (owner.ip) limit(owner.accountId ? 'identify-begin:'+owner.ip : 'identify-begin-guest:'+owner.ip,
      owner.accountId ? 60 : 30, 60000);
    const old=members.get(key(owner));
    if(old?.phase==='end') detach(old,old.people.find(t=>t.key===key(owner)));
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
    if (input.code) {
      if (owner.ip) limit('identify-join:'+owner.ip, 30, 60000);
      const g=codes.get(input.code.trim().toUpperCase());
      check(g && g.phase==='lobby' && g.people.length<4,'房间已满或已关闭');
      g.people.push(p); touch(g); members.set(p.key,g); flushWatches(g);
      return expose(g,p);
    }
    check(Object.hasOwn(kinds,input.type) && typeof input.type==='string' && ['solo','daily','room'].includes(input.mode),'请选择题型');
    check(!casual.includes(input.type)||input.mode==='solo','专题仅供单人练习');
    check(games.size<1000,'当前比赛较多，请稍后再试');
    const daily=input.mode==='daily', room=input.mode==='room';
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
    const g={id:uid(),people:[p],version:0,type:input.type,mode:input.mode,date:day(created),created,
      ownerIp:owner.ip||null,tickErrors:0,
      count:daily?1:casual.includes(input.type)?3:10,index:-1,watches:new Set(),practice:casual.includes(input.type),
      instantResult:daily&&input.instantResult===true};
    if (room) {
      do {g.code=String(randomInt(100000,1000000));} while(codes.has(g.code));
      g.phase='lobby';g.until=created+900000;codes.set(g.code,g);
    } else deal(g);
    if (daily) {
      if (p.accountId) g.practice=!records.reserveDaily({accountId:p.accountId,type:g.type,at:g.created,runId:g.id});
      else g.practice=true;
    }
    games.set(g.id,g);members.set(p.key,g);
    return expose(g,p);
  }
  function action(g,p,b,owner) {
    check(b && typeof b==='object','参数无效');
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
      deal(g); flushWatches(g); return expose(g,p);
    }
    if (b.action==='rematch' && g.phase==='end' && g.code) {
      check(p===g.people[0],'等待房主再战');
      check(!options.isDraining?.(),'服务已更新，请返回首页重新开房');
      const at=now();
      for (const t of g.people) Object.assign(t,{total:0,rows:[],ready:false,done:false,saved:false,progress:null,seen:at,answerOrder:null,maxExposedStep:0,imageServedAt:null});
      games.delete(g.id);g.previousId=g.id;g.id=uid();games.set(g.id,g);
      g.standings=null;g.finished=null;g.created=at;g.date=day(at);g.phase='lobby';g.until=at+900000;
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
      if(now()>g.until+grace) submit(g,p,null);
      else submit(g,p,b.value,answerElapsed(g,p,b));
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
  const timer=setInterval(()=>{
    // Isolate clocks so one malformed or stale game cannot starve every
    // other room until the next interval, and evict repeatedly throwing games.
    for (const g of [...games.values()]) {
      try { tick(g); g.tickErrors = 0; }
      catch(e) {
        g.tickErrors = (g.tickErrors || 0) + 1;
        console.error('[identify] clock',e.name);
        if (g.tickErrors >= 3) remove(g);
      }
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
            const allowedLook = requestedLook && (
              requestedLook === found.lastByPart?.[type] ||
              found.outfits?.includes(requestedLook) ||
              requestedLook === 'school'
            ) ? requestedLook : null;
            costume=allowedLook || found.lastByPart?.[type] || (type==='colors'?found.outfits?.[0]:'school');
          }
          let sample=null;
          if (!id) {
            if (!exampleCache.has(type)) exampleCache.set(type, buildVisual({type,seed:'club',count:1})[0]);
            sample = exampleCache.get(type);
          }
          const example=id||sample.answer;
          const preferredLook = id ? costume : sample.reveal.costumeId;
          const part=compareVisual(type,example,preferredLook) || compareVisual(type,example);
          check(part);
          if(op==='detail'){
            check(part.asset);
            let bytes;
            try { bytes=await readFile(path.join(__dirname,'identify-layers',part.asset)); }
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
          return out({id:example,full:part.full,box:part.box,
            colors:part.colors,samples:part.samples,costumeId:part.costumeId,outfit:part.outfit,
            image:part.asset&&prefix+'detail?'+new URLSearchParams({type,...(id&&{character:id}),look:part.costumeId})});
        }
        if(op==='album') {
          if (owner.ip) limit('identify-album:'+owner.ip, 90, 60000);
          const id=params.get('character');
          check(allowed.has(id),'请选择角色');
          return out(visualOptions(id));
        }
        if(op==='board') {
          if (owner.ip) limit('identify-board:'+owner.ip, 60, 60000);
          const board=params.get('board'),type=params.get('type');
          check(['overall','type','daily'].includes(board) && (board==='overall'||Object.hasOwn(kinds,type)));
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
          return out(g && members.get(player)===g && g.people.includes(p) ? expose(g,p) : null);
        }
        check(g && p,'对局已结束');
        if(op==='review') {
          const rawIndex = params.get('index');
          check(g.phase==='end' && params.get('id')===g.id && rawIndex!=null && rawIndex!=='','对局尚未结束');
          const index=Number(rawIndex);
          check(Number.isInteger(index) && index>=0 && index<g.count,'题目不存在');
          return out(resultAt(g,p,index));
        }
        if(op==='watch') {
          tick(g);
          if (members.get(player)!==g || !g.people.includes(p)) return out(null);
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
            if(!res.destroyed && !res.writableEnded) out(cur&&cur.people.includes(p)?expose(cur,p):null);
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
            (reviewing || (!p.done && reviewIndex===g.index)));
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
          const file=path.join(__dirname,'identify-layers',asset);
          let bytes;
          try { bytes=await readFile(file); }
          catch { check(false,'题图暂不可用'); }
          if (res.destroyed || res.writableEnded) return;
          if (!reviewing && !g.code && g.phase==='load') p.imageServedAt ??= now();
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
      check(['start','ready','answer','next','leave','rematch','save'].includes(b?.action),'未知操作');
      return out(action(g,p,b,owner));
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
