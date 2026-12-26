import { recipes, guests, mains, sides, styles, validMeal, rulesVersion } from './diner-rules.js';
import { dish, icon } from './diner-icons.js';
import { holdDish } from './diner-service.js';

const clean = s => typeof s === 'string' ? s.trim().slice(0,20) : '';
const name = id => recipes[id].name;
const how = meal => meal.order === 'same' ? styles.same : '先送'+name(meal[meal.order]);

const voices = [
  { same: '她铺好餐巾，把另一副餐具推到你面前。',
    main: '她细细尝了一口，问能不能把配餐留到看完书再送来。',
    side: '她把茶杯挪到窗边，笑着说今天的阳光很适合下午茶。' },
  { same: '米浴把餐具仔细摆齐，又悄悄把你的那副也摆好了。',
    main: '她一边等第二道菜，一边把今天的小进步讲给你听。',
    side: '她慢慢放松了肩膀，开始和你说起明天的训练。' },
  { same: '她看了看两道菜，郑重地双手合十。「我开动了。」',
    main: '你端着小碟回来时，她已经把碗里最后一粒米吃干净了。',
    side: '她看看桌子另一边的空位。「你的那份呢？坐下一起吃吧。」' },
];

function reaction(meal) {
  if (meal.guest === 0 && meal.side === 'pudding' && meal.order === 'same')
    return '她把餐巾铺在膝上，留了一半甜点给你。';
  if (meal.side === 'soup' && meal.order === 'side')
    return '她捧着汤碗。「从指尖开始，暖起来了。」';
  if (meal.guest === 0 && meal.side === 'pudding' && meal.order === 'side')
    return '「偶尔先吃甜点也没关系吧？」她小心翼翼地把第一勺布丁送入口中。';
  if (meal.guest === 2 && meal.main === 'curry' && meal.order === 'main')
    return '小栗帽眨了眨眼。「分量刚刚好。也就是说，还可以再吃一份。」';
  return voices[meal.guest][meal.order];
}

function comparison(mine,theirs) {
  if (mine.side !== theirs.side) return `你添了${name(mine.side)}，朋友配了${name(theirs.side)}。`;
  if (mine.order !== theirs.order) return `你选了${how(mine)}，朋友选了${how(theirs)}。`;
  if (mine.garnish !== theirs.garnish) return (mine.garnish ? '你' : '朋友')+'在盘子上多插了一面小旗。';
  if (mine.title !== theirs.title) return '同一份搭配，两个名字。';
  return '连上菜顺序也一样。';
}

