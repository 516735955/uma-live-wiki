'use strict';

function visible(value) {
  return require('../shared/html-text.js').decodeEntities(String(value || '').replace(/<[^>]+>/g, ' ')).normalize('NFKC');
}

function numericFacts(value) {
  const normalized = visible(value)
    .replace(/[−﹣]/g, '-')
    .replace(/(?<=\d)[,，](?=\d{3}(?:\D|$))/g, '')
    .replace(/\b(\d{4})-(\d{2})-(\d{2})(?![\d-])/g, '$1/$2/$3')
    .replace(/(?:(\d{4})年\s*)?(\d{1,2})月\s*(\d{1,2})日/g, (_, year, month, day) =>
      (year ? year + '/' : '') + month + '/' + day + ' ')
    .replace(/(?<!\d)(?:(\d{4})\/)?(\d{1,2})\/(\d{1,2})(?![\d/])/g, (_, year, month, day) =>
      (year ? year + '/' : '') + Number(month) + '/' + Number(day));
  // Normalize a date immediately followed by a time; preserve every other
  // numeric boundary as well as meaningful decimal/time separators.
  return (normalized.match(/(?<!\d)[+-]\d+(?:[/:.]\d+)*|\d+(?:[/:.]\d+)*/g) || []).join('|');
}

function restoreDateBoundaries(source, translated) {
  let candidate = String(translated || '');
  // A list marker followed by a date can otherwise look like a decimal.
  const list = String(source || '').match(/^(\d+)\.\s+((?:\d{4}\/)?\d{1,2}\/\d{1,2})\s+\d{1,2}:\d{2}/);
  if (list && candidate.startsWith(list[1] + '.' + list[2]))
    candidate = list[1] + '. ' + candidate.slice(list[1].length + 1);
  // Restore only a date/time boundary explicitly present in the source.
  // Baidu can join "11/6 12:00" as "11/612:00"; guessing the split
  // from the translated digits alone can instead read it as "11/61 2:00".
  for (const match of String(source || '').normalize('NFKC').matchAll(/\b((?:\d{4}\/)?\d{1,2}\/\d{1,2})\s+(\d{1,2}:\d{2})\b/g)) {
    const joined = match[1] + match[2];
    candidate = candidate.replace(/[\d０-９/／:：]+/g, run =>
      run.normalize('NFKC') === joined ? match[1] + ' ' + match[2] : run);
  }
  return candidate;
}

const quantitativeTerms = [
  [/最大|上限|最多|不超过|以下/g, 'maximum'],
  [/最小|最低|至少|不低于|以上/g, 'minimum'],
  [/回限り|回限定|回まで(?=購入)|次为限|次限定|限(?:抽|购|用)?\s*(?=\d)|(?<=\d)次为止/g, 'limit'],
  [/不限(?:次数)?|無制限|制限なし/g, 'unlimited'],
  [/円|日[元圆]|JPY/gi, 'JPY'],
  [/ドル|美元|USD/gi, 'USD'],
  [/ポンド|英镑|GBP/gi, 'GBP'],
  [/ユーロ|欧元|EUR/gi, 'EUR'],
  [/日本時間|日本时间|\bJST\b|(?:UTC|GMT)\+0?9\b/gi, 'UTC+9'],
  [/北京时间|北京時間|(?:UTC|GMT)\+0?8\b/gi, 'UTC+8'],
  [/(?<![A-Za-z])(?:UTC|GMT)(?!\s*[+-]?\d|[A-Za-z])/gi, 'UTC'],
];

// Compare the unit attached to each written quantity, including currency multipliers.
const units = [
  ['日[元圆圓]|円|JPY', 'JPY'], ['ドル|美元|USD', 'USD'], ['ユーロ|欧元|EUR', 'EUR'],
  ['ポンド|英镑|GBP', 'GBP'], ['頭|头|匹', 'horse'], ['人|名|位', 'person'],
  ['時間|小时|小時', 'hour'], ['分間|分钟|分鐘|分(?!之)', 'minute'], ['秒間|秒', 'second'],
  ['キロメートル|公里|千米|km\\b', 'km'], ['メートル|米|m\\b', 'm'],
  ['着|名次', 'placing'], ['回|次', 'times'], ['個|个|つ(?=の|を|に|から|[、。]|$)', 'item'],
];
const unitsPattern = units.map(([pattern]) => '(' + pattern + ')').join('|');
const quantityPattern = new RegExp('(\\d+(?:[.,]\\d+)*)\\s*([千万萬億亿]?)\\s*(?:' + unitsPattern + ')', 'gi');

