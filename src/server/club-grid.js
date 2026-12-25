'use strict';

const { randomInt } = require('node:crypto');
const { selfPickUma } = require('../../data/sources/battle/allowlists.json');
const { solve, alternate, start, move, timeFor } = require('../web/frontend/club/grid-rules.js');

const DAY = 86_400_000;
const today = () => Math.floor((Date.now() + 8 * 3600_000) / DAY);
const eligible = new Set(selfPickUma);
const sessionCache = new WeakMap();
const initialized = new WeakSet();

function assert(ok, message, status = 400) {
  if (!ok) throw Object.assign(new Error(message), {status});
}

function shuffled(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function sessions(catalog) {
  if (sessionCache.has(catalog)) return sessionCache.get(catalog);
  const rows = [];
  for (const {data:event} of catalog.eventRows) {
    if (event.schedule_status === 'cancelled') continue;
    for (const session of event.sessions || []) {
      if (!session.id || session.schedule_status === 'cancelled') continue;
      const date = session.date || event.date;
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || Date.parse(date) > today() * DAY) continue;
      const songs = new Map();
      for (const record of session.performances || []) {
        const id = record.song_id;
        if (!id || !catalog.songsById.has(id)) continue;
        const participants = songs.get(id) || new Set();
        // Attendance alone is not evidence of singing this particular song.
        for (const char of record.character_ids || []) {
          if (eligible.has(char) && catalog.charactersById.get(char)?.role_type === 'uma') participants.add(char);
        }
        songs.set(id, participants);
      }
      if (songs.size < 3) continue;
      const label = session.label || '';
      const title = event.title_zh || event.title;
      rows.push({ songs, place:{event:event.id, session:session.id, date,
        name:label && !title.includes(label) ? title + ' · ' + label : title} });
    }
  }
  sessionCache.set(catalog, rows);
  return rows;
}

function track(catalog,id) {
  const song = catalog.songsById.get(id);
  return {id, name:song.title, cover:song.cover?.startsWith('/media/') ? song.cover : ''};
}

function makeBoard(catalog, duel = false) {
  const min = duel ? 4 : 2;
  const all = shuffled(sessions(catalog).filter(row =>
    [...row.songs.values()].filter(cast => cast.size >= min).length >= 3));
  // Pick three distinct dates with at least three shared songs. A full
  // matching plus a disjoint alternate column are mandatory, even in practice.
  for (let a = 0; a < all.length; a++) {
    for (let b = a + 1; b < all.length; b++) {
      if (all[a].place.date === all[b].place.date) continue;
      const pair = [...all[a].songs.keys()].filter(id => all[a].songs.get(id).size >= min && all[b].songs.get(id)?.size >= min);
      if (pair.length < 3) continue;
      for (let c = b + 1; c < all.length; c++) {
        const rows = [all[a],all[b],all[c]];
        if (new Set(rows.map(x => x.place.date)).size < 3) continue;
        const common = shuffled(pair.filter(id => all[c].songs.get(id)?.size >= min));
        if (common.length < 3) continue;
        const ids = common.slice(0,3);
        const cells = rows.flatMap(r => ids.map(id => shuffled(r.songs.get(id))));
        const solution = solve(cells);
        if (!solution || !alternate(cells,solution)) continue;
        return { rows:rows.map(r => r.place), songs:ids.map(id => track(catalog,id)), cells };
      }
    }
  }
  assert(false,'暂时找不到符合条件的三场演出，请稍后再试',503);
}

function makeLinks(catalog) {
  const pool = sessions(catalog).filter(row => row.songs.size >= 9);
  let best, bestOverlap = -1;
  for (let attempt = 0; attempt < 80; attempt++) {
    const rows = shuffled(pool).slice(0,4);
    if (new Set(rows.map(x => x.place.date)).size < 4) continue;
    const used = new Set(), names = new Set(), cards = [];
    // Each card occurs only at its own show or at earlier shows. The last
    // show therefore has exactly four available songs. Removing that quartet
    // proves uniqueness recursively, while earlier shows can still be traps.
    for (const [i,row] of rows.entries()) {
      const choices = shuffled(row.songs.keys()).filter(id =>
        !used.has(id) && !rows.slice(i+1).some(r => r.songs.has(id)));
      const belongs = id => rows.flatMap((r,k) => r.songs.has(id) ? [k] : []);
      const shared = choices.find(id => belongs(id).length > 1);
      let added = 0;
      for (const id of [shared,...choices]) {
        if (!id || used.has(id)) continue;
        const item = track(catalog,id);
        if (names.has(item.name)) continue;
        used.add(id);
        names.add(item.name);
        cards.push({...item,group:i,shows:belongs(id)});
        if (++added === 4) break;
      }
      if (added < 4) break;
    }
    if (cards.length < 16) continue;
    const overlap = cards.filter(c => c.shows.length > 1).length;
    if (overlap <= bestOverlap) continue;
    const order = shuffled([0,1,2,3]);
    const permute = i => order.indexOf(i);
    best = {rows:order.map(i => rows[i].place),
      cards:shuffled(cards).map(item => ({...item,group:permute(item.group), shows:item.shows.map(permute).sort()}))};
    bestOverlap = overlap;
    if (overlap >= 3) break;
  }
  assert(best,'这一期节目单还没准备好，请稍后再试',503);
  return best;
}

function init(db) {
  if (initialized.has(db)) return;
  db.exec(`
    CREATE TABLE IF NOT EXISTS club_grid_puzzles (
      kind TEXT, day INTEGER, puzzle TEXT, PRIMARY KEY(kind,day)
    );
    CREATE TABLE IF NOT EXISTS club_grid_rooms (
      code TEXT PRIMARY KEY, host TEXT, guest TEXT, changed INTEGER, version INTEGER, game TEXT
    );
    CREATE INDEX IF NOT EXISTS grid_changed ON club_grid_rooms(changed);
  `);
  initialized.add(db);
}

