function timeBlocks(buffer, blockSeconds) {
  const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
  const samples = Math.max(1, Math.round(buffer.sampleRate * blockSeconds));
  const blocks = [];
  let peak = 0;
  for (let offset = 0; offset < buffer.length; offset += samples) {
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

export function selectAudibleSegment(buffers, { seconds = 5, segment = 'intro', random = Math.random } = {}) {
  if (!buffers.length || !Number.isFinite(seconds) || seconds <= 0) throw new Error('音频片段时长无效');
  const duration = Math.min(...buffers.map(buffer => buffer.duration));
  const step = 0.025;
  const channels = buffers.map(buffer => timeBlocks(buffer, step));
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
  return { offset: selected.offset, duration: Math.min(seconds, selected.length * step, duration - selected.offset) };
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
      this.analyser.connect(this.context.destination);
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

  load(url) {
    const cached = this.cache.get(url);
    if (cached?.pending || cached?.expires > Date.now()) {
      this.cache.delete(url);
      this.cache.set(url, cached);
      return cached.promise;
    }
    this.evict(url);
    const controller = new AbortController();
    const entry = { controller, pending: true, bytes: 0 };
    if ([...this.cache.values()].filter(value => value.pending).length >= Math.max(3, this.maxEntries)) {
      return Promise.reject(new Error('正在加载的音轨过多，请稍后重试'));
    }
    entry.promise = this.fetcher(url, { credentials: 'same-origin', cache: 'no-store', signal: controller.signal })
      .then(async response => {
        if (!response.ok) throw new Error('音频加载失败');
        return this.ensureContext().decodeAudioData(await response.arrayBuffer());
      })
      .then(buffer => {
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
      });
    this.cache.set(url, entry);
    return entry.promise;
  }

  async play({ tracks, oke, seconds = 5, segment = 'intro', random } = {}) {
    if (!Array.isArray(tracks) || ![1, 2].includes(tracks.length)) throw new Error('请选择1或2条音轨');
    this.stop();
    const revision = this.revision;
    const context = this.ensureContext();
    await this.resume();
    if (revision !== this.revision) return null;
    const [buffers, accompaniment] = await Promise.all([
      Promise.all(tracks.map(track => typeof track === 'string' ? this.load(track) : track)),
      typeof oke === 'string' ? this.load(oke).catch(() => undefined) : oke,
    ]);
    if (revision !== this.revision) return null;
    const { offset, duration } = selectAudibleSegment(buffers, { seconds, segment, random });
    const sources = [];
    const nodes = [];
    const when = context.currentTime + 0.02;
    const add = (buffer, destination, length) => {
      const source = context.createBufferSource();
      source.buffer = buffer;
      source.connect(destination);
      source.start(when, offset, length);
      sources.push(source);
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
    if (accompaniment?.duration > offset) {
      okeGain = context.createGain();
      okeGain.gain.value = this.okeVolume;
      okeGain.connect(this.analyser);
      nodes.push(okeGain);
      add(accompaniment, okeGain, Math.min(duration, accompaniment.duration - offset));
    }
    this.playing = { sources, nodes, okeGain };
    sources[0].onended = () => { if (revision === this.revision) this.stop(); };
    return { offset, duration, startsAt: when };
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

  stop() {
    this.revision++;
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
    this.stop();
    this.clearCache();
    this.analyser?.disconnect();
    if (this.context && this.context.state !== 'closed') await this.context.close();
    this.analyser = null;
    this.context = null;
  }
}
