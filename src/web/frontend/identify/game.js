import { account, accountModal, openAccountModal, closeAccountModal, startAccount, refreshSession } from '../account-state.js';
import { registerAccountControls } from '../account-controls.js';
import { createSelectionSearch } from '../selection-search.js';
import { kinds, visual, casual, duration } from './rules.js';
import { drawPortrait, decodeLayer, GamePortrait } from './portrait.js';
import { transfer, rememberRelease, savedRelease } from './connection.js';
import { useAlbum } from './album.js';
import { Glyph } from './glyph.js';
import { device, external } from '/src/battle/client/device.js';
import '/src/battle/client/anti-copy.js';
import { gameShell, returnFromLobby, setGameTheme, tabShift } from '../views/game-shell.js';
import { createCompanionStage } from '../battle/companion-stage.js';

const { ref, computed, watch, nextTick, onMounted, onUnmounted } = Vue;
const tabs = {solo:'单人',room:'联机',rank:'排行',album:'图鉴'};
const titles = {solo:'单人挑战',room:'好友对战'};
const domains = {visual:'视觉',quote:'台词',profile:'档案',history:'史实'};
const boards = {overall:'综合榜',type:'题型榜'};
const shelves = {album:'角色图鉴',badges:'徽章',history:'战绩'};
const fields = {height:'身高',birth:'生日',weight:'体重'};
const swatchLabels = ['发色 1','发色 2','衣装 1','衣装 2','衣装 3','衣装 4','配饰'];
const awards = Object.fromEntries(Object.entries({
  first:['初次报到','完成首场比赛'],
  'all-types':['全能训练员','参加全部正式题型'],
  master:['首席观察员','单人挑战达到9000分'],
  'ten-streak':['一气呵成','连续答对十题'],
  'first-win':['初露锋芒','首次赢得联机比赛'],
  perfect:['火眼金睛','单局十题全部答对'],
  'room-streak':['三连冠','联机连续赢得三场'],
}).map(([id,a])=>['identify-'+id,a]));
const formal = Object.keys(kinds).filter(t=>!casual.includes(t));
const api = '/api/battle/identify/';
const badge = level=>'/media/battle/ranks/'+String(level||'g').toLowerCase()+'.png';
const link = id=>'/zh-Hans/database/characters/'+encodeURIComponent(id);
const first = id=>Array.isArray(id)?id[0]:id;
const dateLabel = at=>new Date(at).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai',month:'short',day:'numeric'});
const session = startAccount();
const dark = matchMedia('(prefers-color-scheme: dark)');
const theme=ref('light');
function paintTheme(next,remember=false) {
  setGameTheme(theme,next,remember);
  device.post('edge',document.querySelector('meta[name="theme-color"]').content);
}
function syncTheme() {
  let preference;
  try {preference=localStorage.getItem('uma.battle.theme');} catch {}
  paintTheme(preference==='dark'||preference!=='light'&&dark.matches?'dark':'light');
}
const toggleTheme=()=>paintTheme(theme.value==='light'?'dark':'light',true);
syncTheme();
function tabId() {
  const fresh=Array.from(crypto.getRandomValues(new Uint8Array(16)),n=>n.toString(16).padStart(2,'0')).join('');
  try {
    const client=sessionStorage.getItem('identify-tab')||fresh;
    sessionStorage.setItem('identify-tab',client);
    return client;
  } catch {return fresh;}
}
const client=tabId();
const FOCUSABLE = 'a[href],button:not(:disabled),input:not(:disabled),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])';