function quantities(value) {
  const text = visible(value).replace(/(?<=\d)[,，](?=\d{3}(?:\D|$))/g, '');
  return Array.from(text.matchAll(quantityPattern), match => {
    const unit = units[match.slice(3).findIndex(Boolean)][1];
    const scale = match[2].replace('萬', '万').replace('億', '亿');
    // Chinese placing expressions use an ordinal marker before the rank, as in “rank 1”.
    const place = unit === 'person' && text[match.index - 1] === '第';
    return [match[1], scale, place ? 'placing' : unit].join(':');
  }).join('|');
}

function bounds(value) {
  const text = visible(value).replace(/(?<=\d)[,，](?=\d{3}(?:\D|$))/g, '');
  const facts = [];
  for (const match of text.matchAll(/\d+(?:\.\d+)?/g)) {
    const before = text.slice(0, match.index);
    const after = text.slice(match.index + match[0].length).replace(/^\s*(?:万円|万日元|日元|円|元|個|个|頭|匹|人|名|回|次|歳|岁|%|件|枚|张)?\s*/, '');
    if (/(?:最多|最大|上限(?:为)?|不超过)\s*$/.test(before) || /^以下/.test(after)) facts.push('max:' + match[0]);
    if (/(?:至少|最少|最低|不低于)\s*$/.test(before) || /^以上/.test(after)) facts.push('min:' + match[0]);
    if (/(?:约|約|大约|大概)\s*$/.test(before) || /^(?:程度|左右|頃|ごろ)/.test(after)) facts.push('approx:' + match[0]);
  }
  return facts.join('|');
}

function percentageChanges(value) {
  const text = visible(value);
  return Array.from(text.matchAll(/\d+(?:\.\d+)?\s*%/g), match => {
    const before = text.slice(0, match.index).trimEnd();
    const after = text.slice(match.index + match[0].length).trimStart();
    if (/^(?:アップ|増加|上昇|上调|提高|提升|增加)/.test(after) || /(?:提高|提升|上调|增加|上涨|上升)$/.test(before)) return 'up';
    if (/^(?:ダウン|減少|低下|下调|降低|减少)/.test(after) || /(?:降低|下降|下调|减少)$/.test(before)) return 'down';
    return '';
  }).join('|');
}

function translationFactsMatch(source, translated) {
  const candidate = restoreDateBoundaries(source, translated);
  if (numericFacts(source) !== numericFacts(candidate)) return false;
  if (quantities(source) !== quantities(candidate)) return false;
  if (bounds(source) !== bounds(candidate)) return false;
  if (percentageChanges(source) !== percentageChanges(candidate)) return false;
  if (!/\d|[千万萬億亿]|ZXQNAME/i.test(visible(source))) return true;
  // 下記 is often translated as 以下 introducing a list. Keep actual
  // limits, including those following a protected value, in the signature.
  const signature = value => {
    let text = visible(value);
    if (/下記/.test(source)) text = text.replace(/(?<![\dA-Za-z★个次人枚张名元])以下(?=问题|内容|更新|情况|商品|道具|对象|赛马娘|ZXQNAME)/g, '下記');
    return quantitativeTerms.flatMap(([pattern, kind]) =>
      Array.from(text.matchAll(pattern), () => kind)).sort().join('|');
  };
  return signature(source) === signature(candidate);
}
function starFactsMatch(source, translated) {
  const groups = value => (String(value || '').match(/★+/g) || []).map(group => group.length);
  const expected = groups(source);
  const actual = groups(translated);
  return expected.length === actual.length && expected.every((count, index) => count === actual[index]);
}

function untranslatedJapanese(source, translated) {
  // A retained Japanese work title may include particles or a verb ending.
  const text = visible(translated).replace(/[《「『]([^》」』]+)[》」』]/g, (whole, name) =>
    String(source).includes(name) ? '' : whole);
  return (source === translated && /[\u3040-\u30ff]/.test(text)) ||
    /ございます|いたします|ください|されます|しました|となります|のとおり|お知らせ|において|について|により|のため|[ぁ-ん一-龯](?:した|された|している|である|だった)(?=[。！？、\s]|$)/.test(text);
}

module.exports = { translationFactsMatch, restoreDateBoundaries, starFactsMatch, untranslatedJapanese };