export function kitchen(ctx, {area,stage,portrait,publish,modeButton,stopEditing,reply}) {
  const { load,save,esc,toast,invite,go } = ctx;
  let letter = invite.current;
  const source = letter?.publicData?.meal;
  if (letter && (!validMeal(source) || letter.reply && !validMeal(letter.reply.meal) ||
    letter.response && !validMeal(letter.response.meal))) throw Object.assign(new Error('这份菜单已经失效'),{status:400});
  let meal, served, sending = false, saved = true;
  const drafts = new Map();
  const previous = i => {
    const meals = load('tray.'+i,[]);
    return Array.isArray(meals) ? meals.filter(m => validMeal(m) && m.guest === i).slice(0,2) : [];
  };
  const key = letter ? 'tray.reply.'+letter.id : 'tray.draft';
  const initial = load(key,null);
  ctx.back?.(stopEditing);
  function remember() {
    const history = previous(meal.guest);
    const entry = letter ? {...meal,letter:letter.id} : meal;
    saved = letter && history.some(item => item.letter === letter.id) ||
      save('tray.' + meal.guest,[entry,...history].slice(0,2));
    if (saved) save(key,null);
    drafts.delete(meal.guest);
  }
  const keep = () => {
    if (served || sending) return;
    drafts.set(meal.guest,meal);
    save(key,meal);
  };

  function init(i) {
    const prev = previous(i)[0];
    meal = drafts.get(i) || {main:prev?.main || 'rice', side:prev?.side || 'soup', guest:i, order:'same', garnish:true, title:''};
    served = false;
  }
  init(2);
  if (letter) {
    served = !!(letter.reply || letter.owner);
    meal = {...(letter.reply?.meal || source)};
    if (letter.reply && initial?.pending) remember();
    if (!served && validMeal(initial) && initial.main === source.main && initial.guest === source.guest) meal = initial;
  } else if (validMeal(initial)) meal = initial;

  function tray(item, caption = '') {
    const title = clean(item.title) || recipes[item.main].name + '配' + recipes[item.side].name;
    return `<figure class="dn-tray">
      <div>${dish(item.main)}${dish(item.side)}
        ${item.garnish ? '<i class="dn-flag" aria-label="插了小旗"></i>' : ''}</div>
      <figcaption>${caption ? `<small>${caption}</small>` : ''}<b>${esc(title)}</b><span>${how(item)}</span></figcaption>
    </figure>`;
  }

  function speech() {
    const history = previous(meal.guest);
    const prev = history[0];
    const familiar = prev && prev.main === history[1]?.main && prev.side === history[1]?.side;
    if (served) return reaction(meal);
    if (letter) return '我已经尝过朋友做的那份了。今天，你想给我配点什么呢？';
    if (familiar) return `还是${name(prev.main)}和${name(prev.side)}吗？`;
    if (prev) return `上次的${recipes[prev.main].full}很好吃。我又来啦。`;
    return guests[meal.guest].wish;
  }

  function choose(ids,key,label) {
    return `<fieldset><legend>${label}</legend><div class="dn-options">${ids.map(id => `<button data-item="${key}" data-id="${id}"
      class="dn-choice" aria-pressed="${meal[key] === id}">${dish(id)}<span>${recipes[id].name}</span></button>`).join('')}</div></fieldset>`;
  }

  function arrange() {
    const companion = letter && (letter.owner ? letter.response?.meal : source);
    if (served) {
      return `<section class="dn-pad dn-after">
        ${validMeal(companion) ? `<div class="dn-pair">${tray(meal,'我的托盘')}${tray(companion,'朋友的托盘')}</div>` : '<h2>上菜啦！</h2>'}
        <p>${validMeal(companion) ? comparison(meal,companion) : letter?.owner ? '还没收到朋友的托盘。'
          : saved ? '已记住这份搭配，下次可以照旧。' : '已经上桌，这次搭配只留在当前页。'}</p>
        <div class="dn-actions">${!letter ? `<button class="dn-primary" data-act="share">${icon('share')}分享菜单</button>` : ''}
          <button data-act="another">再做一份</button></div>
      </section>`;
    }
    return `<section class="dn-pad dn-build">
      ${letter ? '<h2>换一道配餐</h2>' : ''}
      ${letter ? '' : choose(mains,'main','主食')}
      ${choose(sides,'side','配餐')}
      <fieldset><legend>上菜顺序</legend><div class="dn-options">
        ${Object.entries(styles).map(([id,text]) => `<button data-item="order" data-id="${id}" aria-pressed="${meal.order===id}">${text}</button>`).join('')}
      </div></fieldset>
      <label>菜名<input name="title" value="${esc(meal.title)}" placeholder="给套餐取名（选填）" maxlength="20" autocomplete="off" enterkeyhint="done"></label>
      <button class="dn-primary dn-finish">完成</button>
      <div class="dn-commit"><button data-act="flag" aria-pressed="${!!meal.garnish}"><span class="dn-flag"></span>${meal.garnish?'收起小旗':'插上小旗'}</button>
        <button class="dn-primary" data-act="serve">${letter ? '回赠托盘' : '上菜'}</button></div>
    </section>`;
  }

  function draw() {
    const i = meal.guest;
    const active = document.activeElement;
    const keyboard = area.contains(active) && active.matches(':focus-visible');
    area.innerHTML = `<header class="dn-kitchen-top">${modeButton}<b>放学后小厨房</b></header><div class="dn-board dn-kitchen">
      <section class="dn-scene">
        <div class="dn-portrait">${stage()}${portrait(i)}
          <div class="dn-speech"><b>${guests[i].name}</b><p>${speech()}</p></div>
          ${!letter ? `<div class="dn-cast">${guests.map((g,j) => `<button data-guest="${j}" aria-label="为${g.name}做饭" aria-pressed="${i===j}">${portrait(j,true)}</button>`).join('')}</div>` : ''}
        </div>
        <div class="dn-pass" data-order="${served ? meal.order : ''}">${tray(meal)}</div>
      </section>${arrange()}</div>`;
    if (keyboard) {
      const next = [...area.querySelectorAll('button')].find(b => b.outerHTML === active.outerHTML ||
        b.dataset.item && b.dataset.item === active.dataset.item && b.dataset.id === active.dataset.id ||
        b.dataset.guest && b.dataset.guest === active.dataset.guest);
      (next || area.querySelector('.dn-pad button'))?.focus({preventScroll:true});
    }
  }

  function select(key,id) {
    if (served || sending || (letter && key === 'main')) return;
    meal[key] = id;
    keep();
    draw();
    if (key === 'main' || key === 'side') {
      area.querySelectorAll('.dn-pass .dn-dish')[key === 'main' ? 0 : 1].classList.add('dn-picked');
    }
  }

  area.addEventListener('input', e => {
    if (sending || served || e.target.name !== 'title') return;
    meal.title = e.target.value;
    keep();
    area.querySelector('.dn-pass b').textContent = clean(meal.title) ||
      recipes[meal.main].name+'配'+recipes[meal.side].name;
  });
  holdDish(area,{
    selector:'.dn-choice',target:'.dn-pass',
    current:() => !sending && !served && meal,
    drop:(id,target,button) => select(button.dataset.item,id)
  });

  area.addEventListener('click', async e => {
    const btn = e.target.closest('button');
    if (!btn || sending) return;
    const {act, guest, item, id} = btn.dataset;
    if (guest != null && !letter) {
      if (+guest === meal.guest) return;
      keep();
      init(+guest);
      keep();
      draw();
    } else if (item) select(item,id);
    else if (act === 'flag') select('garnish',!meal.garnish);
    else if (act === 'another') {
      if (letter) return go('diner','kitchen');
      init(meal.guest);
      keep();
      draw();
    } else if (act === 'share' || act === 'serve') {
      sending = true;
      area.inert = true;
      const label = btn.innerHTML;
      btn.textContent = act === 'share' ? '正在生成邀请…' : '正在上菜…';
      try {
        const gift = {main:meal.main,side:meal.side,guest:meal.guest,order:meal.order,
          garnish:!!meal.garnish,title:clean(meal.title)};
        if (act === 'share') {
          await publish({mode:'kitchen', title:'小栗帽食堂《放学后小厨房》',publicData:{version:rulesVersion,meal:gift}},
            '我为' + guests[gift.guest].name + '留了一份主食，你想配什么？');
        } else {
          if (letter) {
            save(key,{...gift,pending:true});
            await reply({meal:gift});
            if (!area.isConnected) return;
            letter = invite.current;
            if (!validMeal(letter.reply?.meal)) return location.reload();
            meal = letter.reply.meal;
            if (Object.keys(gift).some(k => meal[k] !== gift[k])) toast('已采用先送出的那份托盘。');
          }
          remember();
          served = true;
          draw();
        }
      } catch (err) {
        if (!area.isConnected) return;
        if (letter && err.status === 404) return location.reload();
        if (served && act === 'serve') return draw();
        toast(err.status ? err.message : '这次没能确认，请再试一次。');
      }
      finally {
        sending = false;
        area.inert = false;
        if (btn.isConnected) btn.innerHTML = label;
      }
    }
  });
  draw();
}
