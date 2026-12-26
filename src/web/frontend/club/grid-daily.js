import { icon, dateText, cellLabel, mix, rules, gesture } from './grid-common.js';
import { alternate, solve } from './grid-rules.js';

const empty = () => Array(9).fill('');
const firstFree = (slots,start=0) => {
  for (let i=0;i<9;i++) if (!slots[(i+start)%9]) return (i+start)%9;
  return -1;
};
const valid = (cells,a) => Array.isArray(a) && a.length===9 &&
  a.every((x,i) => x==='' || (cells[i].includes(x) && a.indexOf(x)===i));

// Preserve the most placements first. Break ties in favour of the hand,
// and never move locked performers, including during multi-step repairs.
function repair(cells,hand,slots,locked) {
  const groups = [[]];
  slots.forEach((id,i)=>{
    if (id && !locked.includes(i)) groups.push(...groups.map(group=>group.concat(i)));
  });
  const local = cells.map(pool=>pool.filter(id=>hand.includes(id) || slots.includes(id)));
  for (let n=0;n<=9;n++) {
    const candidates=groups.filter(group=>group.length===n);
    for (const pool of [local,cells]) for (const release of candidates) {
      const plan = solve(pool,slots.map((id,i)=>release.includes(i)?'':id));
      if (plan) return {release,plan};
    }
  }
}

