'use strict';
const { escapeText } = require('./html-text');

const marker = '<!-- album directory bootstrap -->';

async function albumEntry(html, catalog) {
  if (!html.includes(marker)) return html;
  const data = await catalog.albums(new URLSearchParams({ page: '1', page_size: '30', sort: 'newest' }));
  const previews = Object.entries(data.items[0]?.cover_previews || {})
    .filter(([width, url]) => /^(160|320|480)$/.test(width) &&
      /^\/album_covers\/previews\/[a-f0-9]{20}-\d+\.webp$/.test(url));
  const srcset = previews.map(([width, url]) => url + ' ' + width + 'w').join(', ');
  const preload = srcset ? '<link rel="preload" as="image" imagesrcset="' + escapeText(srcset) +
    '" imagesizes="(max-width: 600px) 46vw, (max-width: 1024px) 31vw, 280px" fetchpriority="high">' : '';
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  return html.replace(marker, () => preload + '<script type="application/json" id="uma-album-entry">' + json + '</script>');
}

module.exports = { albumEntry };
