export const newsTypeOptions = Object.entries({
  all: '全部',
  event: '演出动态',
  cd: '音乐发行',
  anime: '动画与配信',
  manga: '漫画与出版',
  programme: '官方节目',
  behind: '专访与幕后',
  exhibit: '展览与联动',
  game: '游戏公告',
  media: '企划动态',
}).map(([value, label]) => ({ value, label }));

export const recentNewsRanges = [
  {value:'all',label:'全部'}, {value:'7',label:'一周内'},
  {value:'30',label:'一月内'}, {value:'365',label:'一年内'},
];

export function isNewsArchiveYear(value) {
  return /^(?:19|20)\d{2}$/.test(value || '');
}

export function normalizeNewsRange(value) {
  return isNewsArchiveYear(value) || recentNewsRanges.some(option => option.value === value) ? value : 'all';
}

export function newsTypeOf(item) {
  if (item.category && newsTypeOptions.some(row => row.value === item.category)) return item.category;
  if (item.announce_label === 4) return 'cd';
  if (item.announce_label !== 3) return 'game';
  const title = item.title || '';
  if (/展覧会|原画展|展示会|コラボ|联动|聯動|快闪/.test(title)) return 'exhibit';
  if (/WORLD TOUR|THE STAGE|ライブイベント|公演|舞台挨拶|チケット|抽選|上演|见面会|售票/.test(title)) return 'event';
  if (/番組|ぱかライブ\s*TV|PakaLive\s*TV/i.test(title)) return 'programme';
  if (/WINNING LIVE|サウンドトラック|楽曲.*配信|CD.*発売/i.test(title)) return 'cd';
  if (/アニメ|劇場版|Blu-ray/i.test(title)) return 'anime';
  return 'media';
}

export function newsTypeLabel(item) {
  return item ? newsTypeOptions.find(row => row.value === newsTypeOf(item)).label : '';
}

// Official and Lantis timestamps without an offset are published in Japan.
export function newsTimestamp(value) {
  const text = String(value || '').replace(' ', 'T');
  return Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(text) ? text + 'T00:00:00+09:00'
    : /(?:Z|[+-]\d{2}:?\d{2})$/i.test(text) ? text : text + '+09:00');
}
