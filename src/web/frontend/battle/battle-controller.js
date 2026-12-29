import { isIdentify, gameName, identifyLabel, identifyGroups, identifyTypes, identifyTimeLimits, identifyDefaultTimeLimit } from './game-mode.js';
import { androidDownload, appleMobile, mobileBrowser, claimInstallNotice } from '/src/shared/tracen-install.js';
import { device, external } from '/src/battle/client/device.js';
import { returnFromLobby, setGameTheme, tabShift } from '../views/game-shell.js';
import { timeoutSignal } from '../request-signal.js';
import { accountModal, closeAccountModal } from '../account-state.js';
import { createSelectionSearch } from '../selection-search.js';
import { BattleApiClient, retryDelay } from '/src/web/frontend/battle/api-client.js';
import { gameText } from '/src/web/frontend/battle/relations.js';
import { BattleAudioEngine } from '/src/web/frontend/battle/audio-engine.js';
import { BattleIdentityAdapter } from '/src/web/frontend/battle/identity-adapter.js';
import {
  rateListening,
  evaluateAchievements,
} from '/src/web/frontend/battle/rating-and-achievements.js';
let stageModulePromise;
let stageRetries = 0;
function loadStage() {
  const url = '/src/web/frontend/battle/stage-3d.js';
  return stageModulePromise ??= import(stageRetries ? url + '?retry=' + stageRetries : url).catch(error => {
    stageModulePromise = null;
    stageRetries++;
    throw error;
  });
}
import { BattleVisualizer } from '/src/web/frontend/battle/visualizer.js';
import { usePlayer } from '/src/web/frontend/battle/player.js';
import { createRoomController } from '/src/web/frontend/battle/room-controller.js';
import { createQuestionPictures, PictureLoadError } from './question-pictures.js';
import { relationEntries } from '/src/web/frontend/battle/relations.js';
import { createCompanionStage } from '/src/web/frontend/battle/companion-stage.js';

const { ref, reactive, computed, watch, onMounted, onBeforeUnmount, nextTick } = Vue;

const VOICE_CAT_LABEL = {
  home: '主页', training: '训练', race: '比赛', other: '抽卡标题',
  outgame: '日常', team: '队伍', live: '演唱会', story: '剧情',
};


