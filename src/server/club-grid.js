'use strict';

const { randomInt, randomUUID } = require('node:crypto');
const { selfPickUma } = require('../../data/sources/battle/allowlists.json');
const { solve, alternate, partitions, start, move, timeFor } = require('../web/frontend/club/grid-rules.js');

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
  const day = today();
  const cache = sessionCache.get(catalog);
  if (cache?.day === day) return cache.rows;
  const rows = [];
  for (const {data:event} of catalog.eventRows) {
    const title = event?.title_zh || event?.title;
    if (!event?.id || !title || event.schedule_status === 'cancelled' || !Array.isArray(event.sessions)) continue;
    for (const session of event.sessions) {
      if (!session?.id || session.schedule_status === 'cancelled' ||
        (session.setlist_status && session.setlist_status !== 'verified') || !Array.isArray(session.performances)) continue;
      const date = session.date || (event.sessions.length === 1 && !event.end_date && event.date);
      const time = Date.parse(date);
      if (!Number.isFinite(time) || time >= day * DAY || new Date(time).toISOString().slice(0,10) !== date) continue;
      const songs = new Map(), evidence = new Map(), partial = new Set();
      for (const [i,record] of session.performances.entries()) {
        const id = record?.song_id;
        if (!id || !catalog.songsById.get(id)?.title || record.medley || record.schedule_status === 'cancelled') continue;
        const participants = songs.get(id) || new Set();
        const credits = evidence.get(id) || [];
        const cast = [];
        // Attendance alone is not evidence of singing this particular song.
        if (!Array.isArray(record.character_ids) || !record.character_ids.length) partial.add(id);
        else for (const char of record.character_ids) {
          const person = catalog.charactersById.get(char);
          if (!person) partial.add(id);
          else if (eligible.has(char) && person.role_type === 'uma') {
            participants.add(char);
            cast.push(char);
          }
        }
        credits.push({position:record.setlist_no || i+1,version:record.version_id,cast:[...new Set(cast)]});
        evidence.set(id,credits);
        songs.set(id,participants);
      }
      if (songs.size < 3) continue;
      const label = session.label || '';
      rows.push({ songs, evidence, partial, place:{event:event.id, session:session.id, date,
        name:label && !title.includes(label) ? title + '（' + label + '）' : title} });
    }
  }
  sessionCache.set(catalog, {day, rows});
  return rows;
}

const hasCover = song => song.cover?.startsWith('/media/') && !song.cover.endsWith('/placeholder.webp');

function track(catalog,id) {
  const song = catalog.songsById.get(id);
  return {id, name:song.title, cover:hasCover(song) ? song.cover : ''};
}

function* triples(ids) {
  for (let a=0; a<ids.length-2; a++) for (let b=a+1; b<ids.length-1; b++) {
    for (let c=b+1; c<ids.length; c++) yield [ids[a],ids[b],ids[c]];
  }
}

