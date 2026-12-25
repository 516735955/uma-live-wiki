import { device } from '/src/battle/client/device.js';
import { gameShelf, prepareCovers, renderGames, shortcuts } from '/src/shared/game-catalog.js';

const games = [
  {
    id:'identify', name:'托雷纳识马挑战', path:'/zh-Hans/games/identify',
    art:'/media/characters/illustrations/daringtact.png',
    description:'看细节，猜出她', tabs:['daily','room','album'],
  },
  {
    id:'cup', name:'托雷纳本命杯', path:'/zh-Hans/games/cup',
    art:'/media/characters/illustrations/tokaiteio.png',
    description:'最后一首安可，交给谁？', action:'猜我本命', modes:['roles','songs','match'],
  },
  {
    id:'grid', name:'特雷森九宫格', path:'/zh-Hans/games/grid',
    art:'/media/characters/illustrations/mejiromcqueen.png',
    description:'九个席位，一人一格', modes:['daily','duel','links'], labels:{daily:'每日一盘'},
  },
  {
    id:'diner', name:'小栗帽食堂', path:'/zh-Hans/games/diner',
    art:'/media/characters/illustrations/oguricap.png',
    description:'两口锅，三桌客人', modes:['lunch','kitchen','friend'],
  },
];

const modes = {
  ...shortcuts,
  daily:['每日擂台','M5 5h14v15H5zM8 3v4m8-4v4M5 10h14m-10 5 2 2 4-4'],
  roles:['角色杯','M5 4h14l-1 6c-1 8-11 8-12 0zM5 6H2c0 4 2 6 5 6m12-6h3c0 4-2 6-5 6m-5 4v4m-4 0h8'],
  songs:['歌曲杯','M10 17V6l10-3v12M10 17a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0m10-2a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0'],
  match:['默契赛',shortcuts.multi[1]],
  duel:['双人抢格',shortcuts.multi[1]],
  links:['连连看','M3 3h7v7H3zM14 14h7v7h-7zM14 6h4v4M6 14v4h4'],
  lunch:['午市挑战','M3 13h18m-17 0a8 8 0 0 1 16 0M12 4V2M3 17h18m-15 0 2 4h8l2-4'],
  kitchen:['小厨房','M3 10h15v5a5 5 0 0 1-5 5H8a5 5 0 0 1-5-5zm15 1 4-3M7 6V3m5 3V3'],
  friend:['好友开店',shortcuts.multi[1]],
};

const shelf = document.getElementById('shelf');
shelf.innerHTML = gameShelf + renderGames(games, modes) + `
  <section class="club-studio" aria-label="训练员手记与本命创作">
    <a href="/zh-Hans/games/coach"><img alt="" src="/media/characters/illustrations/nicenature.png" loading="lazy">
      <h2>训练员人格测试</h2><span>从雨后的跑道开始</span></a>
    <a href="/zh-Hans/games/poster"><img alt="" src="/media/characters/illustrations/riceshower.png" loading="lazy">
      <h2>本命海报</h2><span>给朋友留半张舞台</span></a>
  </section>`;
prepareCovers(shelf);
device.connect(() => {});
shelf.addEventListener('click', event => {
  const link = event.target.closest('a');
  if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  link.dataset.opening = '';
  device.pulse('tap');
  setTimeout(() => link.removeAttribute('data-opening'), 3000);
});
window.addEventListener('pageshow', () => shelf.querySelectorAll('[data-opening]').forEach(a => a.removeAttribute('data-opening')));
