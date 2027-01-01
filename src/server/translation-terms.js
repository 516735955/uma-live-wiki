'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
}

function loadCharacters(root) {
  const index = fs.readFileSync(path.join(root, 'data/sources/characters/character-index-data.js'), 'utf8');
  return JSON.parse(index.slice(index.indexOf('['), index.lastIndexOf(']') + 1));
}

function loadTerms(root, options = {}) {
  const names = new Map([
    ['ウマ娘 プリティーダービー', '赛马娘 Pretty Derby'],
    ['ウマ娘', '赛马娘'],
    ['ユキトンマーチャン', '雪雕真弓快车'],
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
  readJson(path.join(root, 'src/shared/tool-data/translation-glossary.json')).terms.forEach(item => add(item.ja, item.zh));
  (options.characters || loadCharacters(root)).forEach((item) => {
    add(item.ja, item.zh);
    if (item.ja && item.zh) add(item.ja + '役', '饰演' + item.zh);
    if (options.english) add(item.en, item.zh);
    if (item.ja && item.zh) add(item.ja + '号', item.zh);
  });
  const voices = readJson(path.join(root, 'data/generated/voice-actor-profiles.json'));
  // Identical names still belong to the cast. Leaving them unprotected sends
  // an otherwise fully localized cast list back to the translation provider.
  for (const { identity: { ja, zh } } of voices.voice_actors) {
    if (ja && zh && ja.length >= 2) names.set(ja, zh);
  }
  const events = readJson(path.join(root, 'data/generated/events-catalog.json'));
  events.series.forEach((item) => add(item.name_ja, item.name));
  const albums = readJson(path.join(root, 'data/sources/music/albums.json'));
  for (const album of albums) {
    for (const track of album.songs || []) {
      const title = track.name?.trim();
      if (title && /[ぁ-ヿ一-龥]/u.test(title)) add('「' + title + '」', '《' + title + '》');
    }
  }
  const works = readJson(path.join(root, 'data/sources/anime/works.json'));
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
  const namesAndUrls = new RegExp('https?:\\/\\/[^\\s<>"“”「」（）()，。]+|\\d+(?:st|nd|rd|th) EVENT\\b|' + pattern.source, 'g');
  const protectedPattern = new RegExp(namesAndUrls.source + '|' + facts, 'g');
  const revision = crypto.createHash('sha256').update('editorial-date-v8:' + JSON.stringify(terms)).digest('hex').slice(0, 12);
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
    localJapanese(source) {
      const episode = source.match(/^第(\d+)話$/u);
      if (episode) return '第' + episode[1] + '话';
      const added = source.match(/^【((?:\d{4}\/)?\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2})追記】$/u);
      if (added) return '【' + added[1] + '补充】';
      const opened = source.match(/^((?:\d{4}\/)?\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2})から、「ピックアップ プリティーダービーガチャ」と「ピックアップ サポートカードガチャ」が開催しました。$/u);
      if (opened) return opened[1] + '起，“精选育成赛马娘招募”和“精选支援卡招募”正式开启。';
      if (source === 'リバイバルピックアップ プリティーダービーガチャ開催！') return '复刻精选育成赛马娘招募开启！';
      if (source === '各ガチャはお一人様1回限定で引けます。') return '每种招募每人限抽 1 次。';
      const newYear = source.match(/^リリース時期別「★3確定」「SSR確定」(\d{4})年新春ガチャ開催！$/u);
      if (newYear) return '按推出时间分组的「★3 必得」「SSR 必得」' + newYear[1] + ' 年新春招募开启！';
      const zodiac = source.match(/^「★3確定」「SSR確定」([子丑寅卯辰巳午未申酉戌亥])年ガチャ開催！$/u);
      const annual = source.match(/^((?:\d{4}\/)?\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2})から、お一人様1回限定で引ける「★3確定([子丑寅卯辰巳午未申酉戌亥])年ガチャ」と「SSR確定\2年ガチャ」が開催しました。$/u);
      if (zodiac || annual) {
        const year = '鼠牛虎兔龙蛇马羊猴鸡狗猪'['子丑寅卯辰巳午未申酉戌亥'.indexOf(zodiac ? zodiac[1] : annual[2])] + '年招募';
        return zodiac ? '「★3 必得」「SSR 必得」' + year + '开启！' :
          annual[1] + ' 起，每人各限 1 次的「★3 必得' + year + '」与「SSR 必得' + year + '」已开启。';
      }
      // Each abbreviated banner must refer to the same character as its full name.
      const revival = source.match(/^((?:\d{4}\/)?\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2})から、「([^」]+) リバイバルピックアップ プリティーダービーガチャ」（略称：「\2 リバイバルガチャ」）と「([^」]+) リバイバルピックアップ プリティーダービーガチャ」（略称：「\3 リバイバルガチャ」）が開催しました。$/u);
      if (revival && byName.has(revival[2]) && byName.has(revival[3])) {
        const banners = revival.slice(2).map(ja => {
          const name = byName.get(ja);
          return '「' + name + '复刻精选育成赛马娘招募」（简称「' + name + '复刻招募」）';
        });
        return revival[1] + ' 起，' + banners.join('与') + '已开启。';
      }
      const draws = source.match(/^(\d+)\. 『10回引く!』の(\d+)回目から(\d+)回目に登場する★(\d+)育成ウマ娘とSSRサポートカードは、各ガチャで指定された期間にリリースされた内容のみが出現します。$/u);
      if (draws) return draws[1] + '. 「十连抽」共10次，第' + draws[2] + '次至第' + draws[3] + '次出现的★' +
        draws[4] + '育成赛马娘和 SSR 支援卡仅限各招募指定期间推出的内容。';
      const reminder = source.match(/^※『10回引く!』の(\d+)回目だけでなく、(\d+)回目から(\d+)回目(?:から)?も各ガチャで指定された期間にリリースされた内容のみが出現します。$/u);
      if (reminder) return '※「十连抽」共10次，除第' + reminder[1] + '次外，第' + reminder[2] + '次至第' +
        reminder[3] + '次也只会出现各招募指定期间推出的内容。';
      const winner = source.match(/^(・?)当選は、お一人様(\d+)回限りです。$/u);
      if (winner) return winner[1] + '每人中奖仅限' + winner[2] + '次。';
      const pickup = source.match(/^((?:\d{4}\/)?\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2})から、「ピックアップ プリティーダービーガチャ」と「ピックアップ サポートカードガチャ」の開催が決定しました。$/u);
      if (pickup) return pickup[1] + '起，将开启“精选育成赛马娘招募”和“精选支援卡招募”。';
      const period = source.match(/^((?:\d{4}\/)?\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2})頃\s*[～~]\s*((?:\d{4}\/)?\d{1,2}\/\d{1,2}\s+\d{1,2}:\d{2})$/u);
      if (period) return period[1] + ' 左右 ～ ' + period[2];
      const purchase = source.match(/^(\d+)\. プレミアムパスは、トレーニングパスの集計期間開始時から、集計期間終了の(\d+)時間前までの間に、(\d+)回まで購入できます。$/u);
      if (purchase) return purchase[1] + '. 高级通行证的购买时间为本期训练通行证统计开始后至统计结束前' +
        purchase[2] + '小时，每期限购' + purchase[3] + '次。';
      if (/^[・●■]?\s*女神像$/u.test(source)) return source;
      const stay = source.match(/^(\d+)泊(\d+)日(からご都合にあわせて自由に設定可能)?$/u);
      if (stay) return stay[2] + ' 天 ' + stay[1] + ' 晚' + (stay[3] ? '起，可按个人安排自由选择行程时长' : '');
      if (/^[・●■]?\s*交流会$/u.test(source)) return source;
      // Keep the event name, dates and venue in separate slots. A release
      // with any unknown text still goes through the normal translator.
      const event = source.match(/^(.+?)について、『([^』]+)』を、(\d{4}年\d{1,2}月\d{1,2}日[（(][月火水木金土日][）)](?:・(?:\d{1,2}月)?\d{1,2}日[（(][月火水木金土日][）)])*)に(.+)にて開催します。$/u);
      if (event) {
        const slots = [event[1], event[2], event[4]].map(part => this.protect(part));
        if (slots.every(slot => !/[ぁ-ゖァ-ヺ\u3400-\u9fff]/.test(slot.text))) {
          const [intro, name, venue] = slots.map(slot => slot.restore(slot.text));
          if (intro && name && venue)
            return intro + '的「' + name + '」将于 ' + event[3].replace(/[（(]([月火水木金土日])[）)]/g,
              (_, day) => '（周' + weekdays[day] + '）').replace(/・/g, '、') + '在' + venue.replace(/・/g, '·') + '举行。';
        }
      }
      const known = this.protect(source);
      return known.count && !/[ぁ-ゖァ-ヺ\u3400-\u9fff]/.test(known.text) ? known.restore(known.text) : '';
    },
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
      // Keep card ratings and the fixed evolution rule outside the provider query.
      // The variable outfit, character and skill still use the usual name checks.
      const card = source.match(/^(・?\s*★+\s*)(\[[^\]]+\][^\s。★]+)$/u);
      const evolution = source.match(/^(\[[^\]]+\].+?の覚醒スキル「[^」]+」)は、2つの進化スキルのうち育成中に進化条件を満たしたものから、どちらか1つのみ選択して進化させることができます。$/u);
      if (card || evolution) {
        const inner = this.protect(card ? card[2] : evolution[1], namespace);
        return { ...inner, restore(value) {
          const name = inner.restore(value);
          if (!name?.trim()) return null;
          return card ? card[1] + name : name + '有 2 个进化技能可选。育成时，只能从满足进化条件的技能中选择 1 个进行进化。';
        } };
      }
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

module.exports = { loadTerms, loadCharacters, createTerms, readJson };

if (require.main === module) {
  const terms = createTerms(loadTerms(path.resolve(__dirname, '..', '..')));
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
