'use strict';

const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');

const port = process.argv[2] || '49262';
const url = 'http://127.0.0.1:' + port + '/zh-Hans/games/identify';

async function click(page, text) {
  await page.getByRole('button', { name: text, exact: true }).first().click();
}

async function wait(page, selector) {
  await page.locator(selector).first().waitFor({ timeout: 10000 });
}

async function open(browser, errors, width = 393, height = 755) {
  const page = await browser.newPage({ viewport: { width, height }, isMobile: true, hasTouch: true });
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await wait(page, '.bg-lobby-grid');
  return page;
}

async function leave(page) {
  if (await page.getByRole('button', { name: '退出', exact: true }).count()) {
    await click(page, '退出');
    await page.locator('.leave-dialog .bg-btn-primary').click();
    await wait(page, '.bg-lobby-grid');
  }
}

async function run(browser) {
  const errors = [];
  const host = await open(browser, errors);

  // The shared shell keeps one stable frame while switching menu surfaces.
  const lobby = host.locator('.bg-lobby-grid');
  const before = await lobby.boundingBox();
  const bounds = () => host.locator('.bg-title-lockup, .bg-console-card, .bg-console-head, .bg-launch-cta, .bg-oshi-stage')
    .evaluateAll(nodes => nodes.flatMap(el => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return [x, y, width, height];
    }));
  await host.evaluate(() => document.fonts.ready);
  const frame = await bounds();
  assert.deepEqual(await host.locator('.bg-tabs button').allInnerTexts(), ['单人','联机','排行','图鉴']);
  for (const section of ['联机', '单人']) {
    await click(host, section);
    let visited = 0;
    for (const group of await host.locator('.bg-console-head [role=tab]').all()) {
      await group.click();
      const choices = await host.locator('.subjects button').all();
      for (const item of choices.length ? choices : [null]) {
        if (item) await item.click();
        visited++;
        const actual = await bounds();
        assert.equal(actual.length, frame.length);
        assert.ok(frame.every((value, i) => Math.abs(value - actual[i]) <= 1), 'changing type must not move the lobby controls');
      }
    }
    assert.equal(visited,section === '单人' ? 13 : 11);
  }
  await host.getByRole('tab', { name:'台词' }).click();
  await click(host,'三封留言');
  await wait(host,'.bg-launch-cta[aria-label="开始练习"]');
  await host.getByRole('tab', { name:'视觉' }).click();
  for (const [width,height] of [[320,568],[568,320],[393,755]]) {
    await host.setViewportSize({width,height});
    for (const button of await host.locator('.subjects.visual button').all()) {
      await button.tap({timeout:4000});
      assert.equal(await button.getAttribute('aria-pressed'),'true');
    }
  }
  await click(host,'排行');
  await host.getByRole('tab',{name:'题型榜'}).click();
  await host.locator('.rank-toggle').click();
  assert.equal(await host.locator('.rank-details button').count(),11);
  await host.locator('.rank-details button').last().click();
  await click(host, '图鉴');
  await wait(host, '.library');
  await click(host, '单人');
  await wait(host, '.bg-lobby-grid');
  const after = await lobby.boundingBox();
  assert.ok(before && after);
  assert.ok(Math.abs(before.width - after.width) <= 1, 'menu switch must not resize lobby width');
  assert.ok(Math.abs(before.height - after.height) <= 1, 'menu switch must not resize lobby height');

  // Select a real visual mode and start a real round. The first clue request
  // is intentionally lost; the visible recovery button must restore it.
  await host.getByRole('tab', { name:'视觉' }).click();
  await click(host, '看眼睛');
  assert.equal(await host.locator('.subjects.visual [aria-pressed="true"]').count(), 1);
  let imageDrops = 0;
  await host.route('**/identify/image?*', route => {
    if (++imageDrops === 1) return route.abort();
    return route.continue();
  });
  await click(host, '开始挑战');
  await wait(host, '.bg-arena-shell');
  await host.waitForFunction(() => document.querySelector('.canvas img') || document.querySelector('.empty button'), null, { timeout: 10000 });
  if (await host.locator('.empty button').count()) await click(host, '重新加载');
  await wait(host, '.canvas img');
  assert.ok(await host.locator('.canvas img').evaluate(img => img.naturalWidth > 0));
  assert.equal(await host.locator('.bg-choice').count(), 4);
  assert.equal(imageDrops, 2);

  const firstClue = await host.locator('.canvas img').getAttribute('src');
  assert.ok(firstClue);
  await host.reload({ waitUntil: 'domcontentloaded' });
  await wait(host, '.bg-arena-shell');
  await wait(host, '.bg-choice');
  assert.equal(await host.locator('.bg-choice').count(), 4);
  assert.equal(await host.locator('.question input').count(), 0);

  // A committed answer whose response is discarded must still recover through
  // the live connection, without creating a second answer submission.
  let lostAnswer = true;
  await host.route('**/identify/act?*', async route => {
    const action = route.request().postDataJSON()?.action;
    if (action === 'answer' && lostAnswer) {
      lostAnswer = false;
      await route.fetch();
      return route.abort();
    }
    return route.continue();
  });
  await host.locator('.bg-choice').first().click();
  await wait(host, '.solution');
  assert.equal(await host.locator('.bg-choice').count(), 4);
  assert.ok(await host.locator('.game-portrait').count());

  // The new portrait component must retry a failed full/detail load and then
  // expose the decoded frame, rather than falling back to the old portrait DOM.
  let portraitDrop = 2;
  await host.route(/\/media\/characters\/illustrations\/|\/api\/battle\/identify\/portrait\?|\/api\/character-gallery\/image\?path=/, route => {
    if (portraitDrop-- > 0) {
      return route.abort();
    }
    return route.continue();
  }, { times: 2 });
  await click(host, '下一题');
  await wait(host, '.bg-stage-deck:not(.is-reveal)');
  await wait(host, '.bg-choice:not(:disabled)');
  await host.locator('.bg-choice').first().click();
  await wait(host, '.solution');
  await wait(host, '.game-portrait__error');
  {
    await click(host, '重新加载');
    await wait(host, '.game-portrait__frame');
  }
  assert.equal(await host.locator('.game-portrait__error').count(), 0);

  await leave(host);

  // Album navigation uses the unlocked-part preview contract. Disabled parts
  // never open a preview, and the removed example surface is not referenced.
  await click(host, '图鉴');
  await wait(host, '.album-tools input');
  await host.locator('.album-tools input').fill('zzzzz-not-a-horse');
  await wait(host, '.album .empty');
  await click(host, '清除筛选');
  assert.ok(await host.locator('.album button').count() > 0);
  await host.locator('.album button').first().click();
  await wait(host, '.scrapbook');
  const unlockedPart = host.locator('.part-strip button:not(:disabled)').first();
  if (await unlockedPart.count()) {
    await unlockedPart.click();
    await wait(host, '.bg-modal.artwork');
    assert.equal(await host.locator('.bg-modal.artwork .game-portrait').count(), 1);
    await click(host, '关闭');
  }
  await click(host, '单人');
  await wait(host, '.bg-lobby-grid');

  // Account modal and keyboard navigation remain live shell interactions.
  await host.locator('.bg-user-chip').click();
  await wait(host, '.account-modal-backdrop');
  await host.keyboard.press('Escape');
  await host.locator('.bg-tabs button').nth(1).focus();
  await host.keyboard.press('Enter');
  await wait(host, '.bg-lobby-grid');

  // Two real clients can create and join a room; both receive the same round
  // and a submitted choice is reflected to the other client.
  const peer = await open(browser, errors, 852, 393);
  await click(host, '联机');
  await click(host, '创建房间');
  await wait(host, '.waiting');
  const code = (await host.locator('.waiting h1').innerText()).match(/\d{6}/)?.[0];
  assert.ok(code);
  await click(peer, '联机');
  await peer.locator('input[aria-label="房间号"]').fill(code);
  await click(peer, '加入房间');
  await click(host, '开始比赛');
  await wait(host, '.bg-choice');
  await wait(peer, '.bg-choice');
  assert.deepEqual(await host.locator('.bg-choice-title').allInnerTexts(), await peer.locator('.bg-choice-title').allInnerTexts());
  await host.locator('.bg-choice').first().click();
  await wait(host, '.held-choice');
  assert.equal(await host.locator('.bg-choice').count(), 4);
  await peer.locator('.lanes .answered').first().waitFor({ timeout: 5000 });
  await host.reload({ waitUntil: 'domcontentloaded' });
  await wait(host, '.held-choice');
  assert.equal(await host.locator('.bg-choice:disabled').count(),4);
  assert.equal(await host.locator('.solution').count(),0);
  assert.equal(await peer.locator('.held-choice').count(),0);
  await peer.locator('.bg-choice').last().click();
  await wait(host, '.solution');
  await wait(peer, '.solution');
  await leave(peer);
  await leave(host);
  await peer.close();

  // A stale release is cleared after a 502 and still permits a fresh launch.
  await host.evaluate(() => localStorage.setItem('identify-release', 'stale-dead-release'));
  await host.route('**/identify/*battle_release=stale-dead-release*', route => route.fulfill({ status: 502, contentType: 'text/plain', body: 'Bad Gateway' }));
  await host.reload({ waitUntil: 'domcontentloaded' });
  await wait(host, '.bg-lobby-grid');
  await host.waitForFunction(() => localStorage.getItem('identify-release') === null, null, { timeout: 6000 });
  assert.deepEqual(errors, []);
}

(async () => {
  const engine = process.argv.includes('--webkit') ? webkit : chromium;
  const browser = await engine.launch(engine === chromium ? { channel: process.env.BROWSER_CHANNEL } : undefined);
  try {
    await run(browser);
  } finally {
    await browser.close();
  }
  console.log('identify browser shell, recovery and room flows ok', engine.name());
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
