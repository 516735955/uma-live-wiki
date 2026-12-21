'use strict';

const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');

// CSS viewport sizes, including portrait and landscape tablets and a short browser window.
async function checkLayouts(browser) {
  const base = process.env.UMA_LAYOUT_BASE || 'http://localhost:' + (process.argv[2] || '49262');
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => localStorage.setItem('tracen.install.2027', 'seen'));
  await page.goto(base + '/zh-Hans/music/battle', { waitUntil: 'domcontentloaded' });
  await page.locator('.bg-launch-cta').waitFor();
  await page.locator('.bg-stage-loading').waitFor({ state: 'hidden' });
  await page.evaluate(() => document.fonts.ready);
  const button = name => page.locator('.bg-tabs').getByText(name, { exact: true });
  async function measure(label) {
    const problems = await page.evaluate(async () => {
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      const result = [];
      if (document.documentElement.scrollWidth > innerWidth) result.push('viewport');
      if (/[\u00b7\u2022\u2027\u2219\u22c5\u30fb\uff65\u2190-\u21ff\u2794-\u27bf\u27f0-\u27ff\u2900-\u297f\u2b00-\u2b11\u2b30-\u2b4c]/u.test(document.body.innerText)) result.push('symbols');
      for (const el of document.querySelectorAll('.bg-seg button, .bg-tabs button, .bg-launch-cta, .rank-toggle, .bg-hero-switch button, .bg-table td')) {
        if (el.clientWidth && !el.disabled && el.matches('.bg-settings-box button, .bg-tabs button, .bg-launch-cta, .room-tabs button')) {
          const b = el.getBoundingClientRect();
          if (!el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2)))
            result.push('covered ' + el.innerText);
        }
        if (el.clientWidth && (el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)) {
          result.push(el.className + ' ' + el.innerText.slice(0, 16));
        }
      }
      const header = document.querySelector('.bg-topbar');
      if (header.querySelector('.bg-top-right').getBoundingClientRect().bottom > header.getBoundingClientRect().bottom + 1)
        result.push('account overflow');
      for (const el of document.querySelectorAll('.bg-settings-box,.bg-launch-cta')) {
        if (!el.clientWidth) continue;
        const rect = el.getBoundingClientRect();
        if (el.scrollHeight > el.clientHeight+2 || rect.bottom > innerHeight+1 || rect.top < 0)
          result.push([el.className,Math.round(rect.bottom),el.scrollHeight,el.clientHeight]);
      }
      return result;
    });
    if (problems.length) errors.push([label, problems]);
  }
  const sizes = [[320,568],[390,440],[360,640],[393,852],[412,915],[568,320],[640,360],[852,393],[915,412],[834,1194],[1194,834],
    [1024,640],[1366,500],[1366,768],[1440,900],[1920,1080]];
  for (const [width, height] of sizes) {
    await page.setViewportSize({width, height});
    await button('单人').click();
    await page.getByText('猜角色', {exact:true}).first().click();
    const label = width + 'x' + height;
    const bounds = () => page.evaluate(() => ['.bg-console-card', '.bg-launch-cta'].flatMap(s => {
      const {width, height, x, y} = document.querySelector(s).getBoundingClientRect();
      return [width,height,x,y];
    }));
    await measure(label + ' 猜角色');
    const before = await bounds();
    await page.getByText('猜歌曲', {exact:true}).first().click();
    await measure(label + ' 猜歌曲');
    const after = await bounds();
    if (before.some((v,i) => Math.abs(v-after[i])>1)) errors.push([label, before, after]);
    for (const tab of ['联机','排行','荣誉展台']) {
      await button(tab).click();
      await measure(label + ' ' + tab);
    }
  }
  await page.close();
  assert.deepEqual(errors, []);
  console.log(sizes.length + ' viewport sizes passed, including mode switch and four lobby tabs');
}

