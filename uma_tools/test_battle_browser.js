'use strict';

const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');

async function check(browser, width, height, count = 1) {
  const page = await browser.newPage({ viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600 });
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
  assert.equal(await find('.bg-review-row').count(), count);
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
  await page.addInitScript(() => localStorage.setItem('uma.battle.profile.v1', JSON.stringify({ nickname: '训练员' })));
  const button = name => page.getByRole('button', { name, exact: true });
  await page.goto('http://localhost:' + (process.argv[2] || '49262') + '/battle');
  await button('联机').click();
  await button('歌曲').click();
  await button('2秒').click();
  const stream = page.waitForResponse(r => r.url().includes('/rooms/stream') && r.ok());
  await page.locator('.bg-launch-cta').click();
  await stream;
  await button('邀请陪练').click();
  await button('出闸开跑').click();
  for (let n = 0; n < 10; n++) {
    const choice = page.locator('.bg-choice:enabled').first();
    await choice.waitFor();
    await page.waitForTimeout(650);
    const submitted = page.waitForResponse(r => r.url().includes('/rooms/action') &&
      r.request().method() === 'POST' && r.request().postDataJSON().action === 'submit');
    await choice.click();
    assert.ok((await submitted).ok());
    const outcomes = page.locator('.bg-room-reveal .bg-outcome');
    await outcomes.nth(1).waitFor();
    assert.equal(await outcomes.count(), 2);
  }
  await page.locator('.bg-room-rv-row').nth(9).waitFor();
  assert.equal(await page.locator('.bg-room-rv-row').count(), 10);
  await button('退出').click();
  assert.deepEqual(errors, []);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || undefined, args: ['--mute-audio'] });
  try {
    await check(browser, 1440, 900);
    await check(browser, 390, 844);
    if (process.argv.includes('--room')) await checkRoom(browser);
  } finally { await browser.close(); }
  const mobile = await webkit.launch({ headless: true });
  try { await check(mobile, 390, 844, 10); }
  finally { await mobile.close(); }
  console.log('Muted desktop and mobile Chromium and WebKit battle checks passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
