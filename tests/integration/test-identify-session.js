'use strict';

// A small real session exercise for the identify state machine. It uses the
// production question builders and store, while keeping time deterministic so
// timeout and retry races can be asserted without waiting in wall-clock time.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createStore} = require('../../src/battle/server/battle-store');
const {createGame} = require('../../src/battle/server/identify-game');
const {points,duration,visual} = require('../../src/web/frontend/identify/rules.js');

const root=path.resolve(__dirname,'../../data');
const db=path.join(os.tmpdir(),`uma-identify-session-${process.pid}-${Date.now()}.sqlite`);
const assets=fs.mkdtempSync(path.join(os.tmpdir(),'uma-identify-session-assets-'));
const store=createStore(root,{dbPath:db,assetsDir:assets});
let clock=Date.parse('2026-01-04T12:00:00Z');
const owner={guestId:'session-test',accountId:null,account:null};
const release='session-test';
const json=(res,status,value)=>{res.status=status;res.value=value;res.end();};
const readBody=async req=>req.body;
const validateGuest=(input,who)=>{
  if (!who.accountId && input?.nickname === 'taken-name')
    throw Object.assign(new Error('nickname_unavailable'), { status: 409, code: 'nickname_unavailable' });
};
const limits = new Map();
const guard = {
  limited(bucket, max) {
    const n = (limits.get(bucket) || 0) + 1;
    limits.set(bucket, n);
    return n > max;
  },
};
const game=createGame({store,guard,now:()=>clock,json,readBody,validateGuest,release,
  audio:()=>path.join(assets,'missing.mp3'),serveAsset() { throw new Error('asset not expected'); }});
function request(method,op,ownerArg=owner,params={},body) {
  const req={method,body};
  const res={destroyed:false,status:0,headers:{},value:undefined,end(data){this.done=true;if(data!==undefined)this.raw=data;},writeHead(status,headers){this.status=status;if(headers)Object.assign(this.headers,headers);},setHeader(k,v){this.headers[k]=v;},once(){}};
  return Promise.resolve(game.handle(req,res,op,ownerArg,new URLSearchParams(params))).then(()=>res);
}
const advance=ms=>{clock+=ms;};

