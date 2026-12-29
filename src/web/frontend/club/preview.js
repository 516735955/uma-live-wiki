import { device } from '/src/battle/client/device.js';
import { gameShelf, renderGames, shortcuts } from '/src/shared/game-catalog.js';

const viewfinder = `
  <g transform="translate(180 180)">
    <circle r="169" stroke="#679f87" opacity=".45"/>
    <circle r="156" stroke="#75a894" stroke-width="9" stroke-dasharray="1 6"/>
    <circle r="144" stroke="#c29546" stroke-width="2"/>
    <circle r="127" fill="#fffdf2" stroke="#19765f" stroke-width="3"/>
    <circle r="115" stroke="#bdd6c8" stroke-width="9" stroke-dasharray="92 8 25 8 40 8"/>
    <path stroke="#0e6f5c" stroke-width="6" d="M-135-85v-50h50m170 0h50v50m0 170v50H85m-170 0h-50V85"/>
    <path stroke="#277b69" stroke-width="2" d="M0-185v80m0 210v80M-185 0h80m210 0h80"/>
    <path fill="#0e725d" d="M-74-73h40l-4 21-10 4C-72 15-46 57 0 57S72 15 48-48l-10-4-4-21h40C117 17 77 91 0 91S-117 17-74-73Z"/>
    <g fill="#f1cb79">
      <circle cx="-72" cy="-18" r="6"/><circle cx="-65" cy="32" r="6"/><circle cx="-31" cy="68" r="6"/>
      <circle cx="72" cy="-18" r="6"/><circle cx="65" cy="32" r="6"/><circle cx="31" cy="68" r="6"/>
      <path d="M-74-73h40l-2 9h-42Zm108 0h40l4 9H36Z"/>
    </g>
    <path fill="#d69b27" d="M0-53Q3-12 38-9 3-5 0 36-3-5-38-9-3-12 0-53ZM-151-35l-8-12 8-12 8 12ZM151 35l-8 12 8 12 8-12Z"/>
  </g>`;

const trophy = `
  <circle cx="180" cy="180" r="157" stroke="#ffdb93" opacity=".55"/>
  <circle cx="180" cy="180" r="142" stroke="#ffda9a" stroke-width="5" opacity=".6" stroke-dasharray="1 7"/>
  <path stroke="#e6b366" stroke-width="11" d="M128 115H78q0 68 67 73m87-73h50q0 68-67 73"/>
  <path fill="#f8ce82" d="M110 91h140c-1 75-17 109-54 127l-3 27 32 12v14h-90v-14l32-12-3-27c-37-18-53-52-54-127Z"/>
  <path fill="#d6984d" d="M180 91h70c-1 75-17 109-54 127l-3 27 32 12v14h-45Z"/>
  <path fill="#fff0bd" d="M104 86h152v13H104Zm76 27 10 22 25 3-18 17 4 25-21-12-21 12 4-25-18-17 25-3Z"/>
  <g fill="#f7d78f">
    <path d="M81 219q30 9 30 39-27-11-30-39Zm8 39q28-2 42 21-29 3-42-21Zm189-39q-30 9-30 39 27-11 30-39Zm-8 39q-28-2-42 21 29 3 42-21Z"/>
    <path d="m275 60 5 16 15 5-15 5-5 16-5-16-15-5 15-5ZM75 66l4 10 10 4-10 4-4 10-4-10-10-4 10-4Z"/>
  </g>`;

const tiles = `
  <g transform="rotate(-9 180 180)">
    <rect x="50" y="50" width="260" height="260" rx="28" stroke="#a4dbda" stroke-width="2"/>
    <rect x="60" y="60" width="240" height="240" rx="21" stroke="#a4dbda" stroke-dasharray="3 6"/>
    ${Array.from({ length:9 }, (_,i) => `<rect x="${72+i%3*74}" y="${72+Math.floor(i/3)*74}"
      width="67" height="67" rx="10" fill="${i%4 === 0 ? '#ffd787' : i%2 ? '#d7f3ea' : '#79beba'}"/>`).join('')}
    <path fill="#174963" d="M104 82h7l14 9v11l-14-8v22c0 13-22 14-22 2 0-8 8-12 15-10Zm75 72 7 17 18 2-13 13 3 17-15-9-16 9 3-17-13-13 18-2Z"/>
    <path d="m236 252 12 12 21-24" stroke="#174963" stroke-width="8" stroke-linecap="round" stroke-linejoin="round"/>
  </g>`;

