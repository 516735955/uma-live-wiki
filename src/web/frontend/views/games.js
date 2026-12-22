import { gameShelf, prepareCovers } from '/src/shared/game-catalog.js';
import { androidDownload, appleMobile } from '/src/shared/tracen-install.js';

export const bindings = [];
export function setup() {
  const shelf = Vue.ref();
  Vue.onMounted(() => prepareCovers(shelf.value));
  return { shelf };
}

export const template = `
  <section class="games-hall tracen-hall" aria-labelledby="games-heading">
    <header class="games-install">
      <h1 id="games-heading" class="hall-mark"><img src="/media/battle/tracen-club.svg" alt="特雷森游戏大厅"></h1>
      ${appleMobile ? `<a class="games-install-main" href="/src/battle/client/hall.html" aria-label="打开特雷森独立游戏大厅">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 16V4m-4 4 4-4 4 4M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>
        主屏大厅
      </a>` : `<a class="games-install-main" download href="${androidDownload}" aria-label="下载特雷森游戏大厅 Android 版">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>
        下载 APP
      </a>`}
    </header>
    <div ref="shelf" class="arcade-shelf">${gameShelf}</div>
  </section>
`;
