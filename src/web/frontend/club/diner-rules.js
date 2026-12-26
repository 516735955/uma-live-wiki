// The replay is the entire game state. Each entry is one beat, including forced beats.
export const rulesVersion = 1;
export const supportsRules = value => value === undefined || value === rulesVersion;
export const mains = ['fried','rice','curry'];
export const sides = ['soup','tea','pudding'];
export const styles = { same:'一起上桌', main:'先送主食', side:'先送配餐' };

export function validMeal(value) {
  return !!value && mains.includes(value.main) && sides.includes(value.side) &&
    typeof value.order === 'string' && Object.hasOwn(styles,value.order) &&
    Number.isInteger(value.guest) && !!guests[value.guest] &&
    typeof value.garnish === 'boolean' && typeof value.title === 'string' && value.title.length <= 20;
}

export const recipes = {
  pudding: { name: '布丁', full: '焦糖布丁', time: 2 },
  soup: { name: '热汤', full: '菌菇浓汤', time: 3 },
  fried: { name: '炒饭', full: '黄金炒饭', time: 2 },
  rice: { name: '饭团', full: '海苔饭团', time: 1 },
  tea: { name: '红茶', full: '午后红茶', time: 1 },
  curry: { name: '咖喱', full: '慢炖咖喱', time: 3 },
  toast: { name: '吐司', full: '黄油吐司', time: 1 },
  wait: { name: '等待' }, busy: { name: '焖煮' }, rest: { name:'收桌' },
};

export const guests = [
  { id: 'mejiromcqueen', name: '目白麦昆', short: '麦昆', wish: '甜点配上一杯茶，才算得上完美的下午。' },
  { id: 'riceshower', name: '米浴', short: '米浴', wish: '还要去练一会儿，想先吃点暖和的……' },
  { id: 'oguricap', name: '小栗帽', short: '小栗帽', wish: '今天跑得很远，肚子也比平时更饿了。' },
];

const pudding = { items: ['pudding'], due: 3, early: 2 };
const soup = { items: ['soup'], due: 4, early: 3 };
const set = { items: ['fried', 'rice'], due: 5, pair: 'same' };
const tea = { items: ['pudding', 'tea'], due: 4, pair: 'same' };
const extra = { items: ['soup', 'toast'], due: 6, pair: 'same' };
const menus = [
  { title: '晴天午市', beats: 5, note: '两口锅招待三位客人。', orders: [pudding, soup, set] },
  { title: '下午茶会', beats: 6, note: '麦昆的布丁多配一杯红茶。',
    orders: [tea, { ...soup, due: 5, early: 4 }, { ...set, due: 6 }] },
  { title: '散场加餐', beats: 7, note: '第4分钟起供应吐司。', unlock: { toast: 4 },
    orders: [{ ...tea, due: 5 }, extra, { items: ['curry', 'rice'], due: 7, pair: 'same' }] },
  { title: '末班电车', beats: 7, note: '饭团先上桌，第5分钟起供应咖喱。', unlock: { curry: 5 },
    orders: [{ ...tea, due: 5, pair: 'apart' }, { ...extra, due: 5 }, { items: ['rice', 'curry'], due: 7, pair: 'first' }] },
  { title: '合宿套餐', beats: 6, note: '第4分钟起可改炒饭，开锅后就定了。', unlock: { fried: 4 },
    orders: [tea, { ...soup, due:5, early:4 }, { items:['curry','rice'], alternative:'fried', due:6, pair:'same' }] },
  { title: '安可夜场', beats: 7, note: '第5分钟起供应红茶和饭团。', unlock: { tea:5, rice:5 }, wave:5,
    orders: [{ ...tea, due:6 }, { ...extra, due:4 }, { items:['curry','rice'], due:7, pair:'same' }] },
];

