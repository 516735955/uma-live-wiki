import { gameName as game, gamePath, identifyLabel, isIdentify } from './game-mode.js';
import { IdentifyMark, IdentifyMedal } from '../identify/glyph.js';
import { poster, preparePoster } from './poster-export.js';
import { device } from '/src/battle/client/device.js';
import { mobileBrowser } from '/src/shared/tracen-install.js';
import { rateListening, isIdentifyConfig } from './rating-and-achievements.js';

const { ref, reactive, computed, watch, onBeforeUnmount } = Vue;
const cardTitle = isIdentify ? '识马训练员名片' : '训练员名片';
const honorTitle = isIdentify ? '识马荣誉展台' : '特雷森荣誉展台';

export function titleOf(cfg, short=false) {
  if (!cfg) return game;
  if (isIdentify || isIdentifyConfig(cfg)) {
    const mode = identifyLabel(cfg.mode) || '识马挑战';
    const blind = cfg.answerMode === 'blind';
    if (short) return mode+' · '+(blind ? '盲选' : cfg.mode === 'identify-match' ? '配对' : '四选一');
    const count = cfg.count ? cfg.count+'题' : '';
    const play = cfg.play === 'room' || cfg.play === 'race' ? '冲线赛'+count :
      cfg.play === 'challenge' ? '挑战'+(cfg.lives ? cfg.lives+'命' : '') :
      cfg.play === 'standard' ? '常规'+count : count;
    const clock = cfg.timeLimit === 0 ? '练习' : cfg.timeLimit && cfg.timeLimit+'秒';
    return [mode, play, clock, blind && '盲选'].filter(Boolean).join(' · ');
  }
  const mode = { song: '猜歌曲', 'chara-voice': '语音', 'chara-solo': 'Solo' }[cfg.mode];
  const play = cfg.play === 'room' ? '冲线赛' : { standard: '常规赛', challenge: '挑战赛', race: '合唱赛' }[cfg.play];
  return [!short && mode, play, cfg.play === 'challenge' ? cfg.lives+'命' : cfg.count && cfg.count+'题', cfg.timeLimit ? cfg.timeLimit+'秒' : '练习', cfg.answerMode==='blind'?'盲选':cfg.play==='race'?'四选二':'四选一'].filter(Boolean).join(' ');
}

function identifyMedal({ id, lit }) {
  const category = /^(room|race|spectator)/.test(id) ? 'room' : /^(axis|career|rating)/.test(id) ? 'career' :
    /^(challenge|blind|perfect|short)/.test(id) ? 'deduction' : 'visual';
  return Vue.h(IdentifyMedal, { category, lit, style:{ height:'auto' } });
}

