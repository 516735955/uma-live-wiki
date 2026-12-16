export class BattleVisualizer {
  constructor(canvas, audio, { onEnergy } = {}) {
    this.canvas = canvas;
    this.audio = audio;
    this.onEnergy = onEnergy;
    this.ctx = canvas.getContext('2d');
    this.state = { active: false };
    this.frequency = new Uint8Array(1024);
    this.wave = new Uint8Array(2048);
    this.reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(canvas);
    this.onVisibilityChange = () => {
      if (!document.hidden && this.state.active && !this.frame) this.draw();
    };
    document.addEventListener('visibilitychange', this.onVisibilityChange);
    this.resize();
  }

  resize() {
    this.width = this.canvas.clientWidth;
    this.height = this.canvas.clientHeight;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.ctx?.setTransform(dpr, 0, 0, dpr, 0, 0);
    this.draw();
  }

  resetEnvelope() { this.wave.fill(128); this.frequency.fill(0); }
  updateState(patch) {
    Object.assign(this.state, patch);
    if (!this.frame) this.draw();
  }

  draw() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    const now = performance.now();
    if (this.state.active && now - this.lastDraw < (this.reduced ? 64 : 31)) {
      this.frame = requestAnimationFrame(() => this.draw());
      return;
    }
    this.lastDraw = now;
    const { ctx, width: w, height: h } = this;
    if (!ctx || !w || !h) return;
    const analyser = this.audio?.analyser;
    if (this.state.active && analyser && !document.hidden) {
      analyser.getByteFrequencyData(this.frequency);
      analyser.getByteTimeDomainData(this.wave);
    } else this.resetEnvelope();

    let power = 0;
    for (let i = 0; i < this.wave.length; i += 4) power += ((this.wave[i] - 128) / 128) ** 2;
    const rms = Math.sqrt(power / (this.wave.length / 4));
    this.onEnergy?.(Math.min(1, rms * 3));
    ctx.clearRect(0, 0, w, h);
    const dark = document.documentElement.dataset.theme === 'dark';
    const bars = Math.max(12, Math.min(72, Math.floor(w / 6)));
    const pitch = w / bars;
    if (this.gradientWidth !== w || this.gradientDark !== dark) {
      this.gradientWidth = w;
      this.gradientDark = dark;
      const gradient = ctx.createLinearGradient(0, 0, w, 0);
      gradient.addColorStop(0, dark ? '#65cfbe' : '#168979');
      gradient.addColorStop(1, dark ? '#93bcfa' : '#558ec2');
      this.gradient = gradient;
    }
    ctx.strokeStyle = this.gradient;
    ctx.lineCap = 'round';
    ctx.lineWidth = Math.max(1, Math.min(5, pitch * 0.58));
    ctx.beginPath();
    let bin = 1;
    for (let i = 0; i < bars; i++) {
      const end = Math.max(bin + 1, Math.round(500 ** ((i + 1) / bars)));
      let peak = 0;
      while (bin < end) peak = Math.max(peak, this.frequency[bin++]);
      const level = rms < 0.003 ? 0 : (peak / 255) ** 1.7;
      const half = Math.max(0.5, (h - ctx.lineWidth) * level * (this.reduced ? 0.26 : 0.47));
      const x = (i + 0.5) * pitch;
      ctx.moveTo(x, h / 2 - half);
      ctx.lineTo(x, h / 2 + half);
    }
    ctx.stroke();
    if (this.state.active && this.canvas.isConnected && !document.hidden) this.frame = requestAnimationFrame(() => this.draw());
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    document.removeEventListener('visibilitychange', this.onVisibilityChange);
    this.onEnergy?.(0);
  }
}
