'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { prepareRelease } = require('../../deploy/release/prepare-release');
const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-release-test-'));
try {
  const root = path.join(temporary, 'source');
  fs.mkdirSync(path.join(root, 'src/web'), { recursive: true });
  const html = '<head><link rel="stylesheet" href="/src/web/base.css"><link rel="stylesheet" href="/src/web/detail.css"><script src="/src/web/app.js"></script><script type="module" src="/src/web/image-viewer.js"></script></head>';
  fs.writeFileSync(path.join(root, 'src/web/base.css'), '.card{color:red}');
  fs.writeFileSync(path.join(root, 'src/web/detail.css'), '.card{color:blue}');
  fs.writeFileSync(path.join(root, 'src/web/index.html'), html);
  fs.writeFileSync(path.join(root, 'src/web/app.js'), 'import { value } from "/src/web/shared.js"; globalThis.startupValue = value; load("/src/web/child.js"); load("/data/index.js");');
  fs.writeFileSync(path.join(root, 'src/web/shared.js'), 'export const value = 42;');
  fs.writeFileSync(path.join(root, 'src/web/child.js'), 'const value = 1;');
  fs.copyFileSync(path.join(__dirname, '../../src/web/image-viewer.js'), path.join(root, 'src/web/image-viewer.js'));
  const vendor = path.join(root, 'src/web/vendor/photoswipe/photoswipe.esm.min.js');
  fs.mkdirSync(path.dirname(vendor), { recursive: true });
  fs.writeFileSync(vendor, 'export default class PhotoSwipe {}');
  const battleDir = path.join(root, 'src/battle/client');
  fs.mkdirSync(battleDir, {recursive:true});
  const battleEntry = path.join(battleDir, 'index.html');
  const battleHtml = '<head><link rel="stylesheet" href="/src/battle/client/battle.css"><link rel="icon" href="/src/battle/client/icon.png"><link rel="manifest" href="/src/battle/client/manifest.webmanifest"><script type="module" src="/src/battle/client/boot.js"></script></head><main id="battle-app"></main>';
  fs.writeFileSync(battleEntry, battleHtml);
  fs.writeFileSync(path.join(battleDir, 'battle.css'), '.game{color:blue}');
  fs.writeFileSync(path.join(battleDir, 'boot.js'), 'import { game } from "./game.js"; globalThis.game = game;');
  fs.writeFileSync(path.join(battleDir, 'game.js'), 'export const game = 1;');
  const battleIcon = path.join(battleDir, 'icon.png');
  const iconBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  fs.writeFileSync(battleIcon, iconBytes);
  const commit = 'a'.repeat(40);
  const first = prepareRelease(root, commit);
  const publishedHtml = fs.readFileSync(path.join(root, 'src/web/index.html'), 'utf8');
  const publishedBattle = fs.readFileSync(battleEntry, 'utf8');
  assert(publishedBattle.includes('content="' + commit + '"'));
  assert(publishedBattle.includes('href="/src/battle/client/manifest.webmanifest"'));
  for (const file of ['boot.js', 'battle.css', 'icon.png']) {
    const url = first.assets['/src/battle/client/' + file];
    assert.match(url, /^\/assets\/[a-f0-9]{16}\.(js|css|png)$/);
    assert(publishedBattle.includes(url));
    assert(!publishedHtml.includes(url));
  }
  assert.deepEqual(fs.readFileSync(path.join(root, first.assets['/src/battle/client/icon.png'])), iconBytes);
  assert(fs.readFileSync(path.join(root, first.assets['/src/battle/client/boot.js']), 'utf8')
    .includes(first.assets['/src/battle/client/game.js']));
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(root, 'release.json'))).assets, first.assets);
  const styles = [...publishedHtml.matchAll(/rel="stylesheet" href="([^"]+)"/g)];
  assert.strictEqual(styles.length, 1, 'publication combines render-blocking styles into one request');
  assert.strictEqual(fs.readFileSync(path.join(root, styles[0][1]), 'utf8'), '.card{color:red}\n.card{color:blue}', 'the CSS cascade order survives publication');
  const firstApp = fs.readFileSync(path.join(root, first.assets['/src/web/app.js']), 'utf8');
  assert(!/\bfrom\s*["']/.test(firstApp), 'the startup static graph has no follow-up module requests');
  const context = { load() {} };
  require('vm').runInNewContext(firstApp, context);
  assert.strictEqual(context.startupValue, 42, 'bundling retains imported runtime behavior');
  assert(firstApp.includes(first.assets['/src/web/child.js']), 'lazy loader references its exact dependency');
  assert(firstApp.includes('/data/index.js'), 'mutable data is not bundled into immutable assets');
  const viewer = fs.readFileSync(path.join(root, first.assets['/src/web/image-viewer.js']), 'utf8');
  const sdk = first.assets['/src/web/vendor/photoswipe/photoswipe.esm.min.js'];
  assert(sdk && viewer.includes("import('" + sdk + "')"), 'the production viewer imports its published SDK resource');
  const oldChild = fs.readFileSync(path.join(root, first.assets['/src/web/child.js']), 'utf8');
  fs.writeFileSync(path.join(root, 'src/web/index.html'), html);
  fs.writeFileSync(path.join(root, 'src/web/child.js'), 'const value = 2;');
  fs.writeFileSync(vendor, 'export default class PhotoSwipe { version = 2; }');
  fs.writeFileSync(battleEntry, battleHtml);
  fs.writeFileSync(path.join(battleDir, 'game.js'), 'export const game = 2;');
  fs.writeFileSync(battleIcon, Buffer.concat([iconBytes, Buffer.from([0])]));
  const second = prepareRelease(root, 'b'.repeat(40));
  assert.notStrictEqual(first.assets['/src/web/app.js'], second.assets['/src/web/app.js'], 'changing a lazy dependency changes the parent asset address');
  assert.notStrictEqual(first.assets['/src/web/image-viewer.js'], second.assets['/src/web/image-viewer.js'], 'changing the SDK also versions its importing module');
  for (const file of ['boot.js', 'icon.png']) {
    assert.notEqual(first.assets['/src/battle/client/' + file], second.assets['/src/battle/client/' + file]);
  }
  assert.strictEqual(fs.readFileSync(path.join(root, first.assets['/src/web/child.js']), 'utf8'), oldChild, 'previous browser tabs can still read their original resource');
  assert(fs.readFileSync(path.join(root, 'src/web/index.html'), 'utf8').includes('content="' + 'b'.repeat(40) + '"'));
  console.log('release resource identity and previous-tab regressions passed');
} finally { fs.rmSync(temporary, { recursive: true, force: true }); }
