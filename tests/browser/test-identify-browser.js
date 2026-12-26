'use strict';

const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const url = 'http://127.0.0.1:' + (process.argv[2] || '49262') + '/zh-Hans/games/identify';
const click = (p, text) => p.getByText(text, {exact:true}).first().click();
const wait = (p, selector) => p.locator(selector).first().waitFor({timeout:10000});

async function run(browser) {
  const errors = [];
  async function open(width, height) {
    const p = await browser.newPage({viewport:{width,height},isMobile:true,hasTouch:true});
    p.on('pageerror', e=>errors.push(e.message));
    await p.goto(url,{waitUntil:'domcontentloaded'});
    await wait(p,'.hub');
    return p;
  }
  const host = await open(393,755);
  let drops = 0;
  await host.route('**/identify/image?*', route => ++drops===1 ? route.abort() : route.continue());
  const lost = new Set(['answer','next']);
  await host.route('**/identify/act?*', async route => {
    if (!lost.delete(route.request().postDataJSON().action)) return route.continue();
    // Commit the action on the server, then discard its response.
    await route.fetch();
    await route.abort();
  });
  await click(host,'看眼睛');
  await host.route('**/identify/detail?*', route=>route.abort(), {times:1});
  await click(host,'看示例');
  await wait(host,'.demo .photo-error');
  await click(host,'重试');
  await wait(host,'.demo.complete .demo-detail img');
  for (const size of [{width:852,height:393},{width:393,height:755}]) {
    await host.setViewportSize(size);
    const bounds = await host.locator('.demo-detail img').evaluate(img=>{
      const demo=img.closest('.demo');
      const art=demo.querySelector('.demo-art').getBoundingClientRect();
      const body=demo.querySelector('.demo-body').getBoundingClientRect();
      const sample=img.getBoundingClientRect();
      return [art.bottom<=body.top||art.right<=body.left,
        sample.width>0 && sample.width<=img.naturalWidth*2.75+1 && sample.bottom<=body.bottom+1];
    });
    assert.deepEqual(bounds,[true,true]);
  }
  await click(host,'关闭');
  await click(host,'开始挑战');
  await wait(host,'.answer');
  assert.ok(await host.locator('.canvas img').evaluate(img=>img.clientWidth<=img.naturalWidth*2.75+1));
  assert.equal(drops,2);
  await host.reload({waitUntil:'domcontentloaded'});
  await wait(host,'.answer');
  const firstClue = await host.locator('.canvas img').getAttribute('src');
  await wait(host,'.sandglass');
  assert.doesNotMatch(await host.locator('.timer').innerText(),/\d\s*分/);
  assert.ok(await host.locator('.canvas img').evaluate(img=>img.naturalWidth));
  assert.equal(await host.locator('.answer').count(),4);
  assert.equal(await host.locator('.question input').count(),0);
  await host.keyboard.press('Enter');
  assert.equal(await host.locator('.answer').count(),4);
  let failPortrait;
  const delayedPortrait = new Promise(resolve => {failPortrait=resolve;});
  await host.route(/\/media\/characters\/illustrations\/|\/api\/character-gallery\/image\?path=/, async route => {
    await delayedPortrait;
    await route.abort();
  }, {times:1});
  await host.keyboard.press('1');
  await wait(host,'.result');
  await wait(host,'.portrait [role="status"]');
  failPortrait();
  await click(host,'重新加载立绘');
  await wait(host,'.portrait .aligned .original');
  assert.equal(await host.locator('.portrait [role="status"]').count(),0);
  const paired = host.locator('.result .answer-tags.paired img');
  if (await paired.count()) {
    assert.ok([1,2].includes(await paired.count()));
    for (const size of [{width:852,height:393},{width:393,height:755}]) {
      await host.setViewportSize(size);
      await host.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      assert.ok(await paired.evaluateAll(images=>images.every(img=>img.clientHeight===img.clientWidth && img.clientWidth>=26)));
    }
  }
  await host.goBack();
  await click(host,'取消');
  await host.keyboard.press('Enter');
  await wait(host,'.answer');
  assert.equal(lost.size,0);
  assert.equal(await host.locator('.hud b').innerText(),'2 / 10');
  assert.notEqual(await host.locator('.canvas img').getAttribute('src'),firstClue,
    'the next round must replace the previous clue image');
  // Deliver the previous game's profile only after the user switches modes.
  let releaseProfile;
  const hold = new Promise(resolve=>{releaseProfile=resolve;});
  const refreshed = host.waitForResponse('**/identify/home?*');
  await host.route('**/identify/home?*',async route=>{
    const response = await route.fetch();
    await hold;
    await route.fulfill({response});
  },{times:1});
  await click(host,'退出');
  await click(host,'确定');
  await wait(host,'.hub');
  await click(host,'看耳朵');
  releaseProfile();
  await (await refreshed).finished();
  await host.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  await click(host,'开始挑战');
  await wait(host,'.answer');
  assert.equal(await host.locator('.hud h2').innerText(),'看耳朵');
  const afterExit = host.waitForResponse('**/identify/home?*');
  await click(host,'退出');
  await click(host,'确定');
  await wait(host,'.hub');
  await (await afterExit).finished();

  await host.reload({waitUntil:'domcontentloaded'});
  await wait(host,'.hub');
  assert.equal(await host.locator('.types .active b').innerText(),'看耳朵');
  // A touch drag and a stale click after restart must never submit.
  const actions = [];
  const intercept = async route=>{
    const action = route.request().postDataJSON().action;
    const first = !actions.includes(action);
    actions.push(action);
    if(first && action==='leave'){
      await route.fetch();
      return route.abort();
    }
    return route.continue();
  };
  await host.route('**/identify/act?*',intercept);
  await click(host,'档案');
  await click(host,'开始挑战');
  await wait(host,'.answer');
  const tap = text=>host.getByText(text,{exact:true}).first().tap();
  await tap('退出');
  await tap('取消');
  assert.equal(actions.includes('answer'),false);
  await tap('重开');
  await host.setViewportSize({width:393,height:755});
  await tap('确定');
  await wait(host,'.answer');
  assert.equal(await host.locator('.hud b').innerText(),'1 / 10');
  assert.equal(await host.locator('.hud h2').innerText(),'角色档案');
  const candidate=host.locator('.answer').first();
  const pressed={pointerId:4,pointerType:'touch',isPrimary:true,clientX:15,clientY:15,button:0,buttons:1};
  await candidate.dispatchEvent('pointerdown',pressed);
  await candidate.dispatchEvent('pointermove',{...pressed,clientY:42});
  await candidate.dispatchEvent('pointerup',pressed);
  await candidate.dispatchEvent('click',{...pressed,detail:1});
  assert.equal(await host.locator('.answer').count(),4);
  await candidate.tap();
  await wait(host,'.result');
  assert.equal(actions.filter(action=>action==='answer').length,1);
  await tap('退出');
  await tap('确定');
  await wait(host,'.hub');
  await host.unroute('**/identify/act?*',intercept);
  const peer = await open(852,393);
  await click(host,'联机');
  await click(host,'史实');
  await click(host,'创建房间');
  const code = (await host.locator('.waiting h1').innerText()).match(/\d{6}/)[0];
  await click(peer,'联机');
  await peer.locator('.join input').fill(code);
  await click(peer,'加入房间');
  await click(host,'开始比赛');
  await wait(host,'.answer');
  await wait(peer,'.answer');
  assert.deepEqual(await host.locator('.answer strong').allInnerTexts(),await peer.locator('.answer strong').allInnerTexts());
  await host.locator('.answer').first().click();
  await peer.locator('.lanes .answered').first().waitFor({timeout:3000});
  assert.equal(await peer.locator('.deduction').count(),1);
  assert.equal(await host.locator('.result').count(),0);
  await peer.locator('.answer').last().click();
  await wait(host,'.result');
  await wait(peer,'.result');
  await click(peer,'退出');
  await click(peer,'确定');
  await wait(host,'.hub');

  // Regression P0-2: Color swatches in example modal must render visibly (>10px)
  // and respond to click selection.
  await click(host,'单人');
  await click(host,'视觉');
  await click(host,'极简色块');
  await click(host,'看示例');
  await wait(host,'.demo .palette button');
  const swatchCount = await host.locator('.demo .palette button').count();
  assert.equal(swatchCount, 7, 'color example must show all 7 swatches');
  for (let i = 0; i < swatchCount; i++) {
    const sb = await host.locator('.demo .palette button').nth(i).boundingBox();
    assert.ok(sb && sb.width > 10 && sb.height > 10, `swatch ${i} must have visible dimensions`);
  }
  await host.locator('.demo .palette button').nth(2).click();
  assert.ok(await host.locator('.demo .palette button').nth(2).evaluate(el => el.classList.contains('chosen')));
  await click(host,'关闭');

  await click(host,'档案');
  await click(host,'开始挑战');
  await wait(host,'.answer');
  await host.locator('.answer').first().click();
  await wait(host,'.profile-compare');
  await click(host,'下一题');
  await wait(host,'.answer');
  assert.equal(await host.locator('.answer').count(),4);
  await click(host,'退出');
  await click(host,'确定');
  await wait(host,'.hub');

  // Regression P0-4: Opening account modal and exercising privacy link must not
  // throw TypeError (internalLink / navNavigate bridge must exist).
  await host.locator('.mast .user').click();
  await wait(host,'.account-modal-backdrop');
  const privacyLink = host.locator('.account-modal-backdrop a[href*="privacy"]');
  if (await privacyLink.count()) {
    await privacyLink.first().click();
  }
  await host.keyboard.press('Escape');

  // Regression P1-4: Pressing Enter on a focused tab button must not hijack to
  // start a game.
  await host.locator('.mast nav button').nth(1).focus();
  await host.keyboard.press('Enter');
  await host.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  assert.equal(await host.locator('.hub').count(), 1, 'Enter on focused nav button must stay in hub');

  // Regression A11y/Mobile: Guest mobile header keeps 登录 label visible & modal marks hub inert.
  await host.setViewportSize({width:393,height:755});
  assert.equal(await host.locator('.mast .user.is-guest b').isVisible(), true, 'guest login label must remain visible on mobile');
  await click(host,'单人');
  await click(host,'视觉');
  await click(host,'看示例');
  await wait(host,'.demo.complete');
  assert.equal(await host.locator('main.hub').evaluate(el => el.inert), true, 'hub must be inert while demo dialog is open');
  await click(host,'关闭');
  assert.equal(await host.locator('main.hub').evaluate(el => el.inert), false, 'hub must become interactive after closing demo');

  // Regression iOS zoom + inline room error (no duplicate toast covering CTA) + safe-channel toast positioning.
  await click(host,'联机');
  assert.ok(await host.locator('.join input').evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 16), 'room join input must be >=16px on mobile');
  await host.locator('.join input').fill('000000');
  await click(host,'加入房间');
  await wait(host,'.field-error');
  assert.equal(await host.locator('.toast').count(), 0, 'inline room error must not spawn a redundant toast');
  await host.locator('.join input').fill('');
  await click(host,'创建房间');
  await wait(host,'.waiting');
  await click(host,'复制邀请链接');
  await wait(host,'.toast');
  const toastClear = await host.evaluate(() => {
    const hud = document.querySelector('.hud')?.getBoundingClientRect();
    const go = document.querySelector('.waiting .go')?.getBoundingClientRect();
    const toast = document.querySelector('.toast')?.getBoundingClientRect();
    return Boolean(toast && (!hud || toast.top >= hud.bottom - 1) && (!go || toast.bottom <= go.top));
  });
  assert.equal(toastClear, true, 'toast must sit in safe channel without overlapping HUD or primary CTA');
  await click(host,'退出');
  await click(host,'确定');
  await wait(host,'.hub');

  // Regression Album input >=16px & clearFilters button.
  await click(host,'图鉴');
  await wait(host,'.album-tools input');
  assert.ok(await host.locator('.album-tools input').evaluate(el => parseFloat(getComputedStyle(el).fontSize) >= 16), 'album search input must be >=16px on mobile');
  await host.locator('.album-tools input').fill('zzzzz-not-a-horse');
  await wait(host,'.album .empty .pill');
  await click(host,'清除筛选');
  assert.ok(await host.locator('.album button').count() > 100, 'clearFilters must restore full album');

  // Arrow navigation is explicit. A held Enter cannot submit a second answer.
  await click(host,'单人');
  await click(host,'档案');
  await click(host,'开始挑战');
  await wait(host,'.answer');
  await host.keyboard.press('ArrowRight');
  assert.equal(await host.locator('.answer:focus').count(),1);
  await host.keyboard.press('Enter');
  await wait(host,'.result');
  await click(host,'退出');
  await click(host,'确定');
  await wait(host,'.hub');

  // Casual summaries use the direct answer time and support last-row review.
  await click(host,'台词');
  await click(host,'三封留言');
  await click(host,'开始专题');
  let names;
  for (let round = 0; round < 3; round++) {
    await wait(host,'.answer');
    const roster=await host.locator('.answer strong').allInnerTexts();
    names??=roster;
    assert.deepEqual(roster,names);
    assert.equal(await host.locator('.result').count(),0);
    await host.locator('.answer').nth(round).click();
  }
  await wait(host,'.final');
  assert.equal(await host.locator('.final .recap .recap-time').count(), 3);
  assert.ok((await host.locator('.final .review-heading').innerText()).includes('作答用时'), 'casual summary must label time as 作答用时');
  await host.locator('.final .recap').nth(2).click();
  await wait(host,'.result');
  await click(host,'返回成绩');
  await wait(host,'.final');
  const afterRecap = host.waitForResponse('**/identify/home?*');
  await click(host,'返回首页');
  await wait(host,'.hub');
  await (await afterRecap).finished();

  // Regression Stale identify-release 502 recovery clears localStorage and lets new games start.
  await host.evaluate(() => localStorage.setItem('identify-release', 'stale-dead-release'));
  await host.route('**/identify/*battle_release=stale-dead-release*', route => route.fulfill({status:502,contentType:'text/plain',body:'Bad Gateway'}));
  await host.reload({waitUntil:'domcontentloaded'});
  await wait(host,'.hub');
  await host.waitForFunction(() => localStorage.getItem('identify-release') === null, {timeout: 6000});
  await click(host,'单人');
  await click(host,'档案');
  await click(host,'开始挑战');
  await wait(host,'.answer');
  await click(host,'退出');
  await click(host,'确定');
  await wait(host,'.hub');

  // A second page may inspect progress but cannot displace the first seat
  // before the user explicitly takes it over.
  const context=await browser.newContext({viewport:{width:320,height:568},isMobile:true,hasTouch:true});
  try {
    const first=await context.newPage();
    first.on('pageerror', e=>errors.push(e.message));
    await first.goto(url,{waitUntil:'domcontentloaded'});
    await wait(first,'.hub');
    await click(first,'史实');
    await click(first,'开始挑战');
    await wait(first,'.answer');
    const names=await first.locator('.answer strong').allInnerTexts();
    const second=await context.newPage();
    second.on('pageerror',e=>errors.push(e.message));
    await second.goto(url,{waitUntil:'domcontentloaded'});
    await wait(second,'[aria-label="继续对局"]');
    assert.equal(await second.locator('.answer').count(),0);
    await click(second,'在这里继续');
    await wait(second,'.answer');
    await wait(first,'.hub');
    assert.deepEqual(await second.locator('.answer strong').allInnerTexts(),names);
    await second.locator('.answer').nth(1).click();
    await wait(second,'.result');
    assert.ok(await second.locator('.copy>.go').evaluate(button=>{
      const box=button.getBoundingClientRect();
      return box.top>=0 && box.bottom<=innerHeight+1;
    }),'short portrait screens keep the next action visible');
    await click(second,'退出');
    await click(second,'确定');
    await wait(second,'.hub');
  } finally { await context.close(); }
  assert.deepEqual(errors,[]);
}

(async()=>{
  const engine=process.argv.includes('--webkit')?webkit:chromium;
  const browser=await engine.launch(engine===chromium?{channel:process.env.BROWSER_CHANNEL}:undefined);
  try {await run(browser);}
  finally {await browser.close();}
  console.log('identify browser recovery and multiplayer ok',engine.name());
})().catch(e=>{console.error(e);process.exitCode=1;});
