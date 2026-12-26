import { icon, cellLabel, mix, rules } from './grid-common.js';
import { start, move, canSwap, colors, timeFor, lines } from './grid-rules.js';

const token = () => [...crypto.getRandomValues(new Uint32Array(4))].map(n=>n.toString(16).padStart(8,'0')).join('');
const lineNames = ['上排','中排','下排','左列','中列','右列','主对角线','副对角线'];
function replayAt(state,n) {
  if (n<0 || n===state.history.length) return state;
  const shown=start(state.first);
  for (const hand of state.history.slice(0,n)) {
    if (hand.kind==='swap') shown.marks[shown.slots.findIndex(Boolean)]=hand.turn;
    if (hand.id) {
      shown.slots[hand.index]=hand.id;
      shown.marks[hand.index]=hand.turn;
    }
    shown.turn=1-hand.turn;
    shown.history.push(hand);
  }
  return shown;
}
function validate(snapshot) {
  const {state:s,board}=snapshot;
  if (!snapshot.ready) return true;
  if (board?.songs?.length!==3 || board.rows?.length!==3 || board.options?.length!==9 ||
      !Array.isArray(s?.history) || ![0,1].includes(s.first) || s.slots?.length!==9 || s.marks?.length!==9 ||
      ![null,-1,0,1].includes(s.winner) || !Array.isArray(s.line) ||
      s.history.some((hand,i)=>hand.turn!==(i+s.first)%2 || !['pass','play','time','swap'].includes(hand.kind))) return false;
  const played=s.slots.filter(Boolean);
  const rebuilt=replayAt({...s,history:[...s.history,{}]},s.history.length);
  return new Set(played).size===played.length && rebuilt.turn===s.turn &&
    s.slots.every((id,i)=>id===rebuilt.slots[i] && s.marks[i]===rebuilt.marks[i]);
}

