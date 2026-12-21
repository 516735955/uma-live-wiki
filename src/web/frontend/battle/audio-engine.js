import { cancellationReason, checkCancelled } from '../request-signal.js';

// BS.1770 K-weighting, 400 ms windows with 75% overlap. Measure only the
// audible exam interval, excluding encoder padding and the spare tail.
export function weightedGain(buffer, offset, seconds) {
  const rate = buffer.sampleRate;
  const first = Math.floor(offset * rate);
  const end = Math.min(buffer.length, first + Math.round(seconds * rate));
  const hop = Math.round(0.1 * rate);
  const powers = new Float64Array(Math.ceil((end - first) / hop));
  const k = Math.tan(Math.PI * 1681.97445 / rate);
  const v = 10 ** (3.99984 / 20), h = v ** 0.499667;
  const q = k / 0.707175, den = 1 + q + k*k;
  const a1 = 2 * (k*k - 1) / den, a2 = (1 - q + k*k) / den;
  const b0 = (v + h*q + k*k) / den, b1 = 2 * (k*k - v) / den, b2 = (v - h*q + k*k) / den;
  const f = Math.tan(Math.PI * 38.13547 / rate), r = f / 0.500327;
  const c1 = 2 * (f*f - 1) / (1 + r + f*f), c2 = (1 - r + f*f) / (1 + r + f*f);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    let s1 = 0, s2 = 0, t1 = 0, t2 = 0;
    for (let frame = first, block = 0; frame < end; block++) {
      const stop = Math.min(frame + hop, end);
      let energy = 0;
      for (; frame < stop; frame++) {
        const x = data[frame], y = b0*x + s1, z = y + t1;
        s1 = b1*x - a1*y + s2;
        s2 = b2*x - a2*y;
        t1 = -2*y - c1*z + t2;
        t2 = y - c2*z;
        energy += z*z;
      }
      powers[block] += energy / hop;
    }
  }
  const windows = [];
  for (let i = 3; i < powers.length; i++) {
    const power = (powers[i] + powers[i-1] + powers[i-2] + powers[i-3]) / 4;
    if (power > 1.17e-7) windows.push(power);
  }
  if (!windows.length) return 1;
  const mean = values => values.reduce((a,b) => a+b, 0) / values.length;
  // Silence and breaths shouldn't make a line with a few strong words louder.
  const gate = mean(windows) * 0.1;
  const power = mean(windows.filter(p => p >= gate)) * (buffer.numberOfChannels === 1 ? 2 : 1);
  return Math.min(8, Math.sqrt(10 ** ((-18 + 0.691) / 10) / power));
}

const spread = 0.35;
const backingLevel = 0.52;
const mixTrim = volume => 1 / Math.hypot(1, backingLevel * volume);

function timelineBuffer(buffer, sourceStart) {
  const first = Math.max(0, Math.min(buffer.length, Math.floor(sourceStart * buffer.sampleRate)));
  const length = Math.max(0, buffer.length - first);
  return {
    sampleRate: buffer.sampleRate,
    numberOfChannels: buffer.numberOfChannels,
    length,
    duration: length / buffer.sampleRate,
    getChannelData(channel) { return buffer.getChannelData(channel).subarray(first); },
  };
}

// StereoPanner folds part of the far channel into the near one. Correlated
// vocal channels therefore add energy even with equal-power panning.
function duetGain(buffer, from, length) {
  if (buffer.numberOfChannels === 1) return 1;
  const l = buffer.getChannelData(0), r = buffer.getChannelData(1);
  const end = Math.min(l.length, Math.ceil((from + length) * buffer.sampleRate));
  let sum = 0, cross = 0;
  for (let i = Math.floor(from * buffer.sampleRate); i < end; i += 4) {
    sum += l[i]*l[i] + r[i]*r[i];
    cross += 2*l[i]*r[i];
  }
  return Math.SQRT1_2 / Math.sqrt(1 + Math.sin(spread * Math.PI/2) * Math.max(0, cross / (sum || 1)));
}

// Anticipate isolated peaks with short linear gain ramps. The gain on either
// side of each block is bounded by that block, including the first syllable.
export function shapePeaks(param, buffer, from, length, at, gain, ceiling) {
  const rate = buffer.sampleRate;
  const first = Math.floor(rate*from), step = Math.max(1, Math.round(rate*.012));
  const end = Math.min(buffer.length, first + Math.ceil(rate*length));
  const levels = new Float32Array(Math.max(1,Math.ceil((end-first)/step))).fill(gain);
  for (let ch=0; ch<buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch);
    for (let i=first, k=0; i<end; k++) {
      let peak = 0;
      const stop = Math.min(i+step,end);
      for (;i<stop;i++) peak = Math.max(peak, Math.abs(data[i]));
      if (peak*levels[k]>ceiling) levels[k] = ceiling/peak;
    }
  }
  for (let k=levels.length-2;k>=0;k--) levels[k]=Math.min(levels[k],levels[k+1]*1.25);
  for (let k=1;k<levels.length;k++) levels[k]=Math.min(levels[k],levels[k-1]*1.06);
  const fade = Math.min(.004,length/3);
  param.setValueAtTime(0,at);
  param.linearRampToValueAtTime(levels[0],at+fade);
  for (let k=1;k<levels.length;k++) {
    const t = k*step/rate;
    if (t>=length-fade) break;
    param.linearRampToValueAtTime(Math.min(levels[k-1],levels[k]),at+t);
  }
  param.linearRampToValueAtTime(Math.min(levels[levels.length-1],levels[levels.length-2]??gain),at+length-fade);
  param.linearRampToValueAtTime(0,at+length);
}

