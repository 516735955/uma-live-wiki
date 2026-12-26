'use strict';

const fs = require('fs');
const path = require('path');

const { writeJournal } = require('./write-journal');
const vm = require('vm');
const { isDeepStrictEqual: equal } = require('util');

const RACING_CATALOGS = [
  'generated/racing/catalog.json', 'generated/racing/cards.json', 'generated/racing/directory-index.json',
  'generated/racing/detail-index.json', 'generated/racing/card-index.json',
];
const RACING_GENERATION = [...RACING_CATALOGS, 'generated/horses-list.js'];
const racingRuntimePath = name => name === 'racing' || name === 'racing/media' ||
  name.startsWith('racing/media/') || RACING_CATALOGS.includes(name);

const GENERATED = new Set([
  'generated/events-catalog.json', 'generated/song-catalog.json', 'generated/creator-catalog.json',
  'generated/appearance-index.json', 'generated/voice-actor-profiles.json', 'generated/catalog-manifest.json',
  'generated/anime-catalog.json', 'generated/anime-relation-index.json', 'generated/pedigree-data.js',
  'generated/character-pedigree-meta.js',
  ...RACING_GENERATION,
]);
const RUNTIME = new Set(['sources/news/news-snapshot.json', 'sources/news/lantis-news.json', 'sources/music/source-status.json']);

function files(root) {
  const result = [];
  function visit(directory, prefix = '') {
    if (!fs.existsSync(directory)) return;
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (name.startsWith('racing/') && !racingRuntimePath(name)) continue;
      if (entry.isDirectory() && !/^(?:auto_update|horses_cache|news_image_cache|sources\/anime\/source-snapshots)(?:\/|$)/.test(name)) {
        visit(path.join(directory, entry.name), name + '/');
      } else if (entry.isFile() && (/\.(?:json|js)$/.test(name) || name === 'sources/events/setlists.csv')) result.push(name);
    }
  }
  visit(root);
  return result.sort();
}

function read(file) {
  if (!fs.existsSync(file)) return undefined;
  const text = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  if (file.endsWith('.csv')) return { value: text };
  if (file.endsWith('.js')) {
    const match = text.match(/^\s*window\.(\w+)\s*=\s*([\s\S]*?)\s*;?\s*$/);
    if (!match) throw new Error('Unrecognized data assignment: ' + path.basename(file));
    let value;
    try { value = JSON.parse(match[2]); }
    catch (error) {
      // Historical committed character files use single-quoted object keys.
      const context = { window: {} };
      vm.runInNewContext(text, context, { timeout: 1000 });
      value = JSON.parse(JSON.stringify(context.window[match[1]]));
    }
    return { value, global: match[1] };
  }
  return { value: JSON.parse(text) };
}

function identity(row, ambiguousTitles = new Set()) {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return JSON.stringify(row);
  for (const key of ['id', 'cid', 'announce_id', 'output', 'version_id', 'catalog', 'link', 'source_horse_id']) {
    if (row[key] !== undefined && row[key] !== '') return key + ':' + row[key];
  }
  if (row.track_number !== undefined) return 'track:' + String(row.disc_number || row.disc || 1) + ':' + row.track_number;
  if (row.n !== undefined && (row.t || row.title)) return 'track:' + String(row.disc || 1) + ':' + row.n;
  if (row.name && (row.artist !== undefined || row.pic !== undefined)) {
    const title = String(row.name);
    if (!ambiguousTitles.has(title)) return 'track-title:' + title;
    const artist = String(row.artist || '');
    const version = String(row.version_id || row.version || row.version_label || '');
    return 'track-title:' + title + '|artist:' + artist + '|version:' + version;
  }
  if (row.work_id && row.number !== undefined) return 'episode:' + row.work_id + ':' + row.number;
  if (row.work_id && row.role && (row.person_id || row.organization || row.name))
    return JSON.stringify([row.work_id, row.unit_id || '', row.role, row.person_id || row.organization || row.name, row.group || '', [...(row.institutions || [])].sort()]);
  if (row.role && (row.creator_id || row.name)) return JSON.stringify([row.role, row.creator_id || row.name]);
  if (row.work_id) return 'work:' + row.work_id;
  if (row.url) return 'url:' + row.url;
  return JSON.stringify(row);
}

