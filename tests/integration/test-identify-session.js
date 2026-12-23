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
const validateGuest=()=>{};
const game=createGame({store,now:()=>clock,json,readBody,validateGuest,release,
  audio:()=>path.join(assets,'missing.mp3'),serveAsset() { throw new Error('asset not expected'); }});
function request(method,op,ownerArg=owner,params={},body) {
  const req={method,body};
  const res={destroyed:false,status:0,value:undefined,end(){this.done=true;},writeHead(status){this.status=status;},setHeader(){},once(){}};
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
    console.log('identify session integration ok');
  } finally {
    game.close(); store.close();
    for (const suffix of ['', '-wal', '-shm']) { try { fs.unlinkSync(db+suffix); } catch {} }
    try { fs.rmSync(assets,{recursive:true,force:true}); } catch {}
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
