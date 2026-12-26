// Select a distinct performer per song/session intersection. An augmenting
// path can move earlier choices, but never those the player asked to keep.
export function solve(cells, fixed = []) {
  const entries = new Map();
  const slots = Array(9).fill('');
  for (let i = 0; i < 9; i++) {
    const id = fixed[i];
    if (!id) continue;
    if (!cells[i].includes(id) || entries.has(id)) return null;
    entries.set(id, i);
    slots[i] = id;
  }
  function choose(i, seen) {
    for (const id of cells[i]) {
      if (seen.has(id)) continue;
      seen.add(id);
      const prev = entries.get(id);
      if (prev !== undefined && (fixed[prev] || !choose(prev, seen))) continue;
      slots[i] = id;
      entries.set(id, i);
      return true;
    }
    return false;
  }
  for (let i = 0; i < 9; i++) if (!fixed[i] && !choose(i, new Set())) return null;
  return slots;
}

export function alternate(cells, slots, column) {
  const columns = [[0,3,6], [1,4,7], [2,5,8]];
  for (const indices of columns) {
    if (column!==undefined && indices[0]!==column) continue;
    const newCells = cells.map((pool,i) => indices.includes(i) ? pool.filter(id => id !== slots[i]) : pool);
    const fixed = slots.map((id,i) => indices.includes(i) ? '' : id);
    if (solve(newCells, fixed)) return { indices, fixed, cells:newCells };
  }
  return null;
}

// Pick the most constrained show first. Confirmed quartets stay together
// even if a corrected programme leaves their show ambiguous.
export function partitions(cards, groups = [], limit = 1) {
  const solutions = [], assignment = [];
  function visit(remaining, shows, fixed) {
    if (solutions.length >= limit) return;
    if (!shows.length) {
      if (!remaining.length && !fixed.length) solutions.push([...assignment]);
      return;
    }
    function assign(group, show, rest) {
      assignment[show] = group.map(card => card.id);
      visit(remaining.filter(card => !group.includes(card)), shows.filter(i => i !== show), rest);
    }
    if (fixed.length) {
      const group = remaining.filter(card => fixed[0].includes(card.id));
      if (group.length !== 4) return;
      for (const show of shows) if (group.every(card => card.shows.includes(show))) assign(group, show, fixed.slice(1));
      return;
    }
    const [show, pool] = shows.map(i => [i,remaining.filter(card => card.shows.includes(i))])
      .sort((a,b) => a[1].length - b[1].length)[0];
    const required = pool.filter(card => card.shows.filter(i => shows.includes(i)).length === 1);
    if (required.length > 4 || pool.length < 4) return;
    const rest = pool.filter(card => !required.includes(card));
    function choose(from, group) {
      if (group.length === 4) return assign(group,show,[]);
      for (let i = from; i <= rest.length - (4-group.length) && solutions.length < limit; i++) {
        choose(i+1,[...group,rest[i]]);
      }
    }
    choose(0,required);
  }
  visit(cards,[0,1,2,3],groups);
  return solutions;
}

export const lines = [[0,1,2], [3,4,5], [6,7,8], [0,3,6], [1,4,7], [2,5,8], [0,4,8], [2,4,6]];
export const colors = ['红方','蓝方'];
export const timeFor = state => state.history.length ? 25 : 45;
export const canSwap = state => state.history.length === 1 && state.history[0].id;
export function start(first = 0) {
  return { slots:Array(9).fill(''), marks:Array(9).fill(-1), turn:first, first,
    history:[], line:[], winner:null, misses:0 };
}

// The same reducer powers the pass-and-play board and the authoritative room.
export function move(board, state, action) {
  if (state.winner !== null) return false;
  const {slots, marks, turn} = state;
  const {kind, index, id} = action;
  const log = {turn,kind};
  if (kind === 'swap') {
    if (!canSwap(state)) return false;
    marks[slots.findIndex(Boolean)] = turn;
  } else if (kind === 'play') {
    if (!Number.isInteger(index) || index < 0 || index > 8 || slots[index] || !id || typeof id !== 'string') return false;
    log.index = index;
    if (slots.includes(id) || !board.cells[index].some(x => !slots.includes(x))) return false;
    if (board.cells[index].includes(id)) {
      slots[index] = id;
      marks[index] = turn;
      log.id = id;
    }
  } else if (kind !== 'pass' && kind !== 'time') return false;
  state.history.push(log);
  state.misses = log.id || kind === 'swap' ? 0 : state.misses + 1;
  state.turn = 1 - turn;
  state.line = lines.find(line => line.every(i => marks[i] === turn)) || [];
  if (state.line.length) state.winner = turn;
  else if (state.misses >= 2 || !board.cells.some((pool,i) => !slots[i] && pool.some(x => !slots.includes(x)))) {
    const margin = marks.reduce((n,m) => n + (m === 0 ? 1 : m === 1 ? -1 : 0),0);
    state.winner = margin > 0 ? 0 : margin < 0 ? 1 : -1;
  }
  return true;
}
