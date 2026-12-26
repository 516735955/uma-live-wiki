import { levels, breakfast, recipes, guests, menuFor as lookup, todayId, dailyIds, empty, itemsFor, offer, replay,
  advance, grade, points, optimum, rewind, carry, automatic, arrivals, ready, restore, rulesVersion, supportsRules } from './diner-rules.js';
import { dish, icon, paints, cafe, pan, utensils, pantry } from './diner-icons.js';
import { kitchen } from './diner-kitchen.js';
import { bindFields, holdDish, prepareCast, submitReply } from './diner-service.js';

const modes = { lunch:'午市挑战', kitchen:'放学后小厨房', friend:'好友开店' };
const name = id => recipes[id].name;
const cook = { pudding:'蒸布丁', toast:'烤吐司', rice:'捏饭团', soup:'熬汤', fried:'炒饭', curry:'炖咖喱', tea:'泡茶' };
const benefit = order => order.on ? `正好第${order.on}分钟` : order.early ? `${order.early}分钟内` :
  ({ same:'一起上桌', apart:'分开上桌', first:'饭团先到' })[order.pair];
const request = order => order.early === order.due ? `${order.due}分钟内送到得2星`
  : `${order.due}分钟内送齐得1星，${benefit(order)}再得1星`;
const same = (a,b) => a?.log.join() === b?.log.join();
const opened = (menu,record) => {
  if (!supportsRules(record?.version)) return false;
  const state = restore(menu,record?.progress,record?.slots);
  return state && state.log.length < menu.beats && (state.log.length || record.selected || record.started);
};

function stars(n) {
  return `<span class="dn-stars" aria-label="${n}颗星">${[1,2].map(i =>
    `<i class="${i <= n ? 'dn-lit' : ''}">${icon('star')}</i>`).join('')}</span>`;
}

function replyText(order, state, i, night) {
  const score = grade(order,state);
  const items = itemsFor(order,state);
  if (!score) {
    const lost = items.find(id => !state.served[id]);
    return lost ? name(lost) + '还没开锅。' : '那就打包带走吧。';
  }
  if (score === 2 && order.on) return order.on === 3 ? '跑完再吃，果然刚刚好。' : '刚跑完就能吃，真好。';
  if (score === 2 && items[0] === 'toast') return '烤得脆脆的……谢谢。';
  if (score === 2) return [
    order.early ? '赶上了！甜点的时间刚刚好。' : night ? '睡前这一口，刚刚好。' : '这才是我期待的下午茶。',
    order.early ? '热乎乎的……真好呀。' : '连吐司的边都香香的。',
    order.pair === 'same' ? '刚好一起。那我开动了。' : '一份接着一份，太好了。'
  ][i];
  if (order.on) return state.served.rice < order.on ? '我还在跑最后一圈呢。下次晚点再捏吧。' : '跑完那一圈就想吃了。';
  if (order.early) return i ? '还好赶在训练前喝到了……' : '布丁很香。下次能早些送来吗？';
  if (order.pair === 'first') return '想先吃饭团，咖喱留到最后。';
  if (order.pair === 'apart') return '两样一起来啦。下次想慢慢吃。';
  const first = state.served[items[0]] < state.served[items[1]] ? items[0] : items[1];
  return `${name(first)}先到了，下次一起上吧。`;
}

function timing(order,state) {
  return itemsFor(order,state).map(id => name(id) + (state.served[id] ? '第'+state.served[id]+'分钟' : '没开锅')).join('，');
}

function tableTalk(order,state,i) {
  const food = itemsFor(order,state);
  if (!grade(order,state)) {
    const lost = food.find(id => !state.served[id]);
    if (lost) return name(lost)+'呢？';
    return '晚了'+(Math.max(...food.map(id=>state.served[id]))-order.due)+'分钟';
  }
  if (grade(order,state) === 1) {
    if (order.on) return state.served.rice < order.on ? '我还在跑呢' : '早就饿啦';
    if (order.early) return '再早些就好';
    return order.pair === 'first' ? '想先吃饭团' : order.pair === 'same' ? '想一起吃' : '想分开吃';
  }
  if (order.on) return '跑完开吃！';
  if (food[0] === 'toast') return '脆脆的！';
  return [food.length === 1 ? '好滑的布丁' : '茶香正好', '暖和多了', '再来一份！'][i];
}

function reason(menu,state) {
  if (!Object.keys(state.served).length) return '三桌还在等第一道菜。';
  const missed = menu.orders.find(o => !grade(o,state));
  if (missed) {
    const items = itemsFor(missed,state);
    const who = guests[menu.orders.indexOf(missed)].short;
    const lost = items.find(id => !state.served[id]);
    if (lost) return `${who}的${name(lost)}还没开锅。`;
    const late = items.find(id => state.served[id] > missed.due);
    return `${who}的${name(late)}晚了${state.served[late]-missed.due}分钟。${name(late)}要做${recipes[late].time}分钟。`;
  }
  const order = menu.orders.find(o => grade(o,state) === 1 && (o.on || o.pair)) ||
    menu.orders.find(o => grade(o,state) === 1);
  if (order) {
    if (order.on) return `小栗帽第${order.on}分钟跑完，饭团${state.served.rice < order.on ? "早" : "晚"}了${Math.abs(state.served.rice - order.on)}分钟。`;
    return timing(order,state) + '，' + benefit(order) + '才加星。';
  }
  return replyText(menu.orders[2],state,2,menu.night);
}

function track(menu, state, diff = -1, label = '', editable = false) {
  return `<div class="dn-route">${label ? `<b class="${label.length>2?'dn-prior':''}">${label}<strong>${points(menu,state)}星</strong></b>` : ''}
    <div class="dn-track" style="--steps:${menu.beats}">${state.log.map((id,i) => {
      const goBack = editable && !automatic(id);
      const tag = goBack ? 'button' : 'span';
      return `<${tag} class="${i === diff ? 'dn-at' : ''}" ${goBack ? `data-do="rewind" data-id="${i}"` : ''}
        aria-label="${goBack?'退回':''}第${i+1}分钟${name(id)}">${dish(id)}<small>${name(id)}</small></${tag}>`;
    }).join('')}</div></div>`;
}

