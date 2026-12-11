import { useBattleController } from '/uma_tools/frontend/battle/battle-controller.js';

import { BattleRelations } from '/uma_tools/frontend/battle/relations.js';

export const component = {
  components: { BattleRelations },
  setup() {
    const instance = Vue.getCurrentInstance();
    const ctrl = useBattleController(instance?.proxy?.$root);
    const expandedReview = Vue.ref(null);
    Vue.watch(ctrl.screen, () => { expandedReview.value = null; });
    Vue.onMounted(() => {
      instance?.proxy?.$nextTick(() => window.dispatchEvent(new CustomEvent('uma-page-rendered')));
    });
    return { ...ctrl, expandedReview };
  },
  template: `
<div class="bg-app">
  <!-- ==================== COMPACT GAME TOP BAR ==================== -->
  <header class="bg-topbar">
    <div class="bg-top-left">
      <a v-if="screen === 'lobby'" class="bg-pill-btn" href="/zh-Hans/" aria-label="返回赛马娘演出综合站">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>
        <span>返回主站</span>
      </a>
      <button v-else type="button" class="bg-pill-btn bg-exit-btn" aria-label="退出" @click="screen === 'room' ? sendRoomAction('leave') : exitSoloGame()">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
        <span class="bg-exit-label">退出</span>
      </button>

      <div v-if="screen === 'lobby' && tab !== 'solo'" class="bg-brand">
        <span class="bg-brand-mark" aria-hidden="true">♪</span>
        <strong>听音大作战</strong>
      </div>
      <div v-else-if="screen !== 'lobby'" class="bg-stage-badge">
        <span v-if="screen === 'arena' && run" class="bg-gate-pill num">
          {{ String(run.played + (phase === 'reveal' || run.status === 'finished' ? 0 : 1)).padStart(2, '0') }}{{ run.config.play === 'challenge' ? '题' : '/' + String(run.config.count).padStart(2, '0') }}
        </span>
        <span class="bg-mode-tag bg-ellipsis">
          {{ screen === 'room' ? ('特雷森冲线赛 ' + (roomState?.code || '')) : screen === 'result' ? '赛后复盘' : (run?.config?.play === 'race' ? '合唱赛' : activeMode === 'song' ? '猜歌曲' : activeMode === 'chara-solo' ? '猜角色Solo' : '猜角色语音') }}
        </span>
        <span v-if="screen === 'arena' && run?.config?.play === 'race'" class="bg-chorus-tag num">
          选2人 {{ selectedIds.length }}/2
        </span>
        <span v-if="screen === 'arena' && run?.livesLeft !== null" class="bg-lives-tag num">
          生命 {{ run.livesLeft > 0 ? '♥'.repeat(run.livesLeft) : '0' }}
        </span>
      </div>
    </div>

    <nav v-if="screen === 'lobby'" class="bg-tabs" aria-label="游戏导航">
      <button type="button" class="t-solo" :class="{ active: tab === 'solo' }" @click="tab = 'solo'">单人</button>
      <button type="button" class="t-multi" :class="{ active: tab === 'multi' }" @click="tab = 'multi'">联机</button>
      <button type="button" class="t-rank" :class="{ active: tab === 'rank' }" @click="tab = 'rank'">排行</button>
      <button type="button" class="t-ach" :class="{ active: tab === 'achievements' }" @click="tab = 'achievements'">我的成就</button>
    </nav>

    <div class="bg-top-right">
      <div v-if="screen === 'arena' && run" class="bg-hud-scores">
        <div class="bg-stat-box"><span>得分</span><strong class="num">{{ run.score }}</strong></div>
        <div class="bg-stat-box" :class="{ hot: currentStreak >= 3 }"><span>连对</span><strong class="num">{{ currentStreak }}</strong></div>
      </div>
      <button v-else-if="screen === 'lobby'" type="button" class="bg-user-chip" @click="userIdentity.kind === 'account' ? openSiteLogin() : (nicknameError = '', nicknameDraft = userIdentity.nickname || '', nicknamePrompt = true)">
        <img v-if="userIdentity.avatarUrl" :src="userIdentity.avatarUrl" alt="">
        <span v-else class="bg-user-dot">{{ (userIdentity.nickname || '游')[0] }}</span>
        <span class="bg-user-name">{{ userIdentity.nickname || '游客' }}</span>
      </button>

      <button type="button" class="bg-icon-btn" :aria-label="theme === 'dark' ? '切换亮色' : '切换暗色'" @click="toggleTheme">
        <svg v-if="theme === 'light'" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
        <svg v-else viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg>
      </button>
    </div>
  </header>

  <div v-if="toast" class="bg-toast" role="status">{{ toast }}</div>
  <div v-if="errorMsg" class="bg-alert" role="alert">
    <span>{{ errorMsg }}</span>
    <button type="button" @click="errorMsg = ''">关闭</button>
  </div>

  <!-- Nickname / Login Modal -->
  <div v-if="nicknamePrompt" class="bg-modal-mask" @click.self="closeNicknameModal">
    <div class="bg-modal" role="dialog" aria-modal="true" aria-labelledby="game-nickname-title">
      <div class="bg-modal-head">
        <h3 id="game-nickname-title">游戏昵称</h3>
        <button type="button" class="bg-icon-btn is-sm" aria-label="关闭" @click="closeNicknameModal">✕</button>
      </div>
      <input class="bg-input" v-model="nicknameDraft" aria-label="游戏昵称" :aria-invalid="Boolean(nicknameError)" @input="nicknameError = ''" maxlength="16" placeholder="输入 1–8 个中文、字母或数字" autocomplete="nickname" @keyup.enter="confirmNickname">
      <p v-if="nicknameError" class="bg-modal-error" role="alert">{{ nicknameError }}</p>
      <div class="bg-modal-actions">
        <button v-if="userIdentity.accountAvailable" type="button" class="bg-btn-soft" @click="openSiteLogin">登录站内账号</button>
        <button type="button" class="bg-btn-primary is-sm" @click="confirmNickname">保存</button>
      </div>
    </div>
  </div>

  <!-- ==================== FIXED SINGLE-SCREEN BODY ==================== -->
  <main class="bg-viewport">
    <div v-if="loading" class="bg-center-state">正在准备特雷森舞台…</div>

    <!-- ==================== LOBBY: SOLO (3D-CENTRIC TWO-COLUMN) ==================== -->
    <section v-else-if="screen === 'lobby' && tab === 'solo'" class="bg-lobby-grid">
      <div class="bg-console-card">
        <div class="bg-console-head">
          <h1 class="bg-lobby-title">听音大作战</h1>
          <div class="bg-hero-switch" role="tablist" aria-label="题目类型">
            <button type="button" role="tab" :aria-selected="track === 'chara'" :class="{ active: track === 'chara' }" @click="setSoloTrack('chara')">猜角色</button>
            <button type="button" role="tab" :aria-selected="track === 'song'" :class="{ active: track === 'song' }" @click="setSoloTrack('song')">猜歌曲</button>
          </div>
        </div>

        <!-- Fixed-height sub-slot: never shifts card height! -->
        <div v-if="track === 'chara'" class="bg-sub-slot">
          <div class="bg-source-pills">
            <button type="button" :class="{ active: charaSource === 'chara-solo' }" @click="setCharaSource('chara-solo')">听Solo音轨</button>
            <button type="button" :class="{ active: charaSource === 'chara-voice' }" @click="setCharaSource('chara-voice')">听角色语音</button>
          </div>
        </div>

        <!-- Fixed-height play cards -->
        <div class="bg-play-row" :class="{ 'is-three': track === 'chara' && charaSource === 'chara-solo' }">
          <button type="button" class="bg-play-card" :class="{ active: soloCfg.play === 'standard' }" @click="soloCfg.play = 'standard'">常规赛</button>
          <button type="button" class="bg-play-card" :class="{ active: soloCfg.play === 'challenge' }" @click="soloCfg.play = 'challenge'">挑战赛</button>
          <button v-if="track === 'chara' && charaSource === 'chara-solo'" type="button" class="bg-play-card" :class="{ active: soloCfg.play === 'race' }" @click="soloCfg.play = 'race'">合唱赛</button>
        </div>

        <!-- 3 Compact Labeled Setting Rows -->
        <div class="bg-settings-box">
          <div class="bg-set-row">
            <span class="bg-set-label">{{ soloCfg.play === 'challenge' ? '生命' : '题数' }}</span>
            <div class="bg-seg" v-if="soloCfg.play !== 'challenge'">
              <button v-for="n in [10, 30, 50]" :key="n" type="button" :class="{ active: soloCfg.count === n }" @click="soloCfg.count = n">{{ n }}题</button>
            </div>
            <div class="bg-seg" v-else>
              <button type="button" :class="{ active: soloCfg.lives === 1 }" @click="soloCfg.lives = 1">1命</button>
              <button type="button" :class="{ active: soloCfg.lives === 3 }" @click="soloCfg.lives = 3">3命</button>
            </div>
          </div>

          <div class="bg-set-row">
            <span class="bg-set-label">作答</span>
            <div class="bg-seg">
              <button type="button" :class="{ active: soloCfg.answerMode === 'choice' }" @click="soloCfg.answerMode = 'choice'">四选一</button>
              <button type="button" :class="{ active: soloCfg.answerMode === 'blind' }" @click="soloCfg.answerMode = 'blind'">盲选</button>
            </div>
          </div>

          <div class="bg-set-row">
            <span class="bg-set-label">试听</span>
            <div class="bg-seg">
              <button v-for="sec in [10, 5, 2]" :key="sec" type="button" :class="{ active: soloCfg.timeLimit === sec }" @click="soloCfg.timeLimit = sec">{{ sec }}秒</button>
            </div>
          </div>
        </div>

        <button type="button" class="bg-btn-primary bg-launch-cta" :disabled="busy || activePoolCount === 0" @click="startSoloGame">
          {{ busy ? '正在入闸…' : activePoolCount === 0 ? '题库准备中' : '出闸开赛 →' }}
        </button>
      </div>

      <!-- Dedicated 3D Self-Oshi Spotlight Stage (Zero Overlap!) -->
      <aside class="bg-oshi-stage">
        <div class="bg-oshi-halo" :style="{ '--oshi-color': activePetInfo.main }"></div>
        <button v-if="!lobbyActorReady && lobbyCompanion" type="button" class="bg-companion-first" aria-label="和小马互动" @click="greetCompanion">
          <img :key="frameReaction" :class="{ greeting: frameReaction > 0 }" :src="companionFrame(lobbyCompanion)" alt="">
        </button>
        <div ref="lobbyPetEl" class="bg-pet-canvas"></div>
        <div class="bg-oshi-actions" aria-label="角色互动">
          <button type="button" class="bg-oshi-action" @click="playLobbyAction('happy')">互动</button>
          <button type="button" class="bg-oshi-action" @click="playLobbyAction('cheer')">换动作</button>
        </div>
      </aside>
    </section>

    <!-- ==================== LOBBY: MULTIPLAYER (特雷森冲线赛) ==================== -->
    <section v-else-if="screen === 'lobby' && tab === 'multi'" class="bg-multi-grid">
      <div class="bg-panel">
        <div class="bg-panel-head">
          <h2>特雷森冲线赛</h2>
          <div class="bg-seg">
            <button type="button" :class="{ active: track === 'chara' && charaSource === 'chara-solo' }" @click="track = 'chara'; charaSource = 'chara-solo'">Solo</button>
            <button type="button" :class="{ active: track === 'chara' && charaSource === 'chara-voice' }" @click="track = 'chara'; charaSource = 'chara-voice'">语音</button>
            <button type="button" :class="{ active: track === 'song' }" @click="track = 'song'">歌曲</button>
          </div>
        </div>
        <div class="bg-settings-box">
          <div class="bg-set-row">
            <span class="bg-set-label">题数</span>
            <div class="bg-seg">
              <button v-for="n in [10, 30]" :key="n" type="button" :class="{ active: roomCreate.count === n }" @click="roomCreate.count = n">{{ n }}题</button>
            </div>
          </div>
          <div class="bg-set-row">
            <span class="bg-set-label">作答</span>
            <div class="bg-seg">
              <button type="button" :class="{ active: roomCreate.answerMode === 'choice' }" @click="roomCreate.answerMode = 'choice'">四选一</button>
              <button type="button" :class="{ active: roomCreate.answerMode === 'blind' }" @click="roomCreate.answerMode = 'blind'">盲选</button>
            </div>
          </div>
          <div class="bg-set-row">
            <span class="bg-set-label">试听</span>
            <div class="bg-seg">
              <button v-for="sec in [10, 5, 2]" :key="sec" type="button" :class="{ active: roomCreate.timeLimit === sec }" @click="roomCreate.timeLimit = sec">{{ sec }}秒</button>
            </div>
          </div>
        </div>
        <div class="bg-room-launches">
          <button type="button" class="bg-btn-primary bg-launch-cta" @click="createRaceRoom">创建冲线赛房间 →</button>
          <button type="button" class="bg-btn-soft bg-launch-cta" @click="createPracticeRoom">与陪练开一局</button>
        </div>
      </div>

      <div class="bg-panel bg-scroll-panel">
        <div class="bg-panel-head">
          <h2>加入房间</h2>
          <button type="button" class="bg-btn-soft is-xs" @click="loadPublicRooms">刷新</button>
        </div>
        <div class="bg-join-bar">
          <input class="bg-input" v-model="roomJoinCode" maxlength="8" placeholder="输入6位房间码" @keyup.enter="joinRoomByCode()">
          <button type="button" class="bg-btn-primary is-sm" @click="joinRoomByCode()">加入</button>
          <button type="button" class="bg-btn-soft is-sm" @click="joinRoomByCode(roomJoinCode, true)">观战</button>
        </div>
        <div class="bg-scroll-body">
          <div v-if="!publicRooms.length" class="bg-empty">暂无公开赛局，可点击左侧创建</div>
          <div v-else class="bg-room-list">
            <div v-for="r in publicRooms" :key="r.code" class="bg-room-row">
              <span class="bg-room-code num">{{ r.code }}</span>
              <span class="bg-room-meta num">{{ r.players }}/{{ r.capacity }}人</span>
              <button type="button" class="bg-btn-primary is-xs" @click="joinRoomByCode(r.code, r.status === 'running')">{{ r.status === 'running' ? '观战' : '加入' }}</button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- ==================== LOBBY: LEADERBOARD ==================== -->
    <section v-else-if="screen === 'lobby' && tab === 'rank'" class="bg-panel bg-centered-panel bg-scroll-panel">
      <div class="bg-rank-filters">
        <div class="bg-seg">
          <button type="button" :class="{ active: rankQuery.mode === 'chara-solo' }" @click="rankQuery.mode = 'chara-solo'; loadLeaderboard()">Solo</button>
          <button type="button" :class="{ active: rankQuery.mode === 'chara-voice' }" @click="rankQuery.mode = 'chara-voice'; if (rankQuery.play === 'race') rankQuery.play = 'standard'; loadLeaderboard()">语音</button>
          <button type="button" :class="{ active: rankQuery.mode === 'song' }" @click="rankQuery.mode = 'song'; if (rankQuery.play === 'race') rankQuery.play = 'standard'; loadLeaderboard()">歌曲</button>
        </div>
        <div class="bg-seg">
          <button type="button" :class="{ active: rankQuery.play === 'standard' }" @click="rankQuery.play = 'standard'; loadLeaderboard()">常规赛</button>
          <button type="button" :class="{ active: rankQuery.play === 'challenge' }" @click="rankQuery.play = 'challenge'; loadLeaderboard()">挑战赛</button>
          <button v-if="rankQuery.mode === 'chara-solo'" type="button" :class="{ active: rankQuery.play === 'race' }" @click="rankQuery.play = 'race'; loadLeaderboard()">合唱赛</button>
        </div>
        <div class="bg-seg">
          <button v-for="s in [10, 5, 2]" :key="s" type="button" :class="{ active: rankQuery.timeLimit === s }" @click="rankQuery.timeLimit = s; loadLeaderboard()">{{ s }}秒</button>
        </div>
        <div class="bg-seg">
          <button v-for="n in [10, 30, 50]" :key="n" type="button" :class="{ active: rankQuery.count === n }" @click="rankQuery.count = n; loadLeaderboard()">{{ n }}题</button>
        </div>
        <div class="bg-seg">
          <button v-for="n in [1, 3]" :key="n" type="button" :class="{ active: rankQuery.lives === n }" @click="rankQuery.lives = n; loadLeaderboard()">{{ n }}命</button>
        </div>
        <div class="bg-seg">
          <button type="button" :class="{ active: rankQuery.answerMode === 'choice' }" @click="rankQuery.answerMode = 'choice'; loadLeaderboard()">四选一</button>
          <button type="button" :class="{ active: rankQuery.answerMode === 'blind' }" @click="rankQuery.answerMode = 'blind'; loadLeaderboard()">盲选</button>
        </div>
      </div>
      <div class="bg-scroll-body">
        <div v-if="rankLoading" class="bg-empty">载入榜单中…</div>
        <div v-else-if="rankError" class="bg-empty">{{ rankError }} <button type="button" class="bg-link-btn" @click="loadLeaderboard">重试</button></div>
        <div v-else-if="!rankRows.length" class="bg-empty">该分组暂无上榜记录</div>
        <table v-else class="bg-table">
          <thead><tr><th>名次</th><th>训练员</th><th>得分</th><th>命中</th><th>耗时</th></tr></thead>
          <tbody>
            <tr v-for="row in rankRows" :key="row.rank">
              <td class="num"><strong>#{{ row.rank }}</strong></td>
              <td class="bg-ellipsis">{{ row.nickname }}</td>
              <td class="num"><strong>{{ row.score }}</strong></td>
              <td class="num">{{ row.correct }}/{{ row.played }}</td>
              <td class="num">{{ (row.elapsedMs / 1000).toFixed(2) }}秒</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- ==================== LOBBY: MY ACHIEVEMENTS ==================== -->
    <section v-else-if="screen === 'lobby' && tab === 'achievements'" class="bg-ach-layout">
      <div class="bg-trophy-card">
        <div class="bg-trophy-meta">
          <img class="bg-trophy-rank" :src="rankIconFor(highestRankLevel)" :alt="highestRankLevel">
          <div class="bg-trophy-stat">
            <strong>我的荣誉展台</strong>
            <span class="num">已解锁 {{ unlockedAchievements.length }}/{{ achievementList.length }}</span>
          </div>
          <button type="button" class="bg-icon-btn" aria-label="导出纪念海报" @click="exportCurrentTrophy">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
          </button>
        </div>
        <div class="bg-trophy-scene">
          <div v-if="!trophyReady" class="bg-trophy-frames" @click.self="trophyFocus = null">
            <button v-for="id in trophyIds" v-show="!trophyFocus || trophyFocus === id" :key="id" type="button" :aria-label="charName(id)" :class="{ focused: trophyFocus === id }" @click="trophyFocus = trophyFocus === id ? null : id"><img :src="companionFrame(id)" alt=""></button>
          </div>
          <div ref="trophyStageEl" class="bg-trophy-canvas" :style="{ visibility: trophyReady ? 'visible' : 'hidden' }"></div>
        </div>
      </div>

      <div class="bg-panel bg-scroll-panel">
        <div class="bg-scroll-body">
          <div class="bg-ach-grid">
            <div v-for="a in achievementList" :key="a.id" class="bg-ach-card" :class="{ unlocked: a.unlocked, fun: a.kind === 'fun' }">
              <div class="bg-ach-top">
                <strong class="bg-ellipsis">{{ a.name }}</strong>
                <span class="num">{{ a.progress }}/{{ a.target }}</span>
              </div>
              <p class="bg-ach-desc">{{ a.desc }}</p>
              <div class="bg-ach-bar"><i :style="{ width: Math.min(100, (a.progress / a.target) * 100) + '%' }"></i></div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- ==================== ACTIVE ARENA (FIXED ONE-SCREEN, 0PX JUMP!) ==================== -->
    <section v-else-if="screen === 'arena' && run && displayQuestion" class="bg-arena-shell">
      <!-- Top Row: Fixed-Height Stage Deck + Dedicated 3D Companion Seat -->
      <div class="bg-solo-track" :class="{ 'is-finished': phase === 'finish' }" :aria-label="'已答 ' + roundHistory.length + ' 题'">
        <div :key="race.start" class="bg-track-bed">
          <span v-for="mark in race.marks" :key="mark.label" class="bg-milepost" :class="{ major: mark.label % 10 === 0 }" :style="{ left: mark.position + '%' }">{{ mark.label }}</span>
          <div class="bg-track-runner" :class="{ 'is-finish-run': phase === 'finish' }" :style="{ left: (run.status === 'finished' && phase === 'reveal' ? race.previous : race.percent) + '%', '--previous-mark': race.previous + '%', '--finish-mark': race.percent + '%' }"><img :key="roundHistory.length" :class="{ stumble: lastReveal && !lastReveal.correct, stride: lastReveal?.correct }" :src="companionFrame(lobbyCompanion)" alt=""></div>
        </div>
        <strong>{{ roundHistory.length }}{{ run.config.play === 'challenge' ? ' 题' : ' / ' + race.total }}</strong>
      </div>
      <div class="bg-arena-upper">
        <div class="bg-stage-deck" :class="{ 'is-reveal': phase === 'reveal', 'is-hit': phase === 'reveal' && lastReveal?.correct, 'is-miss': phase === 'reveal' && lastReveal && !lastReveal.correct }">
          <!-- Judgment Burst Overlay -->
          <div v-if="judgeBurst" class="bg-burst" :class="'g-' + judgeBurst.grade.toLowerCase()">
            <span class="bg-burst-grade">{{ judgeBurst.grade }}</span>
            <span v-if="judgeBurst.streak >= 3" class="bg-burst-combo">🔥 {{ judgeBurst.streak }}连击</span>
          </div>

          <!-- LISTENING / ANSWERING CONTENT -->
          <div v-if="phase === 'finish'" class="bg-deck-finish" role="status" aria-live="polite">
            <button type="button" class="bg-btn-primary" @click="showFinishedResult">查看复盘 →</button>
          </div>

          <div v-else-if="phase !== 'reveal'" class="bg-deck-listen">
            <div class="bg-disc-ring" :class="{ urgent: isUrgent }" :style="{ '--p': timeProgressPct }">
              <div class="bg-disc" :class="{ spinning: !audioLoading && !audioEnded }">
                <div class="bg-disc-core">
                  <strong class="num">{{ audioLoading ? '…' : remainingSec.toFixed(1) }}</strong>
                </div>
              </div>
            </div>

            <div class="bg-listen-center">
              <div class="bg-listen-status">
                <strong>{{ phase === 'submit-error' ? '等待确认作答' : phase === 'prepare' ? '正在准备本题' : audioEnded ? '播放完毕 · 请作答' : run.config.play === 'race' ? '双声道合唱播放中' : '正在播放试听片段' }}</strong>
                <span class="num">{{ run.config.timeLimit }}秒试听{{ run.config.answerMode === 'blind' ? ' + 10秒输入' : '' }}</span>
                <div v-if="audioLoading" class="bg-audio-progress" role="progressbar" :aria-valuenow="Math.round(audioProgress * 100)" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: (audioProgress * 100) + '%' }"></i></div>
              </div>
              <canvas ref="vizCanvasEl" class="bg-viz-canvas"></canvas>
            </div>

            <div class="bg-listen-tools">
              <button v-if="soloHasOke" type="button" role="switch" :aria-checked="soloCfg.okeEnabled" aria-label="伴奏开关" class="bg-tool-pill" :class="{ active: soloCfg.okeEnabled }" @click="toggleOkeMix">
                <span class="bg-switch-track" aria-hidden="true"></span>伴奏
              </button>
              <button type="button" class="bg-tool-pill" :disabled="audioLoading || replayLoading" @click="replayQuestionAudio">
                ↻ {{ replayLoading ? '载入' : '重播' }}
              </button>
            </div>
            <div v-if="audioError" class="bg-audio-recovery" role="alert">
              <span>{{ audioError }}</span>
              <button type="button" class="bg-tool-pill active" :disabled="audioLoading || replayLoading || busy" @click="replayQuestionAudio">{{ phase === 'submit-error' ? '重新提交' : '重新准备' }}</button>
            </div>
          </div>

          <!-- IN-PLACE REVEAL CONTENT (0PX HEIGHT JUMP!) -->
          <div v-else-if="lastReveal" class="bg-deck-reveal">
            <!-- 0. ANTI-CHEAT REJECTED ANSWER (NO BLANK CARD!) -->
            <template v-if="lastReveal.rejection && !lastReveal.expected?.length">
              <div class="bg-rev-warn-icon" aria-hidden="true">!</div>
              <div class="bg-rev-main">
                <div class="bg-rev-head">
                  <span class="bg-verdict-pill bad">作答无效</span>
                  <strong class="bg-rev-title bg-ellipsis">{{ lastReveal.message || '本题作答未通过有效校验' }}</strong>
                </div>
                <p class="bg-rev-sub bg-ellipsis">请待音频响起并听清后再作答，点击右侧按钮继续下一题</p>
              </div>
            </template>

            <!-- 1. SONG REVEAL -->
            <template v-else-if="run.config.mode === 'song'">
              <img v-if="revealSongCover" class="bg-rev-cover" :src="revealSongCover" :alt="lastReveal.expected?.[0]?.label || ''">
              <div class="bg-rev-main">
                <div class="bg-rev-head">
                  <span class="bg-verdict-pill" :class="lastReveal.correct ? 'ok' : 'bad'">{{ lastReveal.correct ? '答对' : (lastReveal.timedOut ? '超时' : '答错') }}</span>
                  <strong class="bg-rev-title">{{ lastReveal.expected?.[0]?.label }}</strong>
                </div>
                <p v-if="lastReveal.detail?.lyric_snippet" class="bg-rev-quote">♪ {{ formatLyric(lastReveal.detail.lyric_snippet) }}</p>
                <p v-else-if="lastReveal.detail?.album_name" class="bg-rev-sub bg-ellipsis">{{ lastReveal.detail.album_name }}</p>
                <battle-relations :detail="lastReveal.detail" :expected="lastReveal.expected" :mode="run.config.mode" @open="openEntity" />
              </div>
            </template>

            <!-- 2. VOICE REVEAL: AUTHENTIC UMA MUSUME GAME DIALOGUE BOX -->
            <template v-else-if="run.config.mode === 'chara-voice'">
              <div class="bg-dlg-avatar" :style="{ '--ch-color': revealCharacters[0]?.main || '#1ca35a' }">
                <img v-if="revealCharacters[0]?.av" :src="revealCharacters[0].av" :alt="revealCharacters[0].label">
              </div>
              <div class="bg-dlg-box">
                <div class="bg-dlg-top">
                  <span class="bg-dlg-name" :style="{ background: revealCharacters[0]?.main || 'var(--turf)' }">{{ revealCharacters[0]?.label }}</span>
                  <span class="bg-dlg-cat">{{ voiceCatLabel(lastReveal.detail?.category) }}</span>
                  <span class="bg-verdict-pill" :class="lastReveal.correct ? 'ok' : 'bad'">{{ lastReveal.correct ? '答对' : (lastReveal.timedOut ? '超时' : '答错') }}</span>
                </div>
                <div class="bg-dlg-lines">
                  <p v-if="lastReveal.detail?.japanese" class="bg-dlg-jp">「{{ lastReveal.detail.japanese }}」</p>
                  <p v-if="lastReveal.detail?.chinese" class="bg-dlg-zh">{{ lastReveal.detail.chinese }}</p>
                </div>
                <div class="bg-rev-links">
                  <button v-if="lastReveal.detail?.replayToken" type="button" class="bg-chip is-play" :class="{ playing: playingCompareId === 'voice-replay' }" @click="playCompareToken(lastReveal.detail.replayToken, '原声', 'voice-replay')">
                    ▶ {{ playingCompareId === 'voice-replay' ? '播放中' : '重听' }}<span v-if="playingCompareId !== 'voice-replay'" class="bg-hide-sm">原声</span>
                  </button>
                  <battle-relations :detail="lastReveal.detail" :expected="lastReveal.expected" :mode="run.config.mode" @open="openEntity" />
                </div>
              </div>
            </template>

            <!-- 3. SOLO & CHORUS REVEAL (DUAL PORTRAITS + FULL BOTH-CHARACTER LINKS + VOICE COMPARE!) -->
            <template v-else>
              <div class="bg-rev-portraits" :class="{ dual: revealCharacters.length > 1 }">
                <div v-for="ch in revealCharacters" :key="ch.character_id" class="bg-dlg-avatar" :style="{ '--ch-color': ch.main || '#1ca35a' }">
                  <img v-if="ch.av" :src="ch.av" :alt="ch.label">
                </div>
              </div>
              <div class="bg-rev-main">
                <div class="bg-rev-head">
                  <span class="bg-verdict-pill" :class="lastReveal.correct ? 'ok' : 'bad'">{{ lastReveal.correct ? '答对' : (lastReveal.timedOut ? '超时' : '答错') }}</span>
                  <strong class="bg-rev-title bg-ellipsis">{{ revealCharacters.map(c => c.label).join(' & ') }}</strong>
                  <span v-if="lastReveal.detail?.song_title" class="bg-rev-song bg-ellipsis">♪ {{ lastReveal.detail.song_title }}</span>
                </div>
                <div v-if="lastReveal.detail?.compareOptions?.length" class="bg-compare-bar">
                  <span class="bg-compare-tag">声线对比</span>
                  <button v-for="c in lastReveal.detail.compareOptions" :key="c.id" type="button" class="bg-chip is-play" :class="{ playing: playingCompareId === c.id }" @click="playCompareToken(c.audioToken, c.label, c.id)">
                    <img v-if="charInfo(c.id)?.av" :src="charInfo(c.id).av" alt="">{{ c.label }}
                  </button>
                </div>
                <battle-relations :detail="lastReveal.detail" :expected="lastReveal.expected" :mode="run.config.mode" @open="openEntity" />
              </div>
            </template>

            <button type="button" class="bg-btn-primary bg-next-btn" @click="advanceNextSoloRound">
              {{ run.status === 'finished' ? '冲线 →' : '下一题 →' }}
            </button>
          </div>

          <!-- Full-Bleed Bottom Progress Bar -->
          <div class="bg-deck-progress">
            <i :class="{ urgent: isUrgent }" :style="{ width: (phase === 'reveal' ? 0 : timeProgressPct) + '%' }"></i>
          </div>
        </div>

        <!-- Dedicated 3D Companion Seat (Right of Stage Deck, Never Overlaps Choices!) -->
        <aside class="bg-arena-pet" :class="{ 'bg-solo-finish': phase === 'finish' }">
          <div ref="arenaPetEl" class="bg-pet-canvas" :class="{ 'is-finish-run': phase === 'finish' }" :style="{ opacity: pendingPortraits.length ? 0 : 1 }"></div>
          <div v-if="pendingPortraits.length" class="bg-pet-portraits" :class="{ 'is-finish-run': phase === 'finish' }">
            <img v-for="ch in pendingPortraits" :key="ch.id" :src="companionFrame(ch.id)" alt="">
          </div>
        </aside>
      </div>

      <!-- Bottom Row: Answer Deck (STAYS IN PLACE ON REVEAL!) -->
      <div v-if="phase !== 'finish'" class="bg-answer-deck">
        <div v-if="run.config.answerMode === 'choice'" class="bg-choices" :class="{ 'is-loading': audioLoading }">
          <button v-for="(opt, idx) in displayQuestion.options" :key="opt.id" type="button"
            class="bg-choice" :class="['k-' + (idx + 1), optionStateClass(opt.id)]"
            :disabled="audioLoading || phase === 'reveal'"
            @click="toggleOption(opt.id)">
            <span class="bg-choice-key num">{{ idx + 1 }}</span>
            <img v-if="run.config.mode === 'song' && opt.cover" class="bg-choice-cover" :src="opt.cover" :alt="opt.label">
            <img v-else-if="run.config.mode !== 'song' && charInfo(opt.id)?.av" class="bg-choice-av" :src="charInfo(opt.id).av" :style="{ borderColor: charInfo(opt.id).main }" :alt="opt.label">
            <div class="bg-choice-text">
              <span class="bg-choice-title bg-ellipsis">{{ opt.label }}</span>
              <span v-if="run.config.mode === 'song' && opt.album_name && opt.album_name !== opt.label" class="bg-choice-sub bg-ellipsis">{{ opt.album_name }}</span>
            </div>
            <span v-if="run.config.mode !== 'song' && charInfo(opt.id)?.main" class="bg-choice-bar" :style="{ background: charInfo(opt.id).main }"></span>
          </button>
        </div>

        <div v-else class="bg-blind">
          <div class="bg-blind-field" :class="{ shake: blindShake, disabled: audioLoading || phase === 'reveal' }">
            <span v-for="sid in selectedIds" :key="sid" class="bg-blind-chip" @click="phase !== 'reveal' && toggleOption(sid)">
              <img v-if="charInfo(sid)?.av" :src="charInfo(sid).av" alt="">
              {{ run.config.mode === 'song' ? (songInfo(sid)?.title || sid) : charName(sid) }} ×
            </span>
            <input ref="blindInputEl" class="bg-blind-input" v-model="blindQuery"
              :disabled="audioLoading || phase === 'reveal'"
              :placeholder="audioLoading ? '音频缓冲中…' : run.config.mode === 'song' ? '输入曲名或拼音首字母，回车提交' : '输入马娘中文/日文/拼音/声优，回车提交'"
              autocomplete="off" @focus="blindOpen = true" @input="blindOpen = true; blindCursor = 0" @keydown="onBlindKeydown">
          </div>
          <div v-if="blindOpen && blindCandidates.length && phase !== 'reveal'" class="bg-blind-menu">
            <button v-for="(c, i) in blindCandidates" :key="c.id" type="button" class="bg-blind-opt"
              :class="{ focused: i === blindCursor }" @mousedown.prevent="pickBlindCandidate(c)">
              <img v-if="c.cover" class="is-cover" :src="c.cover" alt="">
              <img v-else-if="c.av" :src="c.av" :style="{ borderColor: c.color || 'var(--turf)' }" alt="">
              <strong class="bg-ellipsis">{{ c.label }}</strong>
              <span v-if="c.sub" class="bg-ellipsis">{{ c.sub }}</span>
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- ==================== MULTIPLAYER ROOM: 特雷森冲线赛 ==================== -->
    <section v-else-if="screen === 'room' && roomState" class="bg-room-shell">
      <div v-if="roomState.status !== 'finished' || roomFinishIntro" class="bg-panel bg-room-top">
        <div class="bg-room-meta-row">
          <span class="bg-gate-pill num">第{{ roomState.round }}/{{ roomState.roundCount }}题</span>
          <span class="bg-rule-pill">{{ roomState.config.mode === 'song' ? '猜歌曲' : roomState.config.mode === 'chara-solo' ? 'Solo' : '语音' }} · {{ roomState.config.answerMode === 'blind' ? '盲选' : '四选一' }} · {{ roomState.config.timeLimit }}秒</span>
          <span v-if="roomState.status === 'running'" class="bg-room-clock num">{{ roomRemainingSec.toFixed(1) }}秒</span>
          <div class="bg-room-btns">
            <button v-if="roomFinishIntro" type="button" class="bg-btn-soft is-xs" @click="skipRoomFinish">跳过冲线</button>
            <button type="button" class="bg-btn-soft is-xs" @click="copyRoomInvite">复制邀请</button>
            <button v-if="isRoomSpectator" type="button" class="bg-btn-soft is-xs" @click="spectatorMuted = !spectatorMuted">{{ spectatorMuted ? '取消静音' : '观战静音' }}</button>
          </div>
        </div>

        <div class="bg-turf" :class="{ 'is-finish-race': roomFinishIntro }">
          <div class="bg-turf-ruler"><span>0 m</span><span>{{ Math.round(roomState.goalMeters / 2) }} m</span><span>{{ roomState.goalMeters }} m</span></div>
          <div v-for="lane in roomState.lanes.filter(l => l.role === 'player')" :key="lane.id" class="bg-turf-lane" :class="{ spurt: lane.spurt }">
            <div class="bg-turf-person"><strong>{{ lane.name }}</strong><span class="bg-turf-gate num" :class="'p-' + lane.place">第 {{ lane.place }} 名</span></div>
            <div class="bg-turf-track">
              <div class="bg-turf-bar" :style="{ width: Math.min(100, Math.max(0, (lane.meters / Math.max(1, roomState.goalMeters || roomState.roundCount * 235)) * 100)) + '%' }">
                <span class="bg-turf-runner"><img v-if="lane.characterId" :key="roomState.lastRound?.round || 0"
                  :class="{ stride: lane.deltaMeters > 0, stumble: roomState.lastRound?.outcomes.some(o => o.id === lane.id && !o.correct && !o.rejection) }"
                  :src="companionFrame(lane.characterId)" alt=""></span>
              </div>
            </div>
            <div class="bg-turf-stat num">
              <strong>{{ Math.round(lane.meters) }}m</strong>
              <em v-if="lane.deltaMeters > 0" class="bg-turf-delta">+{{ Math.round(lane.deltaMeters) }}m</em>
              <em v-if="lane.spurt">末脚</em>
              <span v-else-if="lane.behindLengths > 0">-{{ lane.behindLengths.toFixed(1) }}身</span>
            </div>
          </div>
        </div>
      </div>

      <div class="bg-room-action">
        <button v-if="roomNeedsGesture && !isRoomSpectator" type="button" class="bg-btn-primary" @click="resumeRoomAudio">恢复声音，继续本轮</button>
        <div v-if="roomState.status === 'running' && roomState.phase === 'preparing' && roomState.lastRound?.round === roomState.round - 1" class="bg-room-reveal">
          <span class="bg-room-reveal-label">上一题揭晓</span>
          <battle-relations :detail="roomState.lastRound.detail || roomState.lastResult?.detail" :expected="roomState.lastRound.expected || roomState.lastResult?.expected" :mode="roomState.config.mode" @open="openEntity" />
        </div>
        <div v-if="roomState.status === 'waiting'" class="bg-room-wait">
          <button v-if="roomState.hostId !== roomState.clientId && !isRoomSpectator" type="button" class="bg-btn-primary" @click="sendRoomAction('ready', { ready: !roomReady })">{{ roomReady ? '取消准备' : '准备就绪' }}</button>
          <button v-if="roomState.hostId === roomState.clientId" type="button" class="bg-btn-primary" @click="sendRoomAction('start')">出闸开跑 →</button>
        </div>

        <div v-else-if="roomState.status === 'running' && roomState.phase === 'playing' && roomState.question && !isRoomSpectator" class="bg-answer-deck">
          <div v-if="roomState.config.answerMode === 'choice'" class="bg-choices">
            <button v-for="(opt, idx) in roomState.question.options" :key="opt.id" type="button"
              class="bg-choice" :class="'k-' + (idx + 1)" :disabled="roomSubmitted" @click="submitRoomAnswer([opt.id])">
              <span class="bg-choice-key num">{{ idx + 1 }}</span>
              <img v-if="roomState.config.mode === 'song' && opt.cover" class="bg-choice-cover" :src="opt.cover" alt="">
              <img v-else-if="roomState.config.mode !== 'song' && charInfo(opt.id)?.av" class="bg-choice-av" :src="charInfo(opt.id).av" :style="{ borderColor: charInfo(opt.id).main }" alt="">
              <span class="bg-choice-title bg-ellipsis">{{ opt.label }}</span>
            </button>
          </div>
          <div v-else class="bg-blind">
            <div class="bg-blind-field" :class="{ disabled: roomSubmitted }">
              <input class="bg-blind-input" v-model="blindQuery" :disabled="roomSubmitted"
                :placeholder="roomSubmitted ? '已锁定答案，等待本轮结算…' : '输入拼音/中文/日文，回车锁定'"
                autocomplete="off" @focus="blindOpen = true" @input="blindOpen = true; blindCursor = 0" @keydown="onBlindKeydown">
            </div>
            <div v-if="blindOpen && blindCandidates.length && !roomSubmitted" class="bg-blind-menu">
              <button v-for="(c, i) in blindCandidates" :key="c.id" type="button" class="bg-blind-opt"
                :class="{ focused: i === blindCursor }" @mousedown.prevent="pickBlindCandidate(c)">
                <img v-if="c.cover" class="is-cover" :src="c.cover" alt="">
                <img v-else-if="c.av" :src="c.av" alt="">
                <strong class="bg-ellipsis">{{ c.label }}</strong>
              </button>
            </div>
          </div>
        </div>

        <div v-else-if="roomState.status === 'finished' && !roomFinishIntro" class="br-room-finish">
          <div class="br-finish-heading">
            <div>
              <h2>{{ roomState.practice ? '陪练结算' : '冲线赛终点排名' }}</h2>
            </div>
            <button type="button" class="bg-btn-primary is-sm" @click="sendRoomAction('leave')">返回大厅</button>
          </div>
          <div class="br-podium-list">
            <div v-for="lane in roomState.lanes.filter(l => l.role === 'player')" :key="'fin-'+lane.id" class="bg-podium-row" :class="{ winner: lane.place === 1 }" :style="{ '--finish-distance': 100 * lane.meters / Math.max(1, roomState.lanes[0].meters) + '%' }">
              <span class="bg-turf-gate num" :class="'p-' + lane.place">{{ roomState.lanes.some(other => other.id !== lane.id && other.place === lane.place) ? '并列' : '' }}第{{ lane.place }}</span>
              <img v-if="companionFrame(lane.characterId)" class="br-podium-actor" :src="companionFrame(lane.characterId)" alt="">
              <strong class="bg-ellipsis">{{ lane.name }}</strong>
              <span class="br-finish-meters num">{{ Math.round(lane.meters) }} 米</span>
            </div>
          </div>
          <div v-if="roomState.roundHistory?.length" class="br-room-review">
            <h3>逐题记录</h3>
            <div class="br-review-scroll">
            <div v-for="round in roomState.roundHistory" :key="'room-review-'+round.round" class="br-room-review-round">
              <span class="bg-rv-no num">#{{ round.round }}</span>
              <battle-relations v-if="round.detail && round.expected" :detail="round.detail" :expected="round.expected" :mode="roomState.config.mode" @open="openEntity" />
              <div v-for="outcome in round.outcomes" :key="outcome.id" class="bg-room-review-row">
                <strong>{{ roomState.lanes.find(l => l.id === outcome.id)?.name || '选手' }}</strong>
                <span>{{ outcome.rejection === 'audio_unavailable' ? '音频未就绪' : outcome.correct ? '答对' : (outcome.timedOut ? '超时' : '答错') }}</span>
              </div>
            </div>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- ==================== RESULTS: TWO-COLUMN FIXED DASHBOARD ==================== -->
    <section v-else-if="screen === 'result' && resultSummary" class="br-result-screen">
      <div class="br-result-summary">
        <div class="br-summary-head">
            <div>
              <h3 class="br-result-kind">答题结果</h3>
              <h2 class="bg-ellipsis">{{ resultSummary.title }}</h2>
            </div>
            <div class="br-rank-badge">
              <img :src="resultSummary.rankIconUrl" :alt="resultSummary.ratingLevel">
              <button type="button" class="bg-formula-i" aria-label="评级公式" @click="showFormula = !showFormula">i</button>
            </div>
        </div>

        <div v-if="showFormula" class="br-formula-pop num">
            准确率{{ resultSummary.rated.points.accuracy }}/500 + 速度{{ resultSummary.rated.points.speed }}/300 + 难度{{ resultSummary.rated.points.difficulty }}/200 = {{ resultSummary.ratingIndex }}
        </div>

        <div class="br-score-line">
          <div class="br-big-score num">{{ resultSummary.score }}</div>
          <div class="br-mini-stats">
              <div><span>命中</span><strong class="num">{{ resultSummary.correct }}/{{ resultSummary.played }}</strong></div>
              <div><span>均耗时</span><strong class="num">{{ resultSummary.averageMs ? (resultSummary.averageMs / 1000).toFixed(2) + '秒' : '--' }}</strong></div>
              <div><span>最高连击</span><strong class="num">{{ resultSummary.bestStreak }}</strong></div>
          </div>
        </div>

        <div class="br-wordle-blocks" aria-label="逐题结果">
            <i v-for="r in roundHistory" :key="'b-'+r.index" :class="r.correct ? 'ok' : 'bad'"></i>
        </div>

        <div class="br-result-actions">
          <div v-if="finishError" class="bg-empty">{{ finishError }} <button type="button" class="bg-link-btn" @click="finalizeSoloRun">重试结算</button></div>
          <button type="button" class="bg-btn-primary" @click="startSoloGame">再来一局 →</button>
          <div class="br-result-sub-btns">
            <button type="button" class="bg-btn-soft" @click="exportCurrentResult">保存图片</button>
            <button type="button" class="bg-btn-soft" @click="copyResultText">复制战绩</button>
            <button type="button" class="bg-btn-soft" @click="exitSoloGame">返回大厅</button>
          </div>
        </div>
      </div>

      <div class="br-result-detail">
        <div class="br-chart-panel">
          <div class="br-section-head"><h3>逐题耗时（秒）</h3></div>
          <div class="br-chart-bars">
              <div v-for="row in roundHistory" :key="'t-'+row.index" class="bg-chart-col" :class="row.correct ? 'ok' : 'bad'">
                <span class="bg-chart-val num">{{ (row.elapsedMs / 1000).toFixed(1) }}</span>
                <div class="bg-chart-track"><i :style="{ height: Math.max(12, Math.min(100, ((row.elapsedMs / 1000) / Math.max(1, resultSummary.maxSec)) * 100)) + '%' }"></i></div>
                <span class="bg-chart-idx num">{{ row.index }}</span>
              </div>
          </div>
        </div>

        <div class="br-review-panel">
          <div class="br-section-head"><h3>答题复盘</h3></div>
          <div class="br-review-scroll">
            <div class="br-review-list">
              <div v-for="row in roundHistory" :key="'rv-'+row.index" class="bg-review-row" :class="[{ ok: row.correct, bad: !row.correct }, { expanded: expandedReview === row.index }]">
                <span class="bg-rv-no num">#{{ row.index }}</span>
                <img v-if="run.config.mode === 'song' && (row.detail?.cover_preview || row.detail?.cover)" class="bg-rv-thumb" :src="row.detail.cover_preview || row.detail.cover" alt="">
                <img v-else-if="run.config.mode !== 'song' && charInfo(row.expected?.[0]?.id)?.av" class="bg-rv-av" :src="charInfo(row.expected[0].id).av" alt="">
                <div class="bg-rv-info">
                  <button type="button" class="br-review-toggle" :aria-expanded="expandedReview === row.index" @click="expandedReview = expandedReview === row.index ? null : row.index">
                    <span class="bg-rv-title bg-ellipsis">{{ (row.expected || []).map(e => e.label).join(' & ') || row.detail?.title || row.detail?.name || '本题资料' }}</span>
                    <span class="br-toggle-label">{{ expandedReview === row.index ? '收起 ↑' : '展开详情 →' }}</span>
                  </button>
                  <battle-relations v-if="expandedReview === row.index" :detail="row.detail" :expected="row.expected" :mode="run.config.mode" @open="openEntity" />
                </div>
                <button v-if="row.replayTokens?.length || row.detail?.replayToken" type="button" class="bg-chip is-play"
                  :class="{ playing: playingCompareId === 'review-' + row.index }"
                  @click="replayRound(row)">
                  ▶ {{ playingCompareId === 'review-' + row.index ? '播放中' : '重听' }}
                </button>
                <span class="bg-verdict-pill" :class="row.correct ? 'ok' : 'bad'">{{ row.correct ? '答对' : (row.timedOut ? '超时' : '答错') }}</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  </main>
</div>
  `,
};
