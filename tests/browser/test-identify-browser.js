'use strict';

const assert = require('node:assert/strict');
const { chromium, webkit } = require('playwright');
const { groups, kinds, timeLimitsFor } = require('../../src/web/frontend/identify/rules.js');
const origin = 'http://127.0.0.1:' + (process.argv[2] || '49262');
const identify = '/zh-Hans/games/identify';
const music = '/zh-Hans/music/battle';
const screens = [[1440,900],[390,844],[844,390]];
const errors = [];
const button = (page, name) => page.getByRole('button', {name, exact:true}).first();
const click = (page, name) => button(page, name).click();
const response = (page, path) => page.waitForResponse(r => new URL(r.url()).pathname.endsWith('/' + path));
const next = page => page.locator('.bg-next-btn');

async function open(browser, [width,height] = screens[1], colorScheme = 'light', path = identify) {
  const page = await browser.newPage({viewport:{width,height}, isMobile:width<750, hasTouch:width<750,
    colorScheme, serviceWorkers:'block'});
  page.setDefaultTimeout(25000);
  await page.addInitScript(() => localStorage.setItem('tracen.install.2027','seen'));
  page.on('pageerror', e => errors.push(e.stack || e.message));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    if (page.simulatingLoss && m.location().url.includes('/identify/stream')) return;
    errors.push(m.text() + ' ' + m.location().url.split('?')[0]);
  });
  page.on('response', r => {
    if (r.status() >= 400 && new URL(r.url()).origin === origin) errors.push(r.status()+' '+r.url().split('?')[0]);
  });
  const entry = await page.goto(origin+path, {waitUntil:'domcontentloaded'});
  if (path === music || path === identify) {
    if (path === identify) {
      const html = await entry.text();
      assert.match(html, /<html[^>]*class="is-identify"/);
      assert.doesNotMatch(html, /托雷纳听音挑战|beat-symbol/);
      assert.match(html, /class="identify-symbol"/);
    }
    await page.locator('.bg-launch-cta').waitFor();
    await page.locator('.bg-stage-loading').waitFor({state:'hidden',timeout:60000});
  } else await page.locator('.arcade-game').first().waitFor();
  return page;
}

async function fit(page, selector, height = true) {
  const outside = await page.evaluate(({selector,height}) => {
    const failed = [];
    if (document.documentElement.scrollWidth > innerWidth+1) failed.push('document');
    for (const el of document.querySelectorAll(selector)) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      if (r.left < -1 || r.right > innerWidth+1 || (height && (r.top < -1 || r.bottom > innerHeight+1)))
        failed.push([el.className,r.left,r.top,r.right,r.bottom]);
    }
    return failed;
  },{selector,height});
  assert.deepEqual(outside,[],JSON.stringify(page.viewportSize())+' / '+selector+' '+JSON.stringify(outside));
}

async function select(page,type) {
  const picker = page.locator('.identify-picker:visible');
  await click(picker,groups.find(g=>g.types.includes(type)).label);
  await click(picker,kinds[type]);
  assert.equal(await button(picker,kinds[type]).getAttribute('aria-pressed'),'true');
}

async function launch(page,type,{blind=false,seconds}={}) {
  await select(page,type);
  await click(page,blind ? '盲选' : type==='match' ? '配对' : '四选一');
  if (seconds != null) await click(page,seconds ? seconds+'秒' : '不计时');
  const start = response(page,'solo/start');
  await page.locator('.bg-launch-cta').click();
  const state = await (await start).json();
  assert.ok(state.config,JSON.stringify({error:state.error,code:state.code,message:state.message}));
  assert.equal(state.config.mode,'identify-'+type);
  await page.locator('.identify-clue[data-type="'+type+'"]').waitFor();
  return state.question;
}

async function leave(page) {
  await click(page,'退出');
  await click(page,'确认退出');
  await page.locator('.bg-launch-cta').waitFor();
}

async function answer(page, act) {
  // A lost acknowledgement may be recovered from solo/state on the same round.
  const sent = page.waitForRequest(req=>new URL(req.url()).pathname.endsWith('/solo/answer'));
  let result;
  const receipt = page.waitForResponse(async res=>{
    if (!res.ok() || !/\/solo\/(answer|state)$/.test(new URL(res.url()).pathname)) return false;
    const data = await res.json().catch(()=>null);
    if (!data?.lastResult || data.lastResult.questionId !== (await sent).postDataJSON().questionId) return false;
    result = data.lastResult;
    return true;
  });
  await act();
  await receipt;
  assert.ok(result.detail && !result.rejection, JSON.stringify([result.rejection,result.message]));
  await next(page).waitFor();
  return result;
}

