const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const manifestNames = { song: 'song_pool', 'chara-solo': 'solo_manifest', 'chara-voice': 'voice_manifest', models: 'model_manifest' };
const modes = ['chara-solo', 'chara-voice', 'song'];
const plays = ['standard', 'challenge', 'race'];
const timeLimits = [10, 5, 2];
const answerModes = ['choice', 'blind'];
const audioTypes = { '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav',
  '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.webm': 'audio/webm' };
const assetTypes = { ...audioTypes, '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream', '.umac': 'application/octet-stream',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
const songDetailFields = [
  'cover', 'album_id', 'album_name', 'release_series', 'tier', 'year', 'character_ids',
  'voice_actor_ids', 'creator_ids', 'performance_count', 'audio_url',
];

function fail(status, code) {
  throw Object.assign(new Error(code), { status, code });
}

function enumValue(values, value, fallback) {
  if (value === undefined) return fallback;
  if (!values.includes(value)) fail(400, 'invalid_config');
  return value;
}

function configFrom(input, base = {}) {
  const config = {
    mode: enumValue(modes, input.mode, base.mode ?? 'song'),
    play: enumValue(plays, input.play, base.play ?? 'standard'),
    timeLimit: enumValue(timeLimits, input.timeLimit, base.timeLimit ?? 10),
    answerMode: enumValue(answerModes, input.answerMode, base.answerMode ?? 'choice'),
    count: enumValue([10, 30, 50], input.count, base.count ?? 10),
    lives: enumValue([1, 3], input.lives, base.lives ?? 1),
    segment: enumValue(['intro', 'random'], input.segment, base.segment ?? 'intro'),
  };
  const filters = input.filters === undefined ? base.filters ?? {} : input.filters;
  if (!filters || typeof filters !== 'object' || Array.isArray(filters) ||
      Object.entries(filters).length > 8 || Object.entries(filters).some(([k, v]) =>
        !/^[a-z][a-z0-9_-]{0,31}$/i.test(k) || typeof v !== 'string' || v.length > 80)) fail(400, 'invalid_filters');
  config.filters = Object.fromEntries(Object.entries(filters).sort(([a], [b]) => a.localeCompare(b)));
  return config;
}

function partition(config) {
  return [config.mode, config.play, config.timeLimit, config.answerMode].join(':');
}

function assetPath(root, name, types = audioTypes) {
  if (typeof name !== 'string' || !name || /[\\:\0]/.test(name) ||
      name.split('/').some(part => !part || part.startsWith('.'))) return null;
  const type = types[path.extname(name).toLowerCase()];
  if (!type) return null;
  try {
    const base = fs.realpathSync(root);
    const file = fs.realpathSync(path.join(base, name));
    const relative = path.relative(base, file);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return null;
    const stat = fs.statSync(file);
    return stat.isFile() && stat.size > 0 ? { file, size: stat.size, type } : null;
  } catch { return null; }
}

function resultMetadata(mode, row, id, track) {
  if (mode === 'song') {
    const lyrics = Array.isArray(row.lyric_snippets) ? row.lyric_snippets : [];
    return {
      ...Object.fromEntries(songDetailFields.map(key => [key, row[key] ?? null])),
      track_id: track || null,
      lyric_snippet: lyrics.map(line => typeof line === 'string' ? line : line?.text)
        .filter(line => typeof line === 'string' && line.trim()).slice(0, 2).join('\n'),
    };
  }
  if (mode === 'chara-solo') {
    return { live_id: row.live_id ?? row.group ?? null, song_id: row.song_id ?? row.songId ?? null,
      song_title: row.song_title ?? null };
  }
  return { japanese: row.japanese ?? '', chinese: row.chinese ?? '',
    category: row.category ?? null, character_id: id };
}

function parseManifest(raw, mode, root, names) {
  const rows = Array.isArray(raw) ? raw : raw?.items ?? raw?.entries ?? raw?.tracks ?? raw?.songs ?? raw?.voices ?? raw?.models;
  if (!Array.isArray(rows)) return [];
  const entries = rows.flatMap(row => {
    if (mode === 'chara-solo' && Array.isArray(row?.singers)) {
      return row.singers.map(singer => ({
        ...singer, live_id: row.live_id, song_id: row.song_id, song_title: row.title ?? row.song_title,
        group: row.live_id || row.song_id, oke: row.oke_path,
      }));
    }
    if (mode === 'models' && Array.isArray(row?.variants)) {
      return row.variants.map((variant, index) => ({
        ...variant, id: row.character_id + ':' + (index + 1), characterId: row.character_id,
      }));
    }
    return [row];
  });
  return entries.flatMap(row => {
    if (!row || typeof row !== 'object') return [];
    const ans = row.answerId ?? (mode === 'song' ? row.songId ?? row.song_id : row.characterId ?? row.character_id) ?? row.id;
    const id = ['string', 'number'].includes(typeof ans) ? String(ans) : '';
    const label = row.label ?? row.title ?? row.characterName ?? row.character_name ?? row.name ??
      (mode === 'song' ? id : names.get(id) ?? id);
    if (!id || typeof label !== 'string' || !label || label.length > 180 || id.length > 180) return [];
    if (mode === 'models') {
      const asset = row.asset ?? row.file ?? row.path;
      if (!assetPath(root, asset, assetTypes)) return [];
      return [{ id: String(row.id ?? id), characterId: id, label, asset, outfit: row.outfit ?? '' }];
    }
    const track = String(row.trackId ?? row.track_id ?? '');
    const file = row.file ?? row.path ?? row.asset ?? row.audio_path;
    const source = mode === 'song' && /^\d{1,16}$/.test(track) ? { track } : file && assetPath(root, file) ? { file } : null;
    if (!source) return [];
    const oke = row.oke ?? row.oke_file;
    const group = row.group ?? row.songId ?? row.song_id;
    const dimensions = mode === 'song' ? ['year', 'release_series', 'works', 'tier', 'character_ids'] :
      mode === 'chara-voice' ? ['category', 'character_id'] : ['character_id'];
    const filters = Object.fromEntries(dimensions.filter(key => row[key] != null).map(key => [key, row[key]]));
    return [{
      id, label, source, group: group == null ? '' : String(group),
      oke: oke && assetPath(root, oke) ? { file: oke } : undefined,
      filters: { ...filters, ...row.filters },
      detail: resultMetadata(mode, row, id, track),
    }];
  });
}

function compareScores(a, b) {
  return b.score - a.score || b.correct - a.correct ||
    a.elapsedMs - b.elapsedMs || a.finishedAt - b.finishedAt;
}

function jsonRuntime(file) {
  function read() {
    try { return JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      return { scores: [], audits: [] };
    }
  }
  function update(fn) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const lockPath = file + '.lock';
    const lock = fs.openSync(lockPath, 'wx', 0o600);
    const temp = file + '.' + randomUUID() + '.tmp';
    try {
      const data = read();
      fn(data);
      fs.writeFileSync(temp, JSON.stringify(data), { mode: 0o600, flag: 'wx', flush: true });
      fs.renameSync(temp, file);
    } finally {
      fs.closeSync(lock);
      fs.rmSync(lockPath, { force: true });
      fs.rmSync(temp, { force: true });
    }
  }
  return {
    addScore(runId, key, row) {
      update(data => {
        if (data.scores.some(item => item.runId === runId)) return;
        const best = [...data.scores.filter(item => item.key === key), { runId, key, ...row }]
          .sort(compareScores).slice(0, 1000);
        data.scores = [...data.scores.filter(item => item.key !== key), ...best];
      });
    },
    addAudit(row) {
      update(data => { data.audits = [...data.audits.slice(-4999), row]; });
    },
    top(key, limit) { return read().scores.filter(row => row.key === key).sort(compareScores).slice(0, limit); },
  };
}

