'use strict';

// Reconstruct the Git tree in a private working directory. Prepared HTML and
// bundled JS are valid build output but their Git blob IDs differ from source.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const execFileAsync = promisify(execFile);
const repo = '516735955/uma-live-wiki';
const apiOptions = ['-fsSL', '--compressed', '--connect-timeout', '10', '--max-time', '90', '--retry', '1'];
const blobOptions = ['-fsSL', '--compressed', '--connect-timeout', '10', '--max-time', '30', '--retry', '1'];
const DOWNLOAD_CONCURRENCY = 4;

async function matches(file, blob) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size !== blob.size) return false;
  const id = crypto.createHash('sha1').update('blob ' + stat.size + '\0');
  for await (const chunk of fs.createReadStream(file)) id.update(chunk);
  return id.digest('hex') === blob.sha;
}

async function downloadBlob(blob, commit, target) {
  const blobUrl = 'https://api.github.com/repos/' + repo + '/git/blobs/' + blob.sha;
  const rawUrl = 'https://raw.githubusercontent.com/' + repo + '/' + commit + '/' + blob.path.split('/').map(encodeURIComponent).join('/');
  try {
    await execFileAsync('curl', [...blobOptions, '-H', 'Accept: application/vnd.github.v3.raw', '-o', target, blobUrl]);
    if (await matches(target, blob)) return;
  } catch (_) {}
  await execFileAsync('curl', [...apiOptions, '-o', target, rawUrl]);
  if (!await matches(target, blob)) throw new Error('Git blob mismatch for ' + blob.path);
}

async function fetchSource(commit, previous, dest) {
  if (!/^[a-f0-9]{40}$/.test(commit)) throw new Error('Expected full commit');
  const { racingRuntimePath } = require(path.resolve(previous, 'deploy/release/data-sync.js'));
  const { stdout } = await execFileAsync('curl', [...apiOptions,
    'https://api.github.com/repos/' + repo + '/git/trees/' + commit + '?recursive=1'],
    { maxBuffer: 8 * 1024 * 1024 });
  const result = JSON.parse(stdout);
  if (result.sha !== commit || result.truncated || !result.tree?.length) throw new Error('Incomplete Git tree');
  fs.mkdirSync(dest);
  const toDownload = [];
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
      fs.chmodSync(target, blob.mode === '100755' ? 0o755 : 0o644);
    } else {
      toDownload.push({ blob, target });
      if (toDownload.length > 60) throw new Error('Large change, use the full archive');
    }
  }
  let bytes = 0;
  let nextIndex = 0;
  const workerCount = Math.min(DOWNLOAD_CONCURRENCY, toDownload.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextIndex < toDownload.length) {
      const { blob, target } = toDownload[nextIndex++];
      await downloadBlob(blob, commit, target);
      fs.chmodSync(target, blob.mode === '100755' ? 0o755 : 0o644);
      bytes += blob.size;
    }
  }));
  console.log('Reconstructed source for', commit, 'downloaded', toDownload.length, 'files,', bytes, 'bytes');
}

fetchSource(...process.argv.slice(2)).catch(error => {
  console.error('Incremental source unavailable, retrieving archive:', error.message.slice(0, 240));
  process.exitCode = 1;
});
