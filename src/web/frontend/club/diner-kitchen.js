import { recipes, guests } from './diner-rules.js';
import { dish, icon } from './diner-icons.js';

const mains = ['fried','rice','curry'];
const sides = ['soup','tea','pudding'];
const styles = { same:'一起上桌', main:'先送主食', side:'先送配餐' };
const clean = s => typeof s === 'string' ? s.trim().slice(0,20) : '';
const valid = value => value && mains.includes(value.main) && sides.includes(value.side) &&
  Object.hasOwn(styles,value.order) && Number.isInteger(value.guest) && !!guests[value.guest];

const voices = [
  { same: '她把餐巾铺在膝上，留了一半甜点给你。',
    main: '她细细尝了一口，问能不能把配餐留到看完书再送来。',
    side: '她先把小碟挪到窗边，笑着说今天的阳光很适合下午茶。' },
  { same: '米浴把餐具仔细摆齐，又悄悄把你的那副也摆好了。',
    main: '她一边等第二道菜，一边把今天的小进步讲给你听。',
    side: '她慢慢放松了肩膀，开始和你说起明天的训练。' },
  { same: '她看了看两只碗，郑重地双手合十。「我开动了。」',
    main: '你端着小碟回来时，她已经把碗里最后一粒米吃干净了。',
    side: '她看看桌子另一边的空位。「你的那份呢？坐下一起吃吧。」' },
];

function reaction(meal) {
  if (meal.side === 'soup' && meal.order === 'side')
    return '等主食的时候，她一直用双手捧着汤碗。「从指尖开始，暖起来了。」';
  if (meal.guest === 0 && meal.side === 'pudding' && meal.order === 'side')
    return '「偶尔先吃甜点也没关系吧？」她小心翼翼地把第一勺布丁送入口中。';
  if (meal.guest === 2 && meal.main === 'curry' && meal.order === 'main')
    return '小栗帽眨了眨眼。「分量刚刚好。也就是说，还可以再吃一份。」';
  return voices[meal.guest][meal.order];
}