function sqliteRuntime(file, DatabaseSync) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec(`
    PRAGMA busy_timeout = 3000;
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS battle_scores (
      run_id TEXT PRIMARY KEY, partition TEXT NOT NULL, score INTEGER NOT NULL,
      correct INTEGER NOT NULL, elapsed_ms INTEGER NOT NULL, finished_at INTEGER NOT NULL,
      account_id TEXT, guest_id TEXT, payload TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS battle_scores_partition ON battle_scores
      (partition, score DESC, correct DESC, elapsed_ms, finished_at);
    CREATE TABLE IF NOT EXISTS battle_audits (
      id INTEGER PRIMARY KEY, at INTEGER NOT NULL, event TEXT NOT NULL,
      account_id TEXT, guest_id TEXT, payload TEXT NOT NULL
    );
  `);
  const score = db.prepare('INSERT OR IGNORE INTO battle_scores VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  const top = db.prepare(`SELECT payload FROM battle_scores WHERE partition = ?
    ORDER BY score DESC, correct DESC, elapsed_ms, finished_at LIMIT ?`);
  const audit = db.prepare('INSERT INTO battle_audits (at, event, account_id, guest_id, payload) VALUES (?, ?, ?, ?, ?)');
  const trim = db.prepare('DELETE FROM battle_audits WHERE id <= ?');
  return {
    addScore(runId, key, row) {
      score.run(runId, key, row.score, row.correct, row.elapsedMs, row.finishedAt, row.account_id, row.guest_id, JSON.stringify(row));
    },
    addAudit(row) {
      const { lastInsertRowid } = audit.run(row.at, row.event, row.account_id, row.guest_id, JSON.stringify(row));
      trim.run(Number(lastInsertRowid) - 5000);
    },
    top(key, limit) { return top.all(key, limit).map(row => JSON.parse(row.payload)); },
    close() { db.close(); },
  };
}

function createStore(dataDir, options = {}) {
  const directory = path.join(dataDir, 'battle');
  const runtimeDir = options.runtimeDir ?? (process.env.NEWS_RUNTIME_DIR ?
    path.join(process.env.NEWS_RUNTIME_DIR, 'battle') : directory);
  const assetsDir = options.assetsDir ?? process.env.UMA_BATTLE_ASSETS_DIR ?? path.join(dataDir, 'battle_assets');
  const dbPath = options.dbPath ?? process.env.UMA_BATTLE_DB_PATH;
  const cache = new Map();
  let names;
  let runtime;
  function characterNames() {
    if (names) return names;
    try {
      const file = path.join(dataDir, 'character_index_data.js');
      const source = fs.readFileSync(file, 'utf8');
      const rows = JSON.parse(source.slice(source.indexOf('=') + 1).trim().replace(/;$/, ''));
      names = new Map(rows.map(row => [row.id, row.zh || row.ja || row.en || row.id]));
    } catch { names = new Map(); }
    return names;
  }
  function persist() {
    if (runtime) return runtime;
    let DatabaseSync;
    if (!dbPath?.endsWith('.json')) {
      try { ({ DatabaseSync } = require('node:sqlite')); }
      catch (error) { if (error.code !== 'ERR_UNKNOWN_BUILTIN_MODULE') throw error; }
    }
    if (dbPath && !dbPath.endsWith('.json') && !DatabaseSync) fail(503, 'sqlite_unavailable');
    runtime = DatabaseSync ? sqliteRuntime(dbPath ?? path.join(runtimeDir, 'battle_runtime.sqlite'), DatabaseSync) :
      jsonRuntime(dbPath ?? path.join(runtimeDir, 'battle_runtime.json'));
    return runtime;
  }
  function load(mode) {
    const file = path.join(directory, manifestNames[mode] + '.json');
    try {
      const stat = fs.statSync(file);
      const stamp = [stat.mtimeMs, stat.size, stat.ino].join(':');
      if (cache.get(mode)?.stamp === stamp) return cache.get(mode).items;
      const raw = fs.readFileSync(file, 'utf8').trim();
      const items = parseManifest(raw ? JSON.parse(raw) : [], mode, assetsDir, characterNames());
      cache.set(mode, { stamp, items });
      return items;
    } catch (error) {
      if (error.code === 'ENOENT') cache.delete(mode);
      return cache.get(mode)?.items ?? [];
    }
  }
  function pool(config) {
    return load(config.mode).filter(item => Object.entries(config.filters).every(([key, value]) =>
      Object.hasOwn(item.filters, key) && [].concat(item.filters[key]).map(String).includes(value)));
  }
  function detail(mode, { picked: [answer], options }, mint) {
    if (mode === 'chara-voice') return { ...answer.detail, replayToken: mint(answer.source) };
    if (mode !== 'chara-solo') return answer.detail;
    const sameSong = new Map();
    if (answer.group) {
      for (const row of load(mode)) {
        if (row.group === answer.group && !sameSong.has(row.id)) sameSong.set(row.id, row.source);
      }
    }
    const compareOptions = options.flatMap(({ id, label }) => {
      const source = sameSong.get(id);
      return source ? [{ id, label, audioToken: mint(source) }] : [];
    });
    return { ...answer.detail, compareOptions };
  }
  function bootstrap() {
    const pools = Object.fromEntries(modes.map(mode => {
      const rows = load(mode);
      const answers = [...new Map(rows.map(({ id, label }) => [id, { id, label }])).values()];
      const filters = Object.create(null);
      for (const { filters: values } of rows) {
        for (const [key, entries] of Object.entries(values)) {
          if (!/^[a-z][a-z0-9_-]{0,31}$/i.test(key) || ['constructor', 'prototype'].includes(key)) continue;
          filters[key] ??= new Set();
          [].concat(entries).forEach(value => filters[key].add(String(value)));
        }
      }
      return [mode, { recordings: rows.length, answers: answers.sort((a, b) => a.label.localeCompare(b.label)),
        filters: Object.fromEntries(Object.entries(filters).map(([key, set]) => [key, [...set].sort()])) }];
    }));
    let animations = [];
    let jukebox = '';
    try {
      const m = JSON.parse(fs.readFileSync(path.join(directory, 'model_manifest.json'), 'utf8'));
      animations = (m.animations || []).filter(a => a.downloaded && a.path).map(a => '/assets/battle/' + a.path);
      const jb = (m.props || []).find(p => p.id === 'jukebox' && p.downloaded && p.path);
      if (jb) jukebox = '/assets/battle/' + jb.path;
    } catch { /* Optional 3D animation manifest. */ }
    return { modes, plays, timeLimits, answerModes, pools, animations, jukebox,
      models: load('models').map(({ id, label, characterId, outfit }) =>
        ({ id, label, characterId, outfit, assetUrl: '/api/battle/model?id=' + encodeURIComponent(id) })) };
  }
  return {
    assetsDir, pool, bootstrap, detail,
    model(id) {
      const item = load('models').find(model => model.id === id);
      return item ? assetPath(assetsDir, item.asset, assetTypes) : null;
    },
    addScore: (runId, config, row) => persist().addScore(runId, partition(config), row),
    audit: row => persist().addAudit(row),
    leaderboard: (config, limit) => persist().top(partition(config), limit),
    close: () => runtime?.close?.(),
  };
}

module.exports = { createStore, configFrom, assetPath, assetTypes, modes, fail };
