const fallbackSvgCache = new Map();

export function buildMagazineFallback(name, variant = 'place') {
  const key = variant + ':' + (name || '赛');
  if (fallbackSvgCache.has(key)) return fallbackSvgCache.get(key);
  const glyph = (Array.from(String(name || '赛').trim())[0] || '赛').toUpperCase();
  const safe = glyph.replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]));
  const isPortrait = variant === 'person';
  const w = isPortrait ? 300 : 400;
  const h = isPortrait ? 400 : 250;
  const cx = w / 2, cy = h / 2 + (isPortrait ? 18 : 16);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">
    <defs>
      <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#eef2fc"/><stop offset="100%" stop-color="#e3eaf9"/></linearGradient>
      <linearGradient id="acc" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#3157ed"/><stop offset="100%" stop-color="#213aa8"/></linearGradient>
    </defs>
    <rect width="${w}" height="${h}" fill="url(#bg)"/>
    <path d="M0 0 L${Math.round(w * 0.34)} 0 L${Math.round(w * 0.18)} ${h} L0 ${h} Z" fill="url(#acc)" opacity="0.11"/>
    <path d="M${Math.round(w * 0.82)} 0 L${w} 0 L${w} ${Math.round(h * 0.42)} Z" fill="#ff7b16" opacity="0.16"/>
    <circle cx="${cx}" cy="${cy - 16}" r="${isPortrait ? 58 : 48}" fill="#ffffff" fill-opacity="0.72"/>
    <text x="${cx}" y="${cy + (isPortrait ? 8 : 4)}" text-anchor="middle" font-family="PingFang SC, Microsoft YaHei, sans-serif" font-size="${isPortrait ? 64 : 54}" font-weight="700" fill="#213aa8">${safe}</text>
  </svg>`;
  const uri = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  fallbackSvgCache.set(key, uri);
  return uri;
}
