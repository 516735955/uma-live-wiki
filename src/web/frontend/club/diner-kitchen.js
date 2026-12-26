import { recipes, guests, mains, sides, styles, validMeal, rulesVersion } from './diner-rules.js';
import { dish, icon } from './diner-icons.js';
import { holdDish } from './diner-service.js';

const clean = s => typeof s === 'string' ? s.trim().slice(0,20) : '';
const name = id => recipes[id].name;
const how = meal => meal.order === 'same' ? styles.same : '先送'+name(meal[meal.order]);

function reaction(meal) {
  const main = name(meal.main);
  const side = name(meal.side);
  if (meal.order === 'side') {
    if (meal.side === 'soup') return '从指尖开始，暖起来了。';
    if (meal.side === 'pudding') return [
      '偶尔先吃甜点也没关系吧？就一勺……再一勺。',
      '米浴把樱桃留下来了。等吃完饭，一人一半……',
      '布丁算饭前甜点，对吧？那饭后还有吗？'
    ][meal.guest];
    return [
      '红茶刚沏好呢。这杯我来给你倒吧。',
      '吹一吹……等茶凉一点，饭也正好来了。',
      '这杯茶喝完，肚子又空了一点。正好！'
    ][meal.guest];
  }
  if (meal.order === 'main') return [
    meal.side === 'pudding' ? '我可是把饭都吃光了的。现在能吃布丁了吧？' : `等${side}的工夫，我已经把${main}吃完了呢。`,
    `米浴想把最后一口${main}留着，等${side}来了再吃。`,
    meal.main === 'curry' ? '分量刚刚好。也就是说，还可以再吃一份。' : `${side}来了？唔，${main}已经吃完了。`
  ][meal.guest];
  if (meal.guest === 0 && meal.side === 'pudding') return '我把布丁分了一半，另一半是你的。';
  return [
    `${main}配${side}，比我想的还合口。请再拿一套餐具来吧。`,
    `${main}和${side}一起到啦。米浴也把你的餐具摆好了。`,
    `${main}和${side}……都是我的？我开动了！`
  ][meal.guest];
}

function preview(meal) {
  const main = name(meal.main);
  const side = name(meal.side);
  if (meal.order === 'side') return [
    meal.side === 'pudding' ? '欸？布丁可以先吃吗？' : `先来一口${side}，慢慢等${main}。`,
    `米浴可以先${meal.side === 'pudding'?'吃':'喝'}${side}吗？`,
    `那我先尝尝${side}。${main}也拜托了。`
  ][meal.guest];
  if (meal.order === 'main') return [
    `先吃${main}。可别忘了我的${side}哦。`,
    `那……先给米浴一份${main}吧。`,
    `${main}先来。要大份的。`
  ][meal.guest];
  return [
    meal.side === 'pudding' ? '布丁也一起端来吧。我保证最后再吃。' : `${main}和${side}，请一起送来吧。`,
    `米浴想试试，${main}配${side}是什么味道。`,
    `${main}，还有${side}。嗯，两样都要。`
  ][meal.guest];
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
  let meal, served, tasting = false, sending = false, saved = true;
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
    tasting = false;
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
    const plate = key => {
      const picture = dish(item[key]);
      if (served || caption) return picture;
      const first = meal.order === key;
      return `<button class="dn-first" data-item="order" data-id="${first?'same':key}"
        aria-label="${first?'改为一起上桌':'先送'+name(item[key])}">${picture}${first ? icon('check') : ''}</button>`;
    };
    return `<figure class="dn-tray">
      <div>${plate('main')}${plate('side')}
        ${item.garnish ? '<i class="dn-flag" aria-label="插了小旗"></i>' : ''}</div>
      <figcaption>${caption ? `<small>${caption}</small>` : ''}<b>${esc(title)}</b><span>${how(item)}</span></figcaption>
    </figure>`;
  }

  function speech() {
    const history = previous(meal.guest);
    const prev = history[0];
    const familiar = prev && prev.main === history[1]?.main && prev.side === history[1]?.side;
    if (served) return reaction(meal);
    if (tasting) return preview(meal);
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
      const previousMeal = previous(meal.guest)[saved ? 1 : 0];
      let next = '';
      if (!letter) {
        const sameFood = previousMeal && meal.main === previousMeal.main && meal.side === previousMeal.side;
        if (sameFood && previousMeal.order !== meal.order) {
          next = `上次${how(previousMeal)}，这回${how(meal)}。`;
        } else {
          next = meal.order === 'same' ? `再来一份，先送${name(meal.side)}试试？` : '再来一份，两道一起上怎么样？';
        }
      }
      return `<section class="dn-pad dn-after">
        ${validMeal(companion) ? `<div class="dn-pair">${tray(meal,'我的托盘')}${tray(companion,'朋友的托盘')}</div>` : `<h2>${guests[meal.guest].short}开动了！</h2>`}
        <p>${validMeal(companion) ? comparison(meal,companion) : letter?.owner ? '还没收到朋友的托盘。'
          : saved ? next : '已经上桌，这次搭配只留在当前页。'}</p>
        <div class="dn-actions">
          <button class="dn-primary" data-act="another">再做一份</button>
          ${!letter ? `<button data-act="share">${icon('share')}给朋友尝尝</button>` : ''}</div>
      </section>`;
    }
    const orders = {same:'一起上桌',main:'先送'+name(meal.main),side:'先送'+name(meal.side)};
    return `<section class="dn-pad dn-build">
      ${letter ? '<h2>换一道配餐</h2>' : ''}
      ${letter ? '' : choose(mains,'main','主食')}
      ${choose(sides,'side','配餐')}
      <fieldset><legend>上菜顺序</legend><div class="dn-options">
        ${Object.entries(orders).map(([id,text]) => `<button data-item="order" data-id="${id}" aria-pressed="${meal.order===id}">${text}</button>`).join('')}
      </div></fieldset>
      <label>菜名<input name="title" value="${esc(meal.title)}" placeholder="给套餐取名（选填）" maxlength="20" autocomplete="off" enterkeyhint="done"></label>
      <button class="dn-primary dn-finish">完成</button>
      <div class="dn-commit"><button data-act="flag" aria-pressed="${!!meal.garnish}"><span class="dn-flag"></span>${meal.garnish?'收起小旗':'插上小旗'}</button>
        <button class="dn-primary" data-act="serve">${letter ? '回赠托盘' : '给'+guests[meal.guest].short+'上菜'}</button></div>
    </section>`;
  }

  function draw(justServed = false) {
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
    if (justServed && !document.hidden && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const guest = area.querySelector('.dn-portrait > img');
      const response = area.querySelector('.dn-speech');
      const delay = meal.order === 'same' ? 360 : 660;
      guest?.animate([{translate:'0 0'},{translate:'0 6px'},{translate:'0 -4px'},{translate:'0 0'}],{duration:380,delay});
      response.animate([{transform:'translateY(8px)',opacity:0},{transform:'none',opacity:1}],
        {duration:200,delay,fill:'backwards'});
    }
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
    if (key !== 'garnish') tasting = true;
    keep();
    draw();
    if (key === 'main' || key === 'side' || key === 'order') {
      const first = key === 'order' ? id : key;
      area.querySelectorAll('.dn-pass .dn-dish').forEach((dish,index) => {
        if (first === 'same' || first === (index ? 'side' : 'main')) dish.classList.add('dn-picked');
      });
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
          draw(true);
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