const bowl = `
  <circle cx="180" cy="180" r="152" stroke="#cb6b34" stroke-width="2"/>
  <circle cx="180" cy="180" r="140" stroke="#ce8236" stroke-width="6" stroke-dasharray="2 8"/>
  <path stroke="#713824" stroke-width="8" stroke-linecap="round" d="m200 167 61-100m-50 107 79-82"/>
  <path stroke="#d78936" stroke-width="6" stroke-linecap="round" d="M142 105q10-12 0-23t0-23m36 38q10-12 0-22t0-22m34 48q10-12 0-22t0-22"/>
  <path fill="#fffdf3" stroke="#dc994e" stroke-width="3" d="M67 186q-2-34 30-40 7-31 45-24 32-27 66-2 42-6 51 27 31 0 36 39Z"/>
  <path fill="#dc803a" d="M162 179a33 33 0 1 1 64 0Z"/>
  <path fill="#b9472c" d="M64 175h232q-6 72-82 92l6 16h-80l6-16q-75-20-82-92Z"/>
  <path stroke="#ffcc7c" stroke-width="5" d="M70 191h220m-210 18h200m-135 57h70"/>
  <path stroke="#27826a" stroke-linecap="round" stroke-width="7" d="m107 156 13-8m16 13 10-5m-9-16 10 3m103 11 7 5"/>`;

const games = [
  {
    id:'identify', name:'托雷纳识马挑战', path:'/zh-Hans/games/identify',
    emblem:viewfinder, description:'看细节，辨角色', tabs:['multi','rank','achievements'],
  },
  {
    id:'cup', name:'托雷纳本命杯', path:'/zh-Hans/games/cup',
    emblem:trophy,
    description:'八人淘汰赛，你选谁夺冠？', action:'开打角色杯', modes:['guess','songs','match'],
  },
  {
    id:'grid', name:'特雷森九宫格', path:'/zh-Hans/games/grid',
    emblem:tiles,
    description:'看歌单，排对九个人', modes:['daily','duel','links'], labels:{daily:'每日一盘'},
  },
  {
    id:'diner', name:'小栗帽食堂', path:'/zh-Hans/games/diner',
    emblem:bowl,
    description:'两口锅，准时上齐三桌菜', modes:['lunch','kitchen','friend'],
  },
];

const modes = {
  ...shortcuts,
  daily:['每日擂台','M5 5h14v15H5zM8 3v4m8-4v4M5 10h14m-10 5 2 2 4-4'],
  guess:['猜我本命','M5 4h14l-1 6c-1 8-11 8-12 0zM5 6H2c0 4 2 6 5 6m12-6h3c0 4-2 6-5 6m-5 4v4m-4 0h8'],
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
    <a href="/zh-Hans/games/coach">
      <svg aria-hidden="true" viewBox="0 0 160 130" fill="none">
        <g transform="rotate(-10 80 65)">
          <rect x="38" y="15" width="83" height="100" rx="6" fill="#337767"/>
          <path d="M47 19h68v88H47Z" fill="#fff9e8"/><path d="M55 19v87M64 43h41M64 56h35M64 69h30" stroke="#74aa97" stroke-width="3"/>
          <path d="M78 93 87 72l50-41 10 12-52 43Z" fill="#d59839"/><path d="M78 93l4-10 6 6Z" fill="#245d57"/>
        </g>
      </svg>
      <h2>训练员人格测试</h2><span>她眼里的你，是什么样？</span></a>
    <a href="/zh-Hans/games/poster">
      <svg aria-hidden="true" viewBox="0 0 160 130" fill="none">
        <path d="M23 30 95 9l27 92-72 20Z" fill="#d5a154"/>
        <g transform="rotate(9 88 65)">
          <rect x="51" y="15" width="77" height="101" rx="4" fill="#fffcf3" stroke="#ab5a49" stroke-width="2"/>
          <path d="M60 24h59v67H60Z" fill="#b75e4c"/><path d="m89 33 8 16 17 4-13 13 3 17-15-9-16 9 3-17-13-13 18-4Z" fill="#ffdb91"/>
          <path d="M65 103h49" stroke="#ab5a49" stroke-width="3"/>
        </g>
      </svg>
      <h2>本命海报</h2><span>挑本命，做一张专属锁屏</span></a>
  </section>`;
const syncEdge = () => device.post('edge', document.querySelector('meta[name="theme-color"]').content);
device.connect(type => {
  if (type === 'connected') syncEdge();
  if (type === 'back') device.post('background');
});
shelf.addEventListener('click', event => {
  const link = event.target.closest('a');
  if (!link || event.defaultPrevented || event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  link.dataset.opening = '';
  device.pulse('tap');
  setTimeout(() => link.removeAttribute('data-opening'), 3000);
});
window.addEventListener('pageshow', event => {
  shelf.querySelectorAll('[data-opening]').forEach(a => a.removeAttribute('data-opening'));
  if (event.persisted) syncEdge();
});
