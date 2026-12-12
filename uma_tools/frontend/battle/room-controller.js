import { evaluateAchievements } from '/uma_tools/frontend/battle/rating-and-achievements.js';

const { ref, reactive, computed, watch } = Vue;

export function createRoomController({
  api, audio, identity, profile, userIdentity, activeMode, soloCfg,
  screen, blindQuery, blindOpen, questionAudio, prepareChoiceImages, showToast, syncPetMount,
}) {
  const publicRooms = ref([]);
  const roomListError = ref(false);
  let listRequest = 0;
  let clockOffset;
  let roomRequest = 0;
  let finishTicket = 0;
  function resetRound() {
    clearInterval(roomTimer);
    roomAudio = { round: null, questionId: null, status: 'idle', attempts: 0, readySent: false, recovering: false };
    roomSubmitted.value = roomNeedsGesture.value = blindOpen.value = false;
    blindQuery.value = '';
    roomRemainingSec.value = 0;
    audio.stop();
  }
  function detach() {
    roomRequest++;
    finishTicket++;
    unsubscribeRoom?.();
    unsubscribeRoom = null;
    resetRound();
    skipRoomFinish();
    roomState.value = null;
    screen.value = 'lobby';
    roomUrl('');
    syncPetMount();
    void loadPublicRooms();
  }
  function observeClock(state) {
    if (Number.isFinite(state.clockOffset)) clockOffset = state.clockOffset;
    else if (clockOffset == null && Number.isFinite(state.serverTime)) clockOffset = state.serverTime - performance.now();
  }
  const serverNow = () => clockOffset == null ? Date.now() : performance.now() + clockOffset;
  const roomJoinCode = ref('');
  const roomState = ref(null);
  const roomSubmitted = ref(false);
  const roomRemainingSec = ref(0);
  const roomFinishIntro = ref(false);
  const roomNeedsGesture = ref(false);
  const spectatorMuted = ref(false);
  const botActionPending = ref(false);
  const roomTimeLimits = [10, 5, 2];
  const roomCreate = reactive({ capacity: 6, count: 10, answerMode: 'choice', timeLimit: 10 });
  const nicknameDraft = ref(profile.nickname || '');
  const nicknameError = ref('');
  const nicknamePrompt = ref(false);
  let pendingRoomAction = null;
  let unsubscribeRoom = null;
  let roomTimer = 0;
  let roomFinishTimer = 0;
  const roomBusy = ref(false);
  const canStartRoom = computed(() => {
    const room = roomState.value;
    const players = room?.lanes.filter(p => p.role === 'player') || [];
    return !botActionPending.value && players.length >= 2 && players.every(p => p.id === room.hostId || p.ready);
  });
  const roomUrl = code => {
    const url = new URL(location.href);
    if (code) url.searchParams.set('room', code);
    else url.searchParams.delete('room');
    history.replaceState(history.state, '', url);
  };
  // A room round is not live merely because its question has arrived.  Keep
  // the client-side media handshake separate from the server snapshot so a
  // reconnect cannot restart audio or the clock by accident.
  let roomAudio = { round: null, questionId: null, status: 'idle', attempts: 0, readySent: false, recovering: false };

  const isRoomSpectator = computed(() => {
    if (!roomState.value) return false;
    const me = (roomState.value.lanes || []).find(l => l.id === roomState.value.clientId);
    return me?.role === 'spectator';
  });
  const roomReady = computed(() => {
    const me = roomState.value && (roomState.value.lanes || []).find(l => l.id === roomState.value.clientId);
    return Boolean(me?.ready);
  });
  const roomHasBot = computed(() => Boolean(roomState.value?.hasBot || roomState.value?.lanes?.some(lane => lane.isBot)));
  const canManageBot = computed(() => roomState.value?.status === 'waiting' &&
    roomState.value.hostId === roomState.value.clientId && !botActionPending.value);
  const canAddBot = computed(() => canManageBot.value && !roomHasBot.value &&
    roomState.value.players < roomState.value.capacity);
  const canRemoveBot = computed(() => canManageBot.value && roomHasBot.value);

  async function loadPublicRooms() {
    const request = ++listRequest;
    try {
      const { rooms } = await api.listRooms();
      if (request !== listRequest) return;
      if (!Array.isArray(rooms)) throw new Error('房间列表异常');
      publicRooms.value = rooms;
      roomListError.value = false;
    } catch { if (request === listRequest) roomListError.value = true; }
  }

  function ensureIdentityThen(fn) {
    if (userIdentity.value.kind === 'account' || userIdentity.value.nickname) return fn();
    pendingRoomAction = fn;
    nicknameDraft.value = userIdentity.value.nickname || nicknameDraft.value || '';
    nicknameError.value = '';
    nicknamePrompt.value = true;
  }

  function closeNicknameModal() {
    nicknamePrompt.value = false;
    pendingRoomAction = null;
  }

  function confirmNickname() {
    const value = String(nicknameDraft.value || '').trim();
    if (!identity.validateNickname(value)) {
      nicknameError.value = '请输入 1–8 个中文、字母或数字，不含空格和符号。';
      return;
    }
    if (!value) {
      nicknameError.value = '请输入昵称。';
      return;
    }
    identity.setNickname(value);
    nicknamePrompt.value = false;
    if (pendingRoomAction) { const fn = pendingRoomAction; pendingRoomAction = null; fn(); }
  }

  function openSiteLogin() {
    nicknamePrompt.value = false;
    identity.openAccount();
  }

  watch(() => userIdentity.value.kind, kind => {
    if (kind !== 'account' || !pendingRoomAction) return;
    const fn = pendingRoomAction;
    pendingRoomAction = null;
    fn();
  });

  function startRoomCountdown(next) {
    clearInterval(roomTimer);
    if (!next?.question?.deadlineAt) { roomRemainingSec.value = 0; return; }
    const limitSec = next.question.answerLimitSec || next.config.timeLimit || 10;
    const update = () => {
      const rem = Math.max(0, Math.min(limitSec, (next.question.deadlineAt - serverNow()) / 1000));
      roomRemainingSec.value = rem;
      if (rem <= 0) clearInterval(roomTimer);
    };
    update();
    roomTimer = window.setInterval(update, 80);
  }

  function sameRoomQuestion(state, audioState = roomAudio) {
    return Boolean(roomState.value?.code === state?.code && screen.value === 'room' && state?.question && audioState.round === state.round &&
      audioState.questionId === state.question.questionId);
  }

  async function recoverRoomRound(state) {
    if (roomAudio.recovering || !state?.question || roomAudio.attempts >= 2) return false;
    const current = roomAudio;
    current.recovering = true;
    try {
      // A transient decode/network failure is retried locally first.  If it
      // remains unavailable, mark this member media-failed so the room can
      // advance without scoring this round; this avoids a phantom timeout.
      while (roomAudio.attempts < 2 && sameRoomQuestion(state)) {
        roomAudio.attempts++;
        try {
          const payload = questionAudio(state.question, state.config);
          await (typeof audio.prepare === 'function'
            ? audio.prepare(payload)
            : audio.play(payload));
          if (!sameRoomQuestion(state)) return false;
          roomAudio.status = 'prepared';
          await announceRoomReady(state);
          if (roomState.value?.round === state.round && roomState.value.phase === 'playing') {
            await playPreparedRoomRound(roomState.value);
          }
          return true;
        } catch {
          // Keep the same round nonce for the bounded retry.
        }
      }
      if (sameRoomQuestion(state)) {
        if (isRoomSpectator.value) {
          roomNeedsGesture.value = true;
          showToast('观战音频暂不可用');
          return false;
        }
        try {
          const accepted = await sendRoomAction('media-failed', {
            questionId: state.question.questionId,
            roundNonce: state.question.roundNonce,
            reason: 'audio_unavailable',
          });
          if (!accepted && sameRoomQuestion(state)) roomNeedsGesture.value = true;
          if (accepted) showToast('本轮音频不可用，已跳过本轮');
        } catch {
          showToast('本轮音频准备失败，等待房间恢复');
        }
      }
      return false;
    } finally {
      current.recovering = false;
    }
  }

  async function announceRoomReady(state) {
    if (!state?.question || roomAudio.readySent || !sameRoomQuestion(state)) return null;
    const current = roomAudio;
    current.readySent = true;
    try {
      const accepted = await sendRoomAction('media-ready', {
        questionId: state.question.questionId,
        roundNonce: state.question.roundNonce,
        clock: 'ready',
      });
      if (!accepted) throw new Error('room_media_ready_failed');
      return accepted;
    } catch (error) {
      current.readySent = false;
      throw error;
    }
  }

  watch(spectatorMuted, muted => {
    if (!isRoomSpectator.value) return;
    audio.setMuted(muted);
    if (!muted) void audio.resume?.().catch(() => {});
    if (!muted && roomState.value?.question && !sameRoomQuestion(roomState.value)) {
      void prepareRoomRound(roomState.value);
    }
  }, { flush: 'sync' });
  watch(isRoomSpectator, watching => audio.setMuted?.(watching && spectatorMuted.value));

  async function playPreparedRoomRound(state) {
    if (!sameRoomQuestion(state) || roomAudio.status === 'playing' || roomAudio.status === 'ready') return;
    roomAudio.status = 'playing';
    try {
      const elapsedSec = state.question.issuedAt
        ? Math.max(0, (serverNow() - state.question.issuedAt) / 1000) : 0;
      const played = await audio.play({ ...questionAudio(state.question, state.config), elapsedSec,
        ...(typeof audio.prepare === 'function' ? { prepared: true } : {}) });
      if (!sameRoomQuestion(state)) return;
      if (played === null && elapsedSec < state.config.timeLimit) throw new Error('播放中断');
      roomAudio.status = 'ready';
      if (state.question.deadlineAt) startRoomCountdown(state);
    } catch {
      if (!sameRoomQuestion(state)) return;
      roomAudio.status = 'error';
      if (roomAudio.recovering) throw new Error('playback_failed');
      await recoverRoomRound(state);
    }
  }

  async function prepareRoomRound(next) {
    if (!next?.question) return;
    const questionId = next.question.questionId;
    if (roomAudio.round === next.round && roomAudio.questionId === questionId &&
        ['preparing', 'ready', 'playing'].includes(roomAudio.status)) {
      if (roomAudio.status === 'ready' && next.question.deadlineAt) startRoomCountdown(next);
      return;
    }
    resetRound();
    roomAudio = { round: next.round, questionId, status: 'preparing', attempts: 0, readySent: false, recovering: false };
    const current = roomAudio;
    const payload = questionAudio(next.question, next.config);
    try {
      const revealMs = next.phase === 'preparing' && next.lastRound?.round === next.round - 1 ? 2000 : 0;
      await Promise.all([
        typeof audio.prepare === 'function' ? audio.prepare(payload) : undefined,
        prepareChoiceImages(next.question, next.config),
        revealMs ? new Promise(resolve => setTimeout(resolve, revealMs)) : undefined,
      ]);
      if (roomAudio !== current || !sameRoomQuestion(next)) return;
      if (audio.context?.state === 'suspended') {
        roomNeedsGesture.value = true;
        roomAudio.status = 'awaiting-gesture';
        showToast('点击“恢复声音”后继续本轮');
        return;
      }
      roomAudio.status = 'prepared';
      await announceRoomReady(next);
      // The server starts the shared round only after every player is ready.
      // Do not let the first client hear the question before that barrier.
      if (roomState.value?.round === next.round && roomState.value.phase === 'playing') {
        await playPreparedRoomRound(roomState.value);
      }
    } catch {
      if (roomAudio !== current || !sameRoomQuestion(next)) return;
      roomAudio.status = 'error';
      await recoverRoomRound(next);
    }
  }

  function applyRoomSnapshot(next) {
    const previous = roomState.value;
    if (!previous || next.code !== previous.code || next.version < previous.version) return;
    observeClock(next);
    const prevRound = previous.round;
    const roleChanged = previous.lanes.find(p => p.id === previous.clientId)?.role !== next.lanes.find(p => p.id === next.clientId)?.role;
    if (roleChanged) resetRound();
    roomState.value = next;
    recordVisits(next);
    if (next.status === 'running' && next.question && (next.round !== prevRound || next.question.questionId !== previous.question?.questionId)) {
      roomSubmitted.value = false;
      blindQuery.value = '';
      blindOpen.value = false;
      void prepareRoomRound(next);
    } else if (next.status === 'running' && next.question) {
      // Shared start/reconnect update: only a server-issued deadline can
      // start the clock.  Never infer it from receipt time.
      if (sameRoomQuestion(next) && roomAudio.status === 'ready' && next.question.deadlineAt) {
        startRoomCountdown(next);
      } else if (sameRoomQuestion(next) && roomAudio.status === 'prepared' && next.phase === 'playing') {
        void playPreparedRoomRound(next);
      } else if (!sameRoomQuestion(next)) {
        void prepareRoomRound(next);
      }
    } else if (next.status === 'finished' && previous.status !== 'finished') {
      resetRound();
      if (!next.finishReason) {
        roomFinishIntro.value = true;
        armFinish(12000);
      }
    }
  }

  function armFinish(delay = 2300) {
    clearTimeout(roomFinishTimer);
    const current = ++finishTicket;
    roomFinishTimer = window.setTimeout(() => {
      if (current === finishTicket) roomFinishIntro.value = false;
    }, delay);
  }
  function recordVisits(room) {
    const lane = room.lanes.find(p => p.id === room.clientId);
    const stats = profile.stats || {};
    if (lane?.role === 'spectator' && room.status === 'running' && !stats.viewedRooms?.includes(room.code)) {
      identity.save({ stats: { ...stats, viewedRooms: [...(stats.viewedRooms || []), room.code].slice(-100), spectated: (stats.spectated || 0) + 1 } });
    }
    if (room.status !== 'finished' || !room.ranked || lane?.role !== 'player' ||
        room.roundHistory?.length !== room.roundCount || stats.finishedRooms?.includes(lane.id)) return;
    const key = lane.place === 1 ? 'raceWins' : lane.meters === Math.min(...room.lanes.filter(p => p.role === 'player').map(p => p.meters)) ? 'lastPlaces' : '';
    if (key && userIdentity.value.kind === 'guest') identity.save({ stats: { ...stats, [key]: (stats[key] || 0) + 1,
      finishedRooms: [...(stats.finishedRooms || []), lane.id].slice(-100) } });
    else if (userIdentity.value.kind === 'account') identity.flush();
  }

  function attachRoom(room) {
    resetRound();
    clockOffset = null;
    observeClock(room);
    roomState.value = room;
    recordVisits(room);
    roomUrl(room.code);
    roomSubmitted.value = false;
    screen.value = 'room';
    unsubscribeRoom?.();
    const ticket = roomRequest;
    unsubscribeRoom = api.subscribeRoom({
      room: room.code,
      clientId: room.clientId,
      onState: next => { if (ticket === roomRequest) applyRoomSnapshot(next); },
      onRemoved: () => {
        if (ticket !== roomRequest) return;
        detach();
        showToast('已离开赛局');
      },
    });
  }

  async function resumeRoomAudio() {
    if (!roomState.value?.question) return;
    try {
      await audio.resume();
      roomNeedsGesture.value = false;
      roomAudio.status = 'idle';
      await prepareRoomRound(roomState.value);
    } catch { showToast('浏览器仍未允许播放声音'); }
  }

  async function restoreRoomFromUrl(code) {
    const clean = String(code || '').trim().toUpperCase();
    if (!clean || roomState.value) return false;
    const ticket = ++roomRequest;
    try {
      const data = await api.getRoom(clean);
      if (ticket !== roomRequest || roomState.value || screen.value !== 'lobby') return false;
      attachRoom(data);
      return true;
    } catch (error) {
      if (ticket !== roomRequest) return false;
      if ([403, 404, 410].includes(error.status)) roomUrl('');
      else showToast('房间暂时无法连接，请刷新重试');
      return false;
    }
  }

  function skipRoomFinish() {
    roomFinishIntro.value = false;
    clearTimeout(roomFinishTimer);
  }

  function cancelJoin() {
    if (!roomState.value) {
      roomRequest++;
      pendingRoomAction = null;
    }
  }

  function staleJoin(ticket, data) {
    if (ticket === roomRequest && screen.value === 'lobby' && !roomState.value) return false;
    void api.roomAction({ room: data.code, clientId: data.clientId, action: 'leave' }).catch(() => {});
    return true;
  }

  function createRaceRoom() {
    ensureIdentityThen(async () => {
      if (roomBusy.value || roomState.value) return;
      const ticket = ++roomRequest;
      roomBusy.value = true;
      try {
        void audio.resume?.().catch?.(() => {});
        const data = await api.createRoom({
          kind: 'race',
          mode: activeMode.value,
          count: roomCreate.count,
          capacity: roomCreate.capacity,
          answerMode: roomCreate.answerMode,
          timeLimit: roomCreate.timeLimit,
          nickname: userIdentity.value.nickname || '游客',
          avatarUrl: userIdentity.value.avatarUrl || '',
        });
        if (staleJoin(ticket, data)) return;
        const nextStats = { ...profile.stats, roomsHosted: (profile.stats?.roomsHosted || 0) + 1 };
        const evals = evaluateAchievements(nextStats, profile.achievements);
        const achMap = Object.fromEntries(evals.map(a => [a.id, { progress: a.progress, unlocked: a.unlocked }]));
        identity.save({ stats: nextStats, achievements: achMap });
        attachRoom(data);
      } catch (e) { showToast(e.message || '创建赛局失败'); }
      finally { roomBusy.value = false; }
    });
  }

  function joinRoomByCode(code, spectate = false) {
    const clean = String(code || roomJoinCode.value || '').trim().toUpperCase();
    if (!/^[A-Z0-9]{6}$/.test(clean)) return showToast('请输入 6 位房间码');
    ensureIdentityThen(async () => {
      if (roomBusy.value || roomState.value) return;
      const ticket = ++roomRequest;
      roomBusy.value = true;
      try {
        void audio.resume?.().catch?.(() => {});
        const data = await api.joinRoom({
          room: clean,
          spectator: Boolean(spectate),
          nickname: userIdentity.value.nickname || '游客',
          avatarUrl: userIdentity.value.avatarUrl || '',
        });
        if (staleJoin(ticket, data)) return;
        attachRoom(data);
      } catch (e) { showToast(e.message || '加入赛局失败'); }
      finally { roomBusy.value = false; }
    });
  }

  async function submitRoomAnswer(answers) {
    if (!roomState.value?.question || roomState.value.phase !== 'playing' || roomSubmitted.value) return;
    const question = roomAudio;
    roomSubmitted.value = true;

    const accepted = await sendRoomAction('submit', {
      questionId: roomState.value.question.questionId,
      roundNonce: roomState.value.question.roundNonce,
      answers,
    });
    if (!accepted && question === roomAudio) roomSubmitted.value = false;
  }

  async function sendRoomAction(type, extra = {}) {
    if (!roomState.value) return false;
    const ticket = roomRequest;
    try {
      const data = await api.roomAction({
        room: roomState.value.code,
        clientId: roomState.value.clientId,
        action: type,
        ...(type === 'start' ? { clock: 'ready' } : {}),
        ...extra,
      });
      if (ticket !== roomRequest) return false;
      if (type === 'leave') detach();
      else if (data?.code) {
        applyRoomSnapshot(data);
      }
      return true;
    } catch (e) {
      if (ticket !== roomRequest) return false;
      if (type === 'leave') {
        detach();
        showToast('已在本地退出，服务器可能仍保留房间席位');
      } else showToast(e.message || '操作失败');
      return false;
    }
  }

  async function setBot(enabled) {
    if (!(enabled ? canAddBot.value : canRemoveBot.value)) return false;
    botActionPending.value = true;
    try {
      applyRoomSnapshot(await api.setRoomBot(roomState.value.code, enabled));
      return true;
    } catch (error) {
      showToast(error.message || '操作失败');
      return false;
    } finally {
      botActionPending.value = false;
    }
  }

  const addBot = () => setBot(true);
  const removeBot = () => setBot(false);

  async function copyRoomInvite() {
    if (!roomState.value) return;
    const url = `${location.origin}/zh-Hans/music/battle?room=${roomState.value.code}`;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard_unavailable');
      await navigator.clipboard.writeText(url);
      showToast(`已复制邀请链接（${roomState.value.code}）`);
    } catch {
      showToast('复制失败，请手动复制房间码');
    }
  }

  function dispose() {
    roomRequest++;
    clearInterval(roomTimer);
    clearTimeout(roomFinishTimer);
    unsubscribeRoom?.();
    roomUrl(roomState.value?.code || '');
  }

  return {
    armFinish, roomListError, publicRooms, roomJoinCode, roomState, roomSubmitted, roomRemainingSec, isRoomSpectator, roomReady, roomNeedsGesture,
    roomFinishIntro, roomTimeLimits, roomHasBot, canAddBot, canRemoveBot, botActionPending, addBot, removeBot,
    spectatorMuted, roomCreate, nicknameDraft, nicknameError, nicknamePrompt,
    loadPublicRooms, closeNicknameModal, confirmNickname, openSiteLogin,
    cancelJoin, createRaceRoom, roomBusy, canStartRoom, joinRoomByCode, restoreRoomFromUrl, resumeRoomAudio, submitRoomAnswer, sendRoomAction, copyRoomInvite, skipRoomFinish, dispose,
  };
}