function audibleStart(buffers, start, seconds) {
  const margin = Math.min(...buffers.map(b => b.duration - seconds - start));
  if (margin < -0.02) throw new Error('试听片段不完整');
  const step = 0.005;
  const levels = buffers.map(b => timeBlocks(b, step, Math.floor(start * b.sampleRate), Math.min(seconds, 2) + 2));
  for (let i = 0; i <= Math.max(0, margin) / step && i < 400; i++) {
    if (levels.every(t => {
      const j = Math.floor(i * step / t.step);
      const threshold = Math.max(0.0005, t.threshold * 2);
      if (t.blocks[j] < threshold) return false;
      let live = 0;
      for (let k = j; k < j + 12; k++) if (t.blocks[k] >= threshold * 0.6) live++;
      return live >= 7;
    })) return start + Math.max(0, i*step - 0.002);
  }
  throw new RangeError('当前片段缺少清晰的起声');
}

function* gainBlocks(buffer) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  let peak = 0;
  let squares = 0;
  let audibleFrames = 0;
  for (let frame = 0; frame < (channels[0]?.length ?? 0); frame++) {
    if (frame && frame % 65536 === 0) yield;
    let framePeak = 0;
    let frameSquares = 0;
    for (const channel of channels) {
      const sample = channel[frame];
      framePeak = Math.max(framePeak, Math.abs(sample));
      frameSquares += sample * sample;
    }
    if (framePeak < 0.01) continue;
    peak = Math.max(peak, framePeak);
    squares += frameSquares;
    audibleFrames++;
  }
  if (!audibleFrames) return 1;
  const rms = Math.sqrt(squares / (audibleFrames * channels.length));
  return Math.min(0.94 / peak, 3.2, Math.max(0.35, 0.16 / rms));
}

export function normalizationGain(buffer) {
  const blocks = gainBlocks(buffer);
  let step;
  do { step = blocks.next(); } while (!step.done);
  return step.value;
}

async function decodedGain(buffer, signal) {
  const blocks = gainBlocks(buffer);
  for (;;) {
    checkCancelled(signal);
    const step = blocks.next();
    if (step.done) return step.value;
    if (globalThis.scheduler?.yield) await globalThis.scheduler.yield();
    else await new Promise(resolve => setTimeout(resolve, 0));
  }
}

function timeBlocks(buffer, blockSeconds, start, seconds = Infinity) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const samples = Math.max(1, Math.round(buffer.sampleRate * blockSeconds));
  const blocks = [];
  let peak = 0;
  for (let offset = start; offset < Math.min(buffer.length, start + seconds * buffer.sampleRate); offset += samples) {
    const end = Math.min(buffer.length, offset + samples);
    let energy = 0;
    for (const channel of channels) {
      let channelEnergy = 0;
      for (let i = offset; i < end; i++) channelEnergy += channel[i] * channel[i];
      energy = Math.max(energy, channelEnergy);
    }
    const rms = Math.sqrt(energy / (end - offset));
    blocks.push(rms);
    peak = Math.max(peak, rms);
  }
  return { blocks, threshold: Math.max(1e-7, peak * 0.05), step: samples / buffer.sampleRate };
}

export function selectAudibleSegment(buffers, { seconds = 5, segment = 'intro', random = Math.random, startSec = 0 } = {}) {
  if (!buffers.length || !Number.isFinite(seconds) || seconds <= 0) throw new Error('音频片段时长无效');
  const end = Math.min(...buffers.map(buffer => buffer.duration));
  const start = startSec >= 0 && startSec < end ? startSec : 0;
  const duration = end - start;
  // A listening mode is a fixed playback window. Silence inside a line must not
  // shorten the question, otherwise the UI timer and the actual audio diverge.
  if (segment === 'window') {
    if (duration < seconds - 0.02) throw new Error('音频片段不足当前试听时长');
    return { offset: start, duration: seconds };
  }
  const step = 0.025;
  const channels = buffers.map(buffer => timeBlocks(buffer, step, Math.floor(start * buffer.sampleRate)));
  const audible = Array.from({ length: Math.ceil(duration / step) }, (_, index) => channels.every(track =>
    (track.blocks[Math.floor((index + 0.5) * step / track.step)] ?? 0) >= track.threshold));
  const maxPause = Math.round(0.15 / step);
  for (let index = 1; index < audible.length; index++) {
    if (audible[index] || !audible[index - 1]) continue;
    let end = index;
    while (end < audible.length && !audible[end] && end - index <= maxPause) end++;
    if (audible[end] && end - index <= maxPause) audible.fill(true, index, end);
  }
  const offsets = [];
  let length = 0;
  const requested = Math.ceil(seconds / step);
  for (let i = audible.length - 1; i >= 0; i--) {
    length = audible[i] ? length + 1 : 0;
    if (length) offsets.push({ offset: i * step, length });
  }
  if (!offsets.length) throw new Error('音频中没有可播放的有声片段');
  const longest = offsets.reduce((max, row) => Math.max(max, row.length), 0);
  const minimum = segment === 'random' ? requested : Math.min(requested, Math.ceil(0.4 / step));
  const sufficient = offsets.filter(row => row.length >= Math.min(minimum, longest)).reverse();
  const selected = segment === 'random' ? sufficient[Math.floor(random() * sufficient.length)] ?? sufficient[0] : sufficient[0];
  return { offset: start + selected.offset, duration: Math.min(seconds, selected.length * step, duration - selected.offset) };
}

