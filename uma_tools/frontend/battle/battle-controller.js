import { BattleApiClient } from '/uma_tools/frontend/battle/api-client.js';
import { BattleAudioEngine } from '/uma_tools/frontend/battle/audio-engine.js';
import { BattleIdentityAdapter } from '/uma_tools/frontend/battle/identity-adapter.js';
import {
  rateListening,
  evaluateAchievements,
  recordListeningRound,
  recordListeningRun,
  recordVoiceConfusion,
} from '/uma_tools/frontend/battle/rating-and-achievements.js';
import { BattleStage3D, EXPRESSIONS } from '/uma_tools/frontend/battle/stage-3d.js';
import { BattleVisualizer } from '/uma_tools/frontend/battle/visualizer.js';
import { exportResultPoster, exportTrophyPoster, formatShareText } from '/uma_tools/frontend/battle/poster-export.js';

const { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } = Vue;

const SERIES_LABELS = {
  'winning-live': 'WINNING LIVE',
  'starting-gate': 'STARTING GATE',
  'animation-derby': 'ANIMATION DERBY',
  other: '其他发行',
};
const TIER_LABELS = { ensemble: '大合唱', unit: '小队曲', solo: '个人曲', other: '其他' };
const VOICE_CATS = [
  { key: 'home', label: '主页' },
  { key: 'training', label: '训练' },
  { key: 'race', label: '比赛' },
  { key: 'other', label: '抽卡标题' },
  { key: 'outgame', label: '日常' },
  { key: 'team', label: '队伍' },
  { key: 'live', label: '演唱会' },
  { key: 'story', label: '剧情' },
];

