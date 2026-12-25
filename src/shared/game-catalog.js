// Both the site and the installed hall render this static catalog.
export const games = [
  {
    id: 'battle', name: '托雷纳听音挑战', path: '/zh-Hans/music/battle',
    art: '/media/characters/illustrations/daitakuhelios.png',
    description: '听旋律，辨声线', tabs: ['multi','rank','achievements'],
  },
  {
    id:'identify', name:'托雷纳识马挑战', path:'/zh-Hans/games/identify',
    art:'/media/characters/illustrations/daringtact.png',
    description:'看细节，猜出她', tabs:['daily','room','album'],
  },
  {
    id:'cup', name:'托雷纳本命杯', path:'/zh-Hans/games/cup',
    art:'/media/characters/illustrations/tokaiteio.png',
    description:'最后一首安可，交给谁？', modes:['roles','songs','match'],
  },
  {
    id:'grid', name:'特雷森九宫格', path:'/zh-Hans/games/grid',
    art:'/media/characters/illustrations/mejiromcqueen.png',
    description:'九个席位，一人一格', modes:['daily','duel','links'],
  },
  {
    id:'diner', name:'小栗帽食堂', path:'/zh-Hans/games/diner',
    art:'/media/characters/illustrations/oguricap.png',
    description:'两口锅，三桌客人', modes:['lunch','kitchen','friend'],
  },
];

const multiplayer = ['联机对战','M2 21v-1a7 7 0 0 1 14 0v1M16 4a4 4 0 0 1 0 8m2 2a7 7 0 0 1 4 6v1M13 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0'];
const shortcuts = {
  daily:['每日擂台','M5 5h14v15H5zM8 3v4m8-4v4M5 10h14m-10 5 2 2 4-4'],
  roles:['角色杯','M5 4h14l-1 6c-1 8-11 8-12 0zM5 6H2c0 4 2 6 5 6m12-6h3c0 4-2 6-5 6m-5 4v4m-4 0h8'],
  songs:['歌曲杯','M10 17V6l10-3v12M10 17a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0m10-2a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0'],
  match:['默契赛',multiplayer[1]],
  duel:['双人抢格',multiplayer[1]],
  links:['连连看','M3 3h7v7H3zM14 14h7v7h-7zM14 6h4v4M6 14v4h4'],
  lunch:['午市挑战','M3 13h18m-17 0a8 8 0 0 1 16 0M12 4V2M3 17h18m-15 0 2 4h8l2-4'],
  kitchen:['小厨房','M3 10h15v5a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5zm15 1 4-3M7 6V3m5 3V3'],
  friend:['好友开店',multiplayer[1]],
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
        <h2>${game.name.slice(0,3)}<span>${game.name.slice(3)}</span></h2>
        <p>${game.description}</p>
      </div>
      <strong class="arcade-play">${game.id === 'cup' ? '猜我本命' : '进入游戏'}</strong>
    </a>
    <nav aria-label="${game.name}快捷入口">${(game.modes || game.tabs).map(tab => {
      const [label,path] = shortcuts[tab];
      return `<a href="${game.path}?${game.modes?'mode':'tab'}=${tab}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>${game.id==='grid' && tab==='daily'?'每日一盘':label}</a>`;
    }).join('')}</nav>
  </article>
`).join('') + `
  <section class="club-studio" aria-label="训练员手记与本命创作">
    <a href="/zh-Hans/games/coach"><img alt="" src="/media/characters/illustrations/nicenature.png" loading="lazy">
      <h2>训练员人格测试</h2><span>从雨后的跑道开始</span></a>
    <a href="/zh-Hans/games/poster"><img alt="" src="/media/characters/illustrations/riceshower.png" loading="lazy">
      <h2>本命海报</h2><span>给朋友留半张舞台</span></a>
  </section>`;
