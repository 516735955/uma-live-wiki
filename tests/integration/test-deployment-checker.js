'use strict';
const assert = require('assert');
const http = require('http');
const zlib = require('zlib');
const {execFile} = require('child_process');
const path = require('path');

async function main() {
  const commit = 'a'.repeat(40), asset = '/assets/0123456789abcdef.js';
  const html = '<div id="app"></div><meta name="uma-release" content="' + commit + '"><script src="' + asset + '"></script>';
  const battleAssets = {
    '/src/battle/client/boot.js': '/assets/0123456789abcde1.js',
    '/src/battle/client/battle.css': '/assets/0123456789abcde2.css',
    '/media/battle/mark.svg': '/assets/0123456789abcde3.svg',
  };
  const battleHtml = '<link rel="manifest" href="/src/battle/client/manifest.webmanifest">' +
    '<div id="battle-app"></div><meta name="uma-release" content="' + commit + '">' +
    Object.values(battleAssets).map(asset => '<link href="' + asset + '">').join('');
  const models = ['c1', 'c2'].map(characterId => ({ characterId, assetUrl: '/api/battle/model?id=' + characterId }));
  let mode = '', sockets = new Set(), reused = false, warmups = 0;
  const server = http.createServer((req, res) => {
    if (sockets.has(req.socket)) reused = true;
    sockets.add(req.socket);
    const url = req.url;
    res.setHeader('Cache-Control', url.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache');
    if (url === '/?hero=daring-tact') { res.writeHead(302, {Location:'/zh-Hans/?hero=daring-tact'}); return res.end(); }
    if (url === '/zh-Hans/' && mode === 'wrong-home') return res.end('<link rel="manifest" href="/src/battle/client/hall.webmanifest">' + html);
    if (url.includes('__deployment_missing')) { res.writeHead(404); return res.end(); }
    if (url.startsWith('/assets/')) { res.setHeader('Content-Type','application/octet-stream'); if (mode === 'missing' && url === asset) res.statusCode = 404; return res.end('fixture'); }
    if (['/zh-Hans/music/battle', '/battle'].includes(url)) {
      const model = models[Number(url === '/battle')];
      const entry = { companionCharacterId: model.characterId, modelUrl: mode === 'wrong-model' ? '/missing' : model.assetUrl };
      const shell = mode === 'wrong-shell' && url === '/battle' ? battleHtml + '<aside></aside>' : battleHtml;
      res.setHeader('Cache-Control', 'private, no-store');
      return res.end(shell + '<script id="uma-battle-entry" type="application/json">' + JSON.stringify(entry) + '</script>');
    }
    let data;
    if (url === '/api/release?warmup=done') warmups++;
    if (url === '/api/release' || url === '/api/release?warmup=done') data = {commit: mode === 'version' ? 'b'.repeat(40) : commit};
    else if (url === '/api/battle/bootstrap?shape=compact&deferVoice=1') data = { models };
    else if (url === '/release.json') data = {commit, assets:{'/src/web/bundle.css':asset, '/src/web/app.js':asset, '/src/web/vendor/vue.global.prod.js':asset, ...battleAssets}};
    else if (url === '/api/home-summary') data = {stats:{songs:1}};
    else if (url.startsWith('/api/catalog/anime?')) data = {units:[]};
    else if (url.startsWith('/api/catalog/')) data = {build_id:'one',items:[{}]};
    else if (url === '/src/battle/client/manifest.webmanifest') {
      res.setHeader('Content-Type', 'application/manifest+json');
      data = {name:'托雷纳听音挑战', start_url:'/zh-Hans/music/battle', display:'standalone'};
    }
    else if (url === '/src/battle/client/hall.html') {
      return res.end('<link rel="manifest" href="/src/battle/client/hall.webmanifest">');
    }
    else if (url === '/src/battle/client/hall.webmanifest') {
      res.setHeader('Content-Type', 'application/manifest+json');
      data = {name:'特雷森游戏大厅', start_url:mode === 'wrong-hall' ? '/zh-Hans/' : '/src/battle/client/hall.html', display:'standalone'};
    }
    else if (url === '/api/news-index') {
      data = {generated_at:new Date().toISOString(), information_list:[{}]};
      res.setHeader('Cache-Control','public, max-age=60');
      res.setHeader('Content-Encoding','gzip');
      return res.end(zlib.gzipSync(JSON.stringify(data)));
    }
    else if (url === '/api/news-index?page=1&page_size=20') data = {page:1,page_size:20,total:1,information_list:[{}]};
    res.end(data ? JSON.stringify(data) : html);
  });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  try {
    for (mode of ['', 'version', 'missing', 'wrong-model', 'wrong-shell', 'wrong-hall', 'wrong-home']) {
      sockets = new Set(); reused = false; warmups = 0;
      const result = await new Promise(resolve => execFile(process.execPath,
        [path.join(__dirname,'../../deploy/release/check-deployment.js'), 'http://127.0.0.1:' + server.address().port, commit],
        (error, stdout, stderr) => resolve({error,stdout,stderr})));
      assert.strictEqual(!!result.error, !!mode, result.stderr);
      assert(!reused, 'checks must use fresh connections across nginx reloads');
      assert(sockets.size > 10, 'full checker executed');
      assert.strictEqual(warmups, mode ? 0 : 1, 'only successful checks finish standby warmup');
    }
  } finally { await new Promise(resolve => server.close(resolve)); }
  console.log('fresh deployment connections preserve version and asset failures');
}
main().catch(error => {console.error(error);process.exitCode=1;});