async function layout(browser) {
  for (const size of screens) {
    const page = await open(browser,size);
    assert.equal(await page.locator('.bg-tabs button').count(),4);
    for (const theme of ['light','dark']) {
      if (theme==='dark') await click(page,'切换暗色');
      assert.equal(await page.locator('html.is-identify').getAttribute('data-theme'),theme);
      assert.equal(await page.locator('meta[name="theme-color"]').getAttribute('content'),theme==='dark'?'#0b171b':'#f6f9f6');
      for (const rel of ['icon','apple-touch-icon','manifest'])
        assert.ok((await page.locator('link[rel="'+rel+'"]').getAttribute('href')).includes(rel==='manifest'?'identify.webmanifest':'identify-mark.svg'));
      const frames = new Set();
      for (const group of groups) {
        await click(page,group.label);
        for (const type of group.types) {
          await click(page,kinds[type]);
          const times = await page.locator('.bg-set-row').last().locator('button').allTextContents();
          assert.deepEqual(times,timeLimitsFor(type).map(t=>t?t+'秒':'不计时'));
          frames.add(await page.evaluate(()=>JSON.stringify([...document.querySelectorAll('.bg-console-card,.identify-picker,.bg-launch-cta')].map(el=>{
            const {x,y,width,height}=el.getBoundingClientRect();
            return [x,y,width,height].map(Math.round);
          }))));
          await fit(page,'.bg-console-card,.identify-picker,.bg-launch-cta,.id-types button');
        }
      }
      assert.equal(frames.size,1,JSON.stringify([...frames]));
      await select(page,'colors');
      await click(page,'看示例');
      await page.locator('dialog[open] .game-portrait__original').waitFor();
      await fit(page,'dialog[open],dialog .id-art');
      if (theme==='light') await page.keyboard.press('Escape');
      else await page.goBack();
      await page.locator('.identify-demo').waitFor({state:'hidden'});
      await click(page,'联机');
      await select(page,'match');
      await fit(page,'.identify-picker,.bg-multi-grid .bg-btn-primary,.bg-settings-box');
      assert.equal(await page.locator('select').count(),0);
      await click(page,'排行');
      await select(page,'history');
      assert.deepEqual(await page.locator('.rank-details .bg-seg').nth(1).locator('button').allTextContents(),['20秒','10秒']);
      await fit(page,'.identify-picker,.bg-rank-panel');
      await click(page,'荣誉展台');
      await click(page,'成就收藏');
      await page.locator('.bg-ach-card').first().waitFor();
      // Each of the five three-tier axes occupies one card.
      assert.equal(await page.locator('.bg-ach-card .identify-medal').count(),65 - 5*2);
      assert.doesNotMatch(await page.locator('.exhibition').innerText(),/听音|听力|声优|合唱|音频|歌曲|试听|演唱|音轨|麦克风/);
      await click(page,'角色图鉴');
      const roster = page.locator('.id-roster button');
      assert.ok(await roster.count()>100);
      await click(page,'已点亮');
      assert.equal(await roster.count(),0);
      await click(page,'未点亮');
      await page.getByRole('searchbox',{name:'搜索角色'}).fill('特别周');
      assert.equal(await roster.count(),1);
      await roster.click();
      await page.locator('.id-parts button').first().waitFor();
      assert.equal(await page.locator('.id-parts button').count(),8);
      await fit(page,'.bg-honor-list-panel,.identify-album,.id-unlocks');
      if (theme==='light') await click(page,'返回图鉴');
      else await page.goBack();
      await roster.first().waitFor();
      await click(page,'单人');
      assert.equal(await page.locator('select,.beat-symbol,.listen-medal,#listen-line').count(),0);
    }
    await page.close();
    console.log('layout and album',size.join('×'));
  }
}

