'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomBytes, createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const { songAnswer } = require('../battle/server/battle-store');
const { battleRoster, characterAliases } = require('../battle/server/battle-catalog');
const cup = require('./club-cup');
const { checkDiner } = require('./club-diner');
const { validateStudio } = require('./club-studio');

const invitationModes = {
  cup:['guess','match'], grid:['daily'], diner:['friend','kitchen'],
  coach:['friend'], poster:['duo','solo','seats']
};
const ticket = () => randomBytes(16).toString('base64url');
const day = 86_400_000;
const object = value => value && typeof value === 'object' && !Array.isArray(value);
function check(ok, message = '请检查邀请内容', status = 400) {
  if (!ok) throw Object.assign(new Error(message), {status});
}
function packed(data) {
  const value = JSON.stringify(data ?? {});
  check(object(data ?? {}) && Buffer.byteLength(value) <= 6144, '内容太长了，请缩短后再发');
  return value;
}

// All slots see the same inbox. Each recipient can only read their own response.
function open(file) {
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA busy_timeout=2500;
    PRAGMA journal_mode=WAL;
    PRAGMA foreign_keys=ON;
    CREATE TABLE IF NOT EXISTS club_letters (
      id TEXT PRIMARY KEY, author TEXT, game TEXT, mode TEXT, title TEXT,
      created INTEGER, face TEXT, sealed TEXT
    );
    CREATE INDEX IF NOT EXISTS club_author ON club_letters(author, created);
    CREATE INDEX IF NOT EXISTS club_date ON club_letters(created);
    CREATE TABLE IF NOT EXISTS club_replies (
      id TEXT PRIMARY KEY, letter TEXT REFERENCES club_letters(id) ON DELETE CASCADE,
      player TEXT, created INTEGER, answer TEXT, UNIQUE(letter,player)
    );
    CREATE TABLE IF NOT EXISTS club_submissions (
      author TEXT, request TEXT, letter TEXT UNIQUE REFERENCES club_letters(id) ON DELETE CASCADE,
      PRIMARY KEY(author,request)
    );
    CREATE INDEX IF NOT EXISTS club_sender ON club_replies(player, created);
  `);
  return db;
}

function atomic(db,run) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result=run();
    db.exec('COMMIT');
    return result;
  } catch(error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function validate(db,data,characters,songs,reply) {
  if (data.game==='cup') {
    if (reply) return cup.validateReply(reply,data,data.publicData);
    return cup.validateLetter(data,characters,songs);
  }
  if (data.game==='grid') require('./club-grid').validateLetter(db,data.publicData,data.secret,reply);
  else if (data.game==='diner') checkDiner(data.mode,data.publicData,data.secret,reply);
  else return validateStudio(data,characters,songs,reply);
  return reply;
}

function letters(db, user, action, data, characters, songs) {
  const now = Date.now();
  const cutoff = now - 30 * day;
  if (action === 'create') {
    check(typeof data.game === 'string' && Object.hasOwn(invitationModes,data.game) && invitationModes[data.game].includes(data.mode));
    check(typeof data.title === 'string' && data.title.trim().length && data.title.length <= 80);
    const request=data.createId;
    if(request!=null) check(typeof request==='string' && /^[\w-]{8,80}$/.test(request));
    return atomic(db,()=>{
      db.prepare('DELETE FROM club_letters WHERE created < ?').run(cutoff);
      if(request) {
        const sent=db.prepare('SELECT letter FROM club_submissions WHERE author=? AND request=?').get(user,request);
        if(sent) return {id:sent.letter};
      }
      packed(data.publicData); packed(data.secret);
      validate(db,data,characters,songs);
      const insert=db.prepare('INSERT INTO club_letters VALUES (?,?,?,?,?,?,?,?)');
      if(data.game==='cup' && data.relay) {
        const relay=ticket();
        insert.run(relay,user,'poster','duo','给你留了半个舞台',now,
          packed({format:'portrait',color:'moon',slots:[data.relay]}),'{}');
        data.secret.poster=relay;
      }
      const id=ticket();
      insert.run(id,user,data.game,data.mode,data.title.trim(),now,packed(data.publicData),packed(data.secret));
      if(request) db.prepare('INSERT INTO club_submissions VALUES (?,?,?)').run(user,request,id);
      return {id};
    });
  }
  if (action === 'inbox') {
    const sent = db.prepare(`SELECT l.id,l.title,l.mode,l.game,l.created,
      (SELECT count(*) FROM club_replies r WHERE r.letter=l.id) AS total
      FROM club_letters l WHERE author=? AND created>=? ORDER BY l.created DESC LIMIT 60`).all(user,cutoff);
    const received = db.prepare(`SELECT l.id,l.title,l.mode,l.game,r.id AS response,r.created
      FROM club_letters l JOIN club_replies r ON r.letter=l.id
      WHERE l.author=? AND l.created>=? ORDER BY r.created DESC LIMIT 100`).all(user,cutoff);
    const played = db.prepare(`SELECT l.id,l.title,l.mode,l.game,r.created
      FROM club_replies r JOIN club_letters l ON r.letter=l.id
      WHERE r.player=? AND l.created>=? ORDER BY r.created DESC LIMIT 40`).all(user,cutoff);
    return {sent,received,played};
  }
  check(typeof data.id === 'string');
  const row = db.prepare('SELECT * FROM club_letters WHERE id=? AND created>=?').get(data.id,cutoff);
  check(row,'邀请已撤回或超过 30 天，开一局新的吧',404);
  const owner = row.author === user;
  if (action === 'revoke') {
    check(owner,'只有出题人能撤回邀请',403);
    return atomic(db,()=>{
      const linked = row.game === 'cup' && JSON.parse(row.sealed).poster;
      if (typeof linked === 'string' && linked) {
        db.prepare("DELETE FROM club_letters WHERE id=? AND author=? AND game='poster'").run(linked,user);
      }
      db.prepare('DELETE FROM club_letters WHERE id=? AND author=?').run(row.id,user);
      return {removed:true};
    });
  }
  const publicData = JSON.parse(row.face);
  if (action === 'reply') {
    check(!owner,'这是你发出的邀请，请把链接交给朋友',409);
    atomic(db,()=>{
      if (db.prepare('SELECT 1 FROM club_replies WHERE letter=? AND player=?').get(row.id,user)) return;
      check(object(data.reply));
      packed(data.reply);
      check(db.prepare('SELECT 1 FROM club_letters WHERE id=?').get(row.id),'邀请已撤回',404);
      const reply=validate(db,{...row,publicData,secret:JSON.parse(row.sealed)},characters,songs,data.reply);
      db.prepare('INSERT INTO club_replies VALUES (?,?,?,?,?)').run(ticket(),row.id,user,now,packed(reply));
    });
  }
  const answer = db.prepare('SELECT player,answer FROM club_replies WHERE letter=? AND player=?').get(row.id,user);
  const response = owner && typeof data.response === 'string' &&
    db.prepare('SELECT player,answer FROM club_replies WHERE letter=? AND id=?').get(row.id,data.response);
  if(owner && data.response) check(response,'没有找到这封回信',404);
  const result={id:row.id,created:row.created,game:row.game,mode:row.mode,title:row.title,publicData,owner,
    secret:owner || answer ? JSON.parse(row.sealed) : null, reply:answer ? JSON.parse(answer.answer) : null,
    response:response ? JSON.parse(response.answer) : null};
  if(row.game==='cup' && (result.reply || result.response) && Array.isArray(result.secret?.votes)) {
    result.comparison=cup.compareLetter(row.mode,result.secret,result.reply || result.response);
    if(row.mode==='match') result.comparison.again=cup.compareAgain(db,row,answer || response,cutoff);
  }
  if(result.secret) delete result.secret.previous;
  return result;
}

function createClub({ store, catalogStore, standPortraits, DATA_DIR, json, readBody, clubFile }) {
  const rules = battleRoster(DATA_DIR);
  const file = clubFile ?? (process.env.NEWS_RUNTIME_DIR
    ? path.join(process.env.NEWS_RUNTIME_DIR, 'battle', 'club.sqlite') : ':memory:');
  let db;
  const bursts = new Map();
  function limit(ip, kind, count) {
    const key = kind + ':' + ip;
    const now = Date.now();
    if (!bursts.has(key) || bursts.get(key).until <= now) {
      if (bursts.size > 4096) for (const [k,v] of bursts) if (v.until <= now) bursts.delete(k);
      bursts.set(key,{until:now+60_000,total:0});
    }
    check(++bursts.get(key).total <= count,'操作太频繁了，请稍后再试',429);
  }
  const rosters = new WeakMap();
  async function characterList(catalog) {
    const portraits = await standPortraits?.().catch(() => null);
    const cached = rosters.get(catalog);
    if (cached && cached.portraits === portraits) return cached.rows;
    const files = new Set(fs.readdirSync(path.join(DATA_DIR,'../media/characters/illustrations')));
    const rows = [...catalog.charactersById.values()].filter(rules.canPick).map(c => ({
      costume:!!store.portrait(c.id),
      schoolHD:portraits?.get(c.id)?.schoolHD || null,
      costumeHD:portraits?.get(c.id)?.costumeHD || null,
      id:c.id,name:c.zh || c.ja,jp:c.ja,en:c.en,cv:c.cv,cv_zh:c.cv_zh,aliases:characterAliases(c),color:c.main,birth:c.birth,avatar:c.av || c.img,
      art:files.has(c.id+'.png') ? '/media/characters/illustrations/'+c.id+'.png' : c.img || c.av
    }));
    rosters.set(catalog,{portraits,rows});
    return rows;
  }
  async function handle(req,res,action,owner,user) {
    try {
      if (action.startsWith('listen/') && req.method === 'GET') {
        limit(owner.ip,'play',120);
        return await cup.listen(store,action.slice(7),res,new URL(req.url,'http://club').searchParams.get('v'),req.headers.range);
      }
      check(req.method === 'POST','请重新打开内测链接',405);
      limit(owner.ip,'api',600);
      const data = await readBody(req);
      check(object(data));
      const scope=createHash('sha256').update('club/'+user).digest('base64url').slice(0,22);
      check(data.scope==null || data.scope===scope,'当前身份已变化，请重新打开游戏',412);
      if(action==='identity') return json(res,200,{scope});
      if (action === 'start') {
        const catalog = await catalogStore.get();
        const songs = data.game==='cup' ? cup.songsFor(store) : data.game==='poster' ? store.pool({mode:'song'}).map(row => ({
          id:row.id, name:row.label, zh:songAnswer(row).zh, art:row.detail.cover || row.coverPreview,
          avatar:row.coverPreview || row.detail.cover, album:row.detail.album_name,
          cast:row.detail.character_ids || [], year:row.detail.year
        })) : [];
        return json(res,200,{scope,characters:await characterList(catalog),songs,favorite:owner.account?.favoriteCharacterId});
      }
      db ??= open(file);
      if (action.startsWith('grid/')) {
        if (action==='grid/create' || action==='grid/practice') limit(owner.ip,'board',60);
        const grid = require('./club-grid');
        const result = await grid({action:action.slice(5), data,user,db,catalog:await catalogStore.get()});
        return json(res,200,result);
      }
      check(['create','open','revoke','inbox','reply'].includes(action),'邀请操作不存在',404);
      if (['create','reply'].includes(action)) limit(owner.ip,'write',50);
      const game=action==='reply' && typeof data.id==='string'
        ? db.prepare('SELECT game FROM club_letters WHERE id=?').get(data.id)?.game : data.game;
      const studio=['create','reply'].includes(action) && ['poster','cup','coach'].includes(game);
      const characters=studio ? await characterList(await catalogStore.get()) : [];
      const songs=studio && game==='cup' ? cup.songsFor(store) :
        studio && game==='poster' ? store.pool({mode:'song'}).map(r=>({id:r.id,cast:r.detail.character_ids || []})) : [];
      return json(res,200,letters(db,user,action,data,characters,songs));
    } catch (error) {
      if (!error.status || error.code) throw error;
      if (!res.destroyed && !res.headersSent) json(res,error.status,{message:error.message});
    }
  }
  return {handle,close:()=>db?.close()};
}
module.exports = {createClub};
