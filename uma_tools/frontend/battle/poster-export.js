const playUrl = 'https://umamusumelivewiki.top/zh-Hans/music/battle';
const width = 540;
const family = '"PingFang SC","Microsoft YaHei",system-ui,sans-serif';

function loadImage(url) {
  if (!url) return Promise.resolve(null);
  return new Promise(resolve => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = url;
  });
}

function box(ctx, x, y, w, h, radius, fill) {
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, radius);
  ctx.fill();
}

function label(ctx, value, x, y, color, size, weight = 600, maxWidth = width - x - 32) {
  ctx.fillStyle = color;
  ctx.font = weight + ' ' + size + 'px ' + family;
  ctx.fillText(String(value), x, y, maxWidth);
}

function createPoster(height) {
  const canvas = document.createElement('canvas');
  canvas.width = width * 2;
  canvas.height = height * 2;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  const style = getComputedStyle(document.documentElement);
  const color = key => style.getPropertyValue('--' + key).trim();
  const palette = {
    page: color('bg-page'), card: color('bg-card'), tint: color('bg-card-2'),
    ink: color('ink-1'), muted: color('ink-2'),
    edge: color('edge'), turf: color('turf'), miss: color('bad'), gold: color('gold'),
  };
  box(ctx, 0, 0, width, height, 0, palette.page);
  const light = ctx.createRadialGradient(width * .8, 80, 0, width * .8, 80, width * .76);
  light.addColorStop(0, palette.tint);
  light.addColorStop(1, palette.page);
  ctx.fillStyle = light;
  ctx.fillRect(0, 0, width, height);
  return { canvas, ctx, p: palette };
}

function finishLine(ctx, x, y, cells, size, ink) {
  ctx.fillStyle = ink;
  for (let col = 0; col < cells; col++) {
    for (let row = 0; row < 3; row++) {
      if ((col + row) % 2 === 0) ctx.fillRect(x + col * size, y + row * size, size, size);
    }
  }
}

async function footer(sheet, y, subtitle) {
  const { ctx, p } = sheet;
  const qr = await loadImage('/uma_tools/img/battle/play-qr.png');
  sheet.hasQr = Boolean(qr);
  finishLine(ctx, 32, y + 18, 16, 4, p.turf);
  label(ctx, qr ? '扫码来玩' : '听音大作战', 32, y + 70, p.ink, 32, 850);
  label(ctx, subtitle, 33, y + 98, p.muted, 14, 650, 320);
  if (!qr) return;
  const size = 114;
  box(ctx, width - 152, y + 1, size + 12, size + 12, 13, p.turf);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(qr, width - 146, y + 7, size, size);
  ctx.imageSmoothingEnabled = true;
}

async function download(canvas, name) {
  const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('图片生成失败，请重新保存');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = name + '.png';
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function exportResultPoster(summary) {
  const rounds = summary.rounds || [];
  const columns = 20;
  const rows = Math.max(1, Math.ceil(rounds.length / columns));
  const footerY = 370 + rows * 19;
  const sheet = createPoster(footerY + 147);
  const { ctx, p } = sheet;
  const [rank, companion] = await Promise.all([loadImage(summary.rankIconUrl), loadImage(summary.companionUrl)]);
  label(ctx, '听音大作战', 30, 51, p.ink, 28, 850);
  label(ctx, summary.dateText || '', 360, 48, p.muted, 15, 650);
  box(ctx, 22, 74, 496, 245, 19, p.card);
  label(ctx, summary.title, 42, 115, p.ink, 23, 800, 354);
  label(ctx, '得分', 44, 156, p.muted, 14);
  label(ctx, summary.score ?? 0, 38, 220, p.turf, 70, 900, 290);
  if (companion) ctx.drawImage(companion, 310, 87, 154, 154);
  if (rank) {
    const size = companion ? 60 : 108;
    ctx.drawImage(rank, companion ? 432 : 360, companion ? 167 : 138, size, size);
  }
  else label(ctx, summary.ratingLevel || '', 376, 222, p.gold, 62, 900);
  const metrics = [
    ['命中', (summary.correct ?? 0) + '/' + (summary.played ?? 0)],
    ['均耗时', summary.averageMs ? (summary.averageMs / 1000).toFixed(2) + ' 秒' : '—'],
    ['最高连击', summary.bestStreak ?? 0],
  ];
  metrics.forEach(([name, value], index) => {
    const x = 44 + 149 * index;
    label(ctx, name, x, 261, p.muted, 14);
    label(ctx, value, x, 293, p.ink, 24, 800, 132);
  });
  label(ctx, '逐题战绩', 32, 348, p.ink, 16, 750);
  rounds.forEach((r, i) => {
    box(ctx, 32 + i % columns * 24, 360 + Math.floor(i / columns) * 19,
      19, 13, 4, r.correct ? p.turf : p.miss);
  });
  await footer(sheet, footerY, summary.nickname || '游客');
  await download(sheet.canvas, '听音战绩-' + (summary.ratingLevel || '成绩单'));
  return sheet.hasQr;
}

export async function exportTrophyPoster(stageUrl, { nickname = '游客', unlockedCount = 0,
  totalCount = 45, rankIconUrl = '', featured = [], companionFrames = [] } = {}) {
  const [stage, rank] = await Promise.all([loadImage(stageUrl), loadImage(rankIconUrl)]);
  const badges = unlockedCount > 0 ? featured.slice(0, 4) : [];
  const badgeHeight = Math.ceil(badges.length / 2) * 49;
  const footerY = 353 + badgeHeight;
  const sheet = createPoster(footerY + 147);
  const { ctx, p } = sheet;
  label(ctx, '听音成就展台', 30, 53, p.ink, 30, 850);
  if (rank) ctx.drawImage(rank, 425, 10, 66, 66);
  box(ctx, 22, 82, 496, 244, 20, p.card);
  label(ctx, nickname, 42, 130, p.ink, 22, 800, 190);
  label(ctx, '已获成就', 42, 190, p.muted, 15);
  label(ctx, unlockedCount, 39, 249, p.turf, 60, 900, 106);
  label(ctx, '/ ' + totalCount, 43, 280, p.muted, 20);
  if (stage) {
    const scale = Math.min(279 / stage.width, 220 / stage.height);
    const w = stage.width * scale, h = stage.height * scale;
    ctx.drawImage(stage, 223 + (279 - w) / 2, 94 + (220 - h) / 2, w, h);
  } else {
    const frames = (await Promise.all(companionFrames.map(loadImage))).filter(Boolean);
    const size = Math.min(185, 282 / Math.max(1, frames.length) * 1.35);
    frames.forEach((img, i) => ctx.drawImage(img, 220 + (i + 0.5) * 282 / frames.length - size / 2, 210 - size / 2, size, size));
  }
  badges.forEach((badge, i) => {
    const x = 24 + i % 2 * 248;
    const y = 340 + Math.floor(i / 2) * 49;
    box(ctx, x, y, 240, 40, 10, p.tint);
    label(ctx, badge.name, x + 13, y + 26, p.ink, 16, 720, 214);
  });
  await footer(sheet, footerY, '听音大作战');
  await download(sheet.canvas, '听音成就-' + nickname);
  return sheet.hasQr;
}

export function formatShareText(summary) {
  const grid = (summary.rounds || []).map(r => r.correct ? '🟩' : '🟥').join('');
  return ['赛马娘演出综合站 听音大作战', summary.title + ' · ' + summary.ratingLevel,
    '得分 ' + summary.score + '　命中 ' + summary.correct + '/' + summary.played, grid, playUrl].join('\n');
}
