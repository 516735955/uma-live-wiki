function downloadCanvas(canvas, filename) {
  const link = document.createElement('a');
  link.download = filename;
  link.href = canvas.toDataURL('image/png');
  document.body.appendChild(link);
  link.click();
  link.remove();
}

function loadImg(src) {
  return new Promise(resolve => {
    if (!src) return resolve(null);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

export async function exportResultPoster(summary) {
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

  ctx.fillStyle = '#f3f5fb';
  ctx.fillRect(0, 0, W, H);

  const grad = ctx.createLinearGradient(0, 0, W, 118);
  grad.addColorStop(0, '#213aa8');
  grad.addColorStop(1, '#3157ed');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, W, 118);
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
  ctx.fillText(`${summary.nickname || '训练员'} ${summary.dateText || ''}`, 28, 96);

  const rankImg = await loadImg(summary.rankIconUrl);
  if (rankImg) {
    ctx.drawImage(rankImg, W - 112, 18, 82, 82);
  } else {
    ctx.beginPath();
    ctx.roundRect(W - 118, 26, 90, 66, 14);
    ctx.fillStyle = '#ff7b16';
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.font = '900 30px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.fillText(summary.ratingLevel || 'A', W - 73, 66);
    ctx.textAlign = 'left';
  }

  ctx.beginPath();
  ctx.roundRect(22, 138, W - 44, H - 186, 16);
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

  ctx.fillStyle = 'rgba(22,31,61,0.08)';
  ctx.fillRect(42, 226, W - 84, 1);

  ctx.fillStyle = '#525f7d';
  ctx.font = '700 12px "PingFang SC","Microsoft YaHei",sans-serif';
  ctx.fillText(`逐题记录（${summary.correct ?? 0}/${summary.played ?? 0}）`, 42, 252);

  rounds.forEach((row, idx) => {
    const col = idx % 15;
    const r = Math.floor(idx / 15);
    ctx.beginPath();
    ctx.roundRect(42 + col * 30, 266 + r * 28, 22, 20, 5);
    ctx.fillStyle = row.correct ? '#16a36b' : '#e0485e';
    ctx.fill();
  });

  ctx.fillStyle = '#7b87a3';
  ctx.font = '600 11px "PingFang SC","Microsoft YaHei",sans-serif';
  ctx.fillText('umamusumelivewiki.top/zh-Hans/music/battle', 28, H - 20);
  downloadCanvas(canvas, `uma-battle-${summary.ratingLevel || 'result'}-${Date.now()}.png`);
}

export async function exportTrophyPoster(stageDataUrl, { nickname = '训练员', unlockedCount = 0, totalCount = 45, rankIconUrl = '', featured = [] } = {}) {
  const [stageImg, rankImg] = await Promise.all([loadImg(stageDataUrl), loadImg(rankIconUrl)]);
  if (!stageImg) return;
  const W = 1280;
  const H = 800;
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');

  ctx.fillStyle = '#f3f5fb';
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = '#213aa8';
  ctx.fillRect(0, 0, W, 88);
  ctx.fillStyle = '#ff7b16';
  ctx.fillRect(0, 84, W, 4);

  ctx.fillStyle = '#ffffff';
  ctx.font = '800 26px "PingFang SC","Microsoft YaHei",sans-serif';
  ctx.fillText(`${nickname}的听音成就展台`, 40, 54);
  ctx.textAlign = 'right';
  ctx.font = '700 16px "PingFang SC","Microsoft YaHei",sans-serif';
  ctx.fillText(`成就${unlockedCount}/${totalCount}`, W - (rankImg ? 116 : 40), 52);
  ctx.textAlign = 'left';
  if (rankImg) ctx.drawImage(rankImg, W - 100, 12, 64, 64);

  const ratio = Math.min((W - 80) / stageImg.width, 520 / stageImg.height);
  const dw = stageImg.width * ratio;
  const dh = stageImg.height * ratio;
  ctx.drawImage(stageImg, (W - dw) / 2, 110 + (520 - dh) / 2, dw, dh);

  featured.slice(0, 4).forEach((badge, idx) => {
    const bw = (W - 110) / 4;
    const x = 40 + idx * (bw + 10);
    ctx.beginPath();
    ctx.roundRect(x, 660, bw, 96, 14);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.fillStyle = badge.kind === 'hardcore' ? '#3157ed' : '#ff7b16';
    ctx.beginPath();
    ctx.roundRect(x + 16, 680, 6, 56, 3);
    ctx.fill();
    ctx.fillStyle = '#161f3d';
    ctx.font = '700 16px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.fillText(badge.name, x + 34, 704);
    ctx.fillStyle = '#525f7d';
    ctx.font = '400 13px "PingFang SC","Microsoft YaHei",sans-serif';
    ctx.fillText(badge.desc.slice(0, 16), x + 34, 732);
  });

  downloadCanvas(canvas, `uma-achievements-${Date.now()}.png`);
}

export function formatShareText(summary) {
  const grid = (summary.rounds || []).map(r => (r.correct ? '🟩' : '🟥')).join('');
  return [
    '赛马娘演出综合站 听音大作战',
    `${summary.title} 评级${summary.ratingLevel}（评定${summary.ratingIndex}）`,
    `得分${summary.score} 命中${summary.correct}/${summary.played} 均耗时${summary.averageMs ? (summary.averageMs / 1000).toFixed(2) + 's' : '--'}`,
    grid,
    'https://umamusumelivewiki.top/zh-Hans/music/battle',
  ].join('\n');
}
