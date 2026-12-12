'use strict';

const assert = require('node:assert/strict');
const { chromium } = require('playwright');

async function check(browser, width, height) {
  const page = await browser.newPage({ viewport: { width, height }, isMobile: width < 600, hasTouch: width < 600 });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(15000);
  const button = name => page.getByRole('button', { name, exact: true });
  const find = selector => page.locator(selector);
  let answers = 0, finishes = 0;
  const config = { mode: 'song', play: 'standard', answerMode: 'blind', count: 1, timeLimit: 0 };
  const run = { runId: 'practice', config, practice: true, ranked: false, status: 'running', played: 0, correct: 0,
    question: { questionId: 'one', roundNonce: 1, options: [], audioTokens: ['silent'], playToEnd: true, startSec: 0 } };
  const reply = (route, json) => route.fulfill({ json });
  await page.route('**/api/battle/solo/start', route => reply(route, run));
  await page.route('**/api/battle/solo/answer', route => {
    answers++;
    run.lastResult = { ...route.request().postDataJSON(), correct: true, expected: [{id: 'test', label: 'Test'}] };
    Object.assign(run, { status: 'finished', played: 1, correct: 1, question: null });
    return reply(route, run);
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
  await find('.bg-finish-actions button').click();
  await find('.bg-review-row').first().waitFor();
  assert.equal(answers, 1);
  assert.equal(finishes, 1);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  await page.close();
}

(async () => {
  const browser = await chromium.launch({ headless: true, channel: process.env.BROWSER_CHANNEL || undefined, args: ['--mute-audio'] });
  try {
    await check(browser, 1440, 900);
    await check(browser, 390, 844);
    console.log('Desktop and mobile battle checks passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
