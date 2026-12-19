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
  check(result.status === 200, 'Data API unavailable', pathname + ' HTTP ' + result.status);
  try {
    const payload = JSON.parse(result.body);
    check(validate(payload), 'Data API payload incomplete', pathname);
  } catch (error) {
    check(false, 'Data API response is not JSON', pathname);
  }
}

async function main() {
  const root = await request('/?hero=daring-tact');
  const homeLocation = header(root, 'location');
  check([301, 302, 307, 308].includes(root.status) &&
    [ '/zh-Hans/?hero=daring-tact', new URL('/zh-Hans/?hero=daring-tact', base).href ].includes(homeLocation),
    'Root URL did not redirect to home', 'HTTP ' + root.status + ' ' + header(root, 'location'));
  const home = await request('/zh-Hans/');
  check(home.status === 200 && /id=["']app["']/.test(home.body), 'Home page unavailable', 'HTTP ' + home.status);

  const page = await request('/zh-Hans/news');
  check(page.status === 200, 'News page unavailable', 'HTTP ' + page.status);
  check(/no-cache|no-store/.test(header(page, 'cache-control')), 'HTML lacks revalidation cache policy', header(page, 'cache-control') || 'No Cache-Control');

  const running = await request('/api/release');
  const manifestResult = await request('/release.json');
  const manifest = JSON.parse(manifestResult.body);
  const commit = JSON.parse(running.body).commit;
  check(running.status === 200 && /^[a-f0-9]{40}$/.test(commit), 'Running release version missing');
  check(commit === manifest.commit && (!expectedCommit || commit === expectedCommit), 'Running version differs from release package', commit + ' / ' + manifest.commit + ' / ' + expectedCommit);
  check(page.body.includes('name="uma-release" content="' + commit + '"'), 'HTML and service versions differ');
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
      'Game entry character and stage model do not match', route);
    check(result.status === 200 && /id="battle-app"/.test(result.body) && result.body.replace(entryScript, '') === sharedDocument &&
      result.body.includes('name="uma-release" content="' + commit + '"'), 'Listening challenge standalone entry is not published', route);
    check(/no-cache|no-store/.test(header(result, 'cache-control')), 'Standalone entry lacks revalidation cache policy', route);
  });
  for (const path of ['/src/battle/client/boot.js', '/src/battle/client/battle.css', '/media/battle/mark.svg']) {
    const url = manifest.assets[path];
    check(url && battlePages[0].body.includes(url) && !page.body.includes(url), 'Game assets are not independently versioned', path);
  }
  const pwaPath = '/src/battle/client/manifest.webmanifest';
  const pwa = await request(pwaPath);
  check(pwa.status === 200 && /^application\/manifest\+json/.test(header(pwa, 'content-type')) &&
    /no-cache|no-store/.test(header(pwa, 'cache-control')), 'Game manifest content type or cache policy is invalid', pwaPath);
  try {
    const { name, start_url: startUrl, display } = JSON.parse(pwa.body);
    check(name === '托雷纳听音挑战' && startUrl === battlePaths[0] && display === 'standalone', 'Game manifest content is invalid', pwaPath);
  } catch {
    check(false, 'Game manifest response is not JSON', pwaPath);
  }
  const sitePwaPath = '/src/web/manifest.webmanifest';
  const sitePwa = await request(sitePwaPath);
  check(sitePwa.status === 200 && /^application\/manifest\+json/.test(header(sitePwa, 'content-type')) &&
    /no-cache|no-store/.test(header(sitePwa, 'cache-control')), 'Site manifest content type or cache policy is invalid', sitePwaPath);
  try {
    const siteManifest = JSON.parse(sitePwa.body);
    const iconSizes = (siteManifest.icons || []).map(icon => icon.sizes);
    check(siteManifest.name === '赛马娘演出综合站' && siteManifest.short_name &&
      siteManifest.start_url === '/zh-Hans/' && siteManifest.scope === '/' && siteManifest.display === 'standalone' &&
      iconSizes.includes('192x192') && iconSizes.includes('512x512') &&
      home.body.includes('rel="manifest" href="' + sitePwaPath + '"'), 'Site manifest is incomplete', sitePwaPath);
  } catch {
    check(false, 'Site manifest response is not JSON', sitePwaPath);
  }
  const assetMatches = Array.from(page.body.matchAll(/(?:href|src)=["'](\/assets\/[a-f0-9]{16}\.(?:css|js))["']/g));
  const assets = Array.from(new Set(assetMatches.map((match) => match[1])));
  const stylesheet = manifest.assets['/src/web/bundle.css'] || manifest.assets['/src/web/frontend/styles/foundation.css'];
  check(assets.includes(stylesheet), 'Page is missing a versioned asset', 'entry stylesheet');
  const required = ['app.js', 'vendor/vue.global.prod.js'];
  required.forEach((name) => check(assets.includes(manifest.assets['/src/web/' + name]), 'Page is missing a versioned asset', name));
  Object.values(manifest.assets).forEach((asset) => { if (!assets.includes(asset)) assets.push(asset); });

  const checkAsset = async asset => {
    const result = await request(asset);
    const cacheControl = header(result, 'cache-control');
    check(result.status === 200, 'Static asset unavailable', asset + ' HTTP ' + result.status);
    check(!/text\/html/.test(header(result, 'content-type')), 'Static asset incorrectly returned HTML', asset);
    if (/\.(?:js|css)$/.test(asset) && Buffer.byteLength(result.body) >= 1024)
      check(header(result, 'content-encoding') === 'gzip', 'Static asset is not gzip encoded', asset);
    check(/max-age=31536000/.test(cacheControl) && /immutable/.test(cacheControl), 'Versioned asset lacks long-term caching', asset + ' ' + (cacheControl || 'No Cache-Control'));
  };
  for (let index = 0; index < assets.length; index += 6) {
    await Promise.all(assets.slice(index, index + 6).map(checkAsset));
  }

  const missingAsset = await request('/__deployment_missing__.js');
  check(missingAsset.status === 404, 'Missing static asset did not return 404', 'HTTP ' + missingAsset.status);
  for (const route of ['/__deployment_missing_page__', '/zh-Hans/__deployment_missing_page__',
    '/zh-Hans/database/horses/__deployment_missing_horse__']) {
    const missingPage = await request(route);
    check(missingPage.status === 404, 'Missing page did not return 404', route + ' HTTP ' + missingPage.status);
  }
  for (const route of ['/zh-Hans/music/songs', '/zh-Hans/database/characters']) {
    const result = await request(route);
    check(result.status === 200 && result.body === page.body, 'Direct link did not return the current page shell', route + ' HTTP ' + result.status);
  }
  for (const route of ['/zh-Hans/music/albums', '/zh-Hans/music/albums/', '/zh-Hans/music/albums/?sort=newest']) {
    const albumPage = await request(route);
    check(albumPage.status === 200 && albumPage.body.includes('name="uma-release" content="' + commit + '"') &&
      /id=["']app["']/.test(albumPage.body) && albumPage.body.includes(stylesheet) &&
      albumPage.body.includes(manifest.assets['/src/web/app.js']),
      'Album direct link did not return the current page shell', route + ' HTTP ' + albumPage.status);
    if (!page.body.includes('<!-- album directory bootstrap -->')) continue;
    const embedded = /<script type="application\/json" id="uma-album-entry">(.*?)<\/script>/s.exec(albumPage.body);
    try {
      const albums = JSON.parse(embedded?.[1] || 'null');
      check(albums?.page === 1 && albums.items?.length > 0 &&
        albumPage.body.includes('data-album-entry'), 'Album first paint is missing directly displayable catalog data', route);
    } catch (_) {
      check(false, 'Album first-paint catalog data is invalid', route);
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
      .filter(unit => unit.status === 'released' && /^\/media\/anime\/stills\/.+\.webp$/.test(unit.cover))
      .sort((a, b) => String(b.release_date).localeCompare(String(a.release_date)))[0];
    if (recentStill) {
      const still = await request(recentStill.cover);
      check(still.status === 200 && header(still, 'content-type').startsWith('image/'),
        'Anime still unavailable', recentStill.cover + ' HTTP ' + still.status);
    }
  } else {
    check(false, 'Anime catalog API unavailable', 'HTTP ' + anime.status);
  }

  const news = await request('/api/news-index');
  check(news.status === 200, 'News API unavailable', 'HTTP ' + news.status);
  check(header(news, 'content-encoding') === 'gzip', 'News API is not gzip encoded', header(news, 'content-encoding') || 'No Content-Encoding');
  check(/max-age=\d+/.test(header(news, 'cache-control')), 'News API lacks a short cache', header(news, 'cache-control') || 'No Cache-Control');
  const swr = /stale-while-revalidate=(\d+)/.exec(header(news, 'cache-control'));
  check(!swr || Number(swr[1]) <= 900, 'News API stale window is too long', (swr && swr[0]) || '');
  try {
    const payload = JSON.parse(news.body);
    const generatedAt = Date.parse(payload.generated_at || '');
    const ageMin = generatedAt ? Math.round((Date.now() - generatedAt) / 60000) : -1;
    check(ageMin >= 0 && ageMin <= 120, 'News data is stale',
      (payload.generated_at || 'No generated_at') + ' (' + (ageMin >= 0 ? ageMin + ' minutes ago' : 'unparseable') + ')');
    check(Array.isArray(payload.information_list) && payload.information_list.length > 0, 'News list is empty');
  } catch (error) {
    check(false, 'News API response is not JSON', error.message);
  }
  await checkJson('/api/news-index?page=1&page_size=20', payload =>
    payload.page === 1 && payload.page_size === 20 &&
    Array.isArray(payload.information_list) && payload.information_list.length > 0 &&
    payload.information_list.length <= 20 && payload.total >= payload.information_list.length);

  if (findings.length) {
    console.error('Deployment check failed:');
    findings.forEach((item) => console.error('- ' + item));
    process.exitCode = 1;
    return;
  }

  console.log('Deployment check passed: commit ' + commit + '; HTML, service, and release package agree; root URL, direct pages, catalog APIs, ' + assets.length + ' versioned assets, and news snapshot are healthy.');
}

main().catch((error) => {
  console.error('Deployment check failed: ' + error.message);
  process.exitCode = 1;
});
