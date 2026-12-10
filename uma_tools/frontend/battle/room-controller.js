import { playBattleSfx } from '/uma_tools/frontend/battle/audio-engine.js';
import { evaluateAchievements } from '/uma_tools/frontend/battle/rating-and-achievements.js';

const { ref, reactive, computed, watch } = Vue;

export function createRoomController({
  api, audio, identity, profile, userIdentity, activeMode, soloCfg,
  screen, blindQuery, blindOpen, questionAudio, showToast, syncPetMount,
}) {
  const publicRooms = ref([]);
  const roomJoinCode = ref('');
  const roomState = ref(null);
  const roomSubmitted = ref(false);
  const roomRemainingSec = ref(0);
  const spectatorMuted = ref(false);
  const roomCreate = reactive({ capacity: 6, count: 10, answerMode: 'choice', timeLimit: 10 });
  const nicknameDraft = ref(profile.nickname || '');
  const nicknamePrompt = ref(false);
  let pendingRoomAction = null;
  let unsubscribeRoom = null;
  let roomTimer = 0;

  const isRoomSpectator = computed(() => {
    if (!roomState.value) return false;
    const me = (roomState.value.lanes || []).find(l => l.id === roomState.value.clientId);
    return me?.role === 'spectator';
  });
  const roomReady = computed(() => {
    const me = roomState.value && (roomState.value.lanes || []).find(l => l.id === roomState.value.clientId);
    return Boolean(me?.ready);
  });

  async function loadPublicRooms() {
    try { publicRooms.value = (await api.listRooms()).rooms || []; }
    catch { publicRooms.value = []; }
  }

  function ensureIdentityThen(fn) {
    if (userIdentity.value.kind === 'account' || userIdentity.value.nickname) return fn();
    pendingRoomAction = fn;
    nicknamePrompt.value = true;
  }

  function closeNicknameModal() {
    nicknamePrompt.value = false;
    pendingRoomAction = null;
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
      const rem = Math.max(0, Math.min(limitSec, (next.question.deadlineAt - Date.now()) / 1000));
      roomRemainingSec.value = rem;
      if (rem <= 0) clearInterval(roomTimer);
    };
    update();
    roomTimer = window.setInterval(update, 80);
  }

  function attachRoom(room) {
    roomState.value = room;
    roomSubmitted.value = false;
    screen.value = 'room';
    unsubscribeRoom?.();
    unsubscribeRoom = api.subscribeRoom({
      room: room.code,
      clientId: room.clientId,
      onState: next => {
        const prevRound = roomState.value?.round;
        roomState.value = next;
        if (next.status === 'running' && next.question && next.round !== prevRound) {
          roomSubmitted.value = false;
          blindQuery.value = '';
          blindOpen.value = false;
          if (!spectatorMuted.value || !isRoomSpectator.value) {
            // Do not start the visible clock until this round has decoded and
            // actually begun. A failed room track must never become a silent
            // timeout or an answer submission.
            void audio.play(questionAudio(next.question, next.config))
              .then(() => {
                if (roomState.value?.round === next.round) startRoomCountdown(next);
              })
              .catch(() => showToast('本轮音频准备失败，正在等待下一轮'));
          } else {
            startRoomCountdown(next);
          }
        } else if (next.status === 'finished') {
          clearInterval(roomTimer);
          audio.stop();
          playBattleSfx('finish');
        }
      },
      onRemoved: () => {
        clearInterval(roomTimer);
        audio.stop();
        roomState.value = null;
        screen.value = 'lobby';
        showToast('已离开赛局');
        syncPetMount();
      },
    });
  }

  function createRaceRoom() {
    ensureIdentityThen(async () => {
      try {
        await audio.resume();
        const data = await api.createRoom({
          kind: 'race',
          mode: activeMode.value,
          count: roomCreate.count,
          capacity: roomCreate.capacity,
          answerMode: roomCreate.answerMode,
          timeLimit: roomCreate.timeLimit,
          nickname: userIdentity.value.nickname || '训练员',
          avatarUrl: userIdentity.value.avatarUrl || '',
        });
        const nextStats = { ...profile.stats, roomsHosted: (profile.stats?.roomsHosted || 0) + 1 };
        const evals = evaluateAchievements(nextStats, profile.achievements);
        const achMap = Object.fromEntries(evals.map(a => [a.id, { progress: a.progress, unlocked: a.unlocked }]));
        identity.save({ stats: nextStats, achievements: achMap });
        attachRoom(data);
      } catch (e) { showToast(e.message || '创建赛局失败'); }
    });
  }

  function joinRoomByCode(code, spectate = false) {
    const clean = String(code || roomJoinCode.value || '').trim().toUpperCase();
    if (!clean) return showToast('请输入房间码');
    ensureIdentityThen(async () => {
      try {
        await audio.resume();
        const data = await api.joinRoom({
          room: clean,
          spectator: Boolean(spectate),
          nickname: userIdentity.value.nickname || '训练员',
          avatarUrl: userIdentity.value.avatarUrl || '',
        });
        if (spectate) {
          const nextStats = { ...profile.stats, spectated: (profile.stats?.spectated || 0) + 1 };
          identity.save({ stats: nextStats });
        }
        attachRoom(data);
      } catch (e) { showToast(e.message || '加入赛局失败'); }
    });
  }

  async function submitRoomAnswer(answers) {
    if (!roomState.value?.question || roomSubmitted.value) return;
    roomSubmitted.value = true;
    playBattleSfx('tap');
    const accepted = await sendRoomAction('submit', {
      questionId: roomState.value.question.questionId,
      roundNonce: roomState.value.question.roundNonce,
      answers,
    });
    if (!accepted) roomSubmitted.value = false;
  }

  async function sendRoomAction(type, extra = {}) {
    if (!roomState.value) return false;
    try {
      const data = await api.roomAction({
        room: roomState.value.code,
        clientId: roomState.value.clientId,
        action: type,
        ...extra,
      });
      if (type === 'leave') {
        unsubscribeRoom?.();
        clearInterval(roomTimer);
        audio.stop();
        roomState.value = null;
        screen.value = 'lobby';
        syncPetMount();
      } else if (data?.code) {
        roomState.value = data;
      }
      return true;
    } catch (e) { showToast(e.message || '操作失败'); return false; }
  }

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
    clearInterval(roomTimer);
    unsubscribeRoom?.();
  }

  return {
    publicRooms, roomJoinCode, roomState, roomSubmitted, roomRemainingSec, isRoomSpectator, roomReady,
    spectatorMuted, roomCreate, nicknameDraft, nicknamePrompt,
    loadPublicRooms, closeNicknameModal, confirmNickname, openSiteLogin,
    createRaceRoom, joinRoomByCode, submitRoomAnswer, sendRoomAction, copyRoomInvite, dispose,
  };
}