function waitForMedia(element, event, ready, signal) {
  checkCancelled(signal);
  if (ready()) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const finish = error => {
      element.removeEventListener(event, loaded);
      element.removeEventListener('error', failed);
      signal.removeEventListener('abort', cancelled);
      if (error) reject(error);
      else resolve();
    };
    const loaded = () => { if (ready()) finish(); };
    const failed = () => finish(new Error('流式音频加载失败'));
    const cancelled = () => finish(cancellationReason(signal));
    element.addEventListener(event, loaded);
    element.addEventListener('error', failed);
    signal.addEventListener('abort', cancelled, { once: true });
  });
}

// Keep optional accompaniment in sync from the first sample without letting
// a stalled music request consume the player's answer time.

export class BattleAudioEngine {
  constructor({ context, fetcher = globalThis.fetch?.bind(globalThis), maxBytes = 64 * 1024 * 1024,
    maxEntries = 12, ttlMs = 60_000, createMedia = () => new Audio() } = {}) {
    this.context = context;
    this.fetcher = fetcher;
    this.createMedia = createMedia;
    this.maxBytes = maxBytes;
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
    this.cache = new Map();
    this.trackGains = new WeakMap();
    this.bufferMeta = new WeakMap();
    this.resolved = new Map();
    this.windows = new WeakMap();
    this.activations = new Set();
    this.cacheBytes = 0;
    this.playing = null;
    this.okeVolume = 0;
    this.revision = 0;
  }

