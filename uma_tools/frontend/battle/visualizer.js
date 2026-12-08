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
      accentPrimary: '#3157ed',
      accentSecondary: '#ff7b16',
    };
    this.envelopeSamples = [];
    this.freqBuf = new Uint8Array(1024);
    this.waveBuf = new Uint8Array(2048);
    this.disposed = false;
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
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
    const w = Math.max(220, this.canvas.clientWidth || 360);
    const h = Math.max(120, this.canvas.clientHeight || 160);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.w = w;
    this.h = h;
    this.dpr = dpr;
  }

  setMode(mode) {
    this.mode = mode;
    if (mode === 'envelope') this.envelopeSamples = [];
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
      this.freqBuf.fill(0);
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
    const bins = Math.min(64, this.freqBuf.length);
    for (let i = 0; i < bins; i++) sum += this.freqBuf[i];
    const energy = bins ? sum / (bins * 255) : 0;
    if (this.mode === 'envelope' && this.state.phase === 'listen') {
      this.envelopeSamples.push(Math.max(0.06, energy));
      if (this.envelopeSamples.length > 96) this.envelopeSamples.shift();
    }
    return energy;
  }

  drawRadial(ctx, w, h) {
    const cx = w / 2;
    const cy = h / 2;
    const radius = Math.min(w, h) * 0.36;
    const isDark = document.body.classList.contains('ui-theme-dark');
    const trackBg = isDark ? 'rgba(255,255,255,0.12)' : 'rgba(22,31,61,0.08)';
    const ink = isDark ? '#eef2ff' : '#161f3d';
    const inkSub = isDark ? '#98a6c9' : '#525f7d';

    // Base chronograph ring
    ctx.lineWidth = 5;
    ctx.strokeStyle = trackBg;
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.stroke();

    // Listen arc (Stage Orange) & Answer arc (Cobalt)
    const start = -Math.PI / 2;
    if (this.state.listenProgress > 0) {
      ctx.strokeStyle = this.state.accentSecondary;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(cx, cy, radius, start, start + Math.PI * 2 * Math.min(1, this.state.listenProgress));
      ctx.stroke();
    }
    if (this.state.answerProgress > 0) {
      ctx.strokeStyle = this.state.accentPrimary;
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(cx, cy, radius - 9, start, start + Math.PI * 2 * Math.min(1, this.state.answerProgress));
      ctx.stroke();
    }

    // 64-bin real FFT radial bars
    const bars = 64;
    for (let i = 0; i < bars; i++) {
      const val = this.reducedMotion ? 0.1 : (this.freqBuf[i * 2] || 0) / 255;
      const angle = start + (i / bars) * Math.PI * 2;
      const inner = radius + 8;
      const len = 4 + val * (radius * 0.42);
      ctx.strokeStyle = i % 4 === 0 ? this.state.accentSecondary : this.state.accentPrimary;
      ctx.globalAlpha = 0.25 + val * 0.75;
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(angle) * inner, cy + Math.sin(angle) * inner);
      ctx.lineTo(cx + Math.cos(angle) * (inner + len), cy + Math.sin(angle) * (inner + len));
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Tabular chronograph readout
    ctx.fillStyle = ink;
    ctx.font = '700 22px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const label = this.state.phase === 'reveal'
      ? '揭晓'
      : this.state.remainingSec > 0
        ? this.state.remainingSec.toFixed(2) + 's'
        : '准备';
    ctx.fillText(label, cx, cy - 6);
    ctx.fillStyle = inkSub;
    ctx.font = '600 11px "PingFang SC","Microsoft YaHei",sans-serif';
    const phaseText = { idle: '等待出题', listen: '聆听窗口', answer: '作答窗口', reveal: '核对答案' }[this.state.phase] || '';
    ctx.fillText(phaseText, cx, cy + 16);
  }

  drawDual(ctx, w, h) {
    const isDark = document.body.classList.contains('ui-theme-dark');
    const pad = 16;
    const midY = h / 2;
    const vocalY = h * 0.32;
    const okeY = h * 0.72;

    ctx.strokeStyle = isDark ? 'rgba(255,255,255,0.1)' : 'rgba(22,31,61,0.08)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(pad, midY);
    ctx.lineTo(w - pad, midY);
    ctx.stroke();

    // Vocal track (Stage Orange)
    ctx.strokeStyle = this.state.accentSecondary;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    const step = Math.max(1, Math.floor(this.waveBuf.length / (w - pad * 2)));
    for (let x = 0; x < w - pad * 2; x++) {
      const sample = ((this.waveBuf[x * step] ?? 128) - 128) / 128;
      const y = vocalY + sample * (h * 0.22);
      if (x === 0) ctx.moveTo(pad + x, y);
      else ctx.lineTo(pad + x, y);
    }
    ctx.stroke();

    // Accompaniment / Stereo track (Cobalt)
    const okeScale = Math.max(0.12, this.state.okeVolume || 0.35);
    ctx.strokeStyle = this.state.accentPrimary;
    ctx.globalAlpha = 0.35 + okeScale * 0.65;
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (let x = 0; x < w - pad * 2; x++) {
      const idx = Math.min(this.waveBuf.length - 1, x * step + 12);
      const sample = ((this.waveBuf[idx] ?? 128) - 128) / 128;
      const y = okeY - sample * (h * 0.18 * okeScale);
      if (x === 0) ctx.moveTo(pad + x, y);
      else ctx.lineTo(pad + x, y);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;

    ctx.font = '600 11px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.textAlign = 'left';
    ctx.fillStyle = this.state.accentSecondary;
    ctx.fillText('人声干轨', pad, 18);
    ctx.fillStyle = this.state.accentPrimary;
    ctx.fillText(this.state.okeVolume > 0 ? '伴奏混音' : '立体声参考', pad, midY + 18);
  }

  drawEnvelope(ctx, w, h) {
    const isDark = document.body.classList.contains('ui-theme-dark');
    const pad = 16;
    const bars = 64;
    const innerW = w - pad * 2;
    const barW = Math.max(2, innerW / bars - 2);
    const midY = h / 2;
    const samples = this.envelopeSamples;
    for (let i = 0; i < bars; i++) {
      const idx = samples.length ? Math.floor((i / bars) * samples.length) : -1;
      const val = idx >= 0 ? samples[idx] : 0.08;
      const barH = Math.max(6, val * (h * 0.72));
      ctx.fillStyle = i / bars <= this.state.listenProgress ? this.state.accentSecondary : (isDark ? 'rgba(130,155,230,0.28)' : 'rgba(49,87,237,0.22)');
      const x = pad + i * (innerW / bars);
      ctx.beginPath();
      ctx.roundRect(x, midY - barH / 2, barW, barH, 3);
      ctx.fill();
    }
    ctx.fillStyle = isDark ? '#98a6c9' : '#525f7d';
    ctx.font = '600 11px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('声纹包络', pad, 16);
  }

  loop() {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(() => this.loop());
    const energy = this.sampleAudio();
    this.onEnergy?.(energy);
    const ctx = this.ctx;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, this.w, this.h);
    if (this.mode === 'dual') this.drawDual(ctx, this.w, this.h);
    else if (this.mode === 'envelope') this.drawEnvelope(ctx, this.w, this.h);
    else this.drawRadial(ctx, this.w, this.h);
    ctx.restore();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
  }
}