export function useBattleController(root) {
  const api = new BattleApiClient();
  const audio = new BattleAudioEngine();
  const identity = new BattleIdentityAdapter();

  const tab = ref('solo'); // 'solo' | 'multi' | 'rank' | 'achievements'
  const screen = ref('lobby'); // 'lobby' | 'arena' | 'result' | 'room'
  const track = ref('song'); // 'chara' | 'song'
  const charaSource = ref('chara-solo'); // 'chara-solo' | 'chara-voice'
  const fullscreen = ref(false);
  const darkMode = ref(document.body.classList.contains('ui-theme-dark'));
  const show3d = ref(true);
  const mobileFilterOpen = ref(false);
  const showFormula = ref(false);
  const showMascotPicker = ref(false);
  const toast = ref('');
  const loading = ref(true);
  const busy = ref(false);
  const errorMsg = ref('');

  const bootstrap = ref(null);
  const songMetaMap = reactive(new Map());
  const charMetaMap = reactive(new Map());
  const modelCatalog = ref([]);
  const sampleAnims = ref([]);
  const jukeboxUrl = ref('');

  const profile = ref(identity.load());
  const soloCfg = reactive({
    play: 'standard', // 'standard' | 'challenge' | 'race'(chorus)
    count: 10,
    lives: 1,
    answerMode: 'choice', // 'choice' | 'blind'
    timeLimit: 10,
    segment: 'intro', // 'intro' | 'random'
    okeEnabled: false,
    okeVolume: 0.65,
    series: '',
    tier: '',
    voiceCategory: '',
  });

  // Active solo run
  const run = ref(null);
  const phase = ref('idle'); // 'idle' | 'listen' | 'answer' | 'reveal'
  const selectedIds = ref([]);
  const blindQuery = ref('');
  const roundHistory = ref([]);
  const lastReveal = ref(null);
  const remainingSec = ref(0);
  const audioLoading = ref(false);
  let phaseTimer = 0;
  let revealTimer = 0;
  let roundStartedAt = 0;
  let activeAudioUrls = [];
  let activeOkeUrl = '';

  // Multiplayer
  const publicRooms = ref([]);
  const roomJoinCode = ref('');
  const roomState = ref(null);
  const spectatorMuted = ref(false);
  const roomCreate = reactive({
    kind: 'race',
    capacity: 6,
    aiFill: true,
    listed: true,
  });
  const nicknameDraft = ref(profile.value.nickname || '');
  const nicknamePrompt = ref(false);
  let pendingRoomAction = null;
  let unsubscribeRoom = null;

  // Leaderboard
  const rankQuery = reactive({ mode: 'song', play: 'standard', timeLimit: 10, answerMode: 'choice' });
  const rankRows = ref([]);
  const rankLoading = ref(false);

  // Achievements & 3D Trophy Room
  const trophyFormation = ref('podium');
  const trophyFrozen = ref(false);
  const trophySlots = ref([]); // [{ id, characterId, label, modelUrl, expression, animUrl }]

  // DOM refs
  const lobbyStageEl = ref(null);
  const arenaStageEl = ref(null);
  const trophyStageEl = ref(null);
  const vizCanvasEl = ref(null);
  let lobbyStage = null;
  let arenaStage = null;
  let trophyStage = null;
  let visualizer = null;

  const activeMode = computed(() => (track.value === 'song' ? 'song' : charaSource.value));
  const poolStats = computed(() => bootstrap.value?.pools || {});
  const activePoolCount = computed(() => {
    const p = poolStats.value[activeMode.value];
    return typeof p === 'number' ? p : (p?.recordings ?? p?.count ?? p?.total ?? 0);
  });
  const achievementList = computed(() => evaluateAchievements(profile.value.stats, profile.value.achievements));
  const unlockedAchievements = computed(() => achievementList.value.filter(a => a.unlocked));

  const confusionPairs = computed(() => {
    const rows = [];
    const map = profile.value.confusion || {};
    for (const [actualId, targets] of Object.entries(map)) {
      for (const [pickedId, count] of Object.entries(targets || {})) {
        if (count > 0) {
          rows.push({
            actualId,
            pickedId,
            actualName: charName(actualId),
            pickedName: charName(pickedId),
            count,
          });
        }
      }
    }
    return rows.sort((a, b) => b.count - a.count).slice(0, 8);
  });

  const blindCandidates = computed(() => {
    const q = blindQuery.value.trim().toLowerCase();
    if (!q) return [];
    if (activeMode.value === 'song') {
      const out = [];
      for (const s of songMetaMap.values()) {
        const hay = [s.title, ...(s.aliases || [])].join(' ').toLowerCase();
        if (hay.includes(q)) out.push({ id: s.id, label: s.title, sub: s.album_name || '' });
        if (out.length >= 8) break;
      }
      return out;
    }
    const out = [];
    for (const c of charMetaMap.values()) {
      const hay = [c.zh, c.ja, c.en, c.id, c.cv_zh, c.cv].filter(Boolean).join(' ').toLowerCase();
      if (hay.includes(q)) out.push({ id: c.id, label: c.zh || c.ja || c.id, sub: c.cv_zh || '', av: c.av, color: c.main });
      if (out.length >= 8) break;
    }
    return out;
  });

  const resultSummary = computed(() => {
    if (!run.value) return null;
    const cfg = run.value.config;
    const rated = rateListening({
      correct: run.value.correct,
      played: run.value.played,
      elapsedMs: run.value.elapsedMs,
      correctElapsedMs: run.value.correctElapsedMs,
      timeLimit: cfg.timeLimit,
      answerMode: cfg.answerMode,
      mode: cfg.mode,
      play: cfg.play,
    });
    const modeLabel = { song: '猜歌曲', 'chara-solo': '猜角色Solo音轨', 'chara-voice': '猜角色语音' }[cfg.mode] || '听音大作战';
    const playLabel = { standard: `常规赛${cfg.count}题`, challenge: `挑战赛${cfg.lives}命`, race: '合唱赛' }[cfg.play] || '';
    const bestStreak = roundHistory.value.reduce((acc, row) => {
      const cur = row.correct ? acc.cur + 1 : 0;
      return { cur, max: Math.max(acc.max, cur) };
    }, { cur: 0, max: 0 }).max;
    return {
      title: `${modeLabel}${playLabel}`,
      nickname: profile.value.nickname || '训练员',
      dateText: new Date().toLocaleDateString('zh-CN'),
      score: run.value.score,
      correct: run.value.correct,
      played: run.value.played,
      accuracy: rated.accuracy,
      averageMs: rated.averageMs,
      bestStreak,
      ratingLevel: rated.level,
      ratingIndex: rated.index,
      rated,
      rounds: roundHistory.value,
    };
  });

  function showToast(msg) {
    toast.value = msg;
    setTimeout(() => { if (toast.value === msg) toast.value = ''; }, 2500);
  }

  function charInfo(id) { return charMetaMap.get(id) || null; }
  function charName(id) { return charMetaMap.get(id)?.zh || charMetaMap.get(id)?.ja || id; }
  function songInfo(id) { return songMetaMap.get(id) || null; }

  function toggleFullscreen() {
    fullscreen.value = !fullscreen.value;
    document.body.classList.toggle('battle-fullscreen', fullscreen.value);
    if (fullscreen.value && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else if (!fullscreen.value && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  }

  function toggleTheme() {
    darkMode.value = !darkMode.value;
    document.body.classList.toggle('ui-theme-dark', darkMode.value);
    if (darkMode.value) document.body.setAttribute('data-theme', 'night');
    else document.body.removeAttribute('data-theme');
  }

  function modelUrlFor(characterId) {
    const m = modelCatalog.value.find(item => item.characterId === characterId) || modelCatalog.value[0];
    return m ? api.url('model', { id: m.id }) : '';
  }

  function mascotSpec() {
    const savedId = profile.value.stageModel;
    const item = modelCatalog.value.find(m => m.id === savedId || m.characterId === savedId) || modelCatalog.value[0];
    if (!item) return null;
    return {
      id: item.id,
      characterId: item.characterId,
      label: item.label,
      modelUrl: api.url('model', { id: item.id }),
      animUrl: sampleAnims.value[0] || '',
      expression: 'normal',
    };
  }

  function selectMascot(item) {
    const stats = { ...(profile.value.stats || {}), modelSelections: (profile.value.stats?.modelSelections || 0) + 1 };
    profile.value = identity.save({ stageModel: item.id, stats });
    showMascotPicker.value = false;
    mountLobbyStage();
    showToast(`看板小人已切换为${item.label}`);
  }

  async function loadMetadata() {
    loading.value = true;
    errorMsg.value = '';
    try {
      const boot = await api.bootstrap();
      bootstrap.value = boot;
      modelCatalog.value = (boot.models || []).map(m => ({ ...m }));
      jukeboxUrl.value = boot.jukebox || '';
      sampleAnims.value = boot.animations || [];
      for (const s of (boot.pools?.song?.answers || [])) {
        songMetaMap.set(s.id, { id: s.id, title: s.label, aliases: [s.label] });
      }
      if (!window.CHAR_INDEX && root?.loadDataScript) {
        await root.loadDataScript('/data/character_index_data.js', 'CHAR_INDEX').catch(() => {});
      }
      for (const c of (window.CHAR_INDEX || [])) charMetaMap.set(c.id, c);

      if (!trophySlots.value.length && modelCatalog.value.length) {
        trophySlots.value = modelCatalog.value.slice(0, Math.min(3, modelCatalog.value.length)).map((m, idx) => ({
          id: m.id,
          characterId: m.characterId,
          label: m.label,
          modelUrl: api.url('model', { id: m.id }),
          expression: EXPRESSIONS[idx % EXPRESSIONS.length].id,
          animUrl: sampleAnims.value[idx % Math.max(1, sampleAnims.value.length)] || '',
        }));
      }
      // Handle URL query deep links
      const params = new URLSearchParams(location.search);
      if (params.get('tab') === 'rank') { tab.value = 'rank'; loadLeaderboard(); }
      else if (params.get('tab') === 'achievements') { tab.value = 'achievements'; nextTick(mountTrophyStage); }
      else if (params.get('room')) { tab.value = 'multi'; roomJoinCode.value = params.get('room'); joinRoomByCode(params.get('room')); }
    } catch (e) {
      errorMsg.value = e.message || '听音大作战资料加载失败';
    } finally {
      loading.value = false;
      nextTick(mountLobbyStage);
    }
  }

  async function mountLobbyStage() {
    if (!show3d.value || screen.value !== 'lobby' || tab.value !== 'solo' || !lobbyStageEl.value) return;
    if (lobbyStage && lobbyStage.container !== lobbyStageEl.value) {
      lobbyStage.dispose();
      lobbyStage = null;
    }
    if (!lobbyStage) {
      lobbyStage = new BattleStage3D(lobbyStageEl.value, {
        mode: 'arena',
        onTap: () => lobbyStage?.setMood('happy', sampleAnims.value[1] || sampleAnims.value[0]),
      });
      if (jukeboxUrl.value) lobbyStage.loadJukebox(jukeboxUrl.value);
    }
    const spec = mascotSpec();
    if (spec) await lobbyStage.setActors([spec], 'podium');
  }

  async function mountArenaStage() {
    if (!show3d.value || !arenaStageEl.value) return;
    if (arenaStage && arenaStage.container !== arenaStageEl.value) {
      arenaStage.dispose();
      arenaStage = null;
    }
    if (!arenaStage) {
      arenaStage = new BattleStage3D(arenaStageEl.value, { mode: 'arena' });
      if (jukeboxUrl.value) arenaStage.loadJukebox(jukeboxUrl.value);
    }
    const spec = mascotSpec();
    if (spec) await arenaStage.setActors([spec], 'podium');
    arenaStage.setSongProp(activeMode.value === 'song', '', false);
  }

  async function mountTrophyStage() {
    if (!show3d.value || !trophyStageEl.value) return;
    if (trophyStage && trophyStage.container !== trophyStageEl.value) {
      trophyStage.dispose();
      trophyStage = null;
    }
    if (!trophyStage) trophyStage = new BattleStage3D(trophyStageEl.value, { mode: 'trophy' });
    await trophyStage.setActors(trophySlots.value, trophyFormation.value);
  }

  function mountVisualizer() {
    if (!vizCanvasEl.value) return;
    visualizer?.dispose();
    visualizer = new BattleVisualizer(vizCanvasEl.value, audio, {
      onEnergy: e => arenaStage?.setEnergy(e),
    });
    const mode = activeMode.value === 'chara-solo' ? 'dual' : activeMode.value === 'chara-voice' ? 'envelope' : 'radial';
    visualizer.setMode(mode);
  }

  function disposeStages() {
    lobbyStage?.dispose(); lobbyStage = null;
    arenaStage?.dispose(); arenaStage = null;
    trophyStage?.dispose(); trophyStage = null;
    visualizer?.dispose(); visualizer = null;
  }

  // ---- Solo Gameplay ----
  function buildSoloFilters() {
    const f = {};
    if (activeMode.value === 'song') {
      if (soloCfg.series) f.release_series = soloCfg.series;
      if (soloCfg.tier) f.tier = soloCfg.tier;
    } else if (activeMode.value === 'chara-voice' && soloCfg.voiceCategory) {
      f.category = soloCfg.voiceCategory;
    }
    return f;
  }

  async function startSoloGame() {
    if (busy.value) return;
    busy.value = true;
    errorMsg.value = '';
    try {
      const payload = {
        mode: activeMode.value,
        play: soloCfg.play,
        count: soloCfg.count,
        lives: soloCfg.lives,
        answerMode: soloCfg.answerMode,
        timeLimit: soloCfg.timeLimit,
        segment: soloCfg.segment,
        filters: buildSoloFilters(),
        nickname: profile.value.nickname || '训练员',
      };
      const data = await api.startSolo(payload);
      run.value = data;
      roundHistory.value = [];
      lastReveal.value = null;
      screen.value = 'arena';
      await nextTick();
      await mountArenaStage();
      mountVisualizer();
      await playCurrentQuestion(data.question, data.config);
    } catch (e) {
      errorMsg.value = e.message || '无法开始对局';
    } finally {
      busy.value = false;
    }
  }

  async function playCurrentQuestion(question, config) {
    if (!question) return;
    clearTimers();
    selectedIds.value = [];
    blindQuery.value = '';
    lastReveal.value = null;
    phase.value = 'listen';
    audioLoading.value = true;
    visualizer?.resetEnvelope();
    arenaStage?.setSongProp(config.mode === 'song', '', false);
    arenaStage?.setMood('think');

    const tokens = question.audioTokens?.length ? question.audioTokens : [question.audioToken];
    activeAudioUrls = tokens.filter(Boolean).map(tok => api.audioUrl(tok));
    activeOkeUrl = question.okeToken ? api.audioUrl(question.okeToken) : '';
    audio.setOkeVolume(config.mode === 'chara-solo' && soloCfg.okeEnabled ? soloCfg.okeVolume : 0);

    try {
      await audio.play({
        tracks: activeAudioUrls,
        oke: activeOkeUrl || undefined,
        seconds: config.timeLimit,
        segment: config.segment,
      });
    } catch (e) {
      errorMsg.value = e.message || '音频加载失败，可点击重播';
    } finally {
      audioLoading.value = false;
    }

    roundStartedAt = performance.now();
    const totalMs = config.timeLimit * 1000;
    const answerWindowMs = config.timeLimit === 10 ? 10000 : (config.timeLimit * 1000 + 12000);
    visualizer?.updateState({ active: true, phase: 'listen', okeVolume: audio.okeVolume });

    phaseTimer = window.setInterval(() => {
      const elapsed = performance.now() - roundStartedAt;
      const inListen = elapsed < totalMs;
      if (!inListen && phase.value === 'listen') {
        phase.value = 'answer';
        audio.stop();
      }
      const rem = Math.max(0, (answerWindowMs - elapsed) / 1000);
      remainingSec.value = rem;
      visualizer?.updateState({
        active: inListen,
        phase: inListen ? 'listen' : 'answer',
        listenProgress: Math.min(1, elapsed / totalMs),
        answerProgress: inListen ? 0 : Math.min(1, (elapsed - totalMs) / Math.max(1, answerWindowMs - totalMs)),
        remainingSec: rem,
        okeVolume: audio.okeVolume,
      });
      if (elapsed >= answerWindowMs) {
        clearInterval(phaseTimer);
        submitSoloAnswer([]);
      }
    }, 50);
  }

  async function replayQuestionAudio() {
    if (!run.value?.question || audioLoading.value) return;
    try {
      const q = run.value.question;
      const res = await api.renewAudio({ runId: run.value.runId, questionId: q.questionId, roundNonce: q.roundNonce, track: 0 });
      const urls = [api.audioUrl(res.audioToken)];
      await audio.play({ tracks: urls, seconds: run.value.config.timeLimit, segment: run.value.config.segment });
      visualizer?.updateState({ active: true });
    } catch (e) {
      showToast(e.message || '无法重播');
    }
  }

  function toggleOption(optionId) {
    if (!['listen', 'answer'].includes(phase.value)) return;
    const need = run.value?.question?.answerCount || 1;
    if (need === 1) {
      selectedIds.value = [optionId];
      submitSoloAnswer([optionId]);
      return;
    }
    const idx = selectedIds.value.indexOf(optionId);
    if (idx >= 0) selectedIds.value.splice(idx, 1);
    else if (selectedIds.value.length < need) selectedIds.value.push(optionId);
    if (selectedIds.value.length === need) submitSoloAnswer([...selectedIds.value]);
  }

  function pickBlindCandidate(cand) {
    toggleOption(cand.id);
    blindQuery.value = '';
  }

  async function submitSoloAnswer(answers) {
    if (!run.value || phase.value === 'reveal' || busy.value) return;
    clearTimers();
    audio.stop();
    busy.value = true;
    const prevQuestion = run.value.question;
    try {
      const data = await api.answerSolo({
        runId: run.value.runId,
        questionId: prevQuestion.questionId,
        roundNonce: prevQuestion.roundNonce,
        answers,
      });
      const res = data.lastResult;
      run.value = data;
      lastReveal.value = res;
      phase.value = 'reveal';
      visualizer?.updateState({ active: false, phase: 'reveal', remainingSec: 0 });

      roundHistory.value.push({
        index: roundHistory.value.length + 1,
        questionId: res.questionId,
        correct: Boolean(res.correct),
        elapsedMs: res.elapsedMs || 0,
        expected: res.expected || [],
        answers: res.answers || [],
        detail: res.detail || null,
        rejection: res.rejection || null,
      });

      // Cache enriched song detail for cover/review links
      if (data.config.mode === 'song' && res.expected?.[0] && res.detail) {
        const cur = songMetaMap.get(res.expected[0].id) || { id: res.expected[0].id, title: res.expected[0].label };
        songMetaMap.set(res.expected[0].id, { ...cur, ...res.detail });
      }

      // Update local stats, confusion & collection
      let nextStats = recordListeningRound(profile.value.stats, res, data.config);
      let updatedProfile = { ...profile.value, stats: nextStats };
      if (res.correct && res.expected?.length) {
        const col = new Set(updatedProfile.stats.collected || []);
        for (const item of res.expected) col.add(item.id);
        updatedProfile.stats.collected = [...col];
      }
      updatedProfile = recordVoiceConfusion(updatedProfile, res, { mode: data.config.mode });
      profile.value = identity.save(updatedProfile);

      // 3D Stage reaction & reveal
      if (data.config.mode === 'song' && res.expected?.[0]) {
        const meta = songInfo(res.expected[0].id);
        arenaStage?.setSongProp(true, meta?.cover || '', true);
      } else if (res.expected?.length) {
        const specs = res.expected.map((e, i) => ({
          id: e.id,
          modelUrl: modelUrlFor(e.id),
          expression: res.correct ? 'starry' : 'dizzy',
          animUrl: sampleAnims.value[(res.correct ? 1 : 2) % Math.max(1, sampleAnims.value.length)] || '',
        })).filter(s => s.modelUrl);
        if (specs.length) arenaStage?.setActors(specs, 'line');
      }
      arenaStage?.setMood(res.correct ? 'starry' : 'dizzy');

      if (data.status === 'finished') {
        revealTimer = window.setTimeout(() => finalizeSoloRun(), 2200);
      } else {
        revealTimer = window.setTimeout(() => advanceNextSoloRound(), 3200);
      }
    } catch (e) {
      errorMsg.value = e.message || '提交失败';
    } finally {
      busy.value = false;
    }
  }

  function advanceNextSoloRound() {
    clearTimeout(revealTimer);
    if (!run.value) return;
    if (run.value.status === 'finished') return finalizeSoloRun();
    playCurrentQuestion(run.value.question, run.value.config);
  }

  async function finalizeSoloRun() {
    clearTimers();
    audio.stop();
    if (!run.value) return;
    try {
      const done = await api.finishSolo({ runId: run.value.runId });
      run.value = done;
      const nextStats = recordListeningRun(profile.value.stats, done);
      const evals = evaluateAchievements(nextStats, profile.value.achievements);
      const achMap = Object.fromEntries(evals.map(a => [a.id, { progress: a.progress, unlocked: a.unlocked }]));
      profile.value = identity.save({ stats: nextStats, achievements: achMap });
      screen.value = 'result';
    } catch (e) {
      errorMsg.value = e.message || '结算失败';
      screen.value = 'result';
    }
  }

  async function exitSoloGame() {
    clearTimers();
    audio.stop();
    if (run.value && run.value.status === 'running') {
      await api.finishSolo({ runId: run.value.runId, abandon: true }).catch(() => {});
    }
    run.value = null;
    screen.value = 'lobby';
    nextTick(mountLobbyStage);
  }

  async function playCompareToken(audioToken, label) {
    if (!audioToken) return;
    try {
      await audio.play({ tracks: [api.audioUrl(audioToken)], seconds: 6, segment: 'random' });
      showToast(`正在对比试听${label || ''}`);
    } catch { showToast('试听加载失败'); }
  }

  function updateTrophyActorExpr(slotId, exprId) {
    const slot = trophySlots.value.find(s => s.id === slotId);
    if (!slot) return;
    slot.expression = exprId;
    trophyStage?.setActorExpression(slotId, exprId);
  }

  function updateTrophyActorAnim(slotId, animUrl) {
    const slot = trophySlots.value.find(s => s.id === slotId);
    if (!slot) return;
    slot.animUrl = animUrl;
    trophyStage?.setActorAnimation(slotId, animUrl);
  }

  function animLabel(url, index) {
    const m = String(url || '').match(/([^/]+)\.umac$/);
    return m ? `动作${index + 1}` : `动作${index + 1}`;
  }

  function setOkeMix(val) {
    soloCfg.okeVolume = Number(val);
    audio.setOkeVolume(soloCfg.okeEnabled ? soloCfg.okeVolume : 0);
  }

  function queueMistakesToPlayer() {
    const wrongSongIds = roundHistory.value
      .filter(r => !r.correct && r.expected?.[0])
      .map(r => r.expected[0].id);
    if (!wrongSongIds.length) return showToast('本局没有错题');
    let added = 0;
    for (const id of wrongSongIds) {
      const s = songInfo(id);
      if (s && root?.addSongTrack) {
        root.addSongTrack(s, { id: s.id, title: s.title }, { audio_url: s.audio_url, cover: s.cover, album_name: s.album_name, album_id: s.album_id });
        added++;
      }
    }
    showToast(added ? `已将${added}首错题加入底部播放器队列` : '暂无可加入播放队列的曲目');
  }

  function openEntity(kind, id) {
    if (!id || !root?.navNavigate || !root?.routes) return;
    if (fullscreen.value) toggleFullscreen();
    const map = {
      song: () => root.routes.songs(id),
      album: () => root.routes.albums(id),
      character: () => root.routes.characters(id),
      voice: () => root.routes.voiceActors(id),
    };
    const path = map[kind]?.();
    if (path) root.navNavigate(path);
  }

  // ---- Multiplayer (特雷森模拟赛) ----
  async function loadPublicRooms() {
    try {
      const data = await api.listRooms();
      publicRooms.value = data.rooms || [];
    } catch { publicRooms.value = []; }
  }

  function ensureNicknameThen(fn) {
    if (profile.value.nickname) return fn();
    pendingRoomAction = fn;
    nicknamePrompt.value = true;
  }

  function confirmNickname() {
    const saved = identity.setNickname(nicknameDraft.value || '训练员');
    profile.value = identity.load();
    nicknamePrompt.value = false;
    if (saved && pendingRoomAction) {
      const fn = pendingRoomAction;
      pendingRoomAction = null;
      fn();
    }
  }

  function attachRoom(room) {
    roomState.value = room;
    screen.value = 'room';
    unsubscribeRoom?.();
    unsubscribeRoom = api.subscribeRoom({
      room: room.code,
      clientId: room.clientId,
      onState: next => {
        const prevRound = roomState.value?.round;
        roomState.value = next;
        if (next.status === 'running' && next.question && next.round !== prevRound && !spectatorMuted.value) {
          const toks = next.question.audioTokens || [next.question.audioToken];
          audio.play({
            tracks: toks.filter(Boolean).map(t => api.audioUrl(t)),
            seconds: next.config.timeLimit,
            segment: next.config.segment,
          }).catch(() => {});
        }
      },
      onRemoved: () => {
        roomState.value = null;
        screen.value = 'lobby';
        showToast('已离开房间');
      },
    });
  }

  function createMultiRoom() {
    ensureNicknameThen(async () => {
      try {
        const data = await api.createRoom({
          kind: roomCreate.kind,
          capacity: roomCreate.capacity,
          aiFill: roomCreate.aiFill,
          listed: roomCreate.listed,
          mode: activeMode.value,
          count: soloCfg.count,
          timeLimit: soloCfg.timeLimit,
          answerMode: soloCfg.answerMode,
          nickname: profile.value.nickname,
        });
        attachRoom(data);
      } catch (e) { showToast(e.message || '创建房间失败'); }
    });
  }

  function joinRoomByCode(code, spectator = false) {
    const clean = String(code || roomJoinCode.value).trim().toUpperCase();
    if (!clean) return showToast('请输入房间码');
    ensureNicknameThen(async () => {
      try {
        const data = await api.joinRoom({ room: clean, spectator, nickname: profile.value.nickname });
        attachRoom(data);
      } catch (e) { showToast(e.message || '加入房间失败'); }
    });
  }

  function quickMatchDuel() {
    ensureNicknameThen(async () => {
      try {
        const data = await api.matchDuel({
          mode: activeMode.value,
          timeLimit: soloCfg.timeLimit,
          answerMode: soloCfg.answerMode,
          nickname: profile.value.nickname,
        });
        if (data.room) attachRoom(data.room);
        else showToast('已加入双声道对决匹配队列，等待对手');
      } catch (e) { showToast(e.message || '匹配失败'); }
    });
  }

  async function sendRoomAction(action, extra = {}) {
    if (!roomState.value) return;
    try {
      const data = await api.roomAction({ room: roomState.value.code, action, ...extra });
      if (action === 'leave') {
        unsubscribeRoom?.(); unsubscribeRoom = null;
        roomState.value = null;
        screen.value = 'lobby';
        loadPublicRooms();
      } else if (data?.code) {
        roomState.value = data;
      }
    } catch (e) { showToast(e.message || '操作失败'); }
  }

  async function copyRoomInvite() {
    if (!roomState.value) return;
    const url = `${location.origin}/zh-Hans/music/battle?room=${roomState.value.code}`;
    await navigator.clipboard?.writeText(url).catch(() => {});
    showToast(`已复制邀请链接（房间码${roomState.value.code}）`);
  }

  // ---- Leaderboard ----
  async function loadLeaderboard() {
    rankLoading.value = true;
    try {
      const data = await api.leaderboard({ ...rankQuery, limit: 30 });
      rankRows.value = data.rows || [];
    } catch { rankRows.value = []; }
    finally { rankLoading.value = false; }
  }

  // ---- 3D Trophy Room ----
  function addTrophyActor(item) {
    if (trophySlots.value.length >= 5) return showToast('展台最多同台5位小人');
    if (trophySlots.value.some(s => s.id === item.id)) return;
    trophySlots.value.push({
      id: item.id,
      characterId: item.characterId,
      label: item.label,
      modelUrl: api.url('model', { id: item.id }),
      expression: 'happy',
      animUrl: sampleAnims.value[0] || '',
    });
    mountTrophyStage();
  }

  function removeTrophyActor(id) {
    trophySlots.value = trophySlots.value.filter(s => s.id !== id);
    mountTrophyStage();
  }

  function updateTrophyFormation(form) {
    trophyFormation.value = form;
    trophyStage?.setFormation(form);
  }

  function toggleTrophyFreeze() {
    trophyFrozen.value = !trophyFrozen.value;
    trophyStage?.setFrozen(trophyFrozen.value);
  }

  function exportCurrentTrophy() {
    if (!trophyStage) return showToast('请先开启3D展台');
    const url = trophyStage.captureDataUrl();
    exportTrophyPoster(url, {
      nickname: profile.value.nickname || '训练员',
      unlockedCount: unlockedAchievements.value.length,
      totalCount: achievementList.value.length,
      featured: unlockedAchievements.value.length ? unlockedAchievements.value : achievementList.value,
    });
    showToast('已导出高清3D成就海报');
  }

  function exportCurrentResult() {
    if (!resultSummary.value) return;
    exportResultPoster(resultSummary.value);
    showToast('已导出成绩单PNG');
  }

  async function copyResultText() {
    if (!resultSummary.value) return;
    await navigator.clipboard?.writeText(formatShareText(resultSummary.value)).catch(() => {});
    showToast('已复制文字战绩');
  }

  function clearTimers() {
    clearInterval(phaseTimer);
    clearTimeout(revealTimer);
  }

  function onKeydown(e) {
    if (e.target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (e.key === 'f' || e.key === 'F') { toggleFullscreen(); return; }
    if (e.key === 'Escape' && fullscreen.value) { toggleFullscreen(); return; }
    if (screen.value !== 'arena') return;
    if (['1', '2', '3', '4'].includes(e.key) && ['listen', 'answer'].includes(phase.value)) {
      const opt = run.value?.question?.options?.[Number(e.key) - 1];
      if (opt) toggleOption(opt.id);
    } else if ((e.key === 'r' || e.key === 'R') && ['listen', 'answer'].includes(phase.value)) {
      replayQuestionAudio();
    } else if ((e.key === ' ' || e.key === 'Enter') && phase.value === 'reveal') {
      e.preventDefault();
      advanceNextSoloRound();
    }
  }

  watch(tab, nextTab => {
    if (nextTab === 'multi') loadPublicRooms();
    else if (nextTab === 'rank') loadLeaderboard();
    else if (nextTab === 'achievements') nextTick(mountTrophyStage);
    else if (nextTab === 'solo' && screen.value === 'lobby') nextTick(mountLobbyStage);
  });

  watch(show3d, enabled => {
    if (!enabled) disposeStages();
    else nextTick(() => {
      if (tab.value === 'achievements') mountTrophyStage();
      else if (screen.value === 'arena') mountArenaStage();
      else if (screen.value === 'lobby') mountLobbyStage();
    });
  });

  onMounted(() => {
    window.addEventListener('keydown', onKeydown);
    loadMetadata();
  });

  onBeforeUnmount(() => {
    clearTimers();
    window.removeEventListener('keydown', onKeydown);
    document.body.classList.remove('battle-fullscreen');
    unsubscribeRoom?.();
    disposeStages();
    audio.dispose();
  });

  return {
    SERIES_LABELS, TIER_LABELS, VOICE_CATS, EXPRESSIONS,
    tab, screen, track, charaSource, fullscreen, darkMode, show3d,
    mobileFilterOpen, showFormula, showMascotPicker, toast, loading, busy, errorMsg,
    bootstrap, modelCatalog, sampleAnims, profile, soloCfg,
    activeMode, activePoolCount, achievementList, unlockedAchievements, confusionPairs,
    run, phase, selectedIds, blindQuery, blindCandidates, roundHistory, lastReveal, remainingSec, audioLoading, resultSummary,
    publicRooms, roomJoinCode, roomState, spectatorMuted, roomCreate, nicknameDraft, nicknamePrompt,
    rankQuery, rankRows, rankLoading,
    trophyFormation, trophyFrozen, trophySlots,
    lobbyStageEl, arenaStageEl, trophyStageEl, vizCanvasEl,
    charInfo, charName, songInfo, toggleFullscreen, toggleTheme, selectMascot,
    startSoloGame, replayQuestionAudio, playCompareToken, toggleOption, pickBlindCandidate, advanceNextSoloRound, exitSoloGame, setOkeMix,
    queueMistakesToPlayer, openEntity,
    loadPublicRooms, createMultiRoom, joinRoomByCode, quickMatchDuel, sendRoomAction, copyRoomInvite, confirmNickname,
    loadLeaderboard, addTrophyActor, removeTrophyActor, updateTrophyFormation, toggleTrophyFreeze,
    updateTrophyActorExpr, updateTrophyActorAnim, animLabel,
    exportCurrentTrophy, exportCurrentResult, copyResultText,
  };
}
