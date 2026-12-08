function downloadCanvas(canvas, filename) {
  const link = document.createElement('a');
  link.download = filename;
  link.href = canvas.toDataURL('image/png');
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function drawRoundedRect(ctx, x, y, w, h, r) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export function exportResultPoster(summary) {
  const scale = 2;
  const W = 540;
  const rounds = summary.rounds || [];
  const rows = Math.max(1, Math.ceil(rounds.length / 15));
  const H = 430 + rows * 28;
  const canvas = document.createElement('canvas');
  canvas.width = W * scale;
  canvas.height = H * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);

  // Paper background
  ctx.fillStyle = '#f3f5fb';
  ctx.fillRect(0, 0, W, H);

  // Editorial Cobalt Header Band
  const grad = ctx.createLinearGradient(0, 0, W, 118);
  grad.addColorStop(0, '#213aa8');
  grad.addColorStop(1, '#3157ed');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, 118);

  // Stage Orange corner accent
  ctx.fillStyle = '#ff7b16';
  ctx.fillRect(0, 114, W, 4);

  ctx.fillStyle = 'rgba(255,255,255,0.82)';
  ctx.font = '700 12px "PingFang SC","Microsoft YaHei",sans-serif';
  ctx.fillText('赛马娘演出综合站 听音大作战成绩单', 28, 34);

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 24px "PingFang SC","Microsoft YaHei",sans-serif';
  ctx.fillText(summary.title || '听音大作战', 28, 68);

  ctx.fillStyle = 'rgba(255,255,255,0.85)';
  ctx.font = '600 13px "PingFang SC","Microsoft YaHei",sans-serif';
  ctx.fillText(`${summary.nickname || '训练员'}  ${summary.dateText || ''}`, 28, 96);

  // Rating badge pill
  drawRoundedRect(ctx, W - 122, 26, 94, 66, 14);
  ctx.fillStyle = '#ff7b16';
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.textAlign = 'center';
  ctx.font = '900 30px "PingFang SC","Microsoft YaHei",sans-serif';
  ctx.fillText(summary.ratingLevel || 'A', W - 75, 62);
  ctx.font = '700 11px "PingFang SC","Microsoft YaHei",sans-serif';
  ctx.fillText(`评定${summary.ratingIndex ?? 0}`, W - 75, 82);
  ctx.textAlign = 'left';

  // Main white panel
  drawRoundedRect(ctx, 22, 138, W - 44, H - 186, 16);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  const metrics = [
    ['得分', String(summary.score ?? 0)],
    ['命中率', `${Math.round((summary.accuracy || 0) * 100)}%`],
    ['均耗时', summary.averageMs ? `${(summary.averageMs / 1000).toFixed(2)}s` : '--'],
    ['最高连击', String(summary.bestStreak ?? 0)],
  ];
  const colW = (W - 84) / 4;
  metrics.forEach(([label, val], idx) => {
    const x = 42 + idx * colW;
    ctx.fillStyle = '#7b87a3';
    ctx.font = '600 12px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.fillText(label, x, 174);
    ctx.fillStyle = '#161f3d';
    ctx.font = '800 22px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.fillText(val, x, 204);
  });

  // Divider
  ctx.fillStyle = 'rgba(22,31,61,0.08)';
  ctx.fillRect(42, 226, W - 84, 1);

  ctx.fillStyle = '#525f7d';
  ctx.font = '700 12px "PingFang SC","Microsoft YaHei",sans-serif';
  ctx.fillText(`逐题记录（答对${summary.correct ?? 0}/${summary.played ?? 0}）`, 42, 252);

  rounds.forEach((row, idx) => {
    const col = idx % 15;
    const r = Math.floor(idx / 15);
    const x = 42 + col * 30;
    const y = 266 + r * 28;
    drawRoundedRect(ctx, x, y, 22, 20, 5);
    ctx.fillStyle = row.correct ? '#16a36b' : '#e0485e';
    ctx.fill();
  });

  // Footer
  ctx.fillStyle = '#7b87a3';
  ctx.font = '600 11px "PingFang SC","Microsoft YaHei",sans-serif';
  ctx.fillText('umamusumelivewiki.top/zh-Hans/music/battle', 28, H - 20);

  downloadCanvas(canvas, `uma-battle-${summary.ratingLevel || 'result'}-${Date.now()}.png`);
}

export function exportTrophyPoster(stageDataUrl, { nickname = '训练员', unlockedCount = 0, totalCount = 45, featured = [] } = {}) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const W = 1280;
      const H = 820;
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d');

      ctx.fillStyle = '#f3f5fb';
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = '#213aa8';
      ctx.fillRect(0, 0, W, 92);
      ctx.fillStyle = '#ff7b16';
      ctx.fillRect(0, 88, W, 4);

      ctx.fillStyle = '#ffffff';
      ctx.font = '800 28px "PingFang SC","Microsoft YaHei",sans-serif';
      ctx.fillText(`${nickname}的3D成就展台`, 40, 56);
      ctx.textAlign = 'right';
      ctx.font = '700 16px "PingFang SC","Microsoft YaHei",sans-serif';
      ctx.fillText(`成就进度${unlockedCount}/${totalCount}`, W - 40, 54);
      ctx.textAlign = 'left';

      // 3D Stage Frame
      drawRoundedRect(ctx, 40, 120, W - 80, 540, 20);
      ctx.fillStyle = '#ffffff';
      ctx.fill();
      ctx.save();
      drawRoundedRect(ctx, 48, 128, W - 96, 524, 14);
      ctx.clip();
      const ratio = Math.min((W - 96) / img.width, 524 / img.height);
      const dw = img.width * ratio;
      const dh = img.height * ratio;
      ctx.drawImage(img, (W - dw) / 2, 128 + (524 - dh) / 2, dw, dh);
      ctx.restore();

      // Featured achievements strip
      featured.slice(0, 4).forEach((badge, idx) => {
        const bw = (W - 110) / 4;
        const x = 40 + idx * (bw + 10);
        drawRoundedRect(ctx, x, 684, bw, 92, 14);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.fillStyle = badge.kind === 'hardcore' ? '#3157ed' : '#ff7b16';
        drawRoundedRect(ctx, x + 16, 702, 8, 56, 4);
        ctx.fill();
        ctx.fillStyle = '#161f3d';
        ctx.font = '700 16px "PingFang SC","Microsoft YaHei",sans-serif';
        ctx.fillText(badge.name, x + 36, 724);
        ctx.fillStyle = '#525f7d';
        ctx.font = '400 13px "PingFang SC","Microsoft YaHei",sans-serif';
        ctx.fillText(badge.desc.slice(0, 16), x + 36, 750);
      });

      downloadCanvas(canvas, `uma-trophy-stage-${Date.now()}.png`);
      resolve();
    };
    img.onerror = () => resolve();
    img.src = stageDataUrl;
  });
}

export function formatShareText(summary) {
  const grid = (summary.rounds || []).map(r => (r.correct ? '🟩' : '🟥')).join('');
  return [
    `赛马娘演出综合站 听音大作战`,
    `${summary.title} 评级${summary.ratingLevel}（评定${summary.ratingIndex}）`,
    `得分${summary.score} 命中${summary.correct}/${summary.played} 均耗时${summary.averageMs ? (summary.averageMs / 1000).toFixed(2) + 's' : '--'}`,
    grid,
    'https://umamusumelivewiki.top/zh-Hans/music/battle',
  ].join('\n');
}
