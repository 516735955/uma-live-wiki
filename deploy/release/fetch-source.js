'use strict';

// Reconstruct the Git tree in a private working directory. Prepared HTML and
// bundled JS are valid build output but their Git blob IDs differ from source.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const repo = '516735955/uma-live-wiki';
const options = ['-fsSL', '--compressed', '--connect-timeout', '10', '--max-time', '90', '--retry', '1'];

async function matches(file, blob) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size !== blob.size) return false;
  const id = crypto.createHash('sha1').update('blob ' + stat.size + '\0');
  for await (const chunk of fs.createReadStream(file)) id.update(chunk);
  return id.digest('hex') === blob.sha;
}

async function fetchSource(commit, previous, dest) {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Expected full commit');
  const { racingRuntimePath } = require(path.resolve(previous, 'deploy/release/data-sync.js'));
  const result = JSON.parse(execFileSync('curl', [...options,
    'https://api.github.com/repos/' + repo + '/git/trees/' + commit + '?recursive=1'],
    { maxBuffer: 8 * 1024 * 1024 }));
  if (result.sha !== commit || result.truncated || !result.tree?.length) throw new Error('Incomplete Git tree');
  fs.mkdirSync(dest);
  let downloaded = 0, bytes = 0;
  for (const blob of result.tree) {
    if (blob.type === 'tree') continue;
    const name = blob.path;
    if (!['100644','100755'].includes(blob.mode) || name.includes('\\') ||
        name.split('/').some(part => !part || part === '.' || part === '..')) throw new Error('Unsupported Git entry');
    if (name.startsWith('data/sources/racing/') && !racingRuntimePath(name.slice(5))) continue;
    const source = path.join(previous, name), target = path.join(dest, name);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    if (await matches(source, blob)) {
      fs.copyFileSync(source, target, fs.constants.COPYFILE_FICLONE);
    } else {
      if (++downloaded > 60) throw new Error('Large change, use the full archive');
      const url = 'https://raw.githubusercontent.com/' + repo + '/' + commit + '/' + name.split('/').map(encodeURIComponent).join('/');
      execFileSync('curl', [...options, '-o', target, url]);
      if (!await matches(target, blob)) throw new Error('Git blob mismatch for ' + name);
      bytes += blob.size;
    }
    fs.chmodSync(target, blob.mode === '100755' ? 0o755 : 0o644);
  }
  console.log('Reconstructed source for', commit, 'downloaded', downloaded, 'files,', bytes, 'bytes');
}

fetchSource(...process.argv.slice(2)).catch(error => {
  console.error('Incremental source unavailable, retrieving archive:', error.message.slice(0, 240));
  process.exitCode = 1;
});
