'use strict';
const assert = require('assert');
const search = require('../../src/shared/search-text.js');

assert(search.includes('パカライブ', 'ぱかライブ'));
assert(search.includes('ウマ娘 プリティーダービー', 'ウマ娘　プリティーダービー'));
assert(search.includes(['Special Week', '特别周'], 'special week'));
assert(search.includes('北部玄驹', 'beibuxuanju'));
assert(search.includes('北部玄驹', 'bbxj'));
assert(search.includes('特别周', 'tbz'));
assert(search.includes(['赛马娘 Pretty Derby 春公演'], '赛马娘'));
assert(search.includes(['赛马娘 Pretty Derby 春公演'], 'smn'));
assert(search.includes(['赛马娘 Pretty Derby'], '賽馬娘'));
assert(search.includes(['黄金船'], '黃金船'));
assert(search.includes('東京','tokyo'));
assert(search.includes('東京','tookyoo'));
assert(search.includes('東京','Tōkyō'));
assert(search.includes('レーン','ren'));
assert(search.includes('レーン','reen'));
assert(search.includes('赛马场','賽馬場'));
assert(!search.includes('Machico', 'Lynn'));
assert.strictEqual(search.kanaToRomaji('キャラ'), 'kyara');
assert.strictEqual(search.kanaToRomaji('トウカイテイオー'), 'toukaiteioo');
assert.strictEqual(search.kanaToRomaji('マックイーン'), 'makkuiin');
assert(search.includes('无声铃鹿', '無聲鈴鹿'));
assert(search.includes('特别周', '特別週'));
assert(search.includes('特别周', 'te bie zhou'));
assert(search.includes('梦之旅', 'mengzhilv'));
assert(search.includes('黄金旅程', 'huangjinlucheng'));
assert(search.includes('爱慕律动', 'aimulüdong'));
assert(search.includes('东海帝王', 'dong hai di wang'));
assert(search.includes('ダービー', 'daabii'));
assert(search.includes('ダービー', 'dābī'));
assert(search.rank(['特别周'], '特别周') < search.rank(['特别周纪念活动'], '特别周'));
assert(search.includes('繚乱縁舞', 'ryouran enbu'));
assert(search.includes('繚乱縁舞', 'ryouranenbu'));

// Exercise the compact browser dictionary, including its contextual syllable boundaries.
const vm = require('node:vm');
const fs = require('node:fs');
const path = require('node:path');
const { characterAliases, battleRoster } = require('../../src/battle/server/battle-catalog.js');
const { createSelectionSearch } = require('../../src/web/frontend/selection-search.js');
global.window = {};
for (const file of ['../../src/web/search-pronunciations-ui.js', '../../src/shared/search-text.js', '../../data/sources/characters/character-index-data.js']) {
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, file), 'utf8'), { window });
}
const picker = window.CHAR_INDEX.filter(battleRoster(path.join(__dirname,'../../data')).canPick)
  .map(row => ({ ...row, aliases:characterAliases(row) }));
const find = createSelectionSearch(picker);
const results = q => find(q).map(hit => hit.row.zh);
assert.deepEqual(results('Ｙｇ'), ['勇敢之心','月光露娜希','黄金旅程','谋勇兼备','待兼诗歌剧','旺紫丁']);
assert.equal(find('yg')[2].field, 'en');
for (const q of ['tebz','tbzhou','tebiez','t b z','特別周','すぺしゃるうぃーく','小特']) {
  assert.equal(results(q)[0], '特别周', q);
}
for (const q of ['Stay Gold','staygold','SG','suteigōrudo','huangjinlvcheng','黄 金 旅 程','matsudasatsumi']) {
  assert.equal(results(q)[0], '黄金旅程', q);
}
assert.equal(results('gymj')[0], '谷水琴蕾');
assert.deepEqual(find('tebz')[0].range, [0,3]);
const actor = createSelectionSearch([{zh:'特别周纪念'}, {zh:'甲',cv_zh:'特别周',id:'private-id'}]);
assert.equal(actor('特别周')[0].row.zh, '甲');
assert.equal(actor('private-id').length, 0);
const songs = createSelectionSearch([{ label:'Make debut!', zh:'闪耀出道！', aliases:['出道吧'],
  cast:['特别周'], lyrics:'隐藏歌词', album_name:'隐藏专辑' }], { song:true });
for (const q of ['shanycd', 'sycd', 'ＭＤ', 'makedebut', '出道吧']) assert.equal(songs(q).length, 1, q);
for (const q of ['特别周','隐藏','tbz']) assert.equal(songs(q).length, 0, q);
const symbolic = createSelectionSearch([{ label:'∞', zh:'无限' }, { label:'Make debut!' }], { song:true });
assert.deepEqual(symbolic('∞').map(hit => hit.row.label), ['∞']);
assert.equal(symbolic('　').length, 0);
console.log('search text checks passed');