// Exercise the real guest API sequentially. The audio graph still runs, but its output is silent.
async function checkSongLibrary(browser, width, height, limit) {
  const origin = new URL(process.env.UMA_LAYOUT_BASE || 'http://localhost:' + (process.argv[2] || '49262')).origin;
  const page = await browser.newPage({ viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600 });
  try {
    page.setDefaultTimeout(22000);
    if (width < 600) {
      // Old Android WebViews can load the interface but fail when decoding a question or marking a result.
      await page.addInitScript(() => {
        for (const key of ['any', 'timeout']) delete AbortSignal[key];
        delete AbortSignal.prototype.throwIfAborted;
        delete AbortSignal.prototype.reason;
        delete Array.prototype.findLast;
        delete Array.prototype.findLastIndex;
      });
    }
    await page.addInitScript(() => {
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function (...args) {
        this.muted = true;
        return play.apply(this, args);
      };
      const connect = AudioNode.prototype.connect;
      AudioNode.prototype.connect = function (target, ...args) {
        if (target === this.context.destination) {
          const mute = this.context.createGain();
          mute.gain.value = 0;
          connect.call(mute, target);
          target = mute;
        }
        return connect.call(this, target, ...args);
      };
    });
    const errors = [];
    let transfers = 0;
    page.on('pageerror', e => errors.push(e.message));
    page.on('request', req => {
      const url = new URL(req.url());
      if (/^https?:$/.test(url.protocol) && (url.origin !== origin || url.pathname === '/api/audio'))
        errors.push('Unexpected request to ' + url.origin + url.pathname.split('/').slice(0,3).join('/'));
    });
    page.on('response', res => {
      const path = new URL(res.url()).pathname;
      if (!(path === '/api/battle/stream' || path.startsWith('/api/battle/audio/'))) return;
      if (!res.ok()) errors.push('Audio HTTP ' + res.status());
      if (limit && res.headers()['x-battle-sliced'] !== '1') errors.push('Expected timed audio slice');
      if (!limit && res.headers()['x-battle-sliced']) errors.push('Expected full recording');
      transfers++;
    });
    await page.addInitScript(() => localStorage.setItem('tracen.install.2027', 'seen'));
    await page.goto(origin + '/zh-Hans/music/battle', { waitUntil:'domcontentloaded' });
    await page.locator('.bg-launch-cta').waitFor();
    await page.locator('.bg-stage-loading').waitFor({ state:'hidden' });
    await page.getByText('猜歌曲', {exact:true}).first().click();
    await page.getByText(limit ? limit + '秒' : '不计时', {exact:true}).first().click();
    await page.locator('.bg-launch-cta').click();
    for (let i=0; i<10; i++) {
      const option = page.locator('.bg-choice:enabled').first();
      await option.waitFor();
      await page.waitForTimeout(480);
      await option.click();
      await page.locator('.bg-next-btn').click();
    }
    const skip = page.locator('.bg-finish-actions button');
    const review = page.locator('.bg-review-row');
    await skip.or(review.first()).first().waitFor();
    if (await skip.isVisible()) await skip.click();
    await review.first().waitFor();
    await checkReview(page,10);
    await review.first().locator('.is-play').first().click();
    await page.getByText('播放中', {exact:true}).first().waitFor();
    assert.ok(transfers >= 10, 'Missing question audio');
    assert.deepEqual(errors, []);
    console.log({ width, height, limit, transfers });
  } finally { await page.close(); }
}

async function checkReview(page,count) {
  const numbers = [];
  const next = page.locator('.bg-review-panel .battle-pager button').last();
  await page.locator('.bg-review-row').first().waitFor();
  await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  do {
    numbers.push(...await page.locator('.bg-review-row .bg-rv-no').allTextContents());
    if (!(await next.isVisible()) || await next.isDisabled()) break;
    await next.click();
  } while (numbers.length <= count);
  assert.deepEqual(numbers,Array.from({length:count},(_,i)=>'#'+(i+1)));
}

