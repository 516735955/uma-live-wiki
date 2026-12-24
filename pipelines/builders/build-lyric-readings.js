#!/usr/bin/env node
/* Derive kana and romaji per canonical lyric line without changing lyric text.
 * Existing manual/source readings always win.  This file is deliberately a
 * separate build step so a missing kuromoji dictionary cannot break metadata
 * collection or erase accepted lyrics.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('node:zlib');
const DynamicDictionaries = require('kuromoji/src/dict/DynamicDictionaries');
const SurrogateAwareString = require('kuromoji/src/util/SurrogateAwareString');
const Tokenizer = require('kuromoji/src/Tokenizer');
const { kanaToRomaji } = require('../../src/shared/search-text.js');

const root = path.join(__dirname, '../..');
const file = path.join(root, 'data/sources/music/lyrics.json');
const value = JSON.parse(fs.readFileSync(file, 'utf8'));
const sharedTokens = value.reading_tokens_by_id ||= {};
const bundledDictionary = path.join(__dirname, 'kuromoji-dict');
const dictionary = fs.existsSync(bundledDictionary)
  ? bundledDictionary
  : path.join(root, 'node_modules/kuromoji/dict');

// The release ships single-member gzip dictionaries. Decode each into its
// final ArrayBuffer so the tokenizer never holds three copies of the 96 MiB set.
async function unpack(file) {
  const packed = fs.readFileSync(file);
  const size = packed.readUInt32LE(packed.length - 4);
  if (!size || size > 64 * 1024 * 1024) throw new Error('Invalid dictionary size');
  const bytes = new Uint8Array(size);
  const stream = zlib.createGunzip({chunkSize: 128 * 1024});
  stream.end(packed);
  let pos = 0;
  for await (const chunk of stream) {
    bytes.set(chunk, pos);
    pos += chunk.length;
  }
  if (pos !== size) throw new Error('Incomplete dictionary');
  return bytes.buffer;
}

async function tokenizerFor(lines) {
  const read = name => unpack(path.join(dictionary, name + '.dat.gz'));
  const dict = new DynamicDictionaries();
  dict.loadTrie(new Int32Array(await read('base')), new Int32Array(await read('check')));
  // Visit exactly the prefixes Kuromoji looks up when building its lattice.
  // A daily update generally uses only a few hundred of the 325k map keys.
  const used = new Set();
  for (const text of lines) {
    for (const sentence of Tokenizer.splitByPunctuation(text)) {
      const chars = new SurrogateAwareString(sentence);
      for (let pos = 0; pos < chars.length; pos++) {
        for (const item of dict.trie.commonPrefixSearch(chars.slice(pos))) used.add(item.v);
      }
    }
  }
  const info = dict.token_info_dictionary;
  const addMapping = info.addMapping;
  info.addMapping = (key, id) => {
    if (used.has(key)) addMapping.call(info, key, id);
  };
  const bytes = async name => new Uint8Array(await read(name));
  dict.loadTokenInfoDictionaries(await bytes('tid'), await bytes('tid_pos'), await bytes('tid_map'));
  delete info.addMapping;
  dict.loadConnectionCosts(new Int16Array(await read('cc')));
  dict.loadUnknownDictionaries(await bytes('unk'), await bytes('unk_pos'), await bytes('unk_map'),
    await bytes('unk_char'), new Uint32Array(await read('unk_compat')), await bytes('unk_invoke'));
  return new Tokenizer(dict);
}

function writeAtomic(target, data) {
  const temp = `${target}.${process.pid}.tmp`;
  // Write in batches so the entire serialized document is never duplicated.
  const { reading_tokens_by_id: readings, ...base } = data;
  try {
    const fd = fs.openSync(temp, 'w');
    try {
      fs.writeFileSync(fd, JSON.stringify(base, null, 2).slice(0, -2));
      let batch = ',\n  "reading_tokens_by_id": {\n', separator = '';
      for (const id of Object.keys(readings)) {
        batch += separator + '    ' + JSON.stringify(id) + ': ' + JSON.stringify(readings[id]);
        separator = ',\n';
        if (batch.length >= 65536) {
          fs.writeFileSync(fd, batch);
          batch = '';
        }
      }
      fs.writeFileSync(fd, batch + '\n  }\n}\n');
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, target);
  } finally {
    if (fs.existsSync(temp)) fs.unlinkSync(temp);
  }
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
  tokenizerFor(pending.keys()).then(tokenizer => {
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
