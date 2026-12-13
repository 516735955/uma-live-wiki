'use strict';

const fs = require('node:fs');
const path = require('node:path');

function battleRoster(dataDir) {
  const file = dataDir && path.join(dataDir, 'battle', 'allowlists.json');
  const rules = file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  return {
    canPick: row => row?.role_type === 'uma' && (!rules || rules.selfPickUma.includes(row.id)),
    canPlay: id => !rules || rules.playableUma.includes(id),
    fallback: rules?.fallback || 'daringtact',
  };
}

// Only additions are published. A later code release may already contain some of them.
function extend(raw, mode, extra) {
  if (!extra || Array.isArray(raw)) return raw;
  const key = { models:'models', 'chara-voice':'voices', 'chara-solo':'songs', song:'songs' }[mode];
  if (!raw[key] || !extra[mode]?.length) return raw;
  const rowKey = row => mode === 'models' ? row.character_id : mode === 'chara-solo' ? String(row.live_id) : row.id;
  const rows = new Map(raw[key].map(row => [rowKey(row),row]));
  for (const row of extra[mode]) {
    const id = rowKey(row);
    const prior = rows.get(id);
    if (!prior) rows.set(id,row);
    else if (mode === 'models' || mode === 'chara-solo') {
      const [group,field] = mode === 'models' ? ['variants','outfit'] : ['singers','character_id'];
      const seen = new Set(prior[group].map(item => item[field]));
      rows.set(id,{ ...prior, [group]:prior[group].concat(row[group].filter(item => !seen.has(item[field]))) });
    }
  }
  return { ...raw, [key]:Array.from(rows.values()) };
}

function liveAdditions(root) {
  const file = path.join(root,'_manifests','published.json');
  let current = {}, stamp;
  return () => {
    try {
      const stat = fs.statSync(file,{throwIfNoEntry:false});
      if (stat && stamp !== stat.ino + ':' + stat.mtimeMs) {
        current = JSON.parse(fs.readFileSync(file,'utf8'));
        stamp = stat.ino + ':' + stat.mtimeMs;
      }
    } catch { /* A transient disk error leaves the last working catalog in memory. */ }
    return current;
  };
}

module.exports = { extend, liveAdditions, battleRoster };
