'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const os = require('os');
const { racingRuntimePath } = require('./data-sync');

function prepareRelease(root, commit, ancestors = [], compiler, modules = path.join(root, 'node_modules')) {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('A full Git commit is required');
  const racing = path.join(root, 'data/sources/racing');
  if (fs.existsSync(racing)) {
    for (const name of fs.readdirSync(racing)) {
      if (!racingRuntimePath('racing/' + name)) fs.rmSync(path.join(racing, name), { recursive: true, force: true });
    }
  }
  const entry = path.join(root, 'src/web/index.html');
  const battleEntry = path.join(root, 'src/battle/client/index.html');
  const assets = {};
  const visiting = new Set();
  const pattern = /\/src\/(?:web|shared|battle\/client)\/[\w./-]+\.(?:js|css)(?:\?v=[\w.-]+)?(?![\w./-])/g;
  const output = path.join(root, 'assets');
  fs.mkdirSync(output, { recursive: true });
  const rewrite = (text) => text.replace(pattern, (url) => build(url.split('?')[0])).replace(
    /\/media\/[\w./-]+\.(?:png|jpe?g|webp|avif|gif|svg|ico)(?:\?v=[\w.-]+)?/g,
    url => {
      const pathname = url.split('?')[0];
      const file = path.join(root, pathname.slice(1));
      if (!fs.existsSync(file)) return pathname;
      const version = crypto.createHash('sha1').update(fs.readFileSync(file)).digest('hex');
      return pathname + '?v=' + version;
    },
  );
  const resolveRelative = (text, fromUrl) => {
    const dir = path.posix.dirname(fromUrl);
    return text.replace(/(\b(?:from|import)\s*\(?\s*['"])(\.\.?\/[^'"]+\.js)(['"])/g, (_, pre, rel, suf) => {
      const resolved = path.posix.normalize(path.posix.join(dir, rel));
      return resolved.startsWith('/src/') ? pre + resolved + suf : pre + rel + suf;
    });
  };
  function publish(url, source) {
    const digest = crypto.createHash('sha256').update(source).digest('hex').slice(0, 16);
    const target = digest + path.extname(url);
    fs.writeFileSync(path.join(output, target), source);
    return assets[url] = '/assets/' + target;
  }
  function buildBattleImage(url) {
    const pathname = url.split('?')[0];
    return assets[pathname] || publish(pathname, fs.readFileSync(path.join(root, pathname.slice(1))));
  }
  function build(url) {
    if (assets[url]) return assets[url];
    if (visiting.has(url)) throw new Error('Circular asset dependency: ' + url);
    visiting.add(url);
    const file = path.join(root, url.slice(1));
    const source = fs.readFileSync(file, 'utf8');
    const normalized = file.endsWith('.js') ? resolveRelative(source, url) : source;
    const transformed = rewrite(normalized).replace(/(\/data\/[\w./-]+\.js)\?v=[\w.-]+/g, '$1');
    const target = publish(url, transformed);
    visiting.delete(url);
    return target;
  }
  let html = rewrite(fs.readFileSync(entry, 'utf8'));
  if (assets['/src/web/app.js']) {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'uma-entry-'));
    try {
      // Resolve the published static graph locally; route imports keep their
      // immutable public URLs and continue loading only when opened.
      for (const url of new Set(Object.values(assets))) {
        if (!url.endsWith('.js')) continue;
        const source = fs.readFileSync(path.join(root, url), 'utf8')
          .replace(/(\bfrom\s*["'])\/assets\//g, '$1./');
        fs.writeFileSync(path.join(temporary, path.basename(url)), source);
      }
      const previous = assets['/src/web/app.js'];
      const result = (compiler || require('../../node_modules/esbuild')).buildSync({
        entryPoints: [path.join(temporary, path.basename(previous))],
        bundle: true, external: ['/assets/*'], format: 'esm', platform: 'browser', target: 'es2020',
        minify: true, charset: 'utf8', write: false, logLevel: 'silent',
      });
      const source = result.outputFiles[0].text;
      const digest = crypto.createHash('sha256').update(source).digest('hex').slice(0, 16);
      assets['/src/web/app.js'] = '/assets/' + digest + '.js';
      fs.writeFileSync(path.join(root, assets['/src/web/app.js']), source);
      html = html.split(previous).join(assets['/src/web/app.js']);
    } finally { fs.rmSync(temporary, { recursive: true, force: true }); }
  }
  const styles = [...html.matchAll(/<link\s+rel="stylesheet"\s+href="(\/assets\/[^" ]+\.css)"\s*>/g)];
  if (styles.length > 1) {
    // Keep deferred page styles between their original neighbours in the cascade.
    let group = 0;
    html = html.replace(/(?:<link\s+rel="stylesheet"\s+href="\/assets\/[^" ]+\.css"\s*>\s*)+/g, block => {
      const css = [...block.matchAll(/href="([^"]+)"/g)]
        .map(match => fs.readFileSync(path.join(root, match[1]), 'utf8')).join('\n');
      const url = group++ === 0 ? '/src/web/bundle.css' : '/src/web/bundle-' + group + '.css';
      return '<link rel="stylesheet" href="' + publish(url, css) + '">\n';
    });
  }
  const critical = ['/src/web/app.js'];
  const preloads = critical.filter(url => assets[url]).map(url => '<link rel="modulepreload" href="' + assets[url] + '">').join('\n');
  html = html.replace('</head>', preloads + '\n<meta name="uma-release" content="' + commit + '">\n</head>');
  fs.writeFileSync(entry, html);
  if (fs.existsSync(battleEntry)) {
    const battleHtml = fs.readFileSync(battleEntry, 'utf8').replace(
      /\/(?:src\/battle\/client|media)\/[\w./-]+\.(?:png|jpe?g|webp|avif|gif|svg|ico)(?:\?v=[\w.-]+)?/g,
      buildBattleImage,
    );
    fs.writeFileSync(battleEntry, rewrite(battleHtml).replace('</head>',
      '<meta name="uma-release" content="' + commit + '">\n</head>'));
  }
  const hall = path.join(root, 'src/battle/client/hall.html');
  const club = path.join(root, 'src/battle/client/club.html');
  if (fs.existsSync(club)) fs.writeFileSync(club, rewrite(fs.readFileSync(club, 'utf8')).replace('</head>',
    '<meta name="uma-release" content="' + commit + '">\n</head>'));
  const identify = path.join(root, 'src/battle/client/identify.html');
  if (fs.existsSync(identify)) fs.writeFileSync(identify, rewrite(fs.readFileSync(identify, 'utf8')).replace('</head>',
    '<meta name="uma-release" content="' + commit + '">\n</head>'));
  if (fs.existsSync(hall)) fs.writeFileSync(hall, rewrite(fs.readFileSync(hall, 'utf8')));
  // The runtime release does not carry the build machine's node_modules.
  const readings = path.join(root, 'pipelines/builders/build-lyric-readings.js');
  if (fs.existsSync(readings)) {
    const engine = compiler || require('../../node_modules/esbuild');
    const dictionary = path.join(path.dirname(readings), 'kuromoji-dict');
    const kuromoji = path.join(modules, 'kuromoji');
    engine.buildSync({ entryPoints: [readings], platform: 'node', format: 'cjs',
      bundle: true, nodePaths: [modules], outfile: readings, allowOverwrite: true });
    fs.cpSync(path.join(kuromoji, 'dict'), dictionary, { recursive: true });
    for (const license of ['NOTICE.md', 'LICENSE-2.0.txt']) {
      fs.copyFileSync(path.join(kuromoji, license), path.join(dictionary, license));
    }
  }
  const names = path.join(root, 'src/shared/display-name.js');
  if (fs.existsSync(names)) {
    const engine = compiler || require('../../node_modules/esbuild');
    engine.buildSync({ entryPoints: [names], platform: 'node', format: 'cjs',
      bundle: true, nodePaths: [modules], outfile: names, allowOverwrite: true,
      banner: { js: '/*! ' + fs.readFileSync(path.join(modules, 'pinyin-pro/LICENSE'), 'utf8') + ' */' } });
  }
  fs.writeFileSync(path.join(root, 'release.json'), JSON.stringify({ commit, ancestors, assets }, null, 2) + '\n');
  return { commit, assets };
}

module.exports = { prepareRelease };
if (require.main === module) {
  const [root, commit, history] = process.argv.slice(2);
  const ancestors = history ? fs.readFileSync(history, 'utf8').trim().split('\n') : [];
  const release = prepareRelease(path.resolve(root), commit, ancestors);
  console.log('Prepared ' + release.commit + ', ' + Object.keys(release.assets).length + ' immutable assets');
}
