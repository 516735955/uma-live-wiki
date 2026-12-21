'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { createImageEncoder } = require('./image-encoder.js');
const { ImageJobs } = require('./image-jobs.js');
const { fileIdentity, readSnapshot, touchImage, imageAccess } = require('./news-images.js');

const widths = [160, 480, 960, 1440];
function previewWidth(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number <= 0) throw new Error('invalid preview width');
  return widths.find(width => width >= number) || widths.at(-1);
}

function previewStore(directory, python) {
  const jobs = new ImageJobs(2);
  const encode = createImageEncoder(python);
  let lastCleanup = 0;
  async function cleanup() {
    if (Date.now() - lastCleanup < 60000) return;
    lastCleanup = Date.now();
    const names = await fs.promises.readdir(directory);
    const rows = [];
    const files = names.filter(name => /^[a-f0-9]{64}\.webp$/.test(name));
    for (let index = 0; index < files.length; index += 16) {
      const batch = await Promise.all(files.slice(index, index + 16).map(async name => {
      const file = path.join(directory, name);
      const stat = await fs.promises.stat(file).catch(() => null);
      return stat && { file, size: stat.size, at: imageAccess(file, stat) };
      }));
      rows.push(...batch.filter(Boolean));
    }
    rows.sort((a, b) => a.at - b.at);
    let total = rows.reduce((sum, row) => sum + row.size, 0);
    for (const row of rows) {
      if (total <= 128 * 1024 * 1024) break;
      if (jobs.jobs.has(path.basename(row.file, '.webp'))) continue;
      const removed = await fs.promises.unlink(row.file).then(() => true, error => error.code === 'ENOENT');
      if (removed) total -= row.size;
    }
  }
  const preview = async function preview(identity, requestedWidth, read, { signal, invalidate, ifNoneMatch } = {}) {
    const width = previewWidth(requestedWidth);
    const key = crypto.createHash('sha256').update('webp78-v2:' + identity + ':' + width).digest('hex');
    const file = path.join(directory, key + '.webp');
    const etag = '"' + key + '"';
    if (ifNoneMatch === etag && await fs.promises.stat(file).then(s => s.size > 0, () => false)) {
      touchImage(file);
      return { extension: '.webp', etag };
    }
    const cached = await fs.promises.readFile(file).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    });
    if (cached?.length) { touchImage(file); return { bytes: cached, extension: '.webp', etag: '"' + key + '"' }; }
    try { return await jobs.run(key, async workSignal => {
        const input = await read();
        if (workSignal.aborted) throw workSignal.reason;
        if (input.length > 32 * 1024 * 1024) throw new Error('preview source too large');
        const bytes = await encode(input, width, workSignal);
        await fs.promises.mkdir(directory, { recursive: true });
        const temporary = file + '.' + crypto.randomUUID() + '.tmp';
        try {
          await fs.promises.writeFile(temporary, bytes);
          await fs.promises.rename(temporary, file);
        } finally { await fs.promises.unlink(temporary).catch(() => {}); }
        cleanup().catch(() => {});
        touchImage(file);
        return { bytes, extension: '.webp', etag: '"' + key + '"' };
    }, signal, 15000); }
    catch (error) { if (error.code === 'INVALID_IMAGE' && invalidate) await invalidate(); throw error; }
  };
  preview.releaseCaches = () => jobs.cancelAll();
  return preview;
}

function localImageLoader(root, preview) {
  return async (value, width, options) => {
    const url = new URL(value, 'http://local');
    const pathname = decodeURIComponent(url.pathname);
    if (pathname !== path.posix.normalize(pathname) || pathname.includes('\\')) throw new Error('unsupported preview image');
    if (url.origin !== 'http://local' || !/^(?:\/media\/.+|\/data\/racing\/media\/.+)\.(?:png|jpe?g|webp)$/i.test(pathname)) throw new Error('unsupported preview image');
    const file = path.resolve(root, '.' + pathname);
    if (!file.startsWith(root + path.sep)) throw new Error('unsupported preview image');
    const handle = await fs.promises.open(file, 'r');
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.size > 32 * 1024 * 1024) throw new Error('unsupported preview image');
      let snapshot;
      const read = () => (snapshot ||= readSnapshot(handle, stat.size));
      if (width === undefined || width === null || width === '') {
        return { bytes: await read(), extension: path.extname(pathname).toLowerCase() };
      }
      return await preview(await fileIdentity(file, stat, read), width, read, options);
    } finally { await handle.close(); }
  };
}
module.exports = { previewStore, previewWidth, localImageLoader };
