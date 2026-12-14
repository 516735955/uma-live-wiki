const { spawn } = require('node:child_process');

const maxSlicers = 8;
let active = 0;
let available = true;

// Per-clip work is shared; each listener still has a separate token and acknowledgement.
const cuts = new Map();
function sliceAudio(input, res, grant) {
  if (!input.file) return encode(input,res,grant);
  const key = JSON.stringify([input.file,grant.startSec,grant.durationSec]);
  if (cuts.has(key)) return cuts.get(key);
  const job = encode(input,null,grant);
  if (!job) return null;
  cuts.set(key,job);
  job.then(bytes => {
    if (!bytes || cuts.size>32) cuts.delete(key);
    else setTimeout(()=>cuts.delete(key),12000).unref();
  },()=>cuts.delete(key));
  return job;
}

function encode(input, res, { startSec, durationSec }) {
  if (!available || active >= maxSlicers || !Number.isFinite(startSec) || startSec < 0 ||
      !Number.isFinite(durationSec) || durationSec <= 0 || res?.destroyed) return null;
  const seek = ['-ss', String(startSec)];
  const args = ['-nostdin', '-v', 'error'];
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
    const stop = () => { failed = true; child.kill(); };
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
      clearTimeout(timer);
      res?.removeListener('close', stop);
      input.stream?.unpipe(child.stdin);
      input.stream?.removeListener('error', stop);
      // A header-only MP3 is possible when the selected upstream is a short preview.
      resolve(code === 0 && !failed && length >= 512 ? Buffer.concat(chunks, length) : null);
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
