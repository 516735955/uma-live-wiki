#!/usr/bin/env node
'use strict';

const http = require('http');
const https = require('https');
const zlib = require('zlib');

const base = new URL(process.argv[2] || 'http://127.0.0.1:8080');
const expectedCommit = process.argv[3] || '';
const findings = [];

function request(pathname) {
  const url = new URL(pathname, base);
  const client = url.protocol === 'https:' ? https : http;
  return new Promise((resolve, reject) => {
    const req = client.get(url, {
      // Each check gets a fresh connection across nginx's graceful worker reload.
      agent: false,
      headers: {
        'Accept-Encoding': 'gzip',
        'User-Agent': 'uma-live-deployment-check/1.0'
      }
    }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('error', reject);
      res.on('aborted', () => reject(new Error('response aborted')));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        let body = raw;
        if (res.headers['content-encoding'] === 'gzip') {
          try { body = zlib.gunzipSync(raw); } catch (error) { return reject(error); }
        }
        resolve({
          url: url.toString(),
          status: res.statusCode || 0,
          headers: res.headers,
          body: body.toString('utf8'),
          bytes: raw.length
        });
      });
    });
    req.setTimeout(15000, () => req.destroy(new Error('request timed out')));
    const deadline = setTimeout(() => req.destroy(new Error('request deadline')), 20000);
    req.on('close', () => clearTimeout(deadline));
    req.on('error', reject);
  });
}

function check(condition, label, detail) {
  if (!condition) findings.push(label + (detail ? ': ' + detail : ''));
}

function header(result, name) {
  return String(result.headers[name.toLowerCase()] || '');
}

async function checkJson(pathname, validate) {
  const result = await request(pathname);
  check(result.status === 200, '数据接口不可用', pathname + ' HTTP ' + result.status);
  try {
    const payload = JSON.parse(result.body);
    check(validate(payload), '数据接口内容不完整', pathname);
  } catch (error) {
    check(false, '数据接口响应不是 JSON', pathname);
  }
}

