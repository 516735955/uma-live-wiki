/* Frameless Daylight Acoustic Chronograph & Fluid FFT Visualizer
 * Renders a smooth cubic-interpolated 64-bin real WebAudio FFT ring,
 * dual-track vocal/accompaniment ribbon, and frozen voiceprint cadence bar.
 */
export class BattleVisualizer {
  constructor(canvas, audioEngine, { onEnergy } = {}) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.audio = audioEngine;
    this.onEnergy = onEnergy;
    this.mode = 'radial'; // 'radial' | 'dual' | 'envelope'
    this.state = {
      active: false,
      phase: 'idle', // 'idle' | 'listen' | 'answer' | 'reveal'
      listenProgress: 0,
      answerProgress: 0,
      remainingSec: 0,
      okeVolume: 0,
    };
    this.smoothBins = new Float32Array(64);
    this.envelopeSamples = [];
    this.freqBuf = new Uint8Array(1024);
    this.waveBuf = new Uint8Array(2048);
    this.disposed = false;
    this.reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    this.resize();
    if (window.ResizeObserver) {
      this.ro = new ResizeObserver(() => requestAnimationFrame(() => this.resize()));
      this.ro.observe(canvas);
    }
    this.loop();
  }

  resize() {
    if (this.disposed || !this.canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(220, this.canvas.clientWidth || 380);
    const h = Math.max(180, this.canvas.clientHeight || 250);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.w = w;
    this.h = h;
    this.dpr = dpr;
  }

  setMode(mode) {
    this.mode = mode;
    this.envelopeSamples = [];
  }

  resetEnvelope() {
    this.envelopeSamples = [];
  }

  updateState(patch) {
    Object.assign(this.state, patch);
  }

  sampleAudio() {
    const hasAnalyser = Boolean(this.audio?.analyser);
    if (!hasAnalyser || !this.state.active) {
      for (let i = 0; i < 64; i++) this.smoothBins[i] *= 0.86;
      this.waveBuf.fill(128);
      return 0;
    }
    if (this.freqBuf.length !== this.audio.analyser.frequencyBinCount) {
      this.freqBuf = new Uint8Array(this.audio.analyser.frequencyBinCount);
    }
    if (this.waveBuf.length !== this.audio.analyser.fftSize) {
      this.waveBuf = new Uint8Array(this.audio.analyser.fftSize);
    }
    this.audio.getFrequencyData(this.freqBuf);
    this.audio.getWaveformData(this.waveBuf);
    let sum = 0;
    for (let i = 0; i < 64; i++) {
      const target = (this.freqBuf[i * 2] || 0) / 255;
      this.smoothBins[i] += (target - this.smoothBins[i]) * 0.28;
      sum += this.smoothBins[i];
    }
    const energy = sum / 64;
    if (this.mode === 'envelope' && this.state.phase === 'listen') {
      this.envelopeSamples.push(Math.max(0.08, energy * 1.4));
      if (this.envelopeSamples.length > 72) this.envelopeSamples.shift();
    }
    return energy;
  }

  drawConcentricRing(ctx, cx, cy, r) {
    const start = -Math.PI / 2;

    // Hairline precision racing ticks (60 ticks)
    for (let i = 0; i < 60; i++) {
      const a = start + (i / 60) * Math.PI * 2;
      const major = i % 5 === 0;
      const r0 = r - (major ? 7 : 4);
      const r1 = r - 1;
      ctx.strokeStyle = major ? 'rgba(22, 31, 61, 0.22)' : 'rgba(22, 31, 61, 0.09)';
      ctx.lineWidth = major ? 1.5 : 1;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
      ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
      ctx.stroke();
    }

    // Fluid smooth FFT corona outside the ring
    if (!this.reduced) {
      ctx.beginPath();
      for (let i = 0; i <= 64; i++) {
        const idx = i % 64;
        const a = start + (idx / 64) * Math.PI * 2;
        const amp = this.smoothBins[idx];
        const rad = r + 7 + amp * (r * 0.34);
        const x = cx + Math.cos(a) * rad;
        const y = cy + Math.sin(a) * rad;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
      const grad = ctx.createRadialGradient(cx, cy, r + 4, cx, cy, r * 1.42);
      grad.addColorStop(0, 'rgba(49, 87, 237, 0.16)');
      grad.addColorStop(0.65, 'rgba(255, 123, 22, 0.10)');
      grad.addColorStop(1, 'rgba(255, 123, 22, 0)');
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = 'rgba(49, 87, 237, 0.45)';
      ctx.lineWidth = 1.6;
      ctx.stroke();
    }

    // Subtle track base ring
    ctx.lineWidth = 4.5;
    ctx.strokeStyle = 'rgba(22, 31, 61, 0.08)';
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    // Listen Orange Arc & Answer Cobalt Arc
    ctx.lineCap = 'round';
    if (this.state.listenProgress > 0) {
      ctx.strokeStyle = '#ff7b16';
      ctx.lineWidth = 4.5;
      ctx.beginPath();
      ctx.arc(cx, cy, r, start, start + Math.PI * 2 * Math.min(1, this.state.listenProgress));
      ctx.stroke();
    }
    if (this.state.answerProgress > 0) {
      ctx.strokeStyle = '#3157ed';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, cy, r - 9, start, start + Math.PI * 2 * Math.min(1, this.state.answerProgress));
      ctx.stroke();
    }
  }

  drawDualRibbon(ctx, w, yBase, height) {
    const pad = Math.max(24, w * 0.1);
    const span = w - pad * 2;
    const step = Math.max(1, Math.floor(this.waveBuf.length / span));

    // Vocal track ribbon (Stage Orange)
    ctx.strokeStyle = '#ff7b16';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (let x = 0; x <= span; x += 2) {
      const s = ((this.waveBuf[x * step] ?? 128) - 128) / 128;
      const y = yBase + s * (height * 0.45);
      if (x === 0) ctx.moveTo(pad + x, y);
      else ctx.lineTo(pad + x, y);
    }
    ctx.stroke();

    // Accompaniment / second channel ribbon (Cobalt)
    const scale = Math.max(0.2, this.state.okeVolume || 0.4);
    ctx.strokeStyle = 'rgba(49, 87, 237, 0.72)';
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    for (let x = 0; x <= span; x += 2) {
      const idx = Math.min(this.waveBuf.length - 1, x * step + 14);
      const s = ((this.waveBuf[idx] ?? 128) - 128) / 128;
      const y = yBase - s * (height * 0.36 * scale);
      if (x === 0) ctx.moveTo(pad + x, y);
      else ctx.lineTo(pad + x, y);
    }
    ctx.stroke();
  }

  drawVoiceCadence(ctx, w, yBase, height) {
    const pad = Math.max(24, w * 0.12);
    const bars = 56;
    const innerW = w - pad * 2;
    const barW = Math.max(2.5, innerW / bars - 2.5);
    const samples = this.envelopeSamples;
    for (let i = 0; i < bars; i++) {
      const idx = samples.length ? Math.floor((i / bars) * samples.length) : -1;
      const val = idx >= 0 ? Math.min(1, samples[idx]) : 0.1;
      const bh = Math.max(5, val * height);
      ctx.fillStyle = i / bars <= this.state.listenProgress ? '#ff7b16' : 'rgba(49, 87, 237, 0.24)';
      const x = pad + i * (innerW / bars);
      ctx.beginPath();
      ctx.roundRect(x, yBase - bh / 2, barW, bh, 2);
      ctx.fill();
    }
  }

  loop() {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(() => this.loop());
    if (document.hidden) return;
    const energy = this.sampleAudio();
    this.onEnergy?.(energy);

    const ctx = this.ctx;
    const w = this.w;
    const h = this.h;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, w, h);

    const hasBottomStrip = this.mode === 'dual' || this.mode === 'envelope';
    const cy = hasBottomStrip ? h * 0.42 : h * 0.5;
    const r = Math.min(w * 0.28, (hasBottomStrip ? h * 0.33 : h * 0.36));
    this.drawConcentricRing(ctx, w / 2, cy, r);

    if (this.mode === 'dual') this.drawDualRibbon(ctx, w, h * 0.84, h * 0.22);
    else if (this.mode === 'envelope') this.drawVoiceCadence(ctx, w, h * 0.84, h * 0.2);

    ctx.restore();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
  }
}