export async function duel(ctx) {
  const {desk,api,esc,boardView,people,callout,toast,pick,candidates,share,images,confirmAction,question}=ctx;
  let board,state,room,pollTimer,clockTimer,active=4,selected='',choices=[],replay=-1;
  let busy=false,paused=false,offline=0,version=0,pending,previous,preparing=false;
  let opens=0,deadline=0,offset=0,rtt=0,requested=false,forceRead=false;
  let client=token();
  let dates=ctx.load('duel-dates',true)!==false;
  const roomLink=ctx.params.get('room');
  let codeInput=/^\d{6}$/.test(roomLink) ? roomLink : '';
  const nameOf=id=>people.get(id)?.name || '';
  const mine=()=>!room || !room.readOnly && room.view===state?.turn;
  const alive=()=>state?.winner===null;
  const canPlay=(now=performance.now())=>alive() && !paused && !pending && !preparing && mine() && now>=opens && now<deadline;
  const free=i=>!state.slots[i] && (room ? !board.blocked?.includes(i) : board.cells[i].some(id=>!state.slots.includes(id)));
  const details=()=>({code:room.code,version:room.version,match:room.match,turn:state?.history.length || 0,client});
  function openings(side) {
    return lines.flatMap(line=>{
      const open=line.find(free);
      return open!==undefined && line.filter(i=>state.marks[i]===side).length===2 ? [open] : [];
    });
  }
  function explain(last) {
    if (!last) return colors[state.first]+'先手';
    const color=colors[last.turn];
    if (last.kind==='swap') return color+'接手了首枚棋';
    if (last.kind==='pass') return color+'让过一手';
    if (last.kind==='time') return color+'超时';
    if (!last.id) {
      if (!room && last.miss && !alive()) return color+'选的'+nameOf(last.miss)+'没唱这首，可选'+nameOf(last.example);
      return color+'没答对';
    }
    return color+'派'+nameOf(last.id)+'占下'+cellLabel(last.index);
  }
  function notice(value) {
    const el=desk.querySelector('.g-notice');
    if (el) el.textContent=value;
  }
  function stop() {
    clearTimeout(pollTimer);
    clearInterval(clockTimer);
    clockTimer=null;
    version++;
  }
  function rivals(title) {
    return `<div class="g-rivals">
      <img alt="" src="${esc(people.get('daiwascarlet')?.art)}">
      <img alt="" src="${esc(people.get('vodka')?.art)}"><h2>${title}</h2></div>`;
  }
  function menu(message='') {
    stop();
    previous=room=state=board=pending=null;
    preparing=busy=paused=forceRead=requested=false;
    offline=0;
    desk.innerHTML=`<div class="g-intro">${rivals('抢先连成一线！')}<section class="g-join">
      <header><h3>双人抢格</h3>${duelRules()}</header>
      <p>选格、派人，先连三格就赢。对手用过的人，你也不能用。</p>
      <button class="g-main" data-act="local">同屏开局</button>
      <button class="g-soft" data-act="create">开房邀朋友</button>
      <div class="g-code"><input inputmode="numeric" maxlength="6" placeholder="六位房间号" aria-label="六位房间号" value="${codeInput}">
      <button data-act="join">加入房间</button></div>
      <p class="g-notice" role="status">${esc(message)}</p>
    </section></div>`;
    const input=desk.querySelector('input');
    input.onkeydown=e=>{
      if (e.key==='Enter' && !e.isComposing && e.keyCode!==229 && !e.repeat) desk.querySelector('[data-act=join]').click();
    };
    input.oninput=()=>{ codeInput=input.value.replace(/\D/g,'').slice(0,6); input.value=codeInput; };
    input.onpaste=e=>{
      const digits=e.clipboardData.getData('text').match(/(?:^|\D)(\d{6})(?:\D|$)/);
      if (digits) { e.preventDefault(); input.value=codeInput=digits[1]; }
    };
  }
  function duelRules() {
    return rules(['选空格，再选在这场唱过这首歌的马娘，确认落子。每人只能用一次，推荐以外还能全员搜索。','同屏时，名字下方列出她在这三场中唱过本曲的日期。想凭记忆玩就藏起日期。好友房不显示日期线索。','先横、竖或斜连三格就赢。红圆章和蓝方章标出各自能连线的格。首手45秒，其后每手25秒。','第二手可以接手首枚棋，棋子换边，轮到对方。答错、让过、超时都算落空。连续两手落空或无处落子时，格多者胜。']);
  }
  function wait(title='等一位对手',error=false) {
    desk.innerHTML=`<div class="g-intro">${rivals(title)}<section class="g-join">
      <h3>房间号<strong>${room.code}</strong></h3>
      <p>${room.readOnly?'你正在另一页对局':room.ready?title:'把房间号或链接发给朋友，双方就绪后开赛。'}</p>
      ${room.readOnly?'<button class="g-main" data-act="takeover">在这里继续</button>':
        !room.ready?`<button class="g-main" data-act="invite">${icon('share')}发送邀请</button>`:
        error?'<button class="g-main" data-act="retry">重新准备</button>':''}
      <button class="g-quiet" data-act="exit">${room.readOnly?'返回':room.ready?'离开':'关闭房间'}</button>
      <p class="g-notice" role="status"></p></section></div>`;
  }
  function summary(shown) {
    const {winner,line,marks,history,departed}=shown;
    const finished=winner!==null;
    const margin=Math.abs(marks.filter(n=>n===0).length-marks.filter(n=>n===1).length);
    const lineName=lineNames[lines.findIndex(row=>row.every(i=>line.includes(i)))];
    const title=!finished ? colors[shown.turn]+'行动' : shown.interrupted ? '本局中止' :
      departed!==undefined ? colors[departed]+'离开了房间' :
      line.length ? colors[winner]+'连成'+lineName : winner===-1?'双方各占'+marks.filter(n=>n===0).length+'格':
      colors[winner]+'多占'+margin+'格';
    const detail=!finished ? history.length?'第'+history.length+'手':'开局' : shown.interrupted?'房间已过期，保留最后确认的棋盘':departed!==undefined?colors[winner]+'获胜':
      line.length?'先连三格获胜':(shown.misses>=2?'连续两手落空':'已无处落子')+(winner===-1?'，平局':'');
    const accepted=room?.rematch.includes(room.view);
    const asked=room?.rematch.includes(1-room.view);
    const last=history.at(-1);
    return `<aside class="g-side">
      ${callout(title,detail,finished && winner>=0?(winner===0?'daiwascarlet':'vodka'):'')}
      <div class="g-finish">
      <p>${esc(explain(last))}${last?.elapsed!==undefined?'，用时'+(last.elapsed/1000).toFixed(1)+'秒':''}</p>
      <div class="g-scrub" role="group" aria-label="逐手回看">${Array.from({length:state.history.length+1},(_,i)=>`<button data-act="replay" data-arg="${i}" aria-pressed="${i===history.length}">${i||'始'}</button>`).join('')}</div>
      ${state.departed===undefined && !room?.readOnly ? `<div class="g-actions">
        ${room?'':'<button data-act="repeat">原盘再战</button>'}
        <button class="g-main" data-act="again" ${accepted?'disabled':''}>${accepted?'等朋友应战':asked?'接受再战':room?'再战一盘':'换题再战'}</button></div>` : ''}
      <button class="g-quiet" data-act="exit">回到双人抢格</button>
      <p class="g-notice" role="status"></p></div></aside>`;
  }
  function actionPanel() {
    const name=nameOf(selected), last=state.history.at(-1);
    const title=room?.readOnly ? '另一页正在对局' : pending ? '正在落子' :
      !mine() ? '轮到'+colors[state.turn] : openings(state.turn).includes(active) ? '拿下这格就赢！' :
      openings(1-state.turn).includes(active) ? '拦住对方！' : room?'轮到你了':colors[state.turn]+'选人';
    const sub=question(board,active);
    const note=pending?'正在确认这一手':!mine()?'':last?explain(last):
      room || !dates?'每人只能用一次，先连三格就赢':'找出名字下有'+shortDate(Math.floor(active/3))+'的马娘';
    return `<aside class="g-side">
      ${callout(title,sub,selected || (state.turn===0?'daiwascarlet':'vodka'))}
      <div class="g-task">
      ${mine()?`${candidates(choices[active] || [],selected,!room && dates ? performanceDates : null)}
        <div class="g-actions"><button class="g-soft" data-act="pick">${icon('find')}全员搜索</button>
        <button class="g-main" data-act="confirm" ${name?'':'disabled'}>${name?'让'+esc(name)+'落子':'确认落子'}</button></div>`:
        `<p class="g-hint">${esc(explain(last))}</p>
        ${room.readOnly?'<button class="g-main" data-act="takeover">在这里继续</button>':'<p class="g-hint">可以先看看其他空格</p>'}`}
      <p class="g-notice" role="status">${esc(note)}</p></div></aside>`;
  }
  function shortDate(row) {
    const date=board.rows[row].date;
    const duplicate=board.rows.some((other,i)=>i!==row && date.slice(5)===other.date.slice(5));
    return date.slice(duplicate?2:5).replaceAll('-','.');
  }
  function performanceDates(id) {
    const shows=board.rows.flatMap((_,r)=>board.cells[r*3+active%3].includes(id)?[shortDate(r)]:[]);
    return `<small class="g-song-dates">${shows.length?shows.map(date=>`<time>${esc(date)}</time>`).join(''):'这三场没唱'}</small>`;
  }
  function tactics() {
    const attack=openings(state.turn), defend=openings(1-state.turn);
    return state.slots.map((id,i)=>{
      if (id || !free(i)) return null;
      const win=attack.includes(i), stop=defend.includes(i);
      const label=win?'连三格':stop?'拦截':i===active?'选人':'';
      if (!label) return null;
      return {state:'cue',label,content:`<span>${icon('mic')}${label}</span>`};
    });
  }
  function render() {
    if (!state) return;
    const over=!alive(), shown=replayAt(state,replay);
    const {marks,slots,line}=shown;
    const sides=i=>`<b class="g-team g-team-${i} ${shown.turn===i && shown.winner===null?'playing':''}">${colors[i]}${room?.view===i?'（你）':''}<strong>${marks.filter(m=>m===i).length}</strong></b>`;
    const blocked=over ? [] : slots.flatMap((id,i)=>!id && !free(i)?[i]:[]);
    desk.innerHTML=`<section class="g-poster">
      <div class="g-toolbar score">${sides(0)}<strong id="g-clock">${over?shown.winner===null?'回看':'终局':''}</strong>${sides(1)}</div>
      ${boardView(board,slots,over?-1:active,{marks,line,blocked,clues:over?[]:tactics()})}
      <div class="g-toolbar low">
        ${duelRules()}${!over && mine() && canSwap(state)?`<button class="g-switch" data-act="swap">接手首枚棋</button>`:room?`<span>房间${room.code}</span>`:
          !over?`<button data-act="dates" aria-pressed="${dates}">${dates?'藏日期':'看日期'}</button>`:''}
        ${!over ? `<button data-act="pass" ${mine()?'':'disabled'}>让过一手</button><button data-act="leave">离开</button>` : ''}
        ${over && previous?'<button data-act="previous">上局棋谱</button>':''}
      </div>
    </section>${over?summary(shown):actionPanel()}`;
    if (!over) {
      const buttons=desk.querySelectorAll('.g-cell');
      for (const side of [0,1]) for (const i of new Set(openings(side))) {
        buttons[i].insertAdjacentHTML('beforeend',`<i class="g-threat threat-${side}" aria-label="${colors[side]}可连线"></i>`);
      }
    } else {
      desk.querySelector('.g-scrub [aria-pressed=true]')?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    tick();
  }
  function redraw() {
    try { render(); }
    catch {
      if (room) forceRead=true;
      desk.innerHTML='<div class="club-splash"><b>棋盘已保留</b><button class="g-main" data-act="retry">重新查看</button></div>';
    }
  }
  function prepare() {
    active=openings(state.turn)[0] ?? openings(1-state.turn)[0] ?? (free(4)?4:state.slots.findIndex((_,i)=>free(i)));
    selected='';
    replay=-1;
    choices=room ? board.options : board.options.map((order,i)=>{
      const pool=order.filter(id=>!state.slots.includes(id));
      const match=pool.filter(id=>board.cells[i].includes(id));
      const decoys=pool.filter(id=>!board.cells[i].includes(id));
      return mix([...match.slice(0,2),...decoys,...match.slice(2)].slice(0,4));
    });
    document.querySelector('.club-picker')?.closest('dialog')?.close();
    redraw();
    const last=state.history.at(-1);
    const i=last?.kind==='swap'?state.history[0].index:last?.index;
    if (last?.id || last?.kind==='swap') desk.querySelector(`.g-cell[data-arg="${i}"]`)?.classList.add('land');
    clearInterval(clockTimer);
    if (alive()) clockTimer=setInterval(tick,150);
  }
  function tick() {
    if (!alive() || preparing || paused) return;
    const now=performance.now(), seconds=Math.max(0,Math.ceil((deadline-now)/1000));
    const clock=desk.querySelector('#g-clock');
    if (clock) {
      clock.textContent=now<opens?'准备':seconds+'秒';
      clock.classList.toggle('urgent',seconds<=5);
    }
    desk.querySelectorAll('[data-act=confirm],[data-act=swap],[data-act=pass],[data-act=pick],[data-act=answer]').forEach(button=>{
      button.disabled=!canPlay(now) || (button.dataset.act==='confirm' && !selected);
    });
    if (seconds || room) return;
    move(board,state,{kind:'time'});
    startLocalTurn();
  }
  function startLocalTurn() {
    opens=performance.now();
    deadline=opens+timeFor(state)*1000;
    prepare();
  }
  async function local(first,repeat=false) {
    const current=version;
    const next=repeat ? board : await api('practice',{duel:true});
    const roster=new Set(next.cells.flat());
    if (!repeat) {
      next.options=next.cells.map(()=>mix(roster));
      await images.prepare(next,[...roster]);
    }
    if (current!==version) return;
    board=next;
    images.retain(board,roster);
    state=start(first ?? Math.round(Math.random()));
    startLocalTurn();
  }
  function exit(message='') {
    history.replaceState(history.state,'','?mode=duel');
    menu(message);
  }
  function schedule(delay) {
    clearTimeout(pollTimer);
    if (!room || paused || state?.interrupted || state?.departed!==undefined) return;
    const slow=!room.ready || state?.winner!==null || document.hidden;
    pollTimer=setTimeout(()=>sync('status'),delay ?? (offline ? Math.min(7000,1200*offline) :
      preparing ? 440 : slow ? 2100 : deadline-performance.now()<2200 ? 390 : 1050));
  }
  function calibrate(snapshot,sent,received) {
    const duration=received-sent;
    if (!snapshot.deadline) return;
    if (room?.match===snapshot.match && room.deadline===snapshot.deadline && duration>Math.max(rtt*1.5,180) && !paused) return;
    offset=snapshot.serverTime-(received+sent)/2;
    opens=snapshot.openAt ? snapshot.openAt-offset : 0;
    deadline=snapshot.deadline-offset;
    rtt=duration;
  }
  async function sync(action,payload={}) {
    clearTimeout(pollTimer);
    const current=++version;
    const before=room, sent=performance.now();
    const request={...(room?details():{client}),...payload};
    if (action==='status') {
      if (forceRead) delete request.version;
      request.idle=!pending && !paused && alive() && performance.now()>=deadline;
    }
    let next;
    try {
      const snapshot=await api(action,request);
      const received=performance.now();
      if (current!==version || paused) return;
      if (snapshot.closed) return exit();
      if (snapshot.code!==(request.code || snapshot.code) || (before && (snapshot.version<before.version ||
        snapshot.view!==before.view)) || !Number.isSafeInteger(snapshot.version)) throw new Error();
      if (action==='leave' && snapshot.state?.departed===snapshot.view) return exit();
      if (snapshot.ready===undefined) {
        if (!room || snapshot.match!==room.match || snapshot.version!==room.version) throw new Error();
        calibrate(snapshot,sent,received);
        if (offline) { offline=0; redraw(); }
        if (pending && snapshot.receipt?.id===pending.intent) { pending=null; forceRead=true; }
        else if (pending && performance.now()<deadline) next=['play',pending];
        else if (pending) { pending=null; forceRead=true; }
        else if (preparing && !room.readOnly && !document.hidden && (mine() || !state.history.length) && !room.prepared?.includes(room.view)) next=['ready',{rtt}];
        return;
      }
      if (!validate(snapshot)) throw new Error();
      const changed=!before || !before.ready || snapshot.match!==before.match ||
        snapshot.state?.history.length!==state?.history.length || snapshot.state?.winner!==state?.winner;
      if (snapshot.ready && (changed || forceRead)) {
        const ids=[...snapshot.state.slots,...snapshot.board.options.flat()];
        try {
          await images.prepare(snapshot.board,ids);
        } catch {
          if (current!==version) return;
          forceRead=true;
          if (!before) {
            room=snapshot;
            state=snapshot.state;
            board=snapshot.board;
            history.replaceState(history.state,'','?mode=duel&room='+room.code);
          }
          wait('节目单还没准备好',true);
          offline++;
          return;
        }
        if (current!==version) return;
        images.retain(snapshot.board,ids);
      } else if (before?.ready && snapshot.ready) {
        snapshot.board.songs=board.songs;
      }
      if (before && before.match!==snapshot.match && state?.winner!==null && state) previous={board,state};
      if (snapshot.ready && !before?.ready) document.querySelector('.club-sheet input[readonly]')?.closest('dialog')?.close();
      if (snapshot.ready && snapshot.state.winner===null && !snapshot.deadline) rtt=received-sent;
      calibrate(snapshot,sent,received);
      const wasPreparing=preparing;
      const update=changed || forceRead || offline || before?.readOnly!==snapshot.readOnly;
      forceRead=false;
      offline=0;
      room=snapshot;
      codeInput=room.code;
      if (!before) history.replaceState(history.state,'','?mode=duel&room='+room.code);
      if (action==='create') ctx.save('creating',null);
      if (pending && (room.receipt?.id===pending.intent || pending.match!==room.match ||
        room.readOnly || pending.turn!==room.state?.history.length || room.state?.winner!==null)) pending=null;
      if (!room.ready) return wait();
      board=room.board;
      state=room.state;
      preparing=alive() && !room.deadline;
      if (preparing) {
        clearInterval(clockTimer);
        document.querySelector('.club-picker')?.closest('dialog')?.close();
        const ready=room.prepared?.includes(room.view);
        wait(ready || !mine() && state.history.length ? '等朋友的棋盘就绪':'正在核对节目单');
        if (!document.hidden && !room.readOnly && !ready && (!state.history.length || mine())) next=['ready',{rtt}];
      } else if (changed || wasPreparing || update && !choices.length) prepare();
      else if (update || action!=='status' || !alive()) redraw();
      if (requested && room.match===request.match && !alive() && !room.rematch.includes(room.view) && !room.readOnly) next=['rematch'];
      else requested=false;
    } catch(error) {
      if (current!==version) return;
      if (before && state && error.status===404) {
        clearInterval(clockTimer);
        if (alive()) { state.interrupted=true; state.winner=-1; }
        room={...before,readOnly:true};
        pending=null;
        preparing=false;
        paused=true;
        document.querySelector('.club-picker')?.closest('dialog')?.close();
        redraw();
        return;
      }
      if (!before || [403,404].includes(error.status)) return exit(error.status?error.message:'连接中断，请再试一次');
      if (error.status===409 || error.status===400) {
        forceRead=true;
        pending=null;
        if (action!=='status') next=['status'];
        if (error.status===400) toast(error.message);
      } else {
        offline++;
        forceRead=true;
        notice('连接中断，正在重连');
        if (action==='leave') toast('未确认离开，请重试');
        if (action==='rematch' && error.status) requested=false;
      }
    } finally {
      if (current===version) {
        if (next) void sync(...next);
        else schedule();
      }
    }
  }
  function act(kind,event) {
    const stamp=event.timeStamp>0 && event.timeStamp<=performance.now()?event.timeStamp:performance.now();
    if (!canPlay(stamp)) return tick();
    const args={kind,...(kind==='play'?{index:active,id:selected}:{})};
    if (room) {
      pending={...details(),...args,intent:token(),at:stamp+offset};
      redraw();
      return sync('play',pending);
    }
    if (!move(board,state,args)) return;
    const last=state.history.at(-1);
    last.elapsed=Math.round(stamp-opens);
    if (kind==='play' && !last.id) {
      last.miss=selected;
      last.example=choices[active].find(id=>board.cells[active].includes(id));
    }
    startLocalTurn();
  }
  async function leave() {
    if (pending) return toast('这一手正在确认，请稍候');
    if (room?.readOnly || state && !alive()) return exit();
    const saved=room, n=state?.history.length;
    const message=!room?'结束这盘同屏对局？':!room.ready?'关闭这间房？':'离开后本局判对方获胜，确认离开？';
    if (!await confirmAction(message,room?.ready===false?'关闭房间':'离开')) return;
    if (saved?.match!==room?.match || saved?.version!==room?.version || n!==state?.history.length || state && !alive()) return;
    if (!room) return exit();
    if (offline && await confirmAction('未确认离开，先停止本页？','停止本页')) return exit('未确认离开，请重新加入原房间核对');
    await sync('leave');
  }
  ctx.onLeave(async ()=>{
    if (busy || pending) return false;
    if (room && !room.readOnly && (!state || alive()) || !room && alive()) {
      await leave();
      return !room && !state;
    }
    return true;
  });
  ctx.back(()=>{
    if (!state && !room && !busy) return false;
    if (busy && !room) { exit(); return true; }
    if (replay>=0 && replay<state.history.length) { replay=-1; redraw(); return true; }
    leave();
    return true;
  });
  ctx.onAction(async (action,arg,button,event)=>{
    if (busy) return;
    if (action==='cell') {
      const i=Number(arg);
      if (!alive() || pending || preparing) return;
      if (!free(i)) return toast('这里已经有人了，请换一个空格');
      if (active===i) return;
      active=i;
      selected='';
      return redraw();
    }
    if (action==='answer' && canPlay()) {
      selected=selected===arg?'':arg;
      return redraw();
    }
    if (action==='dates' && !room && alive()) {
      dates=!dates;
      ctx.save('duel-dates',dates);
      return redraw();
    }
    if (action==='confirm' && selected) return act('play',event);
    if (action==='swap' || action==='pass') return act(action,event);
    if (action==='replay') { replay=Number(arg); return redraw(); }
    if (action==='previous' && previous) {
      const {state:s,board:b}=previous;
      const dlg=ctx.sheet('上局棋谱',`<div class="g-old">${s.history.map((hand,i)=>`<button data-step="${i+1}">${i+1}．${esc(explain(hand))}</button>`).join('')}</div><div class="g-old-board"></div>`);
      const apply=n=>{
        const {marks,line,slots}=replayAt(s,n);
        dlg.querySelector('.g-old-board').innerHTML=boardView(b,slots,-1,{marks,line});
      };
      dlg.querySelector('.g-old').onclick=e=>{ if(e.target.dataset.step) apply(+e.target.dataset.step); };
      apply(s.history.length);
      return;
    }
    if (action==='invite') return share({title:'双人抢格'+room.code,text:'我在房间里等你，先连成三格就赢。',url:location.href});
    if (action==='exit' || action==='leave') return leave();
    if (action==='retry') {
      if (!room) return redraw();
      forceRead=true;
      return sync('status');
    }
    if (action==='pick' && canPlay()) {
      const old=state, count=state.history.length, index=active;
      const choice=await pick(selected,{used:state.slots,title:question(board,active)});
      if (!choice || old!==state || count!==state.history.length || index!==active || !canPlay()) return;
      selected=choice.id;
      return redraw();
    }
    if (action==='takeover') {
      const old=details();
      if (await confirmAction('在这里继续？另一页将停止落子','在这里继续') && room?.version===old.version) return sync('takeover',old);
      return;
    }
    busy=true;
    const current=version;
    button.disabled=true;
    try {
      if (['local','create','join'].includes(action)) notice('正在核对节目单');
      if (action==='local') await local();
      if (action==='create') {
        const saved=ctx.load('creating',null);
        const request=saved?.at>Date.now()-1200000?saved:{request:token(),client,at:Date.now()};
        client=request.client;
        ctx.save('creating',request);
        await sync('create',request);
      }
      if (action==='join') await sync('join',{code:codeInput});
      if (action==='again') {
        if (room) { requested=true; await sync('rematch'); }
        else await local(1-state.first);
      }
      if (action==='repeat' && !room) await local(1-state.first,true);
    } catch(error) {
      if (current===version) notice('节目单暂时没准备好，请再试一次');
    } finally {
      if (button.isConnected) button.disabled=false;
      busy=false;
    }
  },['confirm','pass','swap']);
  function resume() {
    paused=false;
    if (room && !state?.interrupted) { forceRead=true; sync('status'); }
    else if (alive()) {
      tick();
      if (alive() && !clockTimer) clockTimer=setInterval(tick,150);
    }
  }
  window.addEventListener('pagehide',()=>{ paused=true; stop(); });
  window.addEventListener('pageshow',event=>{ if(event.persisted) resume(); });
  document.addEventListener('visibilitychange',()=>{ if (!document.hidden) resume(); });
  window.addEventListener('online',()=>{ if (room && offline) resume(); });
  menu();
  if (codeInput) await sync('join',{code:codeInput});
}
