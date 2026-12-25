import { levels, recipes, guests, menuFor, todayId, empty, itemsFor, offer, replay, advance, grade, points, optimum, rewind } from './diner-rules.js';
import { dish, icon, paints, cafe, pan, utensils, pantry } from './diner-icons.js';
import { kitchen } from './diner-kitchen.js';

const modes = { lunch: '午市挑战', kitchen: '放学后小厨房', friend: '好友开店' };
const name = id => recipes[id].name;
const benefit = order => order.early ? `第 ${order.early} 拍送到` :
  ({ same: '一起上桌', apart: '分开上桌', first: '先吃饭团' })[order.pair];

function stars(n) {
  return `<span class="dn-stars" aria-label="${n} 颗星">${[1,2].map(i =>
    `<i class="${i <= n ? 'dn-lit' : ''}">${icon('star')}</i>`).join('')}</span>`;
}

function ready(menu, log) {
  return log?.length === menu.beats ? replay(menu, log) : null;
}

function replyText(order, state, i) {
  const score = grade(order, state);
  const items = itemsFor(order,state);
  if (!score) {
    const lost = items.find(id => !state.served[id]);
    return lost ? name(lost) + '还没开锅。' : '来晚了，留给我打包吧。';
  }
  if (score === 2) return [
    order.early ? '赶上了！甜点的时间刚刚好。' : '这才是我期待的下午茶。',
    order.early ? '热乎乎的……真好呀。' : '连吐司的边都香香的。',
    order.pair === 'same' ? '一起上桌的两样，都很好吃。' : '一份接着一份，太好了。'
  ][i];
  if (order.early) return `第 ${state.served[order.items[0]]} 拍收到，下次能早一点吗？`;
  return items.map(id => `${name(id)}第 ${state.served[id]} 拍`).join('，') + '。';
}

function track(menu, state, diff = -1) {
  return `<div class="dn-track" style="--steps:${menu.beats}">${state.log.map((id,i) =>
    `<span class="${i === diff ? 'dn-at' : ''}" aria-label="第 ${i+1} 拍 ${name(id)}">${dish(id)}<small>${name(id)}</small></span>`
  ).join('')}</div>`;
}

