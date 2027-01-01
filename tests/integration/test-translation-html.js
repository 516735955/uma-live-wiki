'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { createTerms } = require('../../src/server/translation-terms.js');
const { createService } = require('../../src/server/server-translation.js');
const { splitHtmlText } = require('../../src/shared/html-text.js');

async function main() {
  const { translationFactsMatch } = require('../../src/server/translation-facts.js');
  assert(translationFactsMatch('4. 12/28 12:00より前', '4.12/2812:00之前'));
  assert(!translationFactsMatch('4. 12/28 12:00より前', '4.12/2812:01之前'));
  assert(translationFactsMatch('12/28 12:00ごろに下記アップデート', '12/28 12:00左右实施以下更新'));
  assert(!translationFactsMatch('下記の2個以下', '以下商品至少2个'));
  assert(!translationFactsMatch('下記の2個以下', '以下商品2个'));
  const local = createTerms([]);
  assert.equal(local.localJapanese('第13話'), '第13话');
  assert.equal(local.localJapanese('【12/28 15:00追記】'), '【12/28 15:00补充】');
  assert.equal(local.localJapanese('第13話は延期'), '');
  assert(translationFactsMatch('【11/6 18:40追記】', '【11/618:40补充】'), 'a source date/time boundary survives omitted whitespace');
  assert(!translationFactsMatch('【11/6 18:40追記】', '【11/618:41补充】'), 'changed minutes are still rejected');
  assert(!translationFactsMatch('11/6 12:00', '11/61 2:00'), 'a different date and hour are not accepted');
  assert(translationFactsMatch('11/10 12:00', '11月10日12:00'), 'equivalent Chinese dates with times are accepted');
  assert(!translationFactsMatch('11/11 11:59', '11/11:59'), 'an omitted hour or day is still rejected');
  assert(translationFactsMatch('2026/11/16 12:00', '2026/11/1612:00'), 'a full source date keeps its time boundary');
  assert(!translationFactsMatch('2026/11/16 12:00', '2026/11/1612:01'), 'changed minutes in a full date are rejected');
  assert(translationFactsMatch('2026年12月6日', '2026/12/06'));
  assert(translationFactsMatch('10円以上', '至少10日元'));
  assert(translationFactsMatch('1時間30分', '1小时30分钟'));
  assert(translationFactsMatch('3つの特典', '3个特典'));
  assert(!translationFactsMatch('3つの特典', '3次特典'));
  assert(translationFactsMatch('12/23 12:00頃', '12/23 12:00左右'));
  assert(!translationFactsMatch('12/23 12:00頃', '12/23 12:00'));
  const { untranslatedJapanese } = require('../../src/server/translation-facts.js');
  assert(untranslatedJapanese('東京で勝利した。', '东京で胜利した。'));
  assert(!untranslatedJapanese('「夢のため」を発表しました。', '发布了《夢のため》。'));
  for (const [source, target] of [
    ['100万円', '100日元'],
    ['5分', '5小时'],
    ['10頭', '10位骑手'],
    ['100円を10人に', '100人各10日元'],
    ['売上が20%増加', '销量下降20%'],
    ['約10人', '正好10人'],
    ['最大50個', '至少50个'],
    ['1回限り', '1次不限'],
    ['5,000円', '5000美元'],
    ['10%アップ', '10%下调'],
    ['勝率10%アップ、費用5%ダウン', '胜率下降10%，费用上涨5%'],
    ['12:00 JST', '12:00 北京时间']
  ]) assert(!translationFactsMatch(source, target), source + ' must retain its meaning');
  assert(!createTerms([{ja: 'ウマ娘', zh: '赛马娘'}]).matchesSource('ウマ娘、ウマ娘', '赛马娘'));
  assert.strictEqual(createTerms([]).normalize('本文'), '本文');
  const protectedFacts = createTerms([{ ja: 'デアリングタクト', zh: '谋勇兼备' }]).protect('2026/11/16 12:00から、デアリングタクトを1名、50,000円。');
  assert(!/\d/.test(protectedFacts.text), 'dates, quantities and money are protected before translation');
  assert.strictEqual(protectedFacts.restore(protectedFacts.text), '2026/11/16 12:00から、谋勇兼备を1名、50,000円。');
  assert.strictEqual(protectedFacts.restore(protectedFacts.text.replace(/ZXQNAME[A-Z]+QXZ/, '')), null, 'a missing fact cannot become a published translation');
  const previous = [process.env.BAIDU_APPID, process.env.BAIDU_SECRET];
  process.env.BAIDU_APPID = process.env.BAIDU_SECRET = 'fixture';
  try {
    async function article(message, destination, { fragments = {}, reviewed = {}, seed = {}, title = 'ニュース', title_zh = '新闻', language = 'ja', translator = '' } = {}) {
      const queries = [];
      const languages = [];
      class Cache {
        constructor() { this.values = { ...seed }; }
        get(key) { return this.values[key]; }
        async set(key, value) { this.values[key] = value; }
        async setMany(values) { Object.assign(this.values, values); }
      }
      class Edits { title() { return ''; } message() { return ''; } apply(value) { return value; } }
      const fixtureFs = { ...fs, readFileSync(file, ...args) {
        if (path.basename(String(file)) === 'translation_status.json') throw Object.assign(new Error('isolated provider state'), { code: 'ENOENT' });
        return fs.readFileSync(file, ...args);
      } };
      const service = createService({ fs: fixtureFs, path, crypto, ROOT: path.resolve(__dirname, '../..'),
        DATA_DIR: path.resolve(__dirname, '../../data'), TranslationCache: Cache, NewsContent: Edits,
        createTerms, loadTerms: () => [{ ja: '架空名', zh: '名称' }],
        https: { request(url, options, callback) {
          const request = new EventEmitter();
          request.setTimeout = () => request;
          request.destroy = error => request.emit('error', error);
          request.end = body => setImmediate(() => {
            const source = new URLSearchParams(body).get('q');
            queries.push(source);
            languages.push(new URLSearchParams(body).get('from'));
            const response = new EventEmitter(); callback(response);
            const dst = typeof destination === 'function' ? destination(source) : destination;
            response.emit('data', JSON.stringify(dst === null ? {} : { trans_result: [{ src: source, dst }] }));
            response.emit('end');
          });
          return request;
        } },
      });
      const data = await new Promise((resolve, reject) => {
        const deadline = setTimeout(() => reject(new Error('article callback missing')), 5000);
        service.translateArticle({ title, title_zh, message, archive_fragments: fragments, reviewed_fragments: reviewed, original_language: language, translator },
          new AbortController().signal, (status, result) => { clearTimeout(deadline); resolve(result.detail); });
      });
      return { data, queries, languages };
    }
    const raw = '<p title="補足 > 詳細">&#12362;&#30693;&#12425;&#12379; &amp; &lt;NEW&gt;</p><script>非表示です</script>';
    const translated = await article(raw, '通知 & <NEW>');
    assert.deepStrictEqual(translated.queries, ['お知らせ & <NEW>']);
    assert.strictEqual(translated.data.message_zh, '<p title="補足 > 詳細">通知 &amp; &lt;NEW&gt;</p><script>非表示です</script>');
    assert.strictEqual(translated.data.translation_state, 'complete');
    const rule = '・当選は、お一人様1回限りです。';
    const notice = 'イベントは明日から開催されます。';
    const replay = await article('<p>' + rule + '</p><b>' + notice + '</b>', null, {
      reviewed: { [rule]: '每人中奖仅限2次。', [notice]: '活动明天开始。' }
    });
    assert.deepStrictEqual(replay.queries, []);
    assert.strictEqual(replay.data.message_zh, '<p>・每人中奖仅限1次。</p><b>活动明天开始。</b>');
    assert(translationFactsMatch(rule, '・每人中奖仅限1次。'));
    const emoji = await splitHtmlText('<p>🐎 &copy; お知らせ</p>');
    assert.strictEqual(emoji[1].text, '🐎 © お知らせ', 'parser offsets preserve Unicode and decode named entities');
    const reused = await article('<p>&#12362;&#30693;&#12425;&#12379;</p>', null,
      { fragments: { '&#12362;&#30693;&#12425;&#12379;': '通知' } });
    assert.strictEqual(reused.queries.length, 0, 'existing reviewed fragments work across entity decoding');
    assert.strictEqual(reused.data.message_zh, '<p>通知</p>');
    const revision = await article('<div>募集\n・★★★ 架空名</div><p>お知らせ</p>', '通知',
      { translator: 'assistant', fragments: { '募集 ・★★★ 架空名': '招募\n・★★★ 名称' } });
    assert.deepStrictEqual(revision.queries, ['お知らせ']);
    assert.strictEqual(revision.data.message_zh, '<div>招募\n・★★★ 名称</div><p>通知</p>');
    const real = createTerms(require('../../src/server/translation-terms.js').loadTerms(path.resolve(__dirname, '../..')));
    const pickup = '12/28 12:00から、「ピックアップ プリティーダービーガチャ」と「ピックアップ サポートカードガチャ」の開催が決定しました。';
    const announcement = await article('<p>' + pickup + '</p>', null);
    assert.deepStrictEqual(announcement.queries, []);
    assert.strictEqual(announcement.data.message_zh, '<p>' + real.localJapanese(pickup) + '</p>');
    assert(translationFactsMatch(pickup, real.localJapanese(pickup)));
    assert(real.matchesSource(pickup, real.localJapanese(pickup)));
    assert(!real.localJapanese(pickup.replace('開催が決定しました', '開催が中止になりました')));
    const revival = '1/1 12:00から、「スティルインラブ リバイバルピックアップ プリティーダービーガチャ」（略称：「スティルインラブ リバイバルガチャ」）と「アーモンドアイ リバイバルピックアップ プリティーダービーガチャ」（略称：「アーモンドアイ リバイバルガチャ」）が開催しました。';
    assert.match(real.localJapanese(revival), /^1\/1 12:00 .*爱如往昔.*爱如往昔.*杏目.*杏目/);
    assert(!real.localJapanese(revival.replace('アーモンドアイ リバイバルガチャ', 'スティルインラブ リバイバルガチャ')));
    const pulls = '1. 『10回引く!』の1回目から10回目に登場する★3育成ウマ娘とSSRサポートカードは、各ガチャで指定された期間にリリースされた内容のみが出現します。';
    assert(translationFactsMatch(pulls, real.localJapanese(pulls)));
    assert(!real.localJapanese(pulls.replace('出現します', '出現しません')));
    assert.equal(real.localJapanese('「★3確定」「SSR確定」未年ガチャ開催！'), '「★3 必得」「SSR 必得」羊年招募开启！');
    const card = '★★★ [誓い]架空名';
    const rated = await article(card, query => query.replace('誓い', '誓言'), {
      fragments: { [card]: '[誓言]名称' }
    });
    assert.strictEqual(rated.data.message_zh, '★★★ [誓言]名称');
    assert.strictEqual(rated.queries.length, 1);
    assert(!rated.queries[0].includes('★'));
    const skill = '[誓い]架空名の覚醒スキル「夢」は、2つの進化スキルのうち育成中に進化条件を満たしたものから、どちらか1つのみ選択して進化させることができます。';
    const evolved = await article(skill, query => query.replace('誓い', '誓言').replace('の覚醒スキル「夢」', '的觉醒技能「梦」'));
    assert.equal(evolved.data.translation_state, 'complete');
    assert(translationFactsMatch(skill, evolved.data.message_zh));
    assert.match(evolved.data.message_zh, /名称的觉醒技能「梦」.*2 个.*1 个/);
    assert.strictEqual(real.localJapanese('3泊4日'), '4 天 3 晚');
    assert.strictEqual(real.localJapanese('1泊2日からご都合にあわせて自由に設定可能'), '2 天 1 晚起，可按个人安排自由选择行程时长');
    assert.match(real.localJapanese('・★★★ [ソアー・ウィズ・ドリームズ]エアメサイア'), /^・★★★ \[与梦想一同翱翔\].+/);
    assert.match(real.localJapanese('上田瞳（ゴールドシップ役）、秋山実咲（ビリーヴ役）'), /^上田瞳（饰演.+）、.+（饰演.+）$/);
    const acceptedName = await article('<p>・シンパシー</p>', null,
      { fragments: { '・シンパシー': '・シンパシー' } });
    assert.strictEqual(acceptedName.queries.length, 0, 'accepted unchanged names in the bilingual archive are not billed again');
    const namedFacts = await article('<p>・架空名 2026/11/16 12:00</p>', null);
    assert.strictEqual(namedFacts.queries.length, 0, 'known names and dates need no provider request');
    assert.strictEqual(namedFacts.data.message_zh, '<p>・名称 2026/11/16 12:00</p>');
    const numbers = '<p>架空名は3月に12回登場します。</p>';
    const window = await article('<p>12/23 12:00頃 ～ 1/12 4:59</p>', null);
    assert.equal(window.data.message_zh, '<p>12/23 12:00 左右 ～ 1/12 4:59</p>');
    const pass = await article('<p>2. プレミアムパスは、トレーニングパスの集計期間開始時から、集計期間終了の7時間前までの間に、1回まで購入できます。</p>', null);
    assert.match(pass.data.message_zh, /前7小时，每期限购1次/);
    assert.equal(window.queries.length + pass.queries.length, 0);
    const quantity = await article('<p>架空名の3つの特典</p>', text => text.includes('3') ?
      'ZXQNAMEAZAQXZ的三个特典' : 'ZXQNAMEAQXZ的ZXQNAMEBQXZ个特典');
    assert.equal(quantity.data.message_zh, '<p>名称的3个特典</p>');
    assert.equal(quantity.queries.length, 2);
    const retry = await article(numbers, text => text.startsWith('名称') ? '名称在3月登场12次。' : '某人在3月登场12次。');
    assert.strictEqual(retry.data.message_zh, '<p>名称在3月登场12次。</p>');
    assert.strictEqual(retry.data.translation_state, 'complete');
    assert.strictEqual(retry.queries.length, 2);
    const natural = await article(numbers, 'ZXQNAMEAZAQXZ在3月登场12次。');
    assert.deepStrictEqual(natural.queries, ['ZXQNAMEAZAQXZは3月に12回登場します。']);
    assert.strictEqual(natural.data.translation_state, 'complete');
    assert.strictEqual((await article(numbers, 'ZXQNAMEAZAQXZ在3月登场2次。')).data.translation_state, 'partial');
    assert.strictEqual((await article(numbers, '某人在3月登场12次。')).data.translation_state, 'partial');
    const failed = await article('<p>お知らせ</p>', null);
    const repeated = await article('<p>お知らせ</p><p>お知らせ</p>', '通知');
    assert.deepStrictEqual(repeated.queries, ['お知らせ'], 'repeated article paragraphs consume one provider translation');
    assert.strictEqual(repeated.data.message_zh, '<p>通知</p><p>通知</p>');
    const oldRejection = JSON.stringify({ retryAt: Date.now() + 6 * 86400000 });
    const retried = await article('<p>お知らせ</p>', '通知', { seed: { 'rejected:お知らせ': oldRejection } });
    assert.strictEqual(retried.data.translation_state, 'complete');
    assert.deepStrictEqual(retried.queries, ['お知らせ']);
    const sharedTitle = await article('<h2>お知らせ</h2>', '通知', {title:'お知らせ', title_zh:''});
    assert.strictEqual(sharedTitle.queries.length, 1, 'the body reuses a title archived during the same update');
    assert.strictEqual(sharedTitle.data.message_zh, '<h2>通知</h2>');
    assert.strictEqual(failed.data.translation_state, 'partial');
    assert.strictEqual(failed.data.message_zh, '<p>お知らせ</p>', 'upstream failure preserves the source and remains retryable');
    const message = '<p>お知らせ</p>';
    const oldKey = 'msg_' + crypto.createHash('md5').update(message).digest('hex');
    const repaired = await article(message, '通知', { seed: { [oldKey]: '<p>broken old markup</p>' } });
    assert.strictEqual(repaired.queries.length, 1, 'obsolete machine HTML cache cannot bypass the corrected parser');
    assert.strictEqual(repaired.data.message_zh, '<p>通知</p>');
    const english = await article('<p>A concert encore is coming.</p>', '演出将追加一场安可。', { language: 'en' });
    assert.deepStrictEqual(english.languages, ['en']);
    assert.strictEqual(english.data.message_zh, '<p>演出将追加一场安可。</p>');
    assert.strictEqual(english.data.translation_state, 'complete');
    const untranslated = await article('<p>A concert encore is coming.</p>', 'A concert encore is coming.', { language: 'en' });
    assert.strictEqual(untranslated.data.translation_state, 'partial');
    console.log('HTML translation, literal text and reviewed fragment regressions passed');
  } finally {
    for (const [index, name] of ['BAIDU_APPID', 'BAIDU_SECRET'].entries()) {
      if (previous[index] === undefined) delete process.env[name]; else process.env[name] = previous[index];
    }
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });
