'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function loadTerms(root, options = {}) {
  const names = new Map([
    ['ウマ娘 プリティーダービー', '赛马娘 Pretty Derby'],
    ['ウマ娘', '赛马娘'],
    ['ぱかチューブっ！', 'PakaTube'],
    ['ぱかチューブっ!', 'PakaTube'],
    ['レジェンドレース', '传奇赛事'],
    ['育成シナリオ', '育成剧本'],
    ['トゥインクルコレクション プリティーダービーガチャ', 'Twinkle Collection 育成赛马娘招募'],
    ['トゥインクルコレクション', 'Twinkle Collection'],
    ['プリティーダービーガチャ', '育成赛马娘招募'],
    ['SSR確定スピードガチャ', 'SSR 速度支援卡必得招募'],
    ['お一人様1回限定', '每人限用一次'],
    ['10回引く!（有償）', '付费十连抽'],
    ['10回引く!（通常）', '普通十连抽'],
    ['10回引く!', '十连抽'],
    ['1回引く!', '单抽'],
    ['1日1回限定', '每日限抽一次'],
    ['有償ジュエル', '付费宝石'],
    ['無償ジュエル', '免费宝石'],
    ['サポートカード', '支援卡']
  ]);
  const add = (ja, zh) => {
    if (ja && zh && ja !== zh && ja.length >= 2) names.set(ja, zh);
  };
  readJson(path.join(root, 'uma_tools/translation-glossary.json')).terms.forEach(item => add(item.ja, item.zh));
  const index = fs.readFileSync(path.join(root, 'data/character_index_data.js'), 'utf8');
  JSON.parse(index.slice(index.indexOf('['), index.lastIndexOf(']') + 1)).forEach((item) => {
    add(item.ja, item.zh);
    if (item.ja && item.zh) add(item.ja + '役', '饰演' + item.zh);
    if (options.english) add(item.en, item.zh);
    if (item.ja && item.zh) add(item.ja + '号', item.zh);
  });
  const voices = readJson(path.join(root, 'data/voice_actor_profiles.json'));
  voices.voice_actors.forEach((item) => add(item.identity.ja, item.identity.zh));
  const events = readJson(path.join(root, 'data/events_catalog.json'));
  events.series.forEach((item) => add(item.name_ja, item.name));
  const albums = readJson(path.join(root, 'data/albums.json'));
  for (const album of albums) {
    for (const track of album.songs || []) {
      const title = track.name?.trim();
      if (title && /[ぁ-ヿ一-龥]/u.test(title)) add('「' + title + '」', '《' + title + '》');
    }
  }
  const works = readJson(path.join(root, 'data/anime/works.json'));
  works.works.forEach((item) => add(item.title_ja, item.title_zh));
  if (options.english) {
    add('Umamusume: Pretty Derby', '赛马娘 Pretty Derby');
    add('Umamusume', '赛马娘');
  }
  // Published translations used these spellings before sharing the event glossary.
  for (const [ja, zh] of [
    ['谷野美酒', '谷水琴蕾'],
    ['そこそこぱか直播TV', 'SokoSoko PakaLive TV'],
    ['そこそこぱかLIVE TV', 'SokoSoko PakaLive TV'],
    ['そこそこぱかLive TV', 'SokoSoko PakaLive TV'],
    ['そこそこPakaLive TV', 'SokoSoko PakaLive TV'],
    ['马马虎虎ぱか直播TV', 'SokoSoko PakaLive TV'],
    ['ぱか直播TV', 'PakaLive TV'],
    ['ぱかLIVE TV', 'PakaLive TV'],
    ['ぱかLive TV', 'PakaLive TV'],
    ['ぱか演出TV', 'PakaLive TV'],
    ['ぱか频道！', 'PakaTube'],
  ]) add(ja, zh);
  return Array.from(names, ([ja, zh]) => ({ ja, zh })).sort((a, b) => b.ja.length - a.ja.length || a.ja.localeCompare(b.ja));
}

