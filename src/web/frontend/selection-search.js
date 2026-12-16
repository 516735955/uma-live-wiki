// Only public names and readings belong in this index. Match state never enters the ranking.
const compact = text => text.replace(/[^\p{L}\p{N}]/gu, '');
const normalize = text => window.UmaSearch.normalize(text)
  .replace(/[ぁ-ゖ]/g, ch => String.fromCharCode(ch.charCodeAt(0) + 0x60))
  .replace(/ü/g, 'v');
const shortVowels = text => text.replace(/aa|ii|uu|ee|oo|ou/g, pair => pair[0]);

function indexRow(row, song, order) {
  const { pronunciationEntry, kanaToRomaji } = window.UmaSearch;
  const keys = [], seen = new Set(), mixed = [];
  function add(text, kind, field, offsets) {
    const id = kind + ':' + text;
    if (!text || seen.has(id)) return;
    seen.add(id);
    keys.push({ text, kind, field, offsets });
  }
  function roman(raw, kind) {
    const text = compact(normalize(raw));
    add(text, kind);
    add(text.replaceAll('oo', 'ou'), kind);
    add(shortVowels(text), kind);
  }
  function name(raw, field, kind = 0, chinese = false) {
    if (!raw) return;
    const value = normalize(raw);
    const reading = kind === 4 ? 4 : 3;
    const dense = compact(value);
    // Track the source positions of compact text and pinyin without changing the label.
    const offsets = [], syllables = [], positions = [];
    const entry = pronunciationEntry(value);
    let offset = 0, i = 0;
    for (const ch of value) {
      if (compact(ch)) {
        for (let n = 0; n < ch.length; n++) offsets.push(offset);
        if (chinese) {
          const syllable = entry?.syllables?.[i] || pronunciationEntry(ch)?.pinyin || ch;
          syllables.push(syllable.replace(/ü/g, 'v'));
          positions.push(offset);
        }
      }
      offset += ch.length;
      i++;
    }
    const visible = raw.length === value.length ? field : null;
    add(value, kind, visible);
    if (dense !== value) add(dense, kind || 1, visible, offsets);
    if (/[ァ-ヺ]/.test(value) && !/[\u3400-\u9fff]/.test(value)) roman(kanaToRomaji(value), reading);
    if (kind === 4 && entry?.romaji) roman(entry.romaji, reading);
    if (!chinese || !/[\u3400-\u9fff]/.test(value)) return;
    const full = syllables.join('');
    const letters = syllables.flatMap((s,j) => Array(s.length).fill(positions[j]));
    add(full, reading, visible, letters);
    add(syllables.map(s => s[0]).join(''), reading, visible, positions);
    mixed.push({ syllables, positions, field:visible, kind:reading });
    if (full.includes('v')) {
      add(full.replaceAll('v','u'), reading, visible, letters);
      mixed.push({ syllables:syllables.map(s => s.replaceAll('v','u')), positions, field:visible, kind:reading });
    }
  }
  name(row.zh, 'zh', 0, true);
  if (song) {
    name(row.label, 'label');
  } else {
    name(row.ja, 'ja');
    name(row.en, 'en');
    name(row.cv_zh, 'cv_zh', 4, true);
    name(row.cv, 'cv', 4);
  }
  const initials = (song ? row.label : row.en)?.match(/[a-z0-9]+/gi);
  const abbreviation = initials?.length > 1 ? initials.map(word => word[0]).join('').toLowerCase() : '';
  add(abbreviation, 3);
  for (const alias of row.aliases || []) {
    if (alias !== row.label && alias !== row.zh && alias !== row.ja && normalize(alias) !== abbreviation) {
      name(alias, null, 2, !/[ぁ-ヺ]/.test(alias));
    }
  }
  if (song) for (const reading of row.readings || []) add(compact(normalize(reading)), 3);
  return { row, keys, mixed, order };
}

// Walk syllable boundaries with a bounded set of query positions, without enumerating 2^n spellings.
function mixedMatch(parts, q) {
  for (let start = 0; start < parts.length; start++) {
    if (parts[start][0] !== q[0]) continue;
    let offsets = [0];
    for (let end = start; end < parts.length && offsets.length; end++) {
      const next = [], part = parts[end];
      for (const n of offsets) {
        if (part[0] !== q[n]) continue;
        if (n + 1 === q.length || q.slice(n) === part) return [start, end, true];
        if (part.startsWith(q.slice(n))) return [start, end, false];
        if (!next.includes(n + 1)) next.push(n + 1);
        if (part.length > 1 && q.startsWith(part, n) && !next.includes(n + part.length)) next.push(n + part.length);
      }
      offsets = next;
    }
  }
}

function compare(a, b) {
  return a.tier - b.tier || a.position - b.position || a.length - b.length || a.order - b.order;
}

export function createSelectionSearch(rows, { song = false } = {}) {
  const index = rows.map((row, i) => indexRow(row, song, i));
  return input => {
    const raw = normalize(input);
    if (!raw) return [];
    // A title can consist entirely of symbols, for example 「∞」.
    const q = compact(raw) || raw;
    const allowMixed = /^[a-z]{3,}$/.test(q);
    const matches = [];
    for (const { row, keys, mixed, order } of index) {
      let best;
      function consider(key, position, length, exact, end) {
        const { field, offsets, kind } = key;
        const tier = exact ? kind : kind === 4 ? (position ? 12 : 11)
          : (position ? 8 : 5) + Math.max(0, kind - 1);
        const hit = { row, order, tier, position, length, field };
        if (best && compare(best, hit) <= 0) return;
        if (field) hit.range = [offsets?.[position] ?? position, (offsets?.[end] ?? end) + 1];
        best = hit;
      }
      for (const key of keys) {
        const term = raw === q || !key.text.includes(raw) ? q : raw;
        const pos = key.text.indexOf(term);
        if (pos >= 0) consider(key, pos, key.text.length, term === key.text, pos + term.length - 1);
      }
      if (allowMixed && (!best || best.tier > 3)) {
        for (const key of mixed) {
          const match = mixedMatch(key.syllables, q);
          if (!match) continue;
          const [start, end, complete] = match;
          consider({ ...key, offsets:key.positions }, start, q.length + key.syllables.length - (end - start + 1),
            complete && !start && end === key.syllables.length - 1, end);
        }
      }
      if (best) matches.push(best);
    }
    return matches.sort(compare);
  };
}

export const SearchLabel = {
  props: { text:String, range:Array },
  setup(props) {
    return () => {
      const { text, range } = props;
      if (!range || !text) return text;
      const [start, end] = range;
      return [text.slice(0, start), Vue.h('mark', { class:'selection-hit' }, text.slice(start, end)), text.slice(end)];
    };
  },
};