export function kitchen(ctx, {area,stage,art,portrait,avatar,publish}) {
  const { load,save,esc,toast,invite,go } = ctx;
  let letter = invite.current;
  const source = letter?.publicData?.meal;
  if (letter && !valid(source)) throw new Error('这份菜单已经失效');
  let meal, served, sending = false;
  const previous = i => load('tray.'+i,[]).filter(valid);
  const initial = load('tray.draft',null);

  function init(i) {
    const prev = previous(i)[0];
    meal = {main:prev?.main || 'rice', side:prev?.side || 'soup', guest:i, order:'same', garnish:true, title:''};
    served = false;
  }
  init(2);
  if (letter) {
    meal = valid(letter.reply?.meal) ? {...letter.reply.meal} : {...source};
    served = !!(letter.reply || letter.owner);
  } else if (valid(initial)) meal = initial;

  function tray(item, caption = '') {
    const title = clean(item.title) || recipes[item.main].name + '配' + recipes[item.side].name;
    return `<figure class="dn-tray">
      <div>${dish(item.main)}${dish(item.side)}
        ${item.garnish ? '<i class="dn-flag" aria-label="插了小旗"></i>' : ''}</div>
      <figcaption>${caption ? `<small>${caption}</small>` : ''}<b>${esc(title)}</b><span>${styles[item.order]}</span></figcaption>
    </figure>`;
  }

  function speech() {
    const history = previous(meal.guest);
    const prev = history[0];
    const familiar = prev && prev.main === history[1]?.main && prev.side === history[1]?.side;
    if (served) return reaction(meal);
    if (letter) return '我已经尝过朋友做的那份了。今天，你想给我配点什么呢？';
    if (familiar) return `上次的${recipes[prev.main].name}和${recipes[prev.side].name}，连续吃了两回呢。今天照旧吗？`;
    if (prev) return `上次的${recipes[prev.main].full}很好吃。我又来啦。`;
    return guests[meal.guest].wish;
  }

  function choose(ids,key,label) {
    return `<fieldset><legend>${label}</legend><div class="dn-options">${ids.map(id => `<button data-item="${key}" data-id="${id}"
      class="dn-choice" draggable="true" aria-pressed="${meal[key] === id}">${dish(id)}<span>${recipes[id].name}</span></button>`).join('')}</div></fieldset>`;
  }

  function arrange() {
    const companion = letter && (letter.owner ? letter.response?.meal : source);
    if (served) {
      return `<section class="dn-pad dn-after">
        <h2>${valid(companion) ? '两份套餐' : '上菜啦！'}</h2>
        ${valid(companion) ? `<div class="dn-pair">${tray(meal,'我的托盘')}${tray(companion,'朋友的托盘')}</div>` : ''}
        <p>${valid(companion) ? (companion.side === meal.side ? '你们都选了' + recipes[meal.side].full + '。' : '配餐换了，今天的味道也变了。')
          : letter?.owner ? '菜单已送出，在回信里查看朋友的搭配。' : '已记住这份搭配，下次可以照旧。'}</p>
        <div class="dn-actions">${!letter ? `<button class="dn-primary" data-act="share">${icon('share')} 分享菜单</button>` : ''}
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
      <label>菜名<input name="title" value="${esc(clean(meal.title))}" placeholder="给套餐取名（选填）" maxlength="20" autocomplete="off"></label>
      <div class="dn-commit"><button data-act="flag" aria-pressed="${!!meal.garnish}"><span class="dn-flag"></span>${meal.garnish?'收起小旗':'插上小旗'}</button>
        <button class="dn-primary" data-act="serve">${letter ? '回赠托盘' : '上菜'} ${icon('forward')}</button></div>
    </section>`;
  }

  function draw() {
    const i = meal.guest;
    area.innerHTML = `<div class="dn-board dn-kitchen">
      <section class="dn-scene">
        <div class="dn-portrait">${stage()}<img class="${portrait(i) ? 'dn-hd' : ''}" src="${art(i)}" alt="${guests[i].name}">
          <div class="dn-speech"><b>${guests[i].name}</b><p>${speech()}</p></div>
          ${!letter ? `<div class="dn-cast">${guests.map((g,j) => `<button data-guest="${j}" aria-label="为${g.name}做饭" aria-pressed="${i===j}"><img src="${avatar(j)}" alt=""></button>`).join('')}</div>` : ''}
        </div>
        <div class="dn-pass" data-order="${served ? meal.order : ''}">${tray(meal)}</div>
      </section>${arrange()}</div>`;
    if (!letter && !served) save('tray.draft',meal);
  }

  function select(key,id) {
    if (served || (letter && key === 'main')) return;
    meal[key] = id;
    draw();
    if (key === 'main' || key === 'side') {
      area.querySelectorAll('.dn-pass .dn-dish')[key === 'main' ? 0 : 1].classList.add('dn-picked');
    }
  }

  area.addEventListener('input', e => {
    if (e.target.name !== 'title') return;
    meal.title = e.target.value;
    if (!letter) save('tray.draft',meal);
    area.querySelector('.dn-pass b').textContent = clean(meal.title) ||
      recipes[meal.main].name+'配'+recipes[meal.side].name;
  });
  area.addEventListener('dragstart', e => {
    const button = e.target.closest('[draggable]');
    if (button) e.dataTransfer.setData('text/plain',button.dataset.id);
  });
  area.addEventListener('dragover', e => { if (e.target.closest('.dn-pass')) e.preventDefault(); });
  area.addEventListener('drop', e => {
    if (!e.target.closest('.dn-pass')) return;
    e.preventDefault();
    const id = e.dataTransfer.getData('text/plain');
    if (mains.includes(id)) select('main',id);
    if (sides.includes(id)) select('side',id);
  });

  area.addEventListener('click', async e => {
    const btn = e.target.closest('button');
    if (!btn || sending) return;
    const {act, guest, item, id} = btn.dataset;
    if (guest != null && !letter) {
      if (+guest === meal.guest) return;
      init(+guest);
      draw();
    } else if (item) select(item,id);
    else if (act === 'flag') select('garnish',!meal.garnish);
    else if (act === 'another') {
      if (letter) return go('diner','kitchen');
      init(meal.guest);
      draw();
    } else if (act === 'share' || act === 'serve') {
      sending = true;
      btn.disabled = true;
      try {
        const gift = {main:meal.main,side:meal.side,guest:meal.guest,order:meal.order,
          garnish:!!meal.garnish,title:clean(meal.title)};
        if (act === 'share') {
          await publish({mode:'kitchen', title:'小栗帽食堂 · 放学后小厨房',publicData:{meal:gift}},
            '我为' + guests[gift.guest].name + '留了一份主食，你想配什么？');
        } else {
          if (letter) {
            await invite.reply({meal:gift});
            letter = invite.current;
            if (valid(letter.reply?.meal)) meal = letter.reply.meal;
          }
          save('tray.' + meal.guest,[meal,...previous(meal.guest)].slice(0,2));
          if (!letter) save('tray.draft',null);
          served = true;
          draw();
        }
      } catch (err) { toast(err.message); }
      finally { sending = false; btn.disabled = false; }
    }
  });
  draw();
}
