/* Shared hero controls must render without a prior visit to another page. */
const assert = require('assert');
const {chromium} = require('playwright');
const base = process.env.UMA_TEST_URL || 'http://localhost:18107';

async function checkHeroIcons(links) {
  const icons = links.locator('svg');
  await icons.first().waitFor();
  for (const icon of await icons.all()) {
    const {width, height} = await icon.boundingBox();
    assert(width > 0 && height > 0 && width <= 24 && height <= 24, 'hero icon fits its link');
    assert(await icon.evaluate(el => {
      const style = getComputedStyle(el);
      return style.fill === 'none' && style.stroke !== 'none' &&
        getComputedStyle(el.closest('a')).display.includes('flex');
    }), 'hero link uses the shared chip layout and an outlined icon');
  }
}

(async () => {
  const browser = await chromium.launch({headless:true, ...(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {})});
  try {
    const venue = await browser.newPage({viewport:{width:393,height:852}});
    await venue.goto(base + '/zh-Hans/database/venues/venue-アニメイト新宿-旧店舗-移転済');
    const venueLinks = venue.locator('.venue-hero-links a');
    await checkHeroIcons(venueLinks);
    await venue.setViewportSize({width:1440,height:900});
    await checkHeroIcons(venueLinks);
    await venue.close();
    for (const id of ['winmarilyn','azuma','grasswonder']) {
      const page = await browser.newPage();
      await page.goto(base + '/zh-Hans/database/characters/' + id);
      const link = page.locator('.horse-link-chip').filter({hasText: /^原型马/});
      await link.waitFor();
      assert((await link.getAttribute('href')).endsWith('/' + id));
      await checkHeroIcons(link);
      await page.close();
    }
    const page = await browser.newPage();
    await page.goto(base + '/zh-Hans/music/albums');
    await page.waitForFunction(() => !!window.__uma_app);
    let release;
    const delayed = new Promise(resolve => {release = resolve;});
    await page.route('**/api/catalog/horses?*', async route => {
      await delayed;
      await route.continue();
    });
    await page.evaluate(() => window.__uma_app.openCharacter('winmarilyn'));
    await page.waitForFunction(() => window.__uma_app.charDetail?.id === 'winmarilyn');
    assert.strictEqual(await page.locator('.horse-link-chip').count(), 0);
    release();
    await page.locator('.horse-link-chip').waitFor();
    assert((await page.locator('.horse-link-chip').getAttribute('href')).endsWith('/winmarilyn'));
    // A filtered/paged horse directory must not erase the complete lookup index.
    await page.evaluate(() => {window.__uma_app.horsesList = [{id:'unrelated'}];});
    await page.waitForTimeout(50);
    assert.strictEqual(await page.locator('.horse-link-chip').count(), 1);
    await page.close();
    const horse = await browser.newPage();
    await horse.goto(base + '/zh-Hans/database/horses/tokino_minoru?tab=anime', {waitUntil:'domcontentloaded'});
    const tabs = horse.getByRole('navigation', {name:'资料栏目'});
    await tabs.getByRole('button', {name:'资料',exact:true}).waitFor();
    assert.deepStrictEqual(await tabs.locator('button').allTextContents(), ['资料','赛绩','血统']);
    assert.strictEqual(await tabs.locator('button.active').textContent(), '资料');
    await tabs.getByRole('button', {name:'血统',exact:true}).click();
    const chart = horse.frameLocator('#racing-pedigree iframe');
    const cardLoaded = horse.waitForResponse(response => {
      const url = new URL(response.url());
      return url.pathname === '/api/catalog/racing' && url.searchParams.get('node') === 'soldennis' && response.ok();
    });
    await chart.locator('[data-horse-id="soldennis"]').first().click();
    await cardLoaded;
    await chart.getByRole('dialog').getByRole('heading', {name:'索尔登尼斯',exact:true}).waitFor();
    assert.strictEqual(await chart.getByRole('heading', {name:'关联原型马'}).count(), 0);
    await horse.close();
    const cards = [];
    for (const kind of ['horses', 'characters']) {
      const profile = await browser.newPage({viewport:{width:390,height:844}});
      await profile.goto(base + '/zh-Hans/database/' + kind + '/winmarilyn', {waitUntil:'domcontentloaded'});
      const blood = profile.getByRole('button', {name:kind === 'horses' ? '血统' : '血统溯源', exact:true});
      await blood.waitFor();
      if (kind === 'horses') {
        assert.equal(await profile.locator('.racing-horse-hero .entity-intro a[href^="http"]').count(), 0);
        await profile.locator('.racing-horse-hero .character-chip').waitFor();
      }
      await blood.click();
      const frame = profile.frameLocator('.c-pedigree-lens-frame');
      await frame.locator('[data-horse-id="sunday_silence"]').first().click();
      const dialog = frame.getByRole('dialog');
      await dialog.getByRole('link', {name:/JBIS/}).waitFor();
      assert.equal(await dialog.locator('h3, details, p').count(), 0);
      assert.deepStrictEqual(await dialog.locator('a').evaluateAll(links => links.map(a => a.hostname)),
        ['www.jbis.or.jp', 'db.sp.netkeiba.com']);
      cards.push(await dialog.innerText());
      await profile.close();
    }
    assert.equal(cards[0], cards[1]);
    const race=await browser.newPage({viewport:{width:390,height:950}});
    await race.goto(base+'/zh-Hans/database/races/jbis-19821204-106-09',{waitUntil:'domcontentloaded'});
    await race.waitForFunction(()=>window.__uma_app?.routeReady);
    await race.getByRole('button',{name:'新枪骑士',exact:true}).click();
    await race.locator('.racing-sheet').getByText('新枪骑士', { exact: true }).first().waitFor();
    assert.equal(new URL(race.url()).searchParams.get('card'), 'registered-1980100547');
    const cardUrl=race.url();
    const parent=race.locator('.racing-sheet .entity-meta').getByRole('link',{name:'海塞克',exact:true});
    assert((await parent.getAttribute('href')).endsWith('/horses/haiseiko'));
    await parent.click();
    await race.waitForURL('**/horses/haiseiko*');
    await race.getByRole('navigation', {name:'资料栏目'}).waitFor();
    await race.goBack();
    await race.locator('.racing-sheet').getByText('新枪骑士', { exact: true }).first().waitFor();
    assert.equal(new URL(race.url()).searchParams.get('card'), 'registered-1980100547');
    assert.strictEqual(race.url(),cardUrl,'returning from a prototype parent restores the original entrant card');
    await race.locator('.sheet-close').click();
    await race.locator('.racing-sheet').waitFor({state:'hidden'});
    await race.getByRole('button', {name:'新枪骑士', exact:true}).waitFor();
    assert.equal(new URL(race.url()).pathname, '/zh-Hans/database/races/jbis-19821204-106-09');
    assert(!race.url().includes('card='),'the restored card still closes to its race');
    await race.close();
    console.log('character prototype entry, delayed SPA, pedigree card and parent-card return checks passed');
  } finally {await browser.close();}
})().catch(error => {console.error(error);process.exitCode=1;});
