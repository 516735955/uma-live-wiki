'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { directories, files, redirects } = require('./legacy-paths.json');
const prefixes = Object.entries(directories);
function destination(name) {
  name = name.normalize('NFC');
  if (Object.hasOwn(files, name)) return files[name];
  for (const [prefix, target] of prefixes) {
    if (name.startsWith(prefix)) return target + name.slice(prefix.length);
  }
  return name;
}

// Redirect only known public files. Never translate arbitrary server paths.
function legacyUrl(url) {
  if (!url?.startsWith('/') || /[\\\0]|(?:^|\/)\./.test(url)) return null;
  const old = url.slice(1);
  // A retired public URL can point at a different image. Keep the original
  // filenames distinct when staging archives that contain both versions.
  const mapped = destination(old);
  const current = Object.hasOwn(redirects, mapped) ? redirects[mapped] : mapped;
  if (old === current || !/^(?:media\/.+\.(?:png|jpe?g|webp|avif|ico|svg|gif|woff2?)|src\/(?:web|battle\/client|shared)\/.+\.(?:js|css|html|webmanifest|png|svg)|data\/(?:generated|sources)\/.+\.(?:json|js))$/i.test(current)) return null;
  if (/^data\/sources\/battle\//.test(current)) return null;
  return '/' + current;
}

const urls = /(["'= (])\/?((?:album_covers|uma_avatars|uma_moe|uma_official|uma_va|video_thumbs|uma_tools\/(?:img|fonts)|data\/(?:racing\/media|anime\/credit_evidence))\/[^"'?#\\\n]+?\.(?:png|jpe?g|webp|avif|ico|svg|gif|woff2?))(?=["'?#) ])/gi;
function rewrite(text) {
  return text.replace(urls, (match, lead, name) => lead + (match[1] === '/' ? '/' : '') + destination(name));
}

function copy(source, target, edit) {
  fs.mkdirSync(path.dirname(target), {recursive:true});
  if (fs.existsSync(target)) {
    if (!fs.readFileSync(source).equals(fs.readFileSync(target))) {
      throw new Error('Different files would share a path: ' + target);
    }
    return;
  }
  if (edit) fs.writeFileSync(target, rewrite(fs.readFileSync(source, 'utf8')));
  else fs.copyFileSync(source, target, fs.constants.COPYFILE_FICLONE);
}

// The first release stages both sides of the three-way merge in the same
// layout. Only write inside the updater's workspace, never into a running slot.
function stage(root, output) {
  for (const marker of ['.catalog-pending.json', 'auto_update/catalog_pending.json']) {
    if (fs.existsSync(path.join(root, 'data', marker))) {
      throw new Error('Catalog publication is incomplete. Retry after the active collector has recovered.');
    }
  }
  let count = 0;
  function visit(name) {
    const source = path.join(root, name);
    if (!fs.existsSync(source)) return;
    for (const entry of fs.readdirSync(source, {withFileTypes:true})) {
      if (entry.name.startsWith('.') || entry.isSymbolicLink()) continue;
      const old = name + '/' + entry.name;
      if (/^data\/(?:auto_update|horses_cache|news_image_cache|battle_assets)$/.test(old)) continue;
      if (/^data\/racing\/(?!media(?:\/|$))/.test(old)) continue;
      if (entry.isDirectory()) { visit(old); continue; }
      if (!entry.isFile()) continue;
      const media = /\.(?:png|jpe?g|webp|avif|ico|svg|gif|woff2?)$/i.test(old);
      if (!media && (!old.startsWith('data/') || !/\.(?:xlsx|csv|json|js)$/.test(old))) continue;
      let nameAfter = destination(old);
      if (nameAfter === old && old.startsWith('data/')) {
        nameAfter = old.replace(/^data\/(music|events|anime|battle)\//, 'data/sources/$1/');
      }
      if (!/^(?:media|data)\//.test(nameAfter)) throw new Error('Unknown file: ' + old);
      copy(path.join(root, old), path.join(output, nameAfter), !media && /\.(?:js|json)$/.test(old));
      count++;
    }
  }
  for (const name of ['data','album_covers','uma_avatars','uma_moe','uma_official','uma_va','video_thumbs','uma_tools/img','uma_tools/fonts']) visit(name);
  console.log('Staged source and media files:', count);
}

function migrateCache(directory) {
  const input = path.join(directory, 'event_images.json');
  const output = path.join(directory, 'event-images.json');
  if (!fs.existsSync(input) || fs.existsSync(output)) return;
  const text = rewrite(fs.readFileSync(input, 'utf8'));
  JSON.parse(text);
  const tmp = output + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, text, {flag:'wx'});
  const {uid,gid} = fs.statSync(input);
  if (process.getuid?.() === 0) fs.chownSync(tmp, uid, gid);
  fs.renameSync(tmp, output);
}
module.exports = { legacyUrl, stage, migrateCache };
if (require.main === module) {
  const [previous, live, target] = process.argv.slice(2);
  stage(previous, path.join(target, 'base'));
  stage(live, path.join(target, 'live'));
  migrateCache(path.join(live, 'data/auto_update'));
}