async function main() {
  const root = await request('/?hero=daring-tact');
  const homeLocation = header(root, 'location');
  check([301, 302, 307, 308].includes(root.status) &&
    [ '/zh-Hans/?hero=daring-tact', new URL('/zh-Hans/?hero=daring-tact', base).href ].includes(homeLocation),
    '根地址未跳转到首页', 'HTTP ' + root.status + ' ' + header(root, 'location'));
  const home = await request('/zh-Hans/');
  check(home.status === 200 && /id=["']app["']/.test(home.body), '首页不可用', 'HTTP ' + home.status);

  const page = await request('/zh-Hans/news');
  check(page.status === 200, '新闻页不可用', 'HTTP ' + page.status);
  check(/no-cache|no-store/.test(header(page, 'cache-control')), 'HTML 缺少即时校验缓存策略', header(page, 'cache-control') || '无 Cache-Control');

  const running = await request('/api/release');
  const manifestResult = await request('/release.json');
  const manifest = JSON.parse(manifestResult.body);
  const commit = JSON.parse(running.body).commit;
  check(running.status === 200 && /^[a-f0-9]{40}$/.test(commit), '缺少运行版本');
  check(commit === manifest.commit && (!expectedCommit || commit === expectedCommit), '运行版本与发布包不一致', commit + ' / ' + manifest.commit + ' / ' + expectedCommit);
  check(page.body.includes('name="uma-release" content="' + commit + '"'), 'HTML 与服务版本不一致');
  const battlePaths = ['/zh-Hans/music/battle', '/battle'];
  const [battlePages, battleBootstrap] = await Promise.all([
    Promise.all(battlePaths.map(request)), request('/api/battle/bootstrap?shape=compact&deferVoice=1')
  ]);
  const models = JSON.parse(battleBootstrap.body).models;
  const entryScript = /<script id="uma-battle-entry" type="application\/json">([^<]*)<\/script>/;
  const sharedDocument = battlePages[0].body.replace(entryScript, '');
  battlePages.forEach((result, index) => {
    const route = battlePaths[index];
    const entry = JSON.parse(result.body.match(entryScript)?.[1] || 'null');
    check(entry && models.some(model => model.characterId === entry.companionCharacterId && model.assetUrl === entry.modelUrl),
      '游戏入口角色与舞台模型不匹配', route);
    check(result.status === 200 && /id="battle-app"/.test(result.body) && result.body.replace(entryScript, '') === sharedDocument &&
      result.body.includes('name="uma-release" content="' + commit + '"'), '托雷纳听音挑战独立入口未发布', route);
    check(/no-cache|no-store/.test(header(result, 'cache-control')), '独立入口缺少即时校验缓存策略', route);
  });
  for (const path of ['/uma_tools/battle/boot.js', '/uma_tools/battle/battle.css', '/uma_tools/img/battle/mark.svg']) {
    const url = manifest.assets[path];
    check(url && battlePages[0].body.includes(url) && !page.body.includes(url), '游戏资源未独立版本化', path);
  }
  const pwaPath = '/uma_tools/battle/manifest.webmanifest';
  const pwa = await request(pwaPath);
  check(pwa.status === 200 && /^application\/manifest\+json/.test(header(pwa, 'content-type')) &&
    /no-cache|no-store/.test(header(pwa, 'cache-control')), '游戏清单的内容类型或缓存策略有误', pwaPath);
  try {
    const { name, start_url: startUrl, display } = JSON.parse(pwa.body);
    check(name === '托雷纳听音挑战' && startUrl === battlePaths[0] && display === 'standalone', '游戏清单内容有误', pwaPath);
  } catch {
    check(false, '游戏清单响应不是 JSON', pwaPath);
  }
  const assetMatches = Array.from(page.body.matchAll(/(?:href|src)=["'](\/assets\/[a-f0-9]{16}\.(?:css|js))["']/g));
  const assets = Array.from(new Set(assetMatches.map((match) => match[1])));
  const stylesheet = manifest.assets['/uma_tools/bundle.css'] || manifest.assets['/uma_tools/frontend/styles/foundation.css'];
  check(assets.includes(stylesheet), '页面缺少版本化资源', 'entry stylesheet');
  const required = ['app.js', 'vendor/vue.global.prod.js'];
  required.forEach((name) => check(assets.includes(manifest.assets['/uma_tools/' + name]), '页面缺少版本化资源', name));
  Object.values(manifest.assets).forEach((asset) => { if (!assets.includes(asset)) assets.push(asset); });

  const checkAsset = async asset => {
    const result = await request(asset);
    const cacheControl = header(result, 'cache-control');
    check(result.status === 200, '静态资源不可用', asset + ' HTTP ' + result.status);
    check(!/text\/html/.test(header(result, 'content-type')), '静态资源错误返回页面 HTML', asset);
    if (/\.(?:js|css)$/.test(asset) && Buffer.byteLength(result.body) >= 1024)
      check(header(result, 'content-encoding') === 'gzip', '静态资源未 gzip', asset);
    check(/max-age=31536000/.test(cacheControl) && /immutable/.test(cacheControl), '版本化资源未长期缓存', asset + ' ' + (cacheControl || '无 Cache-Control'));
  };
  for (let index = 0; index < assets.length; index += 6) {
    await Promise.all(assets.slice(index, index + 6).map(checkAsset));
  }

  const missingAsset = await request('/__deployment_missing__.js');
  check(missingAsset.status === 404, '不存在的静态资源未返回 404', 'HTTP ' + missingAsset.status);
  for (const route of ['/__deployment_missing_page__', '/zh-Hans/__deployment_missing_page__',
    '/zh-Hans/database/horses/__deployment_missing_horse__']) {
    const missingPage = await request(route);
    check(missingPage.status === 404, '不存在的页面未返回 404', route + ' HTTP ' + missingPage.status);
  }
  for (const route of ['/zh-Hans/music/songs', '/zh-Hans/database/characters']) {
    const result = await request(route);
    check(result.status === 200 && result.body === page.body, '直链未返回当前页面入口', route + ' HTTP ' + result.status);
  }
  for (const route of ['/zh-Hans/music/albums', '/zh-Hans/music/albums/', '/zh-Hans/music/albums/?sort=newest']) {
    const albumPage = await request(route);
    check(albumPage.status === 200 && albumPage.body.includes('name="uma-release" content="' + commit + '"') &&
      /id=["']app["']/.test(albumPage.body) && albumPage.body.includes(stylesheet) &&
      albumPage.body.includes(manifest.assets['/uma_tools/app.js']),
      '专辑直链未返回当前页面入口', route + ' HTTP ' + albumPage.status);
    if (!page.body.includes('<!-- album directory bootstrap -->')) continue;
    const embedded = /<script type="application\/json" id="uma-album-entry">(.*?)<\/script>/s.exec(albumPage.body);
    try {
      const albums = JSON.parse(embedded?.[1] || 'null');
      check(albums?.page === 1 && albums.items?.length > 0 &&
        albumPage.body.includes('data-album-entry'), '专辑首屏缺少可直接显示的目录数据', route);
    } catch (_) {
      check(false, '专辑首屏目录数据格式无效', route);
    }
  }
  await checkJson('/api/home-summary', (payload) => payload.stats && payload.stats.songs > 0);
  for (const domain of ['events', 'songs', 'albums', 'creators']) {
    await checkJson('/api/catalog/' + domain + '?page_size=1',
      (payload) => payload.build_id && Array.isArray(payload.items) && payload.items.length > 0);
  }
  const anime = await request('/api/catalog/anime?scope=index');
  if (anime.status === 200) {
    const recentStill = JSON.parse(anime.body).units
      .filter(unit => unit.status === 'released' && /^\/uma_tools\/img\/anime\/stills\/.+\.webp$/.test(unit.cover))
      .sort((a, b) => String(b.release_date).localeCompare(String(a.release_date)))[0];
    if (recentStill) {
      const still = await request(recentStill.cover);
      check(still.status === 200 && header(still, 'content-type').startsWith('image/'),
        '动画剧照不可用', recentStill.cover + ' HTTP ' + still.status);
    }
  } else {
    check(false, '动画目录 API 不可用', 'HTTP ' + anime.status);
  }

  const news = await request('/api/news-index');
  check(news.status === 200, '新闻 API 不可用', 'HTTP ' + news.status);
  check(header(news, 'content-encoding') === 'gzip', '新闻 API 未 gzip', header(news, 'content-encoding') || '无 Content-Encoding');
  check(/max-age=\d+/.test(header(news, 'cache-control')), '新闻 API 缺少短缓存', header(news, 'cache-control') || '无 Cache-Control');
  const swr = /stale-while-revalidate=(\d+)/.exec(header(news, 'cache-control'));
  check(!swr || Number(swr[1]) <= 900, '新闻 API 陈旧窗过长（浏览器可缓存过期新闻）', (swr && swr[0]) || '');
  try {
    const payload = JSON.parse(news.body);
    const generatedAt = Date.parse(payload.generated_at || '');
    const ageMin = generatedAt ? Math.round((Date.now() - generatedAt) / 60000) : -1;
    check(ageMin >= 0 && ageMin <= 120, '新闻数据过期',
      (payload.generated_at || '无 generated_at') + '（' + (ageMin >= 0 ? ageMin + ' 分钟前' : '无法解析') + '）');
    check(Array.isArray(payload.information_list) && payload.information_list.length > 0, '新闻列表为空');
  } catch (error) {
    check(false, '新闻 API 响应不是 JSON', error.message);
  }
  await checkJson('/api/news-index?page=1&page_size=20', payload =>
    payload.page === 1 && payload.page_size === 20 &&
    Array.isArray(payload.information_list) && payload.information_list.length > 0 &&
    payload.information_list.length <= 20 && payload.total >= payload.information_list.length);

  if (findings.length) {
    console.error('部署检查失败：');
    findings.forEach((item) => console.error('- ' + item));
    process.exitCode = 1;
    return;
  }

  console.log('部署检查通过：提交 ' + commit + '，HTML/服务/发布包一致；根地址、页面直链、目录 API、' + assets.length + ' 个版本化资源和新闻快照正常。');
}

main().catch((error) => {
  console.error('部署检查失败：' + error.message);
  process.exitCode = 1;
});