async function solo(browser) {
  const page = await open(browser,screens[1],'dark');
  let dropped = false;
  await page.route('**/api/battle/identify/stream?*',async route => {
    dropped = true;
    page.simulatingLoss = true;
    await route.abort();
  },{times:1});
  await launch(page,'ornament');
  assert.ok(dropped);
  page.simulatingLoss = false;
  for (let i=0;i<10;i++) {
    const choice = page.locator('.bg-choice:enabled').nth(i%4);
    await choice.waitFor({timeout:60000});
    assert.ok(await page.locator('.identify-layer').evaluate(img=>img.naturalWidth>0));
    const r = await answer(page,()=>choice.click());
    assert.equal(await page.locator('.identify-mistake').count(),r.correct?0:1);
    assert.equal(await page.locator('.id-comparison .id-art').count(),r.correct?1:2);
    if (!i) {
      await page.locator('.game-portrait__original').waitFor();
      await fit(page,'.identify-clue,.id-actions,.bg-choices,.game-portrait__original');
      await page.reload({waitUntil:'domcontentloaded'});
      await click(page,'继续上局');
      await next(page).waitFor();
      assert.ok(await page.locator('.identify-verdict').innerText());
    }
    await next(page).click();
  }
  await page.locator('.bg-review-row').first().click();
  await page.locator('.bg-modal .game-portrait__original').waitFor();
  await click(page,'关闭详情');
  await page.close();
}

async function visual(browser) {
  const page = await open(browser,screens[2],'dark');
  await launch(page,'colors');
  const result = await answer(page,()=>page.locator('.bg-choice:enabled').first().click());
  assert.equal(await page.locator('.identify-mistake').count(),result.correct?0:1);
  assert.equal(await page.locator('.id-comparison .identify-strip').count(),result.correct?1:2);
  const point = page.locator('.game-portrait__locator.is-sample');
  await point.waitFor();
  const before = await point.getAttribute('style');
  await click(page,'取色点7');
  assert.notEqual(await point.getAttribute('style'),before);
  await fit(page,'.identify-proof,.bg-next-btn,.identify-strip');
  await leave(page);

  await launch(page,'history',{seconds:0});
  const shown = page.locator('.identify-facts li span');
  assert.equal(await shown.count(),1);
  for (let count=2;count<=5;count++) {
    await click(page,'下一条线索');
    await shown.nth(count-1).waitFor();
    assert.equal(await shown.count(),count);
  }
  const r = await answer(page,()=>page.locator('.bg-choice:enabled').first().click());
  for (const [label,section,id] of [['原型马','horses',r.detail.horseId],['赛事','races',r.detail.raceId]]) {
    assert.ok(id);
    assert.equal(await page.getByRole('link',{name:label,exact:true}).getAttribute('href'),'/zh-Hans/database/'+section+'/'+encodeURIComponent(id));
  }
  await leave(page);
  await launch(page,'history',{seconds:10});
  assert.equal(await shown.count(),1);
  await shown.nth(1).waitFor({timeout:5000});
  assert.match(await page.locator('.id-hint-level').innerText(),/2\s*\/\s*5/);
  await leave(page);
  await page.close();
}

async function pair(page,order) {
  const choices = page.locator('.id-candidates button:enabled');
  await choices.first().waitFor();
  assert.equal(await page.locator('.bg-choices,.bg-blind').count(),0);
  assert.equal(await page.locator('.id-letters button span').allTextContents().then(a=>a.join('')),'待配对'.repeat(3));
  for (const i of order) await choices.nth(i).click();
  assert.equal(await page.locator('.id-submit').isEnabled(),true);
}

async function letters(browser) {
  const page = await open(browser);
  const q = await launch(page,'match');
  const order = [2,0,1];
  await pair(page,order);
  const r = await answer(page,()=>page.locator('.id-submit').click());
  assert.deepEqual(r.answers,order.map(i=>q.options[i].id));
  assert.deepEqual(r.detail.pairResults,r.answers.map((id,i)=>id===r.detail.answer[i]));
  assert.equal(await page.locator('.id-letters button strong').count(),3);
  await next(page).click();
  await pair(page,[1,2,3]);
  await leave(page);
  await launch(page,'match',{blind:true});
  for (const name of ['特别周','无声铃鹿','东海帝王']) {
    const input = page.locator('.id-search input:enabled');
    await input.fill(name);
    await page.locator('.id-results button').first().click();
  }
  const match = await answer(page,()=>page.locator('.id-submit').click());
  assert.equal(new Set(match.answers).size,3);
  await leave(page);
  await page.close();
}

