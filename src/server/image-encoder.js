'use strict';
const { spawn } = require('child_process');
const path = require('path');

function createImageEncoder(python) {
  const idle = new Set();
  return (input, width, signal) => new Promise((resolve, reject) => {
    let worker;
    for (const candidate of idle) {
      idle.delete(candidate);
      clearTimeout(candidate.timer);
      if (candidate.process.exitCode === null && !candidate.process.killed) {
        worker = candidate;
        break;
      }
    }
    if (!worker) {
      const process = spawn(python, [path.join(__dirname, '..', '..', 'pipelines', 'media', 'image_preview.py'), '--worker'],
        { stdio: ['pipe', 'pipe', 'ignore'] });
      process.stdin.on('error', () => {});
      worker = { process };
    }
    const child = worker.process;
    child.ref();
    child.stdin.ref();
    child.stdout.ref();
    let header = Buffer.alloc(0);
    let output, used = 0;
    function finish(error, bytes) {
      signal.removeEventListener('abort', cancel);
      child.stdout.off('data', read);
      child.stdin.off('error', finish);
      child.off('error', finish);
      child.off('exit', exit);
      if (error) {
        child.kill();
        reject(error);
      } else {
        child.unref();
        child.stdin.unref();
        child.stdout.unref();
        if (child.exitCode === null && !child.killed) {
          idle.add(worker);
          worker.timer = setTimeout(() => { idle.delete(worker); child.kill(); }, 15000).unref();
        }
        resolve(bytes);
      }
    }
    function exit() { finish(new Error('image encoder exited')); }
    function cancel() { finish(signal.reason || new Error('image encoding cancelled')); }
    function read(chunk) {
      if (!output) {
        const missing = 4 - header.length;
        header = Buffer.concat([header, chunk.subarray(0, missing)]);
        if (header.length < 4) return;
        const length = header.readUInt32BE();
        if (length === 0 || length > 16 * 1024 * 1024) {
          return finish(Object.assign(new Error('image preview failed'), { code: length === 0 ? 'INVALID_IMAGE' : 'ENCODER_LIMIT' }));
        }
        output = Buffer.allocUnsafe(length);
        chunk = chunk.subarray(missing);
      }
      if (used + chunk.length > output.length) return finish(new Error('invalid image preview framing'));
      used += chunk.copy(output, used);
      if (used === output.length) finish(null, output);
    }
    child.on('exit', exit);
    child.on('error', finish);
    child.stdin.on('error', finish);
    child.stdout.on('data', read);
    signal.addEventListener('abort', cancel, { once: true });
    if (signal.aborted) return cancel();
    const request = Buffer.alloc(8);
    request.writeUInt32BE(width, 0);
    request.writeUInt32BE(input.length, 4);
    child.stdin.write(request);
    child.stdin.write(input);
  });
}

module.exports = { createImageEncoder };