export function useBattleController(root) {
  const umaAccount = Vue.inject?.('umaAccount', null);
  const api = new BattleApiClient();
  const audio = new BattleAudioEngine();
  const reviewAudio = new BattleAudioEngine();
  const speechTrack = ref(null);
  Vue.provide?.('voiceTimeline', {speechTrack, seekLine});
  const confirmAction = ref('');
  const infoDetail = ref(null);
  const reviewPage = ref(0);
  const chartOpen = ref(false);
  const choiceCursor = ref(-1);
  const chartPage = ref(null);
  const collectionOpen = ref(false);
  const seatDetail = ref(null);
  const clockText = seconds => (Math.ceil(seconds * 10) / 10).toFixed(1);
  const identity = new BattleIdentityAdapter({
    api,
    accountState: umaAccount?.account,
    openAccount: umaAccount?.openAccountModal,
  });

  // Global UI state
  const theme = ref(document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light');
  const tab = ref('solo'); // 'solo' | 'multi' | 'rank' | 'achievements'
  const screen = ref('lobby'); // 'lobby' | 'arena' | 'result' | 'room'
  const track = ref('chara'); // 'chara' | 'song'
  const defaultMode = isIdentify ? 'identify-silhouette' : 'chara-solo';
  const charaSource = ref(defaultMode);
  const showFormula = ref(false);
  const toast = ref('');
  const loading = ref(true);
  const stageProgress = ref(12);
  const stageError = ref('');
  const busy = ref(false);
  const closingSolo = ref(false);
  const errorMsg = ref('');
  const finishError = ref('');

  // Metadata & catalog
  const bootstrap = ref(null);
  const rankIcons = ref({});
  const songMetaMap = reactive(new Map());
  const charMetaMap = reactive(new Map());
  const pictures = createQuestionPictures();
  const retryPictures = ref(false);
  const modelCatalog = ref([]);
  const outfitRevision = ref(0);
  const rankFiltersOpen = ref(false);
  const multiPanel = ref('create');
  const wardrobe = computed(() => {
    const byCharacter = new Map();
    for (const entry of modelCatalog.value) {
      if (!byCharacter.has(entry.characterId)) byCharacter.set(entry.characterId, []);
      byCharacter.get(entry.characterId).push(entry);
    }
    return byCharacter;
  });
  const outfits = id => wardrobe.value.get(id) || [];
  const wardrobeKey = id => ['uma.battle.wear', userIdentity.value.account_id || 'guest', id].join('.');
  function selectedOutfit(id) {
    outfitRevision.value;
    const entries = outfits(id);
    let saved;
    try { saved = localStorage.getItem(wardrobeKey(id)); } catch {}
    return (entries.find(row => row.id === saved) || entries.find(row => row.racewear) || entries[0])?.id;
  }
  async function dress(id, modelId) {
    if (screen.value !== 'lobby' || tab.value !== 'achievements' || id !== showcaseCharacterId.value ||
        !outfits(id).some(m => m.id === modelId)) return;
    try { localStorage.setItem(wardrobeKey(id), modelId); } catch { return showToast('当前浏览器无法保存服装'); }
    outfitRevision.value++;
    await mountTrophyStage();
  }
  const sampleAnims = ref([]);

  // Account / Profile
  const profile = identity.load();
  const userIdentity = computed(() => identity.identity(bootstrap.value?.identity));

  // Solo setup config
  const soloCfg = reactive({
    play: 'standard', // 'standard' | 'challenge' | 'race' (chorus race)
    count: 10,
    lives: 1,
    answerMode: 'choice', // 'choice' | 'blind'
    timeLimit: 10,
    okeEnabled: false,
  });

  // Active solo round state
  const run = ref(null);
  const soloTimeLimits = computed(() => isIdentify ? identifyTimeLimits(activeMode.value) : [10, 5, 2, 0]);
  const practiceMode = computed(() => run.value ? run.value.config.timeLimit === 0 : soloCfg.timeLimit === 0);
  const soloHasOke = computed(() => run.value?.config?.mode === 'chara-solo' && Boolean(run.value?.question?.okeToken));
  const displayQuestion = ref(null); // stays populated during reveal so 4 choices stay in place!
  const phase = ref('idle'); // 'idle' | 'listen' | 'answer' | 'reveal' | 'finish'
  const selectedIds = ref([]);
  const blindQuery = ref('');
  const blindCursor = ref(0);
  const blindOpen = ref(false);
  const blindShake = ref(false);
  const blindInputEl = ref(null);
  const roundHistory = ref([]);
  const lastReveal = ref(null);
  const remainingSec = ref(0);
  const totalAnswerSec = ref(10);
  const historyLoading = ref(false);
  let historyTicket = 0;
  let historyTimer = 0;
  const listenProgress = ref(0);
  const audioLoading = ref(false);
  const soloCanAnswer = computed(() => !busy.value && ['listen', 'answer'].includes(phase.value) &&
    (run.value?.practice || (remainingSec.value > 0 &&
      (totalAnswerSec.value - remainingSec.value) * 1000 >= (displayQuestion.value?.minimumAnswerMs || 0))));
  const audioProgress = ref(0);
  const needsPlaybackGesture = ref(false);
  const audioEnded = ref(false);
  const audioPositionSec = ref(0);
  const replayLoading = ref(false);
  const playingCompareId = ref('');
  const currentStreak = ref(0);
  const judgeBurst = ref(null); // { grade, streak, pointsDelta }
  let phaseTimer = 0;
  let burstTimer = 0;
  let finishTimer = 0;
  let warmTimer = 0;
  let toastTimer = 0;
  let restoringSolo = false;
  let roundStartedAt = 0;
  let playSeq = 0;
  let pendingSubmission;
  let pendingAnswerMeta = null;
  let recovery = new AbortController();

  // Leaderboard
  const rankQuery = reactive({ mode: 'overall', play: 'standard', timeLimit: 10, answerMode: 'choice', count: 10, lives: 1 });
  const rankTimeLimits = computed(() => isIdentify && rankQuery.mode !== 'overall'
    ? identifyTimeLimits(rankQuery.mode).filter(Boolean) : [10, 5, 2]);
  const rankRows = ref([]);
  const rankBox = ref(null);
  const rankLoading = ref(false);
  const rankError = ref('');
  let rankRequest = 0;
  let rankAbort;

  // 3D Stage & Visualizer refs
  const lobbyPetEl = ref(null);
  const arenaPetEl = ref(null);
  const trophyStageEl = ref(null);
  const vizCanvasEl = ref(null);
  const guestCompanion = window.umaLobbyCompanion || 'daringtact';
  const lobbyCompanion = computed(() => {
    return [userIdentity.value.favoriteCharacterId, 'daringtact', guestCompanion].find(id => wardrobe.value.has(id)) ||
      modelCatalog.value[0]?.characterId || guestCompanion;
  });
  const trophyReady = ref(false);
  const showcaseCharacterId = ref(null);
  const favoriteCharacters = computed(() => (bootstrap.value?.selfPickRoster ?? bootstrap.value?.umaRoster ?? []).map(c => c.id));
  const showcaseCharacters = computed(() => [...new Set([
    userIdentity.value.favoriteCharacterId, ...(profile.stats?.collected || []), 'specialweek',
    ...wardrobe.value.keys(),
  ])].filter(id => wardrobe.value.has(id)));
  let trophyRequest = 0;
  const chart = computed(() => {
    const rows = roundHistory.value;
    let longest = 0, start = 0, slow = rows[0], streak = 0;
    for (const row of rows) {
      if (row.elapsedMs > slow.elapsedMs) slow = row;
      streak = row.correct ? streak + 1 : 0;
      if (streak > longest) { longest = streak; start = row.index + 1 - streak; }
    }
    const segment = chartPage.value;
    const step = Math.max(1,Math.ceil(rows.length/10));
    const shown = segment ? rows.slice(segment.index-1,segment.end) : step===1 ? rows :
      Array.from({length:Math.ceil(rows.length/step)},(_,i)=>{
        const group=rows.slice(i*step,(i+1)*step);
        return {index:group[0].index,end:group[group.length - 1].index,correct:group.every(r=>r.correct),
          elapsedMs:Math.max(...group.map(r=>r.elapsedMs))};
      });
    return {rows:shown,start,longest,slow:slow?.index};
  });
  function locateRound(index) {
    if (!index) return;
    chartPage.value = null;
    chartOpen.value = false;
    expandedReviewIndex.value = 's-' + index;
    reviewPage.value = index-1;
    nextTick(()=>document.getElementById('review-'+index)?.scrollIntoView({block:'center'}));
  }
  const race = computed(() => {
    const n = roundHistory.value.length;
    const endless = run.value?.config.play === 'challenge';
    const total = endless ? 10 : (run.value?.config.count || 10);
    const done = phase.value === 'reveal' || phase.value === 'finish';
    const start = endless ? Math.max(0, Math.floor((n - Number(done)) / 5) * 5 - 5) : 0;
    const segments = Array.from({ length: total }, (_, i) => {
      const index = start + i;
      const row = roundHistory.value[index];
      return row ? (row.correct ? 'hit' : 'miss') : index === n && !done ? 'current' : '';
    });
    return { start, segments };
  });
  const activePetCharId = ref(null);
  let petStage = null;
  function greetCompanion(actor) { companionStage.greet(actor); }
  let trophyStage = null;
  let visualizer = null;

  // ---- Computed helpers ----
  const activeMode = computed(() => (track.value === 'song' ? 'song' : charaSource.value));
  const identifyType = computed({
    get: () => (screen.value === 'room' && roomState.value?.config?.mode || activeMode.value).slice('identify-'.length),
    set: type => setIdentifyType(type),
  });
  function setIdentifyType(type) {
    if (!isIdentify || !identifyTypes.includes(type) || screen.value !== 'lobby') return;
    charaSource.value = 'identify-' + type;
    reactLobbyPanel();
  }
  function setRankMode(type) {
    if (!isIdentify) return;
    if (type === 'overall') rankQuery.mode = type;
    else if (identifyTypes.includes(type)) rankQuery.mode = 'identify-' + type;
  }
  watch(() => rankQuery.mode, mode => {
    if (isIdentify && mode !== 'overall' && !rankTimeLimits.value.includes(rankQuery.timeLimit))
      rankQuery.timeLimit = identifyDefaultTimeLimit(mode);
  }, { flush: 'sync' });
  const poolStats = computed(() => bootstrap.value?.pools || {});
  const activePoolCount = computed(() => {
    const mode = activeMode.value;
    const p = mode === 'song' && practiceMode.value && bootstrap.value?.practiceSongPool ?
      bootstrap.value.practiceSongPool : poolStats.value[mode];
    const minimum = soloCfg.answerMode === 'choice' ? 4 : soloCfg.play === 'race' ? 2 : 1;
    const key = mode === 'chara-solo' ? soloCfg.timeLimit + ':' + minimum : soloCfg.timeLimit;
    if (p?.available?.[key] != null) return p.available[key];
    return typeof p === 'number' ? p : (p?.recordings ?? p?.count ?? 0);
  });

  const achievementList = computed(() => evaluateAchievements({ ...profile.stats, confusion: profile.confusion }, profile.achievements, isIdentify));
  const unlockedAchievements = computed(() => achievementList.value.filter(a => a.unlocked));

  const highestRankLevel = computed(() => profile.stats?.ability?.level || '');

  const activePetInfo = computed(() => {
    const id = activePetCharId.value;
    const c = id ? charMetaMap.get(id) : null;
    const isOshi = Boolean(id && userIdentity.value.favoriteCharacterId === id);
    return {
      id: id || '',
      name: c?.zh || c?.ja || '特别周',
      main: c?.main || '#1ca35a',
      sub: c?.sub || '#e59812',
      av: c?.av || '',
      isOshi,
    };
  });

  const timeProgressPct = computed(() => {
    if (practiceMode.value) return listenProgress.value * 100;
    const total = Math.max(0.1, totalAnswerSec.value || 1);
    return Math.max(0, Math.min(100, (remainingSec.value / total) * 100));
  });

  const isUrgent = computed(() => phase.value !== 'reveal' && !audioLoading.value && remainingSec.value > 0 && remainingSec.value <= 2.5);

  const roomCtrl = createRoomController({
    api, audio, identity, profile, userIdentity, activeMode, soloCfg,
    screen, blindQuery, blindOpen, finishBlindPress, questionAudio, prepareChoiceImages, showToast, syncPetMount,
  });
  const {
    roomCanAnswer,
    roomLive, roomReveal, roomListError, roomListLoading, publicRooms, roomJoinCode, roomState, roomSubmitted, roomConfirmed, roomRemainingSec, isRoomSpectator, roomReady, roomNeedsGesture,
    roomFinishIntro, roomTimeLimits, roomHasBot, canAddBot, canRemoveBot, botActionPending, addBot, removeBot,
    spectatorMuted, roomCreate, nicknameDraft, guestFavoriteDraft, nicknameError, nicknamePrompt, savingNickname,
    loadPublicRooms, closeNicknameModal, confirmNickname, openSiteLogin,
    createRaceRoom, roomBusy, canStartRoom, joinRoomByCode, restoreRoomFromUrl, resumeRoomAudio, submitRoomAnswer, sendRoomAction, copyRoomInvite, skipRoomFinish,
  } = roomCtrl;
  watch(()=>roomState.value?.status,()=>{seatDetail.value=null;});

  const locked = computed(() => {
    if (screen.value === 'room') {
      const state = roomState.value;
      return roomFinishIntro.value || (state?.status === 'finished' && !!roomReveal.value) ||
        (state?.status === 'running' && state.round === state.roundCount && roomSubmitted.value);
    }
    if (screen.value === 'result') return Boolean(finishError.value);
    return screen.value === 'arena' && (run.value?.status === 'finished' || phase.value === 'finish' || !!pendingSubmission && busy.value);
  });
  const confirmText = computed(() => {
    if (confirmAction.value === 'restart') return '本局进度将清空，重新出题';
    const room = roomState.value;
    if (!room) return '本局不计入排行和历史战绩';
    const host = room.hostId === room.clientId;
    if (room.status === 'waiting' && host) return '房间将关闭，所有人返回大厅';
    if (room.status !== 'running' || isRoomSpectator.value) return '你将返回大厅';
    if (room.players <= 2) return '剩余人数不足，比赛将结束且不记成绩';
    return host ? '房主将转交，个人成绩不保留' : '本局个人成绩不保留';
  });
  function requestAction(action) {
    if (locked.value || (action === 'restart' && screen.value !== 'arena')) return;
    if (screen.value === 'result') return exitSoloGame(false);
    confirmAction.value = action;
  }
  async function confirmLeave() {
    const action = confirmAction.value;
    confirmAction.value = '';
    if (!action || locked.value) return;
    if (screen.value === 'room') return sendRoomAction('leave');
    if (screen.value !== 'arena') return;
    if (await exitSoloGame() && action === 'restart') await startSoloGame();
  }
  watch([screen, locked, () => roomState.value?.status], () => { confirmAction.value = ''; });

  // Tabs are navigable destinations. Keep just one temporary entry above the
  // current tab for gameplay and nested panels, never one per question.
  const battlePath = location.pathname;
  const tabs = ['solo', 'multi', 'rank', 'achievements'];
  const tabDirection = ref(0);
  const entryTab = new URLSearchParams(location.search).get('tab') || 'solo';
  const localPanels = Vue.shallowReactive(new Set());
  const showInstall = ref(false);
  const phoneWeb = !device.installed && mobileBrowser();
  Vue.provide('battleBackPanels', localPanels);
  const identifyDemo = ref(null);
  const closeIdentifyDemo = () => { identifyDemo.value = null; };
  async function openIdentifyDemo(type) {
    if (!isIdentify) return;
    identifyDemo.value = { type, loading:true };
    const request = identifyDemo.value;
    try { request.demo = await api.identifyExample(type); }
    catch { request.error = true; }
    finally { request.loading = false; }
  }
  watch(identifyDemo, (demo, _, cleanup) => {
    if (!demo) return;
    localPanels.add(closeIdentifyDemo);
    cleanup(() => localPanels.delete(closeIdentifyDemo));
  }, { flush:'sync' });
  const loadAlbum = id => api.identifyAlbum(id);
  const loadExample = (type, id) => api.identifyExample(type, id);
  const discoveries = computed(() => {
    if (!userIdentity.value.account_id) return {};
    if (profile.discoveries) return profile.discoveries;
    const boot = bootstrap.value;
    return boot?.identity?.account_id === userIdentity.value.account_id ? boot.discoveries || {} : {};
  });
  const joinPanel = computed(() => screen.value === 'lobby' && tab.value === 'multi' &&
    multiPanel.value === 'join' && matchMedia('(max-width:820px)').matches);
  const hasPanel = computed(() => Boolean(showInstall.value || localPanels.size || player.panel || player.picture ||
    seatDetail.value != null || showFormula.value || chartOpen.value || expandedReviewIndex.value ||
    infoDetail.value || nicknamePrompt.value || joinPanel.value ||
    (tab.value === 'achievements' && collectionOpen.value) ||
    (tab.value === 'rank' && rankQuery.mode !== 'overall' && rankFiltersOpen.value)));
  const needsLayer = computed(() => screen.value !== 'lobby' || hasPanel.value);
  let historyReady = false;
  let returning = false;
  function writeEntry(kind, currentTab, replace = false) {
    const url = new URL(location.href);
    url.searchParams.delete('room');
    url.searchParams.delete('tab');
    if (kind === 'layer' && roomState.value) url.searchParams.set('room', roomState.value.code);
    else if (currentTab !== 'solo') url.searchParams.set('tab', currentTab);
    const state = { ...history.state, umaBattle: kind, battleTab: currentTab };
    if (replace) history.replaceState(state, '', url);
    else history.pushState(state, '', url);
  }
  function seedLobbyHistory(initialTab) {
    if (historyReady) return;
    historyReady = true;
    if (history.state?.umaBattle) return;
    writeEntry('lobby', 'solo', true);
    if (initialTab !== 'solo') writeEntry('lobby', initialTab);
  }
  function syncBattleHistory() {
    if (!historyReady || returning || location.pathname !== battlePath) return;
    const layered = history.state?.umaBattle === 'layer';
    if (needsLayer.value) {
      writeEntry('layer', tab.value, layered);
    } else if (layered && tab.value !== history.state.battleTab) {
      writeEntry('lobby', tab.value, true);
    } else if (layered) {
      returning = true;
      history.back();
    } else if (tab.value !== history.state?.battleTab) {
      writeEntry('lobby', tab.value);
    }
  }
  function closeBattleOverlay() {
    if (showInstall.value) showInstall.value = false;
    else if (confirmAction.value) confirmAction.value = '';
    else if (player.picture) player.closePreview();
    else if (localPanels.size) [...localPanels].pop()();
    else if (infoDetail.value) infoDetail.value = null;
    else if (expandedReviewIndex.value) expandedReviewIndex.value = null;
    else if (seatDetail.value != null) seatDetail.value = null;
    else if (showFormula.value) showFormula.value = false;
    else if (chartOpen.value) chartOpen.value = false;
    else if (player.panel === 'match') player.backHistory();
    else if (player.panel === 'card' && player.contacts.length) void player.credits();
    else if (player.panel) player.close();
    else if (nicknamePrompt.value) closeNicknameModal();
    else if (joinPanel.value) multiPanel.value = 'create';
    else if (tab.value === 'achievements') collectionOpen.value = false;
    else if (tab.value === 'rank') rankFiltersOpen.value = false;
  }
  function onBattlePopState(event) {
    const state = event.state;
    if (!historyReady || location.pathname !== battlePath || !state?.umaBattle || !tabs.includes(state.battleTab)) return;
    // Keep the site's route loader out of in-game navigation.
    event.stopImmediatePropagation();
    if (returning) {
      returning = false;
      syncBattleHistory();
      return;
    }
    if (!needsLayer.value) {
      tab.value = state.battleTab;
      // Forward navigation cannot reactivate a submitted result or a departed room.
      if (state.umaBattle === 'layer') writeEntry('lobby', tab.value, true);
      return;
    }
    goBack();
  }
  function goBack() {
    if (accountModal.open) return closeAccountModal();
    if (confirmAction.value || hasPanel.value) closeBattleOverlay();
    else if (roomFinishIntro.value) skipRoomFinish();
    else if (screen.value === 'arena' && phase.value === 'finish') showFinishedResult();
    else if (locked.value) showToast('请等待本局结算完成');
    else if (screen.value === 'room' && roomState.value?.status === 'finished') void sendRoomAction('leave');
    else if (screen.value !== 'lobby') requestAction('leave');
    else returnFromLobby({
      active:tab.value, initial:entryTab, installed:device.installed, hall:device.installed?device.hallPath:null,
      visit:id=>{tab.value=id;},
    });
    syncBattleHistory();
  }
  watch([displayQuestion, () => roomState.value?.round], () => { choiceCursor.value = -1; });
  function stopReview() {
    speechTrack.value = null;
    reviewPlayback?.abort();
    reviewAudio.stop();
    playingCompareId.value = '';
  }
  watch([screen, () => roomState.value?.status, roomLive], stopReview, { flush:'sync' });

  // Mode preferences belong to the local setup, never to a room we join.
  function preferences(group, state, fields) {
    const key = () => 'uma.battle.setup.' + group + '.' + activeMode.value;
    const defaults = { ...state };
    let reading = false;
    const restore = () => {
      if (restoringSolo && group === 'solo') return;
      reading = true;
      try {
        const saved = JSON.parse(localStorage.getItem(key()) || '{}');
        for (const [field, allowed] of Object.entries(fields)) {
          const values = Vue.unref(allowed);
          const fallback = isIdentify && field === 'timeLimit'
            ? identifyDefaultTimeLimit(activeMode.value, group === 'multi') : defaults[field];
          state[field] = values.includes(saved?.[field]) ? saved[field] : fallback;
        }
        if (group === 'solo' && state.play === 'race' && activeMode.value !== 'chara-solo') state.play = 'standard';
      } catch {
        for (const field of Object.keys(fields)) state[field] = defaults[field];
      } finally { reading = false; }
    };
    watch(activeMode, restore, { immediate:true, flush:'sync' });
    watch(state, () => {
      if (reading || restoringSolo || screen.value !== 'lobby' || loading.value || tab.value !== group) return;
      try { localStorage.setItem(key(), JSON.stringify(state)); } catch {}
    }, {flush:'sync'});
  }
  const common = {count:[10,30], answerMode:['choice','blind']};
  preferences('solo', soloCfg, {...common, timeLimit:soloTimeLimits, play:['standard','challenge','race'], lives:[1,3], okeEnabled:[true,false]});
  // Room visibility belongs to the host across all question types.
  try {
    const visibility = localStorage.getItem('uma.battle.listed');
    roomCreate.listed = visibility === null
      ? !['song','chara-solo','chara-voice'].some(mode =>
        JSON.parse(localStorage.getItem('uma.battle.setup.multi.' + mode) || '{}')?.listed === false)
      : visibility === 'true';
  } catch { roomCreate.listed = false; }
  watch(() => roomCreate.listed, value => {
    try { localStorage.setItem('uma.battle.listed', String(value)); } catch {}
  }, {flush:'sync'});
  preferences('multi', roomCreate, {...common, timeLimit:roomTimeLimits, capacity:[2,3,4]});
  watch(soloTimeLimits, limits => {
    if (!limits.includes(soloCfg.timeLimit)) soloCfg.timeLimit = identifyDefaultTimeLimit(activeMode.value);
  }, { immediate: true, flush: 'sync' });

  const splitClock = computed(() => {
    const room = screen.value === 'room';
    const config = room ? roomState.value?.config : run.value?.config;
    if (isIdentify || config?.answerMode !== 'blind' || !config.timeLimit) return null;
    const total = room ? roomState.value.answerLimitSec : totalAnswerSec.value;
    const extra = total - config.timeLimit;
    if (!(extra > 0)) return null;
    const remaining = room ? roomRemainingSec.value : remainingSec.value;
    const listening = remaining > extra;
    const seconds = listening ? remaining - extra : remaining;
    return {
      listening, seconds, listen: config.timeLimit, extra,
      percent: Math.max(0, Math.min(100, seconds * 100 / (listening ? config.timeLimit : extra))),
    };
  });

  const blindIndexes = Vue.shallowRef();
  const lineSearch = computed(() => {
    const question = screen.value === 'room' ? roomState.value?.question : displayQuestion.value;
    return question?.clue?.bank ? createSelectionSearch(question.clue.bank) : null;
  });
  const identifySearch = computed(() => {
    if (!isIdentify || !bootstrap.value) return null;
    if (lineSearch.value) return lineSearch.value;
    const mode = screen.value === 'room' ? roomState.value?.config?.mode : activeMode.value;
    const roles = (poolStats.value[mode]?.answers || []).map(({ id }) => charInfo(id)).filter(Boolean);
    return createSelectionSearch(roles.map(({ id, zh, ja, en, av, main }) => ({ id, zh, ja, en, av, main })));
  });
  const blindCandidates = computed(() => {
    const indexes = blindIndexes.value;
    if (!indexes || !blindQuery.value.trim()) return [];
    const room = screen.value === 'room';
    const song = (room ? roomState.value?.config?.mode : activeMode.value) === 'song';
    const search = song ? (!room && practiceMode.value ? indexes.practice : indexes.song) : identifySearch.value || indexes.roles;
    const results = [];
    for (const { row, field, range } of search(blindQuery.value)) {
      if (!room && selectedIds.value.includes(row.id)) continue;
      results.push({
        id:row.id, label:song ? row.label : row.zh || row.ja, sub:song ? row.zh || row.album_name : isIdentify ? (row.ja !== row.zh ? row.ja : '') : row.cv_zh,
        av:row.av, cover:row.cover, color:row.main,
        labelRange:field === (song ? 'label' : 'zh') ? range : undefined,
        subRange:field === (song ? 'zh' : isIdentify ? 'ja' : 'cv_zh') ? range : undefined,
      });
    }
    return results;
  });

  const blindResult = computed(() => {
    const room = screen.value === 'room';
    const state = room ? roomState.value : run.value;
    const result = room ? state?.lastResult : lastReveal.value;
    const expected = (room ? roomReveal.value : result)?.expected || [];
    const album = state?.config.mode === 'song';
    const describe = (id, label) => {
      const phrase = result?.detail?.type === 'reverse' && result.detail.lines?.find(line => line.id === id);
      if (phrase) return {id, label:phrase.zh || phrase.ja, sub:charName(phrase.characterId)};
      if (isIdentify && /^line-/.test(id)) return {id, label:player.answerLabel(id,result)};
      const meta = album ? songInfo(id) : charInfo(id);
      return { id, album, label:gameText(label || (album ? meta?.title : charName(id)) || id),
        image:pictures.attrs(album ? meta?.cover : meta?.av, album ? null : id), sub:gameText(album ? meta?.zh : isIdentify ? meta?.ja : meta?.cv_zh) };
    };
    const groups = [
      {title:'你的答案', time:!state?.practice && result?.elapsedMs && !result.timedOut ? (result.elapsedMs / 1000).toFixed(2)+' 秒' : '',
        items:(result?.answers || []).map(id=>({...describe(id),tone:expected.some(e=>e.id===id)?'ok':'bad'}))},
      {title:'正确答案', listen:!isIdentify, items:expected.map(({id,label})=>({...describe(id,label),tone:'ok'}))},
    ];
    return isIdentify && result?.correct ? groups.slice(0,1) : groups;
  });

  const revealSongCover = computed(() => {
    const rev = lastReveal.value;
    if (!rev) return '';
    if (rev.detail?.cover_preview) return rev.detail.cover_preview;
    const firstId = rev.expected?.[0]?.id;
    const optCover = displayQuestion.value?.options?.find(o => o.id === firstId)?.cover;
    return optCover || songMetaMap.get(firstId)?.cover || rev.detail?.cover || '';
  });

  const revealCharacters = computed(() => {
    if (!lastReveal.value) return [];
    if (Array.isArray(lastReveal.value.detail?.characters) && lastReveal.value.detail.characters.length) {
      return lastReveal.value.detail.characters;
    }
    return (lastReveal.value.expected || []).map(ans => {
      const c = charInfo(ans.id);
      return {
        character_id: ans.id,
        label: ans.label,
        av: c?.av || '',
        main: c?.main || '#1ca35a',
        voice_actor_id: lastReveal.value.detail?.voice_actor_id || null,
        voice_actor_name: lastReveal.value.detail?.voice_actor_name || null,
        voice_actor_avatar: lastReveal.value.detail?.voice_actor_avatar || '',
      };
    });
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
      play: cfg.play, lives: cfg.lives,
    });
    const modeLabel = identifyLabel(cfg.mode) || { song: '猜歌曲', 'chara-solo': '猜角色Solo', 'chara-voice': '猜角色语音' }[cfg.mode] || gameName;
    const playLabel = { standard: `常规赛${cfg.count}题`, challenge: `挑战赛${cfg.lives}命`, race: '合唱赛' }[cfg.play] || '';
    const bestStreak = practiceMode.value ? 0 : roundHistory.value.reduce((acc, row) => {
      const cur = row.correct ? acc.cur + 1 : 0;
      return { cur, max: Math.max(acc.max, cur) };
    }, { cur: 0, max: 0 }).max;
    const maxSec = Math.max(cfg.timeLimit, ...roundHistory.value.map(r => (r.elapsedMs || 0) / 1000));
    return {
      config: cfg,
      title: `${modeLabel} ${playLabel}`,
      nickname: run.value.nickname || userIdentity.value.nickname || '游客',
      dateText: new Date(run.value.finishedAt ?? Date.now()).toLocaleDateString('zh-CN'),
      score: run.value.score,
      practice: practiceMode.value,
      correct: run.value.correct,
      played: run.value.played,
      accuracy: rated.accuracy,
      averageMs: rated.averageMs,
      bestStreak, personalBest: run.value.personalBest,
      maxSec,
      ratingLevel: practiceMode.value ? '' : rated.level,
      ratingIndex: rated.index,
      rankIconUrl: rated.level && !practiceMode.value ? rankIconFor(rated.level) : '',
      rated,
      rounds: roundHistory.value,
    };
  });

  // ---- Basic utilities ----
  function showToast(msg) {
    clearTimeout(toastTimer);
    toast.value = msg;
    toastTimer = setTimeout(() => { if (toast.value === msg) toast.value = ''; }, 2400);
  }

  function rankIconFor(level) {
    return rankIcons.value[level] || `/media/battle/ranks/${String(level || 'g').toLowerCase()}.png`;
  }

  function charInfo(id) { return charMetaMap.get(id) || null; }

  function clueUrl(question) {
    if (question?.clue?.kind !== 'layer' || !question.audioToken) return null;
    return api.audioUrl(question.audioToken, {release:question.mediaRelease}) + '&prefetch=1';
  }
  function cluePicture(question, fallback) {
    if (!fallback && question?.clue?.target) {
      const id = question.clue.target;
      return pictures.attrs(charInfo(id)?.av, id);
    }
    const url = clueUrl(question);
    const cached = pictures.cached(url);
    if (cached) return {src:cached};
    return pictures.attrs(fallback || url);
  }

  async function prepareChoiceImages(question, config, signal) {
    const clue = clueUrl(question);
    const choices = question.clue?.type === 'reverse' ? [{id:question.clue.target}] : (question.options || []);
    if (!choices.length && !clue) return;
    const album = config.mode === 'song';
    const load = () => Promise.all([...(clue ? [pictures.prepare(clue)] : []), ...choices.map(option => {
      const url = album ? option.cover || songInfo(option.id)?.cover : charInfo(option.id)?.av;
      if (!url) throw new PictureLoadError();
      return pictures.prepare(url, album ? null : option.id);
    })]);
    // Rooms already retry media as a group. A solo outage must not skip the question.
    const started = performance.now();
    for (let attempt = 0; ; attempt++) {
      try { return await load(); }
      catch (error) {
        if (!signal || attempt >= 2 || performance.now() - started >= 6000) throw error;
        if (!await retryDelay(2 + 2 * attempt, signal)) return;
      }
    }
  }
  function charName(id) { const c = charMetaMap.get(id); return c ? (c.zh || c.ja || id) : id; }
  function songInfo(id) { return songMetaMap.get(id) || null; }
  function voiceCatLabel(cat) { return VOICE_CAT_LABEL[cat] || cat || '语音'; }
  function formatLyric(text) { return String(text || '').replace(/\s*\n+\s*/g, ' / '); }

  function toggleTheme() {
    setGameTheme(theme, theme.value === 'dark' ? 'light' : 'dark', true);
  }

  const compareTokens = computed(() => new Map(
    (phase.value === 'reveal' ? lastReveal.value?.detail?.compareOptions || [] : [])
      .filter(option => option.audioToken).map(option => [option.id, option.audioToken])
  ));

  function optionStateClass(optId) {
    if (phase.value !== 'reveal' || !lastReveal.value) {
      return { selected: selectedIds.value.includes(optId) };
    }
    const expectedIds = (lastReveal.value.expected || []).map(e => e.id);
    const pickedIds = lastReveal.value.answers || [];
    const isRight = expectedIds.includes(optId);
    const isWrongPick = pickedIds.includes(optId) && !isRight;
    return {
      selected: pickedIds.includes(optId),
      'is-correct': isRight,
      'is-wrong': isWrongPick,
      'is-dimmed': !isRight && !isWrongPick,
    };
  }

  // ---- 3D Stage & Visualizer ----
  function pickAnim(index = 0) {
    const list = sampleAnims.value;
    if (!list.length) return '';
    return list[index % list.length];
  }

  function modelEntryFor(characterId) {
    if (!modelCatalog.value.length) return null;
    if (characterId) {
      const entries = outfits(characterId);
      if (screen.value === 'lobby' && ['solo', 'achievements'].includes(tab.value)) {
        const selected = selectedOutfit(characterId);
        return entries.find(row => row.id === selected) || null;
      }
      return entries.find(row => row.racewear) || entries[0] || null;
    }
    const spw = modelCatalog.value.find(m => m.characterId === 'specialweek');
    return spw || modelCatalog.value[0];
  }

  function petSpecFor(characterId, expression = 'normal', animIndex = 0) {
    const entry = modelEntryFor(characterId);
    if (!entry) return null;
    return {
      id: entry.id,
      characterId: entry.characterId,
      label: entry.label,
      modelUrl: entry.assetUrl || api.url('model', { id: entry.id }),
      animUrl: pickAnim(animIndex),
      expression,
    };
  }

  const companionStage = createCompanionStage({
    inLobby: () => screen.value === 'lobby',
    canIdle: () => screen.value === 'lobby' && tab.value === 'solo',
    loadStage,
    getSpec: petSpecFor,
    getAnimation: pickAnim,
    getAnimations: () => sampleAnims.value,
    beatClock: () => audio.beatClock?.(),
    getContext: target => target === trophyStageEl.value ? 'trophy' : 'pet',
    onStage: value => { petStage = value; },
    onActive: id => { activePetCharId.value = id; },
    onProgress: detail => {
      if (stageProgress.value < 92) stageProgress.value = 68 + Math.floor(23 * detail.fraction);
    },
  });

  async function mountPetIn(target, id = lobbyCompanion.value, expression = 'normal', animation = 0) {
    if (!target?.isConnected || !modelCatalog.value.length) return;
    if (stageProgress.value < 100) stageProgress.value = 68;
    await companionStage.mount(target, id || lobbyCompanion.value, expression, animation);
    stageError.value = '';
  }

  async function syncPetMount(id) {
    await nextTick();
    const target = screen.value === 'arena' ? arenaPetEl.value :
      screen.value === 'lobby' && tab.value === 'solo' ? lobbyPetEl.value : null;
    try { await mountPetIn(target, id); }
    catch { stageError.value = '3D 角色加载失败'; }
  }

  async function warmCast(ids, ticket) {
    if (!petStage || !ids?.length || navigator.connection?.saveData) return;
    const stage = petStage;
    const solo = screen.value === 'arena';
    const batch = solo ? 1 : 2;
    for (let i = 0; i < ids.length && ticket === playSeq && !stage.disposed; i += batch) {
      if (solo && phase.value === 'reveal') return;
      await Promise.all(ids.slice(i, i + batch).map(id => stage.preload(petSpecFor(id)?.modelUrl)));
    }
  }

  async function revealActors(ids, mood, animation) {
    await companionStage?.reveal(ids, mood, animation);
  }

  async function mountTrophyStage() {
    const request = ++trophyRequest;
    trophyReady.value = false;
    await nextTick();
    if (request !== trophyRequest || !trophyStageEl.value || !modelCatalog.value.length) return;
    if (!showcaseCharacters.value.includes(showcaseCharacterId.value)) {
      showcaseCharacterId.value = showcaseCharacters.value.includes(lobbyCompanion.value)
        ? lobbyCompanion.value : showcaseCharacters.value[0];
    }
    const id = showcaseCharacterId.value;
    try {
      await mountPetIn(trophyStageEl.value, id, 'starry');
      if (request !== trophyRequest) return;
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
      if (request !== trophyRequest || !trophyStageEl.value) return;
      trophyStage = petStage;
      trophyReady.value = petStage?.actors[0]?.characterId === id;
      if (!trophyReady.value) {
        showcaseCharacterId.value = petStage?.actors[0]?.characterId;
        trophyReady.value = Boolean(showcaseCharacterId.value);
        showToast('角色暂时无法载入');
      }
      const roster = showcaseCharacters.value;
      void warmCast(roster.slice(roster.indexOf(id) + 1, roster.indexOf(id) + 3), playSeq);
    } catch { if (request === trophyRequest && trophyStageEl.value) stageError.value = '3D 角色加载失败'; }
  }

  async function enterStage() {
    stageError.value = '';
    stageProgress.value = 40;
    await nextTick();
    try {
      if (tab.value === 'achievements') await mountTrophyStage();
      else if (screen.value === 'arena' || tab.value === 'solo') {
        await syncPetMount();
        if (phase.value === 'reveal' && lastReveal.value) {
          const res = lastReveal.value;
          const ids = res.detail?.answer ? [res.detail.answer].flat() : activeMode.value === 'song' ? res.detail?.characters?.map(c => c.character_id) : res.expected?.map(e => e.id);
          if (ids?.length) await revealActors(ids, res.correct ? 'starry' : 'dizzy', res.correct ? 1 : 2);
        }
      }
      if (petStage) {
        stageProgress.value = 92;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const entrySequence = playSeq;
        clearTimeout(warmTimer);
        warmTimer = setTimeout(() => {
          if (petStage && !petStage.disposed && screen.value === 'lobby' && entrySequence === playSeq)
            void warmCast(showcaseCharacters.value.slice(0, 2), entrySequence);
        }, 1800);
        for (const url of [pickAnim(1), pickAnim(2)].filter(Boolean)) void petStage.loadClip(url);
      }
    } finally { stageProgress.value = 100; }
  }

  const activeAchievement = ref(null);
  const achFilter = ref('all');
  const expandedReviewIndex = ref(null);
  const reviewDetail = computed(()=>{
    const key = expandedReviewIndex.value;
    if (!key) return null;
    if (typeof key==='object') return key;
    const n = Number(key.slice(2));
    if (!key.startsWith('r-')) return roundHistory.value.find(row=>row.index===n);
    const room = roomState.value;
    const round = room?.roundHistory?.find(row => row.round === n);
    const own = room?.personalReviews?.[n];
    if (!round || !own) return round;
    return { ...round, answers:own.answers, correct:own.correct, timedOut:own.timedOut, rejection:own.rejection, stage:own.stage,
      detail:{...round.detail, alternatives:own.alternatives, lines:own.lines || round.detail?.lines, pairResults:own.pairResults} };
  });

  async function trainMode(index) {
    tab.value='solo';
    await nextTick();
    if (isIdentify) setIdentifyType(identifyGroups[index-1]?.types[0]);
    else if (index===1) track.value='song';
    else {
      charaSource.value=index===3?'chara-voice':'chara-solo';
      track.value='chara';
    }
    soloCfg.play=!isIdentify && index===4?'race':'standard';
    soloCfg.answerMode='choice';
    if (!soloCfg.timeLimit) soloCfg.timeLimit=10;
    reactLobbyPanel();
  }
  function reactLobbyPanel() {
    companionStage.reactPanel();
  }

  function reactTrophyAchievement(ach) {
    activeAchievement.value = ach || null;
    if (ach?.unlocked) {
      trophyStage?.setMood?.('cheer', pickAnim(1));
    } else {
      trophyStage?.setMood?.('think');
    }
  }

  watch([screen,displayQuestion,roomLive,roomReveal], () => { infoDetail.value = null; });
  watch(screen, () => { chartOpen.value = false; reviewPage.value = 0; chartPage.value = null; expandedReviewIndex.value = null; showFormula.value = false; });
  const finalists = computed(() => (roomState.value?.lanes || [])
    .filter(lane => lane.role === 'player')
    .sort((a, b) => a.place - b.place));

  const roomSeats = computed(() => (roomState.value?.lanes || [])
    .filter(l => l.role === 'player').sort((a,b) => a.seat - b.seat));
  const raceRows = computed(() => roomSeats.value.map(lane => {
    const result = roomReveal.value?.outcomes.find(o=>o.id===lane.id);
    const order = result?.answerOrder ?? lane.answerOrder;
    const state = lane.offline ? '离线' : result ? (result.rejection ? '未计分' : result.timedOut ? '超时' : result.correct ? '答对' : '答错') :
      order ? '第'+order+'答' : lane.answered ? '已交卷' : !roomLive.value ? '准备中' : isIdentify ? '看题中' : '听音中';
    return {...lane, result, state, order, percent: Math.min(100,100*lane.meters / roomState.value.goalMeters)};
  }));
  const seatCharacter = lane => {
    const id = lane.isBot ? lane.characterId : lane.favoriteCharacterId || lane.characterId;
    return id && outfits(id).length ? id : 'daringtact';
  };
  function roomAvatar(id) {
    const seat = roomSeats.value.find(lane => lane.id === id);
    return seat && (seat.avatarUrl || charInfo(seatCharacter(seat))?.av);
  }
  const roomAnswerArt = computed(() => {
    const first = roomReveal.value?.expected?.[0];
    return first && (roomState.value.config.mode === 'song'
      ? roomReveal.value.detail?.cover_preview || first.cover || songInfo(first.id)?.cover
      : charInfo(first.id)?.av);
  });
  const roomCast = computed(() => roomSeats.value.map(l => l.id + '/' + seatCharacter(l)).join('|'));
  const roomHasModels = computed(() => roomSeats.value.some(l => outfits(seatCharacter(l)).length));
  watch([screen, roomCast, roomFinishIntro, () => roomState.value?.status,
    () => roomReveal.value?.round, roomHasModels, arenaPetEl], async () => {
    const room = roomState.value;
    if (screen.value !== 'room' || !room || !arenaPetEl.value) {
      if (!roomFinishIntro.value && phase.value !== 'finish') petStage?.setFinishTrack(false);
      return;
    }
    const finish = roomFinishIntro.value;
    const seats = finish ? finalists.value : roomSeats.value;
    const outcomes = roomReveal.value?.outcomes;
    const specs = seats.flatMap((lane, slot) => {
      const id = seatCharacter(lane);
      if (!id || !outfits(id).length) return [];
      const result = outcomes?.find(row => row.id === lane.id);
      const mood = !result ? 'normal' : result.correct ? 'happy' : 'downcast';
      const move = result ? (result.correct ? 1 : 6) + slot : slot;
      return [{ ...petSpecFor(id, mood, move), slot, seats: seats.length }];
    });
    if (!specs.length) {
      if (finish) roomCtrl.skipRoomFinish();
      return;
    }
    const target = arenaPetEl.value;
    if (roomState.value?.code !== room.code || target !== arenaPetEl.value) return;
    let activeStage;
    try {
      activeStage = await companionStage.setActors(target, specs, 'room');
      if (!activeStage) return;
    }
    catch {
      if (screen.value === 'room' && roomState.value?.code === room.code) {
        stageError.value = '3D 角色加载失败';
        if (finish) roomCtrl.skipRoomFinish();
      }
      return;
    }
    if (!finish || !roomFinishIntro.value || roomState.value?.code !== room.code) return;
    if (!activeStage.actors.length) return roomCtrl.skipRoomFinish();
    const gaps = seats.map(lane => lane.behindLengths ?? 0);
    const elapsed = roomCtrl.finishElapsed();
    activeStage.setFinishTrack(true, { dark: theme.value === 'dark', gaps, elapsed });
    roomCtrl.armFinish(3540 - elapsed);
  }, { flush: 'post' });
  let reviewPlayback;
  function replayRoom(round) {
    const room = roomState.value?.code;
    if (!room || roomState.value.status !== 'finished') return;
    return playReview('room-' + round, () => api.roomAction({ room, action: 'replay', round }));
  }

  function toggleReviewRow(key) {
    expandedReviewIndex.value = expandedReviewIndex.value === key ? null : key;
  }

  function axisTiers(id) {
    if (!id?.startsWith('axis-')) return [];
    return achievementList.value.filter(a=>a.id.startsWith(id.slice(0,-1)));
  }
  const filteredAchievements = computed(() => {
    const list = achievementList.value.filter(a=>{
      if (!a.id.startsWith('axis-')) return true;
      const tiers=axisTiers(a.id);
      return a===(tiers.slice().reverse().find(item=>item.unlocked)||tiers[0]);
    });
    const category = id => /^(race-|room-|spectator|last-place)/.test(id) ? 'room' :
      /^(challenge|fast|streak|rating|short|perfect|chorus|duet|blind)/.test(id) ? 'race' : 'listening';
    if (achFilter.value !== 'all') return list.filter(a => category(a.id) === achFilter.value);
    return list;
  });

  watch(achFilter, () => {
    const group = filteredAchievements.value;
    reactTrophyAchievement(group.find(item => item.unlocked) || group[0]);
  });

  async function selectShowcaseCharacter(id) {
    if (!showcaseCharacters.value.includes(id)) return false;
    showcaseCharacterId.value = id;
    await mountTrophyStage();
    trophyStage?.setMood?.('happy', pickAnim(0));
    return true;
  }

  function mountVisualizer() {
    visualizer?.dispose();
    visualizer = null;
    if (!vizCanvasEl.value) return;
    visualizer = new BattleVisualizer(vizCanvasEl.value, audio, {
      onEnergy: e => { petStage?.setEnergy(e); },
    });
    if (screen.value === 'room') visualizer.updateState({ active: !(isRoomSpectator.value && spectatorMuted.value) });
  }

  watch(spectatorMuted, muted => {
    if (screen.value === 'room') visualizer?.updateState({ active: !(isRoomSpectator.value && muted) });
  });
  watch(vizCanvasEl, mountVisualizer, { flush: 'post' });
  // ---- Initial Bootstrap ----
  watch([activeMode, bootstrap], ([mode, boot]) => {
    if (mode === 'chara-voice' && (boot?.pools?.[mode]?.pending || boot?.pools?.[mode]?.failed)) void loadVoiceSummary();
  });
  async function loadVoiceSummary() {
    const pools = bootstrap.value.pools;
    if (pools['chara-voice']?.loading) return;
    pools['chara-voice'] = { pending: true, loading: true };
    try { pools['chara-voice'] = await api.request('voice-summary'); }
    catch { pools['chara-voice'] = { failed: true, recordings: 0 }; }
  }

  let metadataRequest = 0;
  async function loadMetadata() {
    const request = ++metadataRequest;
    loading.value = true;
    errorMsg.value = '';
    needsPlaybackGesture.value = false;
    try {
      const prefetched = window.umaBattleBoot;
      window.umaBattleBoot = null;
      const [boot] = await Promise.all([
        prefetched || api.bootstrap(),
        umaAccount?.session,
        window.UmaSearch.ready(),
      ]);
      if (request !== metadataRequest) return;
      if (!boot || typeof boot !== 'object') throw new Error(gameName + '资料加载失败');
      if (boot.practiceSongPool?.answerIds) {
        const byId = new Map((boot.pools?.song?.answers || []).map(item => [item.id, item]));
        boot.practiceSongPool.answers = boot.practiceSongPool.answerIds.map(id => byId.get(id)).filter(Boolean);
      }
      // Index only the public pools, before the timer can start. Reveal metadata stays separate.
      const songs = boot.pools?.song?.answers || [];
      const practice = boot.practiceSongPool?.answers || songs;
      const song = createSelectionSearch(songs, { song:true });
      blindIndexes.value = {
        roles:createSelectionSearch(boot.umaRoster || []), song,
        practice:practice.length === songs.length && practice.every((row,i) => row.id === songs[i].id)
          ? song : createSelectionSearch(practice, { song:true }),
      };
      bootstrap.value = boot;
      rankIcons.value = boot.rankIcons || {};
      modelCatalog.value = (boot.models || []).map(m => ({ ...m }));
      sampleAnims.value = (boot.animations || []).filter(url => !/music03_loop|fn_youre_a_winner|nod|bow_loop/i.test(url));
      for (const s of [...(boot.pools?.song?.answers || []), ...(boot.practiceSongPool?.answers || [])]) {
        songMetaMap.set(s.id, { ...s, cast: boot.pools?.song?.casts?.[s.id] || boot.practiceSongPool?.casts?.[s.id], title: s.label, aliases: [s.label, ...(s.aliases || [])] });
      }
      for (const c of (boot.umaRoster || [])) charMetaMap.set(c.id, c);
      for (const c of (boot.selfPickRoster || [])) if (!charMetaMap.has(c.id)) charMetaMap.set(c.id, c);
      if (!isIdentify && (boot.pools?.['chara-solo']?.recordings || 0) === 0 && (boot.pools?.song?.recordings || 0) > 0) {
        track.value = 'song';
      }
      const params = new URLSearchParams(location.search);
      const target = params.get('room') ? 'multi' : params.get('tab');
      if (tabs.includes(target)) tab.value = target;
      if (params.get('room')) {
        roomJoinCode.value = params.get('room');
        multiPanel.value = 'join';
        await roomCtrl.restoreRoomFromUrl(params.get('room'));
      } else if (tab.value === 'solo') {
        // A stale release hint is a background lookup, not a prerequisite for the lobby.
        const lookup = discoverSolo(boot);
        if (boot.soloRecovery || savedSolo().runId) await lookup;
      }
      seedLobbyHistory(tab.value);
      syncBattleHistory();
    } catch (e) {
      if (request === metadataRequest) errorMsg.value = !bootstrap.value
        ? '暂时无法加载题库' : e.message || '暂时无法进入房间';
    } finally {
      if (request !== metadataRequest) return;
      loading.value = false;
      if (tab.value === 'rank') void loadLeaderboard();
      void loadPublicRooms();
      await enterStage();
    }
  }

  // Watch oshi changes when /api/account/me resolves asynchronously after page boot
  watch(() => userIdentity.value.favoriteCharacterId, () => {
    if (screen.value === 'lobby' && tab.value === 'solo' && !loading.value && modelCatalog.value.length) {
      syncPetMount(lobbyCompanion.value);
    }
  });

  // ---- Solo Gameplay ----
  function questionAudio(tokens, config) {
    const playToEnd = tokens.playToEnd === true;
    const source = { playToEnd, release: tokens.mediaRelease };
    return {
      tracks: (tokens.audioTokens || [tokens.audioToken]).filter(Boolean).map(t => api.audioUrl(t, source)),
      oke: tokens.okeToken ? api.audioUrl(tokens.okeToken, source) : undefined,
      seconds: config.timeLimit, speech: config.mode === 'chara-voice',
      tempo: tokens.tempo, startSec: tokens.startSec,
      segment: 'window',
      ...(playToEnd ? { playToEnd,
        expectedDuration: config.mode === 'song' ? tokens.durationSec : undefined } : {}),
    };
  }

  const storageKey = isIdentify ? 'uma.identify.' : 'uma.battle.';
  const soloKey = storageKey + 'solo.v1';
  const previousReleaseKey = storageKey + 'solo.release';
  function clearReleaseHint(release) {
    try {
      if (release && localStorage.getItem(previousReleaseKey) === release) localStorage.removeItem(previousReleaseKey);
    } catch {}
  }
  const soloRecovery = ref(null);
  const recoveryBusy = ref(false);
  const recoveryError = ref('');
  const soloNotice = ref('');
  const endedSolo = new Set(['solo_transferred', 'solo_discarded_elsewhere', 'solo_discarded', 'run_not_found']);
  function endStaleSolo(error, runId) {
    if (!endedSolo.has(error.code)) return false;
    if (run.value?.runId === runId && run.value.status === 'running' && screen.value === 'arena') {
      busy.value = false;
      void exitSoloGame(false);
      soloNotice.value = error.message;
    }
    return true;
  }
  async function checkActiveSolo() {
    const current = run.value;
    if (document.hidden || current?.status !== 'running' || screen.value !== 'arena') return;
    try { await api.checkSolo(current.runId, api.sessionRelease); }
    catch (error) { endStaleSolo(error, current.runId); }
  }
  let restoredStart;
  let practiceTimer;
  async function keepPractice() {
    const state = run.value;
    if (!state?.practice || state.status === 'finished' || document.hidden || busy.value) return;
    try {
      const data = await api.soloState(state.runId, true);
      if (state === run.value && data.question?.questionId === state.question?.questionId) Object.assign(state.question, data.question);
    } catch (error) {
      if (run.value === state && error.code === 'run_not_found') await exitSoloGame();
    }
  }
  function rememberSolo() {
    // A tab may disappear while the previous server is draining. Keep only its release identifier.
    try {
      if (run.value?.status === 'running' && api.sessionRelease) localStorage.setItem(previousReleaseKey, api.sessionRelease);
    } catch {}
    try {
      if (!run.value) sessionStorage.removeItem(soloKey);
      else sessionStorage.setItem(soloKey, JSON.stringify({
        runId: run.value.runId, release: api.sessionRelease,
        pending: pendingSubmission ? { question: displayQuestion.value, answers: pendingSubmission, ...pendingAnswerMeta } : null,
        reveal: phase.value === 'reveal' ? displayQuestion.value : null,
      }));
    } catch { /* Storage may be unavailable in private browsing. */ }
  }

  function sameRound(a, b) {
    return Boolean(a?.questionId && a.questionId === b?.questionId && a.roundNonce === b.roundNonce);
  }

  function savedSolo() {
    try { return JSON.parse(sessionStorage.getItem(soloKey)) || {}; } catch { return {}; }
  }

  function progressOf(choice) {
    const { runId, played, handoffs, question } = choice;
    return { runId, played, handoffs, questionId: question?.questionId,
      roundNonce: question?.roundNonce, issuedAt: question?.issuedAt ?? null };
  }

  async function discoverSolo(boot, previous = null) {
    const ticket = startTicket;
    const saved = previous || savedSolo();
    let candidate = boot?.soloRecovery;
    let release = boot?.mediaRelease;
    if (boot && !candidate && !saved.runId) {
      try {
        const prior = localStorage.getItem(previousReleaseKey);
        if (prior && prior !== release && /^[0-9a-f]{40}$/.test(prior)) saved.release = prior;
      } catch {}
    }
    // Most visits have no pending game. Reuse the private bootstrap response.
    if (!boot || (!candidate && saved.release) || (saved.runId && saved.runId !== candidate?.runId)) {
      let state;
      try { state = await api.soloRecovery(saved.runId, saved.release); }
      catch (error) {
        if (![404,410].includes(error.status)) {
          // Keep local progress on an inconclusive probe. A confirmed run in the
          // current release remains resumable even if the old slot is offline.
          if (!boot) throw error;
          if (!candidate) return;
        }
      }
      if (ticket !== startTicket || screen.value !== 'lobby' || (boot && tab.value !== 'solo')) return;
      if (state?.notice) soloNotice.value = state.notice;
      if (state?.recovery || (state?.runId === saved.runId && state?.played > 0)) {
        candidate = state.recovery || state;
        release = state.mediaRelease ?? saved.release;
      } else if (state || !candidate) clearReleaseHint(saved.release);
    }
    if (ticket !== startTicket || screen.value !== 'lobby') return;
    recoveryError.value = '';
    soloRecovery.value = null;
    if (!candidate) {
      if (saved.runId) try { sessionStorage.removeItem(soloKey); } catch {}
      return;
    }
    const choice = { ...candidate, release };
    if (choice.status === 'finished') {
      try { await restoreSolo(choice); }
      catch (error) {
        if (!boot) throw error;
        // Offer the existing recovery action when the result cannot be opened automatically.
        if (ticket === startTicket && screen.value === 'lobby' && tab.value === 'solo') soloRecovery.value = choice;
      }
      return;
    }
    soloRecovery.value = choice;
  }

  async function decideSolo(discard) {
    const choice = soloRecovery.value;
    if (!choice || recoveryBusy.value) return;
    recoveryBusy.value = true;
    recoveryError.value = '';
    try {
      if (discard) {
        await api.finishSolo({ ...progressOf(choice), abandon: true, discard: true }, choice.release ?? null);
        clearReleaseHint(choice.release);
        if (savedSolo().runId === choice.runId) try { sessionStorage.removeItem(soloKey); } catch {}
      } else {
        if (!isIdentify) void audio.resume().catch(() => {});
        if (!await restoreSolo(choice)) showToast('这局已结束或过期');
      }
      if (soloRecovery.value === choice) soloRecovery.value = null;
    } catch (error) {
      if (soloRecovery.value !== choice) return;
      if (error.code === 'solo_progress_changed' || error.code === 'solo_transferred') {
        try {
          await discoverSolo(null, choice);
          if (soloRecovery.value) recoveryError.value = '另一页面更新了对局进度，请重新确认。';
          else if (screen.value === 'lobby') showToast('这局已结束');
        } catch { recoveryError.value = '进度刷新失败，请重试'; }
      } else if ([404,410].includes(error.status)) {
        soloRecovery.value = null;
        showToast(error.message);
      } else recoveryError.value = '暂时无法确认对局状态，请检查网络后重试。';
    } finally { recoveryBusy.value = false; }
  }

  async function restoreSolo(choice = savedSolo()) {
    const ticket = startTicket;
    if (!choice.runId) return false;
    const local = savedSolo();
    const saved = local.runId === choice.runId ? local : {};
    let state;
    try { state = await api.resumeSolo(progressOf(choice), choice.release, choice.otherDevice); }
    catch (error) {
      if (ticket !== startTicket) return false;
      api.sessionRelease = undefined;
      if (![403, 404, 410].includes(error.status)) throw error;
      try { sessionStorage.removeItem(soloKey); } catch {}
      return false;
    }
    if (ticket !== startTicket || screen.value !== 'lobby') return false;
    api.sessionRelease = state.mediaRelease ?? choice.release;
    run.value = state;
    roundHistory.value = state.history || saved.history || [];
    if (!state.practice) currentStreak.value = roundHistory.value.reduce((n, row) => row.correct ? n + 1 : 0, 0);
    restoringSolo = true;
    try {
      track.value = state.config.mode === 'song' ? 'song' : 'chara';
      if (track.value === 'chara') charaSource.value = state.config.mode;
      Object.assign(soloCfg, state.config);
    } finally { restoringSolo = false; }
    screen.value = 'arena';
    displayQuestion.value = state.question || saved.reveal || {};
    const question = state.question;
    restoredStart = state.practice || question?.issuedAt == null ? null :
      question.issuedAt - (state.clockOffset ?? (state.serverTime ?? Date.now()) - performance.now());
    const pending = sameRound(saved.pending?.question, question) && Array.isArray(saved.pending.answers);
    const previous = [state.lastQuestion, saved.pending?.question, saved.reveal, roundHistory.value[roundHistory.value.length - 1]]
      .find(item => sameRound(item, state.lastResult));
    if (previous && !pending) {
      displayQuestion.value = previous;
      totalAnswerSec.value = previous.answerLimitSec || state.config.timeLimit;
      remainingSec.value = Math.max(0, totalAnswerSec.value - state.lastResult.elapsedMs / 1000);
      lastReveal.value = state.lastResult;
      selectedIds.value = state.lastResult.answers || [];
      phase.value = 'reveal';
      lastAnswerAt = Date.now();
      rememberSolo();
      if (!loading.value) void syncPetMount();
      return true;
    }
    if (state.status === 'finished') {
      busy.value = false;
      await finalizeSoloRun();
      return true;
    }
    phase.value = 'prepare';
    if (pending) {
      busy.value = false;
      selectedIds.value = saved.pending.answers;
      void submitSoloAnswer(saved.pending.answers, saved.pending.answerMs, saved.pending.partial);
      return true;
    }
    totalAnswerSec.value = question.answerLimitSec;
    if (isIdentify) {
      await playCurrentQuestion(question, state.config);
      return true;
    }
    if (state.config.timeLimit === 0) {
      restoredStart = null;
      needsPlaybackGesture.value = true;
      return true;
    }
    const update = () => {
      remainingSec.value = Math.max(0, question.answerLimitSec -
        (restoredStart == null ? 0 : (performance.now() - restoredStart) / 1000));
      if (!remainingSec.value && !busy.value) void submitSoloAnswer([]);
    };
    needsPlaybackGesture.value = true;
    if (restoredStart != null) phaseTimer = window.setInterval(update, 100);
    update();
    return true;
  }

  function setSoloTimeLimit(seconds) {
    if (!soloTimeLimits.value.includes(seconds)) return false;
    soloCfg.timeLimit = seconds;
    return true;
  }

  let startTicket = 0;
  async function startSoloGame() {
    if (busy.value || closingSolo.value || soloRecovery.value || soloNotice.value || loading.value) return;
    const origin = screen.value;
    if (origin !== 'lobby' && origin !== 'result') return;
    const previousRelease = api.sessionRelease;
    if (origin === 'result') {
      stopReview();
      playingCompareId.value = '';
      audio.stop();
    }
    const ticket = ++startTicket;
    busy.value = true;
    errorMsg.value = '';
    needsPlaybackGesture.value = false;
    finishError.value = '';
    try {
      if (!isIdentify) {
        if (soloCfg.timeLimit === 0) void audio.resume().catch(() => {});
        else await audio.resume();
      }
      if (ticket !== startTicket || screen.value !== origin) return;
      petStage?.triggerReadyPose();
      const data = await api.startSolo({
        clock: 'ready',
        mode: activeMode.value,
        play: soloCfg.play,
        count: soloCfg.count,
        lives: soloCfg.lives,
        answerMode: soloCfg.answerMode,
        timeLimit: soloCfg.timeLimit,
        nickname: userIdentity.value.nickname || '游客',
      });
      if (ticket !== startTicket || screen.value !== origin) {
        void api.finishSolo({ runId: data.runId, abandon: true }, data.mediaRelease ?? null).catch(() => {});
        return;
      }
      api.sessionRelease = data.mediaRelease;
      if (origin === 'result' && run.value?.runId) api.dismissSolo(run.value.runId, previousRelease);
      restoredStart = null;
      run.value = data;
      phase.value = 'prepare';
      displayQuestion.value = data.question;
      roundHistory.value = [];
      rememberSolo();
      lastReveal.value = null;
      currentStreak.value = 0;
      judgeBurst.value = null;
      screen.value = 'arena';
      await nextTick();
      await playCurrentQuestion(data.question, data.config);
    } catch (e) {
      if (ticket === startTicket && e.code === 'solo_recovery_required') {
        busy.value = false;
        if (origin === 'result') await exitSoloGame(false);
        try { await discoverSolo(null, {}); }
        catch { errorMsg.value = '未能读取上局进度，请重试'; }
      } else if (ticket === startTicket && !roomCtrl.nameConflict(e, startSoloGame)) errorMsg.value = e.message || '无法开始对局';
    } finally {
      if (!pendingSubmission && ticket === startTicket) busy.value = false;
    }
  }

  async function refreshAudio(round, question) {
    if (!isIdentify && (question.playToEnd || question.issuedAt != null)) {
      try {
        Object.assign(question, await api.renewAudio({ ...round, track: 'all' }));
        return;
      } catch (error) {
        if (error.code !== 'stale_round') throw error;
      }
    }
    const state = await api.soloState(round.runId);
    if (sameRound(question, state.question)) Object.assign(question, state.question);
    return state;
  }

  const historyClue = computed(() => {
    const question = screen.value === 'room' ? roomState.value?.question || roomState.value?.submittedQuestion : displayQuestion.value;
    return question?.clue?.type === 'history' ? question.clue : null;
  });
  const historyCount = computed(() => historyClue.value?.clues.length || 0);
  const historyHint = computed(() => {
    const clue = historyClue.value;
    if (!clue) return '';
    return '线索 ' + historyCount.value + ' / ' + clue.clueCount + (clue.stepMs ? ' · 速度奖励' : '');
  });
  const historyScore = computed(() => {
    const clue = historyClue.value;
    if (!clue?.stepMs) return;
    const remaining = screen.value === 'room' ? roomRemainingSec.value : remainingSec.value;
    const fraction = Math.min(1, remaining * 1000 / (clue.stepMs * clue.clueCount));
    return Math.round(69 * (.6 * (clue.clueCount - historyCount.value) / (clue.clueCount - 1) + .4 * fraction));
  });

  function clearHistoryClues() {
    clearTimeout(historyTimer);
    historyTicket++;
    historyLoading.value = false;
  }

  function scheduleHistoryClue(retry = false) {
    const clue = historyClue.value;
    if (!clue?.stepMs || historyCount.value >= clue.clueCount) return;
    // Schedule against the round clock so a slow response cannot delay later steps.
    const delay = roundStartedAt + historyCount.value * clue.stepMs - performance.now();
    historyTimer = window.setTimeout(nextHistoryClue, retry ? 450 : Math.max(100, delay + 25));
  }

  async function nextHistoryClue() {
    const question = displayQuestion.value;
    if (screen.value !== 'arena' || phase.value !== 'answer' || historyLoading.value ||
        question?.clue?.type !== 'history' || !run.value?.runId || historyCount.value >= question.clue.clueCount) return;
    const ticket = ++historyTicket;
    historyLoading.value = true;
    try {
      const result = await api.identifyClue({
        runId:run.value.runId, questionId:question.questionId, roundNonce:question.roundNonce,
        ...(run.value.practice ? { next:1 } : {}),
      });
      if (ticket !== historyTicket || result.questionId !== question.questionId || result.roundNonce !== question.roundNonce) return;
      if (result.clue.clues.length > historyCount.value) question.clue = result.clue;
      scheduleHistoryClue();
    } catch (error) {
      if (ticket !== historyTicket || error.code === 'stale_round') return;
      if (run.value.practice) showToast('线索加载失败，请重试');
      else scheduleHistoryClue(true);
    } finally {
      if (ticket === historyTicket) historyLoading.value = false;
    }
  }

  function searchIdentify(query) {
    return (identifySearch.value?.(query) || []).map(({row}) => ({id:row.id, label:row.zh || row.ja, av:row.av}));
  }

  function matchElapsedMs() { return screen.value === 'room' ? roomCtrl.elapsedMs() : soloElapsedMs(); }
  function submitMatch(ids, pressedMs) {
    if (!isIdentify || identifyType.value !== 'match' || !Array.isArray(ids) || ids.length !== 3 || new Set(ids).size !== 3) return false;
    const elapsed = pressedMs ?? matchElapsedMs();
    if (screen.value === 'room') {
      submitRoomAnswer(ids, elapsed);
    } else {
      submitSoloAnswer(ids, elapsed);
    }
    return true;
  }

  async function playCurrentQuestion(question, config, replacements = 0) {
    if (!question) return;
    const seq = ++playSeq;
    petStage?.retainDownloads([petSpecFor(lobbyCompanion.value)?.modelUrl]);
    const runId = run.value.runId;
    const round = { runId, questionId: question.questionId, roundNonce: question.roundNonce };
    let resumedAt = restoredStart;
    const returning = restoredStart != null;
    let playbackStartedAt = null;
    pendingSubmission = null;
    clearTimers();
    const signal = recovery.signal;
    const active = () => !signal.aborted && seq === playSeq && screen.value === 'arena' && run.value?.runId === runId;
    audio.stop({ keepPrefetch: true });
    displayQuestion.value = question;
    if (arenaPetEl.value) {
      void mountPetIn(arenaPetEl.value, lobbyCompanion.value, 'think', 0)
        .catch(() => { if (active()) stageError.value = '3D 角色加载失败'; });
    }
    selectedIds.value = [];
    blindQuery.value = '';
    blindCursor.value = 0;
    blindOpen.value = false;
    lastReveal.value = null;
    judgeBurst.value = null;
    playingCompareId.value = '';
    phase.value = 'prepare';
    rememberSolo();
    audioLoading.value = true;
    audioProgress.value = 0;
    needsPlaybackGesture.value = false;
    retryPictures.value = false;
    audioEnded.value = false;
    audioPositionSec.value = 0;
    replayLoading.value = false;

    const listenMs = config.timeLimit * 1000;
    const answerSec = question.answerLimitSec || config.timeLimit;
    const answerMs = answerSec * 1000;
    totalAnswerSec.value = answerSec;
    remainingSec.value = answerSec;
    listenProgress.value = 0;

    visualizer?.resetEnvelope();
    visualizer?.updateState({ active: false, phase: 'listen', listenProgress: 0 });

    if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.blur?.();
    }

    audio.setOkeVolume(config.mode === 'chara-solo' && soloCfg.okeEnabled ? 0.65 : 0);

    for (let attempt = 0; active(); attempt++) {
      let preparingMedia = false;
      try {
        if (attempt) {
          if (!await retryDelay(attempt - 1, signal)) return;
          const state = await refreshAudio(round, question);
          if (!active()) return;
          if (state?.question && !sameRound(round, state.question)) {
            run.value = state;
            return playCurrentQuestion(state.question, config, replacements + 1);
          }
        }
        if (resumedAt != null && performance.now() - resumedAt >= answerMs) {
          audioLoading.value = false;
          busy.value = false;
          return submitSoloAnswer([]);
        }
        preparingMedia = true;
        const clip = questionAudio(question, config);
        const imagesReady = prepareChoiceImages(question, config, signal);
        if (isIdentify) {
          await imagesReady;
          if (!active()) return;
          preparingMedia = false;
          if (!question.playToEnd && resumedAt == null) {
            const ready = await api.readySolo(round);
            if (!active()) return;
            Object.assign(question, ready.question);
            playbackStartedAt = Number.isFinite(ready.clockOffset) ? question.issuedAt - ready.clockOffset : performance.now();
            const wait = playbackStartedAt - performance.now();
            if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));
          }
          audioEnded.value = true;
          break;
        }
        if (clip.playToEnd) {
          await imagesReady;
          if (!active()) return;
          const playback = await playPracticeAudio(clip, active);
          if (playback) break;
          continue;
        }
        await Promise.all([imagesReady, audio.prepare(clip, progress => { if (active()) audioProgress.value = progress; })]);
        if (!active()) return;
        preparingMedia = false;
        if (audio.context.state !== 'running') throw new DOMException('需要恢复播放', 'NotAllowedError');
        const ready = await api.readySolo(round);
        if (!active()) return;
        Object.assign(question, ready.question);
        const scheduled = Number.isFinite(ready.clockOffset) ? question.issuedAt - ready.clockOffset : resumedAt ?? performance.now();
        const delaySec = (scheduled - performance.now()) / 1000;
        if (returning && -delaySec >= config.timeLimit) {
          audioEnded.value = true;
          break;
        }
        const playback = await audio.playPrepared({
          ...clip,
          onEnded: () => {
            if (seq !== playSeq || phase.value === 'reveal') return;
            audioEnded.value = true;
            if (phase.value === 'listen') phase.value = 'answer';
            visualizer?.updateState({ active: false, phase: 'answer' });
          },
        }, delaySec, returning);
        if (playback) {
          playbackStartedAt = performance.now() - Math.max(0, audio.context.currentTime - playback.startsAt) * 1000;
          break;
        }
      } catch (error) {
        if (!active()) return;
        if (endStaleSolo(error, runId)) return;
        if (error.status === 403 || error.code === 'invalid_audio_token') {
          await checkActiveSolo();
          if (!active()) return;
        }
        if (error.name === 'NotAllowedError' || error instanceof PictureLoadError) {
          audioLoading.value = false;
          retryPictures.value = error instanceof PictureLoadError;
          needsPlaybackGesture.value = true;
          restoredStart = resumedAt;
          if (resumedAt != null) {
            phaseTimer = window.setInterval(() => {
              remainingSec.value = Math.max(0, (answerMs - performance.now() + resumedAt) / 1000);
              if (!remainingSec.value) void submitSoloAnswer([]);
            }, 100);
          }
          return;
        }
        if (resumedAt != null && performance.now() - resumedAt >= listenMs) {
          audioEnded.value = true;
          break;
        }
        const missingSong = config.mode === 'song' && error.status === 404;
        if (preparingMedia && resumedAt == null && (missingSong || error instanceof RangeError || attempt >= 2) && navigator.onLine) {
          const next = replacements < 3 && await api.skipSolo(round).catch(() => null);
          if (!active()) return;
          if (next?.question) {
            run.value = next;
            return playCurrentQuestion(next.question, config, replacements + 1);
          }
          audioLoading.value = false;
          needsPlaybackGesture.value = true;
          return;
        }
      }
    }
    if (!active()) return;
    restoredStart = null;
    audioLoading.value = false;
    phase.value = audioEnded.value ? 'answer' : 'listen';
    if (config.answerMode === 'blind') nextTick(() => blindInputEl.value?.focus());
    if (question.playToEnd) {
      void warmCast(run.value.stageCandidates, seq);
      audioProgress.value = 1;
      return;
    }

    roundStartedAt = resumedAt ?? playbackStartedAt ?? performance.now();
    if (isIdentify && question.clue?.type === 'history') scheduleHistoryClue();
    remainingSec.value = Math.max(0, answerSec - Math.max(0, performance.now() - roundStartedAt) / 1000);
    const submitAtMs = answerMs;
    const next = run.value.nextPrefetch;
    if (next && !isIdentify) audio.prefetch([...next.audioTokens, next.okeToken].filter(Boolean).map(token => api.audioUrl(token)));
    void warmCast(run.value.stageCandidates, seq);
    visualizer?.updateState({ active: true, phase: 'listen', okeVolume: audio.okeVolume });

    phaseTimer = window.setInterval(() => {
      if (seq !== playSeq || screen.value !== 'arena' || phase.value === 'reveal') {
        clearInterval(phaseTimer);
        return;
      }
      const elapsed = Math.max(0, performance.now() - roundStartedAt);
      const inListen = elapsed < listenMs && !audioEnded.value;
      if (!inListen && phase.value === 'listen') {
        phase.value = 'answer';
      }
      const rem = Math.max(0, (answerMs - elapsed) / 1000);
      if (!rem) finishBlindPress();
      remainingSec.value = rem;
      listenProgress.value = Math.min(1, elapsed / Math.max(1, listenMs));
      visualizer?.updateState({
        active: inListen,
        phase: inListen ? 'listen' : 'answer',
        listenProgress: listenProgress.value,
        answerProgress: inListen ? 0 : Math.min(1, (elapsed - listenMs) / Math.max(1, answerMs - listenMs)),
        remainingSec: rem,
        okeVolume: audio.okeVolume,
      });
      if (elapsed >= submitAtMs) {
        clearInterval(phaseTimer);
        submitSoloAnswer([]);
      }
    }, 16);
  }

  function playPracticeAudio(clip, active) {
    return audio.play({
      ...clip,
      onProgress({ positionSec, progress }) {
        if (!active()) return;
        audioPositionSec.value = positionSec;
        listenProgress.value = progress;
        visualizer?.updateState({ active: progress < 1, phase: 'listen',
          listenProgress: progress, okeVolume: audio.okeVolume });
      },
      onEnded() {
        if (!active()) return;
        audioEnded.value = true;
        if (phase.value === 'listen') phase.value = 'answer';
        visualizer?.updateState({ active: false, phase: 'answer' });
      },
      onError() {
        if (!active()) return;
        visualizer?.updateState({ active: false });
        void replayQuestionAudio(true);
      },
    });
  }

  async function replayQuestionAudio(resume = false) {
    if (!run.value?.question || busy.value || audioLoading.value || replayLoading.value || phase.value === 'reveal') return;
    if (phase.value === 'prepare') {
      if (!isIdentify) void audio.resume().catch(() => {});
      return playCurrentQuestion(run.value.question, run.value.config);
    }
    const signal = recovery.signal;
    const active = () => !signal.aborted && ['listen', 'answer'].includes(phase.value);
    const q = run.value.question;
    const round = { runId: run.value.runId, questionId: q.questionId, roundNonce: q.roundNonce };
    const elapsedSec = resume || needsPlaybackGesture.value ? audioPositionSec.value : 0;
    needsPlaybackGesture.value = false;
    replayLoading.value = true;
    audioEnded.value = false;
    try {
      for (let attempt = resume ? 1 : 0; active(); attempt++) {
        try {
          if (attempt) {
            if (!await retryDelay(attempt - 1, signal)) return;
            await refreshAudio(round, q);
            if (!active()) return;
          }
          const clip = questionAudio(q, run.value.config);
          if (q.playToEnd) {
            const playback = await playPracticeAudio({ ...clip, elapsedSec }, active);
            if (playback && active() && !audioEnded.value) phase.value = 'listen';
          } else {
            if (attempt) await audio.prepare(clip);
            if (!active()) return;
            if (splitClock.value && !splitClock.value.listening) return;
            await audio.play({
              ...clip, prepared: true,
              seconds: splitClock.value?.seconds ?? clip.seconds,
              onEnded: () => {
                if (!active()) return;
                audioEnded.value = true;
                visualizer?.updateState({ active: false });
              },
            });
            if (active()) visualizer?.updateState({ active: true });
          }
          return;
        } catch (error) {
          if (!active()) return;
          if (error.name === 'NotAllowedError') {
            needsPlaybackGesture.value = true;
            return;
          }
          if (error.code === 'run_not_found') return exitSoloGame();
          if (!q.playToEnd && attempt >= 2) return;
        }
      }
    } finally {
      if (!signal.aborted) replayLoading.value = false;
    }
  }

  function toggleOkeMix() {
    soloCfg.okeEnabled = !soloCfg.okeEnabled;
    audio.setOkeVolume(soloCfg.okeEnabled ? 0.65 : 0);
    visualizer?.updateState({ okeVolume: audio.okeVolume });
  }

  function toggleOption(optionId, pressedMs) {
    if (!soloCanAnswer.value) return;
    if (isIdentify && identifyType.value === 'match') return;
    const need = displayQuestion.value?.answerCount || 1;
    if (need === 1) {
      selectedIds.value = [optionId];
      submitSoloAnswer([optionId], pressedMs);
      return;
    }
    const idx = selectedIds.value.indexOf(optionId);
    if (idx >= 0) selectedIds.value.splice(idx, 1);
    else if (selectedIds.value.length < need) selectedIds.value.push(optionId);
    if (selectedIds.value.length === need) submitSoloAnswer([...selectedIds.value], pressedMs);
  }

  watch(blindQuery, () => { blindCursor.value = 0; }, {flush:'sync'});
  watch([blindCursor,blindQuery,blindOpen], () => {
    const item = document.querySelector('.bg-blind-menu .focused');
    if (!item) return;
    const box = item.parentElement;
    if (!blindCursor.value) box.scrollTop = 0;
    else if (item.offsetTop < box.scrollTop) box.scrollTop = item.offsetTop;
    else if (item.offsetTop + item.offsetHeight > box.scrollTop + box.clientHeight)
      box.scrollTop = item.offsetTop + item.offsetHeight - box.clientHeight;
  }, {flush:'post'});

  // A tap uses the time at contact. A drag belongs to the results list.
  let blindPress;
  function cancelBlindPress() { blindPress = null; }
  watch([screen, blindQuery, blindOpen, roomLive, displayQuestion], cancelBlindPress, {flush:'sync'});
  function beginBlindPress(event, cand) {
    if (!event.isPrimary || !(screen.value === 'room' ? roomCanAnswer.value : soloCanAnswer.value)) return;
    if (event.pointerType === 'mouse') return pickBlindCandidate(cand);
    const pressedMs = screen.value === 'room' ? roomCtrl.elapsedMs() : soloElapsedMs();
    blindPress = { cand, id:event.pointerId, x:event.clientX, y:event.clientY, pressedMs };
  }
  function moveBlindPress(event) {
    const press = blindPress;
    if (press && press.id === event.pointerId && Math.hypot(event.clientX-press.x,event.clientY-press.y) > 9) cancelBlindPress();
  }
  function finishBlindPress(event) {
    if (event) moveBlindPress(event);
    const press = blindPress;
    if (!press || (event && press.id !== event.pointerId)) return;
    cancelBlindPress();
    pickBlindCandidate(press.cand, press.pressedMs);
  }
  function pickBlindCandidate(cand, pressedMs) {
    if (!cand || (screen.value === 'room' ? !roomCanAnswer.value : !soloCanAnswer.value)) return;
    blindOpen.value = false;
    blindQuery.value = '';
    blindCursor.value = 0;
    if (screen.value === 'room') {
      submitRoomAnswer([cand.id], pressedMs);
    } else {
      toggleOption(cand.id, pressedMs);
    }
  }

  function onBlindKeydown(e) {
    if (e.isComposing || e.keyCode === 229 || e.repeat) return;
    if (isIdentify && identifyType.value === 'match') return;
    const list = blindCandidates.value;
    if (e.key === 'Escape') { blindOpen.value = false; return; }
    if (e.key === 'ArrowDown' && list.length) {
      e.preventDefault(); blindOpen.value = true; blindCursor.value = (blindCursor.value + 1) % list.length;
    } else if (e.key === 'ArrowUp' && list.length) {
      e.preventDefault(); blindOpen.value = true; blindCursor.value = (blindCursor.value - 1 + list.length) % list.length;
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (!blindOpen.value) return;
      if (list[blindCursor.value]) {
        pickBlindCandidate(list[blindCursor.value]);
      } else if (blindQuery.value.trim()) {
        blindShake.value = true;
        showToast('未找到匹配项，请换关键字或拼音');
        setTimeout(() => { blindShake.value = false; }, 380);
      }
    }
  }

  function triggerJudgeBurst(res, streak) {
    clearTimeout(burstTimer);
    let grade = 'MISS';
    if (res.correct) {
      grade = res.playToEnd ? 'GOOD' : res.elapsedMs <= 1600 ? 'PERFECT' : res.elapsedMs <= 3600 ? 'GREAT' : 'GOOD';
    } else if (!res.timedOut) {
      grade = 'BAD';
    }
    judgeBurst.value = { grade, streak };
    burstTimer = window.setTimeout(() => { judgeBurst.value = null; }, 950);
  }

  let lastAnswerAt = 0;
  async function confirmAnswer(body, signal) {
    for (let attempt = 0; !signal.aborted; attempt++) {
      try {
        const data = await api.answerSolo(body);
        if (sameRound(body, data.lastResult)) return data;
      } catch (error) {
        if (signal.aborted) return;
        if (endStaleSolo(error, body.runId)) return;
        if (error.status === 400 && error.code !== 'round_still_open') {
          pendingSubmission = null;
          pendingAnswerMeta = null;
          selectedIds.value = [];
          phase.value = 'answer';
          rememberSolo();
          clearInterval(phaseTimer);
          if (run.value.practice || !totalAnswerSec.value || !body.answers.length) return;
          phaseTimer = window.setInterval(() => {
            if (signal.aborted || screen.value !== 'arena' || phase.value === 'reveal') {
              clearInterval(phaseTimer); return;
            }
            const remaining = Math.max(0, (totalAnswerSec.value * 1000 - (performance.now() - roundStartedAt)) / 1000);
            remainingSec.value = remaining;
            if (!remaining) { clearInterval(phaseTimer); void submitSoloAnswer([]); }
          }, 100);
          return;
        }
      }
      if (signal.aborted) return;
      phase.value = 'submitting';
      if (!await retryDelay(attempt, signal)) return;
      // Retry a lost timed press directly on the same nonce. The server
      // returns the original receipt if the response was lost on its way back.
      if (!attempt && body.answers.length && body.answerMs > 0) continue;
      try {
        const state = await api.soloState(body.runId);
        if (sameRound(body, state.lastResult)) return state;
        if (!sameRound(body, state.question)) break;
      } catch (error) {
        if (endStaleSolo(error, body.runId)) return;
      }
    }
    if (!signal.aborted) void exitSoloGame(false);
  }

  function soloElapsedMs() {
    return run.value?.practice ? 0 : Math.min(totalAnswerSec.value * 1000, Math.max(0, Math.round(performance.now() - roundStartedAt)));
  }
  async function submitSoloAnswer(answers, pressedMs, partialOverride) {
    if (!run.value || phase.value === 'reveal' || busy.value) return;
    clearTimers();
    audio.stop({ keepPrefetch: true });
    busy.value = true;
    restoredStart = null;
    const prevQuestion = displayQuestion.value || run.value.question;
    const seq = playSeq;
    const runId = run.value.runId;
    pendingSubmission = [...answers];
    const answerMs = pressedMs ?? soloElapsedMs();
    const partial = partialOverride ?? (!answers.length && selectedIds.value.length === 1 ? selectedIds.value[0] : undefined);
    pendingAnswerMeta = { answerMs, ...(partial ? { partial } : {}) };
    confirmAction.value = '';
    needsPlaybackGesture.value = false;
    rememberSolo();
    try {
      const data = await confirmAnswer({
        runId, questionId: prevQuestion.questionId, roundNonce: prevQuestion.roundNonce,
        answers: pendingSubmission,
        answerMs,
        partial,
      }, recovery.signal);
      if (!data || seq !== playSeq || screen.value !== 'arena') return;
      pendingSubmission = null;
      pendingAnswerMeta = null;
      lastAnswerAt = Date.now();
      const res = data.lastResult;
      run.value = data;
      lastReveal.value = res;
      selectedIds.value = [...(res.answers || [])];
      phase.value = 'reveal';
      visualizer?.updateState({ active: false, phase: 'reveal', remainingSec: 0 });

      if (!data.practice) currentStreak.value = res.correct ? currentStreak.value + 1 : 0;
      triggerJudgeBurst(res, currentStreak.value);
      device.pulse(res.correct ? 'hit' : 'miss');

      roundHistory.value.push({
        index: roundHistory.value.length + 1,
        questionId: res.questionId,
        roundNonce: res.roundNonce,
        correct: Boolean(res.correct),
        timedOut: Boolean(res.timedOut),
        elapsedMs: res.elapsedMs || 0,
        expected: res.expected || [],
        answers: res.answers || [],
        detail: res.detail || null,
        replayTokens: res.replayTokens || (res.detail?.replayToken ? [res.detail.replayToken] : []),
        rejection: res.rejection || null,
        playToEnd: Boolean(res.playToEnd),
        startSec: res.startSec ?? 0,
      });

      rememberSolo();
      if (data.config.mode === 'song' && res.expected?.[0] && res.detail) {
        const cur = songMetaMap.get(res.expected[0].id) || { id: res.expected[0].id, title: res.expected[0].label };
        songMetaMap.set(res.expected[0].id, { ...cur, ...res.detail });
      }


      // Morph 3D companion smoothly to answered Uma character
      const revealedIds = res.detail?.answer ? [res.detail.answer].flat() : data.config.mode !== 'song'
        ? (res.expected || []).map(item => item.id)
        : (res.detail?.characters || []).map(ch => ch.character_id);
      // Release bandwidth for the following clip as soon as the answer is known.
      petStage?.retainDownloads(revealedIds.slice(0, 2).map(id => petSpecFor(id)?.modelUrl));
      if (revealedIds.length) {
        void revealActors(revealedIds, res.correct ? 'starry' : 'dizzy', res.correct ? 1 : 2);
      } else {
        petStage?.setMood(res.correct ? 'starry' : 'dizzy', pickAnim(res.correct ? 1 : 2));
      }

    } finally {
      if (seq === playSeq) busy.value = false;
    }
  }

  async function advanceNextSoloRound() {
    if (!run.value || phase.value !== 'reveal') return;
    stopReview();
    audio.stop({ keepPrefetch: true });
    playingCompareId.value = '';
    errorMsg.value = '';
    needsPlaybackGesture.value = false;
    if (run.value.status === 'finished') return finalizeSoloRun();
    const state = run.value;
    if (Date.now() - lastAnswerAt >= 90000) {
      if (busy.value) return;
      busy.value = true;
      try {
        const refreshed = await api.soloState(state.runId);
        if (state !== run.value) return;
        Object.assign(state, refreshed);
      } catch (error) { if (endStaleSolo(error, state.runId) || state !== run.value) return; }
      finally { busy.value = false; }
    }
    return playCurrentQuestion(state.question, state.config);
  }

  async function finalizeSoloRun() {
    if (!run.value || busy.value || phase.value === 'finish') return;
    const seq = playSeq;
    busy.value = true;
    clearTimers();
    audio.stop();
    finishError.value = '';
    let finishCommitted = false;
    try {
      const signal = recovery.signal;
      let done;
      for (let attempt = 0; !signal.aborted; attempt++) {
        try {
          done = await api.finishSolo({ runId: run.value.runId });
          finishCommitted = true;
          break;
        } catch (error) {
          if (attempt >= 3 || [400, 403, 404, 409, 410].includes(error.status)) throw error;
          if (!await retryDelay(attempt, signal)) return;
        }
      }
      if (seq !== playSeq) return;
      run.value = done;
      clearReleaseHint(api.sessionRelease);
      if (done.careerChange?.after && profile.stats) profile.stats.ability=done.careerChange.after;
      try { sessionStorage.removeItem(soloKey); } catch {}
      if (!done.practice && userIdentity.value.kind === 'account') {
        void identity.flush();
      }
      // Every solo game gets the same one-run finish beat.  If the final
      // reveal was a chorus, collapse it to one actor for the finish line.
      const runner = lobbyCompanion.value;
      screen.value = 'arena';
      phase.value = 'finish';
      await nextTick();
      if (seq !== playSeq || phase.value !== 'finish') return;
      petStage?.reparent(arenaPetEl.value);
      if (!petStage || !modelEntryFor(runner)) return showFinishedResult();
      // Allow a slow model to load without consuming the celebration itself.
      finishTimer = window.setTimeout(showFinishedResult, 4000);
      await revealActors([runner], 'normal', 0);
      if (seq !== playSeq || phase.value !== 'finish') return;
      if (!petStage.actors.length) return showFinishedResult();
      petStage.setFinishTrack(true, { dark: theme.value === 'dark' });
      clearTimeout(finishTimer);
      finishTimer = window.setTimeout(showFinishedResult, 3300);
    } catch {
      if (seq !== playSeq) return;
      if (finishCommitted) {
        showFinishedResult();
        return;
      }
      finishError.value = '本局成绩待确认';
      screen.value = 'result';
    } finally {
      if (seq === playSeq) busy.value = false;
    }
  }

  function showFinishedResult() {
    if (screen.value !== 'arena' || !run.value) return;
    clearTimeout(finishTimer);
    petStage?.setFinishTrack?.(false);
    phase.value = 'idle';
    screen.value = 'result';
  }

  async function exitSoloGame(abandon = true) {
    if (screen.value === 'arena' && phase.value === 'reveal' && run.value?.status === 'finished' && !busy.value) return finalizeSoloRun();
    if (busy.value && phase.value === 'reveal' && run.value?.status !== 'finished') return;
    startTicket++;
    playSeq++;
    petStage?.retainDownloads();
    companionStage.cancel();
    petStage?.setFinishTrack?.(false);
    clearTimeout(finishTimer);
    pendingSubmission = null;
    pendingAnswerMeta = null;
    busy.value = false;
    needsPlaybackGesture.value = false;
    errorMsg.value = '';
    toast.value = '';
    clearTimers();
    audio.stop();
    selectedIds.value = [];
    const abandoned = run.value;
    if (screen.value === 'result' && abandoned?.runId) api.dismissSolo(abandoned.runId);
    run.value = null;
    restoredStart = null;
    rememberSolo();
    displayQuestion.value = null;
    lastReveal.value = null;
    phase.value = 'idle';
    screen.value = 'lobby';
    audioLoading.value = false;
    replayLoading.value = false;
    playingCompareId.value = '';
    if (abandon && abandoned?.status === 'running') {
      const release = api.sessionRelease;
      closingSolo.value = isIdentify;
      try {
        await api.finishSolo({ runId: abandoned.runId, abandon: true }, release);
        clearReleaseHint(release);
      }
      catch (e) {
        if (![404,410].includes(e.status)) {
          showToast('未能确认退出，请重新连接');
          await restoreFailedExit(abandoned);
          return false;
        }
      } finally {
        closingSolo.value = false;
      }
    }
    syncPetMount(lobbyCompanion.value);
    return true;
  }

  async function restoreFailedExit(abandoned) {
    if (screen.value !== 'lobby' || run.value) return;
    run.value = abandoned;
    rememberSolo();
    run.value = null;
    await restoreSolo();
  }

  function compareChoice(id) {
    if (isIdentify) return;
    if (screen.value === 'room') {
      if (roomLive.value || !roomReveal.value) return;
      const state = roomState.value;
      const round = roomReveal.value.round;
      return playReview(id, () => api.roomAction({ room:state.code, action:'replay', round, compareId:id }));
    }
    if (phase.value !== 'reveal' || !lastReveal.value) return;
    const { questionId, roundNonce } = lastReveal.value;
    const runId = run.value.runId;
    return playReview(id, () => api.replaySolo({ runId, questionId, roundNonce, compareId:id }));
  }
  function choose(id) {
    if (confirmAction.value) return;
    if (screen.value === 'room') return roomReveal.value ? compareChoice(id) : submitRoomAnswer([id]);
    return phase.value === 'reveal' ? compareChoice(id) : toggleOption(id);
  }
  function playHistory(match, row) {
    if (isIdentify) {
      expandedReviewIndex.value = {...row,detail:row.clip?.detail};
      return;
    }
    return playReview('past-' + match.runId + '-' + row.index, () => api.request('history/replay', {
      body:{runId:match.runId, round:row.index}
    }), null, match.config);
  }
  function seekLine(detail, at) {
    const row = reviewDetail.value || (screen.value==='room' ? roomReveal.value : lastReveal.value);
    if (!row || row.detail?.recording !== detail.recording) return;
    const compareId=row.expected?.[0]?.id;
    if (!compareId) return;
    const load=screen.value==='room'
      ? () => api.roomAction({room:roomState.value.code, action:'replay', round:row.round, compareId})
      : () => api.replaySolo({runId:run.value.runId, questionId:row.questionId, roundNonce:row.roundNonce, compareId});
    return playReview(compareId,load,null,null,at);
  }
  async function playReview(key, load, firstClip, matchConfig, seek) {
    if (seek==null && playingCompareId.value === key) return stopReview();
    stopReview();
    void reviewAudio.resume().catch(() => {});
    reviewAudio.setOkeVolume(audio.okeVolume);
    reviewPlayback = new AbortController();
    const { signal } = reviewPlayback;
    playingCompareId.value = key;
    const clear = () => { if (!signal.aborted) { playingCompareId.value = ''; speechTrack.value=null; } };
    const config = matchConfig ?? run.value?.config ?? roomState.value?.config ?? { timeLimit: 5 };
    async function play(attempt) {
      if (signal.aborted) return;
      if (attempt > 2) { clear(); showToast('暂时无法回听该录音'); return; }
      if (attempt && !await retryDelay(attempt - 1, signal)) return;
      try {
        const media = !attempt && firstClip ? firstClip : await load();
        if (signal.aborted) return;
        const clip=questionAudio(media,config);
        await reviewAudio.play({ ...clip, ...(seek!=null ? {startSec:seek} : {}),
          onProgress: media.transcript ? () => {
            const position = reviewAudio.playing?.position?.();
            if (!signal.aborted && position!=null) speechTrack.value={key,detail:media.transcript,position};
          } : undefined, onEnded: clear, onError: () => void play(attempt + 1) });
      } catch (error) {
        if ([400, 403, 404, 409, 410].includes(error.status)) return clear();
        return play(attempt + 1);
      }
    }
    return play(0);
  }

  function playCompareToken(audioToken, id) {
    if (!audioToken || !lastReveal.value || !run.value) return;
    const { questionId, roundNonce } = lastReveal.value;
    const body = { runId: run.value.runId, questionId, roundNonce };
    if (id !== 'voice-replay') body.compareId = id;
    return playReview(id, () => api.replaySolo(body), { ...lastReveal.value, audioTokens: [audioToken] });
  }

  function replayRound(row) {
    if (!row?.questionId || !row.roundNonce || !run.value) return;
    const body = { runId: run.value.runId, questionId: row.questionId, roundNonce: row.roundNonce };
    return playReview('review-' + row.index, () => api.replaySolo(body));
  }

  function openEntity(kind, id) {
    if (typeof id !== 'string' || !id) return;
    const r = root?.routes || window.UmaRoutes;
    const map = {
      song: () => r?.songs?.(id) || `/zh-Hans/music/songs/${encodeURIComponent(id)}`,
      album: () => r?.albums?.(id) || `/zh-Hans/music/albums/${encodeURIComponent(id)}`,
      character: () => r?.characters?.(id) || `/zh-Hans/database/characters/${encodeURIComponent(id)}`,
      voice: () => r?.voiceActors?.(id) || `/zh-Hans/database/voice-actors/${encodeURIComponent(id)}`,
    };
    const path = Object.prototype.hasOwnProperty.call(map, kind) ? map[kind]() : '';
    if (path) external(path);
  }

  // ---- Leaderboard & Export ----
  async function loadLeaderboard() {
    rankBox.value?.reset();
    rankLoading.value = true;
    rankError.value = '';
    rankAbort?.abort();
    rankAbort = new AbortController();
    const request = ++rankRequest;
    try {
      await nextTick();
      if (request!==rankRequest) return;
      const page = await api.leaderboard({ ...rankQuery, limit:30 }, rankAbort.signal);
      if (request !== rankRequest) return;
      const entries = (page.rows||[]).slice(0,30);
      if (page.mine?.mine && !entries.some(r=>r.mine)) entries.push(page.mine);
      rankRows.value = entries.map(row => {
        const role = charInfo(row.card?.oshi);
        return {
          ...row, badge: rankIconFor(row.level),
          portrait: player.avatar(row.card), fallback: role?.av, oshiPortrait: role?.stand, oshiName: role?.zh || role?.ja,
        };
      });
    } catch (e) {
      if (request !== rankRequest) return;
      rankRows.value = [];
      rankError.value = e.name === 'EncodingError' ? '榜单图片加载失败' : e.message || '榜单加载失败';
    }
    finally { if (request === rankRequest) rankLoading.value = false; }
  }

  function clearTimers() {
    recovery.abort();
    recovery = new AbortController();
    stopReview();
    clearInterval(phaseTimer);
    clearTimeout(burstTimer);
    clearTimeout(finishTimer);
    clearTimeout(warmTimer);
    clearHistoryClues();
  }

  function onGlobalPointerDown(e) {
    if (blindOpen.value && !e.target?.closest?.('.bg-blind')) {
      blindOpen.value = false;
    }
  }

  function onKeydown(e) {
    if (showInstall.value) {
      if (e.key === 'Escape') showInstall.value = false;
      return;
    }
    if (soloRecovery.value || soloNotice.value) return;
    if (e.isComposing || e.keyCode === 229 || e.defaultPrevented) return;
    if (seatDetail.value!=null) {
      if(e.key==='Escape') seatDetail.value=null;
      return;
    }
    if (nicknamePrompt.value && e.key === 'Escape') { closeNicknameModal(); return; }
    if (e.target?.closest?.('input, textarea, select, [contenteditable="true"]') ||
        (['Enter', ' '].includes(e.key) && e.target?.closest?.('button, a')) ||
        document.querySelector('.account-modal-dialog') || player.panel || player.picture || nicknamePrompt.value) return;
    if (showFormula.value) {
      if (e.key === 'Escape') showFormula.value=false;
      return;
    }
    if (chartOpen.value || expandedReviewIndex.value) {
      if (e.key === 'Escape') {chartOpen.value=false;expandedReviewIndex.value=null;}
      return;
    }
    if (infoDetail.value) {
      if (e.key === 'Escape') infoDetail.value = null;
      return;
    }
    if (confirmAction.value) {
      if (e.key === 'Escape') confirmAction.value = '';
      if (confirmAction.value && e.key === 'Enter') {
        e.preventDefault();
        if (!e.repeat) void confirmLeave();
      }
      return;
    }
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const arena = screen.value === 'arena';
    const room = screen.value === 'room' ? roomState.value : null;
    const enter = e.key === 'Enter' || e.key === ' ';
    const arrow = {ArrowLeft:-1, ArrowRight:1, ArrowUp:-2, ArrowDown:2}[e.key];
    if (!enter && !(arena || room)) return;
    if (!enter && !arrow && !/^[1-4rR]$/.test(e.key)) return;
    if (screen.value === 'lobby' && tab.value !== 'solo') return;
    e.preventDefault();
    if (e.repeat || stageProgress.value < 100) return;
    if (enter) {
      if (screen.value === 'lobby' && !lobbyLoading.value && activePoolCount.value) return startSoloGame();
      if (screen.value === 'result') return finishError.value ? finalizeSoloRun() : startSoloGame();
      if (arena && phase.value === 'finish') return showFinishedResult();
      if (arena && phase.value === 'reveal') return advanceNextSoloRound();
      if (room?.status === 'waiting') {
        if (room.hostId === room.clientId) return canStartRoom.value && sendRoomAction('start');
        return !roomReady.value && !isRoomSpectator.value && sendRoomAction('ready',{ready:true});
      }
      if (roomFinishIntro.value) return skipRoomFinish();
    }
    if (isIdentify && identifyType.value === 'match') return;
    if (!isIdentify && arena && e.key.toLowerCase() === 'r' && soloCanAnswer.value) return replayQuestionAudio();
    const options = room ? roomReveal.value?.options ?? (roomLive.value && room.question?.options) :
      arena && phase.value !== 'prepare' && displayQuestion.value?.options;
    if (!options?.length) return;
    if (arrow) {
      choiceCursor.value = choiceCursor.value < 0 ? 0 : (choiceCursor.value + arrow + options.length) % options.length;
      return;
    }
    const option = options[enter ? choiceCursor.value : Number(e.key)-1];
    if (option) choose(option.id);
  }

  const modes = {};
  for (const group of ['solo','multi']) {
    try {
      const saved = JSON.parse(localStorage.getItem(storageKey + 'track.' + group));
      if (isIdentify ? saved?.[0] === 'chara' && identifyLabel(saved[1]) && saved[1].startsWith('identify-') :
        ['chara','song'].includes(saved?.[0]) && ['chara-solo','chara-voice'].includes(saved?.[1])) modes[group] = saved;
    } catch {}
  }
  if (modes.solo) [track.value, charaSource.value] = modes.solo;
  watch([track, charaSource], pair => {
    if (screen.value !== 'lobby' || loading.value || !['solo','multi'].includes(tab.value)) return;
    try { localStorage.setItem(storageKey + 'track.' + tab.value, JSON.stringify(pair)); } catch {}
  });
  watch(tab, (nextTab, previous) => {
    startTicket++;
    if (previous === 'achievements') trophyRequest++;
    if (previous === 'multi') {
      roomCtrl.cancelJoin();
      multiPanel.value = 'create';
    }
    clearTimeout(warmTimer);
    if (screen.value === 'lobby') busy.value = false;
    modes[previous] = [track.value, charaSource.value];
    [track.value, charaSource.value] = modes[nextTab] || ['chara', defaultMode];
    if (nextTab !== 'rank') { rankRequest++; rankAbort?.abort(); rankLoading.value = false; }
    if (loading.value) return;
    tabDirection.value = tabShift(tabs, nextTab, previous);
    if (screen.value === 'lobby') device.pulse('tap');
    if (nextTab === 'multi') loadPublicRooms();
    else if (nextTab === 'rank') {
      rankQuery.mode='overall';
      rankFiltersOpen.value=false;
      loadLeaderboard();
    }
    else if (nextTab === 'achievements') {
      collectionOpen.value=false;
      if (userIdentity.value.account_id) void identity.flush();
      showcaseCharacterId.value = lobbyCompanion.value;
      mountTrophyStage();
    }
    else if (nextTab === 'solo') {
      syncPetMount();
      if (screen.value === 'lobby' && !soloRecovery.value) void discoverSolo().catch(() => {});
    }
  });

  const viewportHeight = ref(null);
  function measureViewport() {
    const viewport = window.visualViewport;
    viewportHeight.value = viewport && viewport.scale === 1 ? Math.round(viewport.height) + 'px' : null;
  }
  let disconnectDevice;
  if (device.android) {
    let interrupted = false;
    const syncDevice = () => device.post('match', ['room','arena'].includes(screen.value) ? 'active' : 'idle');
    const paintEdge = () => device.post('edge', isIdentify ? (theme.value === 'dark' ? '#0b171b' : '#f6f9f6')
      : theme.value === 'dark' ? '#0c1426' : '#f3f5fa');
    watch(theme, paintEdge);
    watch(screen, next => {
      syncDevice();
      if (next === 'result') device.pulse('award');
    });
    watch(roomReveal, round => {
      const outcome = round?.outcomes?.find(o => o.id === roomState.value?.clientId);
      if (outcome) device.pulse(outcome.correct ? 'hit' : 'miss');
    });
    disconnectDevice = device.connect((type, value) => {
      if (type === 'connected') { syncDevice(); paintEdge(); }
      if (type === 'back') goBack();
      if (type === 'room' && /^[A-Z0-9]{6}$/i.test(value)) {
        if (screen.value !== 'lobby' || hasPanel.value || accountModal.open) return showToast('请先返回大厅再加入房间');
        tab.value = 'multi';
        multiPanel.value = 'join';
        roomJoinCode.value = value.toUpperCase();
      }
      if (isIdentify || type !== 'audio' || !audio.context) return;
      if (value === 'unplugged') {
        interrupted = false;
        audio.stop({ keepPrefetch:true });
        showToast('耳机已断开，播放已停止');
      } else if (value === 'pause' && audio.context.state === 'running') {
        interrupted = true;
        void audio.context.suspend().catch(() => {});
      } else if (value === 'ready' && interrupted) {
        interrupted = false;
        checkActiveSolo();
        if (!isIdentify) void audio.resume().catch(() => {});
      }
    });
  }
  // Installed clients can keep a WebView alive for days. Recheck all guards after the network round trip.
  const version = document.querySelector('meta[name="uma-release"]')?.content;
  let versionTimer, nextCheck = 0, lastInput = Date.now(), checking = false;
  function markInput() { lastInput = Date.now(); }
  function idleForUpdate() {
    return versionTimer && !document.hidden && navigator.onLine !== false && screen.value === 'lobby' &&
      tab.value === 'solo' && !busy.value && !roomBusy.value && !roomState.value && !loading.value &&
      !hasPanel.value && !accountModal.open && !confirmAction.value && !soloRecovery.value &&
      !soloNotice.value && !roomCtrl.recovery.value && !new URLSearchParams(location.search).has('room') &&
      !document.activeElement?.matches('input, textarea, [contenteditable]') && Date.now() - lastInput > 15000;
  }
  async function refreshIdleGame() {
    if (checking || Date.now() < nextCheck || !idleForUpdate()) return;
    checking = true;
    nextCheck = Date.now() + 60000;
    try {
      const response = await fetch('/api/release', { cache:'no-store', signal:timeoutSignal(8000) });
      if (!response.ok) return;
      const { commit } = await response.json();
      if (!/^[0-9a-f]{40}$/.test(commit) || commit === version || !idleForUpdate()) return;
      const key = 'tracen.refreshed';
      if (sessionStorage.getItem(key) === commit) return;
      sessionStorage.setItem(key, commit);
      location.reload();
    } catch {
      // A failed background check must leave the current game usable.
    } finally { checking = false; }
  }
  onMounted(() => {
    if (device.installed && version) {
      versionTimer = window.setInterval(refreshIdleGame, 60000);
      document.addEventListener('visibilitychange', refreshIdleGame);
      window.addEventListener('pageshow', refreshIdleGame);
      window.addEventListener('online', refreshIdleGame);
      window.addEventListener('pointerdown', markInput, true);
      window.addEventListener('keydown', markInput, true);
    }
    measureViewport();
    window.visualViewport?.addEventListener('resize', measureViewport);
    window.addEventListener('keydown', onKeydown);
    window.addEventListener('pointerdown', onGlobalPointerDown);
    window.addEventListener('popstate', onBattlePopState, true);
    document.addEventListener('visibilitychange', keepPractice);
    document.addEventListener('visibilitychange', checkActiveSolo);
    window.addEventListener('pageshow', checkActiveSolo);
    window.addEventListener('focus', checkActiveSolo);
    practiceTimer = setInterval(keepPractice, 10 * 60_000);
    loadMetadata();
  });

  onBeforeUnmount(() => {
    clearInterval(versionTimer);
    versionTimer = null;
    document.removeEventListener('visibilitychange', refreshIdleGame);
    window.removeEventListener('pageshow', refreshIdleGame);
    window.removeEventListener('online', refreshIdleGame);
    window.removeEventListener('pointerdown', markInput, true);
    window.removeEventListener('keydown', markInput, true);
    pictures.dispose();
    disconnectDevice?.();
    startTicket++;
    metadataRequest++;
    rankRequest++;
    window.visualViewport?.removeEventListener('resize', measureViewport);
    trophyRequest++;
    rankAbort?.abort();
    clearInterval(practiceTimer);
    clearTimeout(toastTimer);
    clearTimeout(warmTimer);
    document.removeEventListener('visibilitychange', keepPractice);
    document.removeEventListener('visibilitychange', checkActiveSolo);
    window.removeEventListener('pageshow', checkActiveSolo);
    window.removeEventListener('focus', checkActiveSolo);
    playSeq++;
    clearTimers();
    window.removeEventListener('keydown', onKeydown);
    window.removeEventListener('pointerdown', onGlobalPointerDown);
    window.removeEventListener('popstate', onBattlePopState, true);
    roomCtrl.dispose();
    companionStage?.dispose();
    petStage = null;
    visualizer?.dispose();
    audio.dispose();
    reviewAudio.dispose();
  });

  const lobbyLoading = computed(() => screen.value === 'lobby' && (
    (tab.value === 'rank' && rankLoading.value) ||
    (tab.value === 'multi' && roomListLoading.value) ||
    (['solo','multi'].includes(tab.value) && activeMode.value === 'chara-voice' && poolStats.value['chara-voice']?.loading)
  ));
  const player = usePlayer({lobbyLoading, userIdentity, profile, lobbyCompanion, charInfo, favoriteCharacters, showcaseCharacters, achievementList,
    nicknamePrompt, rankIconFor, roomState, busy, roomBusy, replayLoading, roomReveal, audioLoading, needsPlaybackGesture,
    stageProgress, unlockedAchievements}, api);
  watch(() => player.panel, stopReview);
  // Never cover a room invite, a live game or a recovery decision.
  if (phoneWeb && !new URLSearchParams(location.search).has('room')) {
    const stop = watch([loading,stageProgress], () => {
      if (loading.value || stageProgress.value !== 100 || stageError.value || errorMsg.value) return;
      stop();
      if (screen.value === 'lobby' && !soloRecovery.value && !soloNotice.value &&
          !hasPanel.value && !accountModal.open && !roomCtrl.recovery.value) {
        showInstall.value = claimInstallNotice();
      }
    }, {flush:'post'});
  }
  watch([tab, needsLayer, () => roomState.value?.code], syncBattleHistory, { flush:'post' });
  return {
    isIdentify, gameName, identifyType, identifyLabel, setRankMode, cluePicture,
    identifyDemo, openIdentifyDemo, closeIdentifyDemo, discoveries, loadAlbum, loadExample,
    choose, picture: pictures.attrs, retryPictures, playHistory, infoDetail, speechTrack, reviewPage, chartOpen, reviewDetail, chart, locateRound, chartPage, collectionOpen,seatDetail,rankBox,
    choiceCursor, confirmAction, confirmText, locked, requestAction, confirmLeave, clockText,
    network:roomCtrl.network, resumable:roomCtrl.recovery, restoreRoomFromUrl,
    device, player, phoneWeb, showInstall, appleMobile, installURL:androidDownload, roomAvatar, roomAnswerArt, outfits, selectedOutfit, dress, rankFiltersOpen, multiPanel,
    hasStage: computed(() => !stageError.value && (screen.value === 'lobby' ? outfits(lobbyCompanion.value).length > 0 : modelCatalog.value.length > 0)),
    preloadCharacter: id => petStage?.preload(petSpecFor(id)?.modelUrl),
    splitClock, viewportHeight, theme, tab, tabDirection, screen, track, charaSource, showFormula, toast, loading, busy, closingSolo, errorMsg, finishError,
    profile, userIdentity, soloCfg, loadVoiceSummary, soloTimeLimits, setSoloTimeLimit, practiceMode, activeMode, activePoolCount,
    achievementList, unlockedAchievements, highestRankLevel, activePetInfo, stageProgress, stageError, enterStage, lobbyCompanion, greetCompanion, trophyReady, race,
    run, soloHasOke, displayQuestion, phase, selectedIds, blindQuery, blindCursor, blindOpen, blindShake, blindCandidates, blindInputEl, blindResult,
    soloRecovery, recoveryBusy, recoveryError, soloNotice,
    resumeSolo: () => decideSolo(false), discardSolo: () => decideSolo(true),
    roundHistory, lastReveal, revealSongCover, revealCharacters, relationEntries, remainingSec, totalAnswerSec, timeProgressPct, isUrgent,
    audioLoading, audioProgress, needsPlaybackGesture, replayLoading, playingCompareId, currentStreak, judgeBurst, resultSummary, soloCanAnswer, roomCanAnswer,
    roomLive, roomReveal, roomListError, roomListLoading, publicRooms, roomJoinCode, roomState, roomSubmitted, roomConfirmed, roomRemainingSec, isRoomSpectator, spectatorMuted,
    roomNeedsGesture, resumeRoomAudio,
    roomCreate, nicknameDraft, guestFavoriteDraft, nicknameError, nicknamePrompt, savingNickname, rankQuery, rankRows, rankLoading, rankError, roomReady,
    lobbyPetEl, arenaPetEl, trophyStageEl, vizCanvasEl,
    rankIconFor, charInfo, charName, songInfo, voiceCatLabel, formatLyric, optionStateClass, compareTokens,
    historyCount, historyScore, historyHint, nextHistoryClue, historyLoading, submitMatch, matchElapsedMs, searchIdentify, rankTimeLimits,
    toggleTheme, toggleOkeMix, startSoloGame, replayQuestionAudio, playCompareToken, replayRound,
    toggleOption, beginBlindPress, moveBlindPress, cancelBlindPress, finishBlindPress, pickBlindCandidate, onBlindKeydown, advanceNextSoloRound, exitSoloGame,
    roomSeats, raceRows, roomHasModels, finalists, finalizeSoloRun, showFinishedResult,
    openEntity, openSiteLogin, closeNicknameModal, confirmNickname,
    loadPublicRooms, createRaceRoom, roomBusy, canStartRoom, joinRoomByCode, submitRoomAnswer, sendRoomAction, copyRoomInvite, skipRoomFinish,
    roomFinishIntro, roomTimeLimits, roomHasBot, canAddBot, canRemoveBot, botActionPending, addBot, removeBot,
    audioPositionSec, listenProgress,
    favoriteCharacters, showcaseCharacterId, showcaseCharacters, selectShowcaseCharacter,
    activeAchievement, achFilter, axisTiers, filteredAchievements, expandedReviewIndex,
    trainMode, reactLobbyPanel, reactTrophyAchievement, toggleReviewRow,
    bootstrap, loadMetadata, loadLeaderboard, replayRoom,
  };
}
