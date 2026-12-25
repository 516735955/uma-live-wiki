import { icon, cellLabel, mix, rules } from './grid-common.js';
import { start, move, canSwap, colors, timeFor, lines } from './grid-rules.js';

export async function duel(ctx) {
  const {desk,api,esc,boardView,people,callout,toast,pick,candidates,evidence,share} = ctx;
  let board,state,room,deadline,pollTimer,active=4,selected='',choices=[],replay=-1;
  let busy=false, reconnections=0;
  const roomLink = ctx.params.get('room');
  const canPlay = () => state && state.winner === null && (!room || room.view === state.turn);
  const nameOf = id => people.get(id)?.name || '';
  const free = i => !state.slots[i] && (room || board.cells[i].some(id=>!state.slots.includes(id)));
  function openings(side) {
    return lines.flatMap(line=>{
      const open=line.find(free);
      return open!==undefined && line.filter(i=>state.marks[i]===side).length===2 ? [open] : [];
    });
  }
  function explain(last) {
    if (!last) return '';
    const color = colors[last.turn];
    if (last.kind === 'swap') return color+' 接手了第一枚棋。';
    if (last.kind === 'pass') return color+' 让过一手。';
    if (last.kind === 'time') return color+' 超时，换边。';
    if (!last.id) {
      const miss = last.miss ? color+'选的'+nameOf(last.miss)+'没在这场唱这首歌' : color+'没有答对';
      return miss + (state.winner!==null && last.example ? '，可以选'+nameOf(last.example)+'。' : '，换边。');
    }
    return color+'派 '+nameOf(last.id)+(state.winner===null?' 登场。':' 占下 '+cellLabel(last.index)+'。');
  }
  function menu(message='') {
    clearTimeout(pollTimer);
    room = state = null;
    desk.innerHTML = `<div class="g-intro"><div class="g-rivals">
      <img alt="" src="${esc(people.get('daiwascarlet').art)}">
      <img alt="" src="${esc(people.get('vodka').art)}">
      <h2>抢先连成一线！</h2>
    </div><section class="g-join">
      <header><h3>双人抢格</h3>${duelRules()}</header>
      <p>轮流选出演唱过指定曲目的马娘，先连三格就赢。</p>
      <button class="g-main" data-act="local">同屏开局 ${icon('next')}</button>
      <button class="g-soft" data-act="create">开房邀朋友</button>
      <div class="g-code"><input inputmode="numeric" maxlength="6" placeholder="输入 6 位房间号" aria-label="六位房间号" value="${/^\d{6}$/.test(roomLink)?roomLink:''}">
      <button data-act="join">加入房间</button></div>
      <p class="g-notice" role="status">${esc(message)}</p>
    </section></div>`;
    const input=desk.querySelector('input');
    input.onkeydown = e => { if (e.key==='Enter') desk.querySelector('[data-act=join]').click(); };
  }
  function duelRules() {
    return rules(['点空格，选出在左侧场次唱过上方曲目的马娘，确认落子。每人只能用一次。先横、竖或斜连三格就赢。','首手 45 秒，之后每手 25 秒。第二手可接管首枚棋，交回回合。','答错或超时换人。连续两手落空或无处落子时，格多者胜。']);
  }
  function wait() {
    desk.innerHTML = `<div class="g-intro"><div class="g-rivals">
      <img alt="" src="${esc(people.get('daiwascarlet').art)}"><img alt="" src="${esc(people.get('vodka').art)}">
      <h2>等一位对手</h2></div><section class="g-join">
      <h3>房间号 <strong>${room.code}</strong></h3><p>把房间号或链接给朋友。对方加入后立即开赛，首手有 45 秒可以读题。</p>
      <button class="g-main" data-act="invite">${icon('share')}发送邀请</button>
      <button class="g-quiet" data-act="exit">关闭房间</button>
      <p class="g-notice" role="status"></p></section></div>`;
  }
  function summary() {
    const rematch = room?.rematch;
    const title = state.winner === -1 ? '势均力敌！' : colors[state.winner]+(state.line.length?'连成一线！':'获胜！');
    const last = replay >= 0 ? state.history[replay-1] : state.history.at(-1);
    const theirTurn = room && rematch?.includes(1-room.view);
    const myTurn = room && rematch?.includes(room.view);
    const next = room ? '再战一盘' : '换题再战';
    return `<aside class="g-side">
      ${callout(title,state.departed!==undefined ? '对手离开了房间。' : state.line.length ? state.line.map(cellLabel).join('  →  ') : '本轮按占格数结算。',state.winner===0?'daiwascarlet':'vodka')}
      <div class="g-finish">
      ${theirTurn?'<p>对方邀请你再来一盘。</p>':''}
      ${state.departed===undefined ? `<div class="g-actions">
        ${room?'':'<button data-act="repeat">原盘再战</button>'}
        <button class="g-main" data-act="again" ${myTurn?'disabled':''}>${myTurn?'等待朋友同意':next}</button></div>` : ''}
      <p>${replay===0?'开局，'+colors[state.first]+'先手。':esc(explain(last))}</p>
      <div class="g-scrub" role="group" aria-label="逐手回看">${Array.from({length:state.history.length+1},(_,i)=>`<button data-act="replay" data-arg="${i}" aria-pressed="${i===(replay<0?state.history.length:replay)}">${i||'始'}</button>`).join('')}</div>
      <button class="g-quiet" data-act="exit">回到双人抢格</button>
      <p class="g-notice" role="status"></p></div></aside>`;
  }
  function actionPanel() {
    const mine = canPlay();
    const name = selected && people.get(selected)?.name;
    const last = state.history.at(-1);
    const turn = !mine ? '等待对方选人' : openings(state.turn).includes(active) ? '拿下这格就赢！' :
      openings(1-state.turn).includes(active) ? '拦住对方！' : room ? '轮到你了' : colors[state.turn]+'落子';
    return `<aside class="g-side">
      ${callout(turn,'',selected || (state.turn===0?'daiwascarlet':'vodka'),evidence(board,active))}
      <div class="g-task">
      ${mine?`${candidates(choices[active] || [],selected)}
        <div class="g-actions"><button class="g-soft" data-act="pick">${icon('find')}全员搜索</button>
        <button class="g-main" data-act="confirm" ${name?'':'disabled'}>${name?esc(name)+' 落子':'确认落子'}</button></div>`:
        `<p class="g-hint">可以先查看其他空格。</p>`}
      ${last && !last.id ? `<p class="g-hint">${esc(explain(last))}</p>` : ''}
      <p class="g-notice" role="status"></p></div></aside>`;
  }
  function render() {
    if (!state) return;
    const over = state.winner !== null;
    const marks = [...state.marks], slots = [...state.slots];
    if (replay >= 0 && replay < state.history.length) {
      marks.fill(-1);
      slots.fill('');
      for (const item of state.history.slice(0,replay)) {
        if (item.kind === 'swap') marks[slots.findIndex(Boolean)] = item.turn;
        if (item.id) {marks[item.index] = item.turn; slots[item.index] = item.id;}
      }
    }
    const sides = i => `<b class="g-team g-team-${i} ${state.turn===i&&!over?'playing':''}">${colors[i]}${room?.view===i?' · 你':''} <strong>${marks.filter(m=>m===i).length}</strong></b>`;
    const line = replay>=0 && replay<state.history.length ? [] : state.line;
    const locked = over || room ? [] : slots.flatMap((id,i)=>!id && !free(i)?[i]:[]);
    desk.innerHTML = `<section class="g-poster">
      <div class="g-toolbar score">${sides(0)}<strong id="g-clock">${over?'终局':''}</strong>${sides(1)}</div>
      ${boardView(board,slots,over?-1:active,{marks,labels:over,line,locked})}
      <div class="g-toolbar low">
        ${duelRules()}${!over && canPlay() && canSwap(state)?`<button class="g-switch" data-act="swap">${icon('swap')}接手首枚棋</button>`:room?`<span>房间 ${room.code}</span>`:''}
        ${!over ? `<button data-act="pass" ${canPlay()?'':'disabled'}>让过一手</button><button data-act="leave">离开</button>` : ''}
      </div>
    </section>${over?summary():actionPanel()}`;
    if (!over) {
      const cells = desk.querySelectorAll('.g-cell');
      for (const side of [1-state.turn,state.turn]) {
        for (const i of openings(side)) cells[i].dataset.threat=side;
      }
    }
    tick();
  }
  function prepare() {
    active = openings(state.turn)[0] ?? openings(1-state.turn)[0] ?? (free(4) ? 4 : state.slots.findIndex((_,i)=>free(i)));
    selected = '';
    replay = -1;
    choices = room ? board.options : board.options.map((order,i)=>{
      const pool = order.filter(id=>!state.slots.includes(id));
      const match = pool.filter(id=>board.cells[i].includes(id));
      const decoys = pool.filter(id=>!board.cells[i].includes(id));
      const picks = [...match.slice(0,2), ...decoys, ...match.slice(2)].slice(0,4);
      return pool.filter(id=>picks.includes(id));
    });
    render();
    const last = state.history.at(-1);
    if (last?.id) desk.querySelector(`.g-cell[data-arg="${last.index}"]`)?.classList.add('land');
  }
  function tick() {
    if (!state || state.winner !== null) return;
    const seconds = Math.max(0,Math.ceil((deadline-Date.now())/1000));
    const el = desk.querySelector('#g-clock');
    if (el) {
      el.textContent = seconds+' 秒';
      el.classList.toggle('urgent',seconds<=5);
    }
    if (seconds || room) return;
    document.querySelector('.club-picker')?.closest('dialog')?.close();
    while (deadline<=Date.now() && state.winner===null) {
      move(board,state,{kind:'time'});
      deadline += timeFor(state)*1000;
    }
    prepare();
  }
  const timer = setInterval(tick,300);
  window.addEventListener('pagehide',e=>{ if (!e.persisted) {clearTimeout(pollTimer); clearInterval(timer);} });
  async function local(first,repeat=false) {
    if (!repeat) {
      board = await api('practice',{duel:true});
      const roster = new Set(board.cells.flat());
      board.options = board.cells.map(()=>mix(roster));
    }
    room = null;
    state = start(first);
    deadline = Date.now()+timeFor(state)*1000;
    prepare();
  }
  function exit() {
    history.replaceState(null,'','?mode=duel');
    menu();
  }
  function notice(value) {
    const el = desk.querySelector('.g-notice');
    if (el) el.textContent = value;
  }
  async function sync(action,payload={}) {
    const before = room;
    clearTimeout(pollTimer);
    const stamp = Date.now();
    try {
      const snapshot = await api(action,{code:before?.code,version:before?.version,...payload});
      if (before !== room) return;
      if (snapshot.closed || action==='leave') return exit();
      notice('');
      reconnections = 0;
      if (snapshot.left !== undefined) deadline = Math.round((Date.now()+stamp)/2)+snapshot.left;
      if (snapshot.version === before?.version) return;
      room = snapshot;
      if (!before) history.replaceState(null,'','?mode=duel&room='+room.code);
      if (room.ready) {
        board = room.board;
        state = room.state;
        if (before && !before.ready) document.querySelector('.club-sheet input[readonly]')?.closest('dialog')?.close();
        document.querySelector('.club-picker')?.closest('dialog')?.close();
        prepare();
      } else wait();
    } catch(e) {
      if (before !== room) return;
      if (!room || [403,404].includes(e.status)) return menu(e.message);
      if (!e.status) reconnections++;
      notice(e.status ? e.message : '网络不稳定，正在重连…');
    } finally {
      clearTimeout(pollTimer);
      if (room && state?.departed===undefined) {
        const slow = !room.ready || state?.winner!==null || document.hidden;
        pollTimer = setTimeout(()=>sync('status'), reconnections ? Math.min(7000,1500*reconnections) : slow ? 2200 : 1050);
      }
    }
  }
  async function act(kind) {
    if (!canPlay()) return;
    const args={kind,index:active,id:selected};
    if (room) return sync('play',args);
    if (!move(board,state,args)) return;
    if (kind==='play' && !state.history.at(-1).id) {
      state.history.at(-1).miss=selected;
      state.history.at(-1).example=choices[active].find(id=>board.cells[active].includes(id));
    }
    deadline = Date.now()+timeFor(state)*1000;
    prepare();
  }
  ctx.onAction(async (action,arg,button)=>{
    if (busy) return;
    busy = true;
    try {
      if (action==='local' || action==='create' || action==='join') {
        button.disabled = true;
        notice('正在准备题盘…');
        if (action==='local') await local(Math.round(Math.random()));
        if (action==='create') await sync('create');
        if (action==='join') await sync('join',{code:desk.querySelector('input').value.trim()});
      }
      if (action==='invite') return share({title:'双人抢格 · '+room.code,text:'我在房间里等你。每人一手，先连成三格就赢。',url:location.href});
      if (action==='exit' || action==='leave') {
        if (action==='leave' && !confirm('离开后本局将判对方获胜。确认离开？')) return;
        if (room && state?.winner==null) await sync('leave');
        else exit();
      }
      if (action==='again') {
        if (room) await sync('rematch');
        else await local(1-state.first);
      }
      if (action==='repeat' && !room) await local(1-state.first,true);
      if (action==='replay') { replay=Number(arg); render(); }
      if (action==='cell' && state.winner===null) {
        if (state.slots[Number(arg)]) return toast('这里已经有人了，请换一个空格');
        if (active===Number(arg)) return;
        active=Number(arg);
        selected='';
        render();
      }
      if (action==='pick' && canPlay()) {
        const prev = state, count=state.history.length;
        const choice = await pick(selected,{filter:c=>!state.slots.includes(c.id),title:'本回合派谁上场？'});
        if (!choice || prev!==state || count!==state.history.length || !canPlay()) return;
        selected = choice.id;
        render();
      }
      if (action==='answer' && canPlay()) {
        selected=selected===arg ? '' : arg;
        render();
      }
      if (action==='confirm' && selected) await act('play');
      if (action==='swap' || action==='pass') await act(action);
    } finally {
      button.disabled = false;
      busy = false;
    }
  });
  menu();
  if (roomLink && /^\d{6}$/.test(roomLink)) await sync('join',{code:roomLink});
}
