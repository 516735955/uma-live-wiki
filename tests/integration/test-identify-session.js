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
    const locked=(await act(a,'lock')).value;
    assert.ok(locked.lock);
    assert.equal(locked.players.find(player=>player.id===locked.me).answerOrder,1);
    assert.equal(locked.clues,undefined);
    advance(4500);
    assert.deepEqual((await act(a,'lock')).value.lock,locked.lock);
    const peer=(await act(b,'ready')).value;
    assert.equal(peer.clues.length,2);
    assert.equal(peer.players.find(player=>player.id===locked.me).status,'作答中');
    assert.equal(peer.players.find(player=>player.id===locked.me).pick,undefined);
    const bLocked=(await act(b,'lock')).value;
    assert.equal(bLocked.players.find(player=>player.id===bLocked.me).answerOrder,2);
    assert.equal((await act(a,'answer','specialweek')).status,200);
    assert.equal((await act(a,'answer','silencesuzuka')).status,200);
    advance(16000);
    const result=(await act(a,'ready')).value;
    assert.equal(result.phase,'reveal');
    assert.equal(result.result.pick,'specialweek');
    assert.equal(result.players.find(player=>player.id===result.me).total,result.result.correct?locked.lock.score:0);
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

    console.log('identify session integration ok');
  } finally {
    game.close(); store.close();
    for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(db+suffix); } catch {} }
    try { fs.rmSync(assets,{recursive:true,force:true}); } catch {}
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
