'use strict';
const { escapeText } = require('../shared/html-text.js');
const routes = require('../shared/route-utils.js');

const marker = '<!-- album directory bootstrap -->';
const sizes = routes.albumCoverSizes;
const boot = '<div id="app-boot" class="app-boot" aria-hidden="true">';
const skeleton = '<div class="app-boot-line"></div><div class="app-boot-line"></div>';

function card(album, index) {
  if (!/^[\w-]+$/.test(album.id)) return '';
  const images = routes.albumCoverPreviews(album);
  const cover = /^\/media\/music\/albums\/[\w.-]+$/.test(album.cover) ? album.cover : '/media/interface/placeholders/album-placeholder.svg';
  const src = images.find(([width]) => width === '320')?.[1] || images[0]?.[1] || cover;
  const srcset = routes.albumCoverSrcset(album);
  return '<a class="album-card" href="/zh-Hans/music/albums/' + album.id + '">' +
    '<img class="album-cover" src="' + src + '"' + (srcset ? ' srcset="' + srcset + '" sizes="' + sizes + '"' : '') +
    ' alt="" width="320" height="320" decoding="async" loading="' + (index < 2 ? 'eager' : 'lazy') +
    '" fetchpriority="' + (index === 0 ? 'high' : 'auto') + '">' +
    '<div class="album-info"><div class="album-name">' + escapeText(album.name || '') +
    '</div><div class="album-count">' + escapeText([album.release, album.type].filter(Boolean).join('　')) +
    '</div></div></a>';
}

function albumEntry(html, data) {
  if (!html.includes(marker)) return html;
  const srcset = routes.albumCoverSrcset(data.items[0]);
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