async function check(browser, width, height, count = 1) {
  const page = await browser.newPage({ viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600 });
  await page.addInitScript(() => localStorage.setItem('tracen.install.2027', 'seen'));
  await page.addInitScript(() => {
    const play = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function (...args) {
      this.muted = true;
      return play.apply(this, args);
    };
  });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(15000);
  const button = name => page.getByRole('button', { name, exact: true });
  const find = selector => page.locator(selector);
  let answers = 0, finishes = 0, attempts = 0, starts = 0;
  const config = { mode: 'song', play: 'standard', answerMode: 'blind', count, timeLimit: 0 };
  const run = { runId: 'practice', config, practice: true, ranked: false, status: 'running', played: 0, correct: 0,
    question: { questionId: 'one', roundNonce: 1, options: [], audioTokens: ['silent'], playToEnd: true, startSec: 0 } };
  const reply = (route, json) => route.fulfill({ json });
  const freshRun = structuredClone(run);
  await page.route('**/api/battle/solo/start', route => {
    starts++;
    return reply(route, starts === 1 ? run : { ...freshRun, runId: 'again' });
  });
  await page.route('**/api/battle/solo/state?*', route => reply(route, run));
  await page.route('**/api/battle/solo/answer', route => {
    // Drop the first request, then lose the acknowledgement of its retry.
    if (++attempts === 1) return route.abort();
    answers++;
    run.lastResult = { ...route.request().postDataJSON(), correct: true, expected: [{id: 'test', label: 'Test'}] };
    run.correct = run.played = answers;
    if (answers === count) Object.assign(run, { status: 'finished', question: null });
    else run.question = { ...run.question, questionId: String(answers + 1), roundNonce: answers + 1 };
    return attempts === 2 ? route.abort() : reply(route, run);
  });
  await page.route('**/api/battle/solo/finish', route => { finishes++; return reply(route, run); });
  await page.route('**/api/battle/solo/dismiss', route => reply(route, {ok:true}));
  await page.route('**/api/battle/audio/silent*', route => {
    const wav = Buffer.alloc(8044, 128);
    wav.write('RIFF'); wav.writeUInt32LE(8036, 4); wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(8000, 24); wav.writeUInt32LE(8000, 28);
    wav.writeUInt16LE(1, 32); wav.writeUInt16LE(8, 34);
    wav.write('data', 36); wav.writeUInt32LE(8000, 40);
    return route.fulfill({ body: wav, contentType: 'audio/wav' });
  });
  await page.goto('http://localhost:' + (process.argv[2] || '49262') + '/battle');
  await find('.bg-launch-cta').waitFor();
  await find('.bg-stage-loading').waitFor({ state: 'hidden' });
  await find('.bg-hero-switch button').last().click();
  await button('盲选').click();
  await button('不计时').click();
  await find('.bg-launch-cta').click();
  const field = find('.bg-blind-input');
  await field.fill('a');
  await find('.bg-blind-opt').first().waitFor();
  await field.dispatchEvent('keydown', { key: 'Enter', isComposing: true });
  assert.equal(await field.inputValue(), 'a');
  await field.press('Enter');
  await find('.bg-next-btn').click();
  for (let i = 1; i < count; i++) {
    await field.fill('a');
    await find('.bg-blind-opt').first().waitFor();
    await field.press('Enter');
    await find('.bg-next-btn').click();
  }
  const skip = find('.bg-finish-actions button');
  await skip.or(find('.bg-review-row').first()).first().waitFor();
  if (await skip.isVisible()) await skip.click();
  await find('.bg-review-row').first().waitFor();
  assert.equal(answers, count);
  assert.equal(attempts, count + 1);
  await checkReview(page,count);
  assert.equal(finishes, 1);
  await button('再来一局').click();
  await field.waitFor();
  assert.equal(starts, 2);
  assert.equal(finishes, 1);
  assert.equal(await field.inputValue(), '');
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  await page.close();
}