async function race(browser,blind=false) {
  const host = await open(browser);
  const guest = await open(browser,screens[2],'dark');
  for (const page of [host,guest]) await click(page,'联机');
  await select(host,blind?'eyes':'match');
  if (blind) await click(host,'盲选');
  await click(host,'私人（凭码加入）');
  const created = response(host,'rooms/create');
  await click(host,'创建冲线赛房间');
  async function nickname(page,name) {
    await page.locator('input[aria-label="游客昵称"]').fill(name);
    await click(page,'保存');
  }
  await nickname(host,'测试甲');
  const {code} = await (await created).json();
  await guest.locator('.bg-join-bar input').fill(code);
  await guest.locator('.bg-join-bar .bg-btn-primary').click();
  await nickname(guest,'测试乙');
  await click(guest,'准备就绪');
  await click(host,'出闸开跑');
  for (let round=1;round<=10;round++) {
    for (const page of [host,guest]) {
      const field = page.locator('.bg-blind input:enabled');
      if (blind) {
        await field.fill('天');
        await page.locator('.bg-blind-opt').first().waitFor();
        await page.waitForTimeout(300);
        assert.equal(await page.locator('.bg-phases,#listen-line').count(),0);
      } else await pair(page,page===host?[0,1,2]:[2,1,0]);
      if (round===1) await fit(page,'.race-summary,.id-candidates,.id-submit,.race-board,.bg-blind input');
      // SSE can confirm this seat before the short-lived HTTP acknowledgement arrives.
      const press = page.waitForRequest(r=>r.url().includes('rooms/action') && r.postDataJSON()?.action==='submit');
      if (blind) await field.press('Enter');
      else await page.locator('.id-submit').click();
      const sent = (await press).postDataJSON();
      assert.equal(new Set(sent.answers).size,blind?1:3);
      assert.equal(sent.roundNonce,round);
      if (page===host) {
        if (blind) {
          await field.waitFor({state:'hidden'});
          assert.equal(await page.locator('.identify-layer').count(),1);
        }
        assert.equal(await page.locator('.identify-verdict').count(),0);
      }
    }
    await Promise.all([host,guest].map(async page=>{
      await page.locator('.identify-verdict').waitFor();
      if (!blind) assert.equal(await page.locator('.id-letters strong').count(),3);
    }));
    console.log('room round',round);
  }
  const titles = [];
  for (const page of [host,guest]) {
    await page.locator('.bg-review-row').first().waitFor();
    titles.push(await page.locator('.bg-review-row .bg-rv-title').allTextContents());
    await page.locator('.bg-review-row').first().click();
    await page.locator(blind?'.bg-modal .game-portrait__original':'.bg-modal .id-match-footer').waitFor();
    if (!blind) assert.equal(await page.locator('.bg-modal .id-letters strong').count(),3);
    await click(page,'关闭详情');
    await page.close();
  }
  assert.equal(titles[0].length,10);
  assert.deepEqual(titles[0],titles[1]);
}

async function blindRace(browser) {
  await race(browser,true);
}

