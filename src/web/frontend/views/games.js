import { games } from '/src/shared/game-catalog.js';
import { androidDownload, appleMobile } from '/src/shared/tracen-install.js';

const moreGames = games.filter(game => game.id !== 'battle').map(game =>
  `<a class="games-extra" href="${game.path}"><img src="${game.mark}" alt=""><strong>${game.name}</strong><span>${game.description}</span></a>`
).join('');

export const bindings = ['routes'];

export const template = `
  <section class="games-hall" aria-labelledby="games-heading">
    <header class="games-install">
      <i aria-hidden="true"></i>
      <h2>特雷森游戏大厅</h2>
      ${appleMobile ? `<a class="games-install-main" href="/src/battle/client/hall.html" aria-label="打开特雷森独立游戏大厅">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m-4 4 4-4 4 4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>
        主屏大厅
      </a>` : `<a class="games-install-main" download href="${androidDownload}" aria-label="下载特雷森游戏大厅 Android 版">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>
        下载 APP
      </a>`}
    </header>
    <a class="games-feature" :href="routes.battle()" aria-label="进入托雷纳听音挑战">
      <div class="games-sound" aria-hidden="true">
        <svg viewBox="0 0 400 180" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round">
          <path id="games-wave" d="M5 88v4m10-11v18m10-32v46m10-37v28m10-20v12m10-33v54m10-80v106m10-93v80m10-64v48m10-36v24m10-46v68m10-83v98m10-78v58m10-39v20"/>
          <use href="#games-wave" transform="translate(400 0) scale(-1 1)"/>
        </svg>
        <span></span>
      </div>
      <div class="games-copy">
        <h1 id="games-heading">托雷纳<span>听音挑战</span></h1>
        <p>听片段猜歌名，凭声线认出马娘。<br>独自冲榜，或邀请好友同场竞速。</p>
        <span class="games-enter">进入游戏</span>
      </div>
    </a>
    <nav class="games-shortcuts" aria-label="听音挑战快捷入口">
      <a :href="routes.battle() + '?tab=multi'">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="9" cy="8" r="4"/><path d="M2 21v-1a7 7 0 0 1 14 0v1M16 4a4 4 0 0 1 0 8m2 2a7 7 0 0 1 4 6v1"/></svg>
        <strong>联机对战</strong><span>开房间，邀好友或陪练</span>
      </a>
      <a :href="routes.battle() + '?tab=rank'">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 21V10h6v11m0 0V4h6v17m0 0v-7h6v7M2 21h20"/></svg>
        <strong>排行榜</strong><span>查看各赛道的最佳成绩</span>
      </a>
      <a :href="routes.battle() + '?tab=achievements'">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="9" r="7"/><path d="m7 14-2 8 7-3 7 3-2-8M9 9l2 2 4-4"/></svg>
        <strong>荣誉展台</strong><span>查看徽章和解锁条件</span>
      </a>
    </nav>
    ${moreGames}

  </section>
`;