function published(db, catalog, kind, requested) {
  const now = today();
  const date = requested ?? now;
  assert(Number.isInteger(date) && date <= now && date >= now - 30, '可以打开最近 30 天的题目');
  const day = kind === 'links' ? date - (date + 3) % 7 : date;
  const find = db.prepare('SELECT puzzle FROM club_grid_puzzles WHERE kind=? AND day=?');
  let row = find.get(kind,day);
  if (!row) {
    const puzzle = kind === 'links' ? makeLinks(catalog) : makeBoard(catalog);
    db.prepare('DELETE FROM club_grid_puzzles WHERE day < ?').run(now - 37);
    db.prepare('INSERT OR IGNORE INTO club_grid_puzzles VALUES (?,?,?)').run(kind,day,JSON.stringify(puzzle));
    row = find.get(kind,day);
  }
  return { ...JSON.parse(row.puzzle), day, today:now };
}

const ttl = 20 * 60_000;
function benches(game) {
  const available = new Set(game.board.cells.flat().filter(id => !game.state.slots.includes(id)));
  return game.board.cells.map(pool => {
    const left = shuffled(pool.filter(id => available.has(id)));
    const decoys = shuffled([...available].filter(id => !pool.includes(id)));
    return shuffled([...left.slice(0,2),...decoys,...left.slice(2)].slice(0,4));
  });
}

function room(db, catalog, action, data, user) {
  const now = Date.now();
  if (action === 'create') {
    db.prepare('DELETE FROM club_grid_rooms WHERE changed < ?').run(now - ttl);
    const count = db.prepare('SELECT count(*) n FROM club_grid_rooms WHERE host=? AND guest IS NULL').get(user).n;
    assert(count < 5,'还有未开局的房间，请先请朋友入场或稍后再试',429);
    const first = randomInt(2);
    const game = {board:makeBoard(catalog,true),state:start(first),deadline:0,rematch:[]};
    const insert = db.prepare('INSERT OR IGNORE INTO club_grid_rooms VALUES (?,?,NULL,?,1,?)');
    let code;
    do {
      code = String(randomInt(100000,1000000));
    } while (!insert.run(code,user,now,JSON.stringify(game)).changes);
    return {code,view:0,ready:false,version:1};
  }
  const code = data.code;
  assert(typeof code === 'string' && /^\d{6}$/.test(code),'请输入六位房间号');
  const row = db.prepare('SELECT * FROM club_grid_rooms WHERE code=? AND changed>=?').get(code,now-ttl);
  assert(row, '房间已关闭或过期，重新开一间吧',404);
  const game = JSON.parse(row.game);
  const view = row.host === user ? 0 : 1;
  let change = false;
  if (view === 1 && !row.guest && action === 'join') {
    row.guest = user;
    game.deadline = now + timeFor(game.state) * 1000;
    change = true;
  }
  assert(view === 0 || row.guest === user,'这间房已有两位玩家',403);
  const s = game.state;
  const active = row.guest && s.winner === null;
  if (active && now >= game.deadline) {
    while (s.winner === null && now >= game.deadline) {
      move(game.board,s,{kind:'time'});
      game.deadline += timeFor(s) * 1000;
    }
    change = true;
  } else if (action === 'play') {
    assert(active && data.version === row.version && view === s.turn,'轮次已改变，请看最新棋盘',409);
    assert(['pass','play','swap'].includes(data.kind) && move(game.board,s,data),'这手不能落在这里');
    game.deadline = now + timeFor(s) * 1000;
    change = true;
  } else if (action === 'rematch') {
    assert(s.winner !== null && data.version === row.version,'对局状态已更新',409);
    if (!game.rematch.includes(view)) game.rematch.push(view);
    if (game.rematch.length === 2) {
      game.state = start(1 - s.first);
      game.board = makeBoard(catalog,true);
      game.deadline = now + timeFor(game.state) * 1000;
      game.rematch = [];
    }
    change = true;
  } else if (action === 'leave') {
    if (!row.guest) {
      db.prepare('DELETE FROM club_grid_rooms WHERE code=? AND version=?').run(code,row.version);
      return {closed:true};
    }
    if (s.winner === null) {
      s.winner = 1 - view;
      s.departed = view;
      change = true;
    }
  }
  if (change) {
    game.options = benches(game);
    const result = db.prepare(`UPDATE club_grid_rooms SET changed=?,guest=?,game=?,version=version+1
      WHERE code=? AND version=?`).run(now,row.guest,JSON.stringify(game),code,row.version);
    assert(result.changes,'房间已更新，请重试',409);
    row.version++;
  }
  const {version} = row;
  const left = Math.max(0,game.deadline-now);
  if (action === 'status' && data.version === version) return {code,version,left};
  if (!row.guest) return {code,version,view,ready:false};
  // Never send the remaining answers to a room participant.
  const {rows,songs} = game.board;
  return {code,version,view,left,ready:true,board:{rows,songs,options:game.options},state:game.state,rematch:game.rematch};
}

module.exports = async function grid({action, data, user, db, catalog}) {
  init(db);
  if (action === 'daily' || action === 'links') return published(db,catalog,action,data.day);
  if (action === 'practice') return data.links ? makeLinks(catalog) : makeBoard(catalog, !!data.duel);
  assert(['create','join','play','status','rematch','leave'].includes(action),'找不到这项操作',404);
  return room(db,catalog,action,data,user);
};
