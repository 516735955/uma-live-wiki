const { spawn } = require('node:child_process');

const maxSlicers = 8;
const queue = [];
let active = 0;
let available = true;

// Per-clip work is shared; each listener still has a separate token and acknowledgement.
const cuts = new Map();
function sliceAudio(input, res, grant) {
  if (!available || res?.destroyed) return null;
  if (!input.file) return encode(input,res,grant);
  const key = JSON.stringify([input.file,input.revision,input.speech,grant.startSec,grant.durationSec]);
  if (cuts.has(key)) return cuts.get(key);
  if (queue.length >= maxSlicers * 4) return null;
  // Give a short burst a chance to reuse a worker before falling back to the full recording.
  const job = active < maxSlicers ? encode(input,null,grant) : new Promise(resolve => {
    const start = () => {
      clearTimeout(timer);
      resolve(encode(input, null, grant));
    };
    const timer = setTimeout(() => {
      const index = queue.indexOf(start);
      if (index >= 0) queue.splice(index, 1);
      resolve(null);
    }, 1200);
    queue.push(start);
  });
  if (!job) return null;
  cuts.set(key,job);
  job.then(bytes => {
    if (!bytes || cuts.size>32) cuts.delete(key);
    else setTimeout(()=>cuts.delete(key),12000).unref();
  },()=>cuts.delete(key));
  return job;
}

function hasFlacFrame(bytes) {
  if (bytes.toString('ascii', 0, 4) !== 'fLaC') return false;
  for (let offset = 4; offset + 4 <= bytes.length;) {
    const last = bytes[offset] & 0x80;
    offset += 4 + bytes.readUIntBE(offset + 1, 3);
    if (last) return bytes[offset] === 0xff && (bytes[offset + 1] & 0xfe) === 0xf8;
  }
  return false;
}

function encode(input, res, { startSec, durationSec }) {
  if (!available || active >= maxSlicers || !Number.isFinite(startSec) || startSec < 0 ||
      !Number.isFinite(durationSec) || durationSec <= 0 || res?.destroyed) return null;
  const seek = ['-ss', String(startSec)];
  const args = ['-nostdin', '-v', 'error', '-abort_on', 'empty_output'];
  if (input.file) args.push(...seek, '-i', input.file);
  else args.push('-i', 'pipe:0', ...seek);
  const speech = input.speech === true;
  args.push('-t', String(durationSec), '-map', '0:a:0', '-map_metadata', '-1', '-threads', '1');
  if (speech) args.push('-c:a','flac','-compression_level','1','-sample_fmt','s16','-f','flac');
  else args.push('-c:a', 'libmp3lame', '-b:a', '128k', '-f', 'mp3');
  args.push('pipe:1');
  const child = spawn('ffmpeg', args, { stdio: [input.stream ? 'pipe' : 'ignore', 'pipe', 'ignore'], windowsHide: true });
  active++;
  return new Promise(resolve => {
    const chunks = [];
    let length = 0;
    let failed = false;
    const stop = () => { failed = true; child.kill('SIGKILL'); };
    const timer = setTimeout(stop, 6000);
    res?.once('close', stop);
    child.stdout.on('data', chunk => {
      length += chunk.length;
      if (length > (speech ? 2048 : 256) * 1024) stop();
      else chunks.push(chunk);
    });
    child.once('error', error => {
      if (error.code === 'ENOENT') available = false;
      failed = true;
    });
    input.stream?.once('error', stop);
    child.stdin?.on('error', () => {}); // ffmpeg may close stdin after reading enough audio.
    input.stream?.pipe(child.stdin);
    child.once('close', code => {
      active--;
      while (queue.length && active < maxSlicers) queue.shift()();
      clearTimeout(timer);
      res?.removeListener('close', stop);
      input.stream?.unpipe(child.stdin);
      input.stream?.removeListener('error', stop);
      // Some encoders exit successfully with only the FLAC metadata blocks.
      if (code !== 0 || failed || length < 512) return resolve(null);
      const bytes = Buffer.concat(chunks, length);
      resolve(!speech || hasFlacFrame(bytes) ? bytes : null);
    });
  });
}

function sendSlice(res, bytes, startSec, onFirstByte) {
  res.writeHead(200, {
    'Content-Type': bytes.toString('ascii',0,4)==='fLaC' ? 'audio/flac' : 'audio/mpeg',
    'Content-Length': bytes.length, 'Cache-Control': 'private, no-store',
    'X-Battle-Sliced': '1', 'X-Battle-Start-Sec': startSec,
    'X-Content-Type-Options': 'nosniff', 'Cross-Origin-Resource-Policy': 'same-origin',
  });
  onFirstByte();
  res.end(bytes);
}

module.exports = { sliceAudio, sendSlice };
