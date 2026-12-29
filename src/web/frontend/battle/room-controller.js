import { isIdentify, identifyTimeLimits, identifyDefaultTimeLimit } from './game-mode.js';
import { retryDelay } from '/src/web/frontend/battle/api-client.js';

const { ref, reactive, computed, watch } = Vue;

export function createRoomController({
  api, audio, identity, profile, userIdentity, activeMode, soloCfg,
  screen, blindQuery, blindOpen, finishBlindPress, questionAudio, prepareChoiceImages, showToast, syncPetMount,
}) {
  const publicRooms = ref([]);
  const roomListError = ref(false);
  const roomListLoading = ref(false);
  const recovery = ref(null);
  const latency = ref(null);
  const network = computed(() => latency.value == null ? '连接中' :
    !Number.isFinite(latency.value) ? '重连中' :
      (latency.value < 100 ? '流畅 ' : latency.value < 250 ? '一般 ' : '延迟高 ') + latency.value + ' ms');
  let pingTimer;
  let listAbort;
  let clockOffset;
  let bestRoundTrip = Infinity;
  let revealTimer;
  let roomRequest = 0;
  let finishTicket = 0;
  let roundRecovery = new AbortController();
  let pendingLeave;
  let resumeBusy = false;
  let nicknameActionToken = 0;
  let clockSampleAt = 0;
  function resetRound() {
    roundRecovery.abort();
    roundRecovery = new AbortController();
    clearTimeout(roomTimer);
    clearTimeout(revealTimer);
    roomLive.value = false;
    roomAudio = { round: null, questionId: null, status: 'idle', attempts: 0, readySent: false, recovering: false };
    roomPending.value = roomNeedsGesture.value = blindOpen.value = false;
    blindQuery.value = '';
    roomRemainingSec.value = 0;
    audio.stop();
  }
  function detach() {
    clearInterval(pingTimer);
    pendingLeave?.abort();
    pendingLeave = null;
    recovery.value = null;
    publicRooms.value = publicRooms.value.filter(r => r.code !== roomState.value?.code);
    roomRequest++;
    finishTicket++;
    unsubscribeRoom?.();
    unsubscribeRoom = null;
    resetRound();
    skipRoomFinish();
    finalReveal.value = false;
    roomState.value = null;
    screen.value = 'lobby';
    syncPetMount();
    void loadPublicRooms();
  }
  function observeClock(state) {
    // Keep the lowest-latency sample for this room. A queued request can
    // bias its midpoint by seconds even after a long run of accurate samples.
    const nowPerf = performance.now();
    if (clockSampleAt && nowPerf - clockSampleAt > 10_000) bestRoundTrip = Infinity;
    clockSampleAt = nowPerf;
    if (Number.isFinite(state.clockOffset) && Number.isFinite(state.roundTripMs) && state.roundTripMs <= bestRoundTrip) {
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
  const roomCanAnswer = computed(() => {
    const room = roomState.value;
    return roomLive.value && !roomSubmitted.value && !isRoomSpectator.value && room?.phase === 'playing' &&
      room.question && roomRemainingSec.value > 0 &&
      (room.answerLimitSec - roomRemainingSec.value) * 1000 >= (room.question.minimumAnswerMs || 0);
  });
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
  const roomTimeLimits = computed(() => isIdentify
    ? identifyTimeLimits(activeMode.value, true)
    : [10, 5]);
  const roomCreate = reactive({ capacity: 4, listed: true, count: 10, answerMode: 'choice', timeLimit: 10 });
  watch(roomTimeLimits, limits => {
    if (!limits.includes(roomCreate.timeLimit)) roomCreate.timeLimit = identifyDefaultTimeLimit(activeMode.value, true);
  }, { immediate: true, flush: 'sync' });
  const nicknameDraft = ref(profile.nickname || '');
  const guestFavoriteDraft = ref('');
  const nicknameError = ref('');
  const nicknamePrompt = ref(false);
  watch(nicknamePrompt, open => {
    if (open) guestFavoriteDraft.value = userIdentity.value.favoriteCharacterId || '';
  });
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
    roomState.value.players === 1 && roomState.value.spectators < 3);
  const canRemoveBot = computed(() => canManageBot.value && roomHasBot.value);

  async function loadPublicRooms() {
    listAbort?.abort();
    const request = listAbort = new AbortController();
    roomListLoading.value = true;
    try {
      const { rooms, recovery: resumable, mediaRelease } = await api.listRooms(request.signal);
      if (request.signal.aborted) return;
      if (!Array.isArray(rooms)) throw new Error('房间列表异常');
      recovery.value = resumable ? { ...resumable, mediaRelease } : null;
      publicRooms.value = rooms;
      roomListError.value = false;
      return recovery.value;
    } catch { if (!request.signal.aborted) roomListError.value = true; }
    finally { if (request === listAbort) roomListLoading.value = false; }
  }

  function ensureIdentityThen(fn) {
    if (userIdentity.value.kind === 'account' || userIdentity.value.nickname) return fn();
    pendingRoomAction = fn;
    nicknameActionToken++;
    nicknameDraft.value = userIdentity.value.nickname || nicknameDraft.value || '';
    nicknameError.value = '';
    nicknamePrompt.value = true;
  }

  function closeNicknameModal() {
    nicknamePrompt.value = false;
    pendingRoomAction = null;
    nicknameActionToken++;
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
    const token = nicknameActionToken;
    savingNickname.value = true;
    try {
      await identity.setNickname(value, guestFavoriteDraft.value);
    } catch (error) {
      if (token === nicknameActionToken) nicknameError.value = error.message || '该昵称不可用，请换一个。';
      return;
    } finally {
      savingNickname.value = false;
    }
    if (token !== nicknameActionToken) return;
    nicknamePrompt.value = false;
    if (pendingRoomAction) { const fn = pendingRoomAction; pendingRoomAction = null; fn(); }
  }

  function openSiteLogin(player) {
    nicknamePrompt.value = false;
    identity.openAccount(player?.card ? player : null);
  }

  watch(() => userIdentity.value.kind, kind => {
    nicknamePrompt.value = false;
    if (kind !== 'account' || !pendingRoomAction) return;
    const fn = pendingRoomAction;
    pendingRoomAction = null;
    fn();
  });

  function startRoomCountdown(next) {
    clearTimeout(roomTimer);
    const start = next.startAt ?? next.question?.issuedAt;
    if (start == null) return;
    // Later heartbeat samples refine the next round, never the running clock.
    const localStart = roomAudio.localStart ?? performance.now() + start - serverNow();
    if (isIdentify) roomAudio.localStart = localStart;
    const limitSec = next.answerLimitSec ?? next.question?.answerLimitSec ?? (next.config.timeLimit + (!isIdentify && next.config.answerMode === 'blind' ? 10 : 0));
    const update = () => {
      const elapsedMs = performance.now() - localStart;
      roomLive.value = elapsedMs >= 0;
      if (elapsedMs >= limitSec * 1000) finishBlindPress();
      roomRemainingSec.value = Math.max(0, limitSec - Math.max(0, elapsedMs) / 1000);
      if (!roomRemainingSec.value) clearTimeout(roomTimer);
    };
    const schedule = () => {
      update();
      const elapsed = performance.now() - localStart;
      const threshold = (next.question?.minimumAnswerMs || 0) - elapsed;
      if (roomRemainingSec.value > 0) roomTimer = window.setTimeout(schedule,
        Math.max(1, Math.min(50, threshold > 0 ? threshold : 50, limitSec * 1000 - elapsed)));
    };
    schedule();
  }

  function sameRoomQuestion(state, audioState = roomAudio) {
    return Boolean(roomState.value?.code === state?.code && screen.value === 'room' && state?.question &&
      roomState.value.question?.questionId === state.question.questionId && audioState.round === state.round &&
      audioState.questionId === state.question.questionId);
  }

  async function recoverRoomRound(state) {
    if (roomAudio.recovering || !state?.question) return false;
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
          if (!isIdentify && question.issuedAt != null) {
            const refreshed = await api.renewAudio({ room: state.code, questionId: question.questionId,
              roundNonce: question.roundNonce, track: 'all' });
            if (signal.aborted || !sameRoomQuestion(state)) return false;
            Object.assign(roomState.value.question, refreshed);
          }
          const payload = questionAudio(roomState.value.question, state.config);
          await prepareMedia(state, payload, current);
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
    if (!isIdentify && !muted) void audio.resume?.().catch(() => {});
    if (!muted && roomState.value?.question && !sameRoomQuestion(roomState.value)) {
      void prepareRoomRound(roomState.value);
    }
  }, { flush: 'sync' });
  watch(isRoomSpectator, watching => audio.setMuted?.(watching && spectatorMuted.value));

  async function playPreparedRoomRound(state) {
    if (!sameRoomQuestion(state) || roomAudio.status !== 'prepared') return;
    const current = roomAudio;
    roomAudio.status = 'playing';
    try {
      if (isIdentify) {
        current.status = 'ready';
        startRoomCountdown(state);
        return;
      }
      const offsetSec = (state.question.issuedAt - serverNow()) / 1000;
      const played = await audio.playPrepared(questionAudio(state.question, state.config), offsetSec, current.rejoining);
      if (current !== roomAudio || !sameRoomQuestion(state)) return;
      if (played === null && -offsetSec + 0.05 < state.config.timeLimit) throw new Error('播放中断');
      if (played && !current.rejoining) {
        current.localStart = performance.now() - Math.max(0, audio.context.currentTime - played.startsAt) * 1000;
      }
      roomAudio.status = 'ready';
      if (state.question.deadlineAt) startRoomCountdown(state);
    } catch (error) {
      if (current !== roomAudio || !sameRoomQuestion(state)) return;
      if (error.name === 'NotAllowedError') {
        roomNeedsGesture.value = true;
        roomAudio.status = 'awaiting-gesture';
        return;
      }
      roomAudio.status = 'error';
      if (roomAudio.recovering) throw new Error('playback_failed');
      await recoverRoomRound(state);
    }
  }

  async function prepareMedia(state, payload, current) {
    await Promise.all([!isIdentify && audio.prepare(payload), prepareChoiceImages(state.question, state.config)]);
    if (current !== roomAudio || !sameRoomQuestion(state)) return;
    if (!isIdentify && audio.context.state !== 'running') {
      roomNeedsGesture.value = true;
      current.status = 'awaiting-gesture';
      return;
    }
    current.status = 'prepared';
    if (!isRoomSpectator.value && roomState.value.phase === 'preparing') await announceRoomReady(state);
    if (current === roomAudio && roomState.value?.phase === 'playing') await playPreparedRoomRound(roomState.value);
  }

  async function prepareRoomRound(next) {
    if (!next?.question) return;
    const questionId = next.question.questionId;
    if (sameRoomQuestion(next) && roomAudio.status !== 'idle') return;
    resetRound();
    roomAudio = { round: next.round, questionId, status: 'preparing', attempts: 0, readySent: false,
      recovering: false, rejoining: next.phase === 'playing' && serverNow() > next.startAt };
    const current = roomAudio;
    const payload = questionAudio(next.question, next.config);
    try {
      await prepareMedia(next, payload, current);
    } catch {
      if (roomAudio !== current || !sameRoomQuestion(next)) return;
      roomAudio.status = 'error';
      await recoverRoomRound(next);
    }
  }

  function applyRoomSnapshot(next) {
    const previous = roomState.value;
    if (!previous || next.code !== previous.code || next.version <= previous.version) return;
    observeClock(next);
    const roleChanged = previous.lanes.find(p => p.id === previous.clientId)?.role !== next.lanes.find(p => p.id === next.clientId)?.role;
    if (roleChanged || next.status === 'waiting' && previous.status !== 'waiting') {
      resetRound();
      skipRoomFinish();
      finalReveal.value = false;
    }
    if (next.status==='running' && next.phase==='playing' && !next.question && next.round===previous.round &&
        next.matchId===previous.matchId && !roleChanged) {
      next.submittedOptions = previous.question?.options || previous.submittedOptions;
      if (previous.question?.clue || previous.submittedQuestion) next.submittedQuestion = previous.question || previous.submittedQuestion;
      next.submittedId = previous.submittedId;
    }
    if (isIdentify && next.lastResult?.questionId) {
      next.revealedQuestion = [previous.question,previous.submittedQuestion,previous.revealedQuestion]
        .find(q => q?.questionId === next.lastResult.questionId);
    }
    if (isIdentify && previous.question && previous.question.questionId === next.question?.questionId) {
      const oldClue = previous.question.clue;
      const newClue = next.question.clue;
      if (oldClue?.type === 'history' && newClue?.type === 'history' &&
          Array.isArray(oldClue.clues) && oldClue.clues.length > (newClue.clues?.length || 0)) {
        next.question.clue = { ...newClue, clues: oldClue.clues };
      }
    }
    roomState.value = next;
    recordVisits(next);
    if (next.status === 'running' && next.question) {
      if (!sameRoomQuestion(next)) void prepareRoomRound(next);
      else if (next.phase === 'playing') void playPreparedRoomRound(next);
    } else if (next.status === 'running' && next.phase === 'playing' && next.round === previous.round &&
        next.startAt && next.deadlineAt) {
      startRoomCountdown(next);
    } else if (next.status === 'finished' && previous.status !== 'finished') {
      resetRound();
      if (!next.finishReason) {
        // Preserve the last verdict on late delivery. The finish animation
        // catches up to the shared clock using finishElapsed().
        const delay = next.lastRound && next.revealUntil ? Math.max(1200, next.revealUntil - serverNow()) : 0;
        const finish = () => {
          finalReveal.value = false;
          roomFinishIntro.value = true;
          armFinish(3540 - finishElapsed());
        };
        if (delay) {
          finalReveal.value = true;
          revealTimer = setTimeout(finish, delay);
        } else finish();
      }
    }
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
  let lastFinished;
  function recordVisits(room) {
    const lane = room.lanes.find(p => p.id === room.clientId);
    if (userIdentity.value.kind !== 'account' || !lane) return;
    if (room.status === 'finished' && !room.finishReason && room.ranked && lastFinished !== room.matchId) {
      lastFinished = room.matchId;
      void identity.flush();
    }
  }

  function attachRoom(room) {
    listAbort?.abort();
    roomListLoading.value = botActionPending.value = false;
    pendingLeave?.abort();
    pendingLeave = null;
    api.sessionRelease = room.mediaRelease;
    resetRound();
    clockOffset = null;
    bestRoundTrip = Infinity;
    observeClock(room);
    roomState.value = room;
    recovery.value = null;
    recordVisits(room);
    roomPending.value = false;
    audio.setOkeVolume(0);
    screen.value = 'room';
    if (room.status === 'running' && room.question) void prepareRoomRound(room);
    else if (room.status === 'running' && room.phase === 'playing') startRoomCountdown(room);
    unsubscribeRoom?.();
    const ticket = roomRequest;
    clearInterval(pingTimer);
    latency.value = null;
    let pending = false;
    async function ping() {
      if (pending) { latency.value = Infinity; return; }
      pending = true;
      try {
        const sample = await api.roomAction({ room: room.code, action: 'ping' });
        if (ticket !== roomRequest) return;
        observeClock(sample);
        latency.value = Math.round(sample.roundTripMs);
        if (sample.version > roomState.value.version) {
          const state = await api.getRoom(room.code);
          if (ticket === roomRequest) applyRoomSnapshot(state);
        }
      } catch { if (ticket === roomRequest) latency.value = Infinity; }
      finally { pending = false; }
    }
    void ping();
    pingTimer = setInterval(ping, 5000);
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
    if (resumeBusy || !roomState.value?.question) return;
    resumeBusy = true;
    const ticket = roomRequest;
    const code = roomState.value.code;
    const questionId = roomState.value.question.questionId;
    try {
      if (!isIdentify) await audio.resume();
      if (ticket !== roomRequest || roomState.value?.code !== code ||
          roomState.value?.question?.questionId !== questionId) return;
      roomNeedsGesture.value = false;
      roomAudio.status = 'idle';
      await prepareRoomRound(roomState.value);
    } catch {
      if (ticket === roomRequest && roomState.value?.question?.questionId === questionId) roomNeedsGesture.value = true;
    }
    finally { resumeBusy = false; }
  }

  async function restoreRoomFromUrl(code, release = null) {
    const clean = String(code || '').trim().toUpperCase();
    if (!clean || roomState.value) return false;
    const ticket = ++roomRequest;
    try {
      const data = await api.getRoom(clean, undefined, release);
      if (ticket !== roomRequest || roomState.value || screen.value !== 'lobby') return false;
      attachRoom(data);
      return true;
    } catch (error) {
      if (ticket !== roomRequest) return false;
      if ([403, 404, 410].includes(error.status)) {
        if (recovery.value?.code === clean) recovery.value = null;
      }
      else showToast('房间暂时无法连接，请刷新重试');
      return false;
    }
  }

  function skipRoomFinish() {
    roomFinishIntro.value = false;
    clearTimeout(roomFinishTimer);
  }

  function cancelJoin() {
    listAbort?.abort();
    roomListLoading.value = false;
    if (!roomState.value) {
      roomRequest++;
      pendingRoomAction = null;
      nicknameActionToken++;
    }
  }

  function staleJoin(ticket, data) {
    if (ticket === roomRequest && screen.value === 'lobby' && !roomState.value) return false;
    void api.roomAction({ room: data.code, clientId: data.clientId, action: 'leave' }, data.mediaRelease ?? null).catch(() => {});
    return true;
  }

  function nameConflict(error, next) {
    if (error.code !== 'nickname_unavailable' || userIdentity.value.kind !== 'guest') return false;
    nicknameDraft.value = userIdentity.value.nickname;
    nicknameError.value = '该昵称不可用，请换一个。';
    nicknamePrompt.value = true;
    pendingRoomAction = next;
    return true;
  }

  // A lost POST response can leave a real seat behind. Reconcile via reads only.
  async function roomEntryError(ticket, error, retry, fallback) {
    if (ticket !== roomRequest || nameConflict(error, retry)) return;
    const conflict = error.code === 'already_in_room';
    if (conflict || !error.status || error.status >= 500 || error.code === 'invalid_response') {
      const seat = await loadPublicRooms();
      if (ticket !== roomRequest || roomState.value || screen.value !== 'lobby') return;
      if (seat) {
        if (await restoreRoomFromUrl(seat.code, seat.mediaRelease)) {
          showToast(conflict ? '已返回原房间，退出后即可换房' : '已恢复房间连接');
        }
        return;
      }
      if (conflict) return showToast(roomListError.value ? '无法确认原房间，请刷新房间列表' : '原房间状态已更新，请重试');
    }
    showToast(error.message || fallback);
  }

  function createRaceRoom() {
    ensureIdentityThen(async () => {
      if (roomBusy.value || roomState.value) return;
      const ticket = ++roomRequest;
      roomBusy.value = true;
      try {
        if (!isIdentify) void audio.resume?.().catch?.(() => {});
        const data = await api.createRoom({
          kind: 'race',
          mode: activeMode.value,
          count: roomCreate.count,
          listed: roomCreate.listed,
          capacity: roomCreate.capacity,
          answerMode: roomCreate.answerMode,
          timeLimit: roomCreate.timeLimit,
          nickname: userIdentity.value.nickname || '游客',
          ...(userIdentity.value.kind === 'guest' && { guestFavorite: userIdentity.value.favoriteCharacterId || 'daringtact' }),
        });
        if (staleJoin(ticket, data)) return;
        attachRoom(data);
      } catch (e) { await roomEntryError(ticket, e, createRaceRoom, '创建赛局失败'); }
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
        if (!isIdentify) void audio.resume?.().catch?.(() => {});
        const data = await api.joinRoom({
          room: clean,
          spectator: Boolean(spectate),
          nickname: userIdentity.value.nickname || '游客',
          ...(userIdentity.value.kind === 'guest' && { guestFavorite: userIdentity.value.favoriteCharacterId || 'daringtact' }),
        });
        if (staleJoin(ticket, data)) return;
        attachRoom(data);
      } catch (e) { await roomEntryError(ticket, e, () => joinRoomByCode(clean,spectate), '加入赛局失败'); }
      finally { roomBusy.value = false; }
    });
  }

  function elapsedMs() {
    const elapsed = roomAudio.localStart != null ? performance.now() - roomAudio.localStart :
      serverNow() - (roomState.value.startAt ?? roomState.value.question.issuedAt);
    return Math.min(roomState.value.answerLimitSec * 1000, Math.max(0, Math.round(elapsed)));
  }
  async function submitRoomAnswer(answers, pressedMs) {
    if (!roomCanAnswer.value) return;
    if (isIdentify && roomState.value?.config?.mode === 'identify-match' &&
        (!Array.isArray(answers) || answers.length !== 3 || new Set(answers).size !== 3)) return;
    const question = roomAudio;
    roomPending.value = true;
    roomState.value.submittedId = answers[0];

    const accepted = await sendRoomAction('submit', {
      questionId: roomState.value.question.questionId,
      roundNonce: roomState.value.question.roundNonce,
      answerMs: pressedMs ?? elapsedMs(),
      answers,
    });
    if (!accepted && question === roomAudio) roomPending.value = false;
  }

  async function releaseSeat(body, release, signal) {
    for (let attempt = 0; !signal.aborted; attempt++) {
      try {
        await api.roomAction(body, release);
        return true;
      } catch (error) {
        if ([403, 404, 410].includes(error.status)) return true;
        if (attempt >= 3 || error.status === 409) return false;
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
      if (pendingLeave && !pendingLeave.signal.aborted) return false;
      pendingLeave?.abort();
      pendingLeave = new AbortController();
      const ticket = roomRequest;
      const left = await releaseSeat(body, release, pendingLeave.signal);
      if (ticket !== roomRequest) return true;
      if (left) detach();
      else showToast('未能离开房间，请重试');
      pendingLeave = null;
      return Boolean(left);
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
        if (!attempt && type === 'submit' && !roomConfirmed.value && error.status !== 409) continue;
        const snapshot = await api.getRoom(room.code, signal).catch(() => null);
        if (!current()) return false;
        if (snapshot) applyRoomSnapshot(snapshot);
        if (!current()) return true;
        if (type === 'media-ready' ? myLane.value?.mediaReady : roomConfirmed.value) return true;
        // Retry only the original press while the same question is open.
        const answerWasInWindow = type === 'submit' && Number.isFinite(body.answerMs) &&
          body.answerMs >= 0 && body.answerMs <= (roomState.value.answerLimitSec || 0) * 1000;
        if (error.status === 409 && !answerWasInWindow) return false;
        if (type === 'submit' && serverNow() >= roomState.value.question.deadlineAt && !answerWasInWindow) return false;
      }
    }
    return false;
  }

  async function setBot(enabled) {
    if (!(enabled ? canAddBot.value : canRemoveBot.value)) return false;
    botActionPending.value = true;
    const ticket = roomRequest;
    const code = roomState.value.code;
    try {
      const next = await api.setRoomBot(code, enabled);
      if (ticket !== roomRequest || roomState.value?.code !== code) return false;
      applyRoomSnapshot(next);
      return true;
    } catch (error) {
      if (ticket === roomRequest) showToast(error.message || '操作失败');
      return false;
    } finally {
      if (ticket === roomRequest) botActionPending.value = false;
    }
  }

  const addBot = () => setBot(true);
  const removeBot = () => setBot(false);

  async function copyRoomInvite() {
    if (!roomState.value) return;
    const url = roomState.value.code;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('clipboard_unavailable');
      await navigator.clipboard.writeText(url);
      if (roomState.value?.code === url) showToast(`已复制房间号（${url}）`);
    } catch {
      if (roomState.value?.code === url) showToast('复制失败，房间号为 ' + url);
    }
  }

  function dispose() {
    nicknameActionToken++;
    pendingRoomAction = null;
    clearInterval(pingTimer);
    listAbort?.abort();
    roundRecovery.abort();
    pendingLeave?.abort();
    clearTimeout(revealTimer);
    roomRequest++;
    clearTimeout(roomTimer);
    clearTimeout(roomFinishTimer);
    unsubscribeRoom?.();
    unsubscribeRoom = null;
    roomState.value = null;
  }

  return {
    network, recovery, roomCanAnswer, elapsedMs,
    armFinish, finishElapsed, roomLive, roomReveal, roomListError, roomListLoading, publicRooms, roomJoinCode, roomState, roomSubmitted, roomConfirmed, roomRemainingSec, isRoomSpectator, roomReady, roomNeedsGesture,
    roomFinishIntro, roomTimeLimits, roomHasBot, canAddBot, canRemoveBot, botActionPending, addBot, removeBot,
    spectatorMuted, roomCreate, nicknameDraft, guestFavoriteDraft, nicknameError, nicknamePrompt, savingNickname,
    loadPublicRooms, closeNicknameModal, confirmNickname, openSiteLogin,
    cancelJoin, nameConflict, createRaceRoom, roomBusy, canStartRoom, joinRoomByCode, restoreRoomFromUrl, resumeRoomAudio, submitRoomAnswer, sendRoomAction, copyRoomInvite, skipRoomFinish, dispose,
  };
}