// The paired menu changes just one preference, never a hidden property of the old round.
function menuPair(menu, index, firstId) {
  return [0,1].map(variant => {
    const same = menu.orders[index].pair === 'same';
    const together = variant ? !same : same;
    const change = guests[index].short + (together ? '想两样一起上桌。' : '想两样分开上桌。');
    const orders = menu.orders.map((o,i) => i === index ? { ...o, pair: together ? 'same' : 'apart' } : o);
    const dishes = orders.flatMap(o => o.alternative ? [o.items[0],o.alternative,o.items[1]] : o.items);
    return { ...menu, level:firstId+variant, orders, change, dishes,
      title:menu.title + (variant ? '换单' : ''), note:variant ? change : menu.note };
  });
}

export const levels = menus.flatMap((menu,i) => menuPair(menu,[2,0,1,0,2,1][i],2*i));
// Keep existing numbers stable for saved games and invitations.
export const breakfast = levels.length;
for (const variant of [0,1]) {
  const change = variant ? '小栗帽想早点吃到饭团。' : '小栗帽想留到最后吃饭团。';
  levels.push({
    title:variant ? '晨练早餐换单' : '晨练早餐', level:breakfast+variant, beats:3,
    dishes:['pudding','toast','rice'], change, note:variant ? change : '三道菜，三分钟开饭。',
    orders:[pudding, { items:['toast'], due:3, early:3 },
      { items:['rice'], due:3, on:variant ? 2 : 3 }],
  });
}
export const todayId = () => 2 * Math.floor((Date.now() + 8*3600000) / 86400000);
const nightOffset = 100000;
export const dailyIds = day => [day,day+1,day+nightOffset];

// The day travels with the invitation. The same order can still be played after midnight.
export function menuFor(id) {
  if (!Number.isInteger(id)) return null;
  if (levels[id]) return levels[id];
  const night = id >= nightOffset + 40000;
  const daily = (night ? id - nightOffset : id) & ~1;
  if (id < 40000 || id > (night ? 200001 : 100001)) return null;
  const day = daily / 2;
  const ticket = day * 19 % 48;
  const orderA = ticket & 1 ? { ...tea, pair:ticket & 8 ? 'apart' : 'same' }
    : { ...pudding, due:4, early:ticket & 8 ? 3 : 2 };
  const orderB = ticket & 2 ? { ...extra, due:5, pair:ticket & 16 ? 'apart' : 'same' }
    : { ...soup, due:5, early:ticket & 16 ? 3 : 4 };
  const beats = orderA.items.length + orderB.items.length + 3;
  const orderC = { ...set, due:beats, items:[ticket & 4 ? 'fried' : 'curry','rice'] };
  const unlock = ticket >= 32 ? { rice:beats-1 } : {};
  const date = new Date(day * 86400000);
  const stamp = (date.getUTCMonth()+1) + '月' + date.getUTCDate() + '日';
  const note = stamp + (unlock.rice ? '第' + unlock.rice + '分钟起供应饭团' : '三桌新点单');
  if (night) {
    const lateTea = { ...tea, due:5, pair:ticket & 1 ? 'apart' : 'same' };
    const lateSoup = { ...extra, due:6, pair:ticket & 2 ? 'apart' : 'same' };
    const supper = { ...set, items:[ticket & 4 ? 'curry' : 'fried','rice'], due:7 };
    return menuPair({title:'深夜加餐', note:stamp + '第5分钟才有饭团', beats:7,
      unlock:{rice:5}, stamp, daily, night, orders:[lateTea,lateSoup,supper]},2,daily + nightOffset)[id%2];
  }
  return menuPair({title:'日替定食', note, beats, unlock, stamp, daily, orders:[orderA,orderB,orderC]},2,daily)[id%2];
}

export const empty = () => ({ log: [], pots: [null, null], served: {} });

export function itemsFor(order, state, selected) {
  if (order.alternative && (state.served[order.alternative] || selected === order.alternative))
    return [order.alternative,order.items[1]];
  return order.items;
}

export function offer(menu, state) {
  const turn = state.log.length + 1;
  if (turn > menu.beats) return [];
  const alt = menu.orders.find(o => o.alternative);
  const omit = alt && (state.served[alt.alternative] ? alt.items[0] : state.served[alt.items[0]] && alt.alternative);
  const left = menu.dishes.filter(id => id !== omit && !(id in state.served));
  if (!left.length) return [state.pots.some(p => p?.end >= turn) ? 'busy' : 'rest'];
  const space = state.pots.some(p => !p || p.end < turn);
  if (!space) return ['busy'];
  return [...left.filter(id => (menu.unlock?.[id] || 1) <= turn), 'wait'];
}

