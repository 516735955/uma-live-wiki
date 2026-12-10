import { createGlyphAtlasCanvas } from '/uma_tools/frontend/campaigns/daring-tact-shaders.js';

let transparentAtlas;
function glyphAtlas() {
  if (transparentAtlas) return transparentAtlas;
  const canvas = createGlyphAtlasCanvas();
  const ctx = canvas.getContext('2d');
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    pixels.data[i + 3] = pixels.data[i];
    pixels.data[i] = 239;
    pixels.data[i + 1] = 193;
    pixels.data[i + 2] = 112;
  }
  ctx.putImageData(pixels, 0, 0);
  transparentAtlas = canvas;
  return canvas;
}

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

  setMode(mode) { this.mode = mode; }
  resetEnvelope() { this.wave.fill(128); this.frequency.fill(0); }
  updateState(patch) {
    Object.assign(this.state, patch);
    if (!this.frame) this.draw();
  }

  draw() {
    cancelAnimationFrame(this.frame);
    this.frame = 0;
    const { ctx, width: w, height: h } = this;
    if (!ctx || !w || !h) return;
    const analyser = this.audio.analyser;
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
    const mid = h * 0.53;
    const fade = ctx.createLinearGradient(0, 0, w, 0);
    fade.addColorStop(0, dark ? '#27546e' : '#7894aa');
    fade.addColorStop(0.32, dark ? '#77e2d6' : '#16897f');
    fade.addColorStop(0.67, dark ? '#fff0b9' : '#ad6e2a');
    fade.addColorStop(1, dark ? '#647bbd' : '#6f7ab8');
    ctx.strokeStyle = fade;
    const layers = rms < 0.003 || this.reduced ? 1 : 7;
    const steps = Math.max(32, Math.min(156, Math.round(w / 4)));
    for (let layer = layers - 1; layer >= 0; layer--) {
      ctx.beginPath();
      for (let i = 0; i <= steps; i++) {
        const t = i / steps;
        const bin = Math.floor(2 + 450 * t * t);
        const spectrum = this.frequency[bin] / 255;
        const sample = (this.wave[Math.min(2047, Math.floor(t * 1970) + layer * 7)] - 128) / 128;
        const arch = Math.sin(Math.PI * t);
        const edge = arch * h * Math.min(0.49, rms * 2.9);
        const y = mid + sample * h * (this.mode === 'envelope' ? 0.72 : 0.54)
          + edge * spectrum * (layer / 3 - 0.8);
        const x = t * w;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
        if (!layer && layers > 1 && i % 7 === 3 && spectrum > 0.58) {
          const glyph = Math.min(15, Math.round(spectrum * 14));
          ctx.drawImage(glyphAtlas(), glyph * 64, 0, 64, 64, x - 5, y - 10, 10, 10);
        }
      }
      ctx.lineWidth = layer === 0 ? 2 : 1.2;
      ctx.globalAlpha = layer === 0 ? 0.96 : 0.22 + layer * 0.04;
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    if (this.state.active && this.canvas.isConnected) this.frame = requestAnimationFrame(() => this.draw());
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.onEnergy?.(0);
  }
}