export function usePlayer(c, api) {
  const panel = ref('');
  const account = computed(() => c.userIdentity.value.kind === 'account');
  const oshi = computed(() => c.userIdentity.value.favoriteCharacterId || 'daringtact');
  const openCard = ref(null);
  const contacts=ref([]);
  function credits() {
    return load('credits',async()=>{
      const {cards}=await api.request('credits');
      return () => {
        contacts.value = cards.map((card,i) => {
          const qq = ['944476004','516735955'][i];
          const qqURL = !qq ? '' : device.android ? 'https://wpa.qq.com/msgrd?v=3&uin='+qq+'&site=qq&menu=yes'
            : mobileBrowser() ? 'mqqwpa://im/chat?chat_type=wpa&uin='+qq+'&version=1&src_type=web'
            : 'tencent://message/?uin='+qq+'&Site=qq&Menu=yes';
          return {card, email:['alaemiryoung@163.com','516735955@qq.com'][i], qq, qqURL};
        });
      };
    });
  }
  const result = ref(null);
  const history = ref([]);
  const more = ref(false);
  const busy = ref(false);
  const failed = ref(false);
  const badge = ref(null);
  const picture = ref('');
  const shareable = ref(false);
  let posterFile;
  async function sendPoster() {
    try { await navigator.share({ files: [posterFile] }); }
    catch (error) {
      if (error.name !== 'AbortError') shareable.value = false;
    }
  }
  const own = ref(false);
  const showWait = ref(false);
  let sequence = 0, timer, sharing = 0;
  const activity = computed(() => c.stageProgress.value !== 100 ? 'stage' : c.needsPlaybackGesture.value ? '' :
    c.lobbyLoading.value ? 'lobby' : c.audioLoading.value ? 'clip' : c.replayLoading.value ? 'replay' :
    c.roomBusy.value || c.roomState.value?.phase === 'preparing' ? 'room' : c.busy.value ? 'action' : '');
  let started = performance.now();
  watch(activity, (current, last) => {
    const ms = Math.round(performance.now() - started);
    started = performance.now();
    if (ms > 1200 && last && document.visibilityState === 'visible')
      void api.request('timing', { body: { step:last, ms } }).catch(() => {});
  });
  const wait = computed(() => Boolean(activity.value && activity.value !== 'stage' &&
    !['clip','room','lobby'].includes(activity.value)));
  watch(wait, loading => {
    clearTimeout(timer);
    showWait.value = false;
    if (loading) timer = setTimeout(() => { showWait.value = true; }, 300);
  }, { immediate:true });
  function closePreview() {
    sharing++;
    posterFile = null;
    shareable.value = false;
    if (picture.value.startsWith('blob:')) URL.revokeObjectURL(picture.value);
    picture.value = '';
  }
  function close() {
    sequence++;
    panel.value = '';
    contacts.value=[];
    busy.value = false;
    failed.value = false;
    closePreview();
  }
  function backHistory() {
    sequence++;
    busy.value = false;
    failed.value = false;
    result.value = null;
    panel.value = 'history';
  }
  watch(() => c.userIdentity.value.account_id, () => {
    close();
    result.value = openCard.value = null;
    history.value = [];
  });
  function keyboard(e) {
    if (!picture.value && !panel.value) return;
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key !== 'Escape' && e.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
    e.stopImmediatePropagation();
    if (e.key === 'Escape') picture.value ? closePreview() : close();
  }
  window.addEventListener('keydown', keyboard, true);
  onBeforeUnmount(() => { close(); clearTimeout(timer); window.removeEventListener('keydown', keyboard, true); });
  const roster = computed(() => {
    const ids = panel.value === 'guestFavorite' ? c.favoriteCharacters.value : c.showcaseCharacters.value;
    return ids.map(c.charInfo).filter(Boolean);
  });
  function art(id) {
    const role = c.charInfo(id);
    return role?.stand || role?.av || '';
  }
  function avatar(card) {
    return card?.avatarUrl || (card?.avatarKind === 'character' && c.charInfo(card.avatarValue)?.av)
      || c.charInfo(card?.oshi)?.av || '';
  }
  watch(() => c.stageProgress.value === 100 && art(oshi.value), src => {
    if (src !== false) preparePoster(src);
  }, { immediate: true });
  const name = computed(() => c.userIdentity.value.nickname || '游客');
  const colors = computed(() => {
    const role = c.charInfo(oshi.value);
    return { '--oshi':role?.main || 'var(--turf)', '--oshi-sub':role?.sub || 'var(--aqua)' };
  });
  const badgeName = id => c.achievementList.value.find(item => item.id === id)?.name || '';
  const cardBadges = computed(() => {
    const ids = openCard.value?.badges || [];
    return isIdentify ? ids.filter(badgeName) : ids;
  });
  function answerLabel(value, row) {
    if (Array.isArray(value)) return value.map(item => answerLabel(item, row) || '未作答').join('、');
    const id = value?.id ?? value?.characterId ?? value;
    if (!id) return '';
    const detail = row?.clip?.detail || row?.detail;
    const option = row?.options?.find(item => item.id === id) || row?.expected?.find(item => item.id === id);
    const label = [value?.zh, option?.zh, value?.label, option?.label].find(text => text && text !== id);
    if (/^line-/.test(id) || detail?.type === 'reverse') {
      // Blind reviews only contain disclosed lines, so their indexes can be sparse.
      const line = detail?.lines?.find(item => item.id === id) || row?.clue?.bank?.find(item => item.id === id);
      return line?.zh || label || line?.ja || value?.ja || option?.ja || '台词未收录';
    }
    const role = c.charInfo(id);
    return role?.zh || label || role?.ja || '未知马娘';
  }
  let retry;
  async function load(page, fn) {
    const id = ++sequence;
    panel.value = page;
    busy.value = true;
    failed.value = false;
    retry = () => load(page, fn);
    try {
      const apply = await fn();
      if (id === sequence) apply();
    } catch { if (id === sequence) failed.value = true; }
    finally { if (id === sequence) busy.value = false; }
  }
  function card(data) {
    c.nicknamePrompt.value = false;
    own.value = !data;
    if (data) {
      sequence++;
      busy.value = failed.value = false;
      openCard.value = data;
      panel.value = 'card';
      return;
    }
    return load('card', async () => {
      const profile = await api.request('card');
      return () => { openCard.value = profile; };
    });
  }
  function save(body) {
    return load('card', async () => {
      const saved = await api.request('card', { body });
      return () => { openCard.value = saved; own.value = true; };
    });
  }
  const offset=ref(0),historyTop=ref(0);
  function recent(start=0) {
    c.nicknamePrompt.value = false;
    start=Number.isInteger(start)?Math.max(0,start):0;
    return load('history',async () => {
      const page = await api.request('history',{query:{offset:start}});
      return () => { offset.value=start; historyTop.value=0; history.value=page.rows; more.value = page.more; };
    });
  }
  function detail(runId,top=0) {
    result.value = null;
    historyTop.value=top;
    return load('match', async () => {
      const match = await api.request('history',{query:{runId}});
      return () => { result.value = match; };
    });
  }
  const featured = computed(() => (c.profile.stats?.card?.badges || c.unlockedAchievements.value.map(a=>a.id))
    .filter(key=>c.unlockedAchievements.value.some(a=>a.id===key)).slice(0,3));
  function toggleBadge(id) {
    const list = featured.value;
    const badges = list.includes(id) ? list.filter(i=>i!==id) : [...list.slice(-2),id];
    return load('badge', async () => {
      const saved = await api.request('card',{body:{badges}});
      return () => { c.profile.stats.card = { ...c.profile.stats.card, badges:saved.badges }; };
    });
  }
  function roomMatch() {
    const room=c.roomState.value;
    return { kind:'room', config:room.config, lanes:room.lanes.filter(l=>l.role==='player').map(l=>({...l,mine:l.id===room.clientId,name:l.nickname||l.name})).sort((a,b)=>b.meters-a.meters),
      rounds:room.roundHistory.map(row=>row.outcomes.find(o=>o.id===room.clientId) || {}) };
  }
  function place(lanes, lane) {
    const position = lanes.filter(p => p.meters > lane.meters).length + 1;
    return (lanes.filter(p => p.meters === lane.meters).length > 1 ? '并列' : '') + '第' + position + '名';
  }
  function headline(row) {
    if (row.kind === 'room') {
      const mine = row.lanes?.find(l => l.mine);
      return mine ? place(row.lanes, mine) + '　' + mine.meters + 'm' : '冲线赛';
    }
    return row.config?.play === 'challenge' ? '答对 ' + row.correct + ' 题' : row.correct+'/'+row.played;
  }
  function date(ts) { return new Date(ts).toLocaleDateString('zh-CN'); }
  async function share(type,row) {
    closePreview();
    const turn=sharing;
    picture.value='wait';
    const id=type==='card' ? row.oshi : oshi.value;
    const role = c.charInfo(id);
    const face = avatar(type === 'card' ? row : c.userIdentity.value) || role?.av;
    const portrait = isIdentify ? role?.stand : art(id);
    const base={art:portrait === face ? '' : portrait, color:role?.main, role:role?.zh, name:name.value, type,
      avatar:face, gameName:game, shareUrl:gamePath};
    if(type==='card') Object.assign(base,{title:cardTitle, name:row.nickname, ability:row.ability, rank:row.level && c.rankIconFor(row.level),
      headline:row.result ? headline(row.result) : row.level, sub:row.result ? titleOf(row.result.config) : isIdentify ? '识马综合评级' : '听力等级',
      badges:(row.badges || []).map(badgeName).filter(Boolean), score:row.result?.score});
    if(type==='badge') {
      const award = isIdentify ? c.achievementList.value.find(item => item.id === row.id) : row;
      Object.assign(base,{title:honorTitle, headline:award?.name || honorTitle,sub:award?.desc || '',rank:'/media/battle/cup.svg'});
    }
    if(type==='invite') Object.assign(base,{title:'冲线赛',headline:row.code, sub:'房间号', invite:row.code,
      detail:titleOf({...row.config,play:'room'})});
    if(type==='match') {
      if(row.kind==='room') Object.assign(base,{ title:'冲线赛',headline:headline(row),sub:titleOf({...row.config,play:'room'}),
        lanes:row.lanes,rounds:row.rounds });
      else Object.assign(base,{title:isIdentify ? titleOf(row.config) : row.title || titleOf(row.config), headline:headline(row),
        sub:row.practice?'不计时练习':row.score+' 分',rank:row.rankIconUrl || (row.correctElapsedMs!=null && c.rankIconFor(rateListening({...row,...row.config}).level)),
        rounds:row.rounds, note:row.dateText || date(row.finishedAt), streak:row.bestStreak, personalBest:row.personalBest});
    }
    try {
      const file = await poster(base);
      if (turn !== sharing) return;
      posterFile = file;
      picture.value = URL.createObjectURL(file);
    } catch {
      if (turn === sharing) picture.value = 'error';
      return;
    }
    try { shareable.value = !device.android && !!navigator.share && !!navigator.canShare?.({ files: [posterFile] }); }
    catch { shareable.value = false; }
  }
  return reactive({panel, contacts, credits, account, oshi, colors, openCard, history, offset, historyTop, result, busy, failed, more, picture, badge,
    own, name, featured, roster, showWait, close, backHistory, closePreview, art, avatar, badgeName, card, save, recent, detail,
    cardTitle, honorTitle, cardBadges, answerLabel, identifyMedal, identifyMark:() => Vue.h(IdentifyMark),
    place, titleOf, toggleBadge, share, shareable, sendPoster, headline, date, roomMatch, retry:()=>retry?.()});
}
