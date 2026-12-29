'use strict';

const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const url = 'http://127.0.0.1:' + (process.argv[2] || '49262') + '/zh-Hans/games/identify';
const errors = [];
const click = (page, name) => page.getByRole('button', {name, exact:true}).first().click();

async function open(browser, width, height, colorScheme = 'light') {
  const page = await browser.newPage({viewport:{width,height},isMobile:width<750,hasTouch:width<750,colorScheme,serviceWorkers:'block'});
  page.setDefaultTimeout(22000);
  page.on('pageerror', error=>errors.push(error.message));
  page.on('response', res=>{
    if (res.status() >= 400 && res.url().includes('/api/battle/identify/'))
      errors.push(res.status() + ' ' + res.url().split('?')[0]);
  });
  await page.goto(url, {waitUntil:'domcontentloaded'});
  await page.locator('.bg-launch-cta').first().waitFor();
  await page.locator('.bg-stage-loading').waitFor({state:'hidden', timeout:45000});
  const prompt = page.getByText('继续网页版', {exact:true});
  if (await prompt.isVisible()) await prompt.click();
  return page;
}

async function checkLayout(page) {
  const positions = new Set();
  let count = 0;
  for (const name of ['看图识马','线索识马']) {
    await page.getByRole('tab',{name}).click();
    const types = await page.locator('.identify-picker option').evaluateAll(rows=>rows.map(row=>row.value));
    for (const type of types) {
      await page.locator('.identify-picker').selectOption(type);
      for (const answer of ['盲选','四选一']) {
        await click(page,answer);
        const bounds = await page.evaluate(() => {
          const nodes = [document.querySelector('.bg-console-head').parentElement,document.querySelector('.bg-launch-cta')];
          return nodes.map(node=>{
            const {x,y,width,height} = node.getBoundingClientRect();
            if (x<0 || y<0 || x+width>innerWidth+1 || y+height>innerHeight+1) throw Error('offscreen');
            return [x,y,width,height].map(Math.round);
          });
        });
        positions.add(JSON.stringify(bounds));
        count++;
      }
    }
  }
  assert.equal(count,26);
  assert.equal(positions.size,1,'mode switches move the frame or launch button');
}

async function solo(browser) {
  const page = await open(browser,390,844,'dark');
  await checkLayout(page);
  await page.getByRole('tab',{name:'看图识马'}).click();
  await page.locator('.identify-picker').selectOption('ornament');
  let failed = false;
  await page.route('**/api/battle/identify/stream?*', async route=>{
    if (failed) return route.continue();
    failed = true;
    await route.abort();
  });
  await page.locator('.bg-launch-cta').click();
  const next = page.locator('.bg-next-btn');
  for (let i=0; i<10; i++) {
    const choice = page.locator('.bg-choice:enabled').nth(i%4);
    await choice.waitFor();
    assert.ok(await page.locator('.identify-layer').evaluate(img => img.naturalWidth > 0));
    const reply = page.waitForResponse(r=>r.url().includes('/solo/answer'));
    await choice.click();
    const result = (await (await reply).json()).lastResult;
    assert.ok(result.detail && !result.rejection);
    await next.waitFor();
    assert.equal(await page.locator('.identify-mistake').count(),result.correct ? 0 : 1);
    if (i===0) {
      assert.ok(failed);
      await page.locator('.game-portrait__original').waitFor();
      await page.reload({waitUntil:'domcontentloaded'});
      await click(page,'继续上局');
      await next.waitFor();
      assert.ok(await page.locator('.identify-verdict').innerText());
    }
    await next.click();
  }
  await page.locator('.bg-review-row').first().click();
  await page.locator('.bg-modal .game-portrait__original').waitFor();
  await click(page,'关闭详情');
  await page.close();
}

async function nickname(page,name) {
  await page.locator('input[aria-label="游客昵称"]').fill(name);
  await click(page,'保存');
}

async function race(browser) {
  const host = await open(browser,390,844);
  const guest = await open(browser,900,610,'dark');
  for (const page of [host,guest]) await page.getByText('联机',{exact:true}).first().click();
  await host.locator('.identify-picker:visible').first().selectOption('eyes');
  await click(host,'盲选');
  const created = host.waitForResponse(r=>r.url().includes('rooms/create'));
  await click(host,'创建冲线赛房间');
  await nickname(host,'测试甲');
  const {code} = await (await created).json();
  await guest.locator('.bg-join-bar input').fill(code);
  await guest.locator('.bg-join-bar .bg-btn-primary').click();
  await nickname(guest,'测试乙');
  await click(guest,'准备就绪');
  await click(host,'出闸开跑');
  for (let i=0; i<10; i++) {
    for (const page of [host,guest]) {
      const field = page.locator('.bg-blind input:enabled');
      await field.fill('天');
      await page.locator('.bg-blind-opt').first().waitFor();
      await page.waitForTimeout(360);
      const submit = page.waitForResponse(res=>res.url().includes('rooms/action') && res.request().postDataJSON()?.action === 'submit',{timeout:4500});
      await field.press('Enter');
      assert.ok((await submit).ok());
      if (page===host) {
        await field.waitFor({state:'hidden'});
        assert.equal(await page.locator('.identify-layer').count(),1);
        assert.equal(await page.locator('.identify-verdict').count(),0);
      }
    }
    await host.locator('.identify-verdict').waitFor();
    console.log('Both players submitted round',i+1);
  }
  for (const page of [host,guest]) await page.locator('.bg-review-row').first().waitFor();
  const answers = page=>page.locator('.bg-review-row .bg-rv-title').allTextContents();
  const titles = await answers(host);
  assert.ok(titles.length);
  const peer = await answers(guest);
  assert.deepEqual(peer.slice(0,titles.length),titles.slice(0,peer.length));
}

(async()=>{
  const apple = process.argv.includes('--webkit');
  const browser = await (apple ? webkit : chromium).launch(apple ? {} : {
    channel:process.env.BROWSER_CHANNEL || 'chrome',args:['--mute-audio','--enable-unsafe-swiftshader'],
  });
  try {
    await solo(browser);
    console.log('identify solo, retry, refresh and review passed');
    await race(browser);
    assert.deepEqual(errors,[]);
    console.log('identify blind room and finish passed');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