  ensureContext() {
    if (!this.context) {
      const AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext;
      if (!AudioContext) throw new Error('浏览器不支持Web Audio');
      this.context = new AudioContext();
    }
    if (!this.analyser) {
      this.analyser = this.context.createAnalyser();
      this.analyser.fftSize = 2048;
      this.output = this.context.createGain();
      if (!this.context.createWaveShaper) {
        this.compressor = this.context.createDynamicsCompressor();
        this.compressor.threshold.value = -12;
        this.compressor.knee.value = 16;
        this.compressor.ratio.value = 2;
        this.compressor.attack.value = 0.008;
        this.compressor.release.value = 0.18;
      } else {
        const limiter = this.compressor = this.context.createWaveShaper();
        limiter.oversample = '2x';
        limiter.curve = Float32Array.from({ length: 8193 }, (_, i) => {
          const x = (i - 4096) / 4096;
          const excess = Math.max(0, Math.abs(x) - 0.76);
          return excess ? Math.sign(x) * (0.76 + 0.07 * Math.tanh(excess / 0.07)) : x;
        });
      }
      this.analyser.connect(this.compressor);
      this.compressor.connect(this.output);
      this.output.connect(this.context.destination);
      this.output.gain.value = this.muted ? 0 : 1;
    }
    return this.context;
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.output) this.output.gain.value = muted ? 0 : 1;
    for (const element of this.playing?.media ?? []) element.muted = Boolean(muted || (element === this.playing?.backing && !this.okeVolume));
  }

  async resume() {
    const context = this.ensureContext();
    if (context.state === 'suspended' || context.state === 'interrupted') {
      const resume = context.resume();
      let timer;
      try {
        await Promise.race([
          resume,
          new Promise((_, reject) => { timer = setTimeout(() => reject(new DOMException('恢复播放超时', 'TimeoutError')), 4000); }),
        ]);
      } finally { clearTimeout(timer); }
    }
  }

  evict(key) {
    const entry = this.cache.get(key);
    clearTimeout(entry?.timer);
    this.cacheBytes -= entry?.bytes ?? 0;
    this.cache.delete(key);
  }

  prefetch(urls) {
    for (const url of urls) void this.load(url, true, 'low').catch(() => {});
  }

  windowFor(buffers, start, seconds) {
    const previous = this.windows.get(buffers[0]);
    if (previous?.start === start && seconds === previous.seconds && previous.second === buffers[1]) return previous;
    const offset = audibleStart(buffers, start, seconds);
    const gains = buffers.map(b => weightedGain(b, offset, seconds));
    const window = { offset, start, seconds, gains, second: buffers[1] };
    this.windows.set(buffers[0], window);
    return window;
  }

  async prepare({ tracks, oke, seconds, playToEnd }, onProgress) {
    if (playToEnd) return;
    // Only the active question may retain buffers outside the LRU.
    const prepared = this.resolved = new Map();
    let ready = 0;
    const loadTrack = async url => {
      const pending = this.load(url, true);
      const entry = this.cache.get(url);
      const buffer = await pending;
      const offset = entry?.sliced ? 0 : entry?.startSec || 0;
      if (!entry || buffer.duration - offset < seconds - 0.02) throw new RangeError('试听片段不完整');
      if (this.resolved !== prepared || entry.controller.signal.aborted) throw new Error('试听需要重新准备');
      prepared.set(url, { buffer, signedStart: entry.startSec, sliced: entry.sliced });
      return { buffer, offset };
    };
    if (oke) void loadTrack(oke).catch(() => null);
    const loaded = await Promise.all(tracks.map(async url => {
      const track = await loadTrack(url);
      onProgress?.(++ready / tracks.length);
      return track;
    }));
    if (loaded.every(t => t.offset === loaded[0].offset)) this.windowFor(loaded.map(t => t.buffer), loaded[0].offset, seconds);
  }

  load(url, prefetch = false, priority = 'high') {
    const cached = this.cache.get(url);
    if (cached?.pending || cached?.expires > Date.now()) {
      this.cache.delete(url);
      this.cache.set(url, cached);
      return cached.promise;
    }
    this.evict(url);
    const controller = new AbortController();
    const entry = { controller, pending: true, bytes: 0, prefetched: prefetch };
    // Keep a bounded queue. A prefetch must never turn into a user-facing
    // "try again later" error merely because another request is decoding.
    if ([...this.cache.values()].filter(value => value.pending).length >= this.maxEntries) {
      const stale = [...this.cache.entries()].find(([, value]) => value.pending && value.prefetched);
      if (stale) {
        stale[1].controller.abort();
        this.evict(stale[0]);
      }
      else return Promise.reject(new Error('音频正在准备，请稍候'));
    }
    const timeout = setTimeout(() => controller.abort(), 12000);
    entry.promise = this.fetcher(prefetch ? url + '&prefetch=1' : url, {
      priority, credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
    })
      .then(async response => {
        if (!response.ok) throw Object.assign(new Error('音频加载失败'), { status: response.status });
        const start = response.headers?.get('X-Battle-Start-Sec') ?? null;
        entry.startSec = start === null ? null : Number(start);
        entry.sliced = response.headers?.get('X-Battle-Sliced') === '1';
        const downloadLimit = 64 * 1024 * 1024;
        if (Number(response.headers?.get('content-length')) > downloadLimit) {
          await response.body?.cancel();
          throw new Error('音频文件过大');
        }
        const bytes = await response.arrayBuffer();
        if (bytes.byteLength > downloadLimit) throw new Error('音频文件过大');
        checkCancelled(controller.signal);
        return this.ensureContext().decodeAudioData(bytes);
      })
      .then(async buffer => {
        checkCancelled(controller.signal);
        this.bufferMeta.set(buffer, { signedStart: entry.startSec, sliced: entry.sliced });
        if (this.cache.get(url) !== entry) return buffer;
        this.trackGains.set(buffer, buffer.sampleRate >= 8000
          ? weightedGain(buffer, entry.sliced ? 0 : entry.startSec || 0, Math.min(buffer.duration, 12))
          : await decodedGain(buffer, controller.signal));
        checkCancelled(controller.signal);
        if (this.cache.get(url) !== entry) return buffer;
        entry.pending = false;
        entry.bytes = buffer.length * buffer.numberOfChannels * Float32Array.BYTES_PER_ELEMENT;
        entry.expires = Date.now() + this.ttlMs;
        entry.timer = setTimeout(() => { if (this.cache.get(url) === entry) this.evict(url); }, this.ttlMs);
        entry.timer.unref?.();
        this.cacheBytes += entry.bytes;
        for (const [key, value] of this.cache) if (value.expires <= Date.now()) this.evict(key);
        for (const [key, value] of this.cache) {
          if (this.cache.size <= this.maxEntries && this.cacheBytes <= this.maxBytes) break;
          if (!value.pending) this.evict(key);
        }
        return buffer;
      }).catch(error => {
        if (this.cache.get(url) === entry) this.evict(url);
        throw error;
      }).finally(() => clearTimeout(timeout));
    this.cache.set(url, entry);
    return entry.promise;
  }

  async playbackTrack(url, revision, prepared = false) {
    if (prepared) {
      const entry = this.cache.get(url);
      const ready = this.resolved.get(url);
      if (!entry && !ready) throw new Error('试听需要重新准备');
      const buffer = ready?.buffer ?? await entry.promise;
      const meta = this.bufferMeta.get(buffer) || entry || ready;
      return { buffer, signedStart: meta.startSec ?? meta.signedStart, sliced: meta.sliced };
    }
    const wasPrefetched = this.cache.get(url)?.prefetched;
    const originalEntry = this.cache.get(url);
    let buffer;
    try { buffer = await this.load(url); }
    catch (error) {
      if (revision === this.revision && wasPrefetched && !this.cache.has(url)) buffer = await this.load(url);
      else throw error;
    }
    if (revision !== this.revision) return { buffer };
    const entry = this.cache.get(url) || originalEntry;
    const meta = this.bufferMeta.get(buffer);
    if (entry?.prefetched) {
      if (!entry.activation) {
        const controller = new AbortController();
        this.activations.add(controller);
        const timeout = setTimeout(() => controller.abort(new DOMException('音频激活超时', 'TimeoutError')), 12000);
        entry.activation = this.fetcher(url + '&play=1&buffered=1', {
          credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
        }).then(async response => {
          if (!response.ok) throw new Error('无法开始播放本题音频');
          if (response.status !== 204) await response.body?.cancel();
        }).finally(() => {
          clearTimeout(timeout);
          this.activations.delete(controller);
        }).catch(error => {
          if (entry.activation) {
            delete entry.activation;
            entry.prefetched = true;
          }
          throw error;
        });
        void entry.activation.catch(() => {});
      }
      // The current track must never be selected as a disposable prefetch.
      entry.prefetched = false;
    }
    return { buffer, signedStart: meta?.signedStart ?? entry?.startSec, sliced: meta?.sliced ?? entry?.sliced, activation: entry?.activation };
  }

  beatClock() {
    return this.playing?.beat?.();
  }

  // Scheduling a source is not playback. Keep the answer panel closed until
  // the audio clock crosses the scheduled start, even after a reconnect.
  async playPrepared(clip, delaySec, catchUp = false) {
    const context = this.ensureContext();
    const pending = this.play({ ...clip, prepared: true, startAt: context.currentTime + delaySec, catchUp });
    const revision = this.revision;
    const playback = await pending;
    if (!playback) return null;
    while (revision === this.revision && context.currentTime < playback.startsAt) {
      if (context.state !== 'running') throw new DOMException('需要恢复播放', 'NotAllowedError');
      await new Promise(resolve => setTimeout(resolve, Math.max(4, (playback.startsAt - context.currentTime) * 1000)));
    }
    return revision === this.revision ? playback : null;
  }

  async play({ tempo, tracks, oke, seconds = 5, segment = 'intro', random, onEnded, elapsedSec = 0, startAt, prepared = false, catchUp = false,
    playToEnd = false, speech = false, startSec = 0, expectedDuration, onProgress, onError } = {}) {
    if (!Array.isArray(tracks) || ![1, 2].includes(tracks.length)) throw new Error('请选择1或2条音轨');
    if (playToEnd && !speech) return this.playStream({ tempo, tracks, oke, startSec, elapsedSec, expectedDuration, onEnded, onProgress, onError });
    this.resetPlayback(new Set([...tracks, oke]));
    const revision = this.revision;
    const context = this.ensureContext();
    await this.resume();
    if (revision !== this.revision) return null;
    let audio;
    const loadBacking = () => typeof oke === 'string'
      ? this.playbackTrack(oke, revision, prepared && (this.cache.has(oke) || this.resolved.has(oke))).catch(() => null) : Promise.resolve({ buffer: oke });
    const backingReady = oke && loadBacking();
    try {
      audio = await Promise.all(tracks.map(track => typeof track === 'string' ? this.playbackTrack(track, revision, prepared) : { buffer: track }));
    } catch (error) {
      if (revision !== this.revision) return null;
      this.stop();
      throw error;
    }
    if (revision !== this.revision) return null;
    const buffers = audio.map(track => track.buffer);
    const primary = audio[0];
    const primaryOrigin = playToEnd ? startSec : primary.signedStart ?? 0;
    const signedStart = primary.sliced ? 0 : primaryOrigin;
    const mixedTimeline = !playToEnd && audio.some(track => Boolean(track.sliced) !== Boolean(primary.sliced) ||
      (track.signedStart ?? 0) !== primaryOrigin);
    const timelineBuffers = mixedTimeline
      ? audio.map(track => timelineBuffer(track.buffer, track.sliced ? primaryOrigin - (track.signedStart ?? 0) : primaryOrigin))
      : buffers;
    if (playToEnd) seconds = primary.buffer.duration - signedStart;
    const exam = !playToEnd && segment === 'window' && primary.buffer.sampleRate >= 8000
      ? this.windowFor(timelineBuffers, mixedTimeline ? 0 : signedStart, seconds) : null;
    // A slow ready acknowledgement must never seek into a fresh clip.
    // Only a player returning to an already started round needs to seek.
    const when = Math.max(context.currentTime + (prepared ? 0.06 : 0.02), startAt ?? 0);
    if (catchUp && startAt != null) elapsedSec = Math.max(0, when - startAt);
    const { offset, duration: selectedDuration } = segment === 'window'
      ? { offset: (exam?.offset ?? (mixedTimeline ? 0 : signedStart)) + elapsedSec,
          duration: Math.min(seconds, ...(mixedTimeline ? timelineBuffers.map(buffer => buffer.duration) : buffers.map(buffer => buffer.duration - signedStart))) - elapsedSec }
      : selectAudibleSegment(timelineBuffers, {
        seconds, segment: primary.signedStart == null ? segment : 'intro', random, startSec: mixedTimeline ? 0 : signedStart,
      });
    const globalOffset = mixedTimeline ? primaryOrigin + offset : offset;
    const duration = mixedTimeline ? Math.min(selectedDuration, ...audio.map(track => {
      const sourceStart = globalOffset - (track.sliced ? track.signedStart ?? 0 : 0);
      return track.buffer.duration - sourceStart;
    })) : selectedDuration;
    if (elapsedSec >= seconds) return null;
    if (!(duration > 0)) throw new Error('音频片段时长无效');
    // Playback can start from the decoded buffer while the server acknowledges activation.
    const activation = Promise.all(audio.map(track => track.activation));
    void activation.catch(() => {});
    const sources = [];
    const nodes = [];
    const mix = oke ? context.createGain() : this.analyser;
    if (oke) { mix.connect(this.analyser); nodes.push(mix); }
    const add = (buffer, destination, length, from = offset, at = when, voice = buffers.indexOf(buffer)) => {
      const source = context.createBufferSource();
      const level = context.createGain();
      const measured = exam?.gains[voice] ?? (buffer.sampleRate >= 8000
        ? weightedGain(buffer,from,length) : this.trackGains.get(buffer) ?? normalizationGain(buffer));
      const gain = measured * (voice < 0 ? backingLevel : buffers.length === 2 ? duetGain(buffer,from,length) : 1);
      shapePeaks(level.gain,buffer,from,length,at,gain,voice<0 ? .32 : buffers.length===2 ? .45 : oke ? .59 : .75);
      source.buffer = buffer;
      source.connect(level);
      level.connect(destination);
      source.start(at, from, length);
      sources.push(source);
      nodes.push(level);
    };
    for (const [index, buffer] of buffers.entries()) {
      if (buffers.length === 2 && context.createStereoPanner) {
        const panner = context.createStereoPanner();
        panner.pan.value = index === 0 ? -spread : spread;
        panner.connect(mix);
        nodes.push(panner);
        const from = mixedTimeline ? globalOffset - (audio[index].sliced ? audio[index].signedStart ?? 0 : 0) : offset;
        add(buffer, panner, duration, from, when, index);
      } else {
        const from = mixedTimeline ? globalOffset - (audio[index].sliced ? audio[index].signedStart ?? 0 : 0) : offset;
        add(buffer, mix, duration, from, when, index);
      }
    }
    const playing = this.playing = { sources, nodes };
    playing.position = () => (primary.sliced ? primary.signedStart ?? 0 : 0) + offset + Math.max(0,context.currentTime-when);
    if (onProgress) playing.timer = setInterval(() => {
      const positionSec = Math.min(seconds,elapsedSec+Math.max(0,context.currentTime-when));
      onProgress({positionSec,durationSec:seconds,progress:positionSec/seconds});
    },80);
    if (tempo) playing.beat = () => {
      const t = context.currentTime - when;
      return t >= 0 && t < duration ? { ...tempo, seconds: startSec + offset - (mixedTimeline ? 0 : signedStart) + t } : null;
    };
    if (backingReady) void backingReady.then(backing => {
      backing?.activation?.catch(() => {});
      if (playing !== this.playing || !backing?.buffer) return;
      const at = Math.max(context.currentTime, when);
      const late = at - when;
      const backingStart = backing.sliced ? backing.signedStart ?? 0 : 0;
      const backingTimelineOffset = mixedTimeline ? globalOffset : primary.sliced ? primaryOrigin + offset : offset;
      const from = Math.max(0, backingTimelineOffset - backingStart) + late;
      const length = Math.min(duration - late, backing.buffer.duration - from);
      if (!(length > 0)) return;
      const gain = playing.okeGain = context.createGain();
      gain.gain.value = this.okeVolume;
      gain.connect(mix);
      playing.mix = mix;
      mix.gain.setValueAtTime(mixTrim(this.okeVolume),at);
      nodes.push(gain);
      add(backing.buffer, gain, length, from, at);
    }).catch(() => {});
    sources[0].onended = () => {
      if (revision !== this.revision) return;
      this.disconnectPlayback();
      onEnded?.();
    };
    try { await activation; }
    catch (error) {
      if (revision !== this.revision) return null;
      this.stop();
      throw error;
    }
    return revision === this.revision ? { offset, duration, startsAt: when } : null;
  }

  async playStream({ tempo, tracks, oke, startSec, elapsedSec = 0, expectedDuration, onEnded, onProgress, onError }) {
    this.resetPlayback();
    const revision = this.revision;
    const controller = new AbortController();
    const { signal } = controller;
    const media = [...tracks, ...(oke ? [oke] : [])].map(() => this.createMedia());
    const vocals = media.slice(0, tracks.length);
    const backing = oke ? media[media.length-1] : null;
    const playing = { controller, media, sources: [], nodes: [], backing };
    this.playing = playing;
    const timeout = setTimeout(() => controller.abort(new Error('流式音频准备超时')), 12_000);
    try {
      // Native playback remains available when the Web Audio graph or CORS is unavailable.
      let context;
      try {
        const graph = this.ensureContext();
        if (graph.state === 'running') context = graph;
      } catch { /* Native playback also works without Web Audio. */ }
      checkCancelled(signal);
      const mixBus = context && backing ? context.createGain() : this.analyser;
      if (context && backing) {
        mixBus.connect(this.analyser);
        playing.nodes.push(mixBus);
      }
      // Level long practice streams gradually without buffering entire songs.
      const followLevel = (input, level, stem) => {
        if (globalThis.UmaPlayer?.followStream) {
          const stop = globalThis.UmaPlayer.followStream(context,input,level,stem);
          signal.addEventListener('abort',stop,{once:true});
          return;
        }
        const monitor = context.createAnalyser();
        if (!monitor.getFloatTimeDomainData) return;
        monitor.fftSize = 4096;
        const samples = new Float32Array(monitor.fftSize);
        input.connect(monitor);
        playing.nodes.push(monitor);
        const timer = setInterval(() => {
          monitor.getFloatTimeDomainData(samples);
          let power = 0;
          for (const x of samples) power += x*x;
          const rms = Math.sqrt(power / samples.length);
          if (rms < 0.008) return;
          const target = Math.min(3, Math.max(0.15, 0.085 / rms)) * stem;
          level.gain.setTargetAtTime(target, context.currentTime, 0.45);
        }, 100);
        signal.addEventListener('abort', () => clearInterval(timer), { once: true });
      };
      const prepareMedia = async (element, index) => {
        const url = [...tracks, oke][index];
        element.preload = 'auto';
        const metadata = async () => {
          element.src = url;
          await waitForMedia(element, 'loadedmetadata', () => element.readyState >= 1, signal);
        };
        element.crossOrigin = 'anonymous';
        let useGraph = Boolean(context?.createMediaElementSource);
        try { await metadata(); }
        catch (error) {
          checkCancelled(signal);
          const location = globalThis.location;
          const crossOrigin = location && new URL(url, location.href).origin !== location.origin;
          if (!crossOrigin) throw error;
          element.removeAttribute('crossorigin');
          useGraph = false;
          await metadata();
        }
        if (expectedDuration > 0 && element.duration < expectedDuration - 2) throw new Error('完整音频暂不可用');
        if (element === backing && element.duration <= startSec) { element.currentTime = element.duration; return; }
        if (!(element.duration > startSec)) throw new Error('流式音频起点超出范围');
        const seekTo = Math.min(startSec + elapsedSec, Math.max(startSec, element.duration - 0.05));
        if (seekTo > 0) {
          element.currentTime = seekTo;
          await waitForMedia(element, 'seeked', () => !element.seeking, signal);
        }
        if (useGraph) {
          try {
            const input = context.createMediaElementSource(element);
            const source = context.createGain();
            source.gain.value = element === backing ? 0.26 : vocals.length === 2 ? 0.44 : 0.6;
            input.connect(source);
            followLevel(input, source, element === backing ? backingLevel : vocals.length === 2 ?
              Math.SQRT1_2 / Math.sqrt(1 + Math.sin(spread * Math.PI/2)) : 1);
            playing.nodes.push(input, source);
            if (element === backing) {
              const level = context.createGain();
              level.gain.value = this.okeVolume;
              level.connect(mixBus);
              playing.mix = mixBus;
              mixBus.gain.value = mixTrim(this.okeVolume);
              playing.nodes.push(level);
              playing.okeGain = level;
              source.connect(level);
            } else if (vocals.length === 2 && context.createStereoPanner) {
              const panner = context.createStereoPanner();
              panner.pan.value = index === 0 ? -spread : spread;
              panner.connect(mixBus);
              playing.nodes.push(panner);
              source.connect(panner);
            } else source.connect(mixBus);
          } catch { /* Native playback covers unsupported media nodes. */ }
        }
      };
      const mix = () => {
        if (!backing || playing.okeGain) return;
        backing.muted = Boolean(this.muted || !this.okeVolume);
        backing.volume = this.okeVolume;
      };
      const startBacking = async () => {
        if (!playing.backingReady || vocals[0].currentTime >= backing.duration || signal.aborted) return;
        if (Math.abs(backing.currentTime - vocals[0].currentTime) > 0.05) {
          backing.currentTime = vocals[0].currentTime;
          await waitForMedia(backing, 'seeked', () => !backing.seeking, signal);
        }
        checkCancelled(signal);
        await backing.play();
      };
      if (backing) void prepareMedia(backing, tracks.length).then(async () => {
        checkCancelled(signal);
        playing.backingReady = true;
        mix();
        if (!vocals[0].paused) await startBacking();
      }).catch(() => {});
      await Promise.all(vocals.map(prepareMedia));
      // startBacking seeks to the vocal clock when it becomes available.
      checkCancelled(signal);
      if (backing) playing.enableBacking = () => {
        mix();
        if (backing.paused) void startBacking().catch(() => {});
      };
      const clock = vocals.reduce((longest, element) => element.duration > longest.duration ? element : longest);
      playing.position = () => clock.currentTime;
      if (tempo) playing.beat = () => clock.paused ? null : { ...tempo, seconds: clock.currentTime };
      const duration = clock.duration - startSec;
      const update = () => {
        const positionSec = Math.max(0, clock.currentTime - startSec);
        for (const element of media) {
          if (element !== clock && !element.paused && !element.ended && !element.seeking && clock.currentTime < element.duration &&
              Math.abs(element.currentTime - clock.currentTime) > 0.2) element.currentTime = clock.currentTime;
        }
        onProgress?.({ positionSec, durationSec: duration, progress: Math.min(1, positionSec / duration) });
      };
      const ended = () => {
        if (!vocals.every(element => element.ended)) return;
        this.disconnectPlayback();
        onProgress?.({ positionSec: duration, durationSec: duration, progress: 1 });
        onEnded?.();
      };
      clock.addEventListener('timeupdate', update, { signal });
      for (const element of vocals) element.addEventListener('ended', ended, { signal });
      const aborted = new Promise((_, reject) => signal.addEventListener('abort', () => reject(cancellationReason(signal)), { once: true }));
      const starts = vocals.map(element => element.play());
      for (const element of media) {
        element.muted = Boolean(this.muted);
        if (element === backing && !playing.okeGain) {
          element.volume = this.okeVolume;
          element.muted = Boolean(this.muted || !this.okeVolume);
        }
      }
      if (playing.backingReady) void startBacking().catch(() => {});
      await Promise.race([Promise.all(starts), aborted]);
      const positions = new Map();
      const watchdog = setInterval(() => {
        for (const element of vocals) {
          const last = positions.get(element);
          const stalled = element.ended || element.currentTime !== last?.time ? 0 : (last?.stalled ?? 0) + 1;
          const paused = element.paused && !element.ended ? (last?.paused ?? 0) + 1 : 0;
          positions.set(element, { time: element.currentTime, stalled, paused });
          if (stalled >= 12 || paused >= 12) {
            this.disconnectPlayback();
            onError?.(new Error('播放停滞，请重试'));
            break;
          }
        }
      }, 1000);
      signal.addEventListener('abort', () => clearInterval(watchdog), { once: true });
      for (const element of vocals) {
        element.addEventListener('error', () => {
          this.disconnectPlayback();
          onError?.(new Error('播放中断'));
        }, { signal });
      }
      update();
      return { offset: startSec, duration };
    } catch (error) {
      if (revision !== this.revision) return null;
      this.stop();
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  setOkeVolume(value) {
    this.okeVolume = Math.min(1, Math.max(0, Number(value) || 0));
    if (this.okeVolume) this.playing?.enableBacking?.();
    const gain = this.playing?.okeGain?.gain;
    if (gain) gain.setTargetAtTime(this.okeVolume, this.context.currentTime, 0.015);
    const trim = this.playing?.mix?.gain;
    if (trim) {
      const now = this.context.currentTime;
      trim.setValueAtTime(trim.value, now);
      trim.linearRampToValueAtTime(mixTrim(this.okeVolume), now + 0.04);
    }
    const backing = this.playing?.backing;
    if (backing && !this.playing?.okeGain) {
      backing.volume = this.okeVolume;
      backing.muted = Boolean(this.muted || !this.okeVolume);
    }
  }

  getFrequencyData(target = new Uint8Array(this.analyser?.frequencyBinCount ?? 0)) {
    this.analyser?.getByteFrequencyData(target);
    return target;
  }

  getWaveformData(target = new Uint8Array(this.analyser?.fftSize ?? 0)) {
    this.analyser?.getByteTimeDomainData(target);
    return target;
  }

  stop({ keepPrefetch = false } = {}) {
    this.resolved = new Map();
    this.resetPlayback(new Set(), keepPrefetch);
  }

  resetPlayback(keep = new Set(), keepPrefetch = keep.size > 0) {
    this.revision++;
    for (const controller of this.activations) controller.abort();
    this.activations.clear();
    for (const [key, entry] of this.cache) {
      if (!entry.pending || keep.has(key) || (keepPrefetch && entry.prefetched)) continue;
      entry.controller.abort();
      this.evict(key);
    }
    this.disconnectPlayback();
  }

  disconnectPlayback() {
    const playing = this.playing;
    this.playing = null;
    if (!playing) return;
    clearInterval(playing.timer);
    playing.controller?.abort();
    for (const element of playing.media ?? []) {
      element.pause();
      element.removeAttribute('src');
      element.load();
    }
    for (const source of playing.sources) {
      source.onended = null;
      try { source.stop(); } catch { /* The source may have ended already. */ }
      source.disconnect();
    }
    for (const node of playing.nodes) node.disconnect();
  }

  clearCache() {
    for (const [key, entry] of this.cache) {
      entry.controller.abort();
      this.evict(key);
    }
    this.resolved.clear();
  }

  async dispose() {
    this.stop();
    this.clearCache();
    this.analyser?.disconnect();
    this.compressor?.disconnect();
    this.output?.disconnect();
    this.sfxGain?.disconnect();
    if (this.context && this.context.state !== 'closed') await this.context.close();
    this.analyser = null;
    this.context = null;
  }
}
