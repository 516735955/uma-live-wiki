const fs = require('node:fs');
const path = require('node:path');
const { randomInt, randomUUID } = require('node:crypto');
const { extend, liveAdditions, battleRoster, characterAliases } = require('./battle-catalog');
const { listeningScore, personalRating } = require('./frontend/battle/rating-and-achievements.js');
const { mergeProfile } = require('./battle-profile');

const manifestNames = { song: 'song_pool', 'chara-solo': 'solo_manifest', 'chara-voice': 'voice_manifest', models: 'model_manifest' };
const modes = ['chara-solo', 'chara-voice', 'song'];
const plays = ['standard', 'challenge', 'race'];
const timeLimits = [10, 5, 2, 0];
const answerModes = ['choice', 'blind'];
const audioTypes = { '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.opus': 'audio/ogg', '.wav': 'audio/wav',
  '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.flac': 'audio/flac', '.webm': 'audio/webm' };
const assetTypes = { ...audioTypes, '.glb': 'model/gltf-binary', '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream', '.umac': 'application/octet-stream',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp' };
const stageTypes = { '.glb': assetTypes['.glb'], '.umac': assetTypes['.umac'] };
const modelTypes = { '.glb': assetTypes['.glb'], '.gltf': assetTypes['.gltf'] };
const songDetailFields = [
  'cover', 'album_id', 'album_name', 'release_series', 'tier', 'year', 'character_ids',
  'voice_actor_ids', 'creator_ids', 'performance_count', 'creators', 'live_events',
];
const ranks = ['G', 'F', 'E', 'D', 'C', 'B', 'A', 'S', 'SS', 'UG', 'UF', 'UE'];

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
  };
  const filters = input.filters === undefined ? base.filters ?? {} : input.filters;
  if (!filters || typeof filters !== 'object' || Array.isArray(filters) ||
      Object.entries(filters).length > 8 || Object.entries(filters).some(([k, v]) =>
        !/^[a-z][a-z0-9_-]{0,31}$/i.test(k) || typeof v !== 'string' || v.length > 80)) fail(400, 'invalid_filters');
  config.filters = Object.fromEntries(Object.entries(filters).sort(([a], [b]) => a.localeCompare(b)));
  return config;
}

function partition(config) {
  const group = [config.mode, config.play, config.timeLimit, config.answerMode,
    config.play === 'challenge' ? 10 : config.count, config.play === 'challenge' ? config.lives : 1].join(':');
  const filters = new URLSearchParams(config.filters).toString();
  return filters ? group + '?' + filters : group;
}

function rankingKeys(config) {
  const keys = new Set([partition(config)]);
  if (!Object.keys(config.filters || {}).length) {
    const base = [config.mode, config.play, config.timeLimit, config.answerMode].join(':');
    if (config.play === 'standard' && config.count === 10) keys.add(base);
    const counts = config.play === 'challenge' ? [10, 30, 50] : [config.count];
    const lives = config.play === 'challenge' ? [config.lives] : [1, 3];
    for (const count of counts) for (const life of lives) keys.add(base + ':' + count + ':' + life);
  }
  return [...keys];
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
    return stat.isFile() && stat.size > 0 ? { file, size: stat.size, mtimeMs: stat.mtimeMs, type } : null;
  } catch { return null; }
}

function resultMetadata(mode, row, id, track) {
  if (mode === 'song') {
    return {
      ...Object.fromEntries(songDetailFields.map(key => [key, row[key] ?? null])),
      ...(row.cover_preview ? { cover_preview: row.cover_preview } : {}),
      track_id: track || null,
    };
  }
  if (mode === 'chara-solo') {
    return { live_id: row.live_id ?? row.group ?? null, song_id: row.song_id ?? row.songId ?? null,
      song_title: row.song_title ?? null };
  }
  return { japanese: row.japanese ?? '', chinese: row.chinese ?? '', recording:row.id,
    category: row.category ?? null, character_id: id };
}

function validAssetName(name, types) {
  if (typeof name !== 'string' || !name || /[\\:\0]/.test(name)) return false;
  const parts = name.split('/');
  if (parts.some(part => !part || part === '.' || part === '..' || part.startsWith('.'))) return false;
  return Object.hasOwn(types, path.extname(name).toLowerCase());
}

function fastAssetCheck(resolvedRoot, name, types = audioTypes) {
  if (!validAssetName(name, types)) return false;
  try {
    const stat = fs.lstatSync(path.join(resolvedRoot, name));
    return !stat.isSymbolicLink() && stat.isFile() && stat.size > 0;
  } catch { return false; }
}

function modelRows(raw) {
  const rows = Array.isArray(raw) ? raw : raw?.models ?? raw?.items ?? raw?.entries ?? raw?.characters;
  return Array.isArray(rows) ? rows : [];
}

function modelAsset(row) {
  return row?.asset ?? row?.file ?? row?.path;
}

const songReadings = require('./battle-readings.json');
const songTitles = require('./battle-song-titles.json').songs;
function songAnswer({ id, label, detail, coverPreview, aliases }) {
  const title = songTitles[id];
  if (title) aliases = [...new Set([title.zh, ...(songReadings[id] || []), ...(title.aliases || []), ...(aliases || [])])];
  return { id, label, ...(title ? { zh:title.zh } : {}), cover: coverPreview || detail?.cover || null, album_name: detail?.album_name ?? null,
    ...(Array.isArray(aliases) && aliases.length ? { aliases } : {}) };
}

// Key both the role and the source wardrobe name. Generic stage clothes never count as racewear.
const raceOutfits = new Map([
  ['specialweek:Special Dreamer', 'スペシャルドリーマー'],
  ['silencesuzuka:Silent Innocence', 'サイレントイノセンス'],
  ['tokaiteio:Peak Joy', 'トップ・オブ・ジョイフル'],
  ['maruzensky:Formula Rouge', 'フォーミュラオブルージュ'],
  ['fujikiseki:Shooting Star Revue', 'シューティンスタァ・ルヴュ'],
]);
function voiceFits(row, seconds) {
  return !seconds || row.durationSec - (row.firstAudibleSec || 0) > seconds + 0.09;
}

