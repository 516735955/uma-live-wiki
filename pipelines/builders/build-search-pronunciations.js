'use strict';

// Build offline pronunciation data. This runs during data/build or publish;
// the website never needs pinyin-pro at runtime.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const searchText = require('../../src/shared/search-text.js');
let pinyin;
let kuromoji;
try { ({ pinyin } = require('pinyin-pro')); }
catch (error) {
  console.error('[search-pronunciations] pinyin-pro is unavailable; keeping the existing mapping');
  process.exitCode = 2;
  return;
}
try { kuromoji = require('kuromoji'); }
catch (error) {
  console.error('[search-pronunciations] kuromoji is unavailable; Japanese romaji entries will be omitted');
}

const root = path.resolve(__dirname, '../..');
const inputFiles = [
  'data/sources/characters/character-index-data.js', 'data/generated/voice-actor-profiles.json', 'data/generated/horses-list.js',
  'data/generated/events-catalog.json', 'data/sources/events/venues.json', 'data/sources/events/groupings.json',
  'data/generated/song-catalog.json', 'data/sources/music/albums.json', 'data/generated/creator-catalog.json',
  'data/sources/anime/works.json', 'data/sources/anime/units.json', 'data/sources/news/news-snapshot.json',
  'data/sources/news/lantis-news.json', 'data/generated/racing/catalog.json'
];
const values = new Set();
const uiTexts = new Set();
const japaneseCandidates = new Set();
const uiKeyPattern = /(?:title|name|label|alias|venue|identity|artist|author)/i;
// Confirmed readings for titles where a general dictionary chooses an
// unsuitable segmentation. Values include both spaced and compact search forms.
const ROMAJI_OVERRIDES = {'繚乱縁舞':'ryouran enbu ryouranenbu'};
function katakanaToRomaji(value) {
  return searchText.kanaToRomaji(value);
}
function normalizeKey(value) {
  return searchText.normalize(value);
}
function collect(value, target = values) {
  if (typeof value === 'string') {
    if (/[\u3400-\u9fffぁ-んァ-ン]/.test(value) && value.length <= 120) target.add(value);
  } else if (Array.isArray(value)) value.forEach(item => collect(item, target));
  else if (value && typeof value === 'object') Object.values(value).forEach(item => collect(item, target));
}
function collectJapanese(value, key = '') {
  if (typeof value === 'string') {
    if ((key === 'ja' || key === 'title' || key === 'name' || key === 'aliases') && /[\u3400-\u9fffぁ-んァ-ン]/.test(value) && value.length <= 120) japaneseCandidates.add(value);
  } else if (Array.isArray(value)) value.forEach(item => collectJapanese(item, key));
  else if (value && typeof value === 'object') Object.entries(value).forEach(([childKey, child]) => collectJapanese(child, childKey));
}
function collectUi(value, key, target = uiTexts) {
  if (typeof value === 'string') {
    if (uiKeyPattern.test(String(key || '')) && /[\u3400-\u9fffぁ-んァ-ン]/.test(value) && value.length <= 120) target.add(value);
  } else if (Array.isArray(value)) value.forEach(item => collectUi(item, key, target));
  else if (value && typeof value === 'object') Object.entries(value).forEach(([childKey, child]) => collectUi(child, childKey, target));
}
function readValue(file) {
  const source = fs.readFileSync(path.join(root, file), 'utf8');
  if (file.endsWith('.js')) return JSON.parse(source.replace(/^window\.\w+\s*=\s*/, '').replace(/;\s*$/, ''));
  const value=JSON.parse(source);
  if (file === 'data/generated/racing/catalog.json') return Object.fromEntries(
    ['events','people','farms','clubs','courses'].map(kind=>[kind,Object.values(value[kind]||{}).map(item=>({
      name:item.zh,ja:item.ja,en:item.en,aliases:item.aliases||[]
    }))]));
  return value;
}
async function main() {
for (const file of inputFiles) {
  try {
    if (fs.existsSync(path.join(root, file))) {
      const data = readValue(file);
      collect(data);
      if (['data/generated/song-catalog.json','data/sources/music/albums.json','data/sources/characters/character-index-data.js','data/generated/voice-actor-profiles.json','data/generated/horses-list.js','data/sources/anime/works.json','data/sources/anime/units.json','data/generated/racing/catalog.json'].includes(file)) collectJapanese(data);
    }
  }
  catch (error) { console.warn('[search-pronunciations] skipped', file, error.message); }
}
let tokenizer = null;
if (kuromoji) {
  try {
    tokenizer = await new Promise((resolve, reject) => kuromoji.builder({ dicPath: path.join(__dirname, '../../node_modules/kuromoji/dict') }).build((error, value) => error ? reject(error) : resolve(value)));
  } catch (error) { console.warn('[search-pronunciations] skipped Japanese readings:', error.message); }
}
// Keep single-character entries as a compact offline fallback so a query can
// be a substring of a title (for example “赛马娘” in a longer event title).
// Full phrases still win whenever the source contains the complete phrase.
for (const text of Array.from(values)) {
  for (const ch of text) if (/^[\u3400-\u9fff]$/.test(ch)) values.add(ch);
}
const items = {};
for (const text of values) {
  const syllables = pinyin(text, { toneType: 'none', type: 'array' });
  const roman = syllables.join('').toLowerCase();
  const item = {
    pinyin: roman,
    initials: syllables.map(item => item[0] || '').join('').toLowerCase()
  };
  if (tokenizer && japaneseCandidates.has(text)) {
    const tokens = tokenizer.tokenize(text);
    const readings = tokens.map(token => token.pronunciation || '').filter(Boolean);
    if (readings.length === tokens.length) {
      const reading = ROMAJI_OVERRIDES[text] || katakanaToRomaji(readings.join(''));
      if (reading) item.romaji = reading;
    }
  }
  if ((item.pinyin && /[a-z]/.test(item.pinyin)) || item.romaji) {
    const key=normalizeKey(text), previous=items[key];
    items[key]={...previous,...item,...(previous?.romaji&&!item.romaji?{romaji:previous.romaji}:{})};
  }
}
// Person names use the maintained kana reading, not dictionary guesses about
// individual kanji. Aliases retain their existing Chinese pronunciations.
for (const actor of readValue('data/generated/voice-actor-profiles.json').voice_actors || []) {
  const identity = actor.identity || {};
  if (!identity.kana) continue;
  const reading = katakanaToRomaji(identity.kana).replace(/\s/g, '');
  for (const value of [identity.zh, identity.ja, ...(identity.aliases || [])].filter(Boolean)) {
    const key = normalizeKey(value);
    items[key] = { ...(items[key] || {}), romaji: reading };
  }
}
const contentHash = crypto.createHash('sha256').update(JSON.stringify(items)).digest('hex').slice(0, 12);
const document = { schema_version: 1, content_hash: contentHash, items };
function atomic(file, content) {
  const temp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temp, content);
  fs.renameSync(temp, file);
}
if (!process.argv.includes('--ui-only')) atomic(path.join(root, 'src/shared/tool-data/search-pronunciations.json'), JSON.stringify(document) + '\n');
for (const file of inputFiles) {
  try {
    collectUi(readValue(file), '', uiTexts);
  } catch (error) { /* already warned above */ }
}
for (const text of Array.from(uiTexts)) {
  for (const ch of text) if (/^[\u3400-\u9fff]$/.test(ch)) uiTexts.add(ch);
}
const uiValues = {};
for (const text of uiTexts) {
  const key = normalizeKey(text);
  const entry = items[key];
  if (!entry) continue;
  if (!/^[\u3400-\u9fffぁ-んァ-ン\s·・，。！？、“”‘’（）()\-—]+$/.test(key)) continue;
  // Single-character pronunciation is the default. Keep a phrase only when
  // phrase-level pinyin differs (usually a confirmed polyphonic name).
  const chars = Array.from(key);
  const composed = chars.map(ch => items[ch]?.pinyin || '').join('');
  const initials = chars.map(ch => items[ch]?.initials || '').join('');
  if (chars.length > 1 && entry.pinyin === composed && entry.initials === initials && !entry.romaji) continue;
  const compact = [entry.pinyin, entry.initials];
  if (entry.romaji) compact.push(entry.romaji);
  uiValues[key] = compact;
}
// Store syllable boundaries only for phrases with a contextual reading.
const { characterAliases } = require('../../src/battle/server/battle-catalog.js');
const selectionNames = readValue('data/sources/characters/character-index-data.js')
  .flatMap(row => [row.zh, row.cv_zh, ...characterAliases(row)]);