async function checkRoom(browser) {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(20000);
  await page.addInitScript(() => {
    localStorage.setItem('tracen.install.2027', 'seen');
    localStorage.setItem('uma.battle.profile.v1', JSON.stringify({ nickname: '训练员' }));
  });
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto('http://localhost:' + (process.argv[2] || '49262') + '/battle');
  await button('联机').click();
  await button('歌曲').click();
  assert.equal(await button('2秒').count(), 0, '联机模式不应提供2秒答题时限');
  await button('10秒').click();
  const stream = page.waitForResponse(r => r.url().includes('/rooms/stream') && r.ok());
  await page.locator('.bg-launch-cta').click();
  await stream;
  await button('邀请陪练').click();
  await button('移出').waitFor();
  assert.equal(await page.locator('.lane-profile .lane-face').count(), 2);
  assert.equal(await page.locator('.lane-profile .star-chart').count(), 2);
  const coach = page.locator('.lane-profile:enabled').last();
  assert.equal(await coach.locator('strong img').getAttribute('alt'), 'C');
  await coach.click();
  const detail = page.locator('.ability-detail');
  for (let i = 0; i < 5; i++) {
    await detail.locator('.axis').nth(i).click();
    assert.deepEqual(await detail.locator('.axis-source > span:first-of-type').allTextContents(), ['歌曲','Solo','语音','合唱']);
    const parts = await detail.locator('.axis-source b').allTextContents();
    assert.equal(parts.reduce((sum, n) => sum + Number(n), 0), Number(await detail.locator('.axis-breakdown-rank strong').innerText()));
    assert.ok(await detail.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight + 1));
    if (i === 0) await page.goBack();
    else await detail.locator('.axis-breakdown-close').click();
  }
  await page.goBack();
  await detail.waitFor({state:'hidden'});
  await page.goBack();
  await button('取消').click();
  assert.ok(new URL(page.url()).searchParams.has('room'));
  // Lose the first cover on a cold start. A successful HTTP status alone isn't a usable image.
  let dropped, recovered = false, readyBeforeRetry = false;
  await page.route('**/media/music/previews/*', route => {
    const url = route.request().url();
    if (!dropped) {
      dropped = url;
      return route.fulfill({ contentType: 'image/webp', body: 'truncated' });
    }
    if (url === dropped) recovered = true;
    return route.continue();
  });
  page.on('request', request => {
    if (request.url().includes('/rooms/action') && request.method() === 'POST' &&
        request.postDataJSON().action === 'media-ready' && !recovered) readyBeforeRetry = true;
  });
  await button('出闸开跑').click();
  for (let n = 0; n < 10; n++) {
    const choice = page.locator('.bg-room-shell:not(:has(.has-verdict)) .bg-choice:enabled').first();
    await choice.waitFor();
    await page.waitForTimeout(650);
    if (!n) {
      assert.ok(recovered && !readyBeforeRetry, '封面损坏后应在开题前恢复');
      const covers = page.locator('.bg-room-shell .bg-choice-cover');
      assert.equal(await covers.evaluateAll(images => images.filter(image => image.naturalWidth).length), 4);
    }
    const submitted = page.waitForResponse(r => r.url().includes('/rooms/action') &&
      r.request().method() === 'POST' && r.request().postDataJSON().action === 'submit');
    await choice.click();
    assert.ok((await submitted).ok());
    const outcomes = page.locator('.race-board.has-verdict .has-result');
    await outcomes.nth(1).waitFor();
    assert.equal(await outcomes.count(), 2);
  }
  await checkReview(page,10);
  await page.setViewportSize({width:1440,height:900});
  const panel = await page.locator('.is-finished-review .bg-result-grid').boundingBox();
  assert.ok(panel.width >= 1150, 'desktop review should fill the room, independent of name length');
  assert.equal(await page.locator('.podium-record:visible').count(), 2);
  await page.setViewportSize({width:390,height:844});
  await button('退出').click();
  await button('确认退出').click();
  assert.deepEqual(errors, []);
  await page.close();
}

// Close and reopen the same browser context without sessionStorage: the server-side
// unfinished run must be offered for recovery, stay on its answer result, and be
// discardable before a fresh game can start.
async function checkRecovery(browser, width, height) {
  const base = process.env.UMA_LAYOUT_BASE || 'http://localhost:' + (process.argv[2] || '49262');
  const context = await browser.newContext({ viewport: { width, height } });
  await context.addInitScript(() => localStorage.setItem('tracen.install.2027', 'seen'));
  const errors = [];
  const open = async () => {
    const page = await context.newPage();
    page.setDefaultTimeout(30000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(base + '/zh-Hans/music/battle', { waitUntil: 'domcontentloaded' });
    await page.locator('.bg-launch-cta').waitFor();
    await page.locator('.bg-stage-loading').waitFor({ state: 'hidden' });
    return page;
  };
  try {
    const first = await open();
    await first.getByText('猜歌曲', { exact: true }).first().click();
    await first.getByText('10秒', { exact: true }).first().click();
    await first.locator('.bg-launch-cta').click();
    await first.locator('.bg-choice:enabled').first().waitFor();
    await first.waitForTimeout(500);
    await first.locator('.bg-choice:enabled').first().click();
    await first.locator('.bg-next-btn').waitFor();
    await first.evaluate(() => sessionStorage.clear());
    await first.close();

    const resumed = await open();
    let readyRequests = 0;
    resumed.on('request', req => { if (new URL(req.url()).pathname === '/api/battle/solo/ready') readyRequests++; });
    const recovery = resumed.locator('.solo-recovery-dialog');
    await recovery.waitFor();
    assert.equal(await recovery.getByText('继续上局', { exact: true }).isVisible(), true);
    const recoveredState = resumed.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname.endsWith('/api/battle/solo/state') && url.searchParams.get('resume') === '1' && response.ok();
    });
    await recovery.getByText('继续上局', { exact: true }).click();
    const state = await (await recoveredState).json();
    assert.equal(state.played, 1);
    assert.equal(state.history.length, 1);
    assert.equal(state.lastQuestion.roundNonce, 1);
    await resumed.locator('.solo-recovery-dialog').waitFor({ state: 'hidden' });
    await resumed.locator('.bg-next-btn').waitFor();
    assert.equal(await resumed.locator('.bg-next-btn').innerText(), '下一题');
    await resumed.waitForTimeout(700);
    assert.equal(readyRequests, 0);
    assert.equal(await resumed.locator('.bg-next-btn').innerText(), '下一题', 'resume must not advance automatically');
    await resumed.locator('.bg-next-btn').click();
    await resumed.locator('.bg-choice:enabled').first().waitFor();
    await resumed.evaluate(() => sessionStorage.clear());
    await resumed.close();

    const discard = await open();
    await discard.locator('.solo-recovery-dialog').waitFor();
    const abandoned = discard.waitForResponse(response => {
      const request = response.request();
      return new URL(response.url()).pathname.endsWith('/api/battle/solo/finish') &&
        request.method() === 'POST' && request.postDataJSON()?.abandon === true &&
        request.postDataJSON()?.discard === true && response.ok();
    });
    await discard.getByText('放弃本局', { exact: true }).click();
    await abandoned;
    await discard.locator('.solo-recovery-dialog').waitFor({ state: 'hidden' });
    await discard.locator('.bg-launch-cta').click();
    await discard.locator('.bg-choice:enabled').first().waitFor();
    assert.equal(await discard.locator('.solo-recovery-dialog').count(), 0, 'discarded run must not reappear');
    assert.deepEqual(errors, []);
    console.log('real server recovery, answer-result resume, explicit discard and fresh start passed');
    await discard.close();
  } finally { await context.close(); }
}