export default function mount(ctx) {
  const { root, esc, save, load, share, toast, invite, go } = ctx;
  const mode = Object.hasOwn(modes, ctx.mode) ? ctx.mode : 'lunch';
  let letter = invite.current;
  const pub = letter?.publicData;
  const challenged = letter && mode === 'friend';
  const last = load('level',0);
  const chosen = Number(ctx.params.get('menu') ?? (menuFor(last)?.stamp ? todayId() : last));
  if (challenged && !menuFor(pub?.level)) throw new Error('这张菜单已失效');
  let menu = menuFor(challenged ? pub.level : chosen) || levels[0];
  let run, record, selected, newDishes = [], dialog, sending = false;
  const dayMode = mode === 'lunch' || challenged;
  const art = i => esc(ctx.characters.find(c => c.id === guests[i].id)?.art ||
    '/media/characters/illustrations/' + guests[i].id + '.png');
  const avatar = i => esc(ctx.characters.find(c => c.id === guests[i].id)?.avatar ||
    '/media/characters/avatars/' + guests[i].id + '.png');
  const key = () => challenged ? 'match.' + letter.id : 'lunch.' + menu.level;
  const read = () => load(key(), {});
  const host = () => ready(menu, letter?.secret?.log);
  const other = () => ready(menu, (letter?.owner ? letter.response : letter?.reply)?.log);
  const shareable = () => ready(menu, record.last);
  const setup = () => mode === 'friend' && !challenged;
  const stage = () => cafe;

  root.innerHTML = `<div class="dn-wrap">${paints}
    <nav class="dn-nav" aria-label="食堂模式">${Object.entries(modes).map(([id,label]) =>
      `<a href="/zh-Hans/games/diner?mode=${id}" ${mode === id ? 'aria-current="page"' : ''}>${label}</a>`
    ).join('')}</nav>
    <div class="dn-content"></div>
    <dialog class="dn-pop"></dialog>
    <span class="dn-sr" role="status"></span>
  </div>`;
  const area = root.querySelector('.dn-content');
  const live = root.querySelector('.dn-sr');
  dialog = root.querySelector('.dn-pop');
  dialog.onclick = e => { if (e.target === dialog || e.target.closest('[data-close]')) dialog.close(); };

  function pop(title, text) {
    dialog.innerHTML = `<article><header><h2>${title}</h2>
      <button data-close aria-label="关闭">${icon('close')}</button></header>${text}</article>`;
    dialog.showModal();
  }

  async function publish(options, text) {
    const url = await invite.create(options);
    await share({title: options.title, text, url});
  }

  if (mode === 'kitchen') {
    kitchen(ctx, { area, stage, art, avatar, publish, pop });
    return;
  }

  function selectMenu(id) {
    menu = menuFor(id);
    if (!challenged) {
      save('level',id);
      const url = new URL(location.href);
      if (url.searchParams.has('menu')) {
        url.searchParams.set('menu',id);
        history.replaceState(history.state,'',url);
      }
    }
    record = read();
    run = setup() ? empty() : replay(menu, record.progress) || empty();
    if (challenged) {
      if (letter.owner) run = host() || empty();
      else if (letter.reply) run = other() || empty();
    }
    selected = null;
    newDishes = [];
    live.textContent = '';
    render();
  }

  function remember(state) {
    run = state;
    selected = null;
    record.progress = state.log;
    if (state.log.length === menu.beats && !challenged) {
      const previous = ready(menu,record.last);
      const best = ready(menu,record.best);
      if (previous && previous.log.join() !== state.log.join()) record.previous = previous.log;
      if (!best || points(menu,best) <= points(menu,state)) record.best = state.log;
      if (!record.first) record.first = state.log;
      record.last = state.log;
    }
    save(key(),record);
  }

  function submit(id) {
    const next = advance(menu,run,id);
    if (!next) return;
    const origins = new Map(run.pots.map((pot,i) => [pot?.id, i]));
    origins.set(id, run.pots.findIndex(p => !p || p.end <= run.log.length));
    const stoves = [...area.querySelectorAll('.dn-stove')].map(el => el.getBoundingClientRect());
    newDishes = menu.dishes.filter(key => next.served[key] > run.log.length && next.served[key] <= next.log.length);
    const skip = next.log.length - run.log.length - 1;
    const food = newDishes.map(name).join('、');
    const together = newDishes.length > 1 && new Set(newDishes.map(k => next.served[k])).size === 1;
    const announcement = [
      skip ? `自动推进 ${skip} 拍` : '',
      food ? `${food}${together ? '同时' : ''}上桌了` : id === 'wait' ? '等了一拍，看看下一步吧' : name(id) + '已下锅',
    ].filter(Boolean).join('，');
    remember(next);
    live.textContent = announcement;
    render();
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    if (skip) {
      [...area.querySelectorAll('.dn-beats .dn-past')].slice(-skip).forEach((beat,i) => {
        beat.animate([{background:'#ffdc78'},{background:'#dbeade'}], {duration:580,delay:i*100});
      });
    }
    area.querySelectorAll('.dn-delivered').forEach(el => {
      const from = stoves[origins.get(el.dataset.dish)];
      if (!from) return;
      const to = el.getBoundingClientRect();
      const x = from.x - to.x + (from.width - to.width) / 2;
      const y = from.y - to.y + (from.height - to.height) / 2;
      el.animate([
        { transform:`translate(${x}px,${y}px) scale(.72)`, opacity:.2 },
        { transform:`translate(${x*.32}px,-20px) scale(1.28)`, offset:.6 },
        { transform:'none' }
      ], {duration:480,easing:'cubic-bezier(.2,.6,.4,1)'});
    });
  }

  function back(index) {
    const past = replay(menu, run.log.slice(0,index));
    if (!past || offer(menu,past)[0] === 'busy') return;
    live.textContent = '已回到第 ' + (index + 1) + ' 拍';
    newDishes = [];
    remember(past);
    render();
  }

  function orderTicket(order, i, ended) {
    const items = itemsFor(order,run,selected);
    const wants = items.map(name).join(' + ');
    const served = items.every(id => run.served[id] <= run.log.length);
    const focus = items.includes(selected);
    const fresh = items.some(id => newDishes.includes(id));
    const late = order.due <= run.log.length && !served;
    const score = grade(order,run);
    const hint = ended ? replyText(order,run,i) : served ? (score ? '已上桌' : '送晚了')
      : late ? '下次早点来' : benefit(order);
    const badges = items.map(id => {
      const delivered = run.served[id] <= run.log.length;
      return `<span data-dish="${id}" class="${newDishes.includes(id) ? 'dn-delivered' : ''}">
        ${dish(id)}${delivered ? icon('check') : ''}</span>`;
    }).join('');
    return `<button class="dn-order ${focus?'dn-focus':''} ${fresh?'dn-new':''} ${late?'dn-late':''}"
      data-do="request" data-id="${i}" aria-label="${guests[i].name}，${wants}，最迟第 ${order.due} 拍，${hint}，查看点单">
      <span class="dn-guest"><img src="${art(i)}" alt=""></span>
      <span class="dn-slip">
        <span class="dn-plate">${badges}</span>
        <span class="dn-due">${ended || served ? stars(score) : late ? '已超时' : `最迟第 ${order.due} 拍`}</span>
        <span class="dn-favor">${ended || served || late ? '' : icon('star')}${hint}</span>
      </span></button>`;
  }

  function pots() {
    const free = run.pots.findIndex(p => !p || p.end <= run.log.length);
    return `<div class="dn-pots">${utensils}${run.pots.map((pot,i) => {
      const busy = pot && pot.end > run.log.length;
      const preview = free === i && selected && selected !== 'wait';
      const id = busy ? pot.id : preview && selected;
      const label = busy ? `${name(id)}，第 ${pot.end} 拍出锅` : preview ? '开锅做' + name(id) : '空锅';
      return `<button class="dn-hob ${busy?'dn-active':preview?'dn-preview':''}" data-do="pot" ${preview?'':'disabled'} aria-label="${label}">
        <span class="dn-stove">${pan(i)}
          ${id ? `<span class="dn-brew">${dish(id)}</span>` : ''}
          ${busy ? `<i></i><i></i><i></i><strong>第 ${pot.end} 拍出锅</strong>` :
            preview ? `<strong>第 ${run.log.length + recipes[id].time} 拍上桌</strong>` : ''}
        </span></button>`;
    }).join('')}${pantry}</div>`;
  }

  function scene(ended) {
    const dusk = menu.wave && run.log.length >= menu.wave - 1;
    return `<div class="dn-scene ${ended?'dn-closed':''} ${dusk?'dn-night':''}">
      <div class="dn-tables">${stage()}${menu.orders.map((o,i) => orderTicket(o,i,ended)).join('')}</div>
      ${ended ? '' : pots()}
    </div>`;
  }

  function controls() {
    const turn = run.log.length + 1;
    const list = offer(menu,run);
    const finish = selected && selected !== 'wait' ? turn + recipes[selected].time - 1 : 0;
    const order = menu.orders.find(o => itemsFor(o,run,selected).includes(selected));
    const late = finish && finish > order.due;
    const action = !selected ? '选一道菜' : selected === 'wait' ? '确认等待' : late ? '会迟到，仍开锅' : '开锅';
    return `<section class="dn-pad dn-play" aria-label="今日菜单">
      <div class="dn-tick"><h2>第 <em>${turn}</em> / ${menu.beats} 拍</h2>
      <button class="dn-undo" data-do="undo" aria-label="撤回" ${run.log.length ? '' : 'disabled'}>${icon('back')}<span>撤回</span></button></div>
      <div class="dn-beats" style="--steps:${menu.beats}">${Array.from({length:menu.beats}, (_,i) => {
        const id = run.log[i];
        return `<span class="${turn===i+1?'dn-here':id?'dn-past':''} ${i+1===finish?'dn-target':''}" aria-label="第 ${i+1} 拍">
          ${id ? dish(id) : i+1}
        </span>`;
      }).join('')}</div>
      <div class="dn-food" data-count="${menu.dishes.length}">
        ${menu.dishes.map(id => {
          const done = run.served[id] <= run.log.length;
          const lock = menu.unlock?.[id] > turn;
          const tip = done ? '已送达' : run.served[id] ? '烹饪中' : lock ? '第 ' + menu.unlock[id] + ' 拍'
            : !list.includes(id) ? '已替换' : recipes[id].time + ' 拍';
          return `<button class="dn-choice" data-do="choose" data-id="${id}" aria-pressed="${selected === id}" ${list.includes(id)?'':'disabled'}>
            ${dish(id)}<span>${name(id)}</span><small>${tip}</small></button>`;
        }).join('')}
      </div>
      <div class="dn-commit">
        <button class="dn-waiting" data-do="choose" data-id="wait" aria-pressed="${selected === 'wait'}">${icon('wait')}等一拍</button>
        <button class="dn-primary" data-do="start" ${selected ? '' : 'disabled'}>${action}${selected && !late ? icon('forward') : ''}</button>
      </div></section>`;
  }

  function receipt() {
    const score = points(menu,run);
    const best = optimum(menu);
    const win = best.stars === score;
    const change = rewind(menu,run);
    const compared = challenged ? (letter.owner ? other() : host()) : ready(menu,record.previous);
    const diff = compared ? run.log.findIndex((id,i) => id !== compared.log[i]) : -1;
    const locked = challenged && !letter.owner && !letter.reply;
    const otherName = challenged ? '朋友' : '上次';
    const feedback = !compared
      ? (win ? (change < 0 ? '这就是这张菜单的最佳安排。' : '还有另一种满星走法，你会让谁先吃？') : '换个下锅顺序，还能多拿星。')
      : diff === -1 ? '每一步都一样，连等待的时机也相同。' :
        `第 ${diff+1} 拍，你选了${name(run.log[diff])}，${otherName}选了${name(compared.log[diff])}。`;
    return `<section class="dn-pad dn-receipt">
      <div class="dn-tick"><h2>${win?'满星收摊':'午市小票'}</h2><strong>${icon('star')} ${score} / ${best.stars}</strong></div>
      <div class="dn-scores">${compared ? `<b>我的出餐 · ${score} 星</b>` : ''}${track(menu,run,diff)}
        ${compared ? `<b>${otherName}的出餐 · ${points(menu,compared)} 星</b>${track(menu,compared,diff)}` : ''}
        <p>${feedback}</p>
      </div>
      <div class="dn-actions">
        ${locked ? '<button class="dn-primary" data-do="reply">交卷，看看两张小票</button>' :
          challenged ? `<button class="dn-primary" data-do="remix">改一条偏好再出题</button>
            <button data-do="practice">自己再试</button>` :
          `${win ? '<button class="dn-primary" data-do="next">下一张菜单</button>' : ''}
          ${change > 0 ? `<button class="${win?'':'dn-primary'}" data-do="fix">从第 ${change+1} 拍再试</button>` : ''}
          <button class="${!win && change <= 0 ? 'dn-primary':''}" data-do="again">再来一局</button>
          <button data-do="send">${icon('share')}考考朋友</button>`}
      </div>
      <button class="dn-more" data-do="explain">每桌得分与送达时间 ${icon('expand')}</button>
    </section>`;
  }

  function friend() {
    const last = shareable();
    const best = ready(menu,record.best);
    const first = ready(menu,record.first);
    const choices = [['last','最近一局',last],['best','最高分',best],['first','第一次',first]]
      .filter(([, ,r],i,all) => r && all.findIndex(([, ,p]) => p && p.log.join() === r.log.join()) === i);
    return `<section class="dn-pad dn-invite">
      <h2>邀朋友挑战这张菜单</h2>
      <button class="dn-alt" data-do="variant">${icon('book')}
        <span>换一条偏好<small>${esc(menuFor(menu.level ^ 1).change)}</small></span>${icon('forward')}</button>
      ${last ? `<label>送出哪张小票<select name="run">${choices.map(([id,label,r]) =>
        `<option value="${id}">${label} · ${points(menu,r)} 星</option>`).join('')}</select></label>
        <div id="dn-old">${track(menu,last)}</div>
        <label>菜单名称<input name="title" maxlength="16" placeholder="${menu.title}"></label>
        <label>给朋友留言<input name="note" maxlength="50" placeholder="我在第三拍犹豫了好久……"></label>
        <button class="dn-primary" data-do="send">送出菜单 ${icon('forward')}</button>` :
        `<div class="dn-guide">先完成一局，用小票给朋友出题。</div>
          <button class="dn-primary" data-do="practice">先试这张菜单 ${icon('forward')}</button>`}
    </section>`;
  }

  function render() {
    const ended = run.log.length === menu.beats && dayMode;
    const active = document.activeElement;
    const keyboard = area.contains(active) && active.matches(':focus-visible');
    const title = challenged && typeof pub?.title === 'string' ? pub.title.slice(0,16) : '';
    const note = challenged && typeof pub?.note === 'string' ? pub.note.slice(0,50) : '';
    const table = `<header class="dn-top">
      <button class="dn-switch" data-do="menu" ${challenged?'disabled':''}>${icon('book')}${menu.title}${challenged?'':icon('expand')}</button>
      ${challenged ? `<span>${letter.owner?'我的挑战':'好友挑战'}</span>` : ''}
      ${!challenged && !menu.stamp ? `<button class="dn-special" data-do="special">日替定食</button>` : ''}
      <button class="dn-rules" data-do="rules">${icon('info')}玩法</button></header>`;
    area.innerHTML = `${table}
      ${title || note ? `<p class="dn-note">${title ? '<b>《' + esc(title) + '》</b> ' : ''}${esc(note)}</p>` : ''}
      <div class="dn-board ${ended ? 'dn-results' : ''} ${setup() ? 'dn-making' : ''}">
        ${scene(ended)}${setup() ? friend() : ended ? receipt() : controls()}
      </div>`;
    if (keyboard) {
      const next = Array.from(area.querySelectorAll('button:not(:disabled)')).find(el =>
        el.dataset.do === active.dataset.do && el.dataset.id === active.dataset.id);
      (next || area.querySelector('.dn-pad button:not(:disabled)'))?.focus({preventScroll:true});
    }
    if (ended && area.getBoundingClientRect().top < -90) area.scrollIntoView({block:'start'});
  }

  function rules() {
    pop('午市挑战', `<ol>
      <li>选菜后点锅或「开锅」，当拍就算第 1 拍。也可以等一拍。</li>
      ${menu.orders.some(o => o.alternative) ? '<li>第 4 拍起，炒饭和咖喱可二选一。</li>' : ''}
      ${menu.wave ? '<li>第 5 拍进入夜场，红茶和饭团开始供应。</li>' : ''}
      <li>两口锅一起煮，拍末自动上桌。双锅都忙或所有菜已开锅时自动推进。</li>
      <li>在客人要求的拍数内送齐得一星，满足偏好再加一星。超时不计分。</li>
      <li>这张菜单最高能拿 <b>${optimum(menu).stars} 星</b>。点客人的订单，可以查看她的偏好。${challenged ? '提交第一张小票后才揭晓朋友的安排。' : '点菜单名可以换关。'}</li>
    </ol><button class="dn-primary" data-close>知道了</button>`);
  }

  function details(i) {
    const o = menu.orders[i];
    const line = order => itemsFor(order,run,selected).map(id => {
      const done = run.served[id];
      const when = done ? `第 ${done} 拍${done>run.log.length?'出锅':'上桌'}` :
        (menu.unlock?.[id] ? '第 ' + menu.unlock[id] + ' 拍开放' : '未下锅');
      return `<div class="dn-line">${dish(id)}${recipes[id].full} · ${recipes[id].time} 拍<small>${when}</small></div>`;
    }).join('');
    if (o) {
      pop(guests[i].name+' 的订单', `<p>「${guests[i].wish}」</p>${line(o)}
        <p>最迟第 <b>${o.due}</b> 拍送齐，${benefit(o)}可以再得一星。${o.alternative?'咖喱可换成炒饭，只能选一道。':''}</p>
        <button class="dn-primary" data-close>记住了</button>`);
    } else {
      pop('出餐明细', menu.orders.map((order,j) => `<h3>${guests[j].name} ${stars(grade(order,run))}</h3>
        <p>最迟第 ${order.due} 拍 · ${benefit(order)}</p>${line(order)}`).join(''));
    }
  }

  function chooseMenu() {
    pop('今天做哪一桌？', `<div class="dn-list">${[menuFor(todayId()),menuFor(todayId()+1),...levels].map(level => {
      const past = load('lunch.' + level.level, {});
      const best = ready(level,past.best);
      return `<button data-do="level" data-id="${level.level}" aria-pressed="${menu.level === level.level}">
        <span>${level.title}<small>${level.note}</small></span>
        <b>${best ? icon('star') + points(level,best) + '/' + optimum(level).stars : level.beats + ' 拍'}</b>
      </button>`;
    }).join('')}</div>`);
  }

  async function send() {
    const slot = area.querySelector('[name=run]')?.value;
    const final = setup() ? ready(menu,record[slot]) : run;
    if (!final) return;
    const note = area.querySelector('[name=note]')?.value.trim() || '';
    const title = area.querySelector('[name=title]')?.value.trim() || '';
    await publish({
      mode: 'friend', title: '小栗帽食堂 · ' + (title || menu.title) + (menu.stamp ? ' ' + menu.stamp : ''),
      publicData: {level:menu.level, note, title}, secret:{log:final.log}
    }, '两口锅，三位客人。这张菜单你会怎么排？');
  }

  async function click(action,id) {
    switch (action) {
      case 'request': return details(+id);
      case 'explain': return details();
      case 'rules': return rules();
      case 'menu': return chooseMenu();
      case 'special': selectMenu(todayId()); break;
      case 'level': dialog.close(); selectMenu(+id); break;
      case 'choose': selected = id; newDishes = []; render(); break;
      case 'pot':
      case 'start': submit(selected); break;
      case 'undo': back(run.log.findLastIndex(x => x !== 'busy')); break;
      case 'again': back(0); break;
      case 'fix': back(rewind(menu,run)); break;
      case 'next': {
        const next = menu.stamp ? (menu.level % 2 ? 0 : menu.level + 1)
          : menu.level + 2 >= levels.length ? todayId() : menu.level + 2;
        selectMenu(next);
        if (run.log.length === menu.beats) back(0);
        break;
      }
      case 'variant': selectMenu(menu.level ^ 1); break;
      case 'remix': go('diner','friend',{menu:menu.level ^ 1}); break;
      case 'practice': go('diner','lunch',{menu:menu.level}); break;
      case 'send': await send(); break;
      case 'reply':
        await invite.reply({log:run.log});
        letter = invite.current;
        run = other() || run;
        toast('小票已送达');
        render();
        break;
    }
  }

  area.onchange = e => {
    if (e.target.name === 'run') {
      const past = ready(menu,record[e.target.value]);
      if (past) area.querySelector('#dn-old').innerHTML = track(menu,past);
    }
  };
  root.addEventListener('click', async e => {
    const button = e.target.closest('button[data-do]');
    if (!button || button.disabled || sending) return;
    const {do:action,id} = button.dataset;
    if (action === 'send' || action === 'reply') {
      sending = true;
      button.disabled = true;
    }
    try { await click(action,id); }
    catch (err) { toast(err.message); }
    finally { if (sending) button.disabled = false; sending = false; }
  });
  selectMenu(menu.level);
}
