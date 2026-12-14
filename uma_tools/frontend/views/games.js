export const bindings = ['routes'];

export const template = `
  <section class="games-hall" aria-labelledby="games-heading">
    <h1 id="games-heading">游戏大厅</h1>
    <a class="games-feature" :href="routes.battle()" aria-label="进入托雷纳听音挑战">
      <div class="games-sound" aria-hidden="true">
        <svg viewBox="0 0 400 180" fill="none" stroke="currentColor" stroke-width="5" stroke-linecap="round">
          <path id="games-wave" d="M5 88v4m10-11v18m10-32v46m10-37v28m10-20v12m10-33v54m10-80v106m10-93v80m10-64v48m10-36v24m10-46v68m10-83v98m10-78v58m10-39v20"/>
          <use href="#games-wave" transform="translate(400 0) scale(-1 1)"/>
        </svg>
        <span><img src="/uma_tools/img/battle/mark.svg" alt=""></span>
      </div>
      <div class="games-copy">
        <h2>托雷纳听音挑战</h2>
        <p>听片段猜歌名，凭声线认出马娘。<br>独自冲榜，或邀请好友同场竞速。</p>
        <span class="games-enter">进入游戏</span>
      </div>
    </a>
    <div class="games-reserved" v-for="slot in 2" :key="slot">
      <svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true">
        <circle cx="16" cy="16" r="14" stroke-dasharray="4 4"/><path d="M10 16h12m-6-6v12"/>
      </svg>
      敬请期待
    </div>
  </section>
`;