function createTerms(terms) {
  const byName = new Map(terms.map((term) => [term.ja, term.zh]));
  const pattern = new RegExp(terms.map((term) => term.ja.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'g');
  const facts = '(?:\\d{4}/)?\\d{1,2}/\\d{1,2}\\s+\\d{1,2}:\\d{2}|[+-]?\\d+(?:[,./:]\\d+)*';
  const protectedPattern = new RegExp('https?:\\/\\/[^\\s<>"“”「」（）()，。]+|' + pattern.source + '|' + facts, 'g');
  const namesAndUrls = new RegExp('https?:\\/\\/[^\\s<>"“”「」（）()，。]+|' + pattern.source, 'g');
  const revision = crypto.createHash('sha256').update('editorial-date-v7:' + JSON.stringify(terms)).digest('hex').slice(0, 12);
  const weekdays = { 月: '一', 火: '二', 水: '三', 木: '四', 金: '五', 土: '六', 日: '日' };
  function formatDates(value) {
    return value.replace(/(\d{1,2}\s*月\s*\d{1,2}\s*日|\d{1,2}\/\d{1,2})\s*[（(]([月火水木金土日])(?:曜日)?[）)]/g,
      (_, date, day) => date + '（周' + weekdays[day] + '）');
  }
  function letters(number) {
    let result = '';
    do { result = String.fromCharCode(65 + number % 26) + result; number = Math.floor(number / 26) - 1; } while (number >= 0);
    return result;
  }
  return {
    revision,
    matchesSource(source, target) {
      if (!terms.length) return true;
      const visible = value => String(value || '').replace(/<[^>]+>|https?:\/\/[^\s<>"「」]+/g, '');
      const translated = visible(target).normalize('NFKC').replace(/\s+/g, '');
      const counts = new Map();
      for (const [name] of visible(source).matchAll(pattern)) {
        const expected = byName.get(name).normalize('NFKC').replace(/\s+/g, '');
        counts.set(expected, (counts.get(expected) || 0) + 1);
      }
      return [...counts].every(([name, count]) => translated.split(name).length - 1 >= count);
    },
    normalize(translated) {
      if (!terms.length) return String(translated || '');
      // Correct visible terminology without rewriting markup or Japanese URLs.
      return String(translated || '').split(/(<[^>]+>|https?:\/\/[^\s<>"“”「」]+)/g)
        .map(part => part.startsWith('<') || /^https?:\/\//.test(part)
          ? part : formatDates(part.replace(pattern, name => byName.get(name))))
        .join('');
    },
    forTranslation(source, namespace = '') {
      const protectedText = this.protect(source, namespace);
      if (protectedText.count < 2 || !/\d/.test(source) || /https?:\/\//i.test(source)) return protectedText;
      // In numeric prose consecutive placeholders get merged or dropped by the provider.
      return this.protect(source, namespace, false);
    },
    protect(source, namespace = '', protectNumbers = true) {
      if (!terms.length) return { text: String(source), count: 0, restore: value => String(value || '') };
      const replacements = [];
      const text = String(source).replace(protectNumbers ? protectedPattern : namesAndUrls, (name) => {
        // Numeric identifiers lose repeated zeroes in real long-form translations.
        const prefix = namespace === '' ? '' : letters(Number(namespace)) + 'Z';
        const token = 'ZXQNAME' + prefix + letters(replacements.length) + 'QXZ';
        replacements.push({ token, value: byName.get(name) || name });
        return token;
      });
      return {
        text, count: replacements.length,
        restore(translated) {
          let value = String(translated || '');
          for (const replacement of replacements) {
            if (value.split(replacement.token).length !== 2) return null;
            value = value.replace(replacement.token, replacement.value);
          }
          return /ZXQNAME[A-Z0-9]+QXZ/i.test(value) ? null : formatDates(value);
        }
      };
    }
  };
}

module.exports = { loadTerms, createTerms, readJson };

if (require.main === module) {
  const terms = createTerms(loadTerms(path.resolve(__dirname, '..')));
  let input = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', chunk => { input += chunk; });
  process.stdin.on('end', () => {
    const rows = JSON.parse(input);
    process.stdout.write(JSON.stringify(rows.map(row => ({ ...row,
      title_zh: terms.normalize(row.title_zh), message_zh: terms.normalize(row.message_zh),
      fragments: Object.fromEntries(Object.entries(row.fragments || {}).map(([source, target]) => [source, terms.normalize(target)])),
    }))));
  });
}
