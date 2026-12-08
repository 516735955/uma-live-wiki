/* Lightweight Daylight Kinetic Light-Field & Audio-Reactive Micro-Particles
 * Inspired by daring-tact-hero's fluid motion craft, tuned for our airy Daylight canvas.
 */
export class BattleAmbientFX {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.disposed = false;
    this.energy = 0;
    this.burst = 0;
    this.goldMode = 0;
    this.mouse = { x: 0.5, y: 0.5, active: 0 };
    this.reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    this.particles = this.createParticles();
    this.startTime = performance.now();
    this.lastTs = this.startTime;
    this.resize();

    this.onPointer = e => {
      const r = this.canvas.getBoundingClientRect();
      if (!r.width || !r.height) return;
      this.mouse.x = (e.clientX - r.left) / r.width;
      this.mouse.y = (e.clientY - r.top) / r.height;
      this.mouse.active = 1;
    };
    window.addEventListener('pointermove', this.onPointer, { passive: true });
    if (window.ResizeObserver) {
      this.ro = new ResizeObserver(() => requestAnimationFrame(() => this.resize()));
      this.ro.observe(canvas);
    }
    this.loop();
  }

  createParticles() {
    const count = window.innerWidth < 768 ? 16 : 28;
    return Array.from({ length: count }, (_, i) => ({
      x: Math.random(),
      y: Math.random(),
      vx: (Math.random() - 0.5) * 0.014,
      vy: -0.008 - Math.random() * 0.012,
      r: 2 + Math.random() * 3.2,
      phase: Math.random() * Math.PI * 2,
      warm: i % 3 === 0,
      alpha: 0.16 + Math.random() * 0.24,
    }));
  }

  resize() {
    if (this.disposed || !this.canvas) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(200, this.canvas.clientWidth || window.innerWidth);
    const h = Math.max(200, this.canvas.clientHeight || window.innerHeight);
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.w = w;
    this.h = h;
    this.dpr = dpr;
  }

  setEnergy(val) {
    this.energy = Math.min(1, Math.max(0, Number(val) || 0));
  }

  triggerCelebration(isGold = false) {
    this.burst = 1;
    if (isGold) this.goldMode = 1;
  }

  drawRibbon(ctx, w, h, t, offset, color, amp) {
    ctx.beginPath();
    const baseY = h * offset;
    for (let x = 0; x <= w; x += 28) {
      const nx = x / Math.max(1, w);
      const y = baseY + Math.sin(nx * 4.2 + t * 0.55 + offset * 6) * amp
        + Math.cos(nx * 2.1 - t * 0.35) * (amp * 0.55);
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = color;
    ctx.lineWidth = 42;
    ctx.lineCap = 'round';
    ctx.stroke();
  }

  loop() {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(() => this.loop());
    if (document.hidden) return;
    const now = performance.now();
    const dt = Math.min(0.05, (now - this.lastTs) / 1000);
    this.lastTs = now;
    const t = (now - this.startTime) / 1000;

    this.burst = Math.max(0, this.burst - dt * 1.4);
    this.goldMode = Math.max(0, this.goldMode - dt * 0.45);
    this.mouse.active = Math.max(0, this.mouse.active - dt * 0.8);

    const ctx = this.ctx;
    const w = this.w;
    const h = this.h;
    ctx.save();
    ctx.scale(this.dpr, this.dpr);
    ctx.clearRect(0, 0, w, h);

    if (!this.reduced) {
      const amp = 18 + this.energy * 26 + this.burst * 22;
      this.drawRibbon(ctx, w, h, t, 0.28, 'rgba(49, 87, 237, 0.045)', amp);
      this.drawRibbon(ctx, w, h, t + 1.8, 0.68, 'rgba(255, 123, 22, 0.04)', amp * 0.85);

      const boost = 1 + this.energy * 1.6 + this.burst * 2.4;
      for (const p of this.particles) {
        if (this.mouse.active > 0.1) {
          const dx = p.x - this.mouse.x;
          const dy = p.y - this.mouse.y;
          const d2 = dx * dx + dy * dy;
          if (d2 < 0.028 && d2 > 1e-5) {
            const f = (1 - d2 / 0.028) * 0.06;
            p.x += dx * f * dt * 8;
            p.y += dy * f * dt * 8;
          }
        }
        p.x += (p.vx + Math.sin(t * 0.7 + p.phase) * 0.004) * dt * boost;
        p.y += p.vy * dt * boost;
        if (p.y < -0.05) { p.y = 1.05; p.x = Math.random(); }
        if (p.x < -0.05) p.x = 1.05;
        if (p.x > 1.05) p.x = -0.05;

        const twinkle = 0.55 + 0.45 * Math.sin(t * 2.4 + p.phase);
        const alpha = Math.min(0.75, p.alpha * twinkle * (1 + this.energy * 0.7 + this.burst * 1.1));
        const r = p.r * (1 + this.burst * 0.45);
        const px = p.x * w;
        const py = p.y * h;

        ctx.fillStyle = this.goldMode > 0.2
          ? `rgba(245, 166, 35, ${alpha.toFixed(3)})`
          : p.warm
            ? `rgba(255, 123, 22, ${alpha.toFixed(3)})`
            : `rgba(49, 87, 237, ${alpha.toFixed(3)})`;
        ctx.beginPath();
        // Clean 4-point star spark
        ctx.moveTo(px, py - r * 1.4);
        ctx.quadraticCurveTo(px, py, px + r * 1.4, py);
        ctx.quadraticCurveTo(px, py, px, py + r * 1.4);
        ctx.quadraticCurveTo(px, py, px - r * 1.4, py);
        ctx.quadraticCurveTo(px, py, px, py - r * 1.4);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  dispose() {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro?.disconnect();
    window.removeEventListener('pointermove', this.onPointer);
  }
}
