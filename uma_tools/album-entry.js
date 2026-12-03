'use strict';
const { escapeText } = require('./html-text');

const marker = '<!-- album directory bootstrap -->';
const sizes = '(max-width: 600px) 46vw, (max-width: 1024px) 31vw, 280px';
const boot = '<div id="app-boot" class="app-boot" aria-hidden="true">';
const skeleton = '<div class="app-boot-line"></div><div class="app-boot-line"></div>';

function imageSet(album) {
  return Object.entries(album?.cover_previews || {})
    .filter(([width, url]) => /^(160|320|480)$/.test(width) &&
      /^\/album_covers\/previews\/[a-f0-9]{20}-\d+\.webp$/.test(url));
}

function card(album, index) {
  const images = imageSet(album);
  if (!images.length || !/^[\w-]+$/.test(album.id)) return '';
  const src = images.find(([width]) => width === '320')?.[1] || images[0][1];
  const srcset = images.map(([width, url]) => url + ' ' + width + 'w').join(', ');
  return '<a class="album-card" href="/zh-Hans/music/albums/' + album.id + '">' +
    '<img class="album-cover" src="' + src + '" srcset="' + srcset + '" sizes="' + sizes +
    '" alt="" width="320" height="320" fetchpriority="' + (index === 0 ? 'high' : 'low') + '">' +
    '<div class="album-info"><div class="album-name">' + escapeText(album.name || '') +
    '</div><div class="album-count">' + escapeText([album.release, album.type].filter(Boolean).join('　')) +
    '</div></div></a>';
}

async function albumEntry(html, catalog) {
  if (!html.includes(marker)) return html;
  const data = await catalog.albums(new URLSearchParams({ page: '1', page_size: '30', sort: 'newest' }));
  const previews = imageSet(data.items[0]);
  const srcset = previews.map(([width, url]) => url + ' ' + width + 'w').join(', ');
  const preload = srcset ? '<link rel="preload" as="image" imagesrcset="' + escapeText(srcset) +
    '" imagesizes="' + sizes + '" fetchpriority="high">' : '';
  const json = JSON.stringify(data).replace(/</g, '\\u003c');
  const firstScreen = data.items.slice(0, 4).map(card).join('');
  if (firstScreen) {
    html = html.replace(boot, '<div id="app-boot" class="app-boot" data-album-entry>')
      .replace(skeleton, () => '<div class="albums-grid album-database-grid">' + firstScreen + '</div>');
  }
  return html.replace(marker, () => preload + '<script type="application/json" id="uma-album-entry">' + json + '</script>');
}

module.exports = { albumEntry };