function parseManifest(raw, mode, root, characters) {
  const timings = mode === 'chara-voice' ? require('./battle_assets/voice-timings.json') : null;
  let resolvedRoot = '';
  try { if (root && fs.existsSync(root)) resolvedRoot = fs.realpathSync(root); } catch { resolvedRoot = ''; }
  let beats;
  if (resolvedRoot && (mode === 'song' || mode === 'chara-solo')) {
    const file = path.join(resolvedRoot, '_manifests', 'tempo.json');
    if (fs.existsSync(file)) beats = JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  const rows = mode === 'models' ? modelRows(raw) :
    Array.isArray(raw) ? raw : raw?.items ?? raw?.entries ?? raw?.tracks ?? raw?.songs ?? raw?.voices;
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
        ...variant, id: row.character_id + ':' + (variant.outfit || index + 1),
        legacyId: row.character_id + ':' + (index + 1), characterId: row.character_id,
      }));
    }
    return [row];
  });
  return entries.flatMap(row => {
    if (!row || typeof row !== 'object') return [];
    if (mode === 'chara-voice' && row.category === 'unclassified') row = { ...row, category: '未分类' };
    const ans = row.answerId ?? (mode === 'song' ? row.songId ?? row.song_id : row.characterId ?? row.character_id) ?? row.id;
    const id = ['string', 'number'].includes(typeof ans) ? String(ans) : '';
    const label = row.label ?? row.title ?? row.characterName ?? row.character_name ?? row.name ??
      (mode === 'song' ? id : characters.get(id)?.label ?? id);
    if (!id || typeof label !== 'string' || !label || label.length > 180 || id.length > 180) return [];
    if (mode === 'models') {
      const asset = modelAsset(row);
      if (!resolvedRoot || !fastAssetCheck(resolvedRoot, asset, modelTypes)) return [];
      return [{ id: String(row.id ?? id), legacyId: row.legacyId, characterId: id, label, asset,
        outfit: row.outfit ?? '', raceLabel: row.originalLabel, outfitLabel: row.outfitLabel, costumeId: row.costumeId }];
    }
    const track = String(row.trackId ?? row.track_id ?? '');
    const file = row.file ?? row.path ?? row.asset ?? row.audio_path;
    if (mode === 'song' && (row.excerpt || row.preview || [row.status, row.audio_status].includes('preview'))) return [];
    if (!resolvedRoot || !file || !fastAssetCheck(resolvedRoot, file)) return [];
    const source = { file };
    const oke = row.oke ?? row.oke_file;
    const group = row.group ?? row.songId ?? row.song_id;
    const dimensions = mode === 'song' ? ['year', 'release_series', 'works', 'tier', 'character_ids'] :
      mode === 'chara-voice' ? ['category', 'character_id'] : ['character_id'];
    const filters = Object.fromEntries(dimensions.filter(key => row[key] != null).map(key => [key, row[key]]));
    const activeSegments = (Array.isArray(row.active_segments) ? row.active_segments : []).filter(segment =>
      Array.isArray(segment) && segment.length === 2 && segment.every(Number.isFinite) &&
      segment[0] >= 0 && segment[1] > segment[0]);
    if (mode === 'chara-solo' && !activeSegments.length) return [];
    const timing = timings?.[row.id];
    const measured = timing && Math.abs(timing[0] / 1000 - row.duration_sec) < .2;
    return [{
      tempo: beats?.[oke || file],
      id, label, source, group: group == null ? '' : String(group),
      oke: oke && assetPath(root, oke) ? { file: oke } : undefined,
      filters: { ...filters, ...row.filters },
      detail: resultMetadata(mode, row, id, track),
      ...(mode === 'song' && Array.isArray(row.aliases) ? { aliases: row.aliases } : {}),
      firstAudibleSec: measured ? timing[1]/1000 : row.first_audible_sec ?? row.firstAudibleSec ?? 0,
      durationSec: measured ? timing[0]/1000 : mode === 'chara-voice' ? Number(row.duration_sec) || null : row.duration_sec ?? row.durationSec,
      ...(mode === 'song' ? { coverPreview: row.cover_preview } : {}),
      activeSegments, lyrics: row.timed_lyrics ?? [],
    }];
  });
}

function compareScores(a, b) {
  return b.correct - a.correct || b.score - a.score ||
    a.elapsedMs - b.elapsedMs || a.finishedAt - b.finishedAt || String(a.runId).localeCompare(String(b.runId));
}

function personalBest(current, best) {
  return Boolean(best && (current.correct > best.correct || (current.correct === best.correct &&
    (current.score > best.score || (current.score === best.score && current.elapsedMs < best.elapsedMs)))));
}

function legacySummary(row) {
  const [mode, play, seconds, answerMode, count, lives] = row.key.split('?')[0].split(':');
  const { runId, correct, played, score, elapsedMs, finishedAt } = row;
  return { runId, correct, played, score, elapsedMs, finishedAt, kind: 'solo', ranked: true,
    config: { mode, play, timeLimit: Number(seconds), answerMode, count: Number(count || 10), lives: Number(lives || 1) } };
}

function legacyScore(match) {
  const { timeLimit, answerMode } = match.config;
  return listeningScore(match.correct, match.correctElapsedMs ?? match.elapsedMs,
    match.bestStreak ?? (match.played === match.correct ? match.correct : 0),
    (timeLimit + (answerMode === 'blind' ? 10 : 0)) * 1000);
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
    const { replaceCurrent } = require('./replace-current');
    for (let attempt = 0; attempt < 4; attempt++) {
      let original;
      try { original = fs.readFileSync(file, 'utf8'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; original = ''; }
      const data = original ? JSON.parse(original) : { scores: [], audits: [] };
      fn(data);
      const temporary = file + '.' + randomUUID() + '.tmp';
      try {
        fs.writeFileSync(temporary, JSON.stringify(data), { mode: 0o600, flag: 'wx', flush: true });
        if (replaceCurrent(file, temporary, original)) return;
      } finally { fs.rmSync(temporary, { force: true }); }
    }
    fail(503, 'storage_busy');
  }
  return {
    addScore(runId, key, row, keys) {
      let result;
      update(data => {
        result = data.scores.find(item => item.runId === runId);
        if (result) return;
        const best = data.scores.filter(item => keys.includes(item.key) &&
          String(item.account_id) === String(row.account_id)).sort(compareScores)[0];
        result = { runId, key, ...row, firstResult: !best, personalBest: personalBest(row, best) };
        data.scores.push(result);
      });
      return result;
    },
    archive(id, match) {
      update(data => {
        data.matches ??= {};
        (data.matches[id] ??= {})[match.runId] ??= match;
      });
    },
    matches(id, offset, runId) {
      const data = read();
      const entries = new Map(data.scores.filter(row => String(row.account_id) === id)
        .map(row => [row.runId, legacySummary(row)]));
      for (const match of Object.values(data.matches?.[id] || {})) entries.set(match.runId, match);
      if (runId) return entries.get(runId);
      return [...entries.values()].sort((a,b) => b.finishedAt - a.finishedAt)
        .slice(offset, offset + 21).map(({ rounds, ...summary }) => summary);
    },
    addAudit(row) {
      update(data => { data.audits = [...data.audits.slice(-4999), row]; });
    },
    top(keys, limit) {
      const best = new Map();
      for (const row of read().scores) {
        if (!keys.includes(row.key) || !row.account_id) continue;
        const id = String(row.account_id);
        if (!best.has(id) || compareScores(row, best.get(id)) < 0) best.set(id, row);
      }
      return [...best.values()].sort(compareScores).slice(0, limit < 0 ? undefined : limit);
    },
    scoreForRun(runId) { return read().scores.find(row => row.runId === runId) ?? null; },
    ability(id) {
      const data=read();
      return personalRating(data.scores.filter(r=>String(r.account_id)===String(id) && !r.key.includes('?'))
        .map(r=>data.matches?.[id]?.[r.runId] || legacySummary(r)));
    },
    careers() {
      return [...new Set(read().scores.map(r=>r.account_id).filter(Boolean))].map(id=>[id,this.ability(id)]);
    },
    profile(id) { return mergeProfile(read().profiles?.[id]); },
    syncProfile(id, incoming) {
      let profile;
      update(data => {
        data.profiles ??= {};
        const previous = mergeProfile(data.profiles[id]);
        profile = data.profiles[id] = typeof incoming === 'function' ? incoming(previous) : mergeProfile(previous, incoming);
      });
      return profile;
    },
  };
}

