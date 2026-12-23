#!/usr/bin/env node
/* Derive kana and romaji per canonical lyric line without changing lyric text.
 * Existing manual/source readings always win.  This file is deliberately a
 * separate build step so a missing kuromoji dictionary cannot break metadata
 * collection or erase accepted lyrics.
 */
const fs = require('fs');
const path = require('path');
const kuromoji = require('kuromoji');
const { kanaToRomaji } = require('../../src/shared/search-text.js');

const root = path.join(__dirname, '../..');
const file = path.join(root, 'data/sources/music/lyrics.json');
const value = JSON.parse(fs.readFileSync(file, 'utf8'));
const sharedTokens = value.reading_tokens_by_id ||= {};
const bundledDictionary = path.join(__dirname, 'kuromoji-dict');
const dictionary = fs.existsSync(bundledDictionary)
  ? bundledDictionary
  : path.join(root, 'node_modules/kuromoji/dict');

function writeAtomic(target, data) {
  const temp = `${target}.${process.pid}.tmp`;
  // Keep generated tokens on one reviewable line per canonical lyric line.
  const { reading_tokens_by_id: readings, ...base } = data;
  const rows = Object.entries(readings).map(([id, tokens]) => '    ' + JSON.stringify(id) + ': ' + JSON.stringify(tokens));
  fs.writeFileSync(temp, JSON.stringify(base, null, 2).slice(0, -2)
    + ',\n  "reading_tokens_by_id": {\n' + rows.join(',\n') + '\n  }\n}\n');
  fs.renameSync(temp, target);
}

function kanaFor(token) {
  return token.pronunciation || token.reading || token.surface_form || '';
}

function tokenReading(token) {
  const text = token.surface_form || '';
  const kana = token.pronunciation || token.reading || (/[぀-ヿ]/.test(text) ? text : '');
  const romaji = kana ? romanize(kana) : (/^[A-Za-z0-9][A-Za-z0-9'_-]*$/.test(text) ? text : '');
  return { text, kana, romaji };
}

function romanize(kana) {
  const reading = kanaToRomaji(kana.replace(/[ぢヂ]([ゃゅょャュョ])/g, 'ジ$1')
    .replace(/[ふフ][ゅュ]/g, 'fyu').replace(/[゛゜]/g, ''));
  return /[ぁ-ヿ一-龯]/.test(reading) ? '' : reading;
}

function readingGroups(tokens) {
  const groups = [];
  for (const token of tokens) {
    if (!token.surface_form) continue;
    const part = tokenReading(token);
    const previous = groups.at(-1);
    // Keep a geminate with the consonant it doubles. Attach common endings
    // to their stem so a conjugation cannot wrap in the middle of a word.
    if (previous?.kana && /^[ぁ-ゖァ-ヺー]+$/.test(part.kana) &&
        (/^[ゃゅょャュョ]/.test(part.kana) || /[っッ]$/.test(previous.kana) ||
         (token.pos === '助動詞' && /^(た|だ|たい|ない|ます|れる|られる)$/.test(part.text) && /[ぁ-ヿ一-龯]$/.test(previous.text)))) {
      previous.text += part.text;
      previous.kana += part.kana;
      previous.romaji = romanize(previous.kana);
    } else {
      groups.push(part);
    }
  }
  // A repeated sound effect can span several dictionary tokens. Keep each
  // complete mora group together above the matching characters.
  const result = [];
  for (const part of groups) {
    const prefix = result.at(-1);
    if (prefix && /^[ぁ-ゖ]$/.test(prefix.text) && /^([ぁ-ゖ][ゃゅょ]ん)[ぁ-ゖ]\1/.test(part.text)) {
      prefix.text += part.text.slice(0, 3);
      prefix.kana += part.kana.slice(0, 3);
      prefix.romaji = romanize(prefix.kana);
      part.text = part.text.slice(3);
      part.kana = part.kana.slice(3);
      part.romaji = romanize(part.kana);
    }
    result.push(part);
  }
  return result;
}

// Most incremental runs have no missing readings. Load the dictionary only
// when there is new work, and tokenize each distinct line once per run.
const pending = new Map();
const rebuild = process.argv.includes('--rebuild');
let pruned = false;
const knownLineIds = new Set(Object.values(value.documents || {}).flatMap((document) =>
  (document.lines || []).map((line) => String(line.id || ''))));
for (const lineId of Object.keys(sharedTokens)) {
  if (!knownLineIds.has(lineId)) {
    delete sharedTokens[lineId];
    pruned = true;
  }
}
for (const row of Object.values(value.versions || {})) {
  const lines = value.documents?.[row.document_id]?.lines || [];
  const selected = row.uses_all_lines ? null : new Set(row.line_ids || []);
  for (const { id, text } of lines) {
    if (selected && !selected.has(id)) continue;
    const existingTokens = sharedTokens[id];
    const manual = row.reading_source_by_id?.[id] && row.reading_source_by_id[id] !== 'kuromoji';
    if (manual) continue;
    if (!rebuild && row.kana_by_id?.[id] && row.romaji_by_id?.[id] &&
        existingTokens?.length && existingTokens.map(token => token.text).join('') === text &&
        !existingTokens.some(token => /[ぁ-ヿ一-龯゙]/.test(token.romaji))) continue;
    if (!text || !/[\u3040-\u30ff\u3400-\u9fff]/.test(text)) continue;
    if (!pending.has(text)) pending.set(text, []);
    pending.get(text).push({ row, id });
  }
}
if (!pending.size) {
  if (pruned) writeAtomic(file, value);
  console.log('lyric readings written: 0');
} else {
  kuromoji.builder({ dicPath: dictionary }).build((error, tokenizer) => {
    if (error) throw error;
    let changed = 0;
    for (const [text, entries] of pending) {
      const tokenized = tokenizer.tokenize(text);
      const tokens = readingGroups(tokenized);
      if (tokens.map(token => token.text).join('') !== text) continue;
      const kana = tokenized.map(kanaFor).join('').replace(/[・･]/g, '');
      if (!kana) continue;
      for (const { row, id } of entries) {
        row.kana_by_id ||= {};
        row.romaji_by_id ||= {};
        row.reading_source_by_id ||= {};
        row.kana_by_id[id] ||= kana;
        row.romaji_by_id[id] ||= kanaToRomaji(row.kana_by_id[id]);
        row.reading_source_by_id[id] ||= 'kuromoji';
        if (!sharedTokens[id] || row.reading_source_by_id[id] === 'kuromoji') sharedTokens[id] = tokens;
        changed++;
      }
    }
    if (changed || pruned) writeAtomic(file, value);
    console.log('lyric readings written: ' + changed);
  });
}