// Only Git-changed fields replace live values. Unchanged source fields and
// records that the running updater added remain exactly as they were.
function merge(previous, incoming, live) {
  if (equal(previous, incoming)) return live;
  if (incoming === undefined) return undefined;
  // A changed record restored from Git needs its complete identity, not a
  // field-only patch applied to an absent live object.
  if (live === undefined) return structuredClone(incoming);
  if (Array.isArray(incoming) && Array.isArray(previous) && Array.isArray(live)) {
    const titleVariants = new Map();
    for (const row of [...previous, ...incoming]) {
      if (!row || typeof row !== 'object' || !row.name || (row.artist === undefined && row.pic === undefined)) continue;
      const title = String(row.name);
      const artist = String(row.artist || '');
      const version = String(row.version_id || row.version || row.version_label || '');
      titleVariants.set(title, (titleVariants.get(title) || new Set()).add(artist + '|version:' + version));
    }
    const ambiguousTitles = new Set([...titleVariants].filter(([, variants]) => variants.size > 1).map(([title]) => title));
    function keyed(rows) {
      const occurrences = new Map();
      return new Map(rows.map(row => {
        const key = identity(row, ambiguousTitles), ordinal = occurrences.get(key) || 0;
        occurrences.set(key, ordinal + 1);
        return [key + '#' + ordinal, row];
      }));
    }
    const before = keyed(previous), after = keyed(incoming), current = keyed(live);
    const result = [];
    for (const [key, row] of after) {
      const next = merge(before.get(key), row, current.get(key));
      if (next !== undefined) result.push(next);
    }
    for (const [key,row] of current) if (!before.has(key) && !after.has(key)) result.push(row);
    return result;
  }
  if (incoming && typeof incoming === 'object' && !Array.isArray(incoming)) {
    const old = previous && typeof previous === 'object' && !Array.isArray(previous) ? previous : {};
    const result = live && typeof live === 'object' && !Array.isArray(live) ? { ...live } : {};
    for (const key of new Set([...Object.keys(old), ...Object.keys(incoming)])) {
      if (equal(old[key], incoming[key])) continue;
      const value = merge(old[key], incoming[key], result[key]);
      if (value === undefined) delete result[key]; else result[key] = value;
    }
    return result;
  }
  return incoming;
}

