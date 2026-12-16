'use strict';

const fs = require('node:fs');
const path = require('node:path');

const nicknames = {
  specialweek:['小特','特酱','斯佩','スペちゃん'], silencesuzuka:['铃鹿','无声铃鹿','スズカ'],
  tokaiteio:['帝皇','东海帝王','帝宝','テイオー'], oguricap:['阿帽','小栗','オグリ'],
  goldship:['阿船','黄金船','ゴルシ'], vodka:['伏特加'], daiwascarlet:['大和赤骥','大和','ダスカ'],
  mejiromcqueen:['麦昆','麦奎因','マックイーン'], symbolirudolf:['皇帝','会长','鲁铎象征'],
  tamamocross:['小玉','玉藻','タマ'], haruurara:['乌拉拉','春丽'],
  nicenature:['内恰','素质','ネイチャ'], twinturbo:['双涡轮'], kitasanblack:['北黑','小北','キタちゃん'],
  satonodiamond:['里钻','钻石','ダイヤちゃん'], daringtact:['谋勇','勇宝','达令'],
  tmoperao:['好歌剧','歌剧王','オペラオー'], agnestachyon:['速子','爱丽速子','タキオン'],
  manhattancafe:['咖啡','曼城茶座','カフェ'], riceshower:['米浴','米宝','ライス'],
  supercreek:['小海湾','大海湾'], taninogimlet:['谷野美酒'],
  matikanetannhauser:['诗歌剧','マチタン'], admirevega:['爱慕织姬','阿雅贝','アヤベ'],
  seiunsky:['小青','青云','ウンス'], meishodoto:['怒涛','名将怒涛'], grasswonder:['草上飞','小草'],
};
function characterAliases(row) {
  return [...new Set([...(row.aliases || []), ...(nicknames[row.id] || []),
    row.en?.split(/[ -]+/).filter(Boolean).map(s => s[0]).join('')].filter(Boolean))];
}

function battleRoster(dataDir) {
  const file = dataDir && path.join(dataDir, 'sources/battle', 'allowlists.json');
  const rules = file && fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null;
  return {
    canPick: row => row?.role_type === 'uma' && (!rules || rules.selfPickUma.includes(row.id)),
    canPlay: id => !rules || rules.playableUma.includes(id),
    fallback: rules?.fallback || 'daringtact',
  };
}

// Only additions are published. A later code release may already contain some of them.
function extend(raw, mode, extra) {
  if (!extra || !raw || Array.isArray(raw)) return raw;
  const key = { models:'models', 'chara-voice':'voices', 'chara-solo':'songs', song:'songs' }[mode];
  if (!Array.isArray(raw[key]) || !Array.isArray(extra[mode]) || !extra[mode].length) return raw;
  const rowKey = row => mode === 'models' ? row.character_id : mode === 'chara-solo' ? String(row.live_id) : row.id;
  const rows = new Map(raw[key].filter(Boolean).map(row => [rowKey(row),row]));
  for (const row of extra[mode]) {
    if (!row) continue;
    const id = rowKey(row);
    const prior = rows.get(id);
    if (!prior) rows.set(id,row);
    else if (mode === 'models' || mode === 'chara-solo') {
      const [group,field] = mode === 'models' ? ['variants','outfit'] : ['singers','character_id'];
      const items = Array.isArray(prior[group]) ? prior[group].filter(Boolean) : [];
      const seen = new Set(items.map(item => item[field]));
      if (!Array.isArray(row[group])) continue;
      for (const item of row[group]) {
        if (!item || seen.has(item[field])) continue;
        items.push(item);
        seen.add(item[field]);
      }
      rows.set(id,{ ...prior, [group]:items });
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
      if (!stat && stamp) { current = {}; stamp = undefined; }
      if (stat && stamp !== stat.ino + ':' + stat.ctimeMs) {
        current = JSON.parse(fs.readFileSync(file,'utf8'));
        if (!current || typeof current !== 'object' || Array.isArray(current)) current = {};
        stamp = stat.ino + ':' + stat.ctimeMs;
      }
    } catch { /* A transient disk error leaves the last working catalog in memory. */ }
    return current;
  };
}

module.exports = { characterAliases,  extend, liveAdditions, battleRoster };
