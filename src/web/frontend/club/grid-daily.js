import { icon, dateText, cellLabel, mix } from './grid-common.js';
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
  const {desk,esc,people,load,save,toast,share,invite,api,day,callout,evidence,candidates,boardView} = ctx;
  let board = await api('daily',{day});
  let active, slots, past, challenge, hint, moving, destination, tries, clues, candidatesFor;
  let cells, locked, savedKey, sharedUrl;
  let blind = !!load('blind',false), manual, placed;
  const letter = invite.current;
  const recent = () => load('recent',[]).filter(id=>people.has(id));
  function persist() {
    if (savedKey) save(savedKey,{active,slots,tries,clues,manual,original:challenge?.original});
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
    resetFocus(!answered && Number.isInteger(record?.active) ? record.active : firstFree(slots));
    render();
  }
  function resetFocus(index) {
    active = index;
    moving = destination = -1;
    hint = '';
    placed = '';
    candidatesFor = [];
  }
  function change(next,index) {
    if (!valid(cells,next)) return;
    past.push({slots,active});
    sharedUrl = null;
    slots = next;
    if (board.day && slots.every(Boolean) && !letter) {
      const history = load('completed',[]).filter(d=>d>=board.today-30 && d!==board.day);
      save('completed',[...history,board.day]);
    }
    resetFocus(index);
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
  function options() {
    if (candidatesFor.length) return candidatesFor;
    const right = cells[active].filter(id => !slots.includes(id));
    if (!right.length) return [];
    const target = mix(right)[0];
    const others = mix([...new Set(board.cells.flat())]).filter(id=>!slots.includes(id) && !right.includes(id));
    const near = recent().filter(id=>!slots.includes(id) && !right.includes(id));
    const choices = [target,...new Set([...near.slice(0,1),...others,...people.keys()])];
    candidatesFor = mix(choices.filter((id,i)=>people.has(id) && !slots.includes(id) && choices.indexOf(id)===i).slice(0,4));
    return candidatesFor;
  }
  function targets() {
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
      ${callout(challenge?'成功换线！':'九人就位！',letter?.owner ? '这是你发给朋友的阵容。' :
        `${tries} 次选人 · 自选 ${manual} 次 · 提示 ${clues} 次`,'tokaiteio')}
      <section class="g-finish"><h3>${showBoth ? diff ? `有 ${diff} 个位置不同`:'我们排出了同一阵容！' : '谢幕之前，再来一次？'}</h3>
      ${showBoth ? `<p>你们选了 ${friends.filter(id=>slots.includes(id)).length} 位相同的马娘。下方是对方的排法。</p>
        <div class="g-compare">${friends.map((id,i)=>`<span class="${id!==slots[i]?'different':''}"><img src="${esc(people.get(id).avatar)}" alt="">${esc(people.get(id).name)}</span>`).join('')}</div>`:''}
      ${compare?'<button class="g-main" data-act="reply">寄回阵容，看看差在哪</button>':''}
      ${another ? `<p>保留另外两列，把《${esc(board.songs[another.indices[0]%3].name)}》的三人全部换掉。</p>
        <button class="${compare?'g-soft':'g-main'}" data-act="encore">${icon('swap')}换一条线</button>` : ''}
      <div class="g-actions">${board.day?`<button data-act="share">${icon('share')}邀请对拍</button>`:''}
      <button data-act="practice">换张题盘 ${icon('next')}</button></div>
      <button class="g-quiet" data-act="reset">${challenge?'回到原阵容':'重新排一遍'}</button>
      ${week()}</section>
    </aside>`;
  }
  function panel() {
    const player = people.get(slots[active]);
    const available = targets();
    const old = people.get(slots[destination]);
    const forced = !player && !options().length;
    const previous = challenge && people.get(challenge.original[active]);
    const line = previous ? '这格不能再用'+previous.name+'。' : '同一位马娘只能登场一次。';
    const title = letter && !letter.owner ? '朋友的排演邀请' : challenge ? '换一条线' : '谁来唱这一首？';
    return `<aside class="g-side">
      ${callout(title,line)}
      <div class="g-task">
      ${evidence(board,active)}
      ${moving!==-1 ? `<p class="g-advice">${destination===-1 ? (available.length?'点亮的格子都可以去，选一格试试。':'没有空位可以调换，试试撤下后重新安排。')
        : esc(people.get(slots[moving]).name)+(old?' 与 '+esc(old.name)+' 交换位置。':` 将移到 ${cellLabel(destination)}，原位空出。`)}</p>
        <div class="g-actions"><button data-act="cancel">取消</button>
        <button class="g-main" data-act="confirm" ${destination===-1?'disabled':''}>确定调位</button></div>`
        : player ? `<div class="g-verified"><img src="${esc(player.avatar)}" alt=""><div><b>${esc(player.name)}</b><p>${icon('check')}场次与曲目都符合</p></div></div>
          <div class="g-actions"><button data-act="remove">撤下</button><button class="g-main" data-act="move">${icon('move')}调个位置</button></div>`
        : `${forced?'<p class="g-advice">人选都在其他位置了。点提示看看要先挪动哪一格。</p>':
          blind?'<p class="g-advice">已隐藏候选席。从全员名单里挑出你的答案。</p>':candidates(options())}
          <div class="g-actions"><button class="g-soft" data-act="pick">${icon('find')}全员搜索</button>
          <button class="g-main" data-act="hint">${icon('help')}给点提示</button></div>`}
      <p class="g-hint" role="status">${esc(hint || placed || (player || blind?'点场次或曲名，回看原始节目单。':'点头像入场，选错可以再试。'))}</p>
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
        ${!done ? `<button class="g-blind" data-act="blind" aria-pressed="${blind}">${blind?'显示候选':'隐藏候选'}</button>`:''}
        <span class="g-total">${slots.filter(Boolean).length}<small> / 9</small></span>
      </div>
      ${boardView(board,slots,done?-1:active,{locked,selected:moving,available:targets()})}
      <div class="g-toolbar low">
        <button data-act="undo" ${!past.length?'disabled':''}>${icon('undo')}撤回</button>
        ${board.day && !letter ? `<button data-act="share">${icon('share')}分享题盘</button>` :
          '<button data-act="today">回到今日盘</button>'}
        <button data-act="rules">玩法说明</button>
      </div>
      <p class="g-guide" hidden>把 3 场演出和 3 首歌交叉配对，找出 9 位不同的演唱角色。每格有至少一位候选人符合，角色对应现场出演者。点按已填的头像可调位。需要查证时，点左边日期或上方歌曲打开资料。</p>
    </section>${done?result():panel()}`;
  }

  function answer(id,fromSearch=false) {
    if (!people.has(id) || slots[active]) return;
    if (slots.includes(id)) {
      hint = `${people.get(id).name} 已在 ${cellLabel(slots.indexOf(id))}，点她的头像可以调位。`;
      return render();
    }
    tries++;
    if (fromSearch) manual++;
    if (!cells[active].includes(id)) {
      hint = challenge?.original[active] === id ? '换线时，原来的位置要留给另一位。'
        : '没查到她在这场唱过这首，再选一次吧。';
      persist();
      render();
      return;
    }
    save('recent',[...new Set([id,...recent()])].slice(0,9));
    const next = slots.slice();
    next[active] = id;
    const index = active;
    change(next,firstFree(next,active+1));
    desk.querySelector(`[data-act="cell"][data-arg="${index}"]`)?.classList.add('land');
    if (!next.every(Boolean)) {
      placed = `${people.get(id).name} 登场！点击已填头像可以调位。`;
      desk.querySelector('.g-hint').textContent = placed;
    }
  }
  function giveHint() {
    const plan = repair(cells,slots,locked);
    clues++;
    if (plan?.release.length) {
      const from = plan.release[0], target = plan.plan.indexOf(slots[from]);
      hint = `${cellLabel(from)} 的 ${people.get(slots[from]).name}${target < 0 || slots[target]?' 可以先撤下。':` 可以调到 ${cellLabel(target)}。`}`;
    } else if (plan) {
      const id = plan.plan[active];
      hint = `让 ${people.get(id).name} 来试试，这样剩下的格子都还有人选。`;
      candidatesFor = mix([id,...options().filter(x=>x!==id).slice(0,3)]);
    }
    persist();
    render();
  }
  let sharing = false;
  ctx.onAction(async (act,arg,button)=>{
    if (act === 'blind') {
      blind = !blind;
      save('blind',blind);
      return render();
    }
    if (act === 'rules') {
      const guide = desk.querySelector('.g-guide');
      guide.hidden = !guide.hidden;
      button.textContent = guide.hidden?'玩法说明':'收起说明';
      return;
    }
    if (act === 'today') return ctx.go('grid','daily');
    if (act === 'date') return ctx.go('grid','daily',{day:arg});
    if (act === 'prev' || act === 'next') return ctx.go('grid','daily',{day:board.day+(act==='prev'?-1:1)});
    if (act === 'practice') {
      if (letter) return ctx.go('grid','daily',{practice:1});
      board = await api('practice');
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
      resetFocus(retry.indices[0]);
    }
    if (act === 'reset') {
      slots = challenge?.original || empty();
      if (!challenge) tries = clues = manual = 0;
      challenge = null;
      cells = board.cells;
      locked = past = [];
      resetFocus(0);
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
      if (moving === -1) resetFocus(i);
      else if (i===moving) resetFocus(i);
      else if (targets().includes(i)) destination = i;
      else return toast('请选择标亮的位置，或点原位取消');
    }
    if (act === 'answer') return answer(arg);
    if (act === 'hint') return giveHint();
    if (act === 'pick') {
      const player = await ctx.pick('',{title:'选一位登场'});
      if (player) answer(player.id,true);
      return;
    }
    if (act === 'move') moving = active;
    if (act === 'cancel') resetFocus(active);
    if (act === 'confirm' && targets().includes(destination)) {
      const next = [...slots];
      [next[destination],next[moving]] = [next[moving],next[destination]];
      return change(next,firstFree(next,moving));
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