(async()=>{
  try {
    assert.equal(store.identificationRoster().length,138);
    for (const type of [...visual,'profile','quote']) {
      assert.ok(10*points(type,duration(type))>9*points(type,0));
    }
    for (const type of ['match','reverse']) {
      const guest={guestId:'casual-'+type};
      const start=(await request('POST','begin',guest,{}, {type,mode:'solo'})).value;
      let roster;
      for(let index=0;index<3;index++){
        const post=(action,value)=>request('POST','act',guest,{}, {id:start.id,index,action,value});
        await post('ready');
        advance(1000);
        const state=(await request('GET','state',guest)).value;
        assert.equal(state.choices.length,4);
        assert.ok(state.lines.every(line=>!line.voiceId&&!line.characterId));
        assert.equal(state.correctIndex,undefined);
        if(type==='match'){
          roster??=state.choices;
          assert.deepEqual(state.choices,roster);
          assert.equal(state.players[0].total,0);
        }
        const answer=(await post('answer',state.choices[0])).value;
        if(type==='match'&&index<2) {
          assert.equal(answer.phase,'load');
          assert.equal(answer.result,undefined);
          assert.equal((await post('answer',state.choices[1])).value.index,index+1);
        } else {
          assert.equal(answer.result.pick,state.choices[0]);
          if(type==='reverse')await post('next');
        }
      }
      assert.equal((await request('GET','state',guest)).value.phase,'end');
      await request('POST','act',guest,{}, {id:start.id,index:2,action:'leave'});
    }
    let res=await request('POST','begin',owner,{}, {type:'profile',mode:'daily',nickname:'测试'});
    assert.equal(res.status,200); let state=res.value;
    assert.equal(state.phase,'load');
    assert.equal(state.profile,undefined);
    res=await request('POST','act',owner,{}, {id:state.id,index:state.index,action:'ready'});
    assert.equal(res.status,200); state=res.value;
    // Give the loading phase a second heartbeat, then let the question time
    // out. The same request also demonstrates that ready is idempotent.
    advance(1000);
    res=await request('POST','act',owner,{}, {id:state.id,index:state.index,action:'ready'});
    assert.equal(res.status,200); state=res.value;
    assert.equal(state.phase,'play');
    assert.ok(state.profile.height);
    advance(13000);
    res=await request('POST','act',owner,{}, {id:state.id,index:state.index,action:'ready'});
    assert.equal(res.status,200); state=res.value;
    assert.equal(state.phase,'reveal');
    assert.equal(state.submitted,true);
    // A final-round player cannot abandon the result before it is recorded.
    res=await request('POST','act',owner,{}, {id:state.id,index:state.index,action:'leave'});
    assert.equal(res.status,409);
    // Complete the final round, then retrieve the persisted review payload.
    res=await request('POST','act',owner,{}, {id:state.id,index:state.index,action:'next'});
    assert.equal(res.status,200); state=res.value;
    assert.equal(state.phase,'end');
    assert.equal(game.active(),true,'an open review keeps its serving process alive');
    res=await request('GET','review',owner,{id:state.id,index:'0'});
    assert.equal(res.status,200);
    assert.equal(res.value.timeout,true);
    assert.equal(res.value.type,'profile');
    // Duplicate next from a lost response is harmless after the result exists.
    res=await request('POST','act',owner,{}, {id:state.id,index:state.index,action:'next'});
    assert.equal(res.status,200);
    res=await request('POST','act',owner,{}, {id:state.id,index:state.index,action:'leave'});
    assert.equal(res.status,200);
    assert.equal((await request('GET','state')).value,null);
    assert.equal(game.active(),false,'the final exit releases the process');

    for (const mode of ['solo','daily']) {
      const start=(await request('POST','begin',owner,{}, {type:'profile',mode})).value;
      const act=(action,value)=>request('POST','act',owner,{}, {id:start.id,index:0,action,value});
      await act('ready');
      advance(1320);
      const live=(await request('GET','state')).value;
      assert.equal(new Set(live.choices).size,4);
      assert.ok(live.profile && !live.result && !live.answer && !live.lock);
      assert.equal((await act('answer','not-a-choice')).status,409);
      const answered=(await act('answer',live.choices[0])).value;
      assert.equal(answered.result.pick,live.choices[0]);
      assert.equal(answered.result.elapsed,1000);
      assert.equal(answered.result.timeout,false);
      if(mode==='daily')await act('next');
      await act('leave');
    }

    // Invalid transition inputs must be rejected instead of silently
    // refreshing the current state.
    const invalid=(await request('POST','begin',owner,{}, {type:'profile',mode:'daily',nickname:'测试'})).value;
    res=await request('POST','act',owner,{}, {id:invalid.id,index:invalid.index,action:'unknown'});
    assert.equal(res.status,409);
    res=await request('GET','voice',owner,{voice:'missing'});
    assert.equal(res.status,409);
    res=await request('POST','act',owner,{}, {id:invalid.id,index:invalid.index,action:'leave'});
    assert.equal(res.status,200);

    // A two-seat game cannot start with only one ready player.
    const timeoutRoom=(await request('POST','begin',owner,{}, {type:'history',mode:'room'})).value;
    const late={guestId:'late'};
    await request('POST','begin',late,{}, {code:timeoutRoom.code});
    await request('POST','act',owner,{}, {id:timeoutRoom.id,index:-1,action:'start'});
    const loading=(await request('POST','act',owner,{}, {id:timeoutRoom.id,index:0,action:'ready'})).value;
    assert.equal(loading.phase,'load');
    advance(45001);
    await request('POST','act',owner,{}, {id:timeoutRoom.id,index:0,action:'ready'});
    assert.equal((await request('GET','state',owner)).value,null);
    assert.equal((await request('GET','state',late)).value,null);

    // Three ready players can finish the match even if their host times out.
    const room=(await request('POST','begin',owner,{}, {type:'history',mode:'room'})).value;
    const a={guestId:'a'},b={guestId:'b'},c={guestId:'c'};
    for(const guest of [a,b,c])await request('POST','begin',guest,{}, {code:room.code});
    const act=async(who,action,value,index=0)=>request('POST','act',who,{}, {id:room.id,index,action,value});
    assert.equal((await act(owner,'start',null,-1)).value.clues,undefined);
    for(const guest of [a,b,c])assert.equal((await act(guest,'ready')).value.phase,'load');
    advance(45001);
    for(const guest of [a,b,c])await request('GET','state',guest);
    const active=(await act(a,'ready')).value;
    assert.equal(active.phase,'play');
    assert.equal(active.players.length,3);
    assert.equal(active.host,active.me);
    assert.equal((await request('GET','state',owner)).value,null);
    advance(1300);
    const open=(await request('GET','state',a)).value;
    assert.equal(open.clues.length,1);
    assert.equal(open.choices.length,4);
    const locked=(await act(a,'answer',open.choices[0])).value;
    assert.equal(locked.players.find(player=>player.id===locked.me).answerOrder,1);
    assert.equal(locked.clues,undefined);
    assert.equal(locked.result,undefined);
    advance(4500);
    const peer=(await act(b,'ready')).value;
    assert.deepEqual(peer.choices,open.choices);
    assert.equal(peer.clues.length,2);
    assert.equal(peer.players.find(player=>player.id===locked.me).status,'已作答');
    assert.equal(peer.players.find(player=>player.id===locked.me).pick,undefined);
    assert.equal((await act(a,'answer',open.choices[2])).status,200);
    const second=(await act(c,'answer',open.choices[1])).value;
    assert.equal(second.players.find(player=>player.id===second.me).answerOrder,2);
    advance(16000);
    const lateAnswer=await act(b,'answer',open.choices[2]);
    assert.equal(lateAnswer.value.submitted,true);
    const result=(await act(a,'ready')).value;
    assert.equal(result.phase,'reveal');
    assert.equal(result.result.pick,open.choices[0]);
    assert.equal(result.result.elapsed,locked.now-locked.start);
    assert.equal(result.players.find(player=>player.id===result.me).total,result.result.correct?points('history',result.result.elapsed):0);
    assert.equal(result.players[1].total,0);
    assert.equal((await request('GET','state',b)).value.result.pick,null);
    assert.equal((await request('GET','review',a,{id:room.id,index:'0'})).status,409);

    // Clean up active room before running hardening assertions.
    for (const guest of [a,b,c]) await request('POST','act',guest,{},{id:room.id,index:0,action:'leave'});

    // Guest stale/taken nickname falls back gracefully instead of returning 409.
    const guestFallbackOwner={guestId:'guest-fallback-1',accountId:null,account:null};
    res=await request('POST','begin',guestFallbackOwner,{},{type:'profile',mode:'daily',nickname:'taken-name'});
    assert.equal(res.status,200);
    assert.equal(res.value.players[0].nickname,'游客gue');
    await request('POST','act',guestFallbackOwner,{},{id:res.value.id,index:0,action:'leave'});

    // Waiting lobby survives mobile app switching (>35s, e.g. 60s) and still
    // expires after the 180s lobby idle limit.
    const lobbyHost={guestId:'lobby-host-1',accountId:null,account:null};
    const lobbyPeer={guestId:'lobby-peer-1',accountId:null,account:null};
    const lobby=(await request('POST','begin',lobbyHost,{},{type:'history',mode:'room'})).value;
    await request('POST','begin',lobbyPeer,{},{code:lobby.code});
    advance(60000);
    // Peer pings state -> triggers idle check on host (60s > old 35s limit, < 180s).
    const after60=await request('GET','state',lobbyPeer);
    assert.equal(after60.status,200);
    assert.equal(after60.value.phase,'lobby');
    assert.equal(after60.value.players.length,2);
    // Watch deduplication: a second watch from the same player resolves the first.
    const w1Req={method:'GET'};
    let w1Resolved=false;
    const w1Res={destroyed:false,status:0,end(){w1Resolved=true;},writeHead(s){this.status=s;},setHeader(){},once(){}};
    const w1Promise=game.handle(w1Req,w1Res,'watch',lobbyPeer,new URLSearchParams({id:lobby.id,v:String(after60.value.version)}));
    const w2Req={method:'GET'};
    const w2Res={destroyed:false,status:0,end(){},writeHead(s){this.status=s;},setHeader(){},once(){}};
    game.handle(w2Req,w2Res,'watch',lobbyPeer,new URLSearchParams({id:lobby.id,v:String(after60.value.version)}));
    await w1Promise;
    assert.equal(w1Resolved,true,'stale watch for same player must be evicted immediately');
    await request('POST','act',lobbyHost,{},{id:lobby.id,index:-1,action:'leave'});

    // Example & detail respect look param and cache headers cleanly.
    const ex=await request('GET','example',owner,{type:'eyes'});
    assert.equal(ex.status,200);
    assert.ok(ex.value.image.includes('look='));
    const lookParam=new URL('http://x'+ex.value.image).searchParams.get('look');
    const detWithLook=await request('GET','detail',owner,{type:'eyes',look:lookParam});
    assert.equal(detWithLook.status,200);
    assert.equal(detWithLook.headers['Cache-Control'],'private, max-age=3600');
    const detNoLook=await request('GET','detail',owner,{type:'eyes'});
    assert.equal(detNoLook.status,200);
    assert.equal(detNoLook.headers['Cache-Control'],'private, no-cache');

    // Per-IP open lobby cap blocks creating >8 simultaneous lobby rooms from one IP.
    const floodRooms=[];
    for (let i=0;i<8;i++) {
      const h={guestId:`flood-${i}`,ip:'198.51.100.7',accountId:null,account:null};
      const created=await request('POST','begin',h,{},{type:'profile',mode:'room'});
      assert.equal(created.status,200);
      floodRooms.push({owner:h,id:created.value.id});
    }
    const ninth=await request('POST','begin',{guestId:'flood-8',ip:'198.51.100.7',accountId:null,account:null},{},{type:'profile',mode:'room'});
    assert.equal(ninth.status,409);
    for (const r of floodRooms) await request('POST','act',r.owner,{},{id:r.id,index:-1,action:'leave'});

    // Rate limiting returns 429 when guard trips.
    limits.set('identify-card:203.0.113.9', 90);
    const rateLimited=await request('GET','card',{guestId:'rl',ip:'203.0.113.9',accountId:null,account:null},{account:'1'});
    assert.equal(rateLimited.status,429);

    // P0-S2: colors swatches must NOT be exposed during load or pre-start, only after g.start.
    const colorOwner={guestId:'color-anti-cheat',accountId:null,account:null};
    const cStart=(await request('POST','begin',colorOwner,{},{type:'colors',mode:'solo'})).value;
    assert.equal(cStart.phase,'load');
    assert.equal(cStart.visual,undefined,'colors swatches must be withheld during load');
    const cReady=(await request('POST','act',colorOwner,{},{id:cStart.id,index:0,action:'ready'})).value;
    assert.equal(cReady.phase,'play');
    assert.equal(cReady.visual,undefined,'colors swatches must be withheld during pre-start');
    advance(400);
    const cLive=(await request('GET','state',colorOwner)).value;
    assert.equal(cLive.visual?.kind,'swatches');
    await request('POST','act',colorOwner,{},{id:cStart.id,index:0,action:'leave'});

    // P0 timing: with the explicit preload contract, a slow image never moves
    // the common start backwards. The short lead begins after the ready barrier
    // and the full visual window remains available.
    const slowOwner={guestId:'slow-preload',accountId:null,account:null};
    const slow=(await request('POST','begin',slowOwner,{},{type:'eyes',mode:'solo',preload:true})).value;
    assert.equal(slow.phase,'load');
    assert.equal(slow.choices,undefined,'loading cannot expose names before the start is scheduled');
    assert.equal(slow.visual?.kind,'layer');
    const imageUrl=new URL('http://identify'+slow.visual.asset);
    await request('GET','image',slowOwner,Object.fromEntries(imageUrl.searchParams));
    advance(4800);
    const slowReady=(await request('POST','act',slowOwner,{},{id:slow.id,index:0,action:'ready',client:slow.client})).value;
    assert.equal(slowReady.phase,'play');
    assert.equal(slowReady.choices.length,4);
    assert.equal(slowReady.start,clock+320,'ready time owns the start, without rollback');
    assert.equal(slowReady.until,slowReady.start+duration('eyes'));
    await request('POST','act',slowOwner,{},{id:slow.id,index:0,action:'leave'});

    // A different tab receives a summary without question data and must use an
    // explicit takeover action before it can mutate the seat.
    const takeoverOwner={guestId:'takeover-session',accountId:null,account:null};
    const firstTab=(await request('POST','begin',takeoverOwner,{},{type:'profile',mode:'solo',client:'tab-a',preload:true})).value;
    const secondTab=(await request('GET','state',{...takeoverOwner},{client:'tab-b'})).value;
    assert.equal(secondTab.takeover,true);
    assert.equal(secondTab.choices,undefined);
    const taken=(await request('POST','act',takeoverOwner,{},{action:'takeover',id:firstTab.id,index:firstTab.index,version:firstTab.version,client:'tab-b'})).value;
    assert.equal(taken.client,'tab-b');
    await request('POST','act',takeoverOwner,{},{id:taken.id,index:taken.index,action:'leave',client:'tab-b',seat:taken.seat,phase:taken.phase,done:taken.submitted});

    // P0-S3: Guest daily receives yesterday's puzzle (cannot spoil today's authed daily).
    const authed={guestId:'g-auth',accountId:'7777',account:{nickname:'正式选手',favoriteCharacterId:'specialweek'}};
    const guestSpy={guestId:'g-spy',accountId:null,account:null};
    const gDaily=(await request('POST','begin',guestSpy,{},{type:'profile',mode:'daily'})).value;
    const aDaily=(await request('POST','begin',authed,{},{type:'profile',mode:'daily'})).value;
    await request('POST','act',guestSpy,{},{id:gDaily.id,index:0,action:'ready'});
    await request('POST','act',authed,{},{id:aDaily.id,index:0,action:'ready'});
    advance(13000);
    const gRev=(await request('POST','act',guestSpy,{},{id:gDaily.id,index:0,action:'ready'})).value;
    const aRev=(await request('POST','act',authed,{},{id:aDaily.id,index:0,action:'ready'})).value;
    assert.notEqual(gRev.result.answer,aRev.result.answer,'guest daily must not reveal today ranked daily answer');
    await request('POST','act',guestSpy,{},{id:gDaily.id,index:0,action:'next'});
    await request('POST','act',guestSpy,{},{id:gDaily.id,index:0,action:'leave'});
    await request('POST','act',authed,{},{id:aDaily.id,index:0,action:'next'});
    await request('POST','act',authed,{},{id:aDaily.id,index:0,action:'leave'});

    // P1-B3: History clue-boundary anti-spoofing prevents claiming stage 3 after seeing stage 4 choices.
    const histOwner={guestId:'hist-anti-spoof',accountId:null,account:null};
    const hGame=(await request('POST','begin',histOwner,{},{type:'history',mode:'solo'})).value;
    await request('POST','act',histOwner,{},{id:hGame.id,index:0,action:'ready'});
    advance(16500);
    // Fetch state at 16.5s so stage-4 choices are delivered to histOwner.
    const hStage4=(await request('GET','state',histOwner)).value;
    assert.ok(hStage4.choices?.length===4);
    // Attempt to spoof ms=15999 (stage 3). Server must clamp ms >= 16000.
    const hAnswer=(await request('POST','act',histOwner,{},{id:hGame.id,index:0,action:'answer',ms:15999,value:hStage4.choices[0]})).value;
    assert.ok(hAnswer.result.elapsed>=16000,'history lock must not cross backward past exposed clue tier');
    await request('POST','act',histOwner,{},{id:hGame.id,index:0,action:'leave'});

    // P2-B3/B5: Malformed JSON code object returns 409 (not 503), and unsupported HTTP method returns 405.
    const badCode=await request('POST','begin',{guestId:'bad-code',accountId:null,account:null},{},{code:{toString:null,valueOf:null}});
    assert.equal(badCode.status,409);
    const badMethod=await request('DELETE','home',{guestId:'bad-method',accountId:null,account:null});
    assert.equal(badMethod.status,405);

    // P1-B1: 2-player final-round rage-quit after survivor already submitted finishes & preserves survivor score.
    const rHost={guestId:'rq-host',accountId:null,account:null};
    const rPeer={guestId:'rq-peer',accountId:null,account:null};
    const rqRoom=(await request('POST','begin',rHost,{},{type:'profile',mode:'room'})).value;
    await request('POST','begin',rPeer,{},{code:rqRoom.code});
    await request('POST','act',rHost,{},{id:rqRoom.id,index:-1,action:'start'});
    for (let idx=0; idx<10; idx++) {
      await request('POST','act',rHost,{},{id:rqRoom.id,index:idx,action:'ready'});
      await request('POST','act',rPeer,{},{id:rqRoom.id,index:idx,action:'ready'});
      advance(1200);
      const options=(await request('GET','state',rHost)).value.choices;
      await request('POST','act',rHost,{},{id:rqRoom.id,index:idx,action:'answer',value:options[0]});
      if (idx < 9) {
        await request('POST','act',rPeer,{},{id:rqRoom.id,index:idx,action:'answer',value:options[1]});
        advance(8000);
        // Trigger reveal -> next load transition.
        await request('POST','act',rHost,{},{id:rqRoom.id,index:idx,action:'ready'}).catch(()=>{});
      } else {
        // On final round (#9), peer rage-quits after host already submitted!
        await request('POST','act',rPeer,{},{id:rqRoom.id,index:idx,action:'leave'});
      }
    }
    const afterRageQuit=(await request('GET','state',rHost)).value;
    assert.equal(afterRageQuit?.phase,'end','final-round rage-quit must complete match for the remaining player');
    assert.equal(afterRageQuit.players.length,2,'standings must retain both players');
    await request('POST','act',rHost,{},{id:rqRoom.id,index:9,action:'leave'});

    console.log('identify session integration ok');
  } finally {
    game.close(); store.close();
    for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(db+suffix); } catch {} }
    try { fs.rmSync(assets,{recursive:true,force:true}); } catch {}
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