function compare(menu, state, other, diff, friend) {
  if (diff < 0) return friend ? '你们连开锅顺序都一样！' : '和上次的开锅顺序一样。';
  const action = key => {
    const id = key.log[diff];
    const table = menu.orders.findIndex(o => itemsFor(o,key).includes(id));
    if (table < 0) return id === 'wait' ? '等了一分钟' : name(id);
    const opponent = key === state ? other : state;
    if (itemsFor(menu.orders[table],opponent).includes(opponent.log[diff])) return '做' + name(id);
    return '先顾' + guests[table].short;
  };
  return `第${diff+1}分钟，你${action(state)}，${friend ? '朋友' : '上次'}${action(other)}。`;
}

function difference(menu,state,other,friend) {
  const gained = menu.orders.findIndex(order => grade(order,state) > grade(order,other));
  if (gained < 0) return points(menu,state) === points(menu,other) ? '两张小票拿到了一样多的星。' : '';
  if (points(menu,state) === points(menu,other)) {
    const lost = menu.orders.findIndex(order => grade(order,state) < grade(order,other));
    return `同分！你在${guests[gained].short}这桌多拿了星，${friend?'朋友':'上次'}在${guests[lost].short}这桌更多。`;
  }
  const order = menu.orders[gained];
  const extra = grade(order,state)-grade(order,other);
  const outcome = order.pair && grade(order,state) === 2 ? benefit(order) : timing(order,state)+'上桌';
  return `${outcome}，${guests[gained].short}这桌比${friend?'朋友':'上次'}多了${extra}星。`;
}

function beatReview(state, other, friend) {
  const difference = other ? state.log.findIndex((id,i) => id !== other.log[i]) : -1;
  const theirs = other && arrivals(other);
  const cell = (log,entry) => {
    const action = log[entry.beat-1];
    const food = entry.items.map(name).join('、');
    return `<td>${automatic(action)?'自动':''}${name(action)}${food ? '<small>'+food+'上桌</small>' : ''}</td>`;
  };
  return `<table class="dn-review">
    <thead><tr><th>分钟</th><th>我的安排</th>${other ? '<th>'+(friend?'朋友的安排':'上一种排法')+'</th>' : ''}</tr></thead>
    <tbody>${arrivals(state).map((entry,i) => `<tr class="${i===difference?'dn-at':''}">
      <th>${entry.beat}</th>${cell(state.log,entry)}${other?cell(other.log,theirs[i]):''}</tr>`).join('')}</tbody>
    </table>`;
}

