// Both the site and the installed hall render this static catalog.
export const games = [
  {
    id: 'battle', name: '托雷纳听音挑战', path: '/zh-Hans/music/battle',
    art: '/media/characters/illustrations/daitakuhelios.png',
    description: '听旋律，辨声线', tabs: ['multi','rank','achievements'],
  },
];

const multiplayer = ['联机对战','M2 21v-1a7 7 0 0 1 14 0v1M16 4a4 4 0 0 1 0 8m2 2a7 7 0 0 1 4 6v1M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0'];
const shortcuts = {
  multi: multiplayer, room: multiplayer,
  rank: ['排行榜','M3 21V10h6v11m0 0V4h6v17m0 0v-7h6v7M2 21h20'],
  achievements: ['荣誉展台','M19 9a7 7 0 1 1-14 0 7 7 0 1 1 14 0M7 14l-2 8 7-3 7 3-2-8M9 9l2 2 4-4'],
  album: ['角色图鉴','M12 6Q7 3 2 5v15q5-2 10 1 5-3 10-1V5q-5-2-10 1v15M5.5 9h3m7 0h3'],
};

// Wait for a complete cover even when a WebView paints images progressively.
export function prepareCovers(shelf) {
  for (const image of shelf.querySelectorAll('.arcade-art')) {
    const ready = () => {
      image.hidden = !image.naturalWidth;
      image.closest('.game').removeAttribute('aria-busy');
    };
    if (image.decode) image.decode().then(ready,ready);
    else if (image.complete) ready();
    else image.onload = image.onerror = ready;
  }
}
export const gameShelf = games.map(game => `
  <article class="arcade-game" data-game="${game.id}">
    <a class="game" href="${game.path}" aria-busy="true" aria-label="进入${game.name}">
      <span class="arcade-print" aria-hidden="true"></span>
      <img class="arcade-art" src="${game.art}" alt="" draggable="false" fetchpriority="high" decoding="async" hidden>
      <div class="arcade-title">
        <h2>托雷纳<span>${game.name.slice(3)}</span></h2>
        <p>${game.description}</p>
      </div>
      <strong class="arcade-play">进入游戏</strong>
    </a>
    <nav aria-label="${game.name}快捷入口">${game.tabs.map(tab => {
      const [label,path] = shortcuts[tab];
      return `<a href="${game.path}?tab=${tab}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>${label}</a>`;
    }).join('')}</nav>
  </article>
`).join('');
