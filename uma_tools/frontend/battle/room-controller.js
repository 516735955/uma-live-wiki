import { retryDelay } from '/uma_tools/frontend/battle/api-client.js';
import { evaluateAchievements } from '/uma_tools/frontend/battle/rating-and-achievements.js';

const { ref, reactive, computed, watch } = Vue;

export function createRoomController({
  api, audio, identity, profile, userIdentity, activeMode, soloCfg,
  screen, blindQuery, blindOpen, questionAudio, prepareChoiceImages, prepareRoomCast, showToast, syncPetMount,
}) {
  const publicRooms = ref([]);
  const roomListError = ref(false);
  let listRequest = 0;
  let clockOffset;
  let bestRoundTrip = Infinity;
  let revealTimer;
  let roomRequest = 0;
  let finishTicket = 0;
  let roundRecovery = new AbortController();
  let pendingLeave;
  function resetRound() {
    roundRecovery.abort();
    roundRecovery = new AbortController();
    clearInterval(roomTimer);
    clearTimeout(revealTimer);
    roomLive.value = false;
    roomAudio = { round: null, questionId: null, status: 'idle', attempts: 0, readySent: false, recovering: false };
    roomPending.value = roomNeedsGesture.value = blindOpen.value = false;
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
    finalReveal.value = false;
    roomState.value = null;
    screen.value = 'lobby';
    roomUrl('');
    syncPetMount();
    void loadPublicRooms();
  }
  function observeClock(state) {
    // Keep the lowest-latency sample for this room. A queued request can
    // bias its midpoint by seconds even after a long run of accurate samples.
    if (Number.isFinite(state.clockOffset) && state.roundTripMs <= bestRoundTrip) {
      clockOffset = state.clockOffset;
      bestRoundTrip = state.roundTripMs;
    } else if (clockOffset == null && Number.isFinite(state.serverTime)) {
      clockOffset = state.serverTime - performance.now();
    }
  }
  const serverNow = () => clockOffset == null ? Date.now() : performance.now() + clockOffset;
  const roomJoinCode = ref('');
  const roomState = ref(null);
  const roomPending = ref(false);
  const myLane = computed(() => roomState.value?.lanes.find(lane => lane.id === roomState.value.clientId));
  const roomConfirmed = computed(() => Boolean(myLane.value?.answered));
  const roomSubmitted = computed(() => roomPending.value || roomConfirmed.value);
  const roomRemainingSec = ref(0);
  const roomFinishIntro = ref(false);
  const roomLive = ref(false);
  const finalReveal = ref(false);
  const roomReveal = computed(() => {
    const room = roomState.value;
    if (!room?.lastRound) return null;
    if (room.status === 'finished') return finalReveal.value ? room.lastRound : null;
    return !roomLive.value && room.lastRound.round === room.round - 1 ? room.lastRound : null;
  });
  const roomNeedsGesture = ref(false);
  const spectatorMuted = ref(false);
  const botActionPending = ref(false);
  const roomTimeLimits = [10, 5, 2];
  const roomCreate = reactive({ capacity: 6, count: 10, answerMode: 'choice', timeLimit: 10 });
  const nicknameDraft = ref(profile.nickname || '');
  const nicknameError = ref('');
  const nicknamePrompt = ref(false);
  const savingNickname = ref(false);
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

  const isRoomSpectator = computed(() => myLane.value?.role === 'spectator');
  const roomReady = computed(() => Boolean(myLane.value?.ready));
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

  async function confirmNickname() {
    if (savingNickname.value) return;
    const value = String(nicknameDraft.value || '').trim();
    if (!identity.validateNickname(value)) {
      nicknameError.value = '请输入 1–8 个中文、字母或数字，不含空格和符号。';
      return;
    }
    if (!value) {
      nicknameError.value = '请输入昵称。';
      return;
    }
    savingNickname.value = true;
    try {
      await identity.setNickname(value);
    } catch {
      nicknameError.value = '昵称未保存，请重试';
      return;
    } finally {
      savingNickname.value = false;
    }
    nicknamePrompt.value = false;
    if (pendingRoomAction) { const fn = pendingRoomAction; pendingRoomAction = null; fn(); }
  }

  function openSiteLogin() {
    nicknamePrompt.value = false;
    identity.openAccount();
  }

  watch(() => userIdentity.value.kind, kind => {
    nicknamePrompt.value = false;
    if (kind !== 'account' || !pendingRoomAction) return;
    const fn = pendingRoomAction;
    pendingRoomAction = null;
    fn();
  });

  function startRoomCountdown(next) {
    clearInterval(roomTimer);
    const start = next.startAt ?? next.question?.issuedAt;
    if (start == null) return;
    const limitSec = next.answerLimitSec ?? next.question?.answerLimitSec ?? (next.config.timeLimit + (next.config.answerMode === 'blind' ? 10 : 0));
    const update = () => {
      const elapsedMs = serverNow() - start;
      roomLive.value = elapsedMs >= 0;
      roomRemainingSec.value = Math.max(0, limitSec - Math.max(0, elapsedMs) / 1000);
      if (!roomRemainingSec.value) clearInterval(roomTimer);
    };
    roomTimer = window.setInterval(update, 40);
    update();
  }

  function sameRoomQuestion(state, audioState = roomAudio) {
    return Boolean(roomState.value?.code === state?.code && screen.value === 'room' && state?.question && audioState.round === state.round &&
      audioState.questionId === state.question.questionId);
  }

  async function recoverRoomRound(state) {
    if (roomAudio.recovering || !state?.question || roomAudio.attempts >= 2) return false;
    const current = roomAudio;
    current.recovering = true;
    const signal = roundRecovery.signal;
    try {
      // A transient decode/network failure is retried locally first.  If it
      // remains unavailable, mark this member media-failed so the room can
      // advance without scoring this round; this avoids a phantom timeout.
      while (roomAudio.attempts < 2 && sameRoomQuestion(state)) {
        if (!await retryDelay(current.attempts++, signal) || !sameRoomQuestion(state)) return false;
        try {
          const question = roomState.value.question;
          if (question.issuedAt != null) {
            const refreshed = await api.renewAudio({ room: state.code, questionId: question.questionId,
              roundNonce: question.roundNonce, track: 'all' });
            if (signal.aborted || !sameRoomQuestion(state)) return false;
            Object.assign(roomState.value.question, refreshed);
          }
          const payload = questionAudio(roomState.value.question, state.config);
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
          return false;
        }
        const accepted = await sendRoomAction('media-failed', {
          questionId: state.question.questionId,
          roundNonce: state.question.roundNonce,
          reason: 'audio_unavailable',
        });
        if (!accepted && sameRoomQuestion(state)) roomNeedsGesture.value = true;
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
      const offsetSec = (state.question.issuedAt - serverNow()) / 1000;
      const startAt = audio.context ? audio.context.currentTime + offsetSec : undefined;
      const played = await audio.play({ ...questionAudio(state.question, state.config), startAt,
        ...(typeof audio.prepare === 'function' ? { prepared: true } : {}) });
      if (!sameRoomQuestion(state)) return;
      if (played === null && -offsetSec + 0.05 < state.config.timeLimit) throw new Error('播放中断');
      roomAudio.status = 'ready';
      if (state.question.deadlineAt) startRoomCountdown(state);
    } catch {
      if (!sameRoomQuestion(state)) return;
      roomAudio.status = 'error';
      if (roomAudio.recovering) throw new Error('playback_failed');
      await recoverRoomRound(state);
    }
  }

  async function prepareRoomStage(next) {
    if (next.phase !== 'preparing' || isRoomSpectator.value) {
      void prepareRoomCast(next).catch(() => {});
      return;
    }
    // Leave headroom inside the server's 16 s preparation window. Optional
    // models must never prevent a player with working audio from joining.
    let timer;
    try {
      await Promise.race([
        prepareRoomCast(next),
        new Promise(resolve => { timer = setTimeout(resolve, 9000); }),
      ]);
    } catch { /* Rendering can still request the scene when the answer is revealed. */ }
    finally { clearTimeout(timer); }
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
      await Promise.all([
        typeof audio.prepare === 'function' ? audio.prepare(payload) : undefined,
        prepareChoiceImages(next.question, next.config),
        prepareRoomStage(next),
      ]);
      if (roomAudio !== current || !sameRoomQuestion(next)) return;
      if (audio.context?.state === 'suspended') {
        roomNeedsGesture.value = true;
        roomAudio.status = 'awaiting-gesture';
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
      roomPending.value = false;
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
        // Preserve the last verdict on late delivery. The finish animation
        // catches up to the shared clock using finishElapsed().
        const delay = next.lastRound && next.revealUntil ? Math.max(1200, next.revealUntil - serverNow()) : 0;
        const finish = () => {
          finalReveal.value = false;
          roomFinishIntro.value = true;
          armFinish(12000);
        };
        if (delay) {
          finalReveal.value = true;
          revealTimer = setTimeout(finish, delay);
        } else finish();
      }
    }
    if (next.phase === 'playing' && (previous.phase !== 'playing' || next.round !== prevRound)) startRoomCountdown(next);
  }

  function finishElapsed() {
    const until = roomState.value?.revealUntil;
    return until ? Math.min(1200, Math.max(0, serverNow() - until)) : 0;
  }

  function armFinish(delay) {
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
    pendingLeave?.abort();
    resetRound();
    clockOffset = null;
    bestRoundTrip = Infinity;
    observeClock(room);
    roomState.value = room;
    recordVisits(room);
    roomUrl(room.code);
    roomPending.value = false;
    screen.value = 'room';
    if (room.status === 'running' && room.question) void prepareRoomRound(room);
    if (room.phase === 'playing') startRoomCountdown(room);
    unsubscribeRoom?.();
    const ticket = roomRequest;
    unsubscribeRoom = api.subscribeRoom({
      room: room.code,
      clientId: room.clientId,
      onState: next => { if (ticket === roomRequest) applyRoomSnapshot(next); },
      onRemoved: () => {
        if (ticket !== roomRequest) return;
        detach();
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
    } catch { roomNeedsGesture.value = true; }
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
    if (!roomLive.value || !roomRemainingSec.value || !roomState.value?.question || roomState.value.phase !== 'playing' || roomSubmitted.value) return;
    const question = roomAudio;
    roomPending.value = true;

    const accepted = await sendRoomAction('submit', {
      questionId: roomState.value.question.questionId,
      roundNonce: roomState.value.question.roundNonce,
      answers,
    });
    if (!accepted && question === roomAudio) roomPending.value = false;
  }

  async function releaseSeat(body, release, signal) {
    for (let attempt = 0; !signal.aborted; attempt++) {
      try {
        await api.roomAction(body, release);
        return;
      } catch (error) {
        if ([403, 404, 410].includes(error.status) || attempt >= 5) return;
        await retryDelay(attempt, signal);
      }
    }
  }

  async function sendRoomAction(type, extra = {}) {
    const room = roomState.value;
    if (!room) return false;
    const body = { room: room.code, clientId: room.clientId, action: type,
      ...(type === 'start' ? { clock: 'ready' } : {}), ...extra };
    if (type === 'leave') {
      const release = api.sessionRelease;
      pendingLeave?.abort();
      pendingLeave = new AbortController();
      detach();
      void releaseSeat(body, release, pendingLeave.signal);
      return true;
    }
    const ticket = roomRequest;
    const signal = roundRecovery.signal;
    const roundAction = ['submit', 'media-ready', 'media-failed'].includes(type);
    const current = () => ticket === roomRequest && (!roundAction || (!signal.aborted &&
      roomState.value?.question?.questionId === body.questionId &&
      roomState.value.question.roundNonce === body.roundNonce));
    for (let attempt = 0; current(); attempt++) {
      try {
        const data = await api.roomAction(body);
        if (!current()) return false;
        if (data?.code) applyRoomSnapshot(data);
        return true;
      } catch (error) {
        if (!current()) return false;
        if (!roundAction) {
          showToast(error.message || '操作失败');
          return false;
        }
        if (error.code === 'media_not_ready' || [400, 403, 404, 410].includes(error.status)) return false;
        if (!await retryDelay(attempt, signal) || !current()) return false;
        const snapshot = await api.getRoom(room.code, signal).catch(() => null);
        if (!current()) return false;
        if (snapshot) applyRoomSnapshot(snapshot);
        if (!current()) return true;
        if (type === 'media-ready' ? myLane.value?.mediaReady : roomConfirmed.value) return true;
        if (error.status === 409 || (type === 'submit' && serverNow() >= roomState.value.question.deadlineAt)) return false;
      }
    }
    return false;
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
    roundRecovery.abort();
    pendingLeave?.abort();
    clearTimeout(revealTimer);
    roomRequest++;
    clearInterval(roomTimer);
    clearTimeout(roomFinishTimer);
    unsubscribeRoom?.();
    roomUrl(roomState.value?.code || '');
  }

  return {
    armFinish, finishElapsed, roomLive, roomReveal, roomListError, publicRooms, roomJoinCode, roomState, roomSubmitted, roomConfirmed, roomRemainingSec, isRoomSpectator, roomReady, roomNeedsGesture,
    roomFinishIntro, roomTimeLimits, roomHasBot, canAddBot, canRemoveBot, botActionPending, addBot, removeBot,
    spectatorMuted, roomCreate, nicknameDraft, nicknameError, nicknamePrompt, savingNickname,
    loadPublicRooms, closeNicknameModal, confirmNickname, openSiteLogin,
    cancelJoin, createRaceRoom, roomBusy, canStartRoom, joinRoomByCode, restoreRoomFromUrl, resumeRoomAudio, submitRoomAnswer, sendRoomAction, copyRoomInvite, skipRoomFinish, dispose,
  };
}
