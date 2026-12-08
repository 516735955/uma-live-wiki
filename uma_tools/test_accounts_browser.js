'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { characterPath, eventPath, animePath, userEmail, adminEmail } = require('./test_accounts');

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
    if (title) await page.getByRole('heading', { name: title, exact: true }).waitFor();
  }
  async function login(page, server, email) {
    await page.getByLabel('邮箱', { exact: true }).fill(email);
    await page.getByRole('button', { name: '发送验证码' }).click();
    const code = await server.emailCode(email);
    await page.getByLabel('验证码', { exact: true }).fill(code);
    await page.getByRole('button', { name: '登录', exact: true }).click();
  }
  function accountTab(page, label) {
    return page.getByRole('navigation', {name: '我的栏目'}).getByRole('link', {name: label});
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
    await visit(regular, first, characterPath, '特别周');
    await regular.getByRole('button', { name: '收藏', exact: true }).click();
    await regular.getByRole('button', { name: '已存本机', exact: true }).waitFor();
    await regular.getByRole('link', { name: '登录关注' }).click();
    await regular.getByRole('heading', { name: '登录', exact: true }).waitFor();
    await login(regular, first, userEmail);
    await regular.getByRole('heading', { name: '合并本机收藏？' }).waitFor();
    await regular.getByRole('button', { name: '合并到账号' }).click();
    await regular.waitForURL(first.base + characterPath);
    await regular.getByRole('button', { name: '已收藏', exact: true }).waitFor();
    await regular.getByRole('button', { name: '关注', exact: true }).click();
    await regular.getByRole('button', { name: '已关注', exact: true }).waitFor();

    for (const [url,title] of [
      ['/zh-Hans/database/voice-actors/va-0001', 'Lynn'],
      ['/zh-Hans/music/songs/song-special-record-088b617bc8', 'Special Record!'],
      ['/zh-Hans/database/horses/saintlite', '圣赖特'],
      [animePath, '赛马娘 Pretty Derby'],
    ]) {
      await visit(regular, first, url);
      assert.ok((await regular.locator('.container h1').first().textContent()).trim(), title);
      await regular.getByRole('button', { name: '收藏', exact: true }).click();
      await regular.getByRole('button', { name: '已收藏', exact: true }).waitFor();
    }
    await regular.getByLabel('个人进度').selectOption('watching');
    await visit(regular, first, eventPath);
    await regular.getByRole('button', { name: '收藏', exact: true }).click();
    await regular.getByRole('button', { name: '已收藏', exact: true }).waitFor();
    await regular.getByRole('button', { name: '关注', exact: true }).click();
    await regular.getByRole('button', { name: '已关注', exact: true }).waitFor();
    await regular.getByLabel('个人进度').selectOption('planned');
    await regular.waitForResponse(response => response.url().endsWith('/api/account/state') && response.ok());

    await visit(mobile, second, '/zh-Hans/account/login', '登录');
    await mobile.getByLabel('邮箱', { exact: true }).waitFor();
    await shot(mobile, '15-登录-手机.png');
    await login(mobile, second, userEmail);
    await mobile.waitForURL(second.base + '/zh-Hans/account');
    await mobile.locator('.account-list').getByRole('link', { name: '特别周', exact: true }).waitFor();
    assert.equal(await mobile.locator('.account-list li').count(), 6);
    assert.ok(await mobile.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2), 'mobile account fits viewport');
    await accountTab(mobile, '进度').click();
    await mobile.getByRole('heading', { name: '进度', exact: true }).waitFor();
    await mobile.locator('.account-list li').first().waitFor();
    assert.equal(await mobile.locator('.account-list li').count(), 2);
    await accountTab(mobile, /提醒/).click();
    await mobile.getByRole('heading', { name: '站内提醒' }).waitFor();
    const markRead = mobile.getByRole('button', { name: '标为已读', exact: true });
    await markRead.waitFor();
    await shot(mobile, '15-站内提醒-手机.png');
    await markRead.click();
    await mobile.getByText('已读', { exact: true }).waitFor();

    await visit(regular, first, '/zh-Hans/account', '我的');
    await regular.locator('.account-list').getByRole('link', { name: '特别周', exact: true }).waitFor();
    await shot(regular, '15-个人收藏-桌面.png');
    await regular.locator('.account-list').getByRole('link', { name: '特别周', exact: true }).click();
    await regular.getByRole('heading', { name: '特别周', exact: true }).waitFor();
    await regular.getByRole('link', { name: '参与共建' }).click();
    await regular.getByRole('heading', { name: '资料订正', exact: true }).waitFor();
    assert.equal(await regular.locator('#fixPage').inputValue(), first.base + characterPath);
    await regular.locator('#fixBody').fill('本地演示：这一条需要核对官方公告。');
    await regular.locator('#fixSrc').fill('https://source.example.invalid/official');
    await regular.locator('.fix-check input').check();
    await regular.getByRole('button', { name: '提交订正', exact: true }).click();
    await regular.getByText(/^订正已提交/).waitFor();
    await regular.getByRole('link', { name: '「我的订正」', exact: true }).click();
    await regular.getByText('已收到', { exact: true }).waitFor();
    await regular.getByRole('button', { name: '补充资料' }).click();
    await regular.getByLabel('补充说明').fill('补上官方节目的原始出处。');
    await regular.getByRole('button', { name: '提交补充' }).click();
    await regular.getByText('补充资料已提交。', { exact: true }).waitFor();

    const staff = track(await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage());
    await visit(staff, first, '/zh-Hans/account/login?next=%2Fzh-Hans%2Faccount%2Freview', '登录');
    await login(staff, first, adminEmail);
    await staff.getByRole('heading', { name: '订正处理', exact: true }).waitFor();
    await staff.getByRole('button', { name: '处理', exact: true }).click();
    await staff.getByLabel('处理状态', { exact: true }).selectOption('accepted');
    await staff.getByLabel('回复', { exact: true }).fill('已核对来源，公开资料按既有流程更新。');
    await shot(staff, '15-订正处理-桌面.png');
    await staff.getByRole('button', { name: '保存处理结果' }).click();
    await staff.getByText('处理状态已保存。', { exact: true }).waitFor();
    await regular.reload();
    await regular.getByText('已采纳', { exact: true }).waitFor();

    await accountTab(regular, '账号设置').click();
    const downloading = regular.waitForEvent('download');
    await regular.getByRole('link', { name: '导出个人数据' }).click();
    const file = await downloading;
    assert.equal(file.suggestedFilename(), 'uma-account-data.json');
    assert.equal(JSON.parse(await fs.readFile(await file.path(), 'utf8')).email, userEmail);
    await regular.getByText('删除账号', { exact: true }).click();
    await regular.getByLabel('重新输入当前邮箱确认').fill(userEmail);
    await regular.getByRole('button', { name: '确认删除账号' }).click();
    await regular.getByText('账号已删除。', { exact: true }).waitFor();
    await mobile.reload();
    await mobile.getByText('登录后可以在这里查看自己的记录。').waitFor();

    const guest = track(await (await browser.newContext()).newPage());
    await guest.route('https://formsubmit.co/**', route => route.fulfill({
      status: 200, headers: { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' },
      body: JSON.stringify({ success: true }),
    }));
    await visit(guest, first, '/zh-Hans/contribute/fix', '资料订正');
    await guest.locator('#fixPage').fill(first.base + characterPath);
    await guest.locator('#fixBody').fill('本地游客流程测试。');
    await guest.locator('.fix-check input').check();
    await guest.getByRole('button', { name: '提交订正', exact: true }).click();
    await guest.getByText(/^订正已提交/).waitFor();
    assert.deepEqual(errors, [], 'browser JavaScript and Vue warnings');
    console.log('Browser: public routes, six detail actions, email login and return, local merge, two-device sync, progress, reminder, submission/review, export/delete and guest path passed.');
  } finally {
    if (browser) await browser.close();
    await Promise.all(servers.map(server => server.close()));
  }
}

module.exports = { browserTest };
