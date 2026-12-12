import { useBattleController } from '/uma_tools/frontend/battle/battle-controller.js';
import { BattleRelations } from '/uma_tools/frontend/battle/relations.js';

export const component = {
  components: { BattleRelations },
  setup() {
    const instance = Vue.getCurrentInstance();
    const ctrl = useBattleController(instance?.proxy?.$root);
    Vue.onMounted(() => {
      instance?.proxy?.$nextTick(() => window.dispatchEvent(new CustomEvent('uma-page-rendered')));
    });
    return ctrl;
  },
  template: `
<div class="bg-app" :class="{ 'is-arena': screen === 'arena', 'is-finish': phase === 'finish' || roomFinishIntro }">
  <!-- Subtle Daring-Tact Editorial Architectural Backdrop -->
  <div class="bg-editorial-bg" aria-hidden="true">
    <span class="bg-wm-serif">{{ screen === 'room' ? 'DERBY' : tab === 'achievements' ? 'HONOR' : tab === 'rank' ? 'RANKING' : 'SOUND' }}</span>
    <span class="bg-wm-vert">听音大作战</span>
  </div>

  <!-- ==================== EDITORIAL TOP BAR ==================== -->
  <header class="bg-topbar">
    <div class="bg-top-left">
      <a v-if="screen === 'lobby'" class="bg-ghost-btn" href="/zh-Hans/" aria-label="返回赛马娘演出综合站">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>
        <span>返回主站</span>
      </a>
      <button v-else type="button" class="bg-ghost-btn" aria-label="退出" @click="screen === 'room' ? sendRoomAction('leave') : exitSoloGame()">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
        <span class="bg-exit-label">退出</span>
      </button>

      <div v-if="screen !== 'lobby'" class="bg-stage-badge">
        <span v-if="screen === 'arena' && run" class="bg-gate-pill num">
          {{ String(run.played + (phase === 'reveal' || run.status === 'finished' ? 0 : 1)).padStart(2, '0') }}{{ run.config.play === 'challenge' ? '题' : '/' + String(run.config.count).padStart(2, '0') }}
        </span>
        <span class="bg-mode-tag bg-ellipsis">
          {{ screen === 'room' ? ('冲线赛 ' + (roomState?.code || '')) : screen === 'result' ? '答题复盘' : (run?.config?.play === 'race' ? '合唱赛' : activeMode === 'song' ? '猜歌曲' : activeMode === 'chara-solo' ? '猜角色 Solo' : '猜角色语音') }}
        </span>
        <span v-if="screen === 'arena' && run?.practice" class="bg-practice-pill">不计时练习</span>
        <span v-if="screen === 'arena' && run?.config?.play === 'race'" class="bg-chorus-tag num">选2人 {{ selectedIds.length }}/2</span>
        <span v-if="screen === 'arena' && run?.livesLeft !== null" class="bg-lives-tag num">生命 {{ run.livesLeft > 0 ? '♥'.repeat(run.livesLeft) : '0' }}</span>
      </div>
    </div>

    <nav v-if="screen === 'lobby'" class="bg-tabs" aria-label="游戏导航">
      <button type="button" :class="{ active: tab === 'solo' }" @click="tab = 'solo'">单人</button>
      <button type="button" :class="{ active: tab === 'multi' }" @click="tab = 'multi'">联机</button>
      <button type="button" :class="{ active: tab === 'rank' }" @click="tab = 'rank'">排行</button>
      <button type="button" :class="{ active: tab === 'achievements' }" @click="tab = 'achievements'">荣誉展台</button>
    </nav>

    <div class="bg-top-right">
      <div v-if="screen === 'arena' && run" class="bg-hud-scores">
        <div class="bg-stat-box"><span>得分</span><strong class="num">{{ run.score }}</strong></div>
        <div v-if="!run.practice" class="bg-stat-box" :class="{ hot: currentStreak >= 3 }"><span>连对</span><strong class="num">{{ currentStreak }}</strong></div>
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

  <div v-if="stageProgress < 100" class="bg-stage-loading" role="status">
    <span class="bg-kicker">UMAMUSUME SOUND BATTLE</span>
    <strong>听音大作战</strong>
    <progress max="100" :value="stageProgress" aria-label="舞台准备进度"></progress>
    <span>{{ stageProgress < 40 ? '准备题库' : stageProgress < 68 ? '准备舞台' : '加载 3D 角色' }} · {{ stageProgress }}%</span>
  </div>
  <div v-else-if="stageError" class="bg-alert" role="alert">
    {{ stageError }} <button type="button" @click="enterStage">重试</button>
    <button type="button" @click="stageError = ''">关闭</button>
  </div>
  <div v-if="toast" class="bg-toast" role="status">{{ toast }}</div>
  <div v-if="errorMsg" class="bg-alert" role="alert">
    <span>{{ errorMsg }}</span>
    <button v-if="!bootstrap" type="button" @click="loadMetadata">重新加载题库</button>
    <button v-else type="button" @click="errorMsg = ''">关闭</button>
  </div>

  <!-- Nickname / Login Modal -->
  <div v-if="nicknamePrompt" class="bg-modal-mask" @click.self="closeNicknameModal">
    <div class="bg-modal" role="dialog" aria-modal="true" aria-labelledby="game-nickname-title">
      <div class="bg-modal-head">
        <h3 id="game-nickname-title">游戏昵称</h3>
        <button type="button" class="bg-icon-btn is-sm" aria-label="关闭" @click="closeNicknameModal">✕</button>
      </div>
      <input class="bg-input" v-model="nicknameDraft" aria-label="游戏昵称" :aria-invalid="Boolean(nicknameError)" @input="nicknameError = ''" maxlength="16" placeholder="输入 1–8 个中文、字母或数字" autocomplete="nickname" @keydown.enter.prevent="!$event.isComposing && $event.keyCode !== 229 && confirmNickname()">
      <p v-if="nicknameError" class="bg-modal-error" role="alert">{{ nicknameError }}</p>
      <div class="bg-modal-actions">
        <button v-if="userIdentity.accountAvailable" type="button" class="bg-btn-soft" @click="openSiteLogin">登录站内账号</button>
        <button type="button" class="bg-btn-primary is-sm" @click="confirmNickname">保存</button>
      </div>
    </div>
  </div>

  <!-- ==================== SINGLE-VIEWPORT MAIN ==================== -->
  <main class="bg-viewport">
    <div v-if="loading" class="bg-center-state">正在准备特雷森舞台…</div>

    <!-- ==================== 1 & 2. LOBBY: SOLO ==================== -->
    <section v-else-if="screen === 'lobby' && tab === 'solo'" class="bg-lobby-grid" :class="{ 'no-stage': !hasStage }">
      <div class="bg-console-card">
        <div class="bg-console-head">
          <div class="bg-title-lockup">
            <span class="bg-kicker">UMAMUSUME SOUND BATTLE</span>
            <h1 class="bg-lobby-title">听音大作战</h1>
          </div>
          <div class="bg-hero-switch" role="tablist">
            <button type="button" role="tab" :aria-selected="track === 'chara'" :class="{ active: track === 'chara' }" @click="track = 'chara'; soloCfg.play = 'standard'; reactLobbyPanel()">猜角色</button>
            <button type="button" role="tab" :aria-selected="track === 'song'" :class="{ active: track === 'song' }" @click="track = 'song'; soloCfg.play = 'standard'; reactLobbyPanel()">猜歌曲</button>
          </div>
        </div>

        <div v-if="track === 'chara'" class="bg-source-pills">
          <button type="button" :class="{ active: charaSource === 'chara-solo' }" @click="charaSource = 'chara-solo'; reactLobbyPanel()">听 Solo 音轨</button>
          <button type="button" :class="{ active: charaSource === 'chara-voice' }" @click="charaSource = 'chara-voice'; if (soloCfg.play === 'race') soloCfg.play = 'standard'; reactLobbyPanel()">听角色语音</button>
        </div>

        <div class="bg-play-row" :class="{ 'is-three': track === 'chara' && charaSource === 'chara-solo' }">
          <button type="button" class="bg-play-card" :class="{ active: soloCfg.play === 'standard' }" @click="soloCfg.play = 'standard'; reactLobbyPanel()">常规赛</button>
          <button type="button" class="bg-play-card" :class="{ active: soloCfg.play === 'challenge' }" @click="soloCfg.play = 'challenge'; reactLobbyPanel()">挑战赛</button>
          <button v-if="track === 'chara' && charaSource === 'chara-solo'" type="button" class="bg-play-card" :class="{ active: soloCfg.play === 'race' }" @click="soloCfg.play = 'race'; reactLobbyPanel()">合唱赛</button>
        </div>

        <div class="bg-settings-box">
          <div class="bg-set-row">
            <span class="bg-set-label">{{ soloCfg.play === 'challenge' ? '生命' : '题数' }}</span>
            <div class="bg-seg" v-if="soloCfg.play !== 'challenge'">
              <button v-for="n in [10, 30, 50]" :key="n" type="button" :class="{ active: soloCfg.count === n }" @click="soloCfg.count = n; reactLobbyPanel()">{{ n }}题</button>
            </div>
            <div class="bg-seg" v-else>
              <button type="button" :class="{ active: soloCfg.lives === 1 }" @click="soloCfg.lives = 1; reactLobbyPanel()">1命</button>
              <button type="button" :class="{ active: soloCfg.lives === 3 }" @click="soloCfg.lives = 3; reactLobbyPanel()">3命</button>
            </div>
          </div>

          <div class="bg-set-row">
            <span class="bg-set-label">作答</span>
            <div class="bg-seg">
              <button type="button" :class="{ active: soloCfg.answerMode === 'choice' }" @click="soloCfg.answerMode = 'choice'; reactLobbyPanel()">四选一</button>
              <button type="button" :class="{ active: soloCfg.answerMode === 'blind' }" @click="soloCfg.answerMode = 'blind'; reactLobbyPanel()">盲选</button>
            </div>
          </div>

          <div class="bg-set-row">
            <span class="bg-set-label">试听</span>
            <div class="bg-seg">
              <button v-for="sec in soloTimeLimits" :key="sec" type="button" :class="{ active: soloCfg.timeLimit === sec, 'is-practice': sec === 0 }" @click="setSoloTimeLimit(sec); reactLobbyPanel()">{{ sec === 0 ? '不计时' : sec + '秒' }}</button>
            </div>
          </div>
        </div>

        <p v-if="practiceMode" class="bg-practice-note">
          纯练习模式 · {{ activeMode === 'chara-voice' ? '语音从头播放至结尾' : '歌曲任意位置播放至结尾' }} · 不计入排行榜与成就
        </p>

        <p v-if="bootstrap?.pools?.[activeMode]?.pending" class="bg-practice-note">正在准备语音题库…</p>
        <button type="button" v-else-if="bootstrap?.pools?.[activeMode]?.failed" @click="loadVoiceSummary">语音题库加载失败，点此重试</button>
        <p v-else-if="!activePoolCount" class="bg-practice-note">当前环境未同步此题型的音频或模型，请切换题型。</p>
        <p v-else-if="activeMode === 'song'" class="bg-practice-note">本题库可用 {{ activePoolCount }} 首 · 仅收录已同步的{{ practiceMode ? '完整录音' : '试听资源' }}</p>
        <button type="button" class="bg-btn-primary bg-launch-cta" :disabled="busy || activePoolCount === 0" @click="startSoloGame">
          {{ busy ? '正在入闸…' : bootstrap?.pools?.[activeMode]?.pending ? '准备中…' : activePoolCount === 0 ? '当前环境缺少可播放资源' : practiceMode ? '开始不计时练习' : '出闸开赛' }}
        </button>
      </div>

      <!-- 3D Companion Showcase Stage -->
      <aside class="bg-oshi-stage" v-show="hasStage">
        <div class="bg-stage-ring" :style="{ '--oshi-color': activePetInfo.main }" aria-hidden="true"></div>
        <div ref="lobbyPetEl" class="bg-pet-canvas"></div>
      </aside>
    </section>

    <!-- ==================== LOBBY: MULTIPLAYER ==================== -->
    <section v-else-if="screen === 'lobby' && tab === 'multi'" class="bg-multi-grid">
      <div class="bg-panel">
        <div class="bg-panel-head">
          <div>
            <span class="bg-kicker">MULTIPLAYER DERBY</span>
            <h2>创建冲线赛房间</h2>
          </div>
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
              <button v-for="sec in roomTimeLimits" :key="sec" type="button" :class="{ active: roomCreate.timeLimit === sec }" @click="roomCreate.timeLimit = sec">{{ sec }}秒</button>
            </div>
          </div>
        </div>
        <p class="bg-room-tip">开房后若暂无好友加入，可在等待房空席位邀请「神秘马娘」同场竞速。</p>
        <button type="button" class="bg-btn-primary bg-launch-cta" :disabled="roomBusy" @click="createRaceRoom">创建冲线赛房间</button>
      </div>

      <div class="bg-panel bg-scroll-panel">
        <div class="bg-panel-head">
          <div>
            <span class="bg-kicker">OPEN GATES</span>
            <h2>加入房间</h2>
          </div>
          <button type="button" class="bg-btn-soft is-xs" @click="loadPublicRooms">刷新</button>
        </div>
        <div class="bg-join-bar">
          <input class="bg-input" v-model="roomJoinCode" maxlength="6" placeholder="输入 6 位房间码" @keyup.enter="joinRoomByCode()">
          <button type="button" class="bg-btn-primary is-sm" :disabled="roomBusy" @click="joinRoomByCode()">加入</button>
          <button type="button" class="bg-btn-soft is-sm" :disabled="roomBusy" @click="joinRoomByCode(roomJoinCode, true)">观战</button>
        </div>
        <div class="bg-scroll-body">
          <div v-if="roomListError" class="bg-empty">刷新失败，{{ publicRooms.length ? '以下为上次结果' : '请点击刷新重试' }}</div>
          <div v-if="!roomListError && !publicRooms.length" class="bg-empty">暂无公开赛局，可点击左侧创建</div>
          <div v-if="publicRooms.length" class="bg-room-list">
            <div v-for="r in publicRooms" :key="r.code" class="bg-room-row">
              <span class="bg-room-code num">{{ r.code }}</span>
              <span class="bg-room-meta num">{{ r.players }}/{{ r.capacity }}人</span>
              <button type="button" class="bg-btn-primary is-xs" :disabled="roomBusy || !r.open || (r.status === 'running' ? r.spectators >= 4 : r.status !== 'waiting' || r.players >= r.capacity)" @click="joinRoomByCode(r.code, r.status === 'running')">{{ r.status === 'running' ? '观战' : '加入' }}</button>
            </div>
          </div>
        </div>
      </div>
    </section>

    <!-- ==================== LOBBY: LEADERBOARD ==================== -->
    <section v-else-if="screen === 'lobby' && tab === 'rank'" class="bg-panel bg-rank-panel bg-scroll-panel">
      <div class="bg-rank-head">
        <div>
          <span class="bg-kicker">LEADERBOARD</span>
          <h2>特雷森排行榜</h2>
        </div>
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
          <div v-if="rankQuery.play !== 'challenge'" class="bg-seg">
            <button v-for="n in [10, 30, 50]" :key="n" type="button" :class="{ active: rankQuery.count === n }" @click="rankQuery.count = n; loadLeaderboard()">{{ n }}题</button>
          </div>
          <div v-else class="bg-seg">
            <button v-for="n in [1, 3]" :key="n" type="button" :class="{ active: rankQuery.lives === n }" @click="rankQuery.lives = n; loadLeaderboard()">{{ n }}命</button>
          </div>
          <div class="bg-seg">
            <button type="button" :class="{ active: rankQuery.answerMode === 'choice' }" @click="rankQuery.answerMode = 'choice'; loadLeaderboard()">四选一</button>
            <button type="button" :class="{ active: rankQuery.answerMode === 'blind' }" @click="rankQuery.answerMode = 'blind'; loadLeaderboard()">盲选</button>
          </div>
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
              <td class="num"><strong :class="'rank-top-' + row.rank">#{{ row.rank }}</strong></td>
              <td class="bg-ellipsis">{{ row.nickname }}</td>
              <td class="num"><strong>{{ row.score }}</strong></td>
              <td class="num">{{ row.correct }}/{{ row.played }}</td>
              <td class="num">{{ (row.elapsedMs / 1000).toFixed(2) }}秒</td>
            </tr>
          </tbody>
        </table>
      </div>
    </section>

    <!-- ==================== 12. HONOR SHOWCASE (SINGLE PROTAGONIST + ACHIEVEMENT INTERACTION) ==================== -->
    <section v-else-if="screen === 'lobby' && tab === 'achievements'" class="bg-honor-layout">
      <div class="bg-honor-stage-card">
        <div class="bg-honor-header">
          <div class="bg-honor-rank-wrap">
            <img class="bg-trophy-rank" :key="activeAchievement?.id" :class="{ 'is-lit': activeAchievement?.unlocked }" :src="rankIconFor(highestRankLevel)" :alt="highestRankLevel">
            <div>
              <span class="bg-kicker">HONOR SHOWCASE</span>
              <strong class="bg-honor-name">{{ charName(showcaseCharacterId) || '特雷森荣誉展台' }}</strong>
            </div>
          </div>
          <div class="bg-honor-counter">
            <span>已解锁成就</span>
            <strong class="num">{{ unlockedAchievements.length }} <em>/ {{ achievementList.length }}</em></strong>
          </div>
        </div>

        <div class="bg-honor-scene" :class="{ 'is-celebrating': activeAchievement?.unlocked }">
          <div class="bg-honor-backdrop-text" aria-hidden="true">{{ highestRankLevel }}</div>
          <div ref="trophyStageEl" class="bg-trophy-canvas"></div>

          <div v-if="activeAchievement" class="bg-honor-callout" :class="{ unlocked: activeAchievement.unlocked }">
            <span class="bg-honor-callout-tag">{{ activeAchievement.unlocked ? '已达成' : '进行中' }}</span>
            <strong>{{ activeAchievement.name }}</strong>
            <span>{{ activeAchievement.desc }}（{{ activeAchievement.progress }}/{{ activeAchievement.target }}）</span>
          </div>
        </div>

        <div v-if="showcaseCharacters.length > 1" class="bg-honor-roster" aria-label="切换展台角色">
          <button v-for="cid in showcaseCharacters" :key="cid" type="button"
            class="bg-roster-chip" :class="{ active: showcaseCharacterId === cid }"
            @pointerenter="preloadCharacter(cid)" @focus="preloadCharacter(cid)" @click="selectShowcaseCharacter(cid)">
            <img v-if="charInfo(cid)?.av" :src="charInfo(cid).av" :alt="charName(cid)">
            <span>{{ charName(cid) }}</span>
          </button>
        </div>
      </div>

      <div class="bg-panel bg-scroll-panel bg-honor-list-panel">
        <div class="bg-honor-filter-bar">
          <div class="bg-seg">
            <button type="button" :class="{ active: achFilter === 'all' }" @click="achFilter = 'all'">全部</button>
            <button type="button" :class="{ active: achFilter === 'unlocked' }" @click="achFilter = 'unlocked'">已解锁</button>
            <button type="button" :class="{ active: achFilter === 'locked' }" @click="achFilter = 'locked'">未解锁</button>
            <button type="button" :class="{ active: achFilter === 'listening' }" @click="achFilter = 'listening'">听音里程碑</button>
            <button type="button" :class="{ active: achFilter === 'race' }" @click="achFilter = 'race'">竞速专精</button>
            <button type="button" :class="{ active: achFilter === 'room' }" @click="achFilter = 'room'">联机荣誉</button>
          </div>
          <span class="bg-honor-hint">点击成就与展台角色互动</span>
        </div>
        <div class="bg-scroll-body">
          <div class="bg-ach-grid">
            <button v-for="a in filteredAchievements" :key="a.id" type="button"
              class="bg-ach-card" :class="{ unlocked: a.unlocked, fun: a.kind === 'fun', selected: activeAchievement?.id === a.id }"
              @click="reactTrophyAchievement(a)">
              <div class="bg-ach-top">
                <strong class="bg-ellipsis">{{ a.name }}</strong>
                <span class="num">{{ a.progress }}/{{ a.target }}</span>
              </div>
              <p class="bg-ach-desc">{{ a.desc }}</p>
              <div class="bg-ach-bar"><i :style="{ width: Math.min(100, (a.progress / a.target) * 100) + '%' }"></i></div>
            </button>
          </div>
        </div>
      </div>
    </section>

    <!-- ==================== 6 & 16. ACTIVE ARENA (SOLO) ==================== -->
    <section v-else-if="screen === 'arena' && run && displayQuestion" class="bg-arena-shell" :class="{ 'is-finish-mode': phase === 'finish' }">
      <div class="bg-solo-track" :aria-label="'已答 ' + roundHistory.length + ' 题'">
        <div class="bg-turf-strip" :key="race.start">
          <div class="bg-lap-progress" :style="{ width: race.percent + '%' }"></div>
          <i v-for="mark in race.marks" :key="mark.label" class="bg-milepost" :style="{ left: mark.position + '%' }"></i>
          <span class="bg-position" :style="{ left: race.percent + '%' }"></span>
        </div>
        <strong class="bg-track-count num">{{ roundHistory.length }}{{ run.config.play === 'challenge' ? '题' : ' / ' + race.total }}</strong>
      </div>

      <!-- 3D Turf Finish-Line Cinematic Overlay -->
      <div v-if="phase === 'finish'" class="bg-finish-stage-wrap" role="status" aria-live="polite">
        <div class="bg-finish-speedlines" aria-hidden="true"></div>
        <div class="bg-finish-banner">
          <span class="bg-kicker">PHOTO FINISH</span>
          <h2>GOAL IN</h2>
        </div>
        <aside class="bg-finish-canvas-seat">
          <div ref="arenaPetEl" class="bg-pet-canvas"></div>
        </aside>
        <div class="bg-finish-actions">
          <button type="button" class="bg-btn-primary" @click="showFinishedResult">跳过冲线 · 进入答题复盘</button>
        </div>
      </div>

      <!-- Normal Listen / Reveal Arena -->
      <template v-else>
        <div class="bg-arena-upper" :class="{ 'no-stage': !hasStage }">
          <div class="bg-stage-deck" :class="{ 'is-reveal': phase === 'reveal', 'is-hit': phase === 'reveal' && lastReveal?.correct, 'is-miss': phase === 'reveal' && lastReveal && !lastReveal.correct }">
            <div v-if="judgeBurst" class="bg-burst" :class="'g-' + judgeBurst.grade.toLowerCase()">
              <span class="bg-burst-grade">{{ judgeBurst.grade }}</span>
              <span v-if="judgeBurst.streak >= 3" class="bg-burst-combo">{{ judgeBurst.streak }}连击</span>
            </div>

            <!-- LISTENING -->
            <div v-if="phase !== 'reveal'" class="bg-deck-listen">
              <div class="bg-disc-ring" :class="{ urgent: !run.practice && isUrgent, practice: run.practice }" :style="{ '--p': run.practice ? Math.round(listenProgress * 100) : timeProgressPct }">
                <div class="bg-disc">
                  <div class="bg-disc-core">
                    <strong class="num">
                      {{ audioLoading ? '…' : run.practice ? (Math.floor(audioPositionSec) + 's') : remainingSec.toFixed(1) }}
                    </strong>
                  </div>
                </div>
              </div>

              <div class="bg-listen-center">
                <div class="bg-listen-status">
                  <strong>{{ phase === 'submit-error' ? '等待确认作答' : phase === 'prepare' ? '正在准备本题' : audioEnded ? '播放完毕 · 请作答' : audioPaused ? '已暂停' : run.config.play === 'race' ? '双声道合唱播放中' : run.practice ? '完整流式试听中' : '正在播放试听片段' }}</strong>
                  <span class="num" v-if="run.practice">{{ audioDurationSec ? (Math.floor(audioPositionSec) + 's / ' + Math.floor(audioDurationSec) + 's · 不限时') : '不限时练习' }}</span>
                  <span class="num" v-else>{{ run.config.timeLimit }}秒试听{{ run.config.answerMode === 'blind' ? ' + 10秒输入' : '' }}</span>
                  <div v-if="audioLoading" class="bg-audio-progress" role="progressbar" :aria-valuenow="Math.round(audioProgress * 100)" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: (audioProgress * 100) + '%' }"></i></div>
                </div>
                <canvas ref="vizCanvasEl" class="bg-viz-canvas"></canvas>
              </div>

              <div class="bg-listen-tools">
                <button v-if="run.practice && !audioEnded" type="button" class="bg-tool-pill" :disabled="audioLoading" @click="setQuestionAudioPaused(!audioPaused)">
                  {{ audioPaused ? '▶ 继续' : '❚❚ 暂停' }}
                </button>
                <button v-if="soloHasOke" type="button" role="switch" :aria-checked="soloCfg.okeEnabled" aria-label="伴奏开关" class="bg-tool-pill" :class="{ active: soloCfg.okeEnabled }" @click="toggleOkeMix">
                  <span class="bg-switch-track" aria-hidden="true"></span>伴奏
                </button>
                <button type="button" v-if="phase !== 'submit-error'" class="bg-tool-pill" :disabled="audioLoading || replayLoading" @click="replayQuestionAudio">
                  ↻ {{ replayLoading ? '载入' : '重播' }}
                </button>
              </div>
              <div v-if="audioError" class="bg-audio-recovery" role="alert">
                <span>{{ audioError }}</span>
                <button type="button" class="bg-tool-pill active" :disabled="audioLoading || replayLoading || busy" @click="replayQuestionAudio">{{ phase === 'submit-error' ? '重新提交' : '重新准备' }}</button>
              </div>
            </div>

            <!-- REVEAL (COMPACT, ZERO OVERFLOW, CLEAN HEADER) -->
            <div v-else-if="lastReveal" class="bg-deck-reveal">
              <div class="bg-rev-body">
                <template v-if="lastReveal.rejection && !lastReveal.expected?.length">
                  <div class="bg-rev-top-row">
                    <span class="bg-verdict-pill bad">作答无效</span>
                    <strong class="bg-rev-title">{{ lastReveal.message || '本题作答未通过有效校验' }}</strong>
                  </div>
                  <p class="bg-rev-sub">请待音频响起并听清后再作答</p>
                </template>

                <template v-else-if="run.config.mode === 'song'">
                  <div class="bg-rev-entity-row">
                    <img v-if="revealSongCover" class="bg-rev-cover" :src="revealSongCover" :alt="lastReveal.expected?.[0]?.label || ''">
                    <div class="bg-rev-main">
                      <div class="bg-rev-top-row">
                        <span class="bg-verdict-pill" :class="lastReveal.correct ? 'ok' : 'bad'">{{ lastReveal.correct ? '答对' : (lastReveal.timedOut ? '超时' : '答错') }}</span>
                        <strong class="bg-rev-title">{{ lastReveal.expected?.[0]?.label }}</strong>
                      </div>
                      <p v-if="lastReveal.detail?.lyric_snippet" class="bg-rev-quote">♪ {{ formatLyric(lastReveal.detail.lyric_snippet) }}</p>
                      <battle-relations :detail="lastReveal.detail" @open="openEntity" />
                    </div>
                  </div>
                </template>

                <template v-else-if="run.config.mode === 'chara-voice'">
                  <div class="bg-rev-entity-row">
                    <div class="bg-dlg-avatar" :style="{ '--ch-color': revealCharacters[0]?.main || 'var(--turf)' }">
                      <img v-if="revealCharacters[0]?.av" :src="revealCharacters[0].av" :alt="revealCharacters[0].label">
                    </div>
                    <div class="bg-rev-main">
                      <div class="bg-rev-top-row">
                        <span class="bg-verdict-pill" :class="lastReveal.correct ? 'ok' : 'bad'">{{ lastReveal.correct ? '答对' : (lastReveal.timedOut ? '超时' : '答错') }}</span>
                        <strong class="bg-rev-title">{{ revealCharacters[0]?.label }}</strong>
                        <span class="bg-dlg-cat">{{ voiceCatLabel(lastReveal.detail?.category) }}</span>
                      </div>
                      <div class="bg-dlg-lines">
                        <p v-if="lastReveal.detail?.japanese" class="bg-dlg-jp">「{{ lastReveal.detail.japanese }}」</p>
                        <p v-if="lastReveal.detail?.chinese" class="bg-dlg-zh">{{ lastReveal.detail.chinese }}</p>
                      </div>
                      <div class="bg-rev-links">
                        <button v-if="lastReveal.detail?.replayToken" type="button" class="bg-chip is-play" :class="{ playing: playingCompareId === 'voice-replay' }" @click="playCompareToken(lastReveal.detail.replayToken, '原声', 'voice-replay')">
                          ▶ {{ playingCompareId === 'voice-replay' ? '播放中' : '重听原声' }}
                        </button>
                        <battle-relations :detail="lastReveal.detail" @open="openEntity" />
                      </div>
                    </div>
                  </div>
                </template>

                <template v-else>
                  <div class="bg-rev-entity-row">
                    <div class="bg-rev-portraits" :class="{ dual: revealCharacters.length > 1 }">
                      <div v-for="ch in revealCharacters" :key="ch.character_id" class="bg-dlg-avatar" :style="{ '--ch-color': ch.main || 'var(--turf)' }">
                        <img v-if="ch.av" :src="ch.av" :alt="ch.label">
                      </div>
                    </div>
                    <div class="bg-rev-main">
                      <div class="bg-rev-top-row">
                        <span class="bg-verdict-pill" :class="lastReveal.correct ? 'ok' : 'bad'">{{ lastReveal.correct ? '答对' : (lastReveal.timedOut ? '超时' : '答错') }}</span>
                        <strong class="bg-rev-title">{{ revealCharacters.map(c => c.label).join(' & ') }}</strong>
                        <span v-if="lastReveal.detail?.song_title" class="bg-rev-song bg-ellipsis">♪ {{ lastReveal.detail.song_title }}</span>
                      </div>
                      <div v-if="lastReveal.detail?.compareOptions?.length" class="bg-compare-bar">
                        <span class="bg-compare-tag">声线对比</span>
                        <button v-for="c in lastReveal.detail.compareOptions" :key="c.id" type="button" class="bg-chip is-play" :class="{ playing: playingCompareId === c.id }" @click="playCompareToken(c.audioToken, c.label, c.id)">
                          <img v-if="charInfo(c.id)?.av" :src="charInfo(c.id).av" alt="">{{ c.label }}
                        </button>
                      </div>
                      <battle-relations :detail="lastReveal.detail" @open="openEntity" />
                    </div>
                  </div>
                </template>
              </div>

              <button type="button" class="bg-btn-primary bg-next-btn" @click="advanceNextSoloRound">
                {{ run.status === 'finished' ? '冲线' : '下一题' }}
              </button>
            </div>

            <div class="bg-deck-progress">
              <i :class="{ urgent: !run.practice && isUrgent }" :style="{ width: (phase === 'reveal' ? 0 : run.practice ? Math.round(listenProgress * 100) : timeProgressPct) + '%' }"></i>
            </div>
          </div>

          <!-- Dedicated 3D Companion Seat -->
          <aside class="bg-arena-pet" v-show="hasStage">
            <div ref="arenaPetEl" class="bg-pet-canvas"></div>
          </aside>
        </div>

        <!-- Bottom Answer Deck -->
        <div class="bg-answer-deck">
          <div v-if="run.config.answerMode === 'choice'" class="bg-choices" :class="{ 'is-loading': audioLoading }">
            <button v-for="(opt, idx) in displayQuestion.options" :key="opt.id" type="button"
              class="bg-choice" :class="['k-' + (idx + 1), optionStateClass(opt.id)]"
              :style="run.config.mode !== 'song' && charInfo(opt.id)?.main ? { '--opt-accent': charInfo(opt.id).main } : {}"
              :disabled="audioLoading || phase === 'reveal'"
              @click="toggleOption(opt.id)">
              <span class="bg-choice-key num">{{ idx + 1 }}</span>
              <img v-if="run.config.mode === 'song' && opt.cover" class="bg-choice-cover" :src="opt.cover" :alt="opt.label">
              <img v-else-if="run.config.mode !== 'song' && charInfo(opt.id)?.av" class="bg-choice-av" :src="charInfo(opt.id).av" :alt="opt.label">
              <div class="bg-choice-text">
                <span class="bg-choice-title bg-ellipsis">{{ opt.label }}</span>
                <span v-if="run.config.mode === 'song' && opt.album_name && opt.album_name !== opt.label" class="bg-choice-sub bg-ellipsis">{{ opt.album_name }}</span>
              </div>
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
                <img v-else-if="c.av" :src="c.av" alt="">
                <strong class="bg-ellipsis">{{ c.label }}</strong>
                <span v-if="c.sub" class="bg-ellipsis">{{ c.sub }}</span>
              </button>
            </div>
          </div>
        </div>
      </template>
    </section>

    <!-- ==================== 10. MULTIPLAYER ROOM (WAIT / RACE / UNIFIED REVIEW) ==================== -->
    <section v-else-if="screen === 'room' && roomState" class="bg-room-shell" :class="{ 'is-finished-review': roomState.status === 'finished' && !roomFinishIntro }">
      <!-- UNIFIED MULTIPLAYER FINISH VIEW (Matches Solo 答题复盘 Architecture!) -->
      <template v-if="roomState.status === 'finished' && !roomFinishIntro">
        <div class="bg-result-grid">
          <div class="bg-result-left">
            <div class="bg-share-card">
              <div class="bg-share-head">
                <div>
                  <span class="bg-kicker">DERBY RESULT</span>
                  <h2>{{ roomState.finishReason ? '音频不可用，比赛提前结束' : '冲线赛终点排名' }}</h2>
                </div>
                <span class="bg-rule-pill num">{{ roomState.roundHistory?.length || 0 }}题 · {{ roomState.config.timeLimit }}秒{{ roomState.practice ? ' · 陪练不计排名' : '' }}</span>
              </div>
              <div class="bg-podium-list">
                <div v-for="lane in roomState.lanes.filter(l => l.role === 'player')" :key="'fin-'+lane.id" class="bg-podium-row" :class="{ 'is-self': lane.id === roomState.clientId, 'is-winner': lane.place === 1 }">
                  <span class="bg-place-badge num" :class="'p-' + lane.place">{{ lane.place }}着</span>
                  <img v-if="lane.avatarUrl" class="bg-podium-av" :src="lane.avatarUrl" :alt="lane.name">
                  <span v-else class="bg-podium-dot">{{ (lane.name || '选')[0] }}</span>
                  <div class="bg-podium-who">
                    <strong class="bg-ellipsis">{{ lane.name }}</strong>
                    <span v-if="lane.isBot" class="bg-ai-tag">{{ lane.botTag || '神秘马娘' }}</span>
                  </div>
                  <div class="bg-podium-dist num">
                    <strong>{{ Math.round(lane.meters) }}m</strong>
                    <span v-if="lane.tied">同着</span>
                    <span v-else-if="lane.behindLabel">{{ lane.behindLabel }}</span>
                  </div>
                </div>
              </div>
            </div>
            <div class="bg-result-actions">
              <button type="button" class="bg-btn-primary" @click="sendRoomAction('leave')">返回大厅</button>
            </div>
          </div>

          <div class="bg-result-right">
            <div class="bg-panel bg-scroll-panel bg-review-panel">
              <div class="bg-review-head">
                <h3>答题复盘</h3>
                <span class="num">{{ roomState.roundHistory?.length || 0 }} 题</span>
              </div>
              <div class="bg-scroll-body">
                <div class="bg-review-list">
                  <div v-for="round in roomState.roundHistory" :key="'room-rv-'+round.round"
                    class="bg-review-row bg-room-rv-row"
                    :class="{ expanded: expandedReviewIndex === ('r-' + round.round) }"
                    @click="toggleReviewRow('r-' + round.round)">
                    <div class="bg-rv-top-line">
                      <span class="bg-rv-no num">#{{ round.round }}</span>
                      <img v-if="round.detail?.cover || charInfo(round.expected?.[0]?.id)?.av" class="bg-rv-av" :src="round.detail.cover_preview || round.detail.cover || charInfo(round.expected[0].id).av" alt="">
                      <div class="bg-rv-info">
                        <div class="bg-rv-title bg-ellipsis">{{ (round.expected || []).map(e => e.label).join(' & ') }}</div>
                      </div>
                      <div class="bg-room-rv-outcomes">
                        <span v-for="outcome in round.outcomes" :key="outcome.id" class="bg-outcome-pill"
                          :class="outcome.correct ? 'ok' : 'bad'">
                          <em>{{ outcome.name || '选手' }}</em>
                          <b>{{ outcome.rejection === 'audio_unavailable' ? '未就绪' : outcome.rejection === 'answer_late' ? '超时提交' : outcome.rejection === 'answer_too_fast' ? '提交过快' : outcome.rejection ? '无效作答' : outcome.correct ? '答对' : (outcome.timedOut ? '超时' : '答错') }}</b>
                          <small v-if="!outcome.rejection">{{ (outcome.elapsedMs / 1000).toFixed(2) }}s</small>
                        </span>
                      </div>
                    </div>
                    <div class="bg-rv-expand-body" @click.stop>
                      <p v-if="round.detail?.japanese" class="bg-rv-quote">{{ round.detail.japanese }} {{ round.detail.chinese }}</p>
                      <button class="bg-chip is-play" @click.stop="replayRoom(round.round)">{{ playingCompareId === 'room-' + round.round ? '播放中' : '重听' }}</button>
                      <battle-relations v-if="round.detail && round.expected" :detail="round.detail" @open="openEntity" />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </template>

      <div v-else-if="roomFinishIntro" class="bg-finish-stage-wrap">
        <div class="bg-finish-speedlines"></div>
        <div class="bg-finish-banner"><strong>GOAL IN!</strong></div>
        <aside class="bg-finish-canvas-seat"><div ref="arenaPetEl" class="bg-pet-canvas"></div></aside>
        <div class="bg-finish-actions"><button class="bg-btn-primary" @click="skipRoomFinish">跳过冲线</button></div>
      </div>
      <template v-else>
        <div class="bg-panel bg-room-top">
          <div v-if="roomState.hasBot && roomState.status === 'waiting'" class="bg-rival" ref="arenaPetEl"></div>
          <div class="bg-room-meta-row">
            <span class="bg-gate-pill num">{{ roomState.status === 'waiting' ? '等待出闸' : ('第' + roomState.round + '/' + roomState.roundCount + '题') }}</span>
            <span class="bg-rule-pill">{{ roomState.config.mode === 'song' ? '猜歌曲' : roomState.config.mode === 'chara-solo' ? 'Solo' : '语音' }} · {{ roomState.config.answerMode === 'blind' ? '盲选' : '四选一' }} · {{ roomState.config.timeLimit }}秒{{ roomState.practice ? ' · 陪练不计排名' : '' }}</span>
            <span v-if="roomState.status === 'running'" class="bg-room-clock num">{{ roomRemainingSec.toFixed(1) }}s</span>
            <div class="bg-room-btns">
              <button type="button" class="bg-btn-soft is-xs" @click="copyRoomInvite">复制邀请链接</button>
              <button v-if="isRoomSpectator" type="button" class="bg-btn-soft is-xs" @click="spectatorMuted = !spectatorMuted">{{ spectatorMuted ? '取消静音' : '观战静音' }}</button>
            </div>
          </div>

          <!-- WAITING ROOM: STARTING GATE SEATS + INVITE MYSTERY UMA -->
          <div v-if="roomState.status === 'waiting'" class="bg-gate-seats">
            <div v-for="lane in roomState.lanes.filter(l => l.role === 'player')" :key="lane.id" class="bg-seat-card is-filled" :class="{ 'is-bot': lane.isBot }">
              <img v-if="lane.avatarUrl" class="bg-seat-av" :src="lane.avatarUrl" :alt="lane.name">
              <span v-else class="bg-seat-dot">{{ (lane.name || '选')[0] }}</span>
              <div class="bg-seat-info">
                <strong class="bg-ellipsis">{{ lane.name }}</strong>
                <span class="bg-seat-sub">{{ lane.isBot ? (lane.botTag || '神秘马娘') : lane.id === roomState.hostId ? '房主' : (lane.ready ? '已就绪' : '等待准备') }}</span>
              </div>
              <button v-if="lane.isBot && canRemoveBot" type="button" class="bg-btn-soft is-xs" :disabled="botActionPending" @click="removeBot">移出</button>
            </div>

            <button v-if="canAddBot" type="button" class="bg-seat-card is-invite" :disabled="botActionPending" @click="addBot">
              <span class="bg-seat-plus">+</span>
              <div class="bg-seat-info">
                <strong>{{ botActionPending ? '正在邀请…' : '邀请神秘马娘' }}</strong>
                <span class="bg-seat-sub">随机一位马娘入座同场竞速</span>
              </div>
            </button>
          </div>

          <!-- RACING TURF LANES (Authentic Grass + JRA Margins!) -->
          <div v-else class="bg-turf">
            <canvas v-if="roomState.phase === 'playing'" ref="vizCanvasEl" class="bg-viz-canvas bg-room-spectrum"></canvas>
            <div class="bg-turf-ruler num"><span>START</span><span>{{ Math.round(roomState.goalMeters / 2) }} m</span><span>上限 · {{ roomState.goalMeters }} m</span></div>
            <div v-for="lane in roomState.lanes.filter(l => l.role === 'player')" :key="lane.id" class="bg-turf-lane" :class="{ spurt: lane.spurt }">
              <div class="bg-turf-person">
                <strong class="bg-ellipsis">{{ lane.name }}</strong>
                <span class="bg-place-badge num" :class="'p-' + lane.place">{{ lane.place }}着</span>
              </div>
              <div class="bg-turf-track">
                <div class="bg-turf-bar" :style="{ width: Math.min(100, Math.max(0, (lane.meters / Math.max(1, roomState.goalMeters || roomState.roundCount * 240)) * 100)) + '%' }">
                  <span class="bg-turf-runner" :class="{ stride: lane.deltaMeters > 220 }"></span>
                </div>
              </div>
              <div class="bg-turf-stat num">
                <strong>{{ Math.round(lane.meters) }}m</strong>
                <em v-if="lane.spurt" class="bg-spurt-tag">末脚</em>
                <span v-else-if="lane.tied">同着</span>
                <span v-else-if="lane.behindLabel">{{ lane.behindLabel }}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="bg-room-action">
          <button v-if="roomNeedsGesture && (!isRoomSpectator || !spectatorMuted)" type="button" class="bg-btn-primary" @click="resumeRoomAudio">恢复声音，继续本轮</button>
          <div v-if="roomState.status === 'running' && roomState.phase === 'preparing' && roomState.lastRound?.round === roomState.round - 1" class="bg-room-reveal">
            <span class="bg-room-reveal-label">上一题揭晓</span>
            <battle-relations :detail="roomState.lastRound.detail || roomState.lastResult?.detail" @open="openEntity" />
          </div>
          <div v-if="roomState.status === 'waiting'" class="bg-room-wait">
            <button v-if="roomState.hostId !== roomState.clientId && !isRoomSpectator" type="button" class="bg-btn-primary" @click="sendRoomAction('ready', { ready: !roomReady })">{{ roomReady ? '取消准备' : '准备就绪' }}</button>
            <button v-if="roomState.hostId === roomState.clientId" type="button" class="bg-btn-primary" :disabled="!canStartRoom" @click="sendRoomAction('start')">出闸开跑</button>
          </div>

          <div v-else-if="roomState.status === 'running' && roomState.phase === 'playing' && roomState.question && !isRoomSpectator" class="bg-answer-deck">
            <div v-if="roomState.config.answerMode === 'choice'" class="bg-choices">
              <button v-for="(opt, idx) in roomState.question.options" :key="opt.id" type="button"
                class="bg-choice" :class="'k-' + (idx + 1)"
                :style="roomState.config.mode !== 'song' && charInfo(opt.id)?.main ? { '--opt-accent': charInfo(opt.id).main } : {}"
                :disabled="roomSubmitted" @click="submitRoomAnswer([opt.id])">
                <span class="bg-choice-key num">{{ idx + 1 }}</span>
                <img v-if="roomState.config.mode === 'song' && opt.cover" class="bg-choice-cover" :src="opt.cover" alt="">
                <img v-else-if="roomState.config.mode !== 'song' && charInfo(opt.id)?.av" class="bg-choice-av" :src="charInfo(opt.id).av" alt="">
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
        </div>
      </template>
    </section>

    <!-- ==================== 7. SOLO RESULTS: 答题复盘 ==================== -->
    <section v-else-if="screen === 'result' && resultSummary" class="bg-result-grid">
      <div class="bg-result-left">
        <div class="bg-share-card">
          <div class="bg-share-head">
            <div>
              <span class="bg-kicker">{{ run?.practice ? 'PRACTICE REVIEW' : 'RACE RESULT' }}</span>
              <h2 class="bg-ellipsis">{{ resultSummary.title }}</h2>
            </div>
            <div v-if="!run.practice" class="bg-rank-badge">
              <img :src="resultSummary.rankIconUrl" :alt="resultSummary.ratingLevel">
              <button type="button" class="bg-formula-i" aria-label="评级公式" @click="showFormula = !showFormula">i</button>
            </div>
          </div>

          <div v-if="showFormula && !run.practice" class="bg-formula-pop num">
            准确率{{ resultSummary.rated.points.accuracy }}/500 + 速度{{ resultSummary.rated.points.speed }}/300 + 难度{{ resultSummary.rated.points.difficulty }}/200 = {{ resultSummary.ratingIndex }}
          </div>

          <div class="bg-share-metrics">
            <div class="bg-big-score num">{{ Math.round(resultSummary.accuracy * 100) }}%</div>
            <div class="bg-mini-stats">
              <div v-if="!run.practice"><span>总分</span><strong class="num">{{ resultSummary.score }}</strong></div>
              <div><span>命中</span><strong class="num">{{ resultSummary.correct }}/{{ resultSummary.played }}</strong></div>
              <div><span>答对均耗时</span><strong class="num">{{ resultSummary.averageMs ? (resultSummary.averageMs / 1000).toFixed(2) + '秒' : '--' }}</strong></div>
              <div v-if="!run.practice"><span>最高连击</span><strong class="num">{{ resultSummary.bestStreak }}</strong></div>
            </div>
          </div>

          <p v-if="!run.practice && !run.ranked" class="bg-practice-note">本局未计入排行，请检查是否重复开局或中断过音频</p>
          <p v-if="run?.practice" class="bg-practice-note is-compact">不计时纯练习 · 未计入排行榜与成就</p>

          <div class="bg-wordle-blocks">
            <i v-for="r in roundHistory" :key="'b-'+r.index" :class="r.correct ? 'ok' : 'bad'"></i>
          </div>
        </div>

        <div class="bg-result-actions">
          <div v-if="finishError" class="bg-empty">{{ finishError }} <button type="button" class="bg-link-btn" @click="finalizeSoloRun">重试结算</button></div>
          <button type="button" class="bg-btn-primary" @click="startSoloGame">再来一局</button>
          <div class="bg-result-sub-btns">
            <button type="button" class="bg-btn-soft" @click="exportCurrentResult">保存图片</button>
            <button type="button" class="bg-btn-soft" @click="copyResultText">复制战绩</button>
            <button type="button" class="bg-btn-soft" @click="exitSoloGame">返回大厅</button>
          </div>
        </div>
      </div>

      <div class="bg-result-right">
        <div class="bg-panel bg-chart-panel">
          <h3>逐题耗时（秒）</h3>
          <div class="bg-chart-bars">
            <div v-for="row in roundHistory" :key="'t-'+row.index" class="bg-chart-col" :class="row.correct ? 'ok' : 'bad'">
              <span class="bg-chart-val num">{{ (row.elapsedMs / 1000).toFixed(1) }}</span>
              <div class="bg-chart-track"><i :style="{ height: Math.max(12, Math.min(100, ((row.elapsedMs / 1000) / Math.max(1, resultSummary.maxSec)) * 100)) + '%' }"></i></div>
              <span class="bg-chart-idx num">{{ row.index }}</span>
            </div>
          </div>
        </div>

        <div class="bg-panel bg-scroll-panel bg-review-panel">
          <div class="bg-review-head">
            <h3>答题复盘</h3>
            <span class="num">{{ roundHistory.length }} 题</span>
          </div>
          <div class="bg-scroll-body">
            <div class="bg-review-list">
              <div v-for="row in roundHistory" :key="'rv-'+row.index"
                class="bg-review-row"
                :class="[row.correct ? 'ok' : 'bad', { expanded: expandedReviewIndex === ('s-' + row.index) }]"
                @click="toggleReviewRow('s-' + row.index)">
                <div class="bg-rv-top-line">
                  <span class="bg-rv-no num">#{{ row.index }}</span>
                  <img v-if="run.config.mode === 'song' && (row.detail?.cover_preview || row.detail?.cover)" class="bg-rv-thumb" :src="row.detail.cover_preview || row.detail.cover" alt="">
                  <img v-else-if="run.config.mode !== 'song' && charInfo(row.expected?.[0]?.id)?.av" class="bg-rv-av" :src="charInfo(row.expected[0].id).av" alt="">
                  <div class="bg-rv-info">
                    <div class="bg-rv-title bg-ellipsis">{{ (row.expected || []).map(e => e.label).join(' & ') }}</div>
                    <div v-if="row.detail?.song_title && run.config.mode !== 'song'" class="bg-rv-sub bg-ellipsis">♪ {{ row.detail.song_title }}</div>
                  </div>
                  <button v-if="row.replayTokens?.length || row.detail?.replayToken" type="button" class="bg-chip is-play"
                    :class="{ playing: playingCompareId === 'review-' + row.index }"
                    @click.stop="replayRound(row)">
                    ▶ {{ playingCompareId === 'review-' + row.index ? '播放中' : '重听' }}
                  </button>
                  <span class="bg-verdict-pill" :class="row.correct ? 'ok' : 'bad'">{{ row.correct ? '答对' : (row.timedOut ? '超时' : '答错') }}</span>
                </div>
                <div class="bg-rv-expand-body" @click.stop>
                  <p v-if="row.detail?.japanese" class="bg-rv-quote">「{{ row.detail.japanese }}」{{ row.detail.chinese ? ' · ' + row.detail.chinese : '' }}</p>
                  <battle-relations :detail="row.detail" @open="openEntity" />
                </div>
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