export default async function mount(ctx) {
  const { root, esc, save, load, share, toast, invite, go } = ctx;
  // Retain this day's four variants together so their route searches can be reused.
  const dailyMenus = new Map();
  function menuFor(id) {
    if (!Number.isInteger(id)) return null;
    if (dailyMenus.has(id)) return dailyMenus.get(id);
    const menu = lookup(id);
    if (menu?.daily) {
      if (dailyMenus.size >= 8) dailyMenus.delete(dailyMenus.keys().next().value);
      dailyMenus.set(id,menu);
    }
    return menu;
  }
  let mode = Object.hasOwn(modes,ctx.mode) ? ctx.mode : 'lunch';
  let letter = invite.current;
  const pub = letter?.publicData;
  const challenged = letter && mode === 'friend';
  const last = load('level',breakfast);
  const lastMenu = menuFor(last);
  const oldDay = lastMenu?.daily && lastMenu.daily !== todayId();
  const chosen = Number(ctx.params.get('menu') ?? (oldDay && !opened(lastMenu,load('lunch.'+last)) ? todayId() : last));
  if (letter && (!supportsRules(pub?.version) || challenged && !menuFor(pub?.level))) {
    throw Object.assign(new Error('这张菜单已失效'),{status:400});
  }
  let menu = menuFor(challenged ? pub.level : chosen) || levels[breakfast];
  let run, record, selected, dialog, sending = false, switching = false, conflict = false;
  let slots = [], draft, baseline, pendingHost = ctx.params.get('host') === '1' && !letter;
  const key = () => challenged ? 'match.' + letter.id : 'lunch.' + menu.level;
  const host = () => ready(menu,letter?.secret?.log);
  const other = () => ready(menu,(letter?.owner ? letter.response : letter?.reply)?.log);
  const setup = () => mode === 'friend' && !challenged;
  const locked = () => !!(challenged && (letter.owner || letter.reply));
  const prepare = prepareCast(ctx.characters,mode === 'kitchen');
  root.innerHTML = '<div class="club-splash"><i></i>正在摆好餐具…</div>';
  let portraits = await prepare(!!menu.night && mode !== 'kitchen');
  const portrait = (i,avatar = false) => {
    const key = avatar ? 'avatar'+i : i + (menu.night && mode !== 'kitchen' ? 3 : 0);
    const pic = portraits.get(key);
    return pic ? `<img class="${pic.hd?'dn-hd':''}" src="${esc(pic.url)}" alt="" draggable="false">`
      : `<b class="dn-name">${guests[i].short}</b>`;
  };
  const navigation = () => `<nav class="dn-nav" aria-label="食堂模式">${Object.entries(modes).map(([id,label]) =>
    `<a href="/zh-Hans/games/diner?mode=${id}" ${mode === id ? 'aria-current="page"' : ''}>${label}</a>`
  ).join('')}</nav>`;

  root.innerHTML = `<div class="dn-wrap">${paints}${navigation()}
    <div class="dn-content"></div>
    <dialog class="dn-pop"></dialog>
    <span class="dn-sr" role="status"></span>
  </div>`;
  const area = root.querySelector('.dn-content');
  const live = root.querySelector('.dn-sr');
  dialog = root.querySelector('.dn-pop');
  dialog.onclick = e => { if (e.target === dialog || e.target.closest('[data-close]')) dialog.close(); };
  const stopEditing = bindFields(area);
  const reply = submitReply(ctx);
  function pop(title, text) {
    dialog.innerHTML = `<header><h2>${title}</h2>
      <button data-close aria-label="关闭">${icon('close')}</button></header><article>${text}</article>`;
    const accept = dialog.querySelector('article > button.dn-primary[data-close]:last-child');
    if (accept) dialog.append(accept);
    dialog.setAttribute('aria-label',title);
    dialog.showModal();
    dialog.querySelector('article').scrollTop = 0;
  }
  const modeButton = `<button class="dn-mode" data-do="modes">模式${icon('expand')}</button>`;
  root.addEventListener('click',e => {
    if (e.target.closest('.dn-mode')) pop('小栗帽食堂',navigation());
  });

  async function publish(options, text) {
    const url = await invite.create(options);
    if (area.isConnected) await share({title:options.title, text, url});
  }

  if (mode === 'kitchen') {
    kitchen(ctx,{ area, stage:()=>cafe, portrait, publish, modeButton, stopEditing, reply });
    return;
  }

  function syncLocation() {
    if (challenged) return;
    save('level',menu.level);
    const url = new URL(location.href);
    url.searchParams.set('mode',mode);
    if (url.searchParams.has('menu') || pendingHost || setup()) url.searchParams.set('menu',menu.level);
    if (pendingHost) url.searchParams.set('host','1');
    else url.searchParams.delete('host');
    history.replaceState(history.state,'',url);
    root.querySelector('.dn-nav').outerHTML = navigation();
  }

  function readRecord() {
    const raw = load(key(),{});
    baseline = JSON.stringify(raw);
    conflict = false;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !supportsRules(raw.version)) {
      conflict = true;
      toast('这段排法读不出来，新的排法只留在本页。');
      return {};
    }
    const data = {...raw};
    for (const field of ['last','first','previous','best']) {
      if (!ready(menu,data[field])) delete data[field];
    }
    const history = [data.first,data.best,data.previous,data.last].map(log => ready(menu,log)).filter(Boolean);
    for (const prior of history) {
      if (!data.best || points(menu,prior) >= points(menu,ready(menu,data.best))) data.best = prior.log;
    }
    if (data.progress && !restore(menu,data.progress,data.slots)) toast('这段排法读不出来，已保留可用的小票。');
    return data;
  }

  function persist() {
    if (conflict || locked() || setup()) return;
    const latest = load(key(),{});
    if (baseline !== JSON.stringify(latest)) {
      conflict = true;
      pop(ready(menu,latest?.progress) ? '另一页已经收摊' : '另一页改过排法',
        `<p>这份排法只留在本页。</p><button class="dn-primary" data-do="reload">读取另一页</button>
          <button class="dn-more" data-close>留在本页</button>`);
      return;
    }
    record = {...record, version:rulesVersion, progress:run.log, slots, selected, started:true};
    save(key(),record);
    baseline = JSON.stringify(record);
  }

  async function selectMenu(id, opening, initial = false) {
    const target = menuFor(id);
    if (!target) return;
    if (!initial && (!!target.night !== !!menu.night || portraits.size < 3)) {
      switching = true;
      area.inert = true;
      area.setAttribute('aria-busy','true');
      portraits = await prepare(!!target.night);
      area.inert = false;
      area.removeAttribute('aria-busy');
      switching = false;
    }
    menu = target;
    record = readRecord();
    slots = Array.isArray(record.slots) ? record.slots.slice(0,menu.beats) : [];
    run = setup() ? empty() : restore(menu,record.progress,slots) || empty();
    selected = offer(menu,run).includes(record.selected) && !setup() ? record.selected : null;
    if (setup()) {
      const old = load('host.'+id);
      const slot = ['last','first','best'].includes(old?.slot) && ready(menu,record[old.slot]) ? old.slot : 'last';
      draft = { title:typeof old?.title === 'string' ? old.title.slice(0,16) : '',
        note:typeof old?.note === 'string' ? old.note.slice(0,50) : '', slot };
    } else if (locked()) {
      run = letter.owner ? host() : other();
      if (!run || letter.response && !other() || letter.reply && !host()) {
        throw Object.assign(new Error('这张小票读不出来，请检查原来的邀请。'),{status:400});
      }
      selected = null;
    } else if (opening && !opened(menu,record)) {
      slots = [];
      remember(opening);
    } else if (!setup() && run.log.length === menu.beats && record.progress?.length !== menu.beats) remember(run);
    live.textContent = '';
    syncLocation();
    render();
  }

  function remember(state) {
    run = state;
    selected = null;
    if (state.log.length === menu.beats && !challenged) {
      const previous = ready(menu,record.last);
      const best = ready(menu,record.best);
      if (previous && !same(previous,state)) record.previous = previous.log;
      if (!best || points(menu,best) <= points(menu,state)) record.best = state.log;
      record.first ??= state.log;
      record.last = state.log;
    }
    persist();
  }


  function submit(id, slot) {
    if (locked() || sending || switching || setup() || dialog.open) return;
    const turn = run.log.length;
    if (slot != null && run.pots[slot]?.end > turn) return;
    const next = advance(menu,run,id,slot);
    if (!next || automatic(id)) return;
    const groups = arrivals(next,turn);
    const origins = new Map(next.pots.map((pot,i) => [pot?.id, i]));
    const source = area.querySelector(`.dn-choice[data-id="${id}"] svg`)?.getBoundingClientRect();
    const stoves = [...area.querySelectorAll('.dn-stove')].map(el => el.getBoundingClientRect());
    slots = slots.slice(0,turn);
    slots[turn] = origins.get(id) ?? null;
    remember(next);
    live.textContent = [id === 'wait' ? '等了一分钟' : name(id) + '已下锅', ...groups.map(({beat,items}) =>
      items.length ? `第${beat}分钟${items.map(name).join('、')}${items.length > 1 ? '同时' : ''}上桌` :
        automatic(run.log[beat-1]) ? '自动'+name(run.log[beat-1]) : '')].filter(Boolean).join('，');
    render();
    if (document.hidden || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const brew = source && area.querySelector(`.dn-hob[data-id="${origins.get(id)}"].dn-active .dn-brew`);
    if (brew && next.served[id] > next.log.length) {
      const pot = brew.parentElement.getBoundingClientRect();
      const dx = source.left + source.width/2 - pot.left - pot.width/2;
      const dy = source.top + source.height/2 - pot.top - pot.height*.14;
      brew.animate([
        {transform:`translate(${dx}px,${dy}px)`},
        {transform:'translateY(-20%) scale(1.22)',offset:.7},
        {transform:'none'}
      ],{duration:330,easing:'cubic-bezier(.2,.75,.35,1)'});
    }
    groups.forEach(({beat,items},i) => {
      const delay = i*455;
      area.querySelectorAll('.dn-beats>* , .dn-route:first-child .dn-track>*')[beat-1]?.animate(
        [{transform:'scale(.86)',opacity:.4},{transform:'none',opacity:1}],{duration:220,delay,fill:'backwards'});
      for (const item of items) {
        const badge = area.querySelector(`.dn-plate [data-dish="${item}"]`);
        const from = stoves[origins.get(item)];
        if (!badge || !from) continue;
        const to = badge.getBoundingClientRect();
        const x = from.x - to.x + (from.width - to.width)/2;
        const y = from.y - to.y + (from.height - to.height)/2;
        badge.classList.add('dn-delivered');
        const check = badge.querySelector('.dn-check');
        check?.animate([{transform:'scale(0)'},{transform:'scale(1.2)',offset:.72},{transform:'none'}],
          {duration:170,delay:delay+345,fill:'backwards'});
        badge.animate([
          {transform:`translate(${x}px,${y}px) scale(1.08)`,opacity:.75},
          {transform:`translate(${x*.36}px,${Math.min(-18,y*.12-30)}px) scale(1.54)`,offset:.55,opacity:1},
          {transform:`translateY(3px) scale(1.1,.9)`,offset:.87},
          {transform:'none'}
        ],{duration:440,delay,easing:'cubic-bezier(.2,.6,.4,1)',fill:'backwards'});
        const order = badge.closest('.dn-order');
        const final = Math.max(...itemsFor(menu.orders[+order.dataset.id],run).map(k => run.served[k] || Infinity));
        if (beat === final && !order.classList.contains('dn-new')) {
          order.style.setProperty('--land',(delay+365)+'ms');
          order.classList.add('dn-new');
        }
      }
    });
  }

  function back(index) {
    if (locked() || index < 0 || index >= run.log.length || automatic(run.log[index])) return;
    const past = replay(menu,run.log.slice(0,index),slots);
    if (!past) return;
    slots = slots.slice(0,index);
    live.textContent = '已回到第'+(index+1)+'分钟';
    remember(past);
    render();
  }

  function orderTicket(order,i,ended) {
    const items = itemsFor(order,run,selected);
    const served = items.every(id => run.served[id] <= run.log.length);
    const late = order.due <= run.log.length && !served;
    const score = grade(order,run);
    const remaining = order.due - run.log.length;
    const exact = order.on - run.log.length;
    const breakfast = menu.beats === 3;
    const cooking = !served && items.every(id => run.served[id]);
    const waiting = order.on ? exact > 1 ? order.on === 3 ? '留到最后' : '第2分钟吃' :
      exact === 1 ? '现在就想吃' : '我跑完啦' :
      order.early === order.due ? remaining > 1 ? '收摊前就好' : '到我了吧？' :
      order.early ? order.early - run.log.length > 1 ? '想早点吃' :
        order.early > run.log.length ? '现在最好' : '快一点呀' : benefit(order);
    const due = late ? '等太久了' : cooking ? '等出锅' : breakfast ? name(items[0]) : `能等${remaining}分钟`;
    const hint = ended || served ? tableTalk(order,run,i) : late ? '还没送齐' :
      cooking ? name(items[0])+'好香！' : waiting;
    const pair = served && items.length === 2;
    const together = pair && run.served[items[0]] === run.served[items[1]];
    const badges = items.map(id => {
      const delivered = run.served[id] <= run.log.length;
      const cooking = !ended && !delivered && run.served[id];
      const mark = pair && !together ? `<small class="dn-check">${run.served[id] === Math.min(...items.map(key=>run.served[key])) ? '先' : '后'}</small>` : icon('check');
      return `<span data-dish="${id}" class="${delivered ? 'dn-on-table' : cooking ? 'dn-on-fire' : ''}">
        ${dish(id)}${delivered ? mark : cooking ? icon('wait') : ''}</span>`;
    }).join('');
    return `<button class="dn-order ${!ended && !served && remaining <= 1?'dn-urgent':''} ${items.includes(selected)?'dn-focus':''} ${late?'dn-late':''} ${served && score===2?'dn-happy':''}"
      data-do="request" data-id="${i}" aria-label="${guests[i].name}，${items.map(name).join('配')}，${request(order)}，${hint}，查看点单">
      <span class="dn-guest" data-name="${guests[i].short}">${portrait(i)}<small>${guests[i].short}</small></span>
      <span class="dn-slip">
        <span class="dn-plate ${together?'dn-together':''}">${badges}</span>
        <span class="dn-due">${ended || served ? stars(score) : due}</span>
        <span class="dn-favor">${hint}</span>
      </span></button>`;
  }

  function forecast(id) {
    const time = recipes[id].time;
    const order = menu.orders.find(o => itemsFor(o,run,id).includes(id));
    const late = run.log.length + time - order.due;
    return late > 0 ? `会晚${late}分钟` : `${time}分钟出锅`;
  }

  function pots() {
    const free = run.pots.findIndex(p => !p || p.end <= run.log.length);
    return `<div class="dn-pots">${utensils}${run.pots.map((pot,i) => {
      const busy = pot && pot.end > run.log.length;
      const canCook = !busy && selected && selected !== 'wait';
      const preview = free === i && canCook;
      const id = busy ? pot.id : preview && selected;
      const label = busy ? `${name(id)}，还要${pot.end-run.log.length}分钟` : canCook ? '开锅做' + name(selected) : '空锅';
      return `<button class="dn-hob ${busy?'dn-active':preview?'dn-preview':''}" data-do="pot" data-id="${i}" ${canCook?'':'disabled'} aria-label="${label}">
        <span class="dn-stove">${pan(i)}
          ${id ? `<span class="dn-brew">${dish(id)}</span>` : ''}
          ${busy ? `<i></i><i></i><i></i><strong>还要${pot.end-run.log.length}分钟</strong>` :
            preview ? `<strong>${forecast(id)}</strong>` : ''}
        </span></button>`;
    }).join('')}${pantry}</div>`;
  }

  function scene(ended) {
    const dusk = menu.night || menu.wave && run.log.length >= menu.wave - 1;
    return `<div class="dn-scene ${ended?'dn-closed':''} ${dusk?'dn-night':''}">
      <div class="dn-tables">${cafe}${menu.orders.map((o,i) => orderTicket(o,i,ended)).join('')}</div>
      ${ended || setup() ? '' : pots()}
      ${ended && menu.daily && !challenged ? shiftCard().html : ''}
    </div>`;
  }

  function callout(list,order,finish) {
    if (order) {
      const who = guests[menu.orders.indexOf(order)].short;
      if (finish > order.due) return who+'等不及了';
      if (order.on && finish !== order.on) return finish < order.on ? '小栗帽还没跑完' : '小栗帽跑完了';
      if (order.pair) {
        const other = itemsFor(order,run,selected).find(id => id !== selected);
        const arrival = run.served[other];
        if (arrival) {
          if (arrival === finish) return '两样一起上桌';
          return name(arrival < finish ? other : selected)+'先上桌';
        }
        return who+'要'+benefit(order);
      }
      return !order.early || finish <= order.early ? who+'会给两星！' : who+'要多等一会儿';
    }
    if (selected === 'wait') {
      const ready = run.pots.find(p => p?.end === run.log.length + 1);
      return ready ? name(ready.id)+'就要好啦' : '先不开新菜';
    }
    if (list.length === 1) return '食材还没到';
    if (menu.orders.some(o => o.alternative) && !run.served.fried && !run.served.curry)
      return run.log.length < 3 ? '第4分钟可改炒饭' : '咖喱炒饭二选一';
    if (!run.log.length) return '开一锅过1分钟';
    const hot = run.pots.find(p => p?.end > run.log.length);
    if (hot) return name(hot.id)+'在煮，还能开一锅';
    const last = arrivals(run).findLast(entry => entry.items.length);
    if (last?.beat === run.log.length) return last.items.map(name).join('和')+'上桌了';
    return '下一道做什么？';
  }

  function controls() {
    const turn = run.log.length + 1;
    const list = offer(menu,run);
    const finish = selected && selected !== 'wait' ? turn + recipes[selected].time - 1 : 0;
    const order = menu.orders.find(o => itemsFor(o,run,selected).includes(selected));
    const late = finish && finish > order.due;
    const preview = selected && advance(menu,run,selected);
    const action = !selected ? list.length === 1 ? '点左边等食材' : '点菜或拖进锅里' :
      selected === 'wait' ? turn === menu.beats ? '等到收摊' : '等1分钟再做' :
      late ? `晚${finish-order.due}分钟，仍开锅` : `给${guests[menu.orders.indexOf(order)].short}${cook[selected]}`;
    return `<section class="dn-pad dn-play" aria-label="今日菜单">
      <div class="dn-tick"><h2>还剩<em>${menu.beats-run.log.length}</em>分钟</h2>
      <span>${callout(list,order,finish)}</span>
      <button class="dn-undo" data-do="undo" aria-label="撤回" ${run.log.length ? '' : 'disabled'}>${icon('back')}撤回</button></div>
      <div class="dn-beats" style="--steps:${menu.beats}">${Array.from({length:menu.beats}, (_,i) => {
        const id = run.log[i];
        if (id && !automatic(id)) return `<button class="dn-past" data-do="rewind" data-id="${i}"
          aria-label="撤回到第${i+1}分钟，重做${name(id)}">${dish(id)}</button>`;
        const here = turn === i+1;
        const target = finish === i+1;
        const group = target ? Object.keys(preview.served).filter(key => preview.served[key] === finish) : [];
        const label = id ? name(id) : group.length ? group.map(name).join('和')+'上桌' : '';
        const tick = id ? dish(id) : target ? group.map(dish).join('') :
          here ? selected === 'wait' ? icon('wait') : selected ? '开锅' : '现在' : '';
        return `<span class="${here?'dn-here':id?'dn-past':''} ${target?'dn-target':''}" aria-label="第${i+1}分钟${label}">
          ${tick || (i+1)+'分'}
        </span>`;
      }).join('')}</div>
      <div class="dn-food" data-count="${menu.dishes.length}">
        ${menu.dishes.map(id => {
          const done = run.served[id] <= run.log.length;
          const lock = menu.unlock?.[id] > turn;
          const tip = done ? '已送达' : run.served[id] ? '烹饪中' :
            menu.orders.some(o => o.alternative === id && run.served[o.items[0]]) ? '已替换' :
            lock ? (menu.unlock[id]-turn)+'分后' : !list.includes(id) ? '已替换' : recipes[id].time+'分钟';
          return `<button class="dn-choice" data-do="choose" data-id="${id}" aria-pressed="${selected === id}" ${list.includes(id)?'':'disabled'}>
            ${dish(id)}<span>${name(id)}</span><small>${tip}</small></button>`;
        }).join('')}
      </div>
      <div class="dn-commit">
        <button class="dn-waiting" data-do="choose" data-id="wait" aria-pressed="${selected === 'wait'}">${icon('wait')}等1分钟</button>
        <button class="dn-primary" data-do="start" ${selected ? '' : 'disabled'}>${action}</button>
      </div></section>`;
  }

  function nextId(card) {
    if (menu.night) return card?.missing ?? 0;
    if (menu.daily) return menu.level % 2 ? dailyIds(menu.daily)[2] : menu.daily + 1;
    if (menu.level >= breakfast) return menu.level % 2;
    return menu.level + 2 >= breakfast ? todayId() : menu.level + 2;
  }

  function shiftCard() {
    const names = ['午市','换单','夜宵'];
    const stamps = dailyIds(menu.daily).map((id,i) => {
      const level = menuFor(id);
      const best = ready(level,load('lunch.' + id,{})?.best);
      const full = best && points(level,best) === optimum(level).stars;
      const stamp = full ? icon('star') : best ? icon('check') : dish(level.orders[2].items[0]);
      const perfect = full && points(level,best) === 6;
      const status = perfect ? '满星' : full ? '最佳出餐' : best ? '已收摊' : '未完成';
      return { id, full, perfect, button:`<button data-do="shift" data-id="${id}" aria-label="${names[i]}，${status}"
          class="${full ? 'dn-full' : ''}" ${menu.level === id ? 'disabled' : ''}>
          ${stamp}${names[i]}</button>` };
    });
    return { complete:stamps.every(s => s.full), perfect:stamps.every(s => s.perfect), missing:stamps.find(s => !s.full && s.id !== menu.level)?.id,
      html:`<div class="dn-stamps">${stamps.map(s => s.button).join('')}</div>` };
  }

  function retryTip(change) {
    if (menu.beats === 3 && run.served.rice && run.served.rice !== menu.orders[2].on) {
      return `饭团只要一分钟。小栗帽想第${menu.orders[2].on}分钟吃，那一分钟再开锅就好。`;
    }
    const correct = optimum(menu).routes.find(route => route.every((id,i) => i >= change || id === run.log[i]));
    const step = correct[change];
    if (step === 'wait') {
      const next = correct[change+1];
      return `第${change+1}分钟先等等，留到下一分钟再做${name(next)}。`;
    }
    const order = menu.orders.find(o => o.items.includes(step) || o.alternative === step);
    const who = guests[menu.orders.indexOf(order)].short;
    const time = recipes[step].time;
    if (time > 1) return `${who}的${name(step)}要煮${time}分钟，第${change+1}分钟下锅就能在第${change+time}分钟送到。`;
    return order.pair === 'same' ? `${who}想两样一起吃，试试第${change+1}分钟做${name(step)}。`
      : `第${change+1}分钟先给${who}做${name(step)}，留出空锅接下一单。`;
  }


  function receipt() {
    const score = points(menu,run);
    const max = optimum(menu).stars;
    const win = max === score;
    const change = win ? -1 : rewind(menu,run);
    const card = !challenged && menu.daily ? shiftCard() : null;
    const next = menuFor(nextId(card));
    const resume = opened(next,load('lunch.' + next.level));
    const keep = !resume && card && menu.level === menu.daily && win ? carry(next,run.log).log.length : 0;
    const compared = challenged ? (letter.owner ? other() : locked() && host()) : ready(menu,record.previous);
    const diff = compared ? run.log.findIndex((id,i) => id !== compared.log[i]) : -1;
    const feedback = challenged && letter.owner && !compared ? '还没收到小票。' :
      compared && (challenged || win) ? compare(menu,run,compared,diff,challenged) :
      !win ? reason(menu,run) : card?.complete ? '小栗帽把三张小票叠好。「明天，还坐这个位子。」'
        : !challenged && menu.level === menu.daily ? next.change : replyText(menu.orders[2],run,2,menu.night);
    const headline = !win ? '出餐小票' : card?.complete ? (card.perfect ? '三餐满星' : '三餐最佳') :
      score === 6 ? '满星收摊' : '这单最佳';
    const nextLabel = resume ? '继续'+next.title : keep ? `沿用前${keep}分钟，接换单` : '接单'+next.title;
    const swap = win && !challenged && !pendingHost && !menu.daily && !(menu.level % 2) && menuFor(menu.level+1);
    const twist = swap && swap.orders.findIndex((o,i) => o.pair !== menu.orders[i].pair || o.on !== menu.orders[i].on);
    const revisit = change > 0 ? `从第${change+1}分钟重做` : '再来一局';
    return `<section class="dn-pad dn-receipt">
      <div class="dn-tick"><h2>${headline}</h2><strong>${icon('star')}${score}/${max}</strong>
        <button class="dn-more" data-do="explain">明细${icon('expand')}</button></div>
      <div class="dn-scores">${track(menu,run,compared?diff:change,compared?'我的':'',!locked())}
        ${compared ? track(menu,compared,diff,challenged?'朋友':'上一种排法') : ''}
      </div>
      <div class="dn-comment"><p>${feedback}</p>
        ${compared && win ? `<p class="dn-hint">${difference(menu,run,compared,challenged)}</p>` : ''}
      </div>
      <div class="dn-actions">
        ${challenged && !locked() ? `<button class="dn-primary" data-do="reply">交卷，看看两张小票</button>
            <button data-do="${win?'again':'fix'}">${revisit}</button>` :
          challenged ? `<button class="dn-primary" data-do="remix">换个口味再出题</button>
            <button data-do="practice">自己再试</button>` :
          `${pendingHost ? '' : win ? `<button class="dn-primary" data-do="next" data-id="${next.level}">${nextLabel}</button>` : ''}
            ${!win ? `<button class="${pendingHost?'':'dn-primary'}" data-do="fix">${revisit}</button>` : ''}
            ${swap ? `<button data-do="switchOrder">${guests[twist].short}想${swap.orders[twist].on ? '早点吃' : swap.orders[twist].pair === 'same' ? '一起吃' : '分开吃'}</button>` :
              (win || change > 0) ? '<button data-do="again">再来一局</button>' : ''}
            ${!win && card && !pendingHost ? `<button data-do="next" data-id="${next.level}">下一餐</button>` : ''}
            <button data-do="send" class="${pendingHost?'dn-primary':''}">${icon('share')}${pendingHost?'用这张小票出题':'考考朋友'}</button>`}
      </div>
    </section>`;
  }

  function friend() {
    const choices = [['last','最近一局'],['best','最高分'],['first','第一次']]
      .map(([id,label]) => [id,label,ready(menu,record[id])])
      .filter(([, ,r],i,all) => r && all.findIndex(([, ,p]) => p && same(p,r)) === i);
    if (!choices.some(([id]) => id === draft.slot)) draft.slot = choices[0]?.[0] || 'last';
    const last = ready(menu,record[draft.slot]);
    return `<section class="dn-pad dn-invite">
      <button class="dn-alt" data-do="variant">${icon('book')}
        <span>改点单<small>${esc(menuFor(menu.level ^ 1).change)}</small></span>${icon('forward')}</button>
      ${last ? `<label class="dn-slot">送出哪张小票<select name="run">${choices.map(([id,label,r]) =>
        `<option value="${id}" ${draft.slot===id?'selected':''}>${label}${points(menu,r)}/${optimum(menu).stars}星</option>`).join('')}</select></label>
        <div id="dn-old">${track(menu,last)}</div>
        <label>菜单名称<input name="title" maxlength="16" value="${esc(draft.title)}" placeholder="${menu.title}" enterkeyhint="done"></label>
        <label>给朋友留言<input name="note" maxlength="50" value="${esc(draft.note)}" placeholder="写给朋友的话（选填）" enterkeyhint="done"></label>
        <p>朋友先独立做一遍，交卷后再对小票。</p>
        <button class="dn-primary" data-do="publish">生成邀请${icon('share')}</button>
        <button class="dn-primary dn-finish">完成</button>` :
        `<div class="dn-guide">${menu.beats}分钟，最高${optimum(menu).stars}星。<br>你先做一遍，再请朋友接同一单。</div>
          <button class="dn-primary" data-do="practice">${opened(menu,record)?'继续这张菜单':'先做一张小票'}</button>`}
    </section>`;
  }

  function render() {
    const ended = run.log.length === menu.beats && !setup();
    const active = document.activeElement;
    const keyboard = area.contains(active) && active.matches(':focus-visible');
    const table = `<header class="dn-top">
      ${modeButton}
      <button class="dn-switch" data-do="${challenged?'letter':'menu'}">${icon('book')}${menu.title}${icon('expand')}</button>
      ${challenged ? `<button data-do="letter">${letter.owner?'我的挑战':'好友留言'}</button>` : ''}
      ${!challenged && !menu.stamp ? `<button class="dn-special" data-do="special">日替定食</button>` : ''}
      ${menu.stamp ? `<span class="dn-date">${menu.stamp}</span>` : ''}
      <button class="dn-rules" data-do="rules">${icon('info')}玩法</button></header>`;
    area.innerHTML = `${table}
      <div class="dn-board ${ended?'dn-results':''} ${setup()?'dn-making':''}">
        ${scene(ended)}${setup() ? friend() : ended ? receipt() : controls()}
      </div>`;
    if (keyboard) {
      const next = Array.from(area.querySelectorAll('button:not(:disabled)')).find(el =>
        el.dataset.do === active.dataset.do && el.dataset.id === active.dataset.id);
      (next || area.querySelector('.dn-pad button:not(:disabled)'))?.focus({preventScroll:true});
    }
  }

  function readLetter() {
    const intro = [pub.title,pub.note].filter(Boolean).map(text => '<p>'+esc(text)+'</p>').join('');
    pop(letter.owner ? '我的挑战' : '好友挑战',`${intro}
      <p>${menu.stamp||''}${menu.title}，两口锅，${menu.beats}分钟，最高${optimum(menu).stars}星。</p>
      ${menu.orders.map((order,i) => `<p>${guests[i].short}想吃${order.items.map(name).join('配')}。<br>${request(order)}。</p>`).join('')}
      <button class="dn-primary" data-close>${locked()?'看看小票':run.log.length?'继续':'接单'}</button>`);
  }

  function rules() {
    pop('午市挑战', `<ol>
      <li>每分钟能开一道菜。想多久都行，只有开锅或等待才走时间。</li>
      <li>点菜看谁能吃上，再点锅开火。也能直接把菜拖进空锅。</li>
      ${menu.orders.some(o => o.alternative) ? '<li>第4分钟起可改炒饭，开锅后就定了。</li>' : ''}
      ${menu.wave ? '<li>第5分钟进入夜场，红茶和饭团开始供应。</li>' : ''}
      <li>两口锅一起煮，熟了就上桌。双锅都忙时自动等到出锅。点做过的菜能倒回去。</li>
      <li>按时送齐得1星，合客人心意再加1星。超时没有星。</li>
      <li>这张菜单最高能拿<b>${optimum(menu).stars}星</b>。点客人的订单，可以查看她的偏好。${challenged ? '提交第一张小票后才揭晓朋友的安排。' : '点菜单名可以换关。'}</li>
    </ol><button class="dn-primary" data-close>知道了</button>`);
  }

  function details(i) {
    const o = menu.orders[i];
    const ended = run.log.length === menu.beats;
    const compared = challenged ? (letter.owner ? other() : locked() && host()) : ready(menu,record.previous);
    const line = order => itemsFor(order,run,selected).map(id => {
      const done = run.served[id];
      const when = done ? (done > menu.beats ? `第${done}分钟才好，已经收摊` : `第${done}分钟${done>run.log.length?'出锅':'上桌'}`) :
        (menu.unlock?.[id] > run.log.length+1 && !ended ? '第'+menu.unlock[id]+'分钟开放' : '还没开锅');
      return `<div class="dn-line">${dish(id)}${recipes[id].full}（${recipes[id].time}分钟）<small>${when}</small></div>`;
    }).join('');
    const orderText = (order,j) => `<p>${request(order)}。${order.alternative?'第4分钟起可改炒饭，开锅后就定了。':''}</p>${line(order)}
      ${ended ? `<p>「${replyText(order,run,j,menu.night)}」</p>` : ''}
      ${ended && compared ? `<p>${challenged?'朋友':'上一种排法'}得${grade(order,compared)}星，${timing(order,compared)}。</p>` : ''}`;
    if (o) {
      const available = setup() || ended ? [] : offer(menu,run).filter(id => o.items.includes(id) || o.alternative === id);
      pop(guests[i].name+'的订单', `${orderText(o,i)}
        ${available.length ? available.map(id => `<button class="dn-primary" data-do="prepare" data-id="${id}">给${guests[i].short}${cook[id]}</button>`).join('') : '<button class="dn-primary" data-close>记住了</button>'}`);
    } else {
      const change = points(menu,run) < optimum(menu).stars ? rewind(menu,run) : -1;
      pop('出餐明细', (change >= 0 ? '<p>'+retryTip(change)+'</p>' : '') + beatReview(run,compared,challenged) +
        menu.orders.map((order,j) => `<h3>${guests[j].name}${stars(grade(order,run))}</h3>${orderText(order,j)}`).join(''));
    }
  }

  function chooseMenu() {
    const today = todayId();
    const daily = dailyIds(today).map(menuFor);
    if (menu.daily && menu.daily !== today) daily.unshift(...dailyIds(menu.daily).map(menuFor));
    pop('今天做哪一桌？', `<div class="dn-list">${[...daily,...levels.slice(breakfast),...levels.slice(0,breakfast)].map(level => {
      const past = load('lunch.'+level.level,{});
      const best = supportsRules(past?.version) && ready(level,past?.best);
      return `<button data-do="level" data-id="${level.level}" aria-pressed="${menu.level === level.level}">
        <span>${level.title}<small>${level.stamp && level.level%2 ? level.stamp : ''}${level.note}</small></span>
        <b>${opened(level,past)?'继续':best ? icon('star') + points(level,best) + '/' + optimum(level).stars : level.beats+'分钟'}</b>
      </button>`;
    }).join('')}</div>`);
  }

  async function send() {
    const final = ready(menu,record[draft.slot]);
    if (!final) return;
    const note = draft.note.trim();
    const title = draft.title.trim();
    await publish({
      mode:'friend', title:'小栗帽食堂《'+(title || menu.title)+'》'+(menu.stamp || ''),
      publicData:{version:rulesVersion,level:menu.level,note,title}, secret:{log:final.log}
    }, '两口锅，三位客人。这张菜单你会怎么排？');
  }

  async function click(action,id) {
    switch (action) {
      case 'request': return details(+id);
      case 'letter': return readLetter();
      case 'explain': return details();
      case 'rules': return rules();
      case 'menu': return chooseMenu();
      case 'special': return selectMenu(todayId());
      case 'reload': dialog.close(); return selectMenu(menu.level);
      case 'level': dialog.close(); return selectMenu(+id);
      case 'prepare':
        dialog.close();
        if (offer(menu,run).includes(id)) { selected = id; persist(); render(); }
        break;
      case 'choose':
        if (!offer(menu,run).includes(id)) break;
        if (selected === id) submit(id);
        else { selected = id; persist(); render(); }
        break;
      case 'rewind': back(+id); break;
      case 'pot': submit(selected,+id); break;
      case 'start': submit(selected); break;
      case 'undo': back(run.log.findLastIndex(x => !automatic(x))); break;
      case 'again': back(0); break;
      case 'fix': back(rewind(menu,run)); break;
      case 'shift': return selectMenu(+id);
      case 'next': {
        const keep = menu.level === menu.daily && points(menu,run) === optimum(menu).stars;
        return selectMenu(+id,keep ? carry(menuFor(+id),run.log) : empty());
      }
      case 'switchOrder': {
        const variant = menuFor(menu.level ^ 1);
        return selectMenu(variant.level,carry(variant,run.log));
      }
      case 'variant': return selectMenu(menu.level ^ 1);
      case 'remix': go('diner','friend',{menu:menu.level ^ 1}); break;
      case 'practice':
        if (challenged) return go('diner','lunch',{menu:menu.level});
        mode = 'lunch';
        pendingHost = true;
        return selectMenu(menu.level);
      case 'send':
        mode = 'friend';
        pendingHost = false;
        draft = {slot:'last',title:'',note:''};
        syncLocation();
        run = empty();
        render();
        break;
      case 'publish': return send();
      case 'reply': {
        const submitted = run;
        await reply({log:submitted.log});
        if (!area.isConnected) return;
        letter = invite.current;
        const answer = other();
        if (!answer || !host()) return location.reload();
        run = answer;
        if (!same(submitted,answer)) toast('已采用先交的那张小票');
        render();
        break;
      }
    }
  }

  holdDish(area,{
    selector:'.dn-food .dn-choice:enabled',target:'.dn-hob:not(.dn-active)',forecast,
    current:() => !sending && !switching && !dialog.open && !locked() && run,
    drop:(id,pot) => submit(id,+pot.dataset.id)
  });
  area.oninput = e => {
    if (sending || !setup() || !['title','note'].includes(e.target.name)) return;
    draft[e.target.name] = e.target.value;
    save('host.'+menu.level,draft);
  };
  area.onchange = e => {
    if (e.target.name === 'run' && setup() && !sending) {
      const past = ready(menu,record[e.target.value]);
      if (!past) return;
      draft.slot = e.target.value;
      save('host.'+menu.level,draft);
      area.querySelector('#dn-old').innerHTML = track(menu,past);
    }
  };
  root.addEventListener('click', async e => {
    const button = e.target.closest('button[data-do]');
    if (!button || button.disabled || sending || switching) return;
    const {do:action,id} = button.dataset;
    sending = action === 'publish' || action === 'reply';
    const label = button.innerHTML;
    if (sending) {
      area.inert = true;
      button.textContent = action === 'publish' ? '正在生成邀请…' : '正在核对小票…';
    }
    try { await click(action,id); }
    catch (err) {
      if (!area.isConnected) return;
      if (challenged && err.status === 404) return location.reload();
      if (action === 'reply' && letter?.reply) return location.reload();
      toast(err.status ? err.message : '这次没能确认，请再试一次。');
    }
    finally {
      if (sending && button.isConnected) button.innerHTML = label;
      sending = false;
      area.inert = false;
    }
  });
  ctx.back?.(() => {
    if (stopEditing()) return true;
    if (!pendingHost || dialog.open || sending || switching) return false;
    mode = 'friend';
    pendingHost = false;
    selectMenu(menu.level);
    return true;
  });
  await selectMenu(menu.level,null,true);
  if (challenged && !locked() && !run.log.length) readLetter();
}