function setup() {
  const home=ref(), g=ref(), tab=ref('solo'), type=ref('colors'), code=ref(''), board=ref('overall'), shelf=ref('album');
  const rankType=ref(''), rankFiltersOpen=ref(false), rankFailed=ref(false), ready=ref(false), recovering=ref(false);
  const pending=ref(''), sending=ref(null), leaving=ref(''), imageError=ref(false), painted=ref(false);
  const review=ref(null), fetchingReview=ref(-1), reviewClue=ref(), answerIndex=ref(0);
  const ranking=ref([]), card=ref(), cardLoading=ref(false), loadingBoard=ref(false), error=ref(''), toastTone=ref('info');
  const confirm=ref(''), busy=ref(false), roomError=ref(''), announcement=ref('');
  const clue=ref(null), revealClue=ref(null), pet=ref(), loadFailed=ref(false), model=ref(false);
  const canvas=ref(), meterBar=ref();
  const letter=ref(0), playing=ref(false);
  const compareId=ref(null), compareFailed=ref(false), picked=ref(null);
  const shift=ref(0), hasStage=ref(true), rankList=ref(null);
  const mine=computed(()=>home.value?.mine);
  const favorite=computed(()=>home.value?.favorite || home.value?.pet?.companionCharacterId || 'daringtact');
  const takeover=ref(null);
  let invitation='';
  const unsaved=computed(()=>!!(g.value?.phase==='end' && home.value?.accountId && !g.value.practice && !g.value.saved));
  const collection=computed(()=>mine.value?.collection || []);
  const menu=computed(()=>Object.hasOwn(titles,tab.value));
  const group=computed(()=>visual.includes(type.value)?'visual':casual.includes(type.value)?'quote':type.value);
  const cta=computed(()=>tab.value==='room'?'创建房间':casual.includes(type.value)?'开始练习':'开始挑战');
  let index=new Map(), audio, notice, boardRequest=0, watcher, generation=0, homeRequest=0;
  let cardRequest=0, reviewRequest, animation, retryTimer, returnReset, guestName='';
  let revealClueRequest=null, boardController=null, cardController=null;
  let recoverAttempts=0, sharing=false, lastFocused=null, pendingBacks=0, toastId=0;
  const searchFn=ref(null), dictionaryLoading=ref(false);
  const person=id=>index.get(id)||{id,zh:'未知角色'};
  const name=id=>Array.isArray(id)?id.map(name).join('、'):person(id).zh;
  const own=computed(()=>g.value?.players.find(t=>t.id===g.value.me));
  const podium=computed(()=>[...g.value.players].sort((a,b)=>b.total-a.total));
  const position=p=>podium.value.findIndex(t=>t.total===p.total)+1;
  const place=computed(()=>position(own.value));
  function delta(p){
    if(g.value.phase!=='reveal')return '';
    const previous=g.value.players.filter(o=>o.total-o.score>p.total-p.score).length+1;
    return previous>position(p)?'升'+(previous-position(p)):'';
  }
  const r=computed(()=>review.value||(g.value?.phase==='reveal'?g.value.result:null));
  const reviewing=computed(()=>!!review.value);
  const firstLetter=row=>row.type==='reverse'?row.correctIndex:0;
  function selectCompare(id){
    compareId.value=id;
    compareFailed.value=false;
  }
  const sample=ref(0);
  watch([()=>!!r.value,()=>g.value?.id,()=>g.value?.index,answerIndex],()=>{
    const row=r.value;
    sample.value=0;
    if(!row)return;
    selectCompare(row.pick!=null&&!row.correct?row.pick:row.choices?.find(id=>id!==row.answer));
  },{flush:'sync'});
  const canCompare=computed(()=>!!(r.value?.alternatives||r.value?.reveal?.profiles||r.value?.reveal?.evidence));
  const comparison=computed(()=>r.value?.alternatives?.find(a=>a.id===compareId.value));
  const line=computed(()=>(r.value||g.value)?.lines?.[letter.value]);
  const hero=computed(()=>person((r.value&&line.value?.characterId)||first(r.value?.answer)));
  const album=useAlbum({home,request,find:q=>searchFn.value?searchFn.value(q):[],tell});
  let albumScroll=0;
  watch(()=>album.page,(page,previous)=>{
    if(page && !previous)albumScroll=document.querySelector('.album')?.scrollTop||0;
    if(!page && previous)nextTick(()=>{
      const list=document.querySelector('.album');
      if(list){
        list.scrollTop=albumScroll;
        list.querySelector('[data-character="'+CSS.escape(previous)+'"]')?.focus({preventScroll:true});
      }
    });
  });
  function announce(msg) {
    if (!msg) return;
    announcement.value = '';
    nextTick(() => { announcement.value = msg; });
  }
  function revokeRevealClue() {
    revealClueRequest?.abort();
    revealClueRequest=null;
    if (revealClue.value) { URL.revokeObjectURL(revealClue.value); revealClue.value=null; }
  }
  // When reloading directly onto reveal, decode the no-store clue image once
  // into a blob URL so traced + compare share it instead of fetching twice.
  watch([()=>r.value?.visual?.asset, ()=>clue.value, ()=>review.value], async ([asset, liveClue, rev]) => {
    revokeRevealClue();
    if (!asset || liveClue || rev) return;
    const ctrl = revealClueRequest = new AbortController();
    try {
      const img = await decodeLayer(asset, ctrl.signal, kinds[g.value?.type] || '本题视觉线索图');
      if (ctrl.signal.aborted) { URL.revokeObjectURL(img.src); return; }
      revealClue.value = img.src;
    } catch {}
  }, { immediate: true });

  const horseLink=computed(()=>'/zh-Hans/database/horses/'+encodeURIComponent(r.value.reveal.horseId||hero.value.id));
  const canExit=computed(()=>g.value && g.value.phase!=='end'&&
    !(g.value.index+1===g.value.count&&(sending.value||g.value.submitted||g.value.phase==='reveal')));
  const clock=ref(0);
  let offset=0, bestRtt=Infinity;
  const time=()=>performance.now()+offset;
  const hasClueData=computed(()=>{
    const state=g.value;
    if(!state)return false;
    if(state.submitted)return true;
    if(state.choices?.length!==4)return false;
    if(visual.includes(state.type))return Boolean(state.visual && painted.value &&
      (state.visual.kind!=='swatches'||state.visual.colors?.length===7));
    if(state.type==='profile')return Object.keys(fields).every(key=>!!state.profile?.[key]);
    if(state.type==='history')return Boolean(state.clues?.[0]);
    return state.lines?.length===(state.type==='reverse'?4:1) && state.lines.every(row=>row.zh&&row.ja);
  });
  const started=computed(()=>g.value?.phase==='play'&&clock.value>=g.value.start&&hasClueData.value);
  const observing=computed(()=>started.value&&!sending.value&&!g.value.submitted&&clock.value<g.value.until);
  const pressing=ref(false);
  const options=computed(()=>r.value?.choices || (started.value && g.value.choices) || []);
  const winner=id=>!!r.value&&id===(r.value.type==='reverse'?r.value.correctIndex:r.value.answer);
  function feedback(id) {
    const row=r.value;
    return {
      'is-correct':winner(id),
      'is-wrong':!!row&&id===row.pick&&!row.correct,
      'held-choice':!row&&picked.value===id,
      'inspecting':!!row&&(canCompare.value&&compareId.value===id||row.type==='reverse'&&letter.value===id),
    };
  }
  function viewOption(id) {
    if(!r.value)return;
    if(r.value.type==='reverse')switchLine(id);
    else if(canCompare.value&&!winner(id))selectCompare(id);
  }
  const deadline=computed(()=>{
    const state=g.value;
    if(!state)return null;
    if(state.phase==='play')return state.submitted?null:state.until;
    return state.phase==='reveal'&&state.code ? state.until : null;
  });
  const remaining=computed(()=>deadline.value==null?null:Math.max(0,deadline.value-clock.value));
  const meterTone=computed(()=>{
    if(!g.value)return '';
    if(g.value.phase==='reveal'&&!g.value.code)return r.value?.correct?'ok':'neutral';
    if(g.value.phase==='play'&&remaining.value!=null&&remaining.value<=2000)return 'urgent';
    return '';
  });
  const seconds=computed(()=>remaining.value==null?'':(Math.ceil(remaining.value/100)/10).toFixed(1));
  const roundKey=computed(()=>g.value?g.value.id+':'+g.value.index:'');

  function syncMeter(now = time()) {
    const bar = meterBar.value;
    const state = g.value;
    if (!bar || !state) return;
    let frac = 1;
    if (state.phase === 'reveal' && !state.code) {
      frac = r.value?.timeout ? 0 : Math.max(0, Math.min(1, 1 - (r.value?.elapsed || 0) / duration(state.type)));
    } else if (deadline.value!=null) {
      const denom = state.phase === 'reveal' ? 7500 : duration(state.type);
      frac = Math.max(0, Math.min(1, (deadline.value - now) / denom));
    }
    bar.style.transform = 'scaleX(' + frac + ')';
  }

  function runClock() {
    animation=0;
    const state=g.value;
    if(!state || !(state.phase==='play'||state.phase==='reveal'&&state.code)) return;
    const now=time();
    syncMeter(now);
    if(deadline.value==null)return;
    const justStarted = state.phase==='play' && clock.value < state.start && now >= state.start;
    if (justStarted || Math.abs(now - clock.value) >= 32 || now >= deadline.value) clock.value=now;
    if(now<deadline.value) animation=requestAnimationFrame(runClock);
  }
  watch([g, r, started], () => syncMeter(), { flush: 'post' });
  watch(() => g.value?.clues?.length, (len, prev) => {
    if (len && prev && len > prev && g.value?.type === 'history') {
      announce(`第 ${len} 条线索：${g.value.clues[len - 1]}`);
    }
  });

  function tell(message, tone = 'error') {
    const id=++toastId;
    toastTone.value = tone;
    error.value = '';
    clearTimeout(notice);
    nextTick(() => {
      if(id!==toastId)return;
      error.value = message;
      notice = setTimeout(() => { if (ready.value && toastId===id) error.value = ''; }, 3100);
    });
  }
  async function request(op, params={}, body, signal) {
    const active=['state','watch','act','review'].includes(op);
    const release=active&&(g.value?.release||savedRelease());
    const url=api+op+'?'+new URLSearchParams({...params,...(op==='state'||op==='watch'?{client}:{}),...(release?{battle_release:release}:{})});
    const replayable=op==='act'&&['ready','answer','next','save','leave'].includes(body?.action);
    return transfer(url,{body,signal,decode:res=>res.json(),retry:replayable||op==='home'||op==='review',
      limit:op==='watch'?17000:replayable?2400:8000});
  }
  let homeController;
  async function refresh() {
    const token=++homeRequest;
    homeController?.abort();
    const controller=homeController=new AbortController();
    let favoriteId='';
    try{
      const profile=JSON.parse(localStorage.getItem('uma.battle.profile.v1'));
      const f=profile?.guestFavorite;
      favoriteId=f?.id||f?.character_id||(typeof f==='string'?f:'');
      guestName=typeof profile?.nickname==='string'?profile.nickname:'';
    }catch{}
    let h;
    try {
      h=await request('home',{favorite:favoriteId},null,controller.signal);
    }catch(error){
      if(controller.signal.aborted)return;
      throw error;
    }finally{
      if(homeController===controller)homeController=null;
    }
    if(token!==homeRequest)return;
    if(!home.value || h.release!==home.value.release) {
      index=new Map((h.favorites||[]).map(p=>[p.id,{...p,img:p.av}]));
      for(const person of h.roster)index.set(person.id,person);
      searchFn.value=query=>{
        const q=query.trim().toLowerCase();
        return h.roster.filter(p=>[p.zh,p.ja,p.en,...(p.aliases||[])].some(n=>n?.toLowerCase().includes(q))).map(row=>({row}));
      };
    }
    if(home.value?.accountId!==h.accountId){
      album.close(); dismiss(); takeover.value=null;boardController?.abort();
      if(home.value)rememberAnswer(null);
      ranking.value=[]; boardRequest++;loadingBoard.value=false;
    }
    home.value=h;
    if(h.activeRelease&&h.active&&!g.value)rememberRelease(h.activeRelease);
    // The public reading dictionary only enhances album search.
    if(window.UmaSearch && !searchFn.value?.indexed) {
      dictionaryLoading.value=true;
      Promise.resolve().then(()=>window.UmaSearch.ready()).then(()=>{
        if(token!==homeRequest)return;
        searchFn.value=Object.assign(createSelectionSearch(h.roster),{indexed:true});
      }).catch(()=>{}).finally(()=>{if(token===homeRequest)dictionaryLoading.value=false;});
    }
    // Keep account-state synchronized with server cookie identity so retrying
    // after offline boot never produces split-brain login state.
    const accountUserId = account.user?.id != null ? String(account.user.id) : null;
    const serverAccountId = h.accountId != null ? String(h.accountId) : null;
    if (account.ready && (account.sessionError || accountUserId !== serverAccountId)) {
      void refreshSession();
    }
  }
  async function boot() {
    error.value='';
    try {
      await (account.sessionError ? refreshSession() : session).then(refresh);
      const inviteCode=new URLSearchParams(location.search).get('room');
      if(inviteCode&&/^\d{6}$/.test(inviteCode)){tab.value='room';restoreType('room');code.value=invitation=inviteCode;}
      if(home.value.active||savedRelease())await recover();
      ready.value=true;
      if(!g.value&&tab.value==='rank')rank();
    } catch {tell('资料加载失败，请重试');}
  }
  onMounted(boot);
  watch(()=>accountModal.open,open=>{
    if(!open&&!g.value)refresh().then(async()=>{
      if(home.value.active)await recover();
      else if(tab.value==='rank')rank();
    }).catch(()=>tell('账号同步失败'));
  });
  const anyModalOpen = computed(() => Boolean(accountModal.open || album.preview || card.value || cardLoading.value || confirm.value || takeover.value));
  const getAnimations=()=>home.value?.animations||[];
  const getAnimation=i=>getAnimations()[i % getAnimations().length];
  const inLobby=()=>!g.value&&menu.value&&hasStage.value;
  const stage=createCompanionStage({
    loadStage:()=>import('../battle/stage-3d.js'),getAnimations,getAnimation,inLobby,
    canIdle:()=>inLobby()&&!anyModalOpen.value,
    getSpec:(id,expression,i)=>({id,characterId:id,label:name(id),modelUrl:home.value.pet.modelUrl,
      expression,animUrl:getAnimation(i)}),
    onContextLost:()=>{model.value=false;loadFailed.value=true;},
  });
  const syncPause=()=>stage.setPaused(!inLobby()||anyModalOpen.value||document.hidden);
  watch(anyModalOpen,syncPause);
  watch([pet,()=>home.value?.pet?.modelUrl,menu,hasStage],async ([target,url],_,cleanup)=>{
    let canceled=false;
    cleanup(()=>{canceled=true;stage.cancel();});
    syncPause();
    if(!target||!url||!inLobby())return;
    if(stage.stage?.container===target && stage.stage.actors[0]?.characterId===favorite.value)return;
    model.value=loadFailed.value=false;
    try {
      const active=await stage.mount(target,home.value.pet.companionCharacterId);
      if(!active||canceled)return;
      model.value=true;
      syncPause();
    } catch {if(!canceled)loadFailed.value=true;}
  },{flush:'post'});

  const choices = {};
  function preference(mode) {
    try {return choices[mode]||localStorage.getItem('identify.type.'+mode);}catch{return choices[mode];}
  }
  function remember(mode,t) {
    choices[mode]=t;
    try {localStorage.setItem('identify.type.'+mode,t);}catch{}
  }
  const allowedTypes=mode=>mode==='room'?formal:Object.keys(kinds);
  function restoreType(mode) {
    if(!Object.hasOwn(titles,mode))return;
    const saved=preference(mode);
    type.value=allowedTypes(mode).includes(saved)?saved:'colors';
  }
  function selectType(id) {
    if(!menu.value||g.value||busy.value||id===type.value||!allowedTypes(tab.value).includes(id))return;
    type.value=id;
    remember(tab.value,id);
    remember(tab.value+'.'+group.value,id);
    stage.reactPanel();
  }
  function selectGroup(id){
    if(group.value===id)return;
    const saved=preference(tab.value+'.'+id);
    if(id==='visual')selectType(visual.includes(saved)?saved:'colors');
    else if(id==='quote')selectType(tab.value==='solo'&&casual.includes(saved)?saved:'quote');
    else selectType(id);
  }
  function visit(id) {
    if(busy.value||g.value||tab.value===id||!Object.hasOwn(tabs,id))return;
    shift.value=tabShift(Object.keys(tabs),id,tab.value);
    if(id!=='rank'){boardController?.abort();boardRequest++;loadingBoard.value=false;}
    if(id!=='room')invitation='';
    dismiss();
    album.close();
    roomError.value='';
    tab.value=id;
    restoreType(id);
    rankFiltersOpen.value=false;
    if(id==='rank'){
      rankType.value||=casual.includes(type.value)?'quote':type.value;
      rank();
    }
  }
  function tabKeydown(event, keys, current, onSelect) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const idx = keys.indexOf(current);
    const nextIdx = event.key === 'Home' ? 0 : event.key === 'End' ? keys.length - 1 :
      (idx + (event.key === 'ArrowRight' ? 1 : keys.length - 1)) % keys.length;
    onSelect(keys[nextIdx]);
    const container = event.currentTarget?.parentElement;
    nextTick(() => {
      container?.children[nextIdx]?.focus?.();
    });
  }

  // Host route bridge for the shared <account-modal> component so links such as
  // privacy policy, favorites, notifications, and maintainer tools never crash.
  function navNavigate(path) {
    if (!path) return;
    const target = new URL(path, location.origin);
    if (target.origin === location.origin) window.open(target.href, '_blank', 'noopener,noreferrer');
  }
  function internalLink(event, action) {
    if (!event || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    action?.();
  }
  function appLink(event, path) {
    if(!device.installed || !path || !event || event.button !== 0 ||
      event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)return;
    event.preventDefault();
    external(new URL(path, location.href).href);
  }
  function openProfileModal() {
    openAccountModal(home.value?.accountId ? 'settings' : '', '', action => {
      if (action === 'card' && home.value?.accountId) {
        // Keep layered=true across modal handoff so history.back() doesn't
        // dismiss the newly opened player card.
        cardLoading.value = true;
        closeAccountModal();
        void showCard(home.value.accountId);
        return;
      }
      closeAccountModal();
      if (action === 'recent') { visit('album'); shelf.value = 'history'; }
    });
  }

  function selectBoard(id){
    rankFiltersOpen.value=false;
    if(board.value===id)return;
    board.value=id;
    rank();
  }
  function filterRank(id){
    if(!formal.includes(id))return;
    rankType.value=id;
    rankFiltersOpen.value=false;
    rank();
    nextTick(()=>document.querySelector('.rank-toggle')?.focus({preventScroll:true}));
  }
  async function rank(){
    rankList.value?.reset();
    boardController?.abort();
    const ctrl = boardController = new AbortController();
    const token=++boardRequest;
    ranking.value=[]; loadingBoard.value=true; rankFailed.value=false;
    try {
      const rows=await request('board',{board:board.value,type:rankType.value},null,ctrl.signal);
      if(token===boardRequest && !ctrl.signal.aborted)ranking.value=rows;
    } catch {
      if(token===boardRequest && !ctrl.signal.aborted)rankFailed.value=true;
    } finally {
      if(token===boardRequest)loadingBoard.value=false;
    }
  }
  async function showCard(accountId){
    cardController?.abort();
    const ctrl = cardController = new AbortController();
    const token=++cardRequest;
    cardLoading.value=true;
    try{
      const data=await request('card',{account:accountId},null,ctrl.signal);
      if(token===cardRequest && !ctrl.signal.aborted && !g.value)card.value=data;
    }catch{
      if(token===cardRequest && !ctrl.signal.aborted)tell('名片加载失败');
    }finally{
      if(token===cardRequest)cardLoading.value=false;
    }
  }
  async function feature(id){
    if(busy.value||!mine.value)return;
    const expectedAccount = home.value?.accountId;
    const f=mine.value.featured;
    if(!f.includes(id)&&f.length>=3)return tell('最多精选三枚徽章');
    busy.value=true;
    try{
      const next = await request('feature',{}, {ids:f.includes(id)?f.filter(k=>k!==id):f.concat(id)});
      if (home.value?.accountId === expectedAccount) {
        home.value.mine = next;
        tell(next.featured.includes(id) ? '已设为名片精选' : '已取消精选', 'info');
      }
    }
    catch{if(home.value?.accountId===expectedAccount)tell('保存失败，请重试');}finally{busy.value=false;}
  }
  let confirmation;
  const progressKey=s=>s?[s.id,s.me,s.index,s.phase,!!s.submitted].join('/'):'';
  function ask(action){
    if(!canExit.value||leaving.value)return;
    candidateCancel();
    confirmation=progressKey(g.value);
    confirm.value=action;
  }
  function dismiss(){
    confirm.value='';
    card.value=null;
    cardLoading.value=false;
    cardController?.abort();
    cardRequest++;
  }
  function cancelDialog(){dismiss();}
  let audioTimer;
  function stop(){
    clearTimeout(audioTimer);
    if(audio){
      const old=audio; audio=null;
      old.onended=old.onerror=old.ontimeupdate=old.onplaying=null;
      old.pause();old.removeAttribute('src');old.load();
    }
    playing.value=false;
  }
  function switchLine(i){stop();letter.value=i;}
  async function listen(){
    if(playing.value)return stop();
    if(!line.value?.voiceId)return;
    const url=api+'voice?'+new URLSearchParams({id:g.value.id,index:reviewing.value?answerIndex.value:g.value.index,
      voice:line.value.voiceId,battle_release:g.value.release});
    const current=audio=new Audio(url);
    current.onended=()=>{if(audio===current)stop();};playing.value=true;
    const failed=()=>{if(current===audio){stop();tell('原声暂时无法播放');}};
    current.onerror=failed;
    let last=-1;
    const arm=()=>{
      if(audio!==current||last===current.currentTime)return;
      last=current.currentTime;
      clearTimeout(audioTimer); audioTimer=setTimeout(failed,8000);
    };
    arm();
    current.ontimeupdate=current.onplaying=arm;
    try{await current.play();}catch{failed();}
  }
  async function copyFallback(text) {
    if (navigator.clipboard?.writeText) {
      let timer;
      try{
        await Promise.race([navigator.clipboard.writeText(text),
          new Promise((_,reject)=>{timer=setTimeout(reject,3000);})]);
        return true;
      }catch{}finally{clearTimeout(timer);}
    }
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;opacity:0;pointer-events:none;top:0;left:0';
    document.body.append(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch {}
    ta.remove();
    return ok;
  }
  async function shareText(text, url, copiedMsg) {
    if (sharing) return;
    const id=g.value?.id;
    sharing = true;
    try {
      if (navigator.share) {
        try {
          await navigator.share({ text, url });
          return;
        } catch (e) {
          if (e?.name === 'AbortError') return;
          // Fall through to clipboard copy on WebView / desktop share errors.
        }
      }
      const ok = await copyFallback(url ? text + ' ' + url : text);
      if(g.value?.id!==id)return;
      if (ok) tell(copiedMsg, 'info');
      else tell('复制失败，请手动分享');
    } catch {
      if(g.value?.id===id)tell('分享未完成');
    } finally {
      sharing = false;
    }
  }
  function shareFinal(){
    if(!g.value||g.value.phase!=='end')return;
    const summary=g.value.code
      ? `托雷纳识马挑战 联机第 ${place.value} 名（${kinds[g.value.type]} ${own.value.total} 分）`
      : `托雷纳识马挑战 ${kinds[g.value.type]} ${own.value.total} 分（答对 ${totalCorrect.value}/${g.value.count}）`;
    return shareText(summary, location.origin+location.pathname, '成绩摘要已复制');
  }
  async function invite(){
    const {id,code}=g.value;
    const url=location.origin+location.pathname+'?room='+code;
    try {
      const ok = await copyFallback(url);
      if(g.value?.id!==id)return;
      if (ok) tell('邀请链接已复制', 'info');
      else tell('房间号 ' + code, 'info');
    } catch {if(g.value?.id===id)tell('房间号 ' + code, 'info');}
  }
  // One outstanding watch per tab. A new action supersedes its response.
  function cancelWatch(){
    generation++;watcher?.abort();watcher=null;
    clearTimeout(retryTimer);
  }
  const pendingKey='identify-pending';
  function rememberAnswer(action){
    try {
      if(action)sessionStorage.setItem(pendingKey,JSON.stringify(action));
      else sessionStorage.removeItem(pendingKey);
    }catch{}
  }
  function pendingAnswer(next){
    let action;
    try{action=JSON.parse(sessionStorage.getItem(pendingKey));}catch{}
    if(!action)return;
    if(next?.phase!=='play'||next.submitted||next.id!==action.id||next.index!==action.index||
       next.me!==action.seat||action.client!==client||action.account!==home.value?.accountId||
       !next.choices?.includes(action.value)||time()>next.until+350){
      rememberAnswer(null);
      return;
    }
    return action;
  }
  async function takeControl(){
    const state=takeover.value;
    if(!state||busy.value)return;
    busy.value=true;
    const sent=performance.now();
    try{
      const next=await request('act',{}, {action:'takeover',id:state.id,index:state.index,
        version:state.version,client,phase:state.phase,done:state.submitted});
      if(takeover.value!==state)return;
      takeover.value=null;
      await receive(next,sent);
    }catch{
      if(takeover.value!==state)return;
      await recover();
      if(takeover.value)tell('进度有变化，请确认后继续');
    }finally{busy.value=false;}
  }
  function deferControl(){takeover.value=null;}
  async function follow(){
    const game=g.value;
    if(!game)return;
    if(document.hidden)return;
    const token=generation;
    watcher=new AbortController();
    const startedAt=performance.now();
    try{
      const next=await request('watch',{id:game.id,v:game.version},null,watcher.signal);
      if(token!==generation)return;
      recoverAttempts=0;
      // Two tabs belonging to one player can replace each other's watch.
      // A displaced watch carries no change. Do not immediately displace its successor.
      if(!next?.takeover && next?.id===game.id && next.version===game.version && performance.now()-startedAt<1000){
        retryTimer=setTimeout(()=>{if(token===generation)follow();},1200);
        return;
      }
      await receive(next);
    }catch{
      if(token!==generation)return;
      recovering.value=true;
      if(!document.hidden) {
        retryTimer=setTimeout(()=>{if(token===generation)recover();},600);
      }
    }
  }
  async function receive(next, sent, retryReady=true){
    const prev=g.value;
    cancelWatch();
    recovering.value=false;
    recoverAttempts=0;
    if(next?.takeover||next?.ended){
      const summary=next;
      if(prev){
        operation?.abort();operation=null;pending.value='';
        closeReview(false);stop();candidateCancel();dismiss();revokeRevealClue();
        if(clue.value)URL.revokeObjectURL(clue.value);
        clue.value=null; painted.value=false;g.value=null;
      }
      rememberAnswer(null);
      if(summary.takeover){
        if(prev)tell('这局已在另一台设备上继续','info');
        else takeover.value=summary;
      }else{
        rememberRelease(null);
        tell(summary.reason||'本场比赛已结束','info');
      }
      ready.value=true;
      return;
    }
    takeover.value=null;
    if(next && prev && prev.id===next.id && next.version<prev.version)return follow();
    const changed=!prev||!next||prev.id!==next.id||prev.index!==next.index||prev.me!==next.me;
    if(!changed && next.phase==='play'&&next.submitted&&prev.choices) {
      // Retain only the clue the player has seen while waiting for the room.
      for(const key of ['choices','visual','lines','target','clues','profile'])next[key]=prev[key];
    }
    if(changed){
      picked.value=null;
      candidateCancel();sending.value=null;
      closeReview(false);painted.value=false;imageError.value=false;
      revokeRevealClue();
      if(clue.value){URL.revokeObjectURL(clue.value);clue.value=null;}
      canvas.value?.replaceChildren();
    }
    if(next?.phase==='play' && next.submitted && next.lockedPick!=null)picked.value=next.lockedPick;
    if(!next){
      rememberAnswer(null);
      g.value=null;rememberRelease(null);revokeRevealClue();
      if(invitation){tab.value='room';code.value=invitation;restoreType('room');}
      if(prev) {
        stop();dismiss();
        if(!leaving.value)tell(prev.phase==='lobby'?'房间已关闭':prev.phase==='load'?'准备超时，已返回首页':'对局已结束','info');
        refresh().catch(()=>{if(!g.value)tell('暂时无法同步战绩');});
      }
      return;
    }
    if(!prev||prev.release!==next.release)rememberRelease(next.release);
    if(changed){
      type.value=next.type;tab.value=next.mode;
      letter.value=0;stop();
      if(prev?.id!==next.id)dismiss();
    }
    if(next.phase==='reveal'&&prev?.phase!=='reveal'){
      candidateCancel();switchLine(firstLetter(next.result));
      const res=next.result;
      announce((res.timeout?'超时':res.correct?'答对了':'答错了')+'，'+name(res.answer)+'，得分 '+res.score);
    }
    if(next.phase==='end'&&prev?.phase!=='end'){
      candidateCancel();stop();
      const me=next.players?.find(t=>t.id===next.me);
      if(me) announce('本局结束，总分 '+me.total+' 分');
    }
    const at=performance.now();
    if(sent!=null||!prev) {
      const rtt=sent==null?0:at-sent;
      if(prev?.id!==next.id||rtt<=bestRtt||Math.abs(next.now-at-offset)>1000){
        offset=next.now-at+Math.min(175,rtt/2);
        bestRtt=rtt;
      }
    } else if (Math.abs((next.now - at) - offset) > 500) {
      // Recover from OS sleep or tab throttling drift on long-lived games.
      offset = next.now - at;
    }
    clock.value=time();
    const needPaint = Boolean(
      (next.phase==='load'||next.phase==='play') && next.visual &&
      (!canvas.value?.firstChild || !painted.value)
    );
    if (needPaint) painted.value = false;
    g.value=next;
    if(!canExit.value||confirm.value&&confirmation!==progressKey(next))dismiss();
    const retained=pendingAnswer(next);
    if(retained&&!pending.value&&!retained.retried){
      picked.value=retained.value;
      rememberAnswer({...retained,retried:true});
      return act('answer',retained.value,retained.ms);
    }
    ready.value=true;
    if(!animation)runClock();
    syncMeter();
    const ticket=generation;
    imageError.value=false;
    if(next.phase==='load'||needPaint){
      await nextTick();
      if(ticket!==generation)return;
      if(next.visual&&(!canvas.value?.firstChild||!painted.value)){
        painted.value=false;
        watcher=new AbortController();
        try{
          const image=await drawPortrait(canvas.value,next.visual,watcher.signal,kinds[next.type]+'题图');
          if(ticket!==generation){if(image)URL.revokeObjectURL(image);return;}
          if(clue.value)URL.revokeObjectURL(clue.value);
          clue.value=image||null;painted.value=true;
        }
        catch{
          if(ticket===generation){
            imageError.value='题图加载失败';
            // Keep multiplayer rooms synced even while waiting for manual image retry.
            if(next.code)follow();
          }
          return;
        }
      }
      if(ticket!==generation)return;
      if(next.phase==='load'&&!next.ready){
        if(document.hidden)return;
        await new Promise(resolve=>requestAnimationFrame(resolve));
        if(ticket!==generation||document.hidden)return;
        if(retryReady)return act('ready');
        imageError.value='准备确认失败';
        if(next.code)follow();
        return;
      }
    }
    if(ticket===generation && next.phase==='play'&&!next.submitted&&!hasClueData.value){
      imageError.value='题面不完整，请重新加载';
    }
    if(ticket===generation)follow();
  }
  async function recover(retryReady=true){
    if(pending.value)return;
    cancelWatch();
    const token=generation, sent=performance.now();
    try{
      const data=await request('state');
      if(token===generation)await receive(data,sent,retryReady);
    }catch(e){
      if(token!==generation)return;
      recoverAttempts++;
      // If a retired blue-green release returns 502/503/504 (or fails twice)
      // with no local active game, drop the stale release token and retry once
      // against the active slot so the client is never soft-locked.
      if (!g.value && savedRelease() && ((e?.status >= 500) || recoverAttempts >= 2)) {
        rememberRelease(null);
        recoverAttempts = 0;
        try {
          const fallback = await request('state');
          if (token === generation) await receive(fallback, performance.now(), retryReady);
          return;
        } catch {}
      }
      recovering.value=true;
      if (document.hidden) return;
      const delay = Math.min(15000, Math.round(1400 * (1.8 ** Math.min(4, recoverAttempts - 1))));
      retryTimer=setTimeout(()=>{if(token===generation)recover();},delay);
    }
  }
  async function begin(joinCode,restart=false){
    if(busy.value||g.value||!ready.value||recovering.value||album.preview)return;
    busy.value=true;error.value='';roomError.value='';
    if(restart)leaving.value='正在重开';
    let next;
    const sent=performance.now();
    try{
      next=await request('begin',{}, {rules:2,client,preload:true,type:type.value,mode:tab.value,code:joinCode,favorite:favorite.value,nickname:guestName});
      code.value=invitation='';
    }catch(e){
      if (!e.status || e.status>=500 || e.status === 409 || savedRelease()) await recover();
      if(!g.value&&!takeover.value){
        const msg = e.status ? e.message : '未能开始，请检查网络';
        if (joinCode) roomError.value = msg;
        else tell(msg);
      }
      return;
    }finally{
      busy.value=false;
      if(restart)leaving.value='';
    }
    return receive(next,sent);
  }
  function join(){
    roomError.value='';
    if(/^\d{6}$/.test(code.value))return begin(code.value);
    roomError.value='请输入六位房间号';
  }
  let operation,pressed;
  async function act(action,value,ms){
    if(!g.value||(pending.value&&action!=='leave'))return;
    const game=g.value;
    operation?.abort();
    const current=operation=new AbortController();
    cancelWatch();pending.value=action;
    const sent=performance.now();
    let next;
    try{
      next=await request('act',{}, {action,value,id:game.id,index:game.index,ms,
        client,seat:game.me,phase:game.phase,done:!!game.submitted},current.signal);
    }catch(e){
      if(current!==operation)return;
      operation=null;pending.value='';
      if(action==='answer'&&e.status&&e.status<500)rememberAnswer(null);
      await recover(action!=='ready');
      if(g.value?.id!==game.id)return;
      if(action==='leave'||action==='save'||action==='rematch')tell(e.status?e.message:'未能完成操作，请重试');
      else if(e.status && !imageError.value && g.value.phase===game.phase && g.value.index===game.index && !g.value.submitted)tell(e.message);
      return;
    }
    if(current!==operation)return;
    operation=null;pending.value='';
    if(action==='answer')rememberAnswer(null);
    await receive(next,sent);
  }
  // Capture the question and option at press time. Never commit on a synthetic
  // tap landing on newly mounted controls, a drag, or a cancelled gesture.
  let pressTimer;
  function eventTime(event) {
    let ts=event.timeStamp;
    if(ts>1e12)ts-=performance.timeOrigin;
    const now=performance.now();
    return (Number.isFinite(ts)&&ts>0&&ts<=now+1?Math.min(ts,now):now)+offset;
  }
  function candidateDown(id,event){
    event.currentTarget.dataset.opened=r.value?'yes':'no';
    if(!event.isPrimary){candidateCancel();return;}
    if(pressed||event.button!==0||!observing.value||pending.value||confirm.value)return;
    const at=eventTime(event);
    if(at<g.value.start||at>=g.value.until)return;
    pressed={id,round:roundKey.value,pointer:event.pointerId,target:event.currentTarget,
      x:event.clientX,y:event.clientY,at};
    pressing.value=true;
    pressTimer=setTimeout(()=>candidateCancel(),Math.max(0,g.value.until+350-time()));
  }
  function candidateMove(event){
    if(pressed?.pointer===event.pointerId && Math.hypot(event.clientX-pressed.x,event.clientY-pressed.y)>10)candidateCancel();
  }
  function candidateCancel(event){
    if(event?.pointerId!=null&&event.pointerId!==pressed?.pointer)return;
    clearTimeout(pressTimer);pressed=null;pressing.value=false;
  }
  function chooseCandidate(id,event){
    if(event.type==='click'){
      if(r.value){
        if(!event.detail||event.currentTarget.dataset.opened==='yes')viewOption(id);
        return;
      }
      if(!pressed&&!event.detail&&!event.pointerType)answer(id,eventTime(event));
      return;
    }
    const down=pressed;
    if(!down||event.pointerId!==down.pointer)return;
    candidateCancel();
    if(down?.id!==id||down.target!==event.currentTarget||down.round!==roundKey.value||
       event.pointerId!==down.pointer||Math.hypot(event.clientX-down.x,event.clientY-down.y)>10)return;
    const rect=down.target.getBoundingClientRect();
    if(event.clientX<rect.left||event.clientX>rect.right||event.clientY<rect.top||event.clientY>rect.bottom)return;
    answer(id,down.at);
  }
  async function answer(value,at=time()){
    if(confirm.value||leaving.value||!started.value||pending.value||sending.value||g.value.submitted||
       !g.value.choices?.includes(value)||at<g.value.start||at>=g.value.until||time()>g.value.until+350)return;
    const attempt=sending.value=Symbol();
    picked.value=value;
    candidateCancel();
    const game=g.value, ms=Math.max(0,Math.floor(at-game.start));
    rememberAnswer({id:game.id,index:game.index,seat:game.me,value,ms,client,account:home.value?.accountId});
    try{
      await act('answer',value,ms);
    }finally{
      if(sending.value===attempt){
        sending.value=null;
        if(!g.value?.submitted&&!r.value)picked.value=null;
      }
    }
  }
  async function leave(restart=false){
    if(leaving.value||!g.value||(!canExit.value&&g.value.phase!=='end'))return;
    if(unsaved.value)return tell('成绩还没保存，请重试保存');
    if(confirm.value&&confirmation!==progressKey(g.value)){dismiss();return recover();}
    leaving.value=restart?'正在重开':'正在退出';
    candidateCancel();
    dismiss();stop();
    try{await act('leave');}finally{leaving.value='';}
    if(!g.value&&restart)return begin(undefined,true);
  }
  function again(){
    if(!g.value||leaving.value)return;
    if(unsaved.value)return tell('成绩还没保存，请重试保存');
    if(g.value.code)return act('rematch');
    return leave(true);
  }
  let reviewScroll=0;
  function closeReview(restore=true){
    reviewRequest?.abort();reviewRequest=null;
    fetchingReview.value=-1;
    if(reviewClue.value && reviewClue.value!==clue.value)URL.revokeObjectURL(reviewClue.value);
    reviewClue.value=null;
    compareFailed.value=false;
    if(!review.value)return;
    stop();review.value=null;letter.value=0;
    if(restore)nextTick(()=>{
      const list=document.querySelector('.review-list');
      if(list){
        list.scrollTop=reviewScroll;
        list.querySelectorAll('.recap')[answerIndex.value]?.focus({preventScroll:true});
      }
    });
  }
  async function inspect(i){
    const game=g.value;
    if(game?.phase!=='end'||fetchingReview.value>=0)return;
    if(time()>=game.until)return tell('五分钟回看时间已到','info');
    reviewScroll=document.querySelector('.review-list')?.scrollTop||0;
    const ctrl=reviewRequest=new AbortController();
    fetchingReview.value=i;
    compareFailed.value=false;
    try{
      const isLast = i===game.count-1;
      const row=await request('review',{id:game.id,index:i},null,ctrl.signal);
      let imgSrc = null;
      if (isLast && clue.value) {
        imgSrc = clue.value;
      } else if (row.visual?.asset) {
        const img = await decodeLayer(row.visual.asset, ctrl.signal, kinds[game.type]+'题图');
        if (ctrl.signal.aborted || game.id !== g.value?.id) {
          URL.revokeObjectURL(img.src);
          return;
        }
        imgSrc = img.src;
      }
      if(ctrl.signal.aborted || game.id!==g.value?.id){
        if(imgSrc && imgSrc!==clue.value)URL.revokeObjectURL(imgSrc);
        return;
      }
      answerIndex.value=i;reviewClue.value=imgSrc;
      switchLine(firstLetter(row));review.value=row;
    }catch(e){
      if(!ctrl.signal.aborted)tell(e.status===409?'本场复盘已结束':'未能加载原题，请重试');
    }finally{if(reviewRequest===ctrl)fetchingReview.value=-1;}
  }
  const inset=computed(()=>review.value?reviewClue.value:clue.value||revealClue.value||r.value?.visual?.asset);
  function next(){
    if(reviewing.value)return closeReview();
    if(g.value?.phase==='reveal'&&!g.value.code)act('next');
  }

  // Modal focus trap & focus restoration for confirm, card, and album.preview.
  const localModal = computed(() => Boolean(card.value || album.preview));
  watch(localModal, (open, wasOpen) => {
    if (open && !wasOpen) {
      lastFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
      nextTick(() => {
        const dialog = document.querySelector('.bg-modal-mask [role="dialog"]');
        const firstEl = dialog?.querySelector(FOCUSABLE) || dialog;
        if (firstEl instanceof HTMLElement) {
          if (!firstEl.hasAttribute('tabindex') && firstEl === dialog) firstEl.setAttribute('tabindex', '-1');
          firstEl.focus({ preventScroll: true });
        }
      });
    } else if (!open && wasOpen) {
      const target = lastFocused;
      lastFocused = null;
      nextTick(() => {
        if (target?.isConnected) target.focus({ preventScroll: true });
      });
    }
  });

  // Keep one browser entry for a match or overlay. Browser back follows the
  // same exit rules as the on-screen controls, including the last-round lock.
  const layered=computed(()=>!!(g.value||leaving.value||accountModal.open||card.value||cardLoading.value||album.page||album.preview||takeover.value||rankFiltersOpen.value));
  function writeEntry(overlay,replace=false){
    const url=new URL(location.href);
    // Keep ?room= until the user joins or switches away from the room tab.
    if(invitation)url.searchParams.set('room',invitation);
    else if(tab.value!=='room'||!code.value||g.value)url.searchParams.delete('room');
    url.searchParams.delete('tab');
    const state={...history.state,identify:overlay?'overlay':'home',tab:tab.value};
    if(replace)history.replaceState(state,'',url);
    else history.pushState(state,'',url);
  }
  const hall=device.installed||device.fromPreview?device.hallPath:'/zh-Hans/games';
  const initialTab=history.state?.tab||new URLSearchParams(location.search).get('tab');
  if(Object.hasOwn(tabs,initialTab))tab.value=initialTab;
  restoreType(tab.value);
  const disconnectDevice = device.connect(action=>{
    if(action!=='back')return;
    back();
  });
  watch([ready,layered,tab],()=>{
    if(!ready.value)return;
    if(pendingBacks>0){
      if(layered.value){
        // Keep pendingBacks armed so the still-queued popstate is swallowed
        // rather than dismissing the newly opened overlay.
        writeEntry(true);
      }
      return;
    }
    if(!history.state?.identify)writeEntry(false,true);
    if(layered.value)writeEntry(true,history.state.identify==='overlay');
    else if(history.state.identify==='overlay'){
      pendingBacks++;
      clearTimeout(returnReset);
      returnReset=setTimeout(()=>{pendingBacks=0;},400);
      history.back();
    }else if(history.state.tab!==tab.value)writeEntry(false);
  });
  function back(){
    if(leaving.value)return;
    if(accountModal.open)return closeAccountModal();
    if(takeover.value)return deferControl();
    if(album.preview){album.closePreview();return;}
    if(card.value||cardLoading.value||confirm.value)return cancelDialog();
    if(album.page)return album.close();
    if(rankFiltersOpen.value){rankFiltersOpen.value=false;return;}
    if(review.value||fetchingReview.value>=0)return closeReview();
    if(!g.value){
      return returnFromLobby({active:tab.value,initial:initialTab,installed:device.installed,hall,visit});
    }
    if(g.value.phase==='end')return leave();
    if(canExit.value)ask('exit');
    else if(g.value.phase==='reveal'&&!g.value.code)next();
  }
  function onPopState(e){
    if(pendingBacks>0){
      pendingBacks--;
      if(pendingBacks===0) clearTimeout(returnReset);
      writeEntry(layered.value,true);
      return;
    }
    if(layered.value){
      writeEntry(true);
      back();
    }else if(Object.hasOwn(tabs,e.state?.tab)){
      if (busy.value) return;
      visit(e.state.tab);
      if(e.state.identify==='overlay')writeEntry(false,true);
    }
  }
  function onKeyDown(e){
    if(e.isComposing||e.keyCode===229||e.defaultPrevented||accountModal.open||leaving.value||e.metaKey||e.ctrlKey||e.altKey)return;
    if (e.key === 'Tab' && localModal.value) {
      const dialog = document.querySelector('.bg-modal-mask [role="dialog"]');
      const items = dialog ? [...dialog.querySelectorAll(FOCUSABLE)].filter(el => el.offsetParent !== null) : [];
      if (items.length) {
        const firstEl = items[0], lastEl = items[items.length - 1];
        if (e.shiftKey && (document.activeElement === firstEl || !dialog.contains(document.activeElement))) {
          e.preventDefault(); lastEl.focus();
        } else if (!e.shiftKey && (document.activeElement === lastEl || !dialog.contains(document.activeElement))) {
          e.preventDefault(); firstEl.focus();
        }
      }
      return;
    }
    if(e.key==='Escape'){
      if(e.target?.matches?.('input') && e.target.value){
        if(e.target.matches('.join input')){
          e.preventDefault();
          code.value=roomError.value=invitation='';
        }
        return;
      }
      e.preventDefault();
      if(!e.repeat)back();
      return;
    }
    if(e.target.matches('input,select,textarea,[contenteditable]')||confirm.value||card.value||cardLoading.value||album.preview||takeover.value)return;
    if((e.key==='r'||e.key==='R') && !e.repeat && (reviewing.value||g.value?.phase==='reveal') && line.value?.voiceId) {
      e.preventDefault();
      listen();
      return;
    }
    if(e.key==='Enter'){
      if(e.repeat){e.preventDefault();return;}
      if(e.target.matches('.bg-choice')&&!r.value){
        e.preventDefault();
        const i=Array.from(document.querySelectorAll('.answers button')).indexOf(e.target);
        if(!pressed&&observing.value&&i>=0)answer(g.value.choices[i],eventTime(e));
        return;
      }
      // Never hijack Enter when the user explicitly focused a button or link.
      if(e.target.closest('button,a,[role="button"],summary'))return;
      if(!g.value&&!menu.value)return;
      e.preventDefault();
      if(!g.value)return tab.value==='room'&&code.value?join():begin();
      if(reviewing.value||g.value.phase==='reveal')return next();
      if(g.value.phase==='lobby'&&g.value.me===g.value.host&&g.value.players.length>1)return act('start');
    }
    const choice=Number(e.key)-1;
    const lineCount=r.value?.lines?.length || 0;
    if((reviewing.value||g.value?.phase==='reveal')&&lineCount>1){
      if(!e.repeat&&choice>=0&&choice<lineCount)switchLine(choice);
      if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
        e.preventDefault();
        switchLine((letter.value+(e.key==='ArrowRight'?1:lineCount-1))%lineCount);
      }
      return;
    }
    if(!observing.value||e.repeat)return;
    if(Number.isInteger(choice)&&choice>=0&&choice<4){
      e.preventDefault();
      if(!pressed)return answer(g.value.choices[choice],eventTime(e));
      return;
    }
    const cells=document.querySelectorAll('.answers button');
    const cols=Array.from(cells).filter(btn=>btn.offsetTop===cells[0].offsetTop).length||1;
    const movement={ArrowRight:1,ArrowLeft:-1,ArrowDown:cols,ArrowUp:-cols}[e.key];
    if(movement){
      e.preventDefault();
      const buttons=Array.from(document.querySelectorAll('.answers button'));
      const i=buttons.indexOf(document.activeElement);
      buttons[i<0?0:(i+movement+4)%4]?.focus({preventScroll:true});
    }
  }
  function size(){
    const viewport=window.visualViewport;
    const root=document.documentElement, h=Math.round(viewport?.height||innerHeight);
    const zoomed = viewport && viewport.scale > 1.15;
    if(!zoomed){
      root.style.setProperty('--screen',h+'px');
      root.style.setProperty('--pan',Math.round(viewport?.offsetTop||0)+'px');
    }
    const keyboard=document.activeElement?.matches('input,textarea')&&(h<innerHeight-100||h<360);
    root.classList.toggle('keyboard',keyboard);
    hasStage.value=!keyboard&&!(h<=540&&innerWidth>h);
  }
  function resume(){
    if(document.hidden||busy.value||pending.value||!ready.value)return;
    syncTheme();
    stage?.setPaused?.(anyModalOpen.value||!menu.value);
    size();
    if(g.value||recovering.value)recover();
    else refresh().then(()=>{
      if(home.value.active&&!g.value)recover();
      else if(tab.value==='rank')rank();
    }).catch(()=>tell('网络连接已断开'));
  }
  function onPageShow(e){if(e.persisted)resume();}
  function onPageHide(){
    candidateCancel();stop();stage?.setPaused?.(true);
    homeController?.abort();
    cancelWatch();
  }
  function onVisibilityChange(){
    if(document.hidden){
      candidateCancel();stop();stage?.setPaused?.(true);
      cancelWatch();
    }else resume();
  }
  function onOffline(){
    cancelWatch();
    if(g.value){recovering.value=true;retryTimer=setTimeout(resume,1400);}
  }
  size();
  dark.addEventListener?.('change',syncTheme);
  window.addEventListener('storage',syncTheme);
  window.addEventListener('popstate',onPopState);
  document.addEventListener('keydown',onKeyDown);
  window.visualViewport?.addEventListener('resize',size);
  window.visualViewport?.addEventListener('scroll',size);
  window.addEventListener('resize',size);
  window.addEventListener('online',resume);
  window.addEventListener('pageshow',onPageShow);
  window.addEventListener('pagehide',onPageHide);
  document.addEventListener('visibilitychange',onVisibilityChange);
  window.addEventListener('offline',onOffline);

  onUnmounted(()=>{
    dark.removeEventListener?.('change',syncTheme);
    window.removeEventListener('storage',syncTheme);
    candidateCancel();
    cancelWatch();
    cancelAnimationFrame(animation);
    clearTimeout(notice);
    clearTimeout(returnReset);
    operation?.abort();
    homeController?.abort();
    reviewRequest?.abort();
    boardController?.abort();
    cardController?.abort();
    disconnectDevice?.();
    stop();
    revokeRevealClue();
    if(clue.value)URL.revokeObjectURL(clue.value);
    if(reviewClue.value && reviewClue.value!==clue.value)URL.revokeObjectURL(reviewClue.value);
    stage?.dispose();
    window.removeEventListener('popstate',onPopState);
    document.removeEventListener('keydown',onKeyDown);
    window.visualViewport?.removeEventListener('resize',size);
    window.visualViewport?.removeEventListener('scroll',size);
    window.removeEventListener('resize',size);
    window.removeEventListener('online',resume);
    window.removeEventListener('pageshow',onPageShow);
    window.removeEventListener('pagehide',onPageHide);
    document.removeEventListener('visibilitychange',onVisibilityChange);
    window.removeEventListener('offline',onOffline);
  });

  const reviewSeconds=ref(0);
  watch(()=>g.value?.phase==='end'?g.value.until:null,(until,_,cleanup)=>{
    reviewSeconds.value=0;
    if(!until)return;
    let timer;
    const update=()=>{
      const left=Math.max(0,until-time());
      reviewSeconds.value=left<=60000?Math.ceil(left/1000):0;
      if(left>0)timer=setTimeout(update,left>60000?left-60000:1000);
    };
    update();
    cleanup(()=>clearTimeout(timer));
  });
  const totalCorrect=computed(()=>g.value?.review?.filter(row=>row.correct).length||0);
  const spent=ms=>(ms/1000).toFixed(2)+'秒';

  return {
    hall,home,g,clue,tab,type,code,board,shelf,ranking,card,cardLoading,loadingBoard,error,toastTone,roomError,announcement,
    confirm,busy,pet,model,album,unsaved,takeover,takeControl,deferControl,
    theme,toggleTheme,shift,hasStage,reviewSeconds,dictionaryLoading,selectBoard,filterRank,rankFiltersOpen,anyModalOpen,rankList,duration,selectType,options,winner,feedback,pressing,
    sample,loadFailed,canvas,meterBar,comparison,canCompare,compareId,selectCompare,compareFailed,
    letter,playing,rankType,rankFailed,ready,pending,sending,painted,imageError,recovering,
    inspect,reviewing,fetchingReview,answerIndex,closeReview,inset,next,totalCorrect,spent,
    mine,favorite,collection,menu,group,cta,person,name,own,podium,position,place,delta,r,line,hero,horseLink,
    canExit,started,observing,remaining,meterTone,seconds,roundKey,
    boot,visit,selectGroup,tabKeydown,rank,showCard,feature,dismiss,switchLine,listen,invite,recover,begin,join,act,
    candidateDown,candidateMove,candidateCancel,chooseCandidate,ask,cancelDialog,leaving,leave,again,
    account,accountModal,openAccountModal,openProfileModal,internalLink,navNavigate,appLink,shareFinal,
    kinds,visual,casual,tabs,titles,domains,boards,shelves,fields,swatchLabels,awards,formal,badge,link,first,dateLabel,
  };
}
const app=Vue.createApp({setup,components:{...gameShell,Glyph,GamePortrait}});
registerAccountControls(app,window.UmaRoutes);
app.provide('umaAccount',{account,openAccountModal,session});
app.mount('#issue');