async function blind(browser) {
  const page = await open(browser,screens[0]);
  const {pools,umaRoster} = await page.evaluate(()=>fetch('/api/battle/identify/bootstrap').then(r=>r.json()));
  for (const type of ['shoes','ornament']) {
    const allowed = new Set(pools['identify-'+type].answers.map(r=>r.id));
    const outside = umaRoster.find(c=>c.zh && !allowed.has(c.id));
    const inside = umaRoster.find(c=>c.zh && allowed.has(c.id));
    assert.ok(outside && inside);
    await launch(page,type,{blind:true,seconds:5});
    const input = page.locator('.bg-blind-input:enabled');
    await input.fill(outside.zh);
    await page.locator('.blind-none').waitFor();
    await input.fill(inside.zh);
    await page.locator('.bg-blind-opt').first().waitFor();
    assert.match(await page.locator('.bg-blind-opt').first().innerText(),new RegExp(inside.zh));
    assert.equal(await page.locator('.bg-phases,#listen-line').count(),0);
    if (type==='shoes') {
      const clock = page.locator('.identify-clock');
      const values = [];
      while (await clock.count()) {
        const value = await clock.evaluateAll(els=>els[0]?.textContent);
        if (value) values.push(parseFloat(value));
        await page.waitForTimeout(150);
        assert.ok(values.length < 45);
      }
      assert.ok(values.length>4 && values.every((n,i)=>n<=5 && (!i || n<=values[i-1])));
      await next(page).waitFor();
    } else await answer(page,()=>input.press('Enter'));
    await leave(page);
  }
  const q = await launch(page,'reverse',{blind:true});
  await page.evaluate(()=>{
    window.leaked = false;
    new MutationObserver(records=>{
      for (const rec of records) for (const el of [...rec.addedNodes,rec.target]) {
        if (/line-\d+/.test(el.textContent)) window.leaked = true;
      }
    }).observe(document.querySelector('.bg-viewport'),{childList:true,subtree:true,characterData:true});
  });
  const input = page.locator('.bg-blind-input');
  await input.fill(q.clue.bank[0].zh || q.clue.bank[0].ja);
  await page.locator('.bg-blind-opt').first().waitFor();
  await page.waitForTimeout(300);
  const r = await answer(page,()=>input.press('Enter'));
  assert.equal(r.answers[0],q.clue.bank[0].id);
  assert.equal(await page.evaluate(()=>window.leaked),false);
  assert.doesNotMatch(await page.locator('body').innerText(),/line-\d+/);
  await leave(page);
  await page.close();
}

async function halls(browser) {
  for (const path of ['/zh-Hans/games','/src/battle/client/hall.html','/zh-Hans/games/preview']) {
    const page = await open(browser,screens[0],'light',path);
    const cards = page.locator('.arcade-game');
    const ids = await cards.evaluateAll(rows=>rows.map(row=>row.dataset.game));
    if (path.endsWith('/preview')) assert.deepEqual(ids.slice(0,2),['battle','identify']);
    else assert.deepEqual(ids,['battle']);
    assert.equal(await page.locator('.arcade-shelf img[src*=".png"]').count(),0);
    const bg = await page.locator('.tracen-hall').evaluate(el=>getComputedStyle(el).backgroundImage);
    assert.ok(bg.includes('hall-lanes') && !/purple|violet|rgb\(1[2-6]\d, [4-9]\d, 2\d\d\)/.test(bg));
    for (const [width,height] of screens) {
      await page.setViewportSize({width,height});
      await fit(page,'.arcade-game,.arcade-game nav a,.games-install',false);
    }
    await page.close();
  }
}

async function listening(browser) {
  const page = await open(browser,screens[0],'light',music);
  assert.match(await page.title(),/托雷纳听音挑战/);
  assert.equal(await page.locator('.bg-beat-mark.beat-symbol').count(),1);
  assert.equal(await page.locator('html.is-identify,.identify-picker').count(),0);
  assert.deepEqual(await page.locator('.bg-set-row').last().locator('button').allTextContents(),['10秒','5秒','2秒','不计时']);
  for (const [width,height] of screens) {
    await page.setViewportSize({width,height});
    await fit(page,'.bg-console-card,.bg-launch-cta');
  }
  await click(page,'排行');
  await page.locator('.bg-rank-panel').waitFor();
  await page.locator('.league-wait').waitFor({state:'hidden'});
  await click(page,'单人');
  await page.locator('.bg-launch-cta').click();
  const choice = page.locator('.bg-choice:enabled').first();
  await choice.waitFor();
  await fit(page,'.bg-deck-listen,.bg-choices');
  await answer(page,()=>choice.click());
  await leave(page);
  await page.close();
}

(async () => {
  const apple = process.argv.includes('--webkit');
  const browser = await (apple ? webkit : chromium).launch(apple ? {} : {
    channel:process.env.BROWSER_CHANNEL || 'chrome', args:['--mute-audio','--enable-unsafe-swiftshader'],
  });
  try {
    for (const test of [layout,race,blindRace,solo,visual,letters,blind,halls,listening]) {
      if (process.env.BATTLE_CASE && !process.env.BATTLE_CASE.split(',').includes(test.name)) continue;
      await test(browser);
      assert.deepEqual(errors,[]);
      console.log(test.name,'passed');
    }
  } catch (error) {
    for (const page of browser.contexts().flatMap(c=>c.pages())) {
      console.error(page.url().split('?')[0],(await page.locator('body').innerText()).slice(0,220));
    }
    if (errors.length) console.error(errors.slice(0,5));
    throw error;
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