function step(state, id, slot) {
  const next = { ...state, log: [...state.log, id] };
  if (id === 'busy' || id === 'rest' || id === 'wait') return next;
  const start = next.log.length;
  const end = start + recipes[id].time - 1;
  next.pots = state.pots.slice();
  // Pot placement is local presentation only. Old tickets contain just the actions.
  const free = p => !p || p.end < start;
  const index = (slot === 0 || slot === 1) && free(next.pots[slot]) ? slot : next.pots.findIndex(free);
  next.pots[index] = { id, start, end };
  next.served = { ...state.served, [id]: end };
  return next;
}

export function replay(menu, log, slots) {
  if (!Array.isArray(log) || log.length > menu.beats) return null;
  let state = empty();
  for (const id of log) {
    if (!offer(menu, state).includes(id)) return null;
    state = step(state, id, slots?.[state.log.length]);
  }
  return state;
}

export function advance(menu, state, id, slot) {
  if (!offer(menu, state).includes(id)) return null;
  let next = step(state, id, slot);
  for (let auto = offer(menu,next)[0]; auto === 'busy' || auto === 'rest'; auto = offer(menu,next)[0])
    next = step(next,auto);
  return next;
}

export function grade(order, state) {
  const ends = itemsFor(order,state).map(id => state.served[id] || Infinity);
  const latest = Math.max(...ends);
  if (latest > order.due) return 0;
  if (order.on) return latest === order.on ? 2 : 1;
  if (order.early) return latest <= order.early ? 2 : 1;
  if (order.pair === 'first') return ends[0] < ends[1] ? 2 : 1;
  return ((order.pair === 'same') === (ends[0] === ends[1])) ? 2 : 1;
}

export const automatic = id => id === 'busy' || id === 'rest';
export const ready = (menu,log,slots) => log?.length === menu.beats ? replay(menu,log,slots) : null;

export function restore(menu, log, slots) {
  const state = replay(menu,log,slots);
  const forced = state && offer(menu,state)[0];
  return automatic(forced) ? advance(menu,state,forced) : state;
}

export function arrivals(state, from = 0) {
  const groups = [];
  for (let beat = from + 1; beat <= state.log.length; beat++) {
    const items = Object.keys(state.served).filter(id => state.served[id] === beat);
    groups.push({ beat, items });
  }
  return groups;
}

export function points(menu, state) {
  return menu.orders.reduce((sum, order) => sum + grade(order, state), 0);
}

const cache = new WeakMap();
export function optimum(menu) {
  if (cache.has(menu)) return cache.get(menu);
  const best = { stars: 0, routes: [] };
  function search(state) {
    if (state.log.length === menu.beats) {
      const stars = points(menu, state);
      if (stars < best.stars) return;
      if (stars > best.stars) {
        best.stars = stars;
        best.routes = [];
      }
      best.routes.push(state.log);
      return;
    }
    // A missed deadline costs the entire table, even under the fastest substitution.
    if (best.stars >= 5 && menu.orders.some(order => {
      const items = itemsFor(order,state,order.alternative && !state.served[order.items[0]] ? order.alternative : null);
      return items.some(id => (state.served[id] || state.log.length + recipes[id].time) > order.due);
    })) return;
    for (const id of offer(menu, state)) search(step(state, id));
  }
  search(empty());
  cache.set(menu, best);
  return best;
}

export function rewind(menu, state) {
  let index = -1;
  for (const route of optimum(menu).routes) {
    const diff = route.findIndex((id, i) => id !== state.log[i]);
    if (diff > index) index = diff;
  }
  return index;
}

// A changed order can reuse any opening that still leaves a best finish possible.
export function carry(menu, log) {
  let last = rewind(menu,{ log });
  if (last === -1) last = log.findLastIndex(id => id !== 'busy' && id !== 'rest');
  if (last < 1) return empty();
  return replay(menu,log.slice(0,last)) || empty();
}
