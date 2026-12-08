import { useBattleController } from '/uma_tools/frontend/battle/battle-controller.js';

export const component = {
  setup() {
    const instance = Vue.getCurrentInstance();
    const ctrl = useBattleController(instance?.proxy?.$root);
    Vue.onMounted(() => {
      instance?.proxy?.$nextTick(() => window.dispatchEvent(new CustomEvent('uma-page-rendered')));
    });
    return ctrl;
  },
  template: `
<section class="battle-shell" :class="{ 'is-fullscreen': fullscreen }">
  <header class="battle-topbar">
    <nav class="battle-tabs" aria-label="听音大作战板块" v-if="screen === 'lobby'">
      <button type="button" :class="{ active: tab === 'solo' }" @click="tab = 'solo'">单人挑战</button>
      <button type="button" :class="{ active: tab === 'multi' }" @click="tab = 'multi'">联机对战</button>
      <button type="button" :class="{ active: tab === 'rank' }" @click="tab = 'rank'">排行榜</button>
      <button type="button" :class="{ active: tab === 'achievements' }" @click="tab = 'achievements'">我的成就</button>
    </nav>
    <div class="battle-topbar-title" v-else>
      <button type="button" class="battle-ghost-btn" @click="screen === 'room' ? sendRoomAction('leave') : exitSoloGame()">返回大厅</button>
      <strong v-if="screen === 'arena'">{{ activeMode === 'song' ? '猜歌曲' : activeMode === 'chara-solo' ? '猜角色Solo音轨' : '猜角色语音' }}</strong>
      <strong v-else-if="screen === 'room'">特雷森模拟赛 {{ roomState?.code }}</strong>
      <strong v-else>赛后复盘</strong>
    </div>
    <div class="battle-tools">
      <button type="button" class="battle-tool-btn" v-if="modelCatalog.length" @click="showMascotPicker = !showMascotPicker">看板小人</button>
      <button type="button" class="battle-tool-btn" @click="show3d = !show3d">{{ show3d ? '隐藏3D' : '开启3D' }}</button>
      <button type="button" class="battle-tool-btn" @click="toggleTheme">{{ darkMode ? '日间蓝橙' : '舞台夜色' }}</button>
      <button type="button" class="battle-tool-btn is-primary" @click="toggleFullscreen">{{ fullscreen ? '退出全屏' : '全屏沉浸' }}</button>
    </div>
  </header>

  <div v-if="toast" class="battle-toast" role="status">{{ toast }}</div>
  <div v-if="errorMsg" class="battle-alert" role="alert">
    <span>{{ errorMsg }}</span>
    <button type="button" @click="errorMsg = ''">关闭</button>
  </div>

  <!-- Mascot picker popover -->
  <div v-if="showMascotPicker" class="battle-modal-backdrop" @click.self="showMascotPicker = false">
    <div class="battle-modal">
      <div class="battle-modal-head">
        <h2>选择看板3D小人</h2>
        <button type="button" class="battle-ghost-btn" @click="showMascotPicker = false">关闭</button>
      </div>
      <div class="battle-mascot-grid">
        <button v-for="m in modelCatalog" :key="m.id" type="button" class="battle-mascot-chip"
          :class="{ active: profile.stageModel === m.id }" @click="selectMascot(m)">
          <img v-if="charInfo(m.characterId)?.av" :src="charInfo(m.characterId).av" :alt="m.label">
          <span>{{ m.label }}</span>
        </button>
      </div>
    </div>
  </div>

  <!-- Nickname prompt for guest multiplayer -->
  <div v-if="nicknamePrompt" class="battle-modal-backdrop" @click.self="nicknamePrompt = false">
    <div class="battle-modal battle-modal-sm">
      <div class="battle-modal-head"><h2>设置对战昵称</h2></div>
      <input class="battle-input" v-model="nicknameDraft" maxlength="24" placeholder="输入训练员昵称" @keyup.enter="confirmNickname">
      <div class="battle-modal-actions">
        <button type="button" class="battle-ghost-btn" @click="nicknamePrompt = false">取消</button>
        <button type="button" class="battle-cta-btn" @click="confirmNickname">确认进入</button>
      </div>
    </div>
  </div>

  <div v-if="loading" class="battle-loading">正在载入听音大作战资料</div>

  <!-- ==================== P1: LOBBY ==================== -->
  <template v-else-if="screen === 'lobby'">
    <!-- SOLO TAB -->
    <div v-if="tab === 'solo'" class="battle-lobby-grid">
      <div class="battle-panel battle-config-panel">
        <div class="battle-mode-switch" role="tablist">
          <button type="button" :class="{ active: track === 'chara' }" @click="track = 'chara'; soloCfg.play = 'standard'">猜角色</button>
          <button type="button" :class="{ active: track === 'song' }" @click="track = 'song'; soloCfg.play = 'standard'">猜歌曲</button>
        </div>

        <!-- Front-loaded audio source switch for 猜角色 -->
        <div v-if="track === 'chara'" class="battle-field">
          <span class="battle-label">听音来源</span>
          <div class="battle-pill-row">
            <button type="button" class="battle-pill" :class="{ active: charaSource === 'chara-solo' }" @click="charaSource = 'chara-solo'">听Solo音轨</button>
            <button type="button" class="battle-pill" :class="{ active: charaSource === 'chara-voice' }" @click="charaSource = 'chara-voice'; if (soloCfg.play === 'race') soloCfg.play = 'standard'">听角色语音</button>
          </div>
        </div>

        <!-- Play mode cards -->
        <div class="battle-field">
          <span class="battle-label">比赛形式</span>
          <div class="battle-play-grid">
            <button type="button" class="battle-play-card" :class="{ active: soloCfg.play === 'standard' }" @click="soloCfg.play = 'standard'">
              <strong>常规赛</strong>
              <span>固定题数计分评级</span>
            </button>
            <button type="button" class="battle-play-card" :class="{ active: soloCfg.play === 'challenge' }" @click="soloCfg.play = 'challenge'">
              <strong>挑战赛</strong>
              <span>无尽连胜直到生命归零</span>
            </button>
            <button v-if="track === 'chara' && charaSource === 'chara-solo'" type="button" class="battle-play-card" :class="{ active: soloCfg.play === 'race' }" @click="soloCfg.play = 'race'">
              <strong>合唱赛</strong>
              <span>双人Solo同播辨识两人</span>
            </button>
          </div>
        </div>

        <div class="battle-config-rows">
          <div class="battle-field" v-if="soloCfg.play !== 'challenge'">
            <span class="battle-label">题数</span>
            <div class="battle-pill-row">
              <button v-for="n in [10, 30, 50]" :key="n" type="button" class="battle-pill" :class="{ active: soloCfg.count === n }" @click="soloCfg.count = n">{{ n }}题</button>
            </div>
          </div>

          <div class="battle-field" v-if="soloCfg.play === 'challenge'">
            <span class="battle-label">生命数</span>
            <div class="battle-pill-row">
              <button type="button" class="battle-pill" :class="{ active: soloCfg.lives === 1 }" @click="soloCfg.lives = 1">1命可上榜</button>
              <button type="button" class="battle-pill" :class="{ active: soloCfg.lives === 3 }" @click="soloCfg.lives = 3">3命练手</button>
            </div>
          </div>

          <div class="battle-field">
            <span class="battle-label">作答方式</span>
            <div class="battle-pill-row">
              <button type="button" class="battle-pill" :class="{ active: soloCfg.answerMode === 'choice' }" @click="soloCfg.answerMode = 'choice'">四选一</button>
              <button type="button" class="battle-pill" :class="{ active: soloCfg.answerMode === 'blind' }" @click="soloCfg.answerMode = 'blind'">盲选直填</button>
            </div>
          </div>

          <div class="battle-field">
            <span class="battle-label">答题限时</span>
            <div class="battle-pill-row">
              <button v-for="sec in [10, 5, 2]" :key="sec" type="button" class="battle-pill" :class="{ active: soloCfg.timeLimit === sec }" @click="soloCfg.timeLimit = sec">{{ sec }}秒</button>
            </div>
          </div>
        </div>

        <!-- Collapsible extra filters on mobile -->
        <button type="button" class="battle-filter-toggle" @click="mobileFilterOpen = !mobileFilterOpen">
          {{ mobileFilterOpen ? '收起题库筛选' : '展开题库筛选' }}
        </button>
        <div class="battle-extra-filters" :class="{ open: mobileFilterOpen }">
          <template v-if="track === 'song'">
            <div class="battle-field">
              <span class="battle-label">起播片段</span>
              <div class="battle-pill-row">
                <button type="button" class="battle-pill" :class="{ active: soloCfg.segment === 'intro' }" @click="soloCfg.segment = 'intro'">前奏有声段</button>
                <button type="button" class="battle-pill" :class="{ active: soloCfg.segment === 'random' }" @click="soloCfg.segment = 'random'">随机有声段</button>
              </div>
            </div>
            <div class="battle-field">
              <span class="battle-label">发行系列</span>
              <div class="battle-pill-row">
                <button type="button" class="battle-pill" :class="{ active: soloCfg.series === '' }" @click="soloCfg.series = ''">全部</button>
                <button v-for="(label, key) in SERIES_LABELS" :key="key" type="button" class="battle-pill" :class="{ active: soloCfg.series === key }" @click="soloCfg.series = key">{{ label }}</button>
              </div>
            </div>
            <div class="battle-field">
              <span class="battle-label">编制层级</span>
              <div class="battle-pill-row">
                <button type="button" class="battle-pill" :class="{ active: soloCfg.tier === '' }" @click="soloCfg.tier = ''">全部</button>
                <button v-for="(label, key) in TIER_LABELS" :key="key" type="button" class="battle-pill" :class="{ active: soloCfg.tier === key }" @click="soloCfg.tier = key">{{ label }}</button>
              </div>
            </div>
          </template>
          <template v-else-if="charaSource === 'chara-solo'">
            <div class="battle-field">
              <span class="battle-label">Solo听感</span>
              <div class="battle-pill-row">
                <button type="button" class="battle-pill" :class="{ active: !soloCfg.okeEnabled }" @click="soloCfg.okeEnabled = false">纯干声清唱</button>
                <button type="button" class="battle-pill" :class="{ active: soloCfg.okeEnabled }" @click="soloCfg.okeEnabled = true">伴奏混音</button>
              </div>
            </div>
          </template>
          <template v-else>
            <div class="battle-field">
              <span class="battle-label">语音场景</span>
              <div class="battle-pill-row">
                <button type="button" class="battle-pill" :class="{ active: soloCfg.voiceCategory === '' }" @click="soloCfg.voiceCategory = ''">全场景</button>
                <button v-for="c in VOICE_CATS" :key="c.key" type="button" class="battle-pill" :class="{ active: soloCfg.voiceCategory === c.key }" @click="soloCfg.voiceCategory = c.key">{{ c.label }}</button>
              </div>
            </div>
          </template>
        </div>

        <div class="battle-start-bar">
          <div class="battle-pool-meta">当前可用题池 <strong>{{ activePoolCount }}</strong></div>
          <button type="button" class="battle-cta-btn" :disabled="busy || activePoolCount === 0" @click="startSoloGame">
            {{ busy ? '正在准备' : activePoolCount === 0 ? '题池资源待同步' : '开始比赛' }}
          </button>
        </div>
      </div>

      <!-- Right 3D Mascot Stage -->
      <aside class="battle-panel battle-mascot-stage" v-if="show3d">
        <div ref="lobbyStageEl" class="battle-stage-canvas"></div>
        <div class="battle-stage-caption">
          <span>{{ modelCatalog.find(m => m.id === profile.stageModel)?.label || modelCatalog[0]?.label || '3D展台' }}</span>
          <span class="battle-stage-stat">已解锁成就{{ unlockedAchievements.length }}/{{ achievementList.length }}</span>
        </div>
      </aside>
    </div>

    <!-- MULTIPLAYER TAB (特雷森模拟赛) -->
    <div v-else-if="tab === 'multi'" class="battle-multi-grid">
      <div class="battle-panel">
        <h2 class="battle-sec-head">创建特雷森模拟赛</h2>
        <div class="battle-field">
          <span class="battle-label">联机模式</span>
          <div class="battle-play-grid">
            <button type="button" class="battle-play-card" :class="{ active: roomCreate.kind === 'race' }" @click="roomCreate.kind = 'race'; roomCreate.capacity = 6">
              <strong>特雷森冲线赛</strong>
              <span>2至8人实时竞速冲线</span>
            </button>
            <button type="button" class="battle-play-card" :class="{ active: roomCreate.kind === 'relay' }" @click="roomCreate.kind = 'relay'; roomCreate.capacity = 4">
              <strong>团队接力赛</strong>
              <span>红蓝阵营总里程王牌倍率</span>
            </button>
            <button type="button" class="battle-play-card" :class="{ active: roomCreate.kind === 'duel' }" @click="roomCreate.kind = 'duel'; roomCreate.capacity = 2">
              <strong>1v1双声道对决</strong>
              <span>双轨辨音7局4胜</span>
            </button>
          </div>
        </div>
        <div class="battle-config-rows">
          <div class="battle-field">
            <span class="battle-label">题库模式</span>
            <div class="battle-pill-row">
              <button type="button" class="battle-pill" :class="{ active: track === 'song' }" @click="track = 'song'">猜歌曲</button>
              <button type="button" class="battle-pill" :class="{ active: track === 'chara' && charaSource === 'chara-solo' }" @click="track = 'chara'; charaSource = 'chara-solo'">猜角色Solo</button>
              <button type="button" class="battle-pill" :class="{ active: track === 'chara' && charaSource === 'chara-voice' }" @click="track = 'chara'; charaSource = 'chara-voice'">猜角色语音</button>
            </div>
          </div>
          <div class="battle-field" v-if="roomCreate.kind === 'relay'">
            <span class="battle-label">AI补位</span>
            <div class="battle-pill-row">
              <button type="button" class="battle-pill" :class="{ active: roomCreate.aiFill }" @click="roomCreate.aiFill = true">开启特雷森AI</button>
              <button type="button" class="battle-pill" :class="{ active: !roomCreate.aiFill }" @click="roomCreate.aiFill = false">仅真人满员</button>
            </div>
          </div>
        </div>
        <div class="battle-start-bar">
          <button type="button" class="battle-ghost-btn" @click="quickMatchDuel">1v1快速匹配</button>
          <button type="button" class="battle-cta-btn" @click="createMultiRoom">创建房间</button>
        </div>
      </div>

      <div class="battle-panel">
        <div class="battle-row-between">
          <h2 class="battle-sec-head">公开赛局与房码直进</h2>
          <button type="button" class="battle-ghost-btn" @click="loadPublicRooms">刷新</button>
        </div>
        <div class="battle-join-bar">
          <input class="battle-input" v-model="roomJoinCode" maxlength="8" placeholder="输入6位房间码" @keyup.enter="joinRoomByCode()">
          <button type="button" class="battle-cta-btn" @click="joinRoomByCode()">加入</button>
          <button type="button" class="battle-ghost-btn" @click="joinRoomByCode(roomJoinCode, true)">观战</button>
        </div>
        <div v-if="!publicRooms.length" class="battle-empty">当前暂无公开房间，可直接创建一场特雷森模拟赛</div>
        <div v-else class="battle-room-list">
          <div v-for="r in publicRooms" :key="r.code" class="battle-room-item">
            <div>
              <strong>{{ r.code }} {{ r.kind === 'race' ? '冲线赛' : r.kind === 'relay' ? '团队接力' : '1v1对决' }}</strong>
              <span class="battle-meta">{{ r.players }}/{{ r.capacity }}人 观战{{ r.spectators }}</span>
            </div>
            <button type="button" class="battle-pill active" @click="joinRoomByCode(r.code)">加入</button>
          </div>
        </div>
      </div>
    </div>

    <!-- LEADERBOARD TAB -->
    <div v-else-if="tab === 'rank'" class="battle-panel">
      <div class="battle-rank-filters">
        <div class="battle-pill-row">
          <button type="button" class="battle-pill" :class="{ active: rankQuery.mode === 'song' }" @click="rankQuery.mode = 'song'; loadLeaderboard()">猜歌曲</button>
          <button type="button" class="battle-pill" :class="{ active: rankQuery.mode === 'chara-solo' }" @click="rankQuery.mode = 'chara-solo'; loadLeaderboard()">猜角色Solo</button>
          <button type="button" class="battle-pill" :class="{ active: rankQuery.mode === 'chara-voice' }" @click="rankQuery.mode = 'chara-voice'; loadLeaderboard()">猜角色语音</button>
        </div>
        <div class="battle-pill-row">
          <button type="button" class="battle-pill" :class="{ active: rankQuery.play === 'standard' }" @click="rankQuery.play = 'standard'; loadLeaderboard()">常规赛</button>
          <button type="button" class="battle-pill" :class="{ active: rankQuery.play === 'challenge' }" @click="rankQuery.play = 'challenge'; loadLeaderboard()">挑战赛</button>
          <button type="button" class="battle-pill" :class="{ active: rankQuery.play === 'race' }" @click="rankQuery.play = 'race'; loadLeaderboard()">冲线赛</button>
        </div>
        <div class="battle-pill-row">
          <button v-for="s in [10, 5, 2]" :key="s" type="button" class="battle-pill" :class="{ active: rankQuery.timeLimit === s }" @click="rankQuery.timeLimit = s; loadLeaderboard()">{{ s }}秒</button>
          <button type="button" class="battle-pill" :class="{ active: rankQuery.answerMode === 'choice' }" @click="rankQuery.answerMode = 'choice'; loadLeaderboard()">四选一</button>
          <button type="button" class="battle-pill" :class="{ active: rankQuery.answerMode === 'blind' }" @click="rankQuery.answerMode = 'blind'; loadLeaderboard()">盲选</button>
        </div>
      </div>
      <div v-if="rankLoading" class="battle-empty">正在载入榜单</div>
      <div v-else-if="!rankRows.length" class="battle-empty">当前分区暂无上榜成绩</div>
      <table v-else class="battle-table">
        <thead><tr><th>名次</th><th>训练员</th><th>得分</th><th>命中</th><th>用时</th></tr></thead>
        <tbody>
          <tr v-for="row in rankRows" :key="row.rank">
            <td class="num">{{ row.rank }}</td>
            <td>{{ row.nickname }}</td>
            <td class="num"><strong>{{ row.score }}</strong></td>
            <td class="num">{{ row.correct }}/{{ row.played }}</td>
            <td class="num">{{ (row.elapsedMs / 1000).toFixed(2) }}s</td>
          </tr>
        </tbody>
      </table>
    </div>

    <!-- MY ACHIEVEMENTS & 3D TROPHY ROOM TAB -->
    <div v-else-if="tab === 'achievements'" class="battle-trophy-layout">
      <div class="battle-panel battle-trophy-stage-wrap" v-if="show3d">
        <div class="battle-row-between">
          <h2 class="battle-sec-head">3D成就展台（{{ trophySlots.length }}/5）</h2>
          <div class="battle-pill-row">
            <button v-for="f in [['podium','领奖台'],['line','一字'],['vee','V字'],['circle','环绕']]" :key="f[0]"
              type="button" class="battle-pill" :class="{ active: trophyFormation === f[0] }" @click="updateTrophyFormation(f[0])">{{ f[1] }}</button>
            <button type="button" class="battle-ghost-btn" @click="toggleTrophyFreeze">{{ trophyFrozen ? '继续动画' : '冻结姿势' }}</button>
            <button type="button" class="battle-cta-btn" @click="exportCurrentTrophy">导出展台海报</button>
          </div>
        </div>
        <div ref="trophyStageEl" class="battle-trophy-canvas"></div>
        <div v-if="trophySlots.length" class="battle-trophy-controls">
          <div v-for="slot in trophySlots" :key="slot.id" class="battle-trophy-slot">
            <strong>{{ slot.label }}</strong>
            <select class="battle-mini-select" :value="slot.expression" @change="updateTrophyActorExpr(slot.id, $event.target.value)">
              <option v-for="ex in EXPRESSIONS" :key="ex.id" :value="ex.id">{{ ex.label }}</option>
            </select>
            <select v-if="sampleAnims.length" class="battle-mini-select" :value="slot.animUrl" @change="updateTrophyActorAnim(slot.id, $event.target.value)">
              <option v-for="(au, idx) in sampleAnims" :key="au" :value="au">{{ animLabel(au, idx) }}</option>
            </select>
            <button type="button" class="battle-link-chip" @click="removeTrophyActor(slot.id)">移下</button>
          </div>
        </div>
        <div class="battle-trophy-roster">
          <button v-for="m in modelCatalog" :key="m.id" type="button" class="battle-mascot-chip"
            :class="{ active: trophySlots.some(s => s.id === m.id) }"
            @click="trophySlots.some(s => s.id === m.id) ? removeTrophyActor(m.id) : addTrophyActor(m)">
            <img v-if="charInfo(m.characterId)?.av" :src="charInfo(m.characterId).av" :alt="m.label">
            <span>{{ m.label }}</span>
          </button>
        </div>
      </div>

      <div class="battle-panel">
        <div class="battle-row-between">
          <h2 class="battle-sec-head">我的成就（{{ unlockedAchievements.length }}/{{ achievementList.length }}）</h2>
        </div>
        <div class="battle-ach-grid">
          <div v-for="a in achievementList" :key="a.id" class="battle-ach-card" :class="{ unlocked: a.unlocked, fun: a.kind === 'fun' }">
            <div class="battle-ach-head">
              <strong>{{ a.name }}</strong>
              <span class="battle-ach-tag">{{ a.kind === 'hardcore' ? '硬核' : '趣味' }}</span>
            </div>
            <p>{{ a.desc }}</p>
            <div class="battle-ach-bar"><i :style="{ width: Math.min(100, (a.progress / a.target) * 100) + '%' }"></i></div>
            <span class="battle-ach-num num">{{ a.progress }}/{{ a.target }}</span>
          </div>
        </div>
      </div>
    </div>
  </template>

  <!-- ==================== P2: ACTIVE ARENA ==================== -->
  <div v-else-if="screen === 'arena' && run" class="battle-arena">
    <div class="battle-hud">
      <div class="battle-hud-item"><span>进度</span><strong class="num">{{ run.played + (phase === 'reveal' ? 0 : 1) }}{{ run.config.play === 'challenge' ? '' : '/' + run.config.count }}</strong></div>
      <div class="battle-hud-item" v-if="run.livesLeft !== null"><span>生命</span><strong class="num">{{ run.livesLeft }}</strong></div>
      <div class="battle-hud-item"><span>得分</span><strong class="num">{{ run.score }}</strong></div>
      <div class="battle-hud-item"><span>命中</span><strong class="num">{{ run.correct }}</strong></div>
      <div class="battle-hud-actions">
        <label v-if="run.config.mode === 'chara-solo' && soloCfg.okeEnabled" class="battle-slider-wrap">
          <span>伴奏</span>
          <input type="range" min="0" max="1" step="0.05" :value="soloCfg.okeVolume" @input="setOkeMix($event.target.value)">
        </label>
        <button type="button" class="battle-ghost-btn" :disabled="audioLoading || phase === 'reveal'" @click="replayQuestionAudio">重播</button>
      </div>
    </div>

    <div class="battle-stage-dual">
      <div v-if="show3d" ref="arenaStageEl" class="battle-arena-3d"></div>
      <div class="battle-viz-card">
        <canvas ref="vizCanvasEl" class="battle-viz-canvas"></canvas>
        <div v-if="audioLoading" class="battle-viz-status">正在缓冲音频</div>
      </div>
    </div>

    <!-- Answer controls -->
    <div v-if="phase !== 'reveal' && run.question" class="battle-answer-box">
      <div v-if="run.config.answerMode === 'choice'" class="battle-options-grid">
        <button v-for="(opt, idx) in run.question.options" :key="opt.id" type="button" class="battle-option-btn"
          :class="{ selected: selectedIds.includes(opt.id) }" @click="toggleOption(opt.id)">
          <span class="battle-opt-key num">{{ idx + 1 }}</span>
          <img v-if="run.config.mode !== 'song' && charInfo(opt.id)?.av" class="battle-opt-av"
            :src="charInfo(opt.id).av" :style="{ borderColor: charInfo(opt.id).main }" :alt="opt.label">
          <span class="battle-opt-label">{{ opt.label }}</span>
        </button>
      </div>
      <div v-else class="battle-blind-box">
        <input class="battle-input" v-model="blindQuery" placeholder="输入中文名、日文名或拼音检索" autocomplete="off">
        <div v-if="blindCandidates.length" class="battle-blind-list">
          <button v-for="c in blindCandidates" :key="c.id" type="button" class="battle-blind-item" @click="pickBlindCandidate(c)">
            <img v-if="c.av" :src="c.av" :alt="c.label">
            <strong>{{ c.label }}</strong>
            <span v-if="c.sub">{{ c.sub }}</span>
          </button>
        </div>
      </div>
    </div>

    <!-- Reveal card -->
    <div v-else-if="phase === 'reveal' && lastReveal" class="battle-reveal-card" :class="lastReveal.correct ? 'is-hit' : 'is-miss'">
      <div class="battle-reveal-head">
        <strong>{{ lastReveal.correct ? '回答正确' : (lastReveal.message || '回答错误') }}</strong>
        <span class="num">{{ (lastReveal.elapsedMs / 1000).toFixed(2) }}s</span>
      </div>
      <div class="battle-reveal-answers" v-if="lastReveal.expected?.length">
        <div v-for="ans in lastReveal.expected" :key="ans.id" class="battle-reveal-entity">
          <img v-if="run.config.mode === 'song' && (lastReveal.detail?.cover || songInfo(ans.id)?.cover)" :src="lastReveal.detail?.cover || songInfo(ans.id)?.cover" class="battle-reveal-cover" :alt="ans.label">
          <img v-else-if="charInfo(ans.id)?.av" :src="charInfo(ans.id).av" class="battle-reveal-av" :alt="ans.label">
          <div class="battle-reveal-copy">
            <strong>{{ ans.label }}</strong>
            <span v-if="run.config.mode === 'song' && (lastReveal.detail?.album_name || songInfo(ans.id)?.album_name)">{{ lastReveal.detail?.album_name || songInfo(ans.id)?.album_name }}</span>
            <span v-else-if="run.config.mode === 'chara-solo' && lastReveal.detail?.song_title">演唱曲目：{{ lastReveal.detail.song_title }}</span>
            <span v-else-if="run.config.mode === 'chara-voice' && lastReveal.detail?.category">语音场景：{{ VOICE_CATS.find(c => c.key === lastReveal.detail.category)?.label || lastReveal.detail.category }}</span>
          </div>
        </div>
      </div>
      <!-- Song lyric snippet highlight -->
      <blockquote v-if="run.config.mode === 'song' && lastReveal.detail?.lyric_snippet" class="battle-reveal-quote">
        {{ lastReveal.detail.lyric_snippet }}
      </blockquote>
      <!-- Voice bilingual transcript + replay -->
      <div v-if="run.config.mode === 'chara-voice' && (lastReveal.detail?.japanese || lastReveal.detail?.chinese)" class="battle-reveal-voice">
        <p v-if="lastReveal.detail.japanese">{{ lastReveal.detail.japanese }}</p>
        <p v-if="lastReveal.detail.chinese" class="zh">{{ lastReveal.detail.chinese }}</p>
        <button v-if="lastReveal.detail.replayToken" type="button" class="battle-ghost-btn" @click="playCompareToken(lastReveal.detail.replayToken, '原声语音')">重听原声</button>
      </div>
      <!-- Solo 4-option voice comparison strip -->
      <div v-if="run.config.mode === 'chara-solo' && lastReveal.detail?.compareOptions?.length" class="battle-compare-strip">
        <span class="battle-label">同曲声线对比试听</span>
        <div class="battle-pill-row">
          <button v-for="c in lastReveal.detail.compareOptions" :key="c.id" type="button" class="battle-pill" @click="playCompareToken(c.audioToken, c.label)">{{ c.label }}</button>
        </div>
      </div>
      <button type="button" class="battle-cta-btn" @click="advanceNextSoloRound">{{ run.status === 'finished' ? '查看复盘' : '下一题' }}</button>
    </div>
  </div>

  <!-- ==================== P3: MULTIPLAYER ROOM (特雷森冲线赛) ==================== -->
  <div v-else-if="screen === 'room' && roomState" class="battle-panel battle-room-panel">
    <div class="battle-row-between">
      <div>
        <h2 class="battle-sec-head">房间{{ roomState.code }}（{{ roomState.kind === 'race' ? '特雷森冲线赛' : roomState.kind === 'relay' ? '团队接力赛' : '1v1双声道对决' }}）</h2>
        <span class="battle-meta">第{{ roomState.round }}/{{ roomState.roundCount }}题</span>
      </div>
      <div class="battle-pill-row">
        <button type="button" class="battle-ghost-btn" @click="copyRoomInvite">复制邀请链接</button>
        <button type="button" class="battle-ghost-btn" @click="spectatorMuted = !spectatorMuted">{{ spectatorMuted ? '解除静音' : '观战静音' }}</button>
      </div>
    </div>

    <!-- Live Race Track Strip -->
    <div class="battle-track-board">
      <div v-for="lane in roomState.lanes.filter(l => l.role === 'player')" :key="lane.id" class="battle-lane">
        <div class="battle-lane-info">
          <span class="battle-place num">{{ lane.place }}着</span>
          <strong>{{ lane.name }}</strong>
          <span v-if="lane.ace" class="battle-ace-badge">王牌×1.5</span>
          <span v-if="lane.team" class="battle-team-dot" :class="lane.team">{{ lane.team === 'red' ? '红队' : '蓝队' }}</span>
          <span class="battle-lane-meters num">{{ roomState.kind === 'duel' ? lane.wins + '胜' : Math.round(lane.meters) + 'm' }}</span>
        </div>
        <div class="battle-lane-rail">
          <div class="battle-lane-fill" :class="lane.team || ''" :style="{ width: Math.min(100, (lane.meters / Math.max(200, roomState.roundCount * 180)) * 100) + '%' }"></div>
        </div>
      </div>
    </div>

    <!-- Waiting room actions -->
    <div v-if="roomState.status === 'waiting'" class="battle-start-bar">
      <button v-if="roomState.kind === 'relay'" type="button" class="battle-ghost-btn" @click="sendRoomAction('team', { team: 'red' })">加入红队</button>
      <button v-if="roomState.kind === 'relay'" type="button" class="battle-ghost-btn" @click="sendRoomAction('team', { team: 'blue' })">加入蓝队</button>
      <button v-if="roomState.hostId !== roomState.clientId" type="button" class="battle-cta-btn" @click="sendRoomAction('ready', { ready: true })">准备就绪</button>
      <button v-if="roomState.hostId === roomState.clientId" type="button" class="battle-cta-btn" @click="sendRoomAction('start')">开始模拟赛</button>
    </div>

    <!-- Running room question -->
    <div v-else-if="roomState.status === 'running' && roomState.question" class="battle-options-grid">
      <button v-for="(opt, idx) in roomState.question.options" :key="opt.id" type="button" class="battle-option-btn"
        @click="sendRoomAction('answer', { questionId: roomState.question.questionId, roundNonce: roomState.question.roundNonce, answers: [opt.id] })">
        <span class="battle-opt-key num">{{ idx + 1 }}</span>
        <span class="battle-opt-label">{{ opt.label }}</span>
      </button>
    </div>
  </div>

  <!-- ==================== P4: RESULTS & TELEMETRY ==================== -->
  <div v-else-if="screen === 'result' && resultSummary" class="battle-results">
    <div class="battle-panel battle-result-hero">
      <div class="battle-rating-badge">
        <strong class="num">{{ resultSummary.ratingLevel }}</strong>
        <span class="num">评定{{ resultSummary.ratingIndex }}</span>
        <button type="button" class="battle-info-btn" aria-label="评级公式说明" @click="showFormula = !showFormula">i</button>
      </div>
      <div class="battle-result-metrics">
        <div><span>总分</span><strong class="num">{{ resultSummary.score }}</strong></div>
        <div><span>命中</span><strong class="num">{{ resultSummary.correct }}/{{ resultSummary.played }}</strong></div>
        <div><span>均耗时</span><strong class="num">{{ resultSummary.averageMs ? (resultSummary.averageMs / 1000).toFixed(2) + 's' : '--' }}</strong></div>
        <div><span>最高连击</span><strong class="num">{{ resultSummary.bestStreak }}</strong></div>
      </div>
      <div class="battle-result-actions">
        <button type="button" class="battle-cta-btn" @click="startSoloGame">再来一局</button>
        <button type="button" class="battle-ghost-btn" @click="exportCurrentResult">导出成绩单PNG</button>
        <button type="button" class="battle-ghost-btn" @click="copyResultText">复制文字战绩</button>
        <button v-if="run.config.mode === 'song'" type="button" class="battle-ghost-btn" @click="queueMistakesToPlayer">错题加入播放队列</button>
      </div>
    </div>

    <div v-if="showFormula" class="battle-panel battle-formula-box">
      <strong>听音评级公式（满分1000）</strong>
      <span>准确率分{{ resultSummary.rated.points.accuracy }}/500 + 速度分{{ resultSummary.rated.points.speed }}/300 + 难度加成{{ resultSummary.rated.points.difficulty }}/200 = {{ resultSummary.ratingIndex }}</span>
    </div>

    <!-- 2 Practical Zero-AI-Taste Visualizations -->
    <div class="battle-telemetry-grid">
      <div class="battle-panel">
        <h3 class="battle-sec-head">单局节奏与耗时分布</h3>
        <div class="battle-timing-bars">
          <div v-for="row in roundHistory" :key="row.index" class="battle-tbar" :class="row.correct ? 'hit' : 'miss'"
            :title="'第' + row.index + '题 ' + (row.elapsedMs / 1000).toFixed(2) + 's'">
            <i :style="{ height: Math.max(14, Math.min(100, (row.elapsedMs / (run.config.timeLimit * 1000)) * 100)) + '%' }"></i>
            <span class="num">{{ row.index }}</span>
          </div>
        </div>
      </div>

      <div class="battle-panel">
        <h3 class="battle-sec-head">声线混淆记录</h3>
        <div v-if="!confusionPairs.length" class="battle-empty">暂无声线混淆记录</div>
        <div v-else class="battle-confusion-list">
          <div v-for="p in confusionPairs" :key="p.actualId + '-' + p.pickedId" class="battle-confusion-row">
            <button type="button" class="battle-link-chip" @click="openEntity('character', p.actualId)">{{ p.actualName }}</button>
            <span>误认为</span>
            <button type="button" class="battle-link-chip" @click="openEntity('character', p.pickedId)">{{ p.pickedName }}</button>
            <strong class="num">{{ p.count }}次</strong>
          </div>
        </div>
      </div>
    </div>

    <!-- Deep Wiki Archive Review List -->
    <div class="battle-panel">
      <h3 class="battle-sec-head">逐题复盘与资料库联动</h3>
      <div class="battle-review-list">
        <div v-for="row in roundHistory" :key="row.index" class="battle-review-row" :class="row.correct ? 'hit' : 'miss'">
          <span class="battle-review-no num">{{ row.index }}</span>
          <div class="battle-review-main">
            <div v-for="ans in row.expected" :key="ans.id" class="battle-review-entity">
              <strong>{{ ans.label }}</strong>
              <template v-if="run.config.mode === 'song' && songInfo(ans.id)">
                <button type="button" class="battle-link-chip" @click="openEntity('song', ans.id)">歌曲详情</button>
                <button v-if="songInfo(ans.id).album_id" type="button" class="battle-link-chip" @click="openEntity('album', songInfo(ans.id).album_id)">收录专辑</button>
                <button v-for="cid in (songInfo(ans.id).character_ids || []).slice(0, 3)" :key="cid" type="button" class="battle-link-chip" @click="openEntity('character', cid)">{{ charName(cid) }}</button>
              </template>
              <template v-else-if="charInfo(ans.id)">
                <button type="button" class="battle-link-chip" @click="openEntity('character', ans.id)">角色档案</button>
              </template>
            </div>
          </div>
          <span class="battle-review-time num">{{ (row.elapsedMs / 1000).toFixed(2) }}s</span>
        </div>
      </div>
    </div>
  </div>
</section>
  `,
};
