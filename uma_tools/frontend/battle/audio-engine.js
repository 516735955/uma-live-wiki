let activeEngine;
let sfxMuted = false;
let sfxContext;
const sfxNotes = {
  tap: [660], perfect: [523, 659, 784, 1047], great: [440, 659, 880],
  wrong: [330, 247], combo: [659, 784, 988, 1319], finish: [523, 659, 784, 1047, 1319],
};

export function setSfxMuted(muted) {
  sfxMuted = Boolean(muted);
  sfxContext?.sfxGain?.gain.setValueAtTime(sfxMuted ? 0 : 1, sfxContext.context.currentTime);
  activeEngine?.sfxGain?.gain.setValueAtTime(sfxMuted ? 0 : 1, activeEngine.context.currentTime);
}

export function playBattleSfx(kind) {
  if (sfxMuted || !Object.hasOwn(sfxNotes, kind)) return;
  const AudioContext = globalThis.AudioContext ?? globalThis.webkitAudioContext;
  const engine = activeEngine ?? (AudioContext ? (sfxContext ??= { context: new AudioContext() }) : null);
  const context = activeEngine?.ensureContext() ?? engine?.context;
  if (!context) return;
  if (context.state === 'suspended') void context.resume().catch(() => {});
  if (!engine.sfxGain) {
    engine.sfxGain = context.createGain();
    engine.sfxGain.connect(engine.compressor ?? context.destination);
  }
  for (const [index, pitch] of sfxNotes[kind].entries()) {
    const when = context.currentTime + index * 0.055;
    const oscillator = context.createOscillator();
    const envelope = context.createGain();
    oscillator.type = 'triangle';
    oscillator.frequency.value = pitch;
    envelope.gain.setValueAtTime(0, when);
    envelope.gain.linearRampToValueAtTime(0.08, when + 0.008);
    envelope.gain.exponentialRampToValueAtTime(0.001, when + 0.13);
    oscillator.connect(envelope);
    envelope.connect(engine.sfxGain);
    oscillator.onended = () => { oscillator.disconnect(); envelope.disconnect(); };
    oscillator.start(when);
    oscillator.stop(when + 0.14);
  }
}