// The canonical export contains one dated title row followed by M-numbered
// songs. Keep raw CSV records (including quoted line breaks) for publication.
function setlistBlocks(text) {
  const blocks = [];
  let quoted = false, start = 0;
  const csv = text.replace(/^\uFEFF/, '').trimEnd() + '\n';
  for (let i = 0; i < csv.length; i++) {
    if (csv[i] === '"') quoted = !quoted;
    if (csv[i] !== '\n' || quoted) continue;
    const row = csv.slice(start, i).replace(/\r$/, '');
    start = i + 1;
    if (!row) continue;
    if (!row.startsWith(',,')) {
      blocks.push({id: row, songs: []});
    } else {
      const track = row.match(/^,,("?M\d+\.)/i);
      const title = row.match(/^,,("(?:[^"]|"")*"|[^,]*),/);
      if (!title || !blocks.length) throw new Error('Invalid setlist record');
      blocks.at(-1).songs.push({id: track ? track[1].replace('"', '') : title[1], row});
    }
  }
  if (quoted) throw new Error('Incomplete setlist CSV');
  return blocks;
}

function mergeSetlistCsv(previous, incoming, live) {
  if (incoming === previous || incoming === live) return live;
  if (live === previous) return incoming;
  const before = setlistBlocks(previous), after = setlistBlocks(incoming), current = setlistBlocks(live);
  const known = new Set(before.map(block => block.id));
  const captured = new Set(current.map(block => block.id));
  for (const {id} of after) {
    if (!known.has(id) && captured.has(id)) before.push({id, songs: []});
  }
  const blocks = merge(before, after, current);
  return blocks.flatMap(block => [block.id, ...block.songs.map(song => song.row)]).join('\n') + '\n';
}

function horseParagraphRows(horse, field) {
  const visible = horse?.[field];
  if (!Array.isArray(visible)) return [];
  return visible.map((text, index) => {
    const ja = horse[field + '_ja']?.[index];
    const zh = horse[field + '_zh']?.[index];
    const paired = ja && (text === ja || text === zh);
    return { id: paired ? ja : text, text, ja: paired ? ja : null, zh: paired ? zh || null : null };
  });
}

function mergeHorseDetails(previous, incoming, live) {
  const result = merge(previous, incoming, live);
  for (const [id, horse] of Object.entries(incoming)) {
    if (!previous?.[id] || !live[id] || !result[id]) continue;
    for (const field of ['intro', 'career', 'retirement', 'breeding', 'blood']) {
      if (!Array.isArray(horse[field])) continue;
      const old = horseParagraphRows(previous[id], field);
      const next = horseParagraphRows(horse, field);
      if (equal(old, next)) continue;
      const rows = merge(old, next, horseParagraphRows(live[id], field));
      result[id][field] = rows.map(row => row.text);
      for (const language of ['ja', 'zh']) {
        const key = field + '_' + language;
        if (rows.some(row => row[language])) result[id][key] = rows.map(row => row[language]);
        else delete result[id][key];
      }
    }
  }
  return result;
}

function mergeSoloSingers(previous = [], incoming = [], live = []) {
  const keyed = rows => new Map(rows.map(row => [row.audio_path, row]));
  const before = keyed(previous), after = keyed(incoming), current = keyed(live);
  const result = [];
  for (const [key, row] of after) {
    const next = merge(before.get(key), row, current.get(key));
    if (next !== undefined) result.push(Object.hasOwn(row, 'active_segments')
      ? { ...next, active_segments: row.active_segments } : next);
  }
  for (const [key, row] of current) if (!before.has(key) && !after.has(key)) result.push(row);
  return result;
}

function mergeSoloManifest(previous, incoming, live) {
  if (!incoming || typeof incoming !== 'object') return incoming;
  const oldSongs = Array.isArray(previous?.songs) ? previous.songs : [];
  const nextSongs = Array.isArray(incoming.songs) ? incoming.songs : [];
  const liveSongs = Array.isArray(live?.songs) ? live.songs : [];
  const keyed = rows => new Map(rows.map(row => [String(row.live_id), row]));
  const before = keyed(oldSongs), after = keyed(nextSongs), current = keyed(liveSongs);
  const result = [];
  for (const [key, row] of after) {
    const old = before.get(key), liveRow = current.get(key);
    const base = { ...row };
    delete base.singers;
    const oldBase = old ? { ...old } : old;
    const liveBase = liveRow ? { ...liveRow } : liveRow;
    if (oldBase) delete oldBase.singers;
    if (liveBase) delete liveBase.singers;
    const merged = merge(oldBase, base, liveBase) || base;
    merged.singers = mergeSoloSingers(old?.singers, row.singers, liveRow?.singers);
    result.push(merged);
  }
  for (const [key, row] of current) if (!before.has(key) && !after.has(key)) result.push(row);
  const oldBase = { ...previous }; delete oldBase.songs;
  const nextBase = { ...incoming }; delete nextBase.songs;
  const liveBase = live ? { ...live } : live; if (liveBase) delete liveBase.songs;
  const merged = merge(oldBase, nextBase, liveBase) || nextBase;
  merged.songs = result;
  return merged;
}

function write(file, document) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = file + '.deploy.tmp';
  const payload = file.endsWith('.csv') ? document.value.trimEnd() : JSON.stringify(document.value, null, 2);
  try {
    fs.writeFileSync(temporary, (document.global ? 'window.' + document.global + ' = ' + payload + ';' : payload) + '\n');
    fs.renameSync(temporary, file);
  } finally { if (fs.existsSync(temporary)) fs.unlinkSync(temporary); }
}

function stage(incomingRoot, previousRoot, liveRoot, candidateRoot) {
  const liveData = fs.realpathSync(liveRoot);
  if (['.catalog-pending.json', 'auto_update/catalog_pending.json'].some(name => fs.existsSync(path.join(liveData, name)))) {
    throw new Error('Catalog publication is incomplete. Retry after the active collector has recovered.');
  }
  fs.cpSync(liveData, candidateRoot, {
    recursive: true,
    filter: file => {
      const name = path.relative(liveData, file).split(path.sep).join('/');
      // Build the database from one consistent generation. Copying WAL sidecars
      // independently can mix a writer's transaction with an older main file.
      if (name === '.catalog-cache' || name === 'generated/.catalog-cache' || name.startsWith('.catalog.sqlite3')) return false;
      return !name.startsWith('racing/') || racingRuntimePath(name);
    },
  });
  const removed = [];
  // Publish the current operator guides alongside their data directories.
  for (const file of fs.readdirSync(incomingRoot, {recursive: true})) {
    if (path.basename(file) !== 'README.md') continue;
    fs.mkdirSync(path.dirname(path.join(candidateRoot, file)), {recursive: true});
    fs.copyFileSync(path.join(incomingRoot, file), path.join(candidateRoot, file));
  }
  // Keep the byte offsets and their matching catalogs from the same release.
  if (fs.existsSync(path.join(incomingRoot, RACING_CATALOGS[0]))) {
    for (const name of RACING_GENERATION) {
      if (!fs.existsSync(path.join(incomingRoot, name))) throw new Error('Incomplete racing data: ' + name);
    }
    for (const name of RACING_GENERATION) {
      const destination = path.join(candidateRoot, name);
      fs.mkdirSync(path.dirname(destination), { recursive: true });
      fs.copyFileSync(path.join(incomingRoot, name), destination);
    }
  }
  for (const name of new Set([...files(previousRoot), ...files(incomingRoot)])) {
    if (GENERATED.has(name) || RUNTIME.has(name) || name.startsWith('sources/anime/source-snapshots/')) continue;
    // Unchanged committed inputs leave the staged live copy intact. Avoid
    // materializing three parsed copies of large reference files.
    const nextFile = path.join(incomingRoot, name), oldFile = path.join(previousRoot, name);
    if (fs.existsSync(path.join(liveRoot, name)) && fs.existsSync(nextFile) && fs.existsSync(oldFile) &&
        fs.readFileSync(nextFile).equals(fs.readFileSync(oldFile))) continue;
    const incoming = read(path.join(incomingRoot, name));
    const previous = read(path.join(previousRoot, name));
    const live = read(path.join(liveRoot, name));
    if (!incoming) {
      if (previous && fs.existsSync(path.join(candidateRoot, name))) {
        fs.unlinkSync(path.join(candidateRoot, name));
        removed.push(name);
      }
      continue;
    }
    const reconcile = name === 'sources/horses/horses-details.js' ? mergeHorseDetails :
      name === 'sources/battle/solo-manifest.json' ? mergeSoloManifest : merge;
    const value = name === 'sources/events/setlists.csv' && live
      ? mergeSetlistCsv(previous?.value || '', incoming.value, live.value)
      : live ? reconcile(previous?.value, incoming.value, live.value) : incoming.value;
    if (value !== undefined && (!live || !equal(value, live.value))) write(path.join(candidateRoot, name), { ...incoming, value });
  }
  fs.writeFileSync(candidateRoot + '.deleted.json', JSON.stringify(removed));
}

function publish(candidateRoot, liveRoot, backupRoot) {
  fs.mkdirSync(backupRoot, { recursive: true });
  const changes = [];
  const deletedFile = candidateRoot + '.deleted.json';
  const deleted = fs.existsSync(deletedFile) ? JSON.parse(fs.readFileSync(deletedFile, 'utf8')) : [];
  for (const name of deleted) {
    const live = path.join(liveRoot, name), backup = path.join(backupRoot, name);
    if (!fs.existsSync(live)) continue;
    fs.mkdirSync(path.dirname(backup), { recursive: true });
    fs.copyFileSync(live, backup);
    changes.push({ name, existed: true });
    writeJournal(backupRoot, changes);
    fs.unlinkSync(live);
  }
  for (const name of files(candidateRoot)) {
    if (RUNTIME.has(name) || name.startsWith('auto_update/') || name.startsWith('sources/anime/source-snapshots/')) continue;
    const candidate = path.join(candidateRoot, name), live = path.join(liveRoot, name);
    if (fs.existsSync(live) && fs.readFileSync(candidate).equals(fs.readFileSync(live))) continue;
    const backup = path.join(backupRoot, name);
    if (fs.existsSync(live)) { fs.mkdirSync(path.dirname(backup), { recursive: true }); fs.copyFileSync(live, backup); }
    changes.push({ name, existed: fs.existsSync(live) });
    writeJournal(backupRoot, changes);
    fs.mkdirSync(path.dirname(live), { recursive: true });
    fs.copyFileSync(candidate, live + '.deploy.tmp');
    fs.renameSync(live + '.deploy.tmp', live);
  }
  return changes.length;
}

function rollback(liveRoot, backupRoot) {
  const changes = JSON.parse(fs.readFileSync(path.join(backupRoot, 'changes.json'), 'utf8'));
  for (const row of changes.reverse()) {
    const file = path.join(liveRoot, row.name);
    if (row.existed) { fs.copyFileSync(path.join(backupRoot, row.name), file + '.deploy.tmp'); fs.renameSync(file + '.deploy.tmp', file); }
    else if (fs.existsSync(file)) fs.unlinkSync(file);
  }
}

function stageIdentify(incomingRoot,liveRoot,candidateRoot) {
  // Build against the merged candidate, before the updater links it to
  // the release. Live and draining processes keep their original facts.
  const candidate=path.resolve(candidateRoot);
  const run=require('node:child_process').execFileSync;
  const builders=path.resolve(__dirname,'../../pipelines/builders');
  const layers=path.resolve(__dirname,'../../src/battle/server/identify-layers');
  const assets=process.env.UMA_BATTLE_ASSETS_DIR || path.resolve(liveRoot,'../assets/battle');
  const voiceFile=path.join(candidate,'sources/battle/identify-voice-lines.json');
  if (fs.existsSync(voiceFile) && fs.existsSync(path.join(candidate,'generated/racing/detail-index.json'))) {
    run(process.execPath,[path.join(builders,'build-identify-history.js'),candidate],{stdio:'inherit'});
    // A replacement line can change the daily draw even with an identical
    // seed. Keep just the changed speakers for the ongoing cutover.
    const prior=JSON.parse(fs.readFileSync(voiceFile,'utf8'));
    run(process.execPath,[path.join(builders,'build-identify-quotes.js'),candidate],{
      stdio:'inherit',env:{...process.env,UMA_BATTLE_ASSETS_DIR:fs.existsSync(assets)?assets:''},
    });
    const previous=path.join(candidate,'generated/identify-previous-lines.json');
    if(Date.now()<Date.parse('2026-12-29T00:00:00+08:00')){
      const current=JSON.parse(fs.readFileSync(voiceFile,'utf8'));
      const changed=fs.existsSync(previous)?JSON.parse(fs.readFileSync(previous,'utf8')):{};
      for(const [id,lines] of Object.entries(prior))
        if(JSON.stringify(lines)!==JSON.stringify(current[id]))changed[id]??=lines;
      fs.writeFileSync(previous,JSON.stringify(changed));
    } else fs.rmSync(previous,{force:true});
    const descriptors=path.join(candidate,'generated/identify-visual-descriptors.json');
    // update.sh moves the applied manifest next to its source directory.
    const delta=path.resolve(incomingRoot,'../../applied-delta.json');
    const changes=fs.existsSync(delta)?JSON.parse(fs.readFileSync(delta,'utf8')).source_changed:null;
    if(!fs.existsSync(descriptors)||!changes||changes.some(name=>name.includes('identify-layers/')||
        name.endsWith('build-identify-similarity.py'))){
      run('python3',[path.join(builders,'../battle_assets/build-identify-similarity.py'),layers,descriptors],{stdio:'inherit'});
    }
  }
}

module.exports = { merge, mergeSoloManifest, stage, stageIdentify, publish, rollback, files, GENERATED, racingRuntimePath };
if (require.main === module) {
  const [operation, ...arguments_] = process.argv.slice(2);
  if (operation === 'stage') {
    stage(...arguments_);
    stageIdentify(arguments_[0],arguments_[2],arguments_[3]);
  }
  else if (operation === 'publish') console.log('Published structured files:', publish(...arguments_));
  else if (operation === 'rollback') rollback(...arguments_);
  else throw new Error('Expected stage, publish or rollback');
}
