'use strict';

function visible(value) {
  return require('./html-text').decodeEntities(String(value || '').replace(/<[^>]+>/g, ' ')).normalize('NFKC');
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
  [/最大|上限|最多|不超过|(?<=\d)以下/g, 'maximum'],
  [/最小|最低|至少|不低于|(?<=\d)以上/g, 'minimum'],
  [/回限り|回限定|次为限|次限定|限(?:抽|购|用)?\s*(?=\d)|(?<=\d)次为止/g, 'limit'],
  [/不限(?:次数)?|無制限|制限なし/g, 'unlimited'],
  [/円|日[元圆]|JPY/gi, 'JPY'],
  [/ドル|美元|USD/gi, 'USD'],
  [/ポンド|英镑|GBP/gi, 'GBP'],
  [/ユーロ|欧元|EUR/gi, 'EUR'],
  [/%\s*(?:アップ|上调|提高|提升|增加)|(?:提高|提升|上调|增加)\s*\d+(?:\.\d+)?\s*%/gi, 'percent-up'],
  [/%\s*(?:ダウン|下调|降低|减少)|(?:降低|下调|减少)\s*\d+(?:\.\d+)?\s*%/gi, 'percent-down'],
  [/日本時間|日本时间|\bJST\b|(?:UTC|GMT)\+0?9\b/gi, 'UTC+9'],
  [/北京时间|北京時間|(?:UTC|GMT)\+0?8\b/gi, 'UTC+8'],
  [/(?<![A-Za-z])(?:UTC|GMT)(?!\s*[+-]?\d|[A-Za-z])/gi, 'UTC'],
];

function translationFactsMatch(source, translated) {
  const candidate = restoreDateBoundaries(source, translated);
  if (numericFacts(source) !== numericFacts(candidate)) return false;
  if (!/\d|ZXQNAME/i.test(visible(source))) return true;
  const signature = value => quantitativeTerms.flatMap(([pattern, kind]) =>
    Array.from(visible(value).matchAll(pattern), match => [match.index, kind])).sort((x, y) => x[0] - y[0]).map(x => x[1]).join('|');
  return signature(source) === signature(candidate);
}
function starFactsMatch(source, translated) {
  const groups = value => (String(value || '').match(/★+/g) || []).map(group => group.length);
  const expected = groups(source);
  const actual = groups(translated);
  return expected.length === actual.length && expected.every((count, index) => count === actual[index]);
}

function untranslatedJapanese(source, translated) {
  return (source === translated && /[\u3040-\u30ff]/.test(source)) ||
    /ございます|いたします|ください|されます|しました|となります|のとおり|お知らせ|において|について|により|のため/.test(visible(translated));
}

module.exports = { translationFactsMatch, restoreDateBoundaries, starFactsMatch, untranslatedJapanese };