export function normalizationGain(buffer) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, index) => buffer.getChannelData(index));
  let peak = 0;
  let squares = 0;
  let audibleFrames = 0;
  for (let frame = 0; frame < (channels[0]?.length ?? 0); frame++) {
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

export function prefetchBattleAudio(urls) {
  activeEngine?.prefetch(urls);
}

function timeBlocks(buffer, blockSeconds, start) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const samples = Math.max(1, Math.round(buffer.sampleRate * blockSeconds));
  const blocks = [];
  let peak = 0;
  for (let offset = start; offset < buffer.length; offset += samples) {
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

export class BattleAudioEngine {
  constructor({ context, fetcher = globalThis.fetch?.bind(globalThis), maxBytes = 64 * 1024 * 1024,
    maxEntries = 6, ttlMs = 60_000 } = {}) {
    this.context = context;
    this.fetcher = fetcher;
    this.maxBytes = maxBytes;
    this.maxEntries = maxEntries;
    this.ttlMs = ttlMs;
    this.cache = new Map();
    this.trackGains = new WeakMap();
    this.activations = new Set();
    this.cacheBytes = 0;
    this.playing = null;
    this.okeVolume = 0;
    this.revision = 0;
    activeEngine = this;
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
      this.compressor = this.context.createDynamicsCompressor();
      this.compressor.threshold.value = -12;
      this.compressor.knee.value = 16;
      this.compressor.ratio.value = 2;
      this.compressor.attack.value = 0.008;
      this.compressor.release.value = 0.18;
      this.analyser.connect(this.compressor);
      this.compressor.connect(this.context.destination);
    }
    return this.context;
  }

  async resume() {
    const context = this.ensureContext();
    if (context.state === 'suspended') await context.resume();
  }

  evict(key) {
    const entry = this.cache.get(key);
    clearTimeout(entry?.timer);
    this.cacheBytes -= entry?.bytes ?? 0;
    this.cache.delete(key);
  }

  prefetch(urls) {
    for (const url of urls) void this.load(url, true).catch(() => {});
  }

  load(url, prefetch = false) {
    const cached = this.cache.get(url);
    if (cached?.pending || cached?.expires > Date.now()) {
      this.cache.delete(url);
      this.cache.set(url, cached);
      return cached.promise;
    }
    this.evict(url);
    const controller = new AbortController();
    const entry = { controller, pending: true, bytes: 0, prefetched: prefetch };
    if ([...this.cache.values()].filter(value => value.pending).length >= Math.max(3, this.maxEntries)) {
      return Promise.reject(new Error('正在加载的音轨过多，请稍后重试'));
    }
    entry.promise = this.fetcher(prefetch ? url + '&prefetch=1' : url, {
      credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
    })
      .then(async response => {
        if (!response.ok) throw new Error('音频加载失败');
        const start = response.headers?.get('X-Battle-Start-Sec') ?? null;
        entry.startSec = start === null ? null : Number(start);
        entry.sliced = response.headers?.get('X-Battle-Sliced') === '1';
        const bytes = await response.arrayBuffer();
        controller.signal.throwIfAborted();
        return this.ensureContext().decodeAudioData(bytes);
      })
      .then(buffer => {
        controller.signal.throwIfAborted();
        if (this.cache.get(url) !== entry) return buffer;
        this.trackGains.set(buffer, normalizationGain(buffer));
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
      });
    this.cache.set(url, entry);
    return entry.promise;
  }

  async playbackTrack(url, revision) {
    const wasPrefetched = this.cache.get(url)?.prefetched;
    let buffer;
    try { buffer = await this.load(url); }
    catch (error) {
      if (revision === this.revision && wasPrefetched && !this.cache.has(url)) buffer = await this.load(url);
      else throw error;
    }
    if (revision !== this.revision) return { buffer };
    const entry = this.cache.get(url);
    if (entry?.prefetched) {
      if (!entry.activation) {
        const controller = new AbortController();
        this.activations.add(controller);
        entry.activation = this.fetcher(url + '&play=1&buffered=1', {
          credentials: 'same-origin', cache: 'no-store', signal: controller.signal,
        }).then(async response => {
          if (!response.ok) throw new Error('无法开始播放本题音频');
          if (response.status !== 204) await response.body?.cancel();
        }).finally(() => this.activations.delete(controller));
        void entry.activation.catch(() => {});
      }
    }
    return { buffer, signedStart: entry?.startSec, sliced: entry?.sliced, activation: entry?.activation };
  }

  async play({ tracks, oke, seconds = 5, segment = 'intro', random, onEnded } = {}) {
    if (!Array.isArray(tracks) || ![1, 2].includes(tracks.length)) throw new Error('请选择1或2条音轨');
    this.resetPlayback(new Set([...tracks, oke]));
    const revision = this.revision;
    const context = this.ensureContext();
    await this.resume();
    if (revision !== this.revision) return null;
    let audio, backing;
    try {
      [audio, backing] = await Promise.all([
        Promise.all(tracks.map(track => typeof track === 'string' ? this.playbackTrack(track, revision) : { buffer: track })),
        typeof oke === 'string' ? this.playbackTrack(oke, revision).catch(() => undefined) : { buffer: oke },
      ]);
    } catch (error) {
      if (revision !== this.revision) return null;
      this.stop();
      throw error;
    }
    if (revision !== this.revision) return null;
    const buffers = audio.map(track => track.buffer);
    const primary = audio[0];
    const startSec = primary.sliced ? 0 : primary.signedStart ?? 0;
    const { offset, duration } = segment === 'window'
      ? { offset: startSec, duration: Math.min(seconds, ...buffers.map(buffer => buffer.duration - startSec)) }
      : selectAudibleSegment(buffers, {
        seconds, segment: primary.signedStart == null ? segment : 'intro', random, startSec,
      });
    if (!(duration > 0)) throw new Error('音频片段时长无效');
    // Playback can start from the decoded buffer while the server acknowledges activation.
    const activation = Promise.all([...audio.map(track => track.activation), backing?.activation?.catch(() => {})]);
    void activation.catch(() => {});
    const sources = [];
    const nodes = [];
    const when = context.currentTime + 0.02;
    const add = (buffer, destination, length, from = offset) => {
      const source = context.createBufferSource();
      const level = context.createGain();
      const gain = this.trackGains.get(buffer) ?? normalizationGain(buffer);
      const fade = Math.min(0.008, length / 2);
      level.gain.setValueAtTime(0, when);
      level.gain.linearRampToValueAtTime(gain, when + fade);
      level.gain.setValueAtTime(gain, when + length - fade);
      level.gain.linearRampToValueAtTime(0, when + length);
      source.buffer = buffer;
      source.connect(level);
      level.connect(destination);
      source.start(when, from, length);
      sources.push(source);
      nodes.push(level);
    };
    for (const [index, buffer] of buffers.entries()) {
      if (buffers.length === 2 && context.createStereoPanner) {
        const panner = context.createStereoPanner();
        panner.pan.value = index === 0 ? -0.35 : 0.35;
        panner.connect(this.analyser);
        nodes.push(panner);
        add(buffer, panner, duration);
      } else add(buffer, this.analyser, duration);
    }
    let okeGain;
    const accompaniment = backing?.buffer;
    const backingOffset = Math.max(0, offset + (primary.sliced ? primary.signedStart ?? 0 : 0) -
      (backing?.sliced ? backing.signedStart ?? 0 : 0));
    if (accompaniment?.duration > backingOffset) {
      okeGain = context.createGain();
      okeGain.gain.value = this.okeVolume;
      okeGain.connect(this.analyser);
      nodes.push(okeGain);
      add(accompaniment, okeGain, Math.min(duration, accompaniment.duration - backingOffset), backingOffset);
    }
    this.playing = { sources, nodes, okeGain };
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

  setOkeVolume(value) {
    this.okeVolume = Math.min(1, Math.max(0, Number(value) || 0));
    const gain = this.playing?.okeGain?.gain;
    if (gain) gain.setTargetAtTime(this.okeVolume, this.context.currentTime, 0.015);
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
  }

  async dispose() {
    if (activeEngine === this) activeEngine = null;
    this.stop();
    this.clearCache();
    this.analyser?.disconnect();
    this.compressor?.disconnect();
    this.sfxGain?.disconnect();
    if (this.context && this.context.state !== 'closed') await this.context.close();
    this.analyser = null;
    this.context = null;
  }
}
