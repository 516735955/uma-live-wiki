import { icon, dateText, cellLabel, mix, rules } from './grid-common.js';
import { alternate, solve } from './grid-rules.js';

const empty = () => Array(9).fill('');
const firstFree = (slots,start=0) => {
  for (let i=0;i<9;i++) if (!slots[(i+start)%9]) return (i+start)%9;
  return 0;
};
const valid = (cells,a) => Array.isArray(a) && a.length===9 &&
  a.every((x,i) => !x || (cells[i].includes(x) && a.indexOf(x)===i));

// Find a repair that preserves the most filled cells, including the locked
// columns of the encore. Nine positions keep the search very small.
function repair(cells,slots,locked) {
  const occupied = slots.flatMap((id,i)=>id && !locked.includes(i)?[i]:[]);
  let groups = [[]];
  for (const i of occupied) groups.push(...groups.map(group=>group.concat(i)));
  groups.sort((a,b)=>a.length-b.length);
  for (const release of groups) {
    const plan = solve(cells,slots.map((id,i)=>release.includes(i)?'':id));
    if (plan) return {release,plan};
  }
}

export async function daily(ctx) {
  const {desk,esc,people,load,save,toast,share,invite,api,day,callout,evidence,boardView} = ctx;
  let board = await api('daily',{day});
  let active, slots, past, challenge, hint, moving, destination, tries, clues, roster, selected;
  let cells, locked, savedKey, sharedUrl;
  let blind = !!load('blind',false), manual, placed, searched;
  const letter = invite.current;
  function persist() {
    if (savedKey) save(savedKey,{active,slots,tries,clues,manual,roster,original:challenge?.original});
  }
  function deal(saved,previous=[]) {
    const fixed = challenge?.fixed || empty();
    const hand = Array.isArray(saved) && saved.length===9-locked.length &&
      solve(cells.map((pool,i)=>fixed[i]?pool:pool.filter(id=>saved.includes(id))),fixed);
    if (hand) return saved;
    const fresh = cells.map(pool=>mix(pool).sort((a,b)=>previous.includes(a)-previous.includes(b)));
    const plan = solve(fresh,slots) || solve(cells,fixed);
    return mix(plan.filter((_,i)=>!locked.includes(i)));
  }
  function casting() {
    return cells.map(pool=>pool.filter(id=>roster.includes(id) || slots.includes(id)));
  }
  function begin() {
    savedKey = letter ? 'invitation-'+letter.id : board.day ? 'day-'+board.day : '';
    const record = savedKey && load(savedKey,null);
    const response = letter?.owner ? letter.secret : letter?.reply;
    const prior = response?.slots;
    const answered = valid(board.cells,prior) && prior.every(Boolean);
    slots = answered ? [...prior] : valid(board.cells,record?.slots) ? record.slots : empty();
    challenge = null;
    cells = board.cells;
    locked = [];
    if (!answered && valid(cells,record?.original) && record.original.every(Boolean)) {
      const retry = alternate(cells,record.original);
      if (retry && valid(retry.cells,slots)) {
        challenge = {...retry,original:record.original};
        cells = retry.cells;
        locked = retry.fixed.flatMap((v,i)=>v?[i]:[]);
      }
    }
    tries = record?.tries || 0;
    clues = record?.clues || 0;
    manual = record?.manual || 0;
    past = [];
    roster = deal(record?.roster);
    resetFocus(!answered && Number.isInteger(record?.active) ? record.active : -1);
    persist();
    render();
  }
  function resetFocus(index) {
    active = index<0 && blind ? firstFree(slots) : index;
    moving = destination = -1;
    hint = '';
    placed = '';
    selected = '';
    searched = false;
  }
  function change(next,index,guest='') {
    if (!valid(cells,next)) return;
    past.push({slots,active});
    sharedUrl = null;
    slots = next;
    if (board.day && slots.every(Boolean) && !letter) {
      const history = load('completed',[]).filter(d=>d>=board.today-30 && d!==board.day);
      save('completed',[...history,board.day]);
    }
    resetFocus(index);
    placed = guest;
    persist();
    render();
  }
  function week() {
    if (!board.day || letter) return '';
    const days = Array.from({length:7},(_,i)=>board.today-6+i);
    const complete = new Set(load('completed',[]));
    const total = days.filter(d=>complete.has(d)).length;
    return `<div class="g-week">
      <b>最近七天 · 已排好 ${total} 场</b>
      <div>${days.map(d=>`<button class="${complete.has(d)?'done':''}" data-act="date" data-arg="${d}" aria-label="${dateText(d)}，${complete.has(d)?'已完成':'去排演'}" ${d===board.day?'aria-current="date"':''}>
        ${dateText(d).slice(-2)}${icon(complete.has(d)?'check':'plus')}</button>`).join('')}</div>
    </div>`;
  }
  function targets() {
    if (selected) return cells.flatMap((pool,i)=>!locked.includes(i) && pool.includes(selected) ? [i] : []);
    if (moving < 0) return [];
    return cells.flatMap((pool,i) => i!==moving && !locked.includes(i) && pool.includes(slots[moving]) &&
      (!slots[i] || cells[moving].includes(slots[i])) ? [i] : []);
  }
  function result() {
    const friends = letter?.owner ? letter.response?.slots : invite.current?.secret?.slots;
    const showBoth = valid(board.cells,friends) && friends.every(Boolean);
    const diff = showBoth ? friends.filter((id,i)=>slots[i]!==id).length : 0;
    const compare = letter && !letter.owner && !invite.current.reply;
    const another = !challenge && alternate(cells,slots);
    return `<aside class="g-side">
      ${callout(challenge?'成功换线！':tries===9 && !clues?'一遍排好！':'九人就位！',letter?.owner ? '这是你发给朋友的阵容。' :
        `${tries} 次选人${manual?' · 自选 '+manual+' 次':''} · ${clues? '提示 '+clues+' 次':'没用提示'}`,'tokaiteio')}
      <section class="g-finish">${showBoth ? `<h3>${diff ? `有 ${diff} 个位置不同`:'我们排出了同一阵容！'}</h3>` : ''}
      ${showBoth ? `<p>你们选了 ${friends.filter(id=>slots.includes(id)).length} 位相同的马娘。下方是对方的排法。</p>
        <div class="g-compare">${friends.map((id,i)=>`<span class="${id!==slots[i]?'different':''}"><img src="${esc(people.get(id).avatar)}" alt="">${esc(people.get(id).name)}</span>`).join('')}</div>`:''}
      ${compare?'<button class="g-main" data-act="reply">寄回阵容，看看差在哪</button>':''}
      ${another ? `<button class="${compare?'g-soft':'g-main'}" data-act="encore">${icon('swap')}《${esc(board.songs[another.indices[0]%3].name)}》换三人</button>` : ''}
      <div class="g-actions">${board.day?`<button data-act="share">${icon('share')}邀请对拍</button>`:''}
      <button class="${another || compare?'':'g-main'}" data-act="practice">再来一盘 ${icon('next')}</button></div>
      <button class="g-quiet" data-act="reset">${challenge?'回到原阵容':'换一批人重排'}</button>
      ${week()}</section>
    </aside>`;
  }
  function bench() {
    const matches = cells[active]?.filter(id=>roster.includes(id) && !slots.includes(id)) || [];
    return `<div class="g-roster">${roster.map(id=>{
      const p=people.get(id);
      const occupied=slots.includes(id);
      return `<button data-act="answer" data-arg="${esc(id)}" aria-pressed="${selected===id}"
        class="${matches.includes(id)?'match':''}" ${occupied?'disabled':''}>
        <img src="${esc(p.avatar)}" alt=""><b>${esc(p.name)}</b>${occupied?icon('check'):''}</button>`;
    }).join('')}</div>`;
  }
  function panel() {
    const player = people.get(slots[active]);
    const available = targets();
    const old = people.get(slots[destination]);
    const guest = people.get(selected);
    const title = moving!==-1 ? '调换位置' : player ? player.name : guest ? guest.name :
      active>=0 ? '谁唱过这首歌？' : placed ? people.get(placed).name+'登场！' :
      challenge ? '换一条线' : letter && !letter.owner ? '朋友的排演邀请' : '谁先上场？';
    const prompt = guest ? (available.some(i=>!slots[i]) ? '点金色格上场或换人。' : '点金色格换下队友。') :
      active>=0 ? '' : '选一位马娘，再点她唱过的格子。';
    return `<aside class="g-side">
      ${callout(title,hint || prompt,player?.id || selected || placed || undefined,active>=0 && !hint?evidence(board,active):'')}
      <div class="g-task">
      ${moving!==-1 ? `<p class="g-advice">${destination===-1 ? (available.length?'点亮的格子都可以去，选一格试试。':'没有空位可以调换，试试撤下后重新安排。')
        : esc(people.get(slots[moving]).name)+(old?' 与 '+esc(old.name)+' 交换位置。':` 将移到 ${cellLabel(destination)}，原位空出。`)}</p>
        <div class="g-actions"><button data-act="cancel">取消</button>
        <button class="g-main" data-act="confirm" ${destination===-1?'disabled':''}>确定调位</button></div>`
        : player ? `<div class="g-verified">${icon('check')}已登场</div>
          <div class="g-actions"><button data-act="remove">撤下</button><button class="g-main" data-act="move">${icon('move')}调个位置</button></div>`
        : `${blind?'':bench()}
          <div class="g-actions"><button class="${blind?'g-main':'g-soft'}" data-act="pick">${icon('find')}全员搜索</button>
          <button data-act="hint">${icon('help')}提示</button></div>`}
      </div>
    </aside>`;
  }
  function render() {
    const done = slots.every(Boolean);
    const perDate = board.day && !letter;
    const date = board.day ? dateText(board.day) : '自由练习';
    const recentDay = board.today-30;
    desk.innerHTML = `<section class="g-poster">
      <div class="g-toolbar">
        ${perDate ? `<button data-act="prev" aria-label="上一天" ${board.day<=recentDay?'disabled':''}>${icon('next')}</button>`:''}
        <b>${icon('day')}${date}</b>
        ${perDate ? `<button data-act="next" aria-label="下一天" ${board.day>=board.today?'disabled':''}>${icon('next')}</button>`:''}
        <span class="g-total">${slots.filter(Boolean).length}<small> / 9</small></span>
        ${rules(['每人只能登场一次，填满九格就过关。先选人，亮起的格子就是她在该场次唱过的歌。也可以先点空格，再选人。','点已占用的亮格可直接换人。点曲名或场次可查节目单。','想自己猜？隐藏候选后，用全员搜索选人。'])}
      </div>
      ${boardView(board,slots,done?-1:destination>=0?destination:active,{locked,selected:moving,available:targets(),labels:/[ABC][123]/.test(hint)})}
      <div class="g-toolbar low">
        <button data-act="undo" ${!past.length?'disabled':''}>${icon('undo')}撤回</button>
        ${!done ? `<button data-act="blind" aria-pressed="${blind}">${icon('eye')}${blind?'显示候选':'隐藏候选'}</button>`:''}
        ${board.day && !letter ? done?'':`<button data-act="share">${icon('share')}分享题盘</button>` :
          '<button data-act="today">回到今日盘</button>'}
      </div>
    </section>${done?result():panel()}`;
    if (done) desk.querySelector('.g-finish .g-main')?.scrollIntoView({block:'nearest'});
  }

  function answer(id,index,fromSearch=false) {
    if (!people.has(id) || locked.includes(index)) return;
    if (slots.includes(id)) {
      hint = `${people.get(id).name} 已在 ${cellLabel(slots.indexOf(id))}，点她的头像可以调位。`;
      return render();
    }
    tries++;
    if (fromSearch) manual++;
    if (!cells[index].includes(id)) {
      hint = challenge?.original[index] === id ? '换线时，原来的位置要留给另一位。'
        : `${people.get(id).name} 没在这场唱过这首歌，再试试。`;
      persist();
      return render();
    }
    const next = slots.slice();
    next[index] = id;
    change(next,blind?firstFree(next,index+1):-1,id);
    desk.querySelector(`[data-act="cell"][data-arg="${index}"]`)?.classList.add('land');
  }
  function giveHint() {
    const plan = repair(casting(),slots,locked) || repair(cells,slots,locked);
    clues++;
    if (plan?.release.length) {
      selected = '';
      searched = false;
      const from = plan.release[0], target = plan.plan.indexOf(slots[from]);
      hint = `${cellLabel(from)} 的 ${people.get(slots[from]).name}${target < 0 || slots[target]?' 可以先撤下。':` 可以调到 ${cellLabel(target)}。`}`;
    } else if (plan) {
      const i = selected && plan.plan.includes(selected) ? plan.plan.indexOf(selected) : active>=0 ? active : firstFree(slots);
      const id = plan.plan[i];
      hint = `把${people.get(id).name}排到 ${cellLabel(i)}，剩下的格子都还有人选。`;
      if (!blind) { active=-1; selected=id; searched=false; }
    }
    persist();
    render();
  }
  let sharing = false;
  ctx.onAction(async (act,arg)=>{
    if (act === 'blind') {
      blind = !blind;
      save('blind',blind);
      resetFocus(blind && active>=0 ? active : -1);
      persist();
      return render();
    }
    if (act === 'today') return ctx.go('grid','daily');
    if (act === 'date') return ctx.go('grid','daily',{day:arg});
    if (act === 'prev' || act === 'next') return ctx.go('grid','daily',{day:board.day+(act==='prev'?-1:1)});
    if (act === 'practice') {
      if (letter) return ctx.go('grid','daily',{practice:1});
      board = await api('practice');
      sharedUrl = null;
      return begin();
    }
    if (act === 'reply') {
      const answer = await invite.reply({slots});
      if (valid(board.cells,answer.reply?.slots)) slots = [...answer.reply.slots];
      return render();
    }
    if (act === 'share' && !sharing) {
      sharing = true;
      try {
        const finished = slots.every(Boolean);
        const title = dateText(board.day)+' · 特雷森九宫格';
        const url = finished ? (sharedUrl ??= await invite.create({mode:'daily',title,publicData:{day:board.day},secret:{slots}}))
          : `${location.origin}${location.pathname}?mode=daily&day=${board.day}`;
        await share({title,url,text:finished?'我的九人阵容排好了，来看看我们有几格一样？':'三场演出、三首歌，你能让九位不同的马娘登场吗？'});
      } finally { sharing = false; }
      return;
    }
    if (act === 'encore') {
      const retry = alternate(board.cells,slots);
      if (!retry) return;
      challenge = {...retry, original:slots};
      locked = retry.fixed.flatMap((v,i)=>v?[i]:[]);
      cells = retry.cells;
      slots = [...retry.fixed];
      past = [];
      roster = deal(null,challenge.original);
      resetFocus(-1);
    }
    if (act === 'reset') {
      slots = challenge?.original || empty();
      if (!challenge) tries = clues = manual = 0;
      challenge = null;
      cells = board.cells;
      locked = past = [];
      roster = deal(null,roster);
      resetFocus(-1);
    }
    if (act === 'undo' && past.length) {
      const state = past.pop();
      slots = state.slots;
      resetFocus(state.active);
    }
    if (act === 'cell') {
      const i = Number(arg);
      if (slots.every(Boolean)) {
        const who = people.get(slots[i]);
        return toast(`${who.name} · ${board.rows[Math.floor(i/3)].date}《${board.songs[i%3].name}》`);
      }
      if (selected) return answer(selected,i,searched);
      if (moving === -1) resetFocus(!blind && active===i ? -1 : i);
      else if (i===moving) resetFocus(i);
      else if (targets().includes(i)) destination = i;
      else return toast('请选择标亮的位置，或点原位取消');
    }
    if (act === 'answer') {
      if (active>=0 && cells[active].includes(arg)) return answer(arg,active);
      const next = selected===arg ? '' : arg;
      resetFocus(-1);
      selected=next;
    }
    if (act === 'hint') return giveHint();
    if (act === 'pick') {
      const player = await ctx.pick(selected,{title:'选一位登场',filter:p=>!slots.includes(p.id)});
      if (!player) return;
      if (active>=0) return answer(player.id,active,true);
      if (!cells.some((pool,i)=>!locked.includes(i) && pool.includes(player.id))) return toast('她没有唱过本轮可选位置的歌');
      resetFocus(-1);
      selected=player.id;
      searched=true;
    }
    if (act === 'move') moving = active;
    if (act === 'cancel') resetFocus(active);
    if (act === 'confirm' && targets().includes(destination)) {
      const next = [...slots];
      [next[destination],next[moving]] = [next[moving],next[destination]];
      return change(next,blind?firstFree(next,moving):-1);
    }
    if (act === 'remove') {
      const next = [...slots];
      next[active] = '';
      return change(next,active);
    }
    sharedUrl = null;
    persist();
    render();
  });
  let timer;
  desk.addEventListener('pointerdown',e=>{
    const button = e.target.closest('.g-cell.filled:not([disabled])');
    if (!button || moving>=0 || slots.every(Boolean)) return;
    timer = setTimeout(()=>{
      resetFocus(Number(button.dataset.arg));
      moving = active;
      render();
    },430);
  });
  for (const event of ['pointercancel','pointerup','pointerleave','pointermove']) {
    desk.addEventListener(event,()=>clearTimeout(timer));
  }
  if (ctx.params.has('practice') && !letter) board=await api('practice');
  begin();
}