// The mobile install announcement is intentionally tested in isolation. All
// other checks mark it as seen above so it never obscures their controls.
async function checkInstallNotice(browser) {
  const context = await browser.newContext({ viewport: { width: 393, height: 852 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  await page.addInitScript(() => {
    // Keep this assertion deterministic after the campaign expires in 2027.
    const beforeExpiry = Date.parse('2026-12-20T12:00:00+08:00');
    Date.now = () => beforeExpiry;
  });
  try {
    await page.goto('http://localhost:' + (process.argv[2] || '49262') + '/battle', { waitUntil: 'domcontentloaded' });
    await page.locator('.bg-launch-cta').waitFor();
    await page.locator('.bg-stage-loading').waitFor({ state: 'hidden' });
    const notice = page.locator('.install-invite');
    await notice.waitFor();
    assert.equal(await notice.getByRole('heading', { name: '特雷森游戏大厅' }).isVisible(), true);
    await notice.getByRole('button', { name: '关闭下载公告' }).click();
    await notice.waitFor({ state: 'hidden' });
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.bg-launch-cta').waitFor();
    await page.locator('.bg-stage-loading').waitFor({ state: 'hidden' });
    assert.equal(await page.locator('.install-invite').count(), 0, '安装公告关闭后不应再次自动出现');
    console.log('mobile install announcement display, close and one-time persistence passed');
  } finally { await context.close(); }
}

(async () => {
  const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || undefined, args: ['--mute-audio'] });
  try {
    if (process.argv.includes('--layouts')) return await checkLayouts(browser);
    if (process.argv.includes('--recovery')) {
      await checkRecovery(browser, 1440, 900);
      const mobile = await webkit.launch({ headless: true });
      try { await checkRecovery(mobile, 393, 852); }
      finally { await mobile.close(); }
      return;
    }
    if (process.argv.includes('--library')) {
      await checkSongLibrary(browser, 1440, 900, 10);
      await checkSongLibrary(browser, 412, 915, 5);
      await checkSongLibrary(browser, 1366, 768, 2);
      const mobile = await webkit.launch({ headless:true });
      try { await checkSongLibrary(mobile, 393, 852, 0); }
      finally { await mobile.close(); }
      return;
    }
    await checkInstallNotice(browser);
    await check(browser, 1440, 900);
    await check(browser, 393, 852);
    if (process.argv.includes('--room')) await checkRoom(browser);
  } finally { await browser.close(); }
  const mobile = await webkit.launch({ headless: true });
  try { await check(mobile, 393, 852, 10); }
  finally { await mobile.close(); }
  console.log('Muted desktop and mobile Chromium and WebKit battle checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
