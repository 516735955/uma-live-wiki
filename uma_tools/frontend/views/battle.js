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
<section class="bg-root" :class="{ 'is-fullscreen': fullscreen }">
  <canvas ref="ambientEl" class="bg-ambient" aria-hidden="true"></canvas>

  <!-- Minimal top bar: 4 clean tabs + ONE refined fullscreen icon button -->
  <header class="bg-header">
    <nav v-if="screen === 'lobby'" class="bg-nav" aria-label="听音大作战">
      <button type="button" :class="{ active: tab === 'solo' }" @click="tab = 'solo'">单人</button>
      <button type="button" :class="{ active: tab === 'multi' }" @click="tab = 'multi'">联机</button>
      <button type="button" :class="{ active: tab === 'rank' }" @click="tab = 'rank'">排行</button>
      <button type="button" :class="{ active: tab === 'achievements' }" @click="tab = 'achievements'">我的成就</button>
    </nav>
    <div v-else class="bg-backbar">
      <button type="button" class="bg-icon-pill" @click="screen === 'room' ? sendRoomAction('leave') : exitSoloGame()">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg>
        <span>返回</span>
      </button>
      <span class="bg-stage-title">
        {{ screen === 'room' ? ('特雷森冲线赛 ' + (roomState?.code || '')) : screen === 'result' ? '赛后复盘' : (activeMode === 'song' ? '猜歌曲' : activeMode === 'chara-solo' ? '猜角色Solo音轨' : '猜角色语音') }}
      </span>
    </div>

    <button type="button" class="bg-soft-btn" :aria-pressed="sfxMuted" @click="toggleSfx">{{ sfxMuted ? '开启音效' : '静音音效' }}</button>
    <button type="button" class="bg-fs-btn" :title="fullscreen ? '退出全屏' : '全屏模式'" :aria-label="fullscreen ? '退出全屏' : '全屏模式'" @click="toggleFullscreen">
      <svg v-if="!fullscreen" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/></svg>
      <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3"/></svg>
    </button>
  </header>

  <div v-if="toast" class="bg-toast" role="status">{{ toast }}</div>
  <div v-if="errorMsg" class="bg-error" role="alert">
    <span>{{ errorMsg }}</span>
    <button type="button" @click="errorMsg = ''">关闭</button>
  </div>

  <!-- Guest nickname / login modal for multiplayer -->
  <div v-if="nicknamePrompt" class="bg-modal-mask" @click.self="nicknamePrompt = false">
    <div class="bg-modal">
      <h3>进入特雷森冲线赛</h3>
      <input class="bg-input" v-model="nicknameDraft" maxlength="24" placeholder="输入临时训练员昵称" @keyup.enter="confirmNickname">
      <div class="bg-modal-actions">
        <button v-if="userIdentity.accountAvailable" type="button" class="bg-soft-btn" @click="openSiteLogin">登录站内账号</button>
        <button type="button" class="bg-start-btn is-sm" @click="confirmNickname">进入</button>
      </div>
    </div>
  </div>

  <main class="bg-stage">
    <div v-if="loading" class="bg-loading">正在准备舞台</div>

    <!-- ==================== LOBBY ==================== -->
    <template v-else-if="screen === 'lobby'">
      <!-- SOLO -->
      <section v-if="tab === 'solo'" class="bg-lobby">
        <div class="bg-hero-switch" role="tablist">
          <button type="button" :class="{ active: track === 'chara' }" @click="track = 'chara'; soloCfg.play = 'standard'">猜角色</button>
          <button type="button" :class="{ active: track === 'song' }" @click="track = 'song'; soloCfg.play = 'standard'">猜歌曲</button>
        </div>

        <div v-if="track === 'chara'" class="bg-source-switch">
          <button type="button" :class="{ active: charaSource === 'chara-solo' }" @click="charaSource = 'chara-solo'">听Solo音轨</button>
          <button type="button" :class="{ active: charaSource === 'chara-voice' }" @click="charaSource = 'chara-voice'; if (soloCfg.play === 'race') soloCfg.play = 'standard'">听角色语音</button>
        </div>

        <div class="bg-play-row" :class="{ 'is-three': track === 'chara' && charaSource === 'chara-solo' }">
          <button type="button" class="bg-play-btn" :class="{ active: soloCfg.play === 'standard' }" @click="soloCfg.play = 'standard'">常规赛</button>
          <button type="button" class="bg-play-btn" :class="{ active: soloCfg.play === 'challenge' }" @click="soloCfg.play = 'challenge'">挑战赛</button>
          <button v-if="track === 'chara' && charaSource === 'chara-solo'" type="button" class="bg-play-btn" :class="{ active: soloCfg.play === 'race' }" @click="soloCfg.play = 'race'">合唱赛</button>
        </div>

        <div class="bg-opts-bar">
          <div class="bg-opt-group" v-if="soloCfg.play !== 'challenge'">
            <button v-for="n in [10, 30, 50]" :key="n" type="button" :class="{ active: soloCfg.count === n }" @click="soloCfg.count = n">{{ n }}题</button>
          </div>
          <div class="bg-opt-group" v-else>
            <button type="button" :class="{ active: soloCfg.lives === 1 }" @click="soloCfg.lives = 1">1命</button>
            <button type="button" :class="{ active: soloCfg.lives === 3 }" @click="soloCfg.lives = 3">3命</button>
          </div>

          <div class="bg-opt-group">
            <button type="button" :class="{ active: soloCfg.answerMode === 'choice' }" @click="soloCfg.answerMode = 'choice'">四选一</button>
            <button type="button" :class="{ active: soloCfg.answerMode === 'blind' }" @click="soloCfg.answerMode = 'blind'">盲选</button>
          </div>

          <div class="bg-opt-group">
            <button v-for="sec in [10, 5, 2]" :key="sec" type="button" :class="{ active: soloCfg.timeLimit === sec }" @click="soloCfg.timeLimit = sec">{{ sec }}秒</button>
          </div>
        </div>

        <div class="bg-launch">
          <button type="button" class="bg-start-btn" :disabled="busy || activePoolCount === 0" @click="startSoloGame">
            {{ busy ? '正在载入' : activePoolCount === 0 ? '音频同步中' : '开始' }}
          </button>
        </div>
      </section>

      <!-- MULTIPLAYER (特雷森冲线赛 ONLY) -->
      <section v-else-if="tab === 'multi'" class="bg-multi">
        <div class="bg-card">
          <div class="bg-card-head">
            <h2>特雷森冲线赛</h2>
            <div class="bg-opt-group">
              <button type="button" :class="{ active: track === 'chara' && charaSource === 'chara-solo' }" @click="track = 'chara'; charaSource = 'chara-solo'">Solo</button>
              <button type="button" :class="{ active: track === 'chara' && charaSource === 'chara-voice' }" @click="track = 'chara'; charaSource = 'chara-voice'">语音</button>
              <button type="button" :class="{ active: track === 'song' }" @click="track = 'song'">歌曲</button>
            </div>
          </div>

          <div class="bg-opts-bar is-compact">
            <div class="bg-opt-group">
              <button v-for="n in [10, 30]" :key="n" type="button" :class="{ active: roomCreate.count === n }" @click="roomCreate.count = n">{{ n }}题</button>
            </div>
            <div class="bg-opt-group">
              <button type="button" :class="{ active: soloCfg.answerMode === 'choice' }" @click="soloCfg.answerMode = 'choice'">四选一</button>
              <button type="button" :class="{ active: soloCfg.answerMode === 'blind' }" @click="soloCfg.answerMode = 'blind'">盲选</button>
            </div>
            <div class="bg-opt-group">
              <button v-for="sec in [10, 5, 2]" :key="sec" type="button" :class="{ active: soloCfg.timeLimit === sec }" @click="soloCfg.timeLimit = sec">{{ sec }}秒</button>
            </div>
          </div>

          <div class="bg-multi-actions">
            <button type="button" class="bg-start-btn is-sm" @click="createRaceRoom">创建赛局</button>
            <div class="bg-join-inline">
              <input class="bg-input" v-model="roomJoinCode" maxlength="8" placeholder="6位房间码" @keyup.enter="joinRoomByCode()">
              <button type="button" class="bg-soft-btn" @click="joinRoomByCode()">加入</button>
              <button type="button" class="bg-soft-btn" @click="joinRoomByCode(roomJoinCode, true)">观战</button>
            </div>
          </div>
        </div>

        <div class="bg-card">
          <div class="bg-card-head">
            <h3>公开赛局</h3>
            <button type="button" class="bg-soft-btn" @click="loadPublicRooms">刷新</button>
          </div>
          <div v-if="!publicRooms.length" class="bg-empty">暂无公开赛局</div>
          <div v-else class="bg-room-list">
            <div v-for="r in publicRooms" :key="r.code" class="bg-room-row">
              <span class="num bg-room-code">{{ r.code }}</span>
              <span class="bg-room-meta">{{ r.players }}/{{ r.capacity }}人</span>
              <button type="button" class="bg-start-btn is-xs" @click="joinRoomByCode(r.code)">加入</button>
            </div>
          </div>
        </div>
      </section>

      <!-- LEADERBOARD -->
      <section v-else-if="tab === 'rank'" class="bg-card">
        <div class="bg-rank-bar">
          <div class="bg-opt-group">
            <button type="button" :class="{ active: rankQuery.mode === 'chara-solo' }" @click="rankQuery.mode = 'chara-solo'; loadLeaderboard()">Solo</button>
            <button type="button" :class="{ active: rankQuery.mode === 'chara-voice' }" @click="rankQuery.mode = 'chara-voice'; loadLeaderboard()">语音</button>
            <button type="button" :class="{ active: rankQuery.mode === 'song' }" @click="rankQuery.mode = 'song'; loadLeaderboard()">歌曲</button>
          </div>
          <div class="bg-opt-group">
            <button type="button" :class="{ active: rankQuery.play === 'standard' }" @click="rankQuery.play = 'standard'; loadLeaderboard()">常规赛</button>
            <button type="button" :class="{ active: rankQuery.play === 'challenge' }" @click="rankQuery.play = 'challenge'; loadLeaderboard()">挑战赛</button>
            <button type="button" :class="{ active: rankQuery.play === 'race' }" @click="rankQuery.play = 'race'; loadLeaderboard()">冲线赛</button>
          </div>
          <div class="bg-opt-group">
            <button v-for="s in [10, 5, 2]" :key="s" type="button" :class="{ active: rankQuery.timeLimit === s }" @click="rankQuery.timeLimit = s; loadLeaderboard()">{{ s }}秒</button>
            <button type="button" :class="{ active: rankQuery.answerMode === 'choice' }" @click="rankQuery.answerMode = 'choice'; loadLeaderboard()">四选一</button>
            <button type="button" :class="{ active: rankQuery.answerMode === 'blind' }" @click="rankQuery.answerMode = 'blind'; loadLeaderboard()">盲选</button>
          </div>
        </div>
        <div v-if="rankLoading" class="bg-empty">载入中</div>
        <div v-else-if="!rankRows.length" class="bg-empty">暂无上榜记录</div>
        <table v-else class="bg-table">
          <thead><tr><th>名次</th><th>训练员</th><th>得分</th><th>命中</th><th>耗时</th></tr></thead>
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
      </section>

      <!-- MY ACHIEVEMENTS (Frameless 3D Showcase + Clean Badge Wall) -->
      <section v-else-if="tab === 'achievements'" class="bg-ach-page">
        <div class="bg-trophy-hero">
          <div ref="trophyStageEl" class="bg-trophy-canvas"></div>
          <img class="bg-trophy-rank" :src="rankIconFor(highestRankLevel)" :alt="highestRankLevel">
          <button type="button" class="bg-cam-btn" title="导出纪念海报" aria-label="导出纪念海报" @click="exportCurrentTrophy">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M23 19a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4l2-3h6l2 3h4a2 2 0 0 1 2 2z"/><circle cx="12" cy="13" r="4"/></svg>
          </button>
        </div>

        <div class="bg-ach-grid">
          <div v-for="a in achievementList" :key="a.id" class="bg-ach-card" :class="{ unlocked: a.unlocked, fun: a.kind === 'fun' }">
            <div class="bg-ach-top">
              <strong>{{ a.name }}</strong>
              <span class="num">{{ a.progress }}/{{ a.target }}</span>
            </div>
            <p>{{ a.desc }}</p>
            <div class="bg-ach-bar"><i :style="{ width: Math.min(100, (a.progress / a.target) * 100) + '%' }"></i></div>
          </div>
        </div>
      </section>
    </template>

    <!-- ==================== ACTIVE ARENA ==================== -->
    <section v-else-if="screen === 'arena' && run" class="bg-arena">
      <div class="bg-hud">
        <span class="num"><strong>{{ run.played + (phase === 'reveal' ? 0 : 1) }}</strong>{{ run.config.play === 'challenge' ? '题' : '/' + run.config.count }}</span>
        <span v-if="run.livesLeft !== null" class="num">生命<strong>{{ run.livesLeft }}</strong></span>
        <span class="num">得分<strong>{{ run.score }}</strong></span>
        <div class="bg-hud-right">
          <button v-if="run.config.mode === 'chara-solo'" type="button" class="bg-mini-icon" :class="{ active: soloCfg.okeEnabled }" :title="soloCfg.okeEnabled ? '切纯干声' : '开启伴奏'" @click="toggleOkeMix">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>
          </button>
          <button type="button" class="bg-mini-icon" :disabled="audioLoading || replayLoading || phase === 'reveal'" title="重播(R)" @click="replayQuestionAudio">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8m0-5v5h5"/></svg>
          </button>
        </div>
      </div>

      <!-- Frameless Integrated Acoustic Chronograph Centerpiece -->
      <div class="bg-viz-stage">
        <canvas ref="vizCanvasEl" class="bg-viz-canvas"></canvas>
        <div class="bg-viz-core">
          <img v-if="centerVisual.kind === 'cover' && centerVisual.src" :src="centerVisual.src" class="bg-core-cover" :alt="centerVisual.title">
          <img v-else-if="centerVisual.kind === 'avatar' && centerVisual.src" :src="centerVisual.src" class="bg-core-av" :style="{ borderColor: centerVisual.color }" :alt="centerVisual.title">
          <div v-else class="bg-core-timer">
            <strong class="num">{{ audioLoading ? '…' : remainingSec > 0 ? remainingSec.toFixed(2) : '0.00' }}</strong>
            <span>{{ phase === 'listen' ? '聆听' : phase === 'answer' ? '作答' : '' }}</span>
          </div>
        </div>
      </div>

      <!-- Answer Area: 4-choice (with Uma avatars!) or Zero-Hint Pinyin Blind Input -->
      <div v-if="phase !== 'reveal' && run.question" class="bg-answer-wrap">
        <div v-if="run.config.answerMode === 'choice'" class="bg-choices">
          <button v-for="(opt, idx) in run.question.options" :key="opt.id" type="button" class="bg-choice"
            :class="{ selected: selectedIds.includes(opt.id) }" @click="toggleOption(opt.id)">
            <span class="bg-choice-key num">{{ idx + 1 }}</span>
            <img v-if="run.config.mode !== 'song' && charInfo(opt.id)?.av" class="bg-choice-av"
              :src="charInfo(opt.id).av" :style="{ borderColor: charInfo(opt.id).main }" :alt="opt.label">
            <img v-else-if="opt.cover" class="bg-choice-av" :src="opt.cover" alt="">
            <span class="bg-choice-name">{{ opt.label }}<small v-if="opt.album_name"><br>{{ opt.album_name }}</small></span>
            <span v-if="run.config.mode !== 'song' && charInfo(opt.id)?.main" class="bg-choice-bar" :style="{ background: charInfo(opt.id).main }"></span>
          </button>
        </div>

        <div v-else class="bg-blind">
          <div class="bg-blind-field">
            <span v-for="sid in selectedIds" :key="sid" class="bg-blind-chip" @click="toggleOption(sid)">
              <img v-if="charInfo(sid)?.av" :src="charInfo(sid).av" :alt="charName(sid)">
              {{ run.config.mode === 'song' ? (songInfo(sid)?.title || sid) : charName(sid) }} ×
            </span>
            <input ref="blindInputEl" class="bg-blind-input" v-model="blindQuery"
              :placeholder="run.config.mode === 'song' ? '输入曲名或拼音首字母' : '输入马娘中文名、日文名、拼音或声优'"
              autocomplete="off" @keydown="onBlindKeydown">
          </div>
          <div v-if="blindCandidates.length" class="bg-blind-menu">
            <button v-for="(c, i) in blindCandidates" :key="c.id" type="button" class="bg-blind-opt"
              :class="{ focused: i === blindCursor }" @click="pickBlindCandidate(c)">
              <img v-if="c.av" :src="c.av" :style="{ borderColor: c.color || '#3157ed' }" :alt="c.label">
              <strong>{{ c.label }}</strong>
              <span v-if="c.sub">{{ c.sub }}</span>
            </button>
          </div>
        </div>
      </div>

      <!-- Editorial Reveal -->
      <div v-else-if="phase === 'reveal' && lastReveal" class="bg-reveal" :class="lastReveal.correct ? 'hit' : 'miss'">
        <div class="bg-reveal-top">
          <strong>{{ lastReveal.correct ? '答对' : (lastReveal.timedOut ? '超时' : (lastReveal.message || '答错')) }}</strong>
          <span class="num">{{ (lastReveal.elapsedMs / 1000).toFixed(2) }}秒</span>
          <button type="button" class="bg-start-btn is-xs" @click="advanceNextSoloRound">{{ run.status === 'finished' ? '复盘' : '下一题' }}</button>
        </div>

        <div class="bg-reveal-body" v-if="lastReveal.expected?.length">
          <div v-for="ans in lastReveal.expected" :key="ans.id" class="bg-reveal-who">
            <strong>{{ ans.label }}</strong>
            <span v-if="run.config.mode === 'song' && lastReveal.detail?.album_name">{{ lastReveal.detail.album_name }}</span>
            <span v-else-if="run.config.mode === 'chara-solo' && lastReveal.detail?.song_title">{{ lastReveal.detail.song_title }}</span>
            <span v-else-if="run.config.mode === 'chara-voice' && lastReveal.detail?.category">{{ voiceCatLabel(lastReveal.detail.category) }}</span>
          </div>
          <p v-if="run.config.mode === 'song' && lastReveal.detail?.lyric_snippet" class="bg-reveal-lyric">{{ lastReveal.detail.lyric_snippet }}</p>
          <div v-if="run.config.mode === 'chara-voice' && (lastReveal.detail?.japanese || lastReveal.detail?.chinese)" class="bg-reveal-voice">
            <p v-if="lastReveal.detail.japanese">{{ lastReveal.detail.japanese }}</p>
            <p v-if="lastReveal.detail.chinese" class="zh">{{ lastReveal.detail.chinese }}</p>
            <button v-if="lastReveal.detail.replayToken" type="button" class="bg-soft-btn" @click="playCompareToken(lastReveal.detail.replayToken, '原声')">重听原声</button>
          </div>
          <div v-if="run.config.mode === 'chara-solo' && lastReveal.detail?.compareOptions?.length" class="bg-compare">
            <button v-for="c in lastReveal.detail.compareOptions" :key="c.id" type="button" class="bg-soft-btn" @click="playCompareToken(c.audioToken, c.label)">
              <img v-if="charInfo(c.id)?.av" :src="charInfo(c.id).av" :alt="c.label">
              {{ c.label }}
            </button>
          </div>
          <div class="bg-rv-links bg-reveal-links">
            <template v-if="run.config.mode === 'song'">
              <button v-for="ans in lastReveal.expected" :key="'rs-'+ans.id" type="button" class="bg-chip" @click="openEntity('song', ans.id)">歌曲详情</button>
              <button v-if="lastReveal.detail?.album_id" type="button" class="bg-chip" @click="openEntity('album', lastReveal.detail.album_id)">专辑</button>
              <button v-for="ev in (lastReveal.detail?.live_events || []).slice(0, 2)" :key="'re-'+ev.id" type="button" class="bg-chip" @click="openEntity('event', ev.id)">{{ ev.title }}</button>
              <button v-for="cr in uniqueCreators(lastReveal.detail?.creators)" :key="'rc-'+cr.id" type="button" class="bg-chip" @click="openEntity('creator', cr.id)">{{ cr.name }}</button>
              <button v-for="cid in (lastReveal.detail?.character_ids || []).slice(0, 3)" :key="'rch-'+cid" type="button" class="bg-chip" @click="openEntity('character', cid)">
                <img v-if="charInfo(cid)?.av" :src="charInfo(cid).av" :alt="charName(cid)">{{ charName(cid) }}
              </button>
            </template>
            <template v-else>
              <template v-for="ans in lastReveal.detail?.characters" :key="ans.character_id">
                <button type="button" class="bg-chip" @click="openEntity('character', ans.character_id)">
                  <img v-if="ans.av" :src="ans.av" :style="{ borderColor: ans.main }" alt="">{{ ans.label }}档案
                </button>
                <button v-if="ans.voice_actor_id" type="button" class="bg-chip" @click="openEntity('voice', ans.voice_actor_id)">声优{{ ans.voice_actor_name || '' }}</button>
                <button v-if="ans.horse_id" type="button" class="bg-chip" @click="openEntity('horse', ans.horse_id)">{{ ans.label }}原型马</button>
              </template>
              <button v-if="lastReveal.detail?.song_id" type="button" class="bg-chip" @click="openEntity('song', lastReveal.detail.song_id)">{{ lastReveal.detail.song_title || '原曲' }}</button>
            </template>
          </div>
        </div>
      </div>
    </section>

    <!-- ==================== MULTIPLAYER ROOM: 特雷森冲线赛 ==================== -->
    <section v-else-if="screen === 'room' && roomState" class="bg-race-room">
      <div class="bg-card">
        <div class="bg-card-head">
          <span class="num">第{{ roomState.round }}/{{ roomState.roundCount }}题</span>
          <div class="bg-row-gap">
            <button type="button" class="bg-soft-btn" @click="copyRoomInvite">复制邀请</button>
            <button type="button" class="bg-soft-btn" @click="spectatorMuted = !spectatorMuted">{{ spectatorMuted ? '取消静音' : '观战静音' }}</button>
          </div>
        </div>

        <div class="bg-turf">
          <div class="bg-turf-ruler"><span>START</span><span>500m</span><span>FINAL</span><span>GOAL</span></div>
          <div v-for="lane in roomState.lanes.filter(l => l.role === 'player')" :key="lane.id" class="bg-turf-lane" :class="{ spurt: lane.spurt }">
            <div class="bg-turf-gate num">{{ lane.place }}着</div>
            <div class="bg-turf-track">
              <div class="bg-turf-bar" :style="{ width: Math.min(100, (lane.meters / Math.max(240, roomState.roundCount * 175)) * 100) + '%' }">
                <span class="bg-turf-runner">
                  <img v-if="lane.avatarUrl" :src="lane.avatarUrl" :alt="lane.name">
                  <b>{{ lane.name }}</b>
                </span>
              </div>
            </div>
            <div class="bg-turf-stat num">
              <strong>{{ Math.round(lane.meters) }}m</strong>
              <span v-if="lane.behindLengths > 0">-{{ lane.behindLengths.toFixed(1) }}马身</span>
              <em v-if="lane.spurt">末脚</em>
            </div>
          </div>
        </div>

        <div v-if="roomState.status === 'waiting'" class="bg-launch">
          <button v-if="roomState.hostId !== roomState.clientId" type="button" class="bg-start-btn is-sm" @click="sendRoomAction('ready', { ready: true })">准备</button>
          <button v-if="roomState.hostId === roomState.clientId" type="button" class="bg-start-btn is-sm" @click="sendRoomAction('start')">出闸开跑</button>
        </div>

        <div v-else-if="roomState.status === 'running' && roomState.question" class="bg-choices">
          <button v-for="(opt, idx) in roomState.question.options" :key="opt.id" type="button" class="bg-choice"
            @click="sendRoomAction('answer', { questionId: roomState.question.questionId, roundNonce: roomState.question.roundNonce, answers: [opt.id] })">
            <span class="bg-choice-key num">{{ idx + 1 }}</span>
            <img v-if="roomState.config.mode !== 'song' && charInfo(opt.id)?.av" class="bg-choice-av" :src="charInfo(opt.id).av" :style="{ borderColor: charInfo(opt.id).main }" :alt="opt.label">
            <img v-else-if="opt.cover" class="bg-choice-av" :src="opt.cover" alt="">
            <span class="bg-choice-name">{{ opt.label }}<small v-if="opt.album_name"><br>{{ opt.album_name }}</small></span>
          </button>
        </div>
      </div>
    </section>

    <!-- ==================== RESULTS & DEEP WIKI LINKS ==================== -->
    <section v-else-if="screen === 'result' && resultSummary" class="bg-results">
      <div class="bg-card bg-res-hero">
        <div class="bg-rank-wrap">
          <img class="bg-rank-img" :src="resultSummary.rankIconUrl" :alt="resultSummary.ratingLevel">
          <span class="num bg-rank-idx">评定{{ resultSummary.ratingIndex }}</span>
          <button type="button" class="bg-formula-i" aria-label="评级公式" @click="showFormula = !showFormula">i</button>
        </div>
        <div class="bg-res-stats">
          <div><span>得分</span><strong class="num">{{ resultSummary.score }}</strong></div>
          <div><span>命中</span><strong class="num">{{ resultSummary.correct }}/{{ resultSummary.played }}</strong></div>
          <div><span>均耗时</span><strong class="num">{{ resultSummary.averageMs ? (resultSummary.averageMs / 1000).toFixed(2) + 's' : '--' }}</strong></div>
          <div><span>最高连击</span><strong class="num">{{ resultSummary.bestStreak }}</strong></div>
        </div>
        <div class="bg-res-actions">
          <button type="button" class="bg-start-btn is-sm" @click="startSoloGame">再来一局</button>
          <button type="button" class="bg-soft-btn" @click="exportCurrentResult">导出成绩单</button>
          <button type="button" class="bg-soft-btn" @click="copyResultText">复制战绩</button>
        </div>
      </div>

      <div v-if="showFormula" class="bg-card bg-formula-card">
        准确率分{{ resultSummary.rated.points.accuracy }}/500 + 速度分{{ resultSummary.rated.points.speed }}/300 + 难度加成{{ resultSummary.rated.points.difficulty }}/200 = {{ resultSummary.ratingIndex }}
      </div>

      <div class="bg-res-viz-grid">
        <div class="bg-card">
          <h3>耗时分布</h3>
          <div class="bg-bars">
            <div v-for="row in roundHistory" :key="row.index" class="bg-bar" :class="row.correct ? 'hit' : 'miss'" :title="(row.elapsedMs / 1000).toFixed(2) + 's'">
              <i :style="{ height: Math.max(14, Math.min(100, (row.elapsedMs / (run.config.timeLimit * 1000)) * 100)) + '%' }"></i>
              <span class="num">{{ row.index }}</span>
            </div>
          </div>
        </div>

        <div class="bg-card">
          <h3>声线混淆</h3>
          <div v-if="!confusionPairs.length" class="bg-empty">暂无混淆记录</div>
          <div v-else class="bg-conf-list">
            <div v-for="p in confusionPairs" :key="p.actualId + p.pickedId" class="bg-conf-row">
              <button type="button" class="bg-chip" @click="openEntity('character', p.actualId)">
                <img v-if="p.actualAv" :src="p.actualAv" :alt="p.actualName">{{ p.actualName }}
              </button>
              <span class="bg-conf-sep">→</span>
              <button type="button" class="bg-chip" @click="openEntity('character', p.pickedId)">
                <img v-if="p.pickedAv" :src="p.pickedAv" :alt="p.pickedName">{{ p.pickedName }}
              </button>
              <strong class="num">{{ p.count }}次</strong>
            </div>
          </div>
        </div>
      </div>

      <div class="bg-card">
        <h3>复盘与资料库</h3>
        <div class="bg-review-list">
          <div v-for="row in roundHistory" :key="row.index" class="bg-review-item" :class="row.correct ? 'hit' : 'miss'">
            <span class="num bg-rv-idx">{{ row.index }}</span>
            <div class="bg-rv-body">
              <div v-for="ans in row.expected" :key="ans.id" class="bg-rv-head">
                <strong>{{ ans.label }}</strong>
                <span class="num bg-rv-time">{{ (row.elapsedMs / 1000).toFixed(2) }}s</span>
              </div>
              <p v-if="row.detail?.lyric_snippet" class="bg-rv-sub">{{ row.detail.lyric_snippet }}</p>
              <p v-else-if="row.detail?.chinese" class="bg-rv-sub">{{ row.detail.chinese }}</p>
              <div class="bg-rv-links">
                <template v-if="run.config.mode === 'song'">
                  <button v-for="ans in row.expected" :key="'s-'+ans.id" type="button" class="bg-chip" @click="openEntity('song', ans.id)">歌曲</button>
                  <button v-if="row.detail?.album_id" type="button" class="bg-chip" @click="openEntity('album', row.detail.album_id)">专辑</button>
                  <button v-for="ev in (row.detail?.live_events || []).slice(0, 2)" :key="'e-'+ev.id" type="button" class="bg-chip" @click="openEntity('event', ev.id)">{{ ev.title }}</button>
                  <button v-for="cr in uniqueCreators(row.detail?.creators)" :key="'c-'+cr.id" type="button" class="bg-chip" @click="openEntity('creator', cr.id)">{{ cr.name }}</button>
                  <button v-for="cid in (row.detail?.character_ids || []).slice(0, 3)" :key="'ch-'+cid" type="button" class="bg-chip" @click="openEntity('character', cid)">
                    <img v-if="charInfo(cid)?.av" :src="charInfo(cid).av" :alt="charName(cid)">{{ charName(cid) }}
                  </button>
                </template>
                <template v-else>
                  <button v-for="ans in row.expected" :key="'ch-'+ans.id" type="button" class="bg-chip" @click="openEntity('character', ans.id)">
                    <img v-if="charInfo(ans.id)?.av" :src="charInfo(ans.id).av" :alt="ans.label">{{ row.expected.length > 1 ? ans.label + '档案' : '角色档案' }}
                  </button>
                  <button v-if="row.detail?.voice_actor_id" type="button" class="bg-chip" @click="openEntity('voice', row.detail.voice_actor_id)">声优{{ row.detail.voice_actor_name || '' }}</button>
                  <button v-if="row.detail?.horse_id" type="button" class="bg-chip" @click="openEntity('horse', row.detail.horse_id)">原型马</button>
                  <button v-if="row.detail?.song_id" type="button" class="bg-chip" @click="openEntity('song', row.detail.song_id)">{{ row.detail.song_title || '原曲' }}</button>
                </template>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  </main>

  <!-- Fixed Bottom-Right Frameless Transparent 3D Q-Version Pet (Desktop) / Compact Arena Companion (Mobile) -->
  <div v-show="tab !== 'achievements' || screen !== 'lobby'" ref="petStageEl" class="bg-pet" :class="{ 'is-arena': screen === 'arena' }" aria-hidden="true"></div>
</section>
  `,
};
