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
const userAgent = 'uma-live-wiki-release-fetch/1.0';
const apiOptions = ['-fsSL', '--compressed', '-A', userAgent, '--connect-timeout', '10', '--max-time', '90', '--retry', '1'];
const blobOptions = ['-fsSL', '--compressed', '-A', userAgent, '--connect-timeout', '6', '--max-time', '20'];
let skipBlobAPI = 0;
// Reserve the shared anonymous quota for branch, CI and release checks.
let remainingBlobRequests = 12;
const DOWNLOAD_CONCURRENCY = 4;

async function matches(file, blob) {
  const stat = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.size !== blob.size) return false;
  const id = crypto.createHash('sha1').update('blob ' + stat.size + '\0');
  for await (const chunk of fs.createReadStream(file)) id.update(chunk);
  return id.digest('hex') === blob.sha;
}

async function fetchFile(url, options, target) {
  const started = Date.now();
  try {
    const { stdout } = await execFileAsync('curl', [...options, '-w', '\n%{http_code}', '-o', target, url]);
    const lines = stdout.trim().split(/\n/);
    const status = Number(lines.at(-1));
    return { status, elapsed: Date.now() - started };
  } catch (error) {
    return {
      status: Number(error.stdout?.trim().split(/\n/).at(-1)) || 0,
      elapsed: Date.now() - started,
      error: error.message.split('\n')[0].slice(0, 160),
    };
  }
}

async function downloadBlob(blob, commit, target, diagnostics) {
  const blobUrl = 'https://api.github.com/repos/' + repo + '/git/blobs/' + blob.sha;
  const encoded = blob.path.split('/').map(encodeURIComponent).join('/');
  const rawUrl = 'https://raw.githubusercontent.com/' + repo + '/' + commit + '/' + encoded;
  const useBlob = !skipBlobAPI && remainingBlobRequests > 0 && blob.size <= 1024 * 1024;
  if (useBlob) remainingBlobRequests--;
  const blobResult = !useBlob ? { status: skipBlobAPI, elapsed: 0 } :
    await fetchFile(blobUrl, [...blobOptions, '-H', 'Accept: application/vnd.github.v3.raw'], target);
  if (blobResult.status === 403 || blobResult.status === 429) skipBlobAPI = blobResult.status;
  if (blobResult.status === 200 && await matches(target, blob)) {
    diagnostics.push({path: blob.path, source: 'blob', ...blobResult});
    return;
  }
  // GitHub's anonymous API quota is shared and can be exhausted by a burst.
  // Do not spend the full retry window on a rate-limited API request when raw
  // content remains available.
  const reason = blobResult.status === 403 || blobResult.status === 429
    ? 'blob-' + blobResult.status
    : !useBlob ? 'raw-direct' : blobResult.status ? 'blob-' + blobResult.status + '-mismatch' : 'blob-error';
  // Raw GitHub may be unreachable from the receiver. Pin the public mirror
  // to the same commit and verify its bytes against the GitHub tree.
  const mirrorUrl = 'https://cdn.jsdelivr.net/gh/' + repo + '@' + commit + '/' + encoded;
  const mirror = await fetchFile(mirrorUrl, blobOptions, target);
  if (mirror.status === 200 && await matches(target, blob)) {
    diagnostics.push({path: blob.path, source: 'jsdelivr', reason, ...mirror, elapsed: blobResult.elapsed + mirror.elapsed});
    return;
  }
  const rawResult = await fetchFile(rawUrl, apiOptions, target);
  diagnostics.push({path: blob.path, source: 'raw', reason, ...rawResult, elapsed: blobResult.elapsed + rawResult.elapsed});
  if (rawResult.status !== 200) throw new Error('Download failed for ' + blob.path + ' (' + reason + ', raw-' + (rawResult.status || 'error') + ')');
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
  const diagnostics = [];
  const downloadStarted = Date.now();
  const workerCount = Math.min(DOWNLOAD_CONCURRENCY, toDownload.length);
  await Promise.all(Array.from({ length: workerCount }, async () => {
    while (nextIndex < toDownload.length) {
      const { blob, target } = toDownload[nextIndex++];
      await downloadBlob(blob, commit, target, diagnostics);
      fs.chmodSync(target, blob.mode === '100755' ? 0o755 : 0o644);
      bytes += blob.size;
    }
  }));
  const bySource = diagnostics.reduce((counts, row) => {
    counts[row.source] = (counts[row.source] || 0) + 1;
    return counts;
  }, {});
  const fallbacks = diagnostics.filter(row => row.source !== 'blob');
  console.log('Reconstructed source for', commit, 'downloaded', toDownload.length, 'files,', bytes,
    'bytes via', JSON.stringify(bySource), 'fallbacks', fallbacks.length,
    'total_ms', Date.now() - downloadStarted);
  for (const row of diagnostics) {
    console.log('Source file', JSON.stringify(row.path), row.source, row.reason || 'ok', 'status', row.status, 'ms', row.elapsed);
  }
}

fetchSource(...process.argv.slice(2)).catch(error => {
  console.error('Incremental source unavailable, retrieving archive:', error.message.slice(0, 240));
  process.exitCode = 1;
});
