/* Run against a --no-crawl preview with Playwright available in NODE_PATH. */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');

async function main() {
  const browser = await chromium.launch({ headless: true,
    ...(process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}) });
  try {
    for (const width of [390, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 850 } });
      const errors = [];
      page.on('pageerror', error => errors.push(error.message));
      let originalAvailable = false;
      const image = fs.readFileSync(path.join(__dirname, '../../media/anime/episodes/anime-umayuru-e01.webp'));
      await page.route('**/__viewer-regression', route => route.fulfill({ contentType: 'text/html', body:
        '<head><link rel="stylesheet" href="/src/web/vendor/photoswipe/photoswipe.css">' +
        '<link rel="stylesheet" href="/src/web/image-viewer.css">' +
        '<script type="module" src="/src/web/image-viewer.js"></script></head>' +
        '<body><div id="app"><div class="anime-stills">' + [1, 2, 3].map(index =>
          '<button class="image-view-trigger"><img width="120" src="/viewer-preview-' + index +
          '.webp" data-original="/viewer-original-' + index + '.webp" alt="Image ' + index + '"></button>'
        ).join('') + '</div></div></body>' }));
      await page.route('**/viewer-*.webp', route =>
        route.request().url().includes('original-1') && !originalAvailable ? route.abort() :
          route.fulfill({ contentType: 'image/webp', body: image }));
      await page.goto((process.env.UMA_TEST_URL || 'http://localhost:18082') + '/__viewer-regression');
      await page.locator('img.original-image').first().click();
      await page.locator('.viewer-failure button').waitFor();
      await page.locator('.viewer-failure button').click();
      await page.waitForTimeout(250);
      assert(await page.locator('.pswp__item[aria-hidden="false"] .viewer-failure img').evaluate(image => image.naturalWidth > 0), 'failed retry retains its usable preview');
      for (let index = 0; index < 18; index++) {
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(350);
        const visible = page.locator('.pswp__item[aria-hidden="false"]');
        assert(await visible.locator('img').evaluateAll(images => images.some(image => image.naturalWidth > 0)), 'every switched slide contains an image');
        assert.strictEqual(await page.locator('.viewer-failure').count(), 1, 'switching never accumulates stale failure panels');
      }
      for (let index = 0; index < 4 && !(await page.locator('.viewer-title').innerText()).startsWith('Image 1'); index++) {
        await page.keyboard.press('ArrowRight');
        await page.waitForTimeout(500);
      }
      assert.strictEqual(await page.locator('.pswp__item[aria-hidden="false"] .viewer-failure').count(), 1, 'returning to the failed slide shows its preview and retry');
      originalAvailable = true;
      await page.locator('.pswp__item[aria-hidden="false"] .viewer-failure button').click();
      await page.waitForTimeout(500);
      assert.strictEqual(await page.locator('.viewer-failure').count(), 0, 'a successful retry removes its own failure panel');
      assert(await page.locator('.pswp__item[aria-hidden="false"] img.pswp__img').evaluate(image => image.naturalWidth > 0));
      await page.keyboard.press('Escape');
      await page.locator('.pswp').waitFor({ state: 'detached', timeout: 4000 });
      assert.strictEqual(await page.locator('.pswp').count(), 0);
      assert.deepStrictEqual(errors, []);
      await page.close();
    }
    const slow = await browser.newPage({viewport:{width:390,height:850}});
    await slow.clock.install();
    const slowImage = fs.readFileSync(path.join(__dirname, '../../media/anime/episodes/anime-umayuru-e01.webp'));
    let acceptSlow;
    const slowRequest = new Promise(resolve => { acceptSlow = resolve; });
    await slow.route('**/__viewer-slow', route => route.fulfill({contentType:'text/html',body:
      '<link rel="stylesheet" href="/src/web/vendor/photoswipe/photoswipe.css"><link rel="stylesheet" href="/src/web/image-viewer.css">' +
      '<script type="module" src="/src/web/image-viewer.js"></script><button class="image-view-trigger"><img src="/slow-preview.webp" data-original="/slow-original.webp" width="150" alt="Slow original"></button>'}));
    await slow.route('**/slow-preview.webp', route => route.fulfill({contentType:'image/webp',body:slowImage}));
    await slow.route('**/slow-original.webp', route => acceptSlow(route));
    await slow.goto((process.env.UMA_TEST_URL || 'http://localhost:18082') + '/__viewer-slow');
    await slow.locator('img.original-image').click();
    const original = await slowRequest;
    await slow.clock.runFor(16000);
    assert.strictEqual(await slow.locator('.viewer-failure').count(), 0, 'a progressing large original has more than 15 seconds to arrive');
    await original.fulfill({contentType:'image/webp',body:slowImage});
    await slow.waitForFunction(() => Array.from(document.querySelectorAll('.pswp__img')).some(image => image.src.endsWith('/slow-original.webp') && image.naturalWidth > 0));
    await slow.close();
    const page = await browser.newPage({viewport:{width:390,height:850}});
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.addInitScript(() => {
      const timeout = window.setTimeout;
      window.setTimeout = (callback, delay, ...args) => timeout(callback, delay === 120000 ? 150 : delay, ...args);
    });
    const preview = fs.readFileSync(path.join(__dirname, '../../media/anime/episodes/anime-umayuru-e01.webp'));
    await page.route('**/__viewer-timeout', route => route.fulfill({contentType:'text/html',body:
      '<link rel="stylesheet" href="/src/web/vendor/photoswipe/photoswipe.css"><link rel="stylesheet" href="/src/web/image-viewer.css">' +
      '<script type="module" src="/src/web/image-viewer.js"></script><button class="image-view-trigger"><img src="/timeout-preview.webp" data-original="/timeout-original.webp" width="150" alt="Timeout"></button>'}));
    await page.route('**/timeout-preview.webp', route => route.fulfill({contentType:'image/webp',body:preview}));
    const stalled = [];
    await page.route('**/timeout-original.webp', route => {stalled.push(route);});
    await page.goto((process.env.UMA_TEST_URL || 'http://localhost:18082') + '/__viewer-timeout');
    await page.locator('img.original-image').click();
    const retry = page.locator('.viewer-failure button');
    await retry.waitFor();
    await retry.click();
    await page.waitForTimeout(300);
    assert(await retry.isEnabled(), 'a stalled retry returns to an operable state');
    assert(await page.locator('.viewer-failure img').evaluate(image => image.naturalWidth > 0), 'timeout preserves the preview');
    await page.keyboard.press('Escape');
    await page.locator('.pswp').waitFor({state:'detached'});
    await Promise.all(stalled.map(route => route.abort().catch(() => {})));
    assert.deepStrictEqual(errors, []);
    await page.close();
    console.log('viewer preview, retry, repeated gallery navigation and recovery passed at 390/1440px');
  } finally {
    await browser.close();
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