function makeBoard(catalog, duel = false, previous) {
  const repeated = new Set(previous?.songs?.map(song=>song.id));
  let best, overlap = Infinity, reviewed = 0;
  let attempts = 0;
  const min = duel ? 4 : 2;
  const all = shuffled(sessions(catalog).filter(row =>
    [...row.songs.values()].filter(cast => cast.size >= min).length >= 3));
  const playable = (row,id) => row.songs.get(id)?.size >= min && (!duel || !row.partial.has(id)) &&
    hasCover(catalog.songsById.get(id));
  // Pick three distinct dates with at least three shared songs. A full
  // matching plus a disjoint alternate column are mandatory, even in practice.
  for (let a = 0; a < all.length; a++) {
    for (let b = a + 1; b < all.length; b++) {
      if (all[a].place.date === all[b].place.date) continue;
      const pair = [...all[a].songs.keys()].filter(id => playable(all[a],id) && playable(all[b],id));
      if (pair.length < 3) continue;
      for (let c = b + 1; c < all.length; c++) {
        const rows = [all[a],all[b],all[c]];
        if (new Set(rows.map(x => x.place.date)).size < 3) continue;
        const common = shuffled(pair.filter(id => playable(all[c],id)));
        if (previous) common.sort((a,b)=>repeated.has(a)-repeated.has(b));
        if (common.length < 3) continue;
        // A long setlist must not consume the entire search on one trio
        // with the same undersized cast. Try other dates before giving up.
        let sampled = 0;
        for (const ids of triples(common)) {
          if (++sampled > 12) break;
          if (++attempts>512) {
            if (best) return best;
            assert(false,'还在核对可用的节目单，请再试一次',503);
          }
          const songs = ids.map(id => track(catalog,id));
          if (new Set(songs.map(s => s.name)).size < 3) continue;
          const cells = rows.flatMap(r => ids.map(id => shuffled(r.songs.get(id))));
          const solution = solve(cells);
          if (!solution || !alternate(cells,solution)) continue;
          const evidence = rows.flatMap(r => ids.map(id => ({partial:r.partial.has(id),credits:r.evidence.get(id)})));
          const candidate = { rows:rows.map(r => r.place), songs, cells, evidence };
          if (!previous) return candidate;
          const shared = ids.filter(id=>repeated.has(id)).length + rows.filter(r=>
            previous.rows.some(p=>p.session===r.place.session && p.event===r.place.event)).length;
          if (shared < overlap) { best = candidate; overlap = shared; }
          if (!overlap || ++reviewed===8) return best;
          break;
        }
      }
    }
  }
  if (best) return best;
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
        !used.has(id) && hasCover(catalog.songsById.get(id)) && !rows.slice(i+1).some(r => r.songs.has(id)));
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
    if (cards.length < 16 || partitions(cards,[],2).length !== 1) continue;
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

function storedPuzzle(db,kind,day) {
  const row = db.prepare('SELECT puzzle FROM club_grid_puzzles WHERE kind=? AND day=?').get(kind,day);
  return row ? {revision:'original',...JSON.parse(row.puzzle),day,today:today()} : null;
}

function validateLetter(db,face,secret,reply) {
  init(db);
  assert(Number.isInteger(face?.day) && (!Object.hasOwn(face,'revision') || typeof face.revision==='string') && Object.keys(face).every(key => ['day','revision'].includes(key)), '请重新打开题盘');
  const puzzle = storedPuzzle(db,'daily',face.day);
  assert(puzzle && (!face.revision ? puzzle.revision === 'original' : face.revision === puzzle.revision),'原题已失效',404);
  if (reply === undefined) assert(face.day >= today()-30 && face.day <= today(),'请重新打开今日题盘');
  for (const result of reply === undefined ? [secret] : [secret,reply]) {
    const slots = result?.slots;
    assert(Array.isArray(slots) && slots.length === 9 && new Set(slots).size === 9 &&
      slots.every((id,i) => typeof id === 'string' && puzzle.cells[i].includes(id)) &&
      Object.keys(result).length === 1,'请按节目单排好九位不同的马娘');
  }
}

