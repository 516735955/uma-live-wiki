'use strict';

const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const baseURL = process.env.UMA_TEST_URL || 'http://localhost:8080';

async function main() {
  const browser = await chromium.launch({
    headless: true,
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}),
  });
  try {
    const page = await browser.newPage({ baseURL, viewport: { width: 390, height: 844 }, hasTouch: true });
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    const url = new URL('/zh-Hans/music/songs', baseURL);
    url.searchParams.set('q', 'キャロットマンキャロット');
    url.searchParams.set('listen', 'song-rap-24bd84173c');
    url.searchParams.set('recording', 'song-rap-24bd84173c-v-d95a63dfa3');
    url.searchParams.set('panel', 'info');
    await page.goto(url.href);
    await page.waitForSelector('.mi-info .mi-role');
    const singers = await page.locator('.mi-info h3').first().evaluate((heading) => {
      const names = [];
      for (let row = heading.nextElementSibling; row?.classList.contains('mi-credit'); row = row.nextElementSibling)
        names.push(row.lastElementChild.textContent);
      return names;
    });
    assert.equal(singers.length, 5, 'Japanese credit names and localized aliases must resolve to five singers');
    assert.equal(singers[1], '德井青空');
    assert.equal(await page.locator('.mi-summary small').textContent(), singers.join(' / '));
    await page.waitForFunction(() => document.querySelectorAll('.mi-role .performer-chip img').length === 10);
    await page.locator('.mi-player [aria-label="播放列表"]').tap();
    await page.waitForSelector('.mi-queue-list .is-playing');
    assert.equal(await page.locator('.mi-player').evaluate((node) => node.scrollTop), 0, 'opening the queue moved the player');
    await page.locator('.mi-pop [aria-label="关闭面板"]').tap();
    await page.locator('[aria-label="收起播放器"]').tap();
    await page.locator('.mi-player').waitFor({ state: 'detached' });
    const dock = page.locator('.audio-title');
    const before = await dock.innerText();
    assert.match(before, /Anime Size/);
    await page.locator('.music-hits button').filter({ hasText: '第 1 行' }).first().tap();
    await page.waitForSelector('.ml-lines .current');
    assert.equal(await dock.innerText(), before, 'untimed search result replaced the current recording');
    await page.waitForFunction(() => {
      const header = document.querySelector('.context-navigation');
      return document.querySelector('.lyrics-toolbar').getBoundingClientRect().top >=
        (header?.getBoundingClientRect().bottom || 0);
    });
    assert.equal(await page.locator('.mi-player').count(), 0);
    for (const width of [768, 1101, 1440]) {
      await page.setViewportSize({ width, height: 800 });
      const rect = await page.getByRole('button', {name: '关闭播放器', exact: true}).boundingBox();
      assert(rect && rect.y + rect.height <= 800 && rect.x + rect.width <= width, 'dock close button left the viewport');
    }
    await page.goto('/zh-Hans/events/live-numbered-7th-event-2026-06-20');
    await page.getByRole('button', {name: '保存整场歌单'}).click();
    await page.locator('.music-notice button').click();
    await page.waitForURL('**/music/playlists');
    const rows = page.locator('.ml-content li[data-track-id]');
    await rows.first().waitFor();
    const ids = () => rows.evaluateAll(items => items.map(row => row.dataset.trackId));
    const original = await ids();
    await page.getByRole('button', {name: '搜索歌单', exact: true}).click();
    await page.getByRole('searchbox', {name: '搜索歌单内歌曲'}).fill('合唱');
    const subset = await ids();
    assert(subset.length > 2 && subset.length < original.length, 'expected solo and ensemble performances');
    const grip = rows.locator('[data-drag-handle]');
    const start = await grip.first().boundingBox();
    const end = await grip.nth(2).boundingBox();
    await page.mouse.move(start.x + 12, start.y + 16);
    await page.mouse.down();
    await page.mouse.move(end.x + 12, end.y + 16, {steps: 8});
    await page.mouse.up();
    subset.splice(2, 0, ...subset.splice(0, 1));
    assert.deepEqual(await ids(), subset, 'filtered drag failed');
    const shown = new Set(subset);
    const expected = original.map(id => shown.has(id) ? subset.shift() : id);
    await page.goto('/zh-Hans/music/songs?library=1');
    await page.locator('.ml-choice-row').nth(1).click();
    await rows.first().waitFor();
    assert.deepEqual(await ids(), expected, 'reopening moved hidden performances or lost the saved order');
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/zh-Hans/music/playlists');
    await page.locator('.ml-choice-row').nth(1).waitFor({ state: 'attached' });
    if (await page.locator('.ml-choice-row').nth(1).isVisible()) await page.locator('.ml-choice-row').nth(1).tap();
    await grip.first().waitFor();
    const phoneGrip = await grip.first().boundingBox();
    await page.mouse.move(phoneGrip.x + 12, phoneGrip.y + 16);
    await page.mouse.down();
    await page.mouse.move(phoneGrip.x + 12, 830, { steps: 10 });
    await page.waitForFunction(() => window.scrollY > 160, null, { timeout: 4000 });
    await page.keyboard.press('Escape');
    await page.mouse.up();
    assert.deepEqual(await ids(), expected, 'cancelling a drag changed the order');
    await page.goto('/zh-Hans/music/songs?listen=song-blaze-b4bd8fc766&recording=song-blaze-b4bd8fc766-v-b4bd8fc766&panel=lyrics&t=152');
    const reading = page.locator('.mi-player .ml-lines .current .ml-pronounce');
    await reading.first().waitFor();
    assert.deepEqual(await reading.allTextContents(), ['aa', 'hikari', 'no', 'sono', 'saki', 'e']);
    await page.locator('.ml-lyricbar [aria-label="读音与译文"]').tap();
    await page.locator('.ml-adjust button').filter({ hasText: '假名' }).tap();
    assert((await reading.allTextContents()).includes('ひかり'));
    await page.locator('.mi-player .ml-line-translation').first().waitFor();
    await page.locator('.ml-switch').tap();
    assert.equal(await page.locator('.mi-player .ml-line-translation').count(), 0);
    assert((await reading.allTextContents()).includes('ひかり'), 'translation toggle changed the reading');
    assert.deepEqual(errors, []);
    console.log('Music credits, queue, lyric navigation, readings, dock and filtered setlist drag passed');
  } finally {
    await browser.close();
  }
}

main().catch((error) => { console.error(error); process.exitCode = 1; });