function sqliteRuntime(file, DatabaseSync, legacyFile) {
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
    CREATE TABLE IF NOT EXISTS battle_matches (
      account_id TEXT NOT NULL, run_id TEXT NOT NULL, finished_at INTEGER NOT NULL,
      summary TEXT NOT NULL, rounds TEXT NOT NULL, PRIMARY KEY(account_id,run_id)
    );
    CREATE INDEX IF NOT EXISTS battle_match_date ON battle_matches(account_id, finished_at DESC);
    CREATE INDEX IF NOT EXISTS battle_score_date ON battle_scores(account_id, finished_at DESC);
    CREATE TABLE IF NOT EXISTS battle_audits (
      id INTEGER PRIMARY KEY, at INTEGER NOT NULL, event TEXT NOT NULL,
      account_id TEXT, guest_id TEXT, payload TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS battle_difficulty (
      item TEXT PRIMARY KEY, attempts INTEGER NOT NULL, hits INTEGER NOT NULL,
      timeouts INTEGER NOT NULL, hit_ms INTEGER NOT NULL
    ) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS battle_profiles (
      account_id TEXT PRIMARY KEY, achievements TEXT NOT NULL, stats TEXT NOT NULL,
      confusion TEXT NOT NULL, collection TEXT NOT NULL, best TEXT NOT NULL
    );
  `);
  const score = db.prepare('INSERT OR IGNORE INTO battle_scores VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)');
  // All legacy keys for the same division compete before the public row limit.
  const order = 'correct DESC, score DESC, elapsed_ms, finished_at, run_id';
  const top = db.prepare(`SELECT payload FROM battle_scores WHERE run_id IN (
    SELECT run_id FROM (
      SELECT run_id, ROW_NUMBER() OVER (PARTITION BY account_id ORDER BY ${order}) AS place
        FROM battle_scores WHERE partition IN (SELECT value FROM json_each(?))
          AND account_id IS NOT NULL AND account_id <> ''
    ) WHERE place = 1
  ) ORDER BY ${order} LIMIT ?`);
  const scoreByRun = db.prepare('SELECT payload FROM battle_scores WHERE run_id = ?');
  const audit = db.prepare('INSERT INTO battle_audits (at, event, account_id, guest_id, payload) VALUES (?, ?, ?, ?, ?)');
  const trim = db.prepare('DELETE FROM battle_audits WHERE id <= ?');
  const readProfile = db.prepare('SELECT achievements, stats, confusion, collection, best FROM battle_profiles WHERE account_id = ?');
  const writeProfile = db.prepare(`INSERT INTO battle_profiles VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(account_id) DO UPDATE SET achievements = excluded.achievements, stats = excluded.stats,
      confusion = excluded.confusion, collection = excluded.collection, best = excluded.best`);
  if (legacyFile && fs.existsSync(legacyFile) && !db.prepare('PRAGMA user_version').get().user_version) {
    db.exec('BEGIN IMMEDIATE');
    try {
      if (!db.prepare('PRAGMA user_version').get().user_version) {
        const legacy = JSON.parse(fs.readFileSync(legacyFile, 'utf8'));
        for (const row of legacy.scores || []) {
          score.run(row.runId, row.key, row.score, row.correct, row.elapsedMs, row.finishedAt,
            row.account_id ?? null, row.guest_id ?? null, JSON.stringify(row));
        }
        for (const [id, incoming] of Object.entries(legacy.profiles || {})) {
          const merged = mergeProfile(incoming, profile(id));
          writeProfile.run(id, ...Object.values(merged).map(value => JSON.stringify(value)));
        }
        for (const row of (legacy.audits || []).slice(-5000)) {
          audit.run(row.at, row.event, row.account_id ?? null, row.guest_id ?? null, JSON.stringify(row));
        }
        db.exec('PRAGMA user_version = 1');
      }
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); db.close(); throw error; }
  }
  function profile(id) {
    const row = readProfile.get(id);
    return row ? Object.fromEntries(Object.entries(row).map(([key, value]) => [key, JSON.parse(value)])) : mergeProfile();
  }
  // Preserve the submitted score in the original match report. Use comparable points on every board.
  const migrate = db.prepare("UPDATE battle_scores SET score=?, payload=? WHERE run_id=? AND json_extract(payload,'$.scoring') IS NULL");
  const { rateListening } = require('./frontend/battle/rating-and-achievements.js');
  const peaks = new Map();
  const pending = db.prepare(`SELECT s.account_id,s.run_id,s.partition,s.payload,m.summary FROM battle_scores s
    LEFT JOIN battle_matches m USING(account_id,run_id) WHERE s.account_id IS NOT NULL
    AND json_extract(s.payload,'$.scoring') IS NULL`).all();
  for (const row of pending) {
    const match = row.summary ? JSON.parse(row.summary) : legacySummary({ ...JSON.parse(row.payload), key:row.partition });
    if (!match.config || !match.played || match.kind === 'room') continue;
    const raw = JSON.parse(row.payload);
    const points = legacyScore(match);
    migrate.run(points,JSON.stringify({...raw,scoring:2,originalScore:raw.score,score:points,
      correctElapsedMs:match.correctElapsedMs}),row.run_id);
    const { index } = rateListening({ ...match,...match.config });
    if (index > (peaks.get(row.account_id)?.index ?? -1)) peaks.set(row.account_id,{ index, config:match.config });
  }
  for (const [id, peak] of peaks) {
    const current = profile(id);
    if (current.stats.ratingRevision === 2 && peak.index <= current.stats.highestRating) continue;
    db.exec('BEGIN IMMEDIATE');
    try {
      const p = profile(id);
      if (peak.index >= (p.stats.highestRating || 0)) {
        p.stats.highestRating = peak.index;
        p.stats.peakConfig = peak.config;
      }
      p.stats.ratingRevision = 2;
      if (p.stats.highestRating >= 700) p.achievements['rating-s'] = { unlocked:true };
      if (p.stats.highestRating >= 970) p.achievements['rating-ue'] = { unlocked:true };
      writeProfile.run(id, ...Object.values(p).map(value => JSON.stringify(value)));
      db.exec('COMMIT');
    } catch (error) { db.exec('ROLLBACK'); throw error; }
  }
  const personalScores = db.prepare(`SELECT s.run_id,s.partition,s.payload,m.summary,m.rounds
    FROM battle_scores s LEFT JOIN battle_matches m USING(account_id,run_id)
    WHERE s.account_id=? AND instr(s.partition,'?')=0 ORDER BY s.finished_at,s.run_id`);
  const accounts = db.prepare(`SELECT DISTINCT account_id FROM battle_scores
    WHERE account_id IS NOT NULL AND instr(partition,'?')=0`);
  // A score and its replay arrive in separate transactions, including from a draining instance.
  const revision = db.prepare(`SELECT (SELECT max(rowid) FROM battle_scores WHERE account_id=?) AS score,
    (SELECT max(rowid) FROM battle_matches WHERE account_id=?) AS replay`);
  const cache = new Map();
  function ability(id) {
    id=String(id);
    const {score,replay}=revision.get(id,id);
    const hit=cache.get(id);
    if (hit && hit.score===score && hit.replay===replay) return hit.value;
    const value=personalRating(personalScores.all(id).map(row=>row.summary ?
      {...JSON.parse(row.summary),rounds:JSON.parse(row.rounds)} :
      legacySummary({...JSON.parse(row.payload),runId:row.run_id,key:row.partition})));
    if (score!=null) cache.set(id,{score,replay,value});
    return value;
  }
  const difficulty = db.prepare(`INSERT INTO battle_difficulty VALUES (?,1,?,?,?)
    ON CONFLICT(item) DO UPDATE SET attempts=attempts+1,hits=hits+excluded.hits,
    timeouts=timeouts+excluded.timeouts,hit_ms=hit_ms+excluded.hit_ms`);
  return {
    addScore(runId, key, row, keys) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const best = db.prepare(`SELECT payload FROM battle_scores WHERE account_id=?
          AND partition IN (SELECT value FROM json_each(?)) ORDER BY ${order} LIMIT 1`)
          .get(row.account_id, JSON.stringify(keys));
        const payload = { ...row, runId, firstResult: !best, personalBest: personalBest(row, best && JSON.parse(best.payload)) };
        score.run(runId, key, row.score, row.correct, row.elapsedMs, row.finishedAt, row.account_id, row.guest_id, JSON.stringify(payload));
        const stored = JSON.parse(scoreByRun.get(runId).payload);
        db.exec('COMMIT');
        return stored;
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    archive(id, { rounds, ...summary }) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const inserted = db.prepare('INSERT OR IGNORE INTO battle_matches VALUES (?, ?, ?, ?, ?)')
          .run(id, summary.runId, summary.finishedAt, JSON.stringify(summary), JSON.stringify(rounds));
        if (inserted.changes && summary.ranked) for (const r of rounds) {
          if (!r.clip || r.rejection) continue;
          const {mode,play,timeLimit,answerMode} = summary.config;
          const item = JSON.stringify([mode, play, timeLimit, answerMode, r.clip.key,
            r.expected.map(a=>a.id).sort(), Math.floor(r.clip.at/2000)]);
          difficulty.run(item, Number(r.correct), Number(Boolean(r.timedOut)), r.correct ? r.elapsedMs : 0);
        }
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
    },
    matches(id, offset, runId) {
      if (runId) {
        const row = db.prepare('SELECT summary,rounds FROM battle_matches WHERE account_id=? AND run_id=?').get(id, runId);
        if (row) return { ...JSON.parse(row.summary), rounds: JSON.parse(row.rounds, (key,value) =>
          typeof value === 'string' && !['nickname','japanese'].includes(key)
            ? value.replaceAll('谷野美酒','谷水琴蕾') : value) };
        const old = db.prepare('SELECT run_id,partition,payload FROM battle_scores WHERE account_id=? AND run_id=?').get(id, runId);
        return old && legacySummary({ ...JSON.parse(old.payload), key: old.partition, runId });
      }
      return db.prepare(`SELECT run_id,finished_at,summary,NULL AS partition FROM battle_matches WHERE account_id=?
        UNION ALL SELECT run_id,finished_at,payload,partition FROM battle_scores s WHERE account_id=?
          AND NOT EXISTS (SELECT 1 FROM battle_matches m WHERE m.account_id=s.account_id AND m.run_id=s.run_id)
        ORDER BY finished_at DESC, run_id DESC LIMIT 21 OFFSET ?`).all(id,id,offset).map(row =>
          row.partition ? legacySummary({ ...JSON.parse(row.summary), key: row.partition, runId: row.run_id }) : JSON.parse(row.summary));
    },
    addAudit(row) {
      const { lastInsertRowid } = audit.run(row.at, row.event, row.account_id, row.guest_id, JSON.stringify(row));
      trim.run(Number(lastInsertRowid) - 5000);
    },
    top(keys, limit) { return top.all(JSON.stringify(keys), limit).map(row => JSON.parse(row.payload)); },
    scoreForRun(runId) {
      const row = scoreByRun.get(runId);
      return row ? JSON.parse(row.payload) : null;
    },
    ability,
    careers() { return accounts.all().map(({account_id:id})=>[id,ability(id)]); },
    profile,
    syncProfile(id, incoming) {
      db.exec('BEGIN IMMEDIATE');
      try {
        const previous = profile(id);
        const merged = typeof incoming === 'function' ? incoming(previous) : mergeProfile(previous, incoming);
        writeProfile.run(id, ...Object.values(merged).map(value => JSON.stringify(value)));
        db.exec('COMMIT');
        return merged;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
    close() { db.close(); },
  };
}

function createStore(dataDir, options = {}) {
  const rosterRules = battleRoster(dataDir);
  const directory = path.join(dataDir, 'battle');
  const runtimeDir = options.runtimeDir ?? (process.env.NEWS_RUNTIME_DIR ?
    path.join(process.env.NEWS_RUNTIME_DIR, 'battle') : directory);
  const assetsDir = options.assetsDir ?? process.env.UMA_BATTLE_ASSETS_DIR ?? path.join(dataDir, 'battle_assets');
  const dbPath = options.dbPath ?? process.env.UMA_BATTLE_DB_PATH;
  const additions = options.additions ? () => options.additions : liveAdditions(assetsDir);
  const cache = new Map();
  const poolSummaries = new WeakMap();
  const modelDescriptions = new WeakMap();
  const watchers = new Map();
  let pendingVoice, lobby;
  function watchAssets(mode, directories) {
    for (const watcher of watchers.get(mode) || []) watcher.close();
    const active = new Map();
    const root = path.resolve(assetsDir);
    const invalidate = () => {
      lobby = undefined;
      cache.delete(mode);
      if (mode === 'models') modelCatalog = null;
    };
    for (const name of directories) {
      let dir = path.resolve(root, name);
      if (dir !== root && !dir.startsWith(root + path.sep)) continue;
      while (!active.has(dir)) {
        try {
          const watcher = fs.watch(dir, { persistent: false }, invalidate);
          watcher.on('error', invalidate);
          active.set(dir, watcher);
          break;
        } catch {
          if (dir === root) break;
          dir = path.dirname(dir);
        }
      }
    }
    watchers.set(mode, [...active.values()]);
  }
  function manifestStamp(stat, index) {
    const key = [stat.mtimeMs, stat.size, stat.ino];
    if (index) key.push(index.mtimeMs, index.size, index.ino);
    return key.join(':');
  }
  async function prepareVoice() {
    if (pendingVoice) return pendingVoice;
    if (!fs.existsSync(assetsDir)) return;
    const file = path.join(directory, manifestNames['chara-voice'] + '.json');
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    if (!stat) return;
    const stamp = manifestStamp(stat);
    const membership = modelMembership();
    const cached = cache.get('chara-voice');
    if (cached?.stamp === stamp && cached.membership === membership) return;
    const { Worker } = require('node:worker_threads');
    pendingVoice = new Promise((resolve, reject) => {
      const items = [];
      const worker = new Worker(path.join(__dirname, 'battle-voice-worker.js'), {
        workerData: { file, assetsDir, characters: characterCatalog(), extra: membership.extra['chara-voice'] },
      });
      worker.on('message', message => {
        if (message.items) {
          for (const row of message.items) if (membership.umaWithModel.has(row.id)) items.push(row);
        } else {
          watchAssets('chara-voice', message.directories);
          cache.set('chara-voice', { stamp, membership, items });
        }
      });
      worker.on('error', reject);
      worker.on('exit', code => code ? reject(new Error('Voice pool load failed: ' + code)) : resolve());
    }).finally(() => { pendingVoice = null; });
    return pendingVoice;
  }
  let characters;
  let runtime;
  let modelCatalog;
  let songIds;
  function readCatalog(file, fallback) {
    try {
      const source = fs.readFileSync(path.join(dataDir, file), 'utf8');
      return JSON.parse(file.endsWith('.js') ? source.slice(source.indexOf('=') + 1).trim().replace(/;$/, '') : source);
    } catch { return fallback; }
  }
  function characterCatalog() {
    if (characters) return characters;
    const actors = new Map();
    for (const voice of readCatalog('voice_actor_profiles.json', {}).voice_actors ?? []) {
      for (const role of voice.roles ?? []) if (!role.former) actors.set(role.character_id, voice);
    }
    const battleAvatarDir = path.join(dataDir, '..', 'uma_tools', 'img', 'battle', 'avatars');
    const battleAvatarFor = id => {
      const filename = String(id || '').toLowerCase() + '.png';
      return fastAssetCheck(battleAvatarDir, filename, { '.png': 'image/png' })
        ? '/uma_tools/img/battle/avatars/' + encodeURIComponent(filename)
        : '';
    };
    characters = new Map(readCatalog('character_index_data.js', []).map(row => {
      const actor = actors.get(row.id);
      const battleAvatar = battleAvatarFor(row.id);
      return [row.id, {
        label: row.zh || row.ja || row.en || row.id, isUma: rosterRules.canPick(row),
        roster: { id: row.id, aliases: characterAliases(row), zh: row.zh ?? '', ja: row.ja ?? '', en: row.en ?? '',
          cv_zh: row.cv_zh ?? '', cv: row.cv ?? '', av: battleAvatar || row.av || row.img || '', main: row.main ?? '', sub: row.sub ?? '' },
        voice_actor_id: actor?.id ?? null, voice_actor_name: actor?.identity?.zh || actor?.identity?.ja || row.cv_zh || row.cv || null,
        voice_actor_avatar: actor?.photo?.url ?? '',
      }];
    }));
    return characters;
  }
  function modelMembership() {
    const file = path.join(directory, 'model_manifest.json');
    const stat = fs.statSync(file, { throwIfNoEntry: false });
    const stamp = stat && [stat.mtimeMs, stat.size, stat.ino].join(':');
    const extra = additions();
    if (modelCatalog && modelCatalog.stamp === stamp && modelCatalog.extra === extra) return modelCatalog;
    const raw = extend(readCatalog('battle/model_manifest.json', {}) ?? {}, 'models', extra);
    const rows = modelRows(raw);
    const hasModel = new Set(rows.filter(row =>
      (Array.isArray(row?.variants) ? row.variants : [row]).some(variant =>
        validAssetName(modelAsset(variant), modelTypes) && assetPath(assetsDir, modelAsset(variant), modelTypes))).map(row =>
      String(row.answerId ?? row.characterId ?? row.character_id ?? row.id ?? '')));
    const fixtureFallback = options.allowSmallModelCatalog && hasModel.size < 4;
    const umaWithModel = new Map([...characterCatalog()].filter(([id, row]) =>
      row.isUma && rosterRules.canPlay(id) && (hasModel.has(id) || fixtureFallback)));
    modelCatalog = { stamp, raw, umaWithModel, extra };
    return modelCatalog;
  }
  function persist() {
    if (runtime) return runtime;
    let DatabaseSync;
    const legacyPath = path.join(runtimeDir, 'battle_runtime.json');
    if (!dbPath?.endsWith('.json')) {
      try { ({ DatabaseSync } = require('node:sqlite')); }
      catch (error) { if (error.code !== 'ERR_UNKNOWN_BUILTIN_MODULE') throw error; }
    }
    if (dbPath && !dbPath.endsWith('.json') && !DatabaseSync) fail(503, 'sqlite_unavailable');
    runtime = DatabaseSync ? sqliteRuntime(dbPath ?? path.join(runtimeDir, 'battle_runtime.sqlite'), DatabaseSync, dbPath ? null : legacyPath) :
      jsonRuntime(dbPath ?? path.join(runtimeDir, 'battle_runtime.json'));
    return runtime;
  }
  function load(mode) {
    const cacheKey = mode;
    if (!fs.existsSync(assetsDir)) return [];
    const membership = mode === 'song' ? additions() : modelMembership();
    const file = path.join(directory, manifestNames[mode] + '.json');
    try {
      const stat = fs.statSync(file);
      const localIndex = mode === 'song' ? path.join(assetsDir, 'song', 'full', 'index.json') : '';
      const indexStat = localIndex && fs.statSync(localIndex, { throwIfNoEntry: false });
      const stamp = manifestStamp(stat, indexStat);
      const cached = cache.get(cacheKey);
      if (cached?.stamp === stamp && cached.membership === membership) return cached.items;
      let raw = mode === 'models' ? membership.raw : JSON.parse(fs.readFileSync(file, 'utf8').trim() || '[]');
      if (mode !== 'models') raw = extend(raw, mode, mode === 'song' ? membership : membership.extra);
      if (localIndex) {
        const index = indexStat && JSON.parse(fs.readFileSync(localIndex, 'utf8'));
        const sourceRows = Array.isArray(raw) ? raw : raw?.songs ?? [];
        raw = sourceRows.flatMap(row => {
          const track = String(row.trackId ?? row.track_id ?? '');
          if (!track) return options.devAssets && row.file ? [row] : [];
          const local = index?.tracks?.[track];
          if (index?.schema_version !== 2 || !/^\d{1,16}$/.test(track) || local?.complete !== true ||
              local.file !== 'song/full/' + track + '.mp3' || local.bitrate !== 128000 ||
              !Number.isFinite(local.duration_sec) || !(Math.abs(local.duration_sec - row.duration_sec) <= 1) ||
              !Array.isArray(local.active_segments) || !local.active_segments.some(segment =>
                Array.isArray(segment) && segment[0] >= 0 && segment[1] - segment[0] >= 10.19 && segment[1] <= local.duration_sec + 0.1) ||
              fs.statSync(path.join(assetsDir, local.file), { throwIfNoEntry: false })?.size !== local.bytes) return [];
          return [{ ...row, file: local.file, duration_sec: local.duration_sec,
            active_segments: local.active_segments, first_audible_sec: local.first_audible_sec }];
        });
      }
      const items = parseManifest(raw, mode, assetsDir, characterCatalog()).filter(row =>
        mode === 'song' || membership.umaWithModel.has(mode === 'models' ? row.characterId : row.id));
      if (mode !== 'chara-voice') {
        const directories = new Set(['.']);
        const include = name => { if (typeof name === 'string') directories.add(path.dirname(name)); };
        for (const row of (Array.isArray(raw) ? raw : raw.models ?? raw.songs ?? [])) {
          include(row.file ?? modelAsset(row) ?? row.audio_path);
          for (const entry of row.variants ?? row.singers ?? []) include(modelAsset(entry) ?? entry.audio_path);
        }
        watchAssets(mode, directories);
      }
      cache.set(cacheKey, { stamp, membership, items });
      return items;
    } catch (error) {
      if (error.code === 'ENOENT') cache.delete(cacheKey);
      const cached = cache.get(cacheKey);
      return cached?.membership === membership ? cached.items : [];
    }
  }
  const poolVariants = new WeakMap();
  const soloGroups = new WeakMap();
  const vocalPools = new WeakMap();
  function playableRows(mode) {
    const rows = load(mode);
    if (mode !== 'chara-solo') return rows;
    if (!vocalPools.has(rows)) vocalPools.set(rows,rows.filter(row => String(row.detail?.live_id) !== '1037'));
    return vocalPools.get(rows);
  }
  function pool(config) {
    const rows = playableRows(config.mode);
    const filters = Object.entries(config.filters ?? {});
    if (!filters.length && (config.mode !== 'chara-voice' || !config.timeLimit)) return rows;
    if (!poolVariants.has(rows)) poolVariants.set(rows, new Map());
    const variants = poolVariants.get(rows);
    const key = JSON.stringify([config.timeLimit, filters]);
    if (!variants.has(key)) {
      if (variants.size >= 12) variants.delete(variants.keys().next().value);
      variants.set(key, rows.filter(item =>
        (config.mode !== 'chara-voice' || voiceFits(item, config.timeLimit)) &&
        filters.every(([key, value]) => Object.hasOwn(item.filters, key) && [].concat(item.filters[key]).map(String).includes(value))));
    }
    return variants.get(key);
  }
  function stageFiles() {
    const manifest = modelMembership().raw;
    return Object.fromEntries([...(manifest.animations ?? []), ...(manifest.props ?? [])].flatMap(item => {
      const extension = typeof item.path === 'string' ? path.extname(item.path) : '';
      return ((item.downloaded && item.active !== false) || item.id === 'fn_youre_a_winner_loop') && /^[a-zA-Z0-9_-]+$/.test(item.id ?? '') && Object.hasOwn(stageTypes, extension) ?
        [[item.id + extension, item.path]] : [];
    }));
  }
  function detail(mode, question, mint) {
    const { picked, options, startSec, durationSec, playToEnd } = question;
    const [answer] = picked;
    if (mode === 'song') {
      const credited = [...new Set(answer.detail?.character_ids ?? [])].filter(id => characterCatalog().has(id));
      if (!question.stageSingers) {
        if (credited.length > 2) {
          for (let i = 0; i < 2; i++) {
            const other = randomInt(i, credited.length);
            [credited[i], credited[other]] = [credited[other], credited[i]];
          }
        }
        question.stageSingers = credited.slice(0, 2);
      }
      const sampled = question.stageSingers.map(id => {
        const character = characterCatalog().get(id);
        return { character_id: id, label: character?.label ?? id,
          av: character?.roster.av ?? '', main: character?.roster.main ?? '',
          sub: character?.roster.sub ?? '', voice_actor_id: character?.voice_actor_id ?? null,
          voice_actor_name: character?.voice_actor_name ?? null,
          ...(character?.voice_actor_avatar ? { voice_actor_avatar: character.voice_actor_avatar } : {}) };
      });
      const replayToken = mint(answer.source, startSec);
      const relations = resultRelations(sampled, answer.id, answer.detail.album_id);
      const lines = answer.lyrics.filter(line => line.t >= startSec && (playToEnd || line.t <= startSec + durationSec));
      const previous = answer.lyrics.findLast(line => line.t < startSec && startSec - line.t <= 4);
      if (previous) lines.unshift(previous);
      return { ...answer.detail, characters: sampled, relations, lyric_snippet: lines.slice(0, 2).map(line => line.text).join('\n'), replayToken, replayTokens: [replayToken] };
    }
    const characters = picked.flatMap(({ id, label }) => {
      const character = characterCatalog().get(id);
      if (!character) return [];
      return [{ character_id: id, label, av: character.roster.av, main: character.roster.main,
        sub: character?.roster.sub ?? '', voice_actor_id: character?.voice_actor_id ?? null,
        voice_actor_name: character?.voice_actor_name ?? null,
        ...(character?.voice_actor_avatar ? { voice_actor_avatar: character.voice_actor_avatar } : {}) }];
    });
    const identity = { ...characters[0], characters };
    if (mode === 'chara-voice') {
      const replayToken = mint(answer.source, startSec);
      return { ...answer.detail, ...identity, relations: resultRelations(characters), replayToken, replayTokens: [replayToken] };
    }
    const rows = load(mode);
    if (!soloGroups.has(rows)) {
      const index = new Map();
      for (const row of rows) {
        if (!row.group) continue;
        if (!index.has(row.group)) index.set(row.group, new Map());
        const group = index.get(row.group);
        if (!group.has(row.id)) group.set(row.id, row);
      }
      soloGroups.set(rows, index);
    }
    const sameSong = soloGroups.get(rows).get(answer.group) || new Map();
    const compareDuration = playToEnd ? 0 : question.listenSec ?? Math.max(1, durationSec - 2);
    const compareOptions = options.flatMap(({ id, label }) => {
      const row = sameSong.get(id);
      if (!row) return [];
      const active = row.activeSegments.find(([begin, end]) =>
        startSec >= begin && startSec < end && startSec + compareDuration <= end);
      if (!active) return [];
      return [{ id, label, audioToken: mint(row.source, startSec) }];
    });
    const replayTokens = picked.map(row => mint(row.source, startSec));
    songIds ??= new Set((readCatalog('song_catalog.json', {})?.songs ?? []).map(row => row.id));
    const songId = songIds.has(answer.detail.song_id) ? answer.detail.song_id : null;
    return { ...answer.detail, ...identity, relations: resultRelations(characters, songId),
      compareOptions, replayToken: replayTokens[0], replayTokens };
  }
  function resultRelations(characters, songId, albumId) {
    const links = new Map();
    for (const row of characters) {
      links.set('character:' + row.character_id, { kind: 'character', id: row.character_id, label: row.label, avatar: row.av });
      if (row.voice_actor_id) links.set('voice:' + row.voice_actor_id, { kind: 'voice', id: row.voice_actor_id,
        label: row.voice_actor_name, avatar: row.voice_actor_avatar });
    }
    if (songId) links.set('song:' + songId, { kind: 'song', id: songId, label: '歌曲详情' });
    if (albumId) links.set('album:' + albumId, { kind: 'album', id: albumId, label: '专辑详情' });
    return [...links.values()];
  }
  function summarizePool(mode) {
    const rows = playableRows(mode);
    if (poolSummaries.has(rows)) return poolSummaries.get(rows);
    const filters = Object.create(null);
    for (const { filters: values } of rows) {
      for (const [key, entries] of Object.entries(values)) {
        if (!/^[a-z][a-z0-9_-]{0,31}$/i.test(key) || ['constructor', 'prototype'].includes(key)) continue;
        filters[key] ??= new Set();
        [].concat(entries).forEach(value => filters[key].add(String(value)));
      }
    }
    const summary = { recordings: rows.length,
      filters: Object.fromEntries(Object.entries(filters).map(([key, set]) => [key, [...set].sort()])) };
    const { commonWindows, playbackWindow } = require('./battle-anti-cheat');
    summary.available = {};
    if (mode === 'chara-solo') {
      const groups = Map.groupBy(rows, row => row.group || row.id);
      for (const seconds of timeLimits) {
        for (const minimum of [1, 2, 4]) {
          let count = 0;
          for (const members of groups.values()) {
            const ids = new Set(commonWindows(members, seconds, minimum).flatMap(w => w.ids));
            count += members.filter(row => ids.has(row.id)).length;
          }
          summary.available[seconds + ':' + minimum] = count;
        }
      }
    } else {
      for (const timeLimit of timeLimits) summary.available[timeLimit] = mode === 'chara-voice'
        ? rows.filter(row => voiceFits(row, timeLimit)).length
        : rows.filter(row => playbackWindow(row, { mode, timeLimit })).length;
    }
    if (mode === 'song') {
      summary.casts = Object.fromEntries(rows.map(row => [row.id, row.detail?.character_ids || []]));
      summary.answers = [...new Map(rows.map(row => [row.id, songAnswer(row)])).values()].sort((a, b) => a.label.localeCompare(b.label));
    }
    poolSummaries.set(rows, summary);
    return summary;
  }
  function bootstrap({ compact = false, deferVoice = false } = {}) {
    // Only share the immutable, anonymous catalog. Watchers clear it on asset
    // changes. Recheck manifests once a second even if a notification was lost.
    const shared = compact && deferVoice;
    if (shared && lobby && lobby.catalog===modelCatalog && Date.now()<lobby.until) return lobby.data;
    const characters = compact ? null : umaAnswers().sort((a, b) => a.label.localeCompare(b.label));
    const pools = Object.fromEntries(modes.map(mode => {
      const summary = deferVoice && mode === 'chara-voice' ? { pending: true } : summarizePool(mode);
      return [mode, characters && mode !== 'song' ? { ...summary, answers: characters } : summary];
    }));
    const catalog = modelMembership();
    if (!catalog.stage || Date.now() - catalog.checked > 60_000) {
      catalog.versions = {};
      catalog.stage = Object.entries(stageFiles()).flatMap(([id, file]) => {
        const asset = assetPath(assetsDir, file, stageTypes);
        if (!asset) return [];
        catalog.versions[id] = Math.round(asset.mtimeMs) + '-' + asset.size;
        return [id];
      });
      catalog.checked = Date.now();
    }
    const stage = catalog.stage;
    const animations = stage.filter(id => id.endsWith('.umac')).map(id =>
      '/api/battle/stage/' + id + (compact ? '?v=' + catalog.versions[id] : ''));
    const jukebox = stage.includes('jukebox.glb') ? '/api/battle/stage/jukebox.glb' : '';
    const rankIcons = Object.fromEntries(ranks.map(rank => [rank, '/uma_tools/img/battle/ranks/' + rank.toLowerCase() + '.png']));
    const selfPickRoster = [...characterCatalog()].filter(([, row]) => row.isUma).map(([id, row]) => {
      const stand = assetPath(assetsDir, catalog.extra.portraits?.[id], {'.png':'image/png','.webp':'image/webp'})
        ? '/api/battle/portrait?id=' + encodeURIComponent(id) : '';
      return stand ? {...row.roster, stand} : row.roster;
    });
    const practiceSongPool = compact && pools.song.answers
      ? { ...pools.song, answers: undefined, casts: undefined, answerIds: pools.song.answers.map(a => a.id) }
      : pools.song;
    const data = { modes, plays, timeLimits, answerModes, pools, practiceSongPool, animations, ...(compact ? {} : { jukebox }), rankIcons,
      selfPickRoster,
      umaRoster: selfPickRoster.filter(row => catalog.umaWithModel.has(row.id)),
      models: describedModels() };
    if (shared) lobby={data,catalog,until:Date.now()+1000};
    return data;
  }
  function umaAnswers() {
    return [...modelMembership().umaWithModel].map(([id, row]) => ({ id, label: row.label }));
  }
  function describedModels() {
    const rows = load('models');
    let cached = modelDescriptions.get(rows);
    if (rows.length <= 4 || !cached || Date.now() >= cached.expires) {
      cached = { models: rows.map(describeModel), expires: Date.now() + 30_000 };
      modelDescriptions.set(rows, cached);
    }
    return cached.models;
  }
  function resolveStageModel(item) {
    if (!item) return null;
    const original = assetPath(assetsDir, item.asset, modelTypes);
    if (!original || !item.asset.toLowerCase().endsWith('.glb')) return original;
    const stage = assetPath(assetsDir, item.asset.slice(0, -4) + '.stage.glb', modelTypes);
    return stage && stage.mtimeMs >= original.mtimeMs ? stage : original;
  }
  function describeModel(item) {
    const { id, label, characterId, outfit } = item;
    const asset = resolveStageModel(item);
    const query = new URLSearchParams({ id, stage: '1' });
    if (asset) query.set('v', Math.round(asset.mtimeMs) + '-' + asset.size);
    const raceLabel = item.raceLabel || raceOutfits.get(characterId + ':' + outfit);
    return { id, label, characterId, outfit, costumeId: item.costumeId, racewear: !!raceLabel,
      outfitLabel: raceLabel || item.outfitLabel || '衣装名未確認', assetUrl: '/api/battle/model?' + query };
  }
  return {
    assetsDir, pool, bootstrap, summarizePool, detail, umaAnswers, prepareVoice,
    rebuild(config,r) {
      const rows = load(config.mode);
      const picked = r.expected.map(({id})=>rows.find(row=>row.id === id &&
        (config.mode === 'song' ? row.id === r.clip.key : config.mode === 'chara-solo' ? row.group === r.clip.key :
          row.source.file.split('/').at(-1) === r.clip.key)));
      if (!picked.length || picked.some(row=>!row)) fail(404,'audio_unavailable');
      return {id:randomUUID(),picked,options:r.options,startSec:r.clip.at/1000,durationSec:config.timeLimit+2};
    },
    compare(round,id,guard) {
      const {question:q,config:{mode}} = round;
      if (!q.options?.some(o=>o.id===id) && !q.correct.some(o=>o.id===id)) fail(400,'invalid_audio_track');
      const original = q.picked.find(o=>o.id===id);
      const row = original || load(mode).find(r => r.id===id && (mode!=='chara-solo' || r.group===q.picked[0].group));
      if (!row) fail(404,'audio_unavailable');
      const start = mode==='chara-voice' ? 0 : mode==='song' && !original ? row.activeSegments?.find(([a,b]) => b-a >= round.config.timeLimit)?.[0] ?? row.firstAudibleSec ?? 0 : q.startSec;
      return guard.compare(round,row,start,mode==='chara-voice' || q.playToEnd);
    },
    stageFavorite(id) {
      if (!characterCatalog().get(id)?.isUma) return null;
      const playable = modelMembership().umaWithModel;
      if (playable.has(id)) return id;
      return playable.has(rosterRules.fallback) ? rosterRules.fallback : null;
    },
    botCharacter(excluded) {
      const available = [...modelMembership().umaWithModel].filter(([id, row]) => row.roster.zh && !excluded.has(id));
      const withAvatar = available.filter(([, row]) => row.roster.av);
      const playableModels = new Set(load('models').map(model => model.characterId));
      const preferred = withAvatar.filter(([id]) => playableModels.has(id));
      const candidates = [preferred, withAvatar, available].find(rows => rows.length);
      if (!candidates) fail(409, 'pool_unavailable');
      const [id, { roster }] = candidates[randomInt(candidates.length)];
      return { id, name: roster.zh, avatar: roster.av };
    },
    initialCompanion(favorite) {
      const defaults = new Map();
      for (const item of load('models')) {
        if (!defaults.has(item.characterId) || item.raceLabel || raceOutfits.has(item.id)) defaults.set(item.characterId, item);
      }
      if (!defaults.size) return null;
      const item = defaults.get(favorite) || defaults.get(rosterRules.fallback) || defaults.get('specialweek') || defaults.values().next().value;
      return { companionCharacterId: item.characterId, modelUrl: describeModel(item).assetUrl };
    },
    randomCharacter(excludeId) {
      const options = umaAnswers().filter(({ id }) => id !== excludeId);
      return options.length ? options[randomInt(options.length)].id : null;
    },
    portrait(id) {
      return assetPath(assetsDir, additions().portraits?.[id], {'.png':'image/png','.webp':'image/webp'});
    },
    model(id, stage = false) {
      const rows = load('models');
      const item = rows.find(model => model.id === id) || rows.find(model => model.legacyId === id);
      if (stage) return resolveStageModel(item);
      return item ? assetPath(assetsDir, item.asset, assetTypes) : null;
    },
    stageAsset(id) {
      const files = stageFiles();
      return Object.hasOwn(files, id) ? assetPath(assetsDir, files[id], stageTypes) : null;
    },
    addScore: (runId, config, row) => config.timeLimit !== 0 && Boolean(row.account_id) && persist().addScore(runId, partition(config), row, rankingKeys(config)),
    ability: id => persist().ability(id),
    careers: () => persist().careers().filter(([,a])=>a.level)
      .map(([account_id,a])=>({account_id,score:a.points,level:a.level,finishedAt:a.reachedAt}))
      .sort((a,b)=>b.score-a.score || a.finishedAt-b.finishedAt || String(a.account_id).localeCompare(String(b.account_id))),
    archive: (id, match) => persist().archive(String(id), match),
    matches: (id, offset, runId) => persist().matches(String(id), offset, runId),
    scoreForRun: runId => persist().scoreForRun(runId),
    audit: row => persist().addAudit(row),
    leaderboard: (config, limit) => config.timeLimit === 0 ? [] :
      persist().top(rankingKeys(config), limit),
    profile(id) {
      const profile = persist().profile(id);
      profile.stats.ability = persist().ability(id);
      return profile;
    },
    syncProfile: (id, input) => persist().syncProfile(id, input),
    close() {
      for (const group of watchers.values()) for (const watcher of group) watcher.close();
      watchers.clear();
      runtime?.close?.();
    },
  };
}

module.exports = { parseManifest, createStore, configFrom, assetPath, assetTypes, modes, fail, songAnswer, voiceFits };