for (const title of Object.values(require('../../src/shared/tool-data/battle-song-titles.json').songs)) {
  selectionNames.push(title.zh, ...(title.aliases || []));
}
for (const value of selectionNames) {
  const key = normalizeKey(value);
  if (!/[\u3400-\u9fff]/.test(key)) continue;
  const chars = Array.from(key);
  const syllables = pinyin(key, { toneType:'none', type:'array', nonZh:'spaced' });
  for (const ch of chars) {
    if (!/[\u3400-\u9fff]/.test(ch) || uiValues[ch]) continue;
    const py = pinyin(ch, { toneType:'none' });
    uiValues[ch] = [py, py[0]];
  }
  if (syllables.length === chars.length && chars.some((ch, i) => /[\u3400-\u9fff]/.test(ch) && uiValues[ch][0] !== syllables[i])) {
    uiValues[key] = [syllables.join(''), syllables.map(s => s[0]).join(''), uiValues[key]?.[2] || '', syllables];
  }
}
atomic(path.join(root, 'src/web/search-pronunciations-ui.js'), `window.UmaSearchPronunciations = ${JSON.stringify(uiValues)};\n`);
console.log(`[search-pronunciations] mapped ${Object.keys(items).length} values; ui ${Object.keys(uiValues).length}`);
}
main().catch(error => { console.error('[search-pronunciations] failed:', error); process.exitCode = 1; });
