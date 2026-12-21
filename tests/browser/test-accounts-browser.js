'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { characterPath, eventPath, userEmail } = require('../integration/test-accounts.js');

async function browserTest(dir, startServer) {
  const { chromium } = require(process.env.UMA_PLAYWRIGHT_MODULE || 'playwright');
  const releaseRoot = process.env.UMA_ACCOUNT_BROWSER_ROOT;
  const target = process.env.UMA_ACCOUNT_SCREENSHOTS;
  if (target) await fs.mkdir(target, { recursive: true });
  const db = path.join(dir, 'browser.sqlite');
  const servers = [];
  let browser;
  const errors = [];
  function track(page) {
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
      if (message.type() === 'warning' && message.text().includes('[Vue warn]')) errors.push(message.text());
    });
    return page;
  }

  async function visit(page, server, url, title) {
    const response = await page.goto(server.base + url);
    assert.equal(response.status(), 200, url);
    if (title) await page.locator('h1').filter({ hasText: title }).first().waitFor();
  }
  async function login(page, server, email) {
    const codeTab = page.getByRole('tab', { name: '验证码登录', exact: true });
    if (await codeTab.count()) await codeTab.click();
    await page.getByLabel('邮箱', { exact: true }).fill(email);
    await page.getByRole('button', { name: '发送验证码' }).click();
    const code = await server.emailCode(email);
    await page.getByLabel('验证码', { exact: true }).fill(code);
    await page.getByRole('dialog', { name: '登录' }).getByRole('button', { name: '登录', exact: true }).click();
  }
  async function shot(page, filename) {
    if (target) await page.screenshot({ path: path.join(target, filename), animations: 'disabled' });
  }

  try {
    const first = await startServer(db, { root: releaseRoot });
    servers.push(first);
    const second = await startServer(db, { root: releaseRoot, offset: 70_000 });
    servers.push(second);
    browser = await chromium.launch({ channel: process.env.UMA_BROWSER_CHANNEL || 'chrome', headless: true });
    const desktop = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true });
    const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 1 });
    const regular = track(await desktop.newPage());
    const mobile = track(await phone.newPage());
    // Some Android WebViews support AbortController but lack AbortSignal.any.
    await mobile.addInitScript(() => {
      Object.defineProperty(AbortSignal, 'any', { value: undefined, configurable: true });
    });
    await visit(regular, first, characterPath, '特别周');
    await regular.locator('.account-nav-pill').click();
    await regular.getByRole('heading', { name: '登录', exact: true }).waitFor();
    await login(regular, first, userEmail);
    await regular.waitForURL(first.base + characterPath);
    assert.equal(await regular.locator('.is-subscription').count(), 0);
    await regular.locator('.account-actions .is-favorite[aria-pressed="false"]').click();
    await regular.locator('.account-actions .is-favorite[aria-pressed="true"]').waitFor();

    for (const [url,title] of [
      ['/zh-Hans/database/voice-actors/va-0001', 'Lynn'],
      ['/zh-Hans/music/songs/song-special-record-088b617bc8', 'Special Record!'],
    ]) {
      await visit(regular, first, url);
      assert.ok((await regular.locator('.container h1').first().textContent()).trim(), title);
      await regular.locator('.account-actions .is-favorite[aria-pressed="false"]').click();
      await regular.locator('.account-actions .is-favorite[aria-pressed="true"]').waitFor();
    }
    await visit(regular, first, eventPath);
    assert.ok((await regular.locator('.container h1').first().textContent()).trim());

    await visit(mobile, second, '/zh-Hans/account/login', '登录');
    await mobile.getByLabel('邮箱', { exact: true }).waitFor();
    await shot(mobile, '15-登录-手机.png');
    await login(mobile, second, userEmail);
    await mobile.locator('.account-nav-pill').getByText('我的', { exact: true }).waitFor();
    assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), 'mobile account fits viewport');

    await visit(regular, first, characterPath, '特别周');
    await regular.locator('.account-actions .is-favorite[aria-pressed="true"]').waitFor();
    await shot(regular, '15-角色收藏-桌面.png');
    await regular.locator('.account-nav-pill').click();
    const pane = label => regular.locator('.hub-nav button').filter({ hasText: label }).click();
    await pane('账号设置');
    await regular.getByRole('switch', { name:'动态订阅' }).click();
    await pane('收藏');
    const special = regular.locator('.account-fav-card').filter({ hasText:'特别周' });
    await special.locator('.is-subscription').click();
    await special.locator('.is-subscription[aria-pressed=true]').waitFor();
    await pane('订阅');
    await regular.locator('.sub-tabs').getByText('管理订阅').click();
    await special.waitFor();
    assert.equal(await regular.locator('.account-fav-card').count(), 1, 'only subscribed favorites appear');
    const filters = regular.locator('.account-favorite-types');
    await filters.getByText('声优').click();
    await regular.locator('.account-empty-state').waitFor();
    assert.equal(regular.url(), first.base + characterPath);
    await filters.getByText('角色').click();
    await special.locator('.is-subscription').click();
    await special.waitFor({state:'detached'});
    await pane('收藏');
    await special.locator('.is-subscription[aria-pressed=false]').waitFor();
    await visit(regular, first, '/zh-Hans/contribute/fix');
    await regular.locator('#fixPage').waitFor();
    await regular.locator('#fixPage').fill(first.base + characterPath);
    await regular.locator('#fixBody').fill('本地演示：这一条需要核对官方公告。');
    await regular.locator('#fixSrc').fill('https://source.example.invalid/official');
    await regular.locator('.fix-check input').check();
    await regular.getByRole('button', { name: '提交修订', exact: true }).click();
    await regular.getByText(/^已收到你的修订，感谢参与共建！/).waitFor();
    await regular.getByRole('link', { name: '查看修订记录', exact: true }).click();
    await regular.getByText('已收到', { exact: true }).waitFor();
    await regular.getByRole('button', { name: '补充' }).click();
    await regular.getByLabel('补充说明').fill('补上官方节目的原始出处。');
    await regular.getByRole('button', { name: '保存', exact: true }).click();
    await regular.getByText('已提交', { exact: true }).waitFor();

    const guest = track(await (await browser.newContext()).newPage());
    await visit(guest, first, '/zh-Hans/contribute/fix');
    await guest.locator('#fixPage').fill(first.base + characterPath);
    await guest.locator('#fixBody').fill('本地游客流程测试。');
    await guest.locator('.fix-check input').check();
    const draft = await guest.getByRole('link', { name: '打开邮件草稿', exact: true }).getAttribute('href');
    assert(draft.startsWith('mailto:') && decodeURIComponent(draft).includes('本地游客流程测试。'));
    assert.equal(await guest.getByText(/^已收到你的修订/).count(), 0);
    assert.deepEqual(errors, [], 'browser JavaScript and Vue warnings');
    console.log('Browser: public routes, authenticated favorites, email login, correction submission, evidence supplement and guest path passed.');
  } finally {
    if (browser) await browser.close();
    await Promise.all(servers.map(server => server.close()));
  }
}

module.exports = { browserTest };
