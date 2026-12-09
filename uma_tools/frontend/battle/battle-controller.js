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
import { BattleStage3D } from '/uma_tools/frontend/battle/stage-3d.js';
import { BattleVisualizer } from '/uma_tools/frontend/battle/visualizer.js';
import { BattleAmbientFX } from '/uma_tools/frontend/battle/stage-fx.js';
import { exportResultPoster, exportTrophyPoster, formatShareText } from '/uma_tools/frontend/battle/poster-export.js';

const { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } = Vue;

const VOICE_CAT_LABEL = {
  home: '主页', training: '训练', race: '比赛', other: '抽卡标题',
  outgame: '日常', team: '队伍', live: '演唱会', story: '剧情',
};

function matchesSearch(query, fields) {
  if (!query) return false;
  if (window.UmaSearchText?.matches) {
    return window.UmaSearchText.matches(query, fields);
  }
  const q = query.toLowerCase();
  return fields.filter(Boolean).some(text => String(text).toLowerCase().includes(q));
}

export function useBattleController(root) {
  const umaAccount = Vue.inject?.('umaAccount', null);
  const api = new BattleApiClient();
  const audio = new BattleAudioEngine();
  const identity = new BattleIdentityAdapter({
    api,
    accountState: umaAccount?.account,
    openAccount: umaAccount?.openAccountModal,
  });

  const tab = ref('solo'); // 'solo' | 'multi' | 'rank' | 'achievements'
  const screen = ref('lobby'); // 'lobby' | 'arena' | 'result' | 'room'
  const track = ref('chara'); // 'chara' | 'song'
  const charaSource = ref('chara-solo'); // 'chara-solo' | 'chara-voice'
  const fullscreen = ref(false);
  const showFormula = ref(false);
  const toast = ref('');
  const loading = ref(true);
  const busy = ref(false);
  const errorMsg = ref('');

  const bootstrap = ref(null);
  const rankIcons = ref({});
  const songMetaMap = reactive(new Map());
  const charMetaMap = reactive(new Map());
  const modelCatalog = ref([]);
  const sampleAnims = ref([]);

  const profile = identity.load();
  const userIdentity = computed(() => identity.identity(bootstrap.value?.identity));

  const soloCfg = reactive({
    play: 'standard', // 'standard' | 'challenge' | 'race'(合唱赛)
    count: 10,
    lives: 1,
    answerMode: 'choice', // 'choice' | 'blind'
    timeLimit: 10,
    okeEnabled: false,
  });

  // Active solo state
  const run = ref(null);
  const phase = ref('idle'); // 'idle' | 'listen' | 'answer' | 'reveal'
  const selectedIds = ref([]);
  const blindQuery = ref('');
  const blindCursor = ref(0);
  const blindInputEl = ref(null);
  const roundHistory = ref([]);
  const lastReveal = ref(null);
  const remainingSec = ref(0);
  const audioLoading = ref(false);
  let phaseTimer = 0;
  let revealTimer = 0;
  let roundStartedAt = 0;

  // Multiplayer (特雷森冲线赛 only)
  const publicRooms = ref([]);
  const roomJoinCode = ref('');
  const roomState = ref(null);
  const spectatorMuted = ref(false);
  const roomCreate = reactive({ capacity: 6, count: 10 });
  const nicknameDraft = ref(profile.nickname || '');
  const nicknamePrompt = ref(false);
  let pendingRoomAction = null;
  let unsubscribeRoom = null;

  // Leaderboard
  const rankQuery = reactive({ mode: 'song', play: 'standard', timeLimit: 10, answerMode: 'choice' });
  const rankRows = ref([]);
  const rankLoading = ref(false);

  // DOM refs
  const ambientEl = ref(null);
  const petStageEl = ref(null);
  const trophyStageEl = ref(null);
  const vizCanvasEl = ref(null);
  let ambientFx = null;
  let petStage = null;
  let trophyStage = null;
  let visualizer = null;
  let activePetCharId = null;

  const activeMode = computed(() => (track.value === 'song' ? 'song' : charaSource.value));
  const poolStats = computed(() => bootstrap.value?.pools || {});
  const activePoolCount = computed(() => {
    const p = poolStats.value[activeMode.value];
    return typeof p === 'number' ? p : (p?.recordings ?? p?.count ?? 0);
  });

  const achievementList = computed(() => evaluateAchievements(profile.stats, profile.achievements));
  const unlockedAchievements = computed(() => achievementList.value.filter(a => a.unlocked));

  const highestRankLevel = computed(() => {
    const runs = profile.stats?.runs || [];
    const maxIdx = Math.max(0, ...runs.map(r => Number(r.ratingIndex) || 0));
    const rated = rateListening({ correct: 1, played: 1 });
    if (!runs.length) return 'G';
    const levels = [['G', 0], ['F', 100], ['E', 200], ['D', 300], ['C', 400], ['B', 500],
      ['A', 600], ['S', 700], ['SS', 790], ['UG', 860], ['UF', 920], ['UE', 970]];
    const found = [...levels].reverse().find(([, t]) => maxIdx >= t);
    return found ? found[0] : rated.level;
  });

  const confusionPairs = computed(() => {
    const rows = [];
    for (const [actualId, targets] of Object.entries(profile.confusion || {})) {
      for (const [pickedId, count] of Object.entries(targets || {})) {
        if (count > 0) {
          rows.push({
            actualId, pickedId, count,
            actualName: charName(actualId), pickedName: charName(pickedId),
            actualAv: charInfo(actualId)?.av || '', pickedAv: charInfo(pickedId)?.av || '',
          });
        }
      }
    }
    return rows.sort((a, b) => b.count - a.count).slice(0, 6);
  });

  const blindCandidates = computed(() => {
    const q = blindQuery.value.trim();
    if (!q) return [];
    const mode = screen.value === 'room' ? roomState.value?.config?.mode : activeMode.value;
    if (mode === 'song') {
      const out = [];
      for (const s of songMetaMap.values()) {
        if (matchesSearch(q, [s.title, ...(s.aliases || []), s.album_name])) {
          out.push({ id: s.id, label: s.title, sub: s.album_name || '' });
          if (out.length >= 8) break;
        }
      }
      return out;
    }
    const out = [];
    for (const c of charMetaMap.values()) {
      if (selectedIds.value.includes(c.id)) continue;
      if (matchesSearch(q, [c.zh, c.ja, c.en, c.id, c.cv_zh, c.cv])) {
        out.push({ id: c.id, label: c.zh || c.ja || c.id, sub: c.cv_zh || '', av: c.av, color: c.main });
        if (out.length >= 8) break;
      }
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
      nickname: userIdentity.value.nickname || '训练员',
      dateText: new Date().toLocaleDateString('zh-CN'),
      score: run.value.score,
      correct: run.value.correct,
      played: run.value.played,
      accuracy: rated.accuracy,
      averageMs: rated.averageMs,
      bestStreak,
      ratingLevel: rated.level,
      ratingIndex: rated.index,
      rankIconUrl: rankIconFor(rated.level),
      rated,
      rounds: roundHistory.value,
    };
  });

  const centerVisual = computed(() => {
    if (screen.value !== 'arena' || !run.value) return { kind: 'idle' };
    const mode = run.value.config.mode;
    if (phase.value === 'reveal' && lastReveal.value?.expected?.length) {
      const first = lastReveal.value.expected[0];
      if (mode === 'song') {
        return { kind: 'cover', src: lastReveal.value.detail?.cover || songInfo(first.id)?.cover || '', title: first.label };
      }
      const c = charInfo(first.id);
      return { kind: 'avatar', src: c?.av || '', color: c?.main || '#3157ed', title: first.label };
    }
    return { kind: 'timer', mode };
  });

  function showToast(msg) {
    toast.value = msg;
    setTimeout(() => { if (toast.value === msg) toast.value = ''; }, 2400);
  }

  function rankIconFor(level) {
    return rankIcons.value[level] || `/uma_tools/img/battle/ranks/${String(level || 'g').toLowerCase()}.png`;
  }

  function charInfo(id) { return charMetaMap.get(id) || null; }
  function charName(id) { return charMetaMap.get(id)?.zh || charMetaMap.get(id)?.ja || id; }
  function songInfo(id) { return songMetaMap.get(id) || null; }
  function voiceCatLabel(key) { return VOICE_CAT_LABEL[key] || key || ''; }

  function toggleFullscreen() {
    fullscreen.value = !fullscreen.value;
    document.body.classList.toggle('battle-fullscreen', fullscreen.value);
    if (fullscreen.value && document.documentElement.requestFullscreen) {
      document.documentElement.requestFullscreen().catch(() => {});
    } else if (!fullscreen.value && document.fullscreenElement) {
      document.exitFullscreen().catch(() => {});
    }
  }

  function pickAnim(index = 0) {
    if (!sampleAnims.value.length) return '';
    return sampleAnims.value[index % sampleAnims.value.length];
  }

  function modelEntryFor(characterId) {
    if (!modelCatalog.value.length) return null;
    if (characterId) {
      const exact = modelCatalog.value.find(m => m.characterId === characterId);
      if (exact) return exact;
    }
    return modelCatalog.value[Math.floor(Math.random() * modelCatalog.value.length)];
  }

  function petSpecFor(characterId, expression = 'normal', animIndex = 0) {
    const entry = modelEntryFor(characterId);
    if (!entry) return null;
    activePetCharId = entry.characterId;
    return {
      id: entry.id,
      characterId: entry.characterId,
      label: entry.label,
      modelUrl: entry.assetUrl || api.url('model', { id: entry.id }),
      animUrl: pickAnim(animIndex),
      expression,
    };
  }

  async function mountAmbient() {
    if (!ambientEl.value) return;
    if (ambientFx && ambientFx.canvas !== ambientEl.value) {
      ambientFx.dispose();
      ambientFx = null;
    }
    if (!ambientFx) ambientFx = new BattleAmbientFX(ambientEl.value);
  }

  async function mountPetStage(forceCharId = null) {
    if (!petStageEl.value || !modelCatalog.value.length) return;
    if (petStage && petStage.container !== petStageEl.value) {
      petStage.dispose();
      petStage = null;
    }
    if (!petStage) {
      petStage = new BattleStage3D(petStageEl.value, {
        mode: 'pet',
        onTap: () => {
          petStage?.setMood('happy', pickAnim(Math.floor(Math.random() * Math.max(1, sampleAnims.value.length))));
          ambientFx?.triggerCelebration(false);
        },
      });
    }
    const targetId = forceCharId || activePetCharId || userIdentity.value.favoriteCharacterId || null;
    const spec = petSpecFor(targetId, 'normal', 0);
    if (spec) await petStage.setActors([spec]);
  }

  async function mountTrophyStage() {
    if (!trophyStageEl.value || !modelCatalog.value.length) return;
    if (trophyStage && trophyStage.container !== trophyStageEl.value) {
      trophyStage.dispose();
      trophyStage = null;
    }
    if (!trophyStage) {
      trophyStage = new BattleStage3D(trophyStageEl.value, {
        mode: 'trophy',
        onTap: () => {
          trophyStage?.setMood('cheer', pickAnim(1));
          ambientFx?.triggerCelebration(true);
        },
      });
    }
    // Automatically pick 1–3 representative characters (favorite + collected + fallback)
    const pickedIds = [];
    if (userIdentity.value.favoriteCharacterId) pickedIds.push(userIdentity.value.favoriteCharacterId);
    for (const cid of (profile.stats?.collected || [])) {
      if (charMetaMap.has(cid) && !pickedIds.includes(cid)) pickedIds.push(cid);
      if (pickedIds.length >= 3) break;
    }
    for (const m of modelCatalog.value) {
      if (pickedIds.length >= 3) break;
      if (!pickedIds.includes(m.characterId)) pickedIds.push(m.characterId);
    }
    const specs = pickedIds.slice(0, 3).map((cid, idx) => petSpecFor(cid, idx === 0 ? 'starry' : 'happy', idx)).filter(Boolean);
    await trophyStage.setActors(specs);
  }

  function mountVisualizer() {
    if (!vizCanvasEl.value) return;
    visualizer?.dispose();
    visualizer = new BattleVisualizer(vizCanvasEl.value, audio, {
      onEnergy: e => {
        petStage?.setEnergy(e);
        ambientFx?.setEnergy(e);
      },
    });
    const mode = activeMode.value === 'chara-solo' ? 'dual' : activeMode.value === 'chara-voice' ? 'envelope' : 'radial';
    visualizer.setMode(mode);
  }

  function ensureCharIndex() {
    if (Array.isArray(window.CHAR_INDEX) && window.CHAR_INDEX.length) return Promise.resolve();
    if (root?.loadDataScript) {
      return root.loadDataScript('/data/character_index_data.js', 'CHAR_INDEX').catch(() => {});
    }
    return new Promise(resolve => {
      const existing = document.querySelector('script[data-battle-char-index]');
      if (existing) { existing.addEventListener('load', () => resolve(), { once: true }); setTimeout(resolve, 2500); return; }
      const s = document.createElement('script');
      s.src = '/data/character_index_data.js';
      s.async = true;
      s.dataset.battleCharIndex = '1';
      s.onload = () => resolve();
      s.onerror = () => resolve();
      document.head.appendChild(s);
    });
  }

  function uniqueCreators(list) {
    const seen = new Set();
    return (list || []).filter(c => {
      const key = c?.id || c?.name;
      if (!key || seen.has(key)) return false;
      seen.add(key);
      return true;
    }).slice(0, 2);
  }

  async function loadMetadata() {
    loading.value = true;
    errorMsg.value = '';
    try {
      const [boot] = await Promise.all([api.bootstrap(), ensureCharIndex()]);
      bootstrap.value = boot;
      rankIcons.value = boot.rankIcons || {};
      modelCatalog.value = (boot.models || []).map(m => ({ ...m }));
      sampleAnims.value = boot.animations || [];
      for (const s of (boot.pools?.song?.answers || [])) {
        songMetaMap.set(s.id, { id: s.id, title: s.label, aliases: [s.label] });
      }
      for (const c of (window.CHAR_INDEX || [])) charMetaMap.set(c.id, c);
      // Default to playable track if solo/voice pool is still syncing
      if ((boot.pools?.['chara-solo']?.recordings || 0) === 0 && (boot.pools?.song?.recordings || 0) > 0) {
        track.value = 'song';
      }
      const params = new URLSearchParams(location.search);
      if (params.get('tab') === 'rank') { tab.value = 'rank'; loadLeaderboard(); }
      else if (params.get('tab') === 'achievements') { tab.value = 'achievements'; }
      else if (params.get('room')) { tab.value = 'multi'; roomJoinCode.value = params.get('room'); joinRoomByCode(params.get('room')); }
    } catch (e) {
      errorMsg.value = e.message || '听音大作战资料加载失败';
    } finally {
      loading.value = false;
      await nextTick();
      mountAmbient();
      if (tab.value === 'achievements') mountTrophyStage();
      else mountPetStage();
    }
  }

  // ---- Solo Gameplay ----
  async function startSoloGame() {
    if (busy.value) return;
    busy.value = true;
    errorMsg.value = '';
    try {
      const data = await api.startSolo({
        mode: activeMode.value,
        play: soloCfg.play,
        count: soloCfg.count,
        lives: soloCfg.lives,
        answerMode: soloCfg.answerMode,
        timeLimit: soloCfg.timeLimit,
        nickname: userIdentity.value.nickname || '训练员',
      });
      run.value = data;
      roundHistory.value = [];
      lastReveal.value = null;
      screen.value = 'arena';
      await nextTick();
      mountVisualizer();
      mountPetStage();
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
    blindCursor.value = 0;
    lastReveal.value = null;
    phase.value = 'listen';
    audioLoading.value = true;
    visualizer?.resetEnvelope();
    petStage?.setMood('think', pickAnim(0));

    const tokens = question.audioTokens?.length ? question.audioTokens : [question.audioToken];
    const urls = tokens.filter(Boolean).map(tok => api.audioUrl(tok));
    const okeUrl = question.okeToken ? api.audioUrl(question.okeToken) : '';
    audio.setOkeVolume(config.mode === 'chara-solo' && soloCfg.okeEnabled ? 0.65 : 0);

    try {
      await audio.play({ tracks: urls, oke: okeUrl || undefined, seconds: config.timeLimit });
    } catch (e) {
      errorMsg.value = e.message || '音频缓冲异常，可点击重播';
    } finally {
      audioLoading.value = false;
    }

    if (config.answerMode === 'blind') nextTick(() => blindInputEl.value?.focus());

    roundStartedAt = performance.now();
    const listenMs = config.timeLimit * 1000;
    const submitAtMs = listenMs + 900;
    visualizer?.updateState({ active: true, phase: 'listen', okeVolume: audio.okeVolume });

    phaseTimer = window.setInterval(() => {
      const elapsed = performance.now() - roundStartedAt;
      const inListen = elapsed < listenMs;
      if (!inListen && phase.value === 'listen') {
        phase.value = 'answer';
        audio.stop();
      }
      const rem = Math.max(0, (listenMs - elapsed) / 1000);
      remainingSec.value = rem;
      visualizer?.updateState({
        active: inListen,
        phase: inListen ? 'listen' : 'answer',
        listenProgress: Math.min(1, elapsed / listenMs),
        answerProgress: inListen ? 0 : Math.min(1, (elapsed - listenMs) / Math.max(1, submitAtMs - listenMs)),
        remainingSec: rem,
        okeVolume: audio.okeVolume,
      });
      if (elapsed >= submitAtMs) {
        clearInterval(phaseTimer);
        submitSoloAnswer([]);
      }
    }, 45);
  }

  async function replayQuestionAudio() {
    if (!run.value?.question || audioLoading.value) return;
    try {
      const q = run.value.question;
      const res = await api.renewAudio({ runId: run.value.runId, questionId: q.questionId, roundNonce: q.roundNonce, track: 0 });
      await audio.play({ tracks: [api.audioUrl(res.audioToken)], seconds: run.value.config.timeLimit });
      visualizer?.updateState({ active: true });
    } catch (e) {
      showToast(e.message || '无法重播');
    }
  }

  function toggleOkeMix() {
    soloCfg.okeEnabled = !soloCfg.okeEnabled;
    audio.setOkeVolume(soloCfg.okeEnabled ? 0.65 : 0);
    visualizer?.updateState({ okeVolume: audio.okeVolume });
    showToast(soloCfg.okeEnabled ? '已开启伴奏混音' : '已切换纯干声');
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
    if (!cand) return;
    toggleOption(cand.id);
    blindQuery.value = '';
    blindCursor.value = 0;
  }

  function onBlindKeydown(e) {
    const list = blindCandidates.value;
    if (!list.length) return;
    if (e.key === 'ArrowDown') { e.preventDefault(); blindCursor.value = (blindCursor.value + 1) % list.length; }
    else if (e.key === 'ArrowUp') { e.preventDefault(); blindCursor.value = (blindCursor.value - 1 + list.length) % list.length; }
    else if (e.key === 'Enter') { e.preventDefault(); pickBlindCandidate(list[blindCursor.value] || list[0]); }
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

      if (data.config.mode === 'song' && res.expected?.[0] && res.detail) {
        const cur = songMetaMap.get(res.expected[0].id) || { id: res.expected[0].id, title: res.expected[0].label };
        songMetaMap.set(res.expected[0].id, { ...cur, ...res.detail });
      }

      let nextStats = recordListeningRound(profile.stats, res, data.config);
      let updated = { stats: nextStats, confusion: profile.confusion, mistakes: profile.mistakes };
      if (res.correct && res.expected?.length) {
        const col = new Set(updated.stats.collected || []);
        for (const item of res.expected) col.add(item.id);
        updated.stats.collected = [...col];
      }
      updated = recordVoiceConfusion(updated, res, { mode: data.config.mode });
      identity.save(updated);

      if (res.correct) {
        ambientFx?.triggerCelebration((nextStats.streak || 0) >= 3);
        if (data.config.mode !== 'song' && res.expected?.length) {
          const specs = res.expected.map((e, i) => petSpecFor(e.id, 'starry', i + 1)).filter(Boolean);
          if (specs.length) petStage?.setActors(specs);
        } else {
          petStage?.setMood('starry', pickAnim(1));
        }
      } else {
        if (data.config.mode !== 'song' && res.expected?.length) {
          const specs = res.expected.map(e => petSpecFor(e.id, 'dizzy', 2)).filter(Boolean);
          if (specs.length) petStage?.setActors(specs);
        } else {
          petStage?.setMood('dizzy', pickAnim(2));
        }
      }

      if (data.status === 'finished') revealTimer = window.setTimeout(() => finalizeSoloRun(), 2200);
      else revealTimer = window.setTimeout(() => advanceNextSoloRound(), 3200);
    } catch (e) {
      if (!answers.length && e?.code === 'round_still_open' && run.value?.question?.questionId === prevQuestion?.questionId) {
        const waitMs = Math.max(350, Math.min(4000, ((prevQuestion.deadlineAt || 0) - Date.now()) + 150));
        phaseTimer = window.setTimeout(() => submitSoloAnswer([]), waitMs);
      } else {
        errorMsg.value = e.message || '提交失败';
      }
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
      const nextStats = recordListeningRun(profile.stats, done);
      const evals = evaluateAchievements(nextStats, profile.achievements);
      const achMap = Object.fromEntries(evals.map(a => [a.id, { progress: a.progress, unlocked: a.unlocked }]));
      identity.save({ stats: nextStats, achievements: achMap });
      screen.value = 'result';
      const idx = resultSummary.value?.ratingIndex || 0;
      if (idx >= 700) { ambientFx?.triggerCelebration(true); petStage?.setMood('cheer', pickAnim(1)); }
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
    nextTick(() => mountPetStage());
  }

  async function playCompareToken(audioToken, label) {
    if (!audioToken) return;
    try {
      await audio.play({ tracks: [api.audioUrl(audioToken)], seconds: 6 });
      showToast(`试听${label || ''}`);
    } catch { showToast('试听加载失败'); }
  }

  function queueMistakesToPlayer() {
    const wrong = roundHistory.value.filter(r => !r.correct && r.expected?.[0]);
    if (!wrong.length) return showToast('本局全部命中');
    let added = 0;
    for (const r of wrong) {
      const id = r.expected[0].id;
      const s = { ...(songInfo(id) || {}), ...(r.detail || {}) };
      if (s.audio_url && root?.addSongTrack) {
        root.addSongTrack({ id, title: r.expected[0].label }, { id, title: r.expected[0].label }, {
          audio_url: s.audio_url, cover: s.cover, album_name: s.album_name, album_id: s.album_id,
        });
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
      event: () => root.routes.events(id),
      creator: () => root.routes.creators(id),
      character: () => root.routes.characters(id),
      voice: () => root.routes.voiceActors(id),
      horse: () => root.routes.horses(id),
    };
    const path = map[kind]?.();
    if (path) root.navNavigate(path);
  }

  // ---- Multiplayer (特雷森冲线赛 only) ----
  async function loadPublicRooms() {
    try { publicRooms.value = (await api.listRooms()).rooms || []; }
    catch { publicRooms.value = []; }
  }

  function ensureIdentityThen(fn) {
    if (userIdentity.value.kind === 'account' || userIdentity.value.nickname) return fn();
    pendingRoomAction = fn;
    nicknamePrompt.value = true;
  }

  function confirmNickname() {
    identity.setNickname(nicknameDraft.value || '训练员');
    nicknamePrompt.value = false;
    if (pendingRoomAction) { const fn = pendingRoomAction; pendingRoomAction = null; fn(); }
  }

  function openSiteLogin() {
    nicknamePrompt.value = false;
    identity.openAccount();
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
          audio.play({ tracks: toks.filter(Boolean).map(t => api.audioUrl(t)), seconds: next.config.timeLimit }).catch(() => {});
        }
      },
      onRemoved: () => { roomState.value = null; screen.value = 'lobby'; showToast('已离开房间'); },
    });
  }

  function createRaceRoom() {
    ensureIdentityThen(async () => {
      try {
        const data = await api.createRoom({
          kind: 'race',
          capacity: roomCreate.capacity,
          listed: true,
          mode: activeMode.value,
          count: roomCreate.count,
          timeLimit: soloCfg.timeLimit,
          answerMode: soloCfg.answerMode,
          nickname: userIdentity.value.nickname || '训练员',
        });
        attachRoom(data);
      } catch (e) { showToast(e.message || '创建失败'); }
    });
  }

  function joinRoomByCode(code, spectator = false) {
    const clean = String(code || roomJoinCode.value).trim().toUpperCase();
    if (!clean) return showToast('请输入房间码');
    ensureIdentityThen(async () => {
      try {
        const data = await api.joinRoom({ room: clean, spectator, nickname: userIdentity.value.nickname || '训练员' });
        attachRoom(data);
      } catch (e) { showToast(e.message || '加入失败'); }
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
    showToast(`已复制邀请链接（${roomState.value.code}）`);
  }

  async function loadLeaderboard() {
    rankLoading.value = true;
    try { rankRows.value = (await api.leaderboard({ ...rankQuery, limit: 30 })).rows || []; }
    catch { rankRows.value = []; }
    finally { rankLoading.value = false; }
  }

  async function exportCurrentTrophy() {
    if (!trophyStage) return;
    await exportTrophyPoster(trophyStage.captureDataUrl(), {
      nickname: userIdentity.value.nickname || '训练员',
      unlockedCount: unlockedAchievements.value.length,
      totalCount: achievementList.value.length,
      rankIconUrl: rankIconFor(highestRankLevel.value),
      featured: unlockedAchievements.value.length ? unlockedAchievements.value : achievementList.value,
    });
    identity.save({ stats: { ...profile.stats, trophyPosters: (profile.stats?.trophyPosters || 0) + 1 } });
    showToast('已导出成就纪念海报');
  }

  async function exportCurrentResult() {
    if (!resultSummary.value) return;
    await exportResultPoster(resultSummary.value);
    showToast('已导出成绩单PNG');
  }

  async function copyResultText() {
    if (!resultSummary.value) return;
    await navigator.clipboard?.writeText(formatShareText(resultSummary.value)).catch(() => {});
    showToast('已复制文字战绩');
  }

  function clearTimers() { clearInterval(phaseTimer); clearTimeout(revealTimer); }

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
    ambientFx?.dispose();
    petStage?.dispose();
    trophyStage?.dispose();
    visualizer?.dispose();
    audio.dispose();
  });

  return {
    tab, screen, track, charaSource, fullscreen, showFormula, toast, loading, busy, errorMsg,
    profile, userIdentity, soloCfg, activeMode, activePoolCount,
    achievementList, unlockedAchievements, highestRankLevel, confusionPairs,
    run, phase, selectedIds, blindQuery, blindCursor, blindCandidates, blindInputEl,
    roundHistory, lastReveal, remainingSec, audioLoading, resultSummary, centerVisual,
    publicRooms, roomJoinCode, roomState, spectatorMuted, roomCreate, nicknameDraft, nicknamePrompt,
    rankQuery, rankRows, rankLoading,
    ambientEl, petStageEl, trophyStageEl, vizCanvasEl,
    rankIconFor, charInfo, charName, songInfo, voiceCatLabel, uniqueCreators,
    toggleFullscreen, toggleOkeMix, startSoloGame, replayQuestionAudio, playCompareToken,
    toggleOption, pickBlindCandidate, onBlindKeydown, advanceNextSoloRound, exitSoloGame,
    queueMistakesToPlayer, openEntity, openSiteLogin, confirmNickname,
    loadPublicRooms, createRaceRoom, joinRoomByCode, sendRoomAction, copyRoomInvite,
    loadLeaderboard, exportCurrentTrophy, exportCurrentResult, copyResultText,
  };
}