export async function daily(ctx) {
  const {desk,esc,people,load,save,toast,share,invite,api,day,callout,boardView,question,images} = ctx;
  const letter = invite.current;
  const sealed = () => letter?.owner || letter?.reply;
  const name = id => people.get(id)?.name || '';
  const initial = () => ({wrong:0,replace:0,moves:0,checks:0,hints:0});
  const complete = a => valid(board.cells,a) && a.every(Boolean);
  const history = () => {
    const days=load('completed',[]);
    return Array.isArray(days) ? days.filter(Number.isInteger) : [];
  };
  let board,active,slots,past,origin,roster,first,stats,cells,locked,key;
  let hint,level,sources,selected,moving,destination,replacing,placed;
  let blind = load('blind',false)===true, busy=false, unsafe=false;
  const free = () => firstFree(slots)!==-1;
  const restore = (data={}) => {
    slots = valid(cells,data?.slots) && locked.every(i=>data.slots[i]===origin.slots[i]) ? [...data.slots] :
      empty().map((_,i)=>locked.includes(i)?origin.slots[i]:'');
    past = Array.isArray(data?.past) ? data.past.filter(state=>valid(cells,state?.slots) &&
      locked.every(i=>state.slots[i]===origin.slots[i])).slice(-64) : [];
    stats = initial();
    for (const k of Object.keys(stats)) if (Number.isSafeInteger(data?.stats?.[k])) stats[k]=data.stats[k];
    const saved=data?.roster;
    const fixed=slots.map((id,i)=>locked.includes(i)?id:'');
    roster = Array.isArray(saved) && saved.length===9-locked.length &&
      solve(cells.map((pool,i)=>fixed[i]?pool:pool.filter(id=>saved.includes(id))),fixed) ? saved : deal();
    resetFocus(data?.active);
  };
  function snapshot() {
    return {active,slots,past,roster,stats};
  }
  function persist() {
    if (key) unsafe = save(key,{...snapshot(),origin,first})===false;
  }
  function deal(previous=[]) {
    const fresh = cells.map(pool=>mix(pool).sort((a,b)=>previous.includes(a)-previous.includes(b)));
    const plan = solve(fresh,slots.map((id,i)=>locked.includes(i)?id:''));
    return mix(plan.filter((_,i)=>!locked.includes(i)));
  }
  async function begin(next) {
    if (!solve(next.cells)) throw new Error('这盘需要重新核对');
    const savedKey = next.day ? (letter?'invitation-'+letter.id:'day-'+next.day)+'-'+(next.revision || 'original') : '';
    const record = savedKey && load(savedKey,null);
    const response = letter?.owner ? letter.secret : letter?.reply;
    const data = sealed() ? {slots:response?.slots} : record;
    const full = a => valid(next.cells,a) && a.every(Boolean);
    if (sealed() && !full(response?.slots)) throw Object.assign(new Error('这份阵容需要重新核对'),{status:409});
    const newOrigin = full(data?.origin?.slots) ? data.origin : null;
    const retry = newOrigin && alternate(next.cells,newOrigin.slots);
    const old = {board,cells,origin,locked,slots,active,past,roster,stats};
    board=next;
    cells=retry?.cells || next.cells;
    origin=retry ? newOrigin : null;
    locked=retry ? retry.fixed.flatMap((id,i)=>id?[i]:[]) : [];
    restore(data);
    const ids=[...roster,...slots,...(letter?.response?.slots || []),...(letter?.secret?.slots || [])];
    try {
      await images.prepare(next,ids);
    } catch (err) {
      ({board,cells,origin,locked,slots,active,past,roster,stats}=old);
      throw err;
    }
    images.retain(board,ids);
    key=savedKey;
    first=complete(record?.first?.slots) ? record.first : null;
    persist();
    render();
  }
  function resetFocus(index=-1) {
    active = Number.isInteger(index) && index>=0 && index<9 && !locked.includes(index) ? index : blind ? firstFree(slots) : -1;
    moving = destination = -1;
    level=0;
    sources=[];
    hint=placed=selected=replacing='';
  }
  function change(next,index,guest='',message='') {
    if (!valid(cells,next) || locked.some(i=>next[i]!==slots[i])) return;
    const prior=slots;
    past.push({slots,active});
    if (past.length>64) past.shift();
    slots = next;
    resetFocus(index);
    placed = guest;
    hint=message;
    if (board.day && !free() && !letter && !origin) {
      first ??= {...snapshot(),past:[]};
      save('completed',[...new Set([...history().filter(d=>d>=board.today-30),board.day])]);
    }
    persist();
    render();
    desk.querySelectorAll('.g-cell').forEach((el,i)=>{ if (prior[i]!==next[i]) el.classList.add('land'); });
  }
  function week() {
    if (!board.day || letter || origin) return '';
    const days = Array.from({length:7},(_,i)=>board.today-6+i);
    const done = new Set(history());
    return `<div class="g-week"><b>最近七天排好的节目单</b>
      <div>${days.map(d=>`<button class="${done.has(d)?'done':''}" data-act="date" data-arg="${d}" aria-label="${dateText(d)}，${done.has(d)?'已完成':'去排演'}" ${d===board.day?'aria-current="date"':''}>
        ${dateText(d).slice(-2)}${icon(done.has(d)?'check':'plus')}</button>`).join('')}</div></div>`;
  }
  function targets() {
    if (selected) return cells.flatMap((pool,i)=>!locked.includes(i) && pool.includes(selected) ? [i] : []);
    if (moving < 0) return [];
    return cells.flatMap((pool,i) => i!==moving && !locked.includes(i) && pool.includes(slots[moving]) &&
      (!slots[i] || cells[moving].includes(slots[i])) ? [i] : []);
  }
  function result() {
    const friends = letter?.owner ? letter.response?.slots : letter?.secret?.slots;
    const both = !!sealed() && complete(friends);
    const compare = both ? friends : origin?.slots;
    const diff = compare?.filter((id,i)=>slots[i]!==id).length;
    const same = compare?.filter(id=>slots.includes(id)).length;
    const another = !origin && !letter && alternate(board.cells,slots);
    const swap = another && board.songs[another.indices[0]%3];
    const detail = compare ? (same===9?'同样九人':'同选'+same+'位')+(diff?'，'+diff+'个位置不同':'，位置也一样') :
      letter?.owner ? '这是你寄出的阵容' : stats.moves ? '调位'+stats.moves+'次' :
      stats.hints ? '用过提示' : stats.checks ? '查过节目单' : '';
    const reply = letter && !sealed();
    return `<aside class="g-side">
      ${callout(origin?'成功换线！':'九人就位！',detail,'tokaiteio')}
      <section class="g-finish">
      ${both ? `<div class="g-compare" aria-label="对方的排法">${friends.map((id,i)=>`<span class="${id!==slots[i]?'different':''}"><img src="${esc(people.get(id).avatar)}" alt="">${esc(name(id))}</span>`).join('')}</div>`:''}
      ${reply?'<button class="g-main" data-act="reply">寄回阵容，看看差在哪</button>':''}
      ${another ? `<button class="g-main" data-act="encore">${icon('swap')}《${esc(swap.name)}》换三个位置</button>` : ''}
      <div class="g-actions">${board.day && !letter?`<button data-act="share">${icon('share')}邀请对拍</button>`:''}
      <button class="${another || reply?'':'g-main'}" data-act="practice">再来一盘</button></div>
      ${!letter?`<button class="g-quiet" data-act="reset">${origin?'回到原阵容':'重新排'}</button>`:''}
      ${week()}</section>
    </aside>`;
  }
  function bench() {
    const matches = cells[active]?.filter(id=>roster.includes(id) && !slots.includes(id)) || [];
    return `<div class="g-roster">${roster.map(id=>{
      const p=people.get(id), used=slots.includes(id);
      return `<button data-act="answer" data-arg="${esc(id)}" aria-pressed="${selected===id}"
        class="${matches.includes(id)?'match':''}" ${used?'disabled':''}>
        <img src="${esc(p.avatar)}" alt=""><b>${esc(p.name)}</b>${used?icon('check'):matches.includes(id)?icon('mic'):''}</button>`;
    }).join('')}</div>`;
  }
  function conflict() {
    if (active<0 || slots[active]) return '';
    const available=cells[active].filter(id=>!slots.includes(id));
    if (!available.length) return '这格能唱的'+cells[active].length+'位都上场了';
    if (!blind && !available.some(id=>roster.includes(id))) return '这批人都上场了，试试全员搜索';
    return '';
  }
  function panel() {
    const player=people.get(slots[active]);
    const from=name(slots[moving]), to=name(slots[destination]);
    const title = replacing ? name(replacing)+'换下'+name(slots[destination])+'？' :
      moving!==-1 ? destination<0 ? '给'+from+'调位' : to ? from+'和'+to+'换位？' :
      from+'去'+cellLabel(destination)+'，空出'+cellLabel(moving)+'？' :
      selected ? '给'+name(selected)+'找个位置' :
      player ? player.name+'已登场' : active>=0 ? question(board,active) :
      placed ? name(placed)+'登场！' : origin ? '换三个位置' : letter ? '朋友的排演邀请' : '谁先上场？';
    const prompt = replacing ? '确认后原人选回到场下' :
      moving>=0 ? destination>=0 ? '' : targets().length ? '点亮起的位置，点原位放回' : '没有合适的位置，可以先撤下' :
      selected ? targets().length ? '话筒可登场，双环可换人' : '没有合适的位置' :
      player ? '可以调位，也能换人' : conflict() || (active<0 ? origin?'不能回到原位':'同一位只登场一次' : '');
    return `<aside class="g-side">
      ${callout(title,hint || prompt,replacing || selected || player?.id || placed || undefined)}
      <div class="g-task">
      ${moving!==-1 || replacing ? `<div class="g-actions"><button data-act="cancel">取消</button>
        <button class="g-main" data-act="confirm" ${destination===-1?'disabled':''}>${replacing?'换下'+esc(to):'确定调位'}</button></div>`
        : player && !selected ? `<div class="g-actions"><button data-act="remove">撤下</button>
          <button data-act="pick">换人</button><button class="g-main" data-act="move">调个位置</button></div>`
        : `${blind?'':bench()}
          <div class="g-actions"><button class="${blind?'g-main':'g-soft'}" data-act="pick">${icon('find')}全员搜索</button>
          <button data-act="hint">${icon('help')}提示</button></div>`}
      </div>
    </aside>`;
  }
  function render() {
    const done=!free();
    const perDate = board.day && !letter;
    const date = board.day ? dateText(board.day) : '自由练习';
    desk.innerHTML = `<section class="g-poster">
      <div class="g-toolbar">
        ${perDate ? `<button data-act="prev" aria-label="上一天" ${board.day<=board.today-30?'disabled':''}>${icon('next')}</button>`:''}
        <button data-act="today" aria-label="回到今日盘">${icon('day')}${date}</button>
        ${perDate ? `<button data-act="next" aria-label="下一天" ${board.day>=board.today?'disabled':''}>${icon('next')}</button>`:''}
        <span class="g-total">${slots.filter(Boolean).length}<small>/9</small></span>
        ${rules(['每位马娘只能登场一次，填满九格就过关。点空格，选出在这场演出唱过这首歌的人。','也可以先选人，再点话筒让她登场。点双环换人，长按已登场的马娘调位。点曲名或场次查资料。','九人只是候选。隐藏候选后仍可全员搜索。点日期回到今日盘。'])}
      </div>
      ${boardView(board,slots,done?-1:destination>=0?destination:active,{locked,selected:moving,available:targets(),sources,labels:!!hint && /[ABC][123]/.test(hint)})}
      <div class="g-toolbar low">
        ${!sealed()?`<button data-act="undo" ${!past.length?'disabled':''}>${icon('undo')}撤回</button>`:''}
        ${!done ? `<button data-act="blind" aria-pressed="${blind}">${icon('eye')}${blind?'显示候选':'隐藏候选'}</button>`:''}
        ${origin && !done?'<button data-act="reset">回原阵容</button>':perDate ? done?first && first.slots.some((id,i)=>id!==slots[i])?'<button data-act="first">首次阵容</button>':'':`<button data-act="share">${icon('share')}分享题盘</button>` :
          '<button data-act="today">回到今日盘</button>'}
      </div>
    </section>${done?result():panel()}`;
  }

  function answer(id,index,force=false,fromSearch=false) {
    if (!people.has(id) || locked.includes(index)) return;
    if (!board.cells[index].includes(id)) {
      if (board.evidence?.[index]?.partial) hint = name(id)+'的这条记录待核';
      else {
        stats.wrong++;
        hint = '这场《'+board.songs[index%3].name+'》的名单里没有'+name(id);
      }
      persist();
      return render();
    }
    if (slots.includes(id)) return toast(name(id)+'已在'+cellLabel(slots.indexOf(id)));
    if (!cells[index].includes(id)) return toast('换线时，原位要留给另一位');
    if (slots[index] && !force) {
      replacing=id;
      destination=index;
      return render();
    }
    if (slots[index]) stats.replace++;
    const next = slots.slice();
    next[index] = id;
    change(next,blind || fromSearch ? firstFree(next,index+1):-1,id);
  }
  function giveHint() {
    const fix = repair(cells,roster,slots,locked);
    if (!fix) return toast('这盘需要重新核对');
    const {plan,release}=fix;
    const i=active>=0 && !slots[active] ? active : firstFree(slots);
    const target = [i,...slots.keys()].find(j=>!slots[j] && release.includes(slots.indexOf(plan[j]))) ?? i;
    const id=plan[target],from=slots.indexOf(id);
    selected='';
    active=i;
    level++;
    stats.hints++;
    if (level===1) hint='找同一场、同一首的演唱记录';
    else if (level===2) {
      sources = slots.flatMap((p,j)=>p && !locked.includes(j) && cells[i].includes(p)?[j]:[]);
      if (!sources.length) sources=release.length ? release : [target];
      hint=release.length?'看看哪些人能给空位让路':roster.includes(plan[i])?'这格还有没上场的候选':'全员搜索里还有合适的人';
    } else {
      sources=from<0 ? [] : [from];
      hint = from>=0 ? '把'+cellLabel(from)+'的'+name(id)+'调到'+cellLabel(target)+'试试' :
        (roster.includes(id) && !blind?'把':'全员搜索')+name(id)+'，排到'+cellLabel(target);
    }
    persist();
    render();
  }
  function cancel() {
    resetFocus(active);
    render();
  }
  function leaveRisk() {
    return unsafe || (!key && free() && slots.some(Boolean));
  }
  function leave() {
    return ctx.confirmAction(unsafe?'离开会丢失当前页进度':'结束这次练习？','离开');
  }
  ctx.onLeave(()=>!busy && (!leaveRisk() || leave()));
  ctx.back(()=>{
    if (moving>=0 || replacing || selected) { cancel(); return true; }
    if (busy) return true;
    if (origin && free()) { desk.querySelector('[data-act=reset]')?.click(); return true; }
    if (leaveRisk()) {
      leave().then(ok=>{ if(ok) ctx.go('grid','daily'); });
      return true;
    }
    if (!key || letter) { ctx.go('grid','daily'); return true; }
    return false;
  });
  desk.addEventListener('click',e=>{
    if (e.target.closest('.g-board a') && !sealed() && free()) { stats.checks++; persist(); }
  });
  ctx.onAction(async (act,arg,button)=>{
    if (busy) return;
    if (act==='today' || act==='date' || act==='prev' || act==='next') {
      if (leaveRisk() && !await leave()) return;
      const d=act==='date'?arg:act==='today'?null:board.day+(act==='prev'?-1:1);
      return ctx.go('grid','daily',d?{day:d}:{});
    }
    if (['practice','reply','share','reset','encore'].includes(act)) {
      busy=true;
      const previous=button.innerHTML;
      try {
        const done=!free();
        if (act==='practice') {
          if (letter) return ctx.go('grid','daily',{practice:1});
          button.textContent='正在核对节目单';
          return await begin(await api('practice'));
        }
        if (act==='reply' && done && letter && !sealed()) {
          if (!await ctx.confirmAction('寄回这份阵容后就不能改了','寄回阵容')) return;
          button.textContent='正在确认回信';
          const answer=await invite.reply({slots:[...slots]});
          if (complete(answer.reply?.slots)) {
            slots=[...answer.reply.slots];
            past=[];
            persist();
            render();
          }
          return;
        }
        if (act==='share' && board.day && !letter) {
          const title=dateText(board.day)+'特雷森九宫格';
          button.textContent='正在准备邀请';
          const url=done ? await invite.create({mode:'daily',title,publicData:{day:board.day,revision:board.revision || 'original'},secret:{slots:[...slots]}})
            : location.origin+location.pathname+'?mode=daily&day='+board.day;
          return await share({title,url,text:done?'我的九人阵容排好了，来看看我们有几格一样？':'三场演出、三首歌，能让九位不同的马娘登场吗？'});
        }
        if (act==='encore' && !origin && done) {
          const retry=alternate(board.cells,slots);
          if (!retry) return;
          const fixed=retry.fixed;
          const plan=solve(retry.cells.map(pool=>[...pool].sort((a,b)=>slots.includes(b)-slots.includes(a))),fixed);
          const hand=mix(plan.filter((_,i)=>!fixed[i]));
          await images.prepare(board,hand);
          origin=snapshot();
          locked=fixed.flatMap((id,i)=>id?[i]:[]);
          cells=retry.cells;
          restore({slots:fixed,roster:hand});
        }
        if (act==='reset') {
          if (!done && !await ctx.confirmAction('放下这次换线？','回到原阵容')) return;
          const back=origin;
          if (!back) {
            const hand=deal(roster);
            await images.prepare(board,hand);
            const changed=hand.some(id=>!roster.includes(id));
            restore({roster:hand});
            if (changed) hint='换了一批人，再排一次吧';
          } else {
            origin=null;
            cells=board.cells;
            locked=[];
            restore(back);
          }
        }
      } finally {
        busy=false;
        if (button.isConnected) button.innerHTML=previous;
      }
    }
    if (act==='first' && first) {
      return ctx.sheet('首次阵容',`<div class="g-compare">${first.slots.map(id=>`<span><img src="${esc(people.get(id).avatar)}" alt="">${esc(name(id))}</span>`).join('')}</div>`);
    }
    if (act==='blind') {
      blind=!blind;
      save('blind',blind);
      resetFocus(active);
    }
    if (act==='undo' && past.length) {
      const last=past.pop();
      slots=last.slots;
      resetFocus(last.active);
    }
    if (act==='cell') {
      if (replacing) return;
      const i=Number(arg);
      if (!free()) return toast(name(slots[i])+'在'+board.rows[Math.floor(i/3)].date+'唱过《'+board.songs[i%3].name+'》');
      if (selected) return answer(selected,i);
      if (moving<0) resetFocus(!blind && active===i ? -1 : i);
      else if (i===moving) resetFocus(i);
      else if (targets().includes(i)) destination=i;
      else return toast('请点亮起的位置，或点原位放回');
    }
    if (act==='answer') {
      if (selected===arg) return cancel();
      if (!selected && active>=0 && cells[active].includes(arg)) return answer(arg,active);
      const original=active;
      resetFocus(original);
      selected=arg;
    }
    if (act==='hint') return giveHint();
    if (act==='pick') {
      const player=await ctx.pick(selected,{title:active>=0?question(board,active):'选一位登场',used:slots});
      if (!player || !button.isConnected) return;
      if (active>=0) return answer(player.id,active,false,true);
      if (!cells.some((pool,i)=>!locked.includes(i) && pool.includes(player.id))) return toast('本轮没有她可以登场的位置');
      resetFocus();
      selected=player.id;
    }
    if (act==='move') moving=active;
    if (act==='cancel') return cancel();
    if (act==='confirm' && replacing) return answer(replacing,destination,true);
    if (act==='confirm' && targets().includes(destination)) {
      const next=[...slots];
      [next[destination],next[moving]]=[next[moving],next[destination]];
      stats.moves++;
      return change(next,next[moving]?firstFree(next):moving,next[destination],
        name(next[destination])+'去'+cellLabel(destination)+'，'+(next[moving]?name(next[moving])+'去':'空出')+cellLabel(moving));
    }
    if (act==='remove') {
      const next=[...slots];
      next[active]='';
      return change(next,active);
    }
    persist();
    render();
  });
  gesture(desk,'.g-cell.filled:not([disabled])',i=>{
    if (busy || replacing || moving>=0 || !free()) return;
    resetFocus(i);
    moving=i;
    render();
  });
  await begin(ctx.params.has('practice') && !letter ? await api('practice') : await api('daily',{day,invite:letter?.id}));
}