function published(db, catalog, kind, requested, invite) {
  const now = today();
  const date = requested ?? now;
  if (kind === 'daily' && invite) {
    const letter = db.prepare("SELECT face FROM club_letters WHERE id=? AND game='grid' AND created>=?")
      .get(invite,Date.now()-30*DAY);
    const face = letter && JSON.parse(letter.face);
    const puzzle = face && face.day === date && storedPuzzle(db,kind,date);
    assert(puzzle && puzzle.revision === (face.revision || 'original'),'邀请已失效，或原题暂时不能核对',404);
    return puzzle;
  }
  assert(Number.isInteger(date) && date <= now && date >= now - 30, '可以打开今天至30天前的题目');
  const day = kind === 'links' ? date - (date + 3) % 7 : date;
  const existing = storedPuzzle(db,kind,day);
  if (existing) return existing;
  const puzzle = kind === 'links' ? makeLinks(catalog) : makeBoard(catalog,false,storedPuzzle(db,kind,day-1));
  puzzle.revision = randomUUID();
  // A player can send a 30-day invitation for a 30-day-old board.
  db.prepare('DELETE FROM club_grid_puzzles WHERE day < ?').run(now - 60);
  db.prepare('INSERT OR IGNORE INTO club_grid_puzzles VALUES (?,?,?)').run(kind,day,JSON.stringify(puzzle));
  return storedPuzzle(db,kind,day);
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

function blankTurn(game) {
  game.openAt = game.deadline = 0;
  game.prepared = [];
  game.options = benches(game);
}

const token = value => typeof value === 'string' && /^[a-zA-Z0-9_-]{16,64}$/.test(value);
const refresh = () => assert(false,'棋盘已更新，请看这一手',409);

function createRoom(db,catalog,user,data,now) {
  assert(token(data.client) && token(data.request),'请重新打开双人抢格');
  // An identical create after a lost response must find the original seat
  // even if another process has already admitted the guest.
  const existing = db.prepare("SELECT code FROM club_grid_rooms WHERE host=? AND changed>=? AND json_extract(game,'$.request')=?");
  const find = () => existing.get(user,now-ttl,data.request)?.code;
  const previous = find();
  if (previous) return previous;
  const board = makeBoard(catalog,true);
  const game = {board,state:start(randomInt(2)),match:randomUUID(),rematch:[],seats:[data.client],request:data.request,receipts:[]};
  blankTurn(game);
  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare('DELETE FROM club_grid_rooms WHERE changed < ?').run(now - ttl);
    let code = find();
    if (!code) {
      const count = db.prepare('SELECT count(*) n FROM club_grid_rooms WHERE host=? AND guest IS NULL').get(user).n;
      assert(count < 5,'还有未开局的房间，请先请朋友入场或稍后再试',429);
      const insert = db.prepare('INSERT OR IGNORE INTO club_grid_rooms VALUES (?,?,NULL,?,1,?)');
      do {
        code = String(randomInt(100000,1000000));
      } while (!insert.run(code,user,now,JSON.stringify(game)).changes);
    }
    db.exec('COMMIT');
    return code;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function room(db, catalog, action, data, user) {
  const now = Date.now();
  const code = action === 'create' ? createRoom(db,catalog,user,data,now) : data.code;
  assert(typeof code === 'string' && /^\d{6}$/.test(code),'请输入六位房间号');
  const row = db.prepare('SELECT * FROM club_grid_rooms WHERE code=? AND changed>=?').get(code,now-ttl);
  assert(row, '房间已关闭或过期，重新开一间吧',404);
  const game = JSON.parse(row.game);
  const view = row.host === user ? 0 : 1;
  assert(view === 0 || row.guest === user || (!row.guest && action === 'join'),'这间房已经满了',403);
  const s = game.state;
  // Rooms opened by the previous release keep their old clients and deadlines.
  const legacy = !game.match;
  const current = () => data.version === row.version && (legacy || data.match === game.match && data.turn === s.history.length);
  const receipt = game.receipts?.[view];
  let change = false;
  if (view === 1 && !row.guest && action === 'join') {
    assert(legacy || token(data.client),'请重新打开房间链接');
    row.guest = user;
    if (legacy) game.deadline = now + timeFor(s) * 1000;
    else game.seats[1] = data.client;
    change = true;
  }
  const owns = () => legacy || game.seats[view] === data.client;
  const active = row.guest && s.winner === null;
  const grace = legacy ? 0 : game.transit || 0;
  const expired = active && game.deadline && now >= game.deadline + grace;
  const duplicate = action === 'play' && receipt && receipt.id === data.intent && receipt.match === data.match;
  if (action === 'takeover') {
    if (legacy || !current() || !token(data.client)) refresh();
    if (!owns()) {
      game.seats[view] = data.client;
      if (!game.deadline) game.prepared = game.prepared.filter(n => n !== view);
      change = true;
    }
  } else if (!['status','join','create'].includes(action) && !owns()) {
    refresh();
  } else if (duplicate) {
    // The stored receipt wins, even if the retry carries a different choice.
  } else if (expired) {
    // Only an online acting seat can report an idle timeout. If connectivity
    // is uncertain, preserve this board for recovery under the room's TTL.
    if (legacy || (view === s.turn && owns() && action === 'status' && current() && data.idle)) {
      move(game.board,s,{kind:'time'});
      if (legacy) game.deadline = now + timeFor(s)*1000;
      else blankTurn(game);
      change = true;
    } else if (action === 'play') refresh();
    else if (action === 'leave' && current()) {
      s.winner = 1 - view;
      s.departed = view;
      change = true;
    }
  } else if (action === 'ready') {
    if (!active || legacy || data.match !== game.match || data.turn !== s.history.length) refresh();
    if (!game.deadline && !game.prepared.includes(view) && (!s.history.length || view === s.turn)) {
      game.prepared.push(view);
      if (game.prepared.length === 2 || s.history.length) {
        // Opening lead covers one preparation poll. Transit is bounded by
        // the latest measured round trip and never changes the visible turn.
        const sample = Number.isFinite(data.rtt) ? data.rtt : 0;
        game.transit = Math.round(Math.min(600,Math.max(200,sample*2)));
        game.openAt = now + (s.history.length ? game.transit : 900 + game.transit);
        game.deadline = game.openAt + timeFor(s)*1000;
      }
      change = true;
    }
  } else if (action === 'play') {
    if (!current() || !active || view !== s.turn || !game.deadline) refresh();
    if (!legacy) {
      if (now < game.openAt || !token(data.intent) || !Number.isFinite(data.at) || data.at < game.openAt ||
        data.at >= game.deadline || data.at > now + grace || (now>=game.deadline && now-data.at>grace)) refresh();
      if (data.kind === 'play') {
        const person = catalog.charactersById.get(data.id);
        assert(game.board.cells.some(pool => pool.includes(data.id)) ||
          (eligible.has(data.id) && person?.role_type === 'uma'),'请重新选一位马娘');
      }
    }
    assert(['pass','play','swap'].includes(data.kind) && move(game.board,s,data),'这手不能落在这里');
    if (legacy) game.deadline = now + timeFor(s)*1000;
    else {
      const hand = s.history.at(-1);
      hand.elapsed = Math.round(data.at - game.openAt);
      game.receipts[view] = {id:data.intent,match:game.match,turn:data.turn,at:data.at};
      blankTurn(game);
    }
    change = true;
  } else if (action === 'rematch') {
    if (!current() || s.winner === null || s.departed !== undefined) refresh();
    if (!game.rematch.includes(view)) {
      game.rematch.push(view);
      change = true;
    }
    if (game.rematch.length === 2) {
      game.state = start(1 - s.first);
      game.board = makeBoard(catalog,true,game.board);
      game.rematch = [];
      if (legacy) game.deadline = now + timeFor(game.state) * 1000;
      else {
        game.match = randomUUID();
        game.receipts = [];
        blankTurn(game);
      }
    }
  } else if (action === 'leave') {
    if (!current()) refresh();
    if (!row.guest) {
      if (!db.prepare('DELETE FROM club_grid_rooms WHERE code=? AND version=? AND guest IS NULL').run(code,row.version).changes) refresh();
      return {closed:true};
    }
    if (s.winner === null) {
      s.winner = 1 - view;
      s.departed = view;
      change = true;
    }
  }
  if (change) {
    if (legacy) game.options = benches(game);
    const result = db.prepare(`UPDATE club_grid_rooms SET changed=?,guest=?,game=?,version=version+1
      WHERE code=? AND version=?`).run(now,row.guest,JSON.stringify(game),code,row.version);
    if (!result.changes) refresh();
    row.version++;
  }
  const {version} = row;
  const header = {code,version,view,match:game.match,readOnly:!owns(),serverTime:now,openAt:game.openAt,
    deadline:game.deadline,left:Math.max(0,game.deadline-now),receipt:game.receipts?.[view]};
  if (action === 'status' && data.version === version && data.match === game.match) return header;
  if (!row.guest) return {...header,ready:false};
  // The full answer pool and the other player's failed guesses stay private.
  const {rows,songs,cells} = game.board;
  const slots = game.state.slots;
  const blocked = cells.flatMap((pool,i) => !slots[i] && pool.every(id=>slots.includes(id)) ? [i] : []);
  return {...header,ready:true,board:{rows,songs,options:game.options,blocked},
    state:game.state,rematch:game.rematch,prepared:game.prepared};
}

module.exports = async function grid({action, data, user, db, catalog}) {
  init(db);
  if (action === 'daily' || action === 'links') return published(db,catalog,action,data.day,data.invite);
  if (action === 'practice') return data.links ? makeLinks(catalog) : makeBoard(catalog, !!data.duel);
  assert(['create','join','ready','takeover','play','status','rematch','leave'].includes(action),'找不到这项操作',404);
  return room(db,catalog,action,data,user);
};

module.exports.validateLetter = validateLetter;
