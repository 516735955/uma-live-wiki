/* Theme-Aware High-Craft Acoustic Equalizer & Waveform Visualizer
 * Renders crisp real-time Web Audio FFT bars + dual-track vocal/oke ribbon
 * synchronized to the active light (Tracen Daylight) / dark (Concert Night) theme.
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
      phase: 'idle',
      listenProgress: 0,
      answerProgress: 0,
      remainingSec: 0,
      okeVolume: 0,
    };
    this.smoothBins = new Float32Array(40);
    this.envelopeSamples = [];
    this.freqBuf = new Uint8Array(1024);
    this.waveBuf = new Uint8Array(2048);
    this.disposed = false;
    this.visible = Boolean(canvas?.isConnected);
    this.reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    this.resize();
    if (window.ResizeObserver) {
      this.ro = new ResizeObserver(() => requestAnimationFrame(() => this.resize()));
      this.ro.observe(canvas);
    }
    if (window.IntersectionObserver) {
      this.visibilityObserver = new IntersectionObserver(entries => {
        this.visible = Boolean(entries[0]?.isIntersecting && this.canvas?.isConnected);
        if (this.visible && !this.raf) this.loop();
      });
      this.visibilityObserver.observe(canvas);
    }
    this.loop();
  }

  resize() {
    if (this.disposed || !this.canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(120, this.canvas.clientWidth || 260);
    const h = Math.max(60, this.canvas.clientHeight || 110);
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
      for (let i = 0; i < this.smoothBins.length; i++) this.smoothBins[i] *= 0.84;
      this.waveBuf.fill(128);
      return 0;
    }
    this.audio.analyser.getByteFrequencyData(this.freqBuf);
    this.audio.analyser.getByteTimeDomainData(this.waveBuf);
    let sum = 0;
    const n = this.smoothBins.length;
    for (let i = 0; i < n; i++) {
      const idx = Math.floor(Math.pow(i / n, 1.35) * 200);
      const raw = (this.freqBuf[idx] || 0) / 255;
      this.smoothBins[i] = this.smoothBins[i] * 0.65 + raw * 0.35;
      sum += this.smoothBins[i];
    }
    const avg = sum / n;
    if (this.mode === 'envelope' && this.state.phase === 'listen') {
      let peak = 0;
      for (let i = 0; i < this.waveBuf.length; i += 16) {
        peak = Math.max(peak, Math.abs(this.waveBuf[i] - 128) / 128);
      }
      if (this.envelopeSamples.length < 48) this.envelopeSamples.push(peak);
    }
    return avg;
  }

  palette() {
    const dark = document.documentElement.getAttribute('data-theme') === 'dark';
    return dark
      ? { a: '#38e08d', b: '#ffbe3b', c: '#ff5ca0', track: 'rgba(255,255,255,0.08)' }
      : { a: '#1ca35a', b: '#e59812', c: '#257be8', track: 'rgba(29,35,51,0.08)' };
  }

  drawSpectrumBars(ctx, w, h, pal) {
    const count = 28;
    const gap = 4;
    const barW = Math.max(3, (w - gap * (count - 1)) / count);
    const maxH = h * 0.78;
    const baseY = h * 0.88;
    const grad = ctx.createLinearGradient(0, baseY - maxH, 0, baseY);
    grad.addColorStop(0, pal.b);
    grad.addColorStop(0.55, pal.a);
    grad.addColorStop(1, pal.c);

    for (let i = 0; i < count; i++) {
      const mirrorIdx = Math.abs(i - (count - 1) / 2) / ((count - 1) / 2);
      const binIdx = Math.min(this.smoothBins.length - 1, Math.floor(mirrorIdx * 24));
      const v = this.reduced ? 0.2 : Math.max(0.08, this.smoothBins[binIdx]);
      const bh = Math.max(4, v * maxH);
      const x = i * (barW + gap);
      ctx.fillStyle = this.state.active ? grad : pal.track;
      ctx.beginPath();
      ctx.roundRect(x, baseY - bh, barW, bh, barW / 2);
      ctx.fill();
    }
  }

  drawDualWave(ctx, w, h, pal) {
    const midY = h * 0.52;
    const amp = h * 0.36;
    const pts = 72;

    if (this.state.okeVolume > 0.02) {
      ctx.beginPath();
      for (let i = 0; i <= pts; i++) {
        const t = i / pts;
        const x = t * w;
        const s = (this.waveBuf[Math.floor(t * (this.waveBuf.length - 1))] - 128) / 128;
        const y = midY + s * amp * 0.55 * (0.4 + this.state.okeVolume);
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.strokeStyle = pal.c;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    const grad = ctx.createLinearGradient(0, 0, w, 0);
    grad.addColorStop(0, pal.a);
    grad.addColorStop(0.5, pal.b);
    grad.addColorStop(1, pal.a);

    ctx.beginPath();
    for (let i = 0; i <= pts; i++) {
      const t = i / pts;
      const x = t * w;
      const s = (this.waveBuf[Math.floor(t * (this.waveBuf.length - 1))] - 128) / 128;
      const env = Math.sin(t * Math.PI);
      const y = midY + s * amp * (0.35 + env * 0.85);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = this.state.active ? grad : pal.track;
    ctx.lineWidth = 2.6;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  drawVoiceEnvelope(ctx, w, h, pal) {
    const slots = 40;
    const gap = 3;
    const barW = Math.max(2.5, (w - gap * (slots - 1)) / slots);
    const midY = h * 0.52;
    for (let i = 0; i < slots; i++) {
      const idx = Math.floor((i / slots) * Math.max(1, this.envelopeSamples.length));
      const v = i < this.envelopeSamples.length ? this.envelopeSamples[idx] : 0;
      const bh = Math.max(4, v * h * 0.78);
      const x = i * (barW + gap);
      const filled = i / slots <= (this.state.listenProgress || 0);
      ctx.fillStyle = filled ? (v > 0.35 ? pal.b : pal.a) : pal.track;
      ctx.beginPath();
      ctx.roundRect(x, midY - bh / 2, barW, bh, barW / 2);
      ctx.fill();
    }
  }

  loop() {
    if (this.disposed || !this.visible || !this.canvas?.isConnected) { this.raf = 0; return; }
    this.raf = requestAnimationFrame(() => this.loop());
    const energy = this.sampleAudio();
    this.onEnergy?.(energy);

    const ctx = this.ctx;
    if (!ctx) return;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, this.w, this.h);

    const pal = this.palette();
    if (this.mode === 'dual') this.drawDualWave(ctx, this.w, this.h, pal);
    else if (this.mode === 'envelope') this.drawVoiceEnvelope(ctx, this.w, this.h, pal);
    else this.drawSpectrumBars(ctx, this.w, this.h, pal);

    ctx.restore();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    this.visibilityObserver?.disconnect();
  }
}
