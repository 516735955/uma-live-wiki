import { account, accountModal, openAccountModal, closeAccountModal, startAccount } from '../account-state.js';
import { registerAccountControls } from '../account-controls.js';
import { createSelectionSearch } from '../selection-search.js';
import { kinds, visual, casual, duration, points, stage as clueStage } from './rules.js';
import { drawPortrait, decodeLayer, sizeLayer } from './portrait.js';
import { transfer, rememberRelease, savedRelease } from './connection.js';
import { useAlbum } from './album.js';
import { Glyph } from './glyph.js';
import { IdentifySearch } from './search-picker.js';
import { device, external } from '/src/battle/client/device.js';
import { prefetchBattleAsset } from '../battle/asset-cache.js';

const { ref, computed, watch, nextTick, onMounted, onUnmounted } = Vue;
const tabs = {solo:'单人',daily:'每日擂台',room:'联机',rank:'排行',album:'图鉴'};
const titles = {solo:'单人挑战',daily:'每日擂台',room:'好友对战'};
const domains = {visual:'视觉',quote:'台词',profile:'档案',history:'史实'};
const boards = {overall:'综合榜',type:'题型榜',daily:'今日榜'};
const shelves = {album:'角色图鉴',badges:'徽章',history:'战绩'};
const fields = {height:'身高',birth:'生日',weight:'体重'};
const swatchLabels = ['发色 1','发色 2','衣装 1','衣装 2','衣装 3','衣装 4','配饰'];
const intros = {
  quote:'读中日双语留言，猜她是谁',
  match:'把三封留言分别交还给写信人',
  reverse:'三段话里，哪句是她说的？',
  history:'每 4 秒揭示一条原型马线索，越早认出得分越高',
  profile:'从身高、生日和体重里认出她',
};
const awards = Object.fromEntries(Object.entries({
  first:['初次报到','完成首场比赛'],
  'all-types':['全能训练员','参加全部正式题型'],
  'seven-days':['一周全勤','连续七天参与擂台'],
  master:['首席观察员','单人挑战达到 9000 分'],
  'ten-streak':['一气呵成','连续答对十题'],
  'first-win':['初露锋芒','首次赢得联机比赛'],
  perfect:['火眼金睛','单局十题全部答对'],
  'room-streak':['三连冠','联机连续赢得三场'],
}).map(([id,a])=>['identify-'+id,a]));
const formal = Object.keys(kinds).filter(t=>!casual.includes(t));
const api = '/api/battle/identify/';
const badge = level=>'/media/battle/ranks/'+level.toLowerCase()+'.png';
const link = id=>'/zh-Hans/database/characters/'+encodeURIComponent(id);
const first = id=>Array.isArray(id)?id[0]:id;
const abc = i=>'ABC'[i];
const dateLabel = at=>new Date(at).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai',month:'short',day:'numeric'});
const session = startAccount();
const companionAnimation='/api/battle/stage/anm_min_eve_type00_music01_loop.umac';

function setup() {
  const home=ref(), g=ref(), tab=ref('solo'), type=ref('colors'), code=ref(''), board=ref('overall'), shelf=ref('album');
  const rankType=ref('colors'), rankFailed=ref(false), ready=ref(false), recovering=ref(false);
  const pending=ref(''), sending=ref(null), leaving=ref(''), imageError=ref(false), painted=ref(false);
  const review=ref(null), fetchingReview=ref(-1), reviewClue=ref(), answerIndex=ref(0);
  const ranking=ref([]), card=ref(), loadingBoard=ref(false), error=ref(''), confirm=ref(''), busy=ref(false);
  const clue=ref(null), pet=ref(), loadFailed=ref(false), model=ref(false), canvas=ref(), searchRef=ref(), meterBar=ref();
  const letter=ref(0), pairs=ref([]), provisional=ref(null), playing=ref(false);
  const mine=computed(()=>home.value?.mine);
  const favorite=computed(()=>home.value?.pet?.companionCharacterId || 'daringtact');
  const collection=computed(()=>mine.value?.collection || []);
  const menu=computed(()=>Object.hasOwn(titles,tab.value));
  const group=computed(()=>visual.includes(type.value)?'visual':casual.includes(type.value)?'quote':type.value);
  const used=t=>mine.value?.dailyTypes[t]?.reserved;
  const cta=computed(()=>tab.value==='room'?'创建房间':tab.value==='daily'?
    (!mine.value?'游客练习':used(type.value)?'再次练习':'今日首战'):casual.includes(type.value)?'开始专题':'开始挑战');
  let index=new Map(), stage, audio, notice, boardRequest=0, watcher, generation=0, homeRequest=0;
  let cardRequest=0, reviewRequest, midnight, animation, retryTimer, returnReset, guestName='';
  let outlineBlob=null, outlineRequest=null;
  const searchFn=ref(null);
  const person=id=>index.get(id)||index.get('daringtact')||{};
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
  const r=computed(()=>review.value||g.value?.result);
  function letterResult(i){
    const row=r.value;
    if(!row||row.timeout)return '';
    if(row.type==='match')return row.pick[i]===row.answer[i]?'right':'wrong';
    return i===row.correctIndex?'right':i===row.pick?'wrong':'';
  }
  function firstLetter(row){
    if(row.type==='match'&&row.pick&&!row.correct)return row.answer.findIndex((id,i)=>id!==row.pick[i]);
    return row.correctIndex??0;
  }
  const line=computed(()=>(r.value||g.value)?.lines?.[letter.value]);
  const hero=computed(()=>person(line.value?.characterId||first(r.value?.answer)));
  const album=useAlbum({home,g,r,hero,answerIndex,request,find:q=>searchFn.value?searchFn.value(q):[],tell});
  const sample=ref(0), ratio=ref(0), outlineMask=ref('');
  const dailyResult=computed(()=>g.value?.phase==='end'&&g.value.mode==='daily'&&!review.value);
  const art=computed(()=>r.value?.reveal?.full||hero.value.img);
  const portraitFailed=ref(false);

  function revokeOutline() {
    outlineRequest?.abort();
    outlineRequest=null;
    if (outlineBlob) { URL.revokeObjectURL(outlineBlob); outlineBlob=null; }
    outlineMask.value='';
  }

  watch(art,()=>{ratio.value=0;portraitFailed.value=false;},{flush:'sync'});
  watch([art,()=>r.value?.answer],()=>{sample.value=0;},{flush:'sync'});
  watch(()=>r.value?.outline, async (url) => {
    revokeOutline();
    if (!url) return;
    const ctrl = outlineRequest = new AbortController();
    try {
      const img = await decodeLayer(url, ctrl.signal);
      if (ctrl.signal.aborted) { URL.revokeObjectURL(img.src); return; }
      outlineBlob = img.src;
      outlineMask.value = 'url("' + img.src + '")';
    } catch { /* Keep the unmasked full-body illustration if silhouette fails. */ }
  }, { immediate: true });

  function measure({target}){
    if(target.isConnected && target.naturalWidth && target.naturalHeight) {
      ratio.value=target.naturalWidth/target.naturalHeight;
    }
  }
  function portraitError({target}){
    if(!target?.isConnected)return;
    // The locator belongs to this exact costume. A different portrait would
    // put the answer marker on an unrelated part of the illustration.
    ratio.value=0;
    portraitFailed.value=true;
  }
  const originalStyle=computed(()=>outlineMask.value ? {
    maskImage: outlineMask.value,
    WebkitMaskImage: outlineMask.value,
    maskSize: '100% 100%',
    WebkitMaskSize: '100% 100%',
  } : null);

  const frame=computed(()=>ratio.value?{
    aspectRatio:String(ratio.value),width:'min(100cqw,'+(100*ratio.value)+'cqh)'
  }:null);
  const locate=computed(()=>{
    const box=r.value?.reveal?.locator?.box;
    if(!box||!ratio.value)return;
    const [x,y,w,h]=box;
    return {left:x*100+'%',top:y*100+'%',width:w*100+'%',height:h*100+'%',
      '--tx':(0.5-x-w/2)*100+'cqw','--ty':(0.5-y-h/2)*100+'cqh',
      '--zoom':Math.max(1,Math.min(6,.78/w,.48/h))};
  });
  const marker=computed(()=>r.value?.reveal?.locator?.samples?.[sample.value]);
  const spot=computed(()=>marker.value&&{left:marker.value[0]*100+'%',top:marker.value[1]*100+'%',
    '--sample':r.value.reveal.locator.colors[sample.value]});
  const horseLink=computed(()=>'/zh-Hans/database/horses/'+encodeURIComponent(r.value.reveal.horseId||hero.value.id));
  const canExit=computed(()=>g.value && g.value.phase!=='end'&&
    !(g.value.index+1===g.value.count&&(sending.value||g.value.submitted||g.value.phase==='reveal')));
  const clock=ref(0);
  let offset=0;
  const time=()=>performance.now()+offset;
  const started=computed(()=>g.value?.phase==='play'&&clock.value>=g.value.start&&
    (!g.value.visual||painted.value||g.value.lock||g.value.submitted));
  const typing=computed(()=>started.value&&!sending.value&&!g.value.submitted&&!!(g.value.lock||provisional.value));
  const observing=computed(()=>started.value&&!sending.value&&!g.value.submitted&&!typing.value&&clock.value<g.value.until);
  const remaining=computed(()=>Math.max(0,(typing.value?(g.value.lock||provisional.value).until:g.value.until)-clock.value));
  const fraction=computed(()=>{
    if(!g.value)return 1;
    if(g.value.phase==='reveal'&&!g.value.code) {
      if(r.value?.timeout)return 0;
      return Math.max(0,Math.min(1,1-(r.value?.elapsed||0)/duration(g.value.type)));
    }
    return Math.min(1,remaining.value/(typing.value?6000:g.value.phase==='reveal'?7500:duration(g.value.type)));
  });
  const meterTone=computed(()=>{
    if(!g.value)return '';
    if(g.value.phase==='reveal'&&!g.value.code)return r.value?.correct?'ok':'miss';
    if(g.value.phase==='play'&&remaining.value<=2000)return 'urgent';
    return '';
  });
  const seconds=computed(()=>(Math.ceil(remaining.value/100)/10).toFixed(1));
  const score=computed(()=>g.value.lock?.score??provisional.value?.score??points(g.value.type,clock.value-g.value.start));
  const finalChoice=computed(()=>g.value.type==='history'&&clueStage((g.value.lock||provisional.value)?.ms)===4);
  const roundKey=computed(()=>g.value?g.value.id+':'+g.value.index:'');

  function runClock() {
    animation=0;
    const state=g.value;
    if(!state || !(state.phase==='play'||state.phase==='reveal'&&state.code)) return;
    const now=time();
    const isTyping = state.phase==='play' && Boolean(state.lock || provisional.value);
    const deadline=state.phase==='play'?(state.lock?.until||provisional.value?.until||state.until):state.until;
    if (meterBar.value) {
      const denom = isTyping ? 6000 : state.phase==='reveal' ? 7500 : duration(state.type);
      const frac = Math.max(0, Math.min(1, (deadline - now) / denom));
      meterBar.value.style.transform = 'scaleX(' + frac + ')';
    }
    // Keep the progress bar at 60fps via direct transform while throttling
    // root Vue reactivity to ~16fps (sufficient for 0.1s countdown & score).
    const justStarted = state.phase==='play' && clock.value < state.start && now >= state.start;
    if (justStarted || Math.abs(now - clock.value) >= 60 || now >= deadline) clock.value=now;
    if(now<deadline) animation=requestAnimationFrame(runClock);
  }

  function tell(message) {
    error.value=message;
    clearTimeout(notice);
    notice=setTimeout(()=>{if(ready.value)error.value='';},3100);
  }
  async function request(op, params={}, body, signal) {
    const active=['state','watch','act','review'].includes(op);
    const release=active&&(g.value?.release||savedRelease());
    const url=api+op+'?'+new URLSearchParams({...params,...(release?{battle_release:release}:{})});
    const replayable=op==='act'&&['ready','lock','answer','next','save','leave'].includes(body?.action);
    return transfer(url,{body,signal,decode:res=>res.json(),retry:replayable||op==='home'||op==='review',
      limit:op==='watch'?17000:replayable?2400:8000});
  }
  async function refresh() {
    const token=++homeRequest;
    let favoriteId='';
    try{
      const profile=JSON.parse(localStorage.getItem('uma.battle.profile.v1'));
      const f=profile?.guestFavorite;
      favoriteId=f?.id||f?.character_id||(typeof f==='string'?f:'');
      guestName=typeof profile?.nickname==='string'?profile.nickname:'';
    }catch{}
    const [h]=await Promise.all([request('home',{favorite:favoriteId}),window.UmaSearch.ready()]);
    if(token!==homeRequest)return;
    if(!home.value || h.release!==home.value.release) {
      index=new Map(h.roster.map(p=>[p.id,p]));
      searchFn.value=createSelectionSearch(h.roster);
    }
    if(home.value?.accountId!==h.accountId)album.close();
    home.value=h;
    clearTimeout(midnight);
    midnight=setTimeout(()=>{
      if(!g.value)refresh().then(()=>{if(tab.value==='rank')rank();}).catch(()=>tell('未能刷新今日擂台'));
    },86400000-(h.now+28800000)%86400000+100);
  }
  async function boot() {
    error.value='';
    try {
      await session.then(refresh);
      const inviteCode=new URLSearchParams(location.search).get('room');
      if(inviteCode&&/^\d{6}$/.test(inviteCode)){tab.value='room';restoreType('room');code.value=inviteCode;}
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
  watch([()=>pet.value,()=>home.value?.pet?.modelUrl],async ([target,url],previous,onCleanup)=>{
    const preload=new AbortController();
    let cancelled=false;
    onCleanup(()=>{cancelled=true;preload.abort();});
    stage?.dispose(); stage=null; model.value=false; loadFailed.value=false;
    if(!target||!url)return;
    const timer=setTimeout(()=>preload.abort(),12000);
    for(const asset of [url,companionAnimation]){
      prefetchBattleAsset(asset,{priority:'high',signal:preload.signal}).catch(()=>{});
    }
    try {
      const {BattleStage3D}=await import('../battle/stage-3d.js');
      if(cancelled||target!==pet.value)return;
      const current=stage=new BattleStage3D(target,{
        mode:'feature',
        onTap:()=>current.triggerReadyPose(),
        onContextLost:()=>{ if(current===stage){ model.value=false; loadFailed.value=true; } },
      });
      const id=favorite.value;
      await current.setActors([{id,characterId:id,label:name(id),modelUrl:url,expression:'happy',
        animUrl:companionAnimation}]);
      if(current===stage){
        model.value=!!stage.actors.length;
        loadFailed.value=!model.value;
      }
    } catch { if(!cancelled&&target===pet.value)loadFailed.value=true; }
    finally {clearTimeout(timer);preload.abort();}
  },{flush:'post'});

  const choices = {};
  function preference(mode) {
    try {return choices[mode]||localStorage.getItem('identify.type.'+mode);}catch{return choices[mode];}
  }
  function remember(mode,t) {
    choices[mode]=t;
    try {localStorage.setItem('identify.type.'+mode,t);}catch{}
  }
  let lastVisual=preference('visual');
  if(!visual.includes(lastVisual))lastVisual='colors';
  function restoreType(mode) {
    if(!Object.hasOwn(titles,mode))return;
    const saved=preference(mode);
    if(formal.includes(saved)||mode==='solo'&&casual.includes(saved))type.value=saved;
    else if(mode!=='solo'&&casual.includes(type.value))type.value='quote';
  }
  watch(type,t=>{
    if(visual.includes(t))lastVisual=t;
    if(g.value||!menu.value)return;
    remember(tab.value,t);
    if(visual.includes(t))remember('visual',t);
  });
  function selectGroup(id){type.value=id==='visual'?lastVisual:id;}
  function visit(id) {
    if(busy.value||g.value)return;
    dismiss();
    album.close();
    tab.value=id;
    restoreType(id);
    if(id==='rank'){rankType.value=casual.includes(type.value)?'quote':type.value;rank();}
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
      closeAccountModal();
      if (action === 'card' && home.value?.accountId) void showCard(home.value.accountId);
      else if (action === 'recent') { visit('album'); shelf.value = 'history'; }
    });
  }

  async function rank(){
    const token=++boardRequest;
    ranking.value=[]; loadingBoard.value=true;rankFailed.value=false;
    try {const rows=await request('board',{board:board.value,type:rankType.value});if(token===boardRequest)ranking.value=rows;}
    catch{if(token===boardRequest)rankFailed.value=true;}
    finally{if(token===boardRequest)loadingBoard.value=false;}
  }
  async function showCard(accountId){
    const token=++cardRequest;
    try{
      const data=await request('card',{account:accountId});
      if(token===cardRequest&&!g.value)card.value=data;
    }catch{if(token===cardRequest)tell('名片读取失败');}
  }
  async function feature(id){
    if(busy.value)return;
    const f=mine.value.featured;
    if(!f.includes(id)&&f.length>=3)return tell('最多精选三枚徽章');
    busy.value=true;
    try{home.value.mine=await request('feature',{}, {ids:f.includes(id)?f.filter(k=>k!==id):f.concat(id)});}
    catch{tell('保存失败，请重试');}finally{busy.value=false;}
  }
  function ask(action){
    if(!canExit.value||leaving.value)return;
    pressed=null;
    searchRef.value?.resetPressed();
    confirm.value=action;
    searchRef.value?.blur();
  }
  function focusSearch(){
    if(typing.value&&!confirm.value&&!leaving.value)searchRef.value?.focus();
  }
  function dismiss(){confirm.value='';card.value=null;cardRequest++;}
  function cancelDialog(){dismiss();nextTick(focusSearch);}
  function stop(){
    if(audio){audio.onended=audio.onerror=null;audio.pause();audio.removeAttribute('src');audio.load();audio=null;}
    playing.value=false;
  }
  function switchLine(i){stop();letter.value=i;}
  async function listen(){
    if(playing.value)return stop();
    const url=api+'voice?'+new URLSearchParams({voice:line.value.voiceId,battle_release:g.value.release});
    const current=audio=new Audio(url);
    current.onended=stop;playing.value=true;
    const failed=()=>{if(current===audio){stop();tell('暂时无法回听');}};
    current.onerror=failed;
    try{await current.play();}catch{failed();}
  }
  async function shareDaily(){
    if(!dailyResult.value||g.value.practice)return;
    const text=`托雷纳识马挑战 ${g.value.date} ${kinds[g.value.type]} ${own.value.total} 分`;
    const url=location.origin+location.pathname;
    try{
      if(navigator.share)await navigator.share({text,url});
      else {await navigator.clipboard.writeText(text+' '+url);tell('今日成绩已复制');}
    }catch(e){if(e.name!=='AbortError')tell('分享未完成');}
  }
  async function shareFinal(){
    if(!g.value||g.value.phase!=='end')return;
    const summary=g.value.code
      ? `托雷纳识马挑战 联机第 ${place.value} 名（${kinds[g.value.type]} ${own.value.total} 分）`
      : `托雷纳识马挑战 ${kinds[g.value.type]} ${own.value.total} 分（答对 ${totalCorrect.value}/${g.value.count}）`;
    const url=location.origin+location.pathname;
    try{
      if(navigator.share)await navigator.share({text:summary,url});
      else {await navigator.clipboard.writeText(summary+' '+url);tell('成绩摘要已复制');}
    }catch(e){if(e.name!=='AbortError')tell('分享未完成');}
  }
  async function invite(){
    try{await navigator.clipboard.writeText(location.origin+location.pathname+'?room='+g.value.code);tell('邀请链接已复制');}
    catch{tell('房间号 '+g.value.code);}
  }
  // One outstanding watch per tab. A new action supersedes its response.
  function cancelWatch(){
    generation++;watcher?.abort();watcher=null;
    clearTimeout(retryTimer);
  }
  async function follow(){
    const game=g.value;
    if(!game||(!game.code&&['end','reveal'].includes(game.phase)))return;
    const token=generation;
    watcher=new AbortController();
    const started=performance.now();
    try{
      const next=await request('watch',{id:game.id,v:game.version},null,watcher.signal);
      if(token!==generation)return;
      // Two tabs belonging to one player can replace each other's watch.
      // A displaced watch carries no change. Do not immediately displace its successor.
      if(next?.id===game.id && next.version===game.version && performance.now()-started<1000){
        retryTimer=setTimeout(()=>{if(token===generation)follow();},1200);
        return;
      }
      await receive(next);
    }catch{
      if(token!==generation)return;
      recovering.value=true;
      retryTimer=setTimeout(()=>{if(token===generation)recover();},600);
    }
  }
  async function receive(next, sent, retryReady=true){
    const prev=g.value;
    cancelWatch();
    recovering.value=false;
    if(next && prev && prev.id===next.id && next.version<prev.version)return follow();
    const changed=!prev||!next||prev.id!==next.id||prev.index!==next.index;
    if(changed){
      pressed=null;sending.value=null;
      searchRef.value?.resetPressed();
      closeReview(false);painted.value=false;imageError.value=false;
      if(clue.value){URL.revokeObjectURL(clue.value);clue.value=null;}
      canvas.value?.replaceChildren();
    }
    if(!next){
      g.value=null;rememberRelease(null);revokeOutline();
      if(prev) {
        stop();dismiss();
        if(!leaving.value)tell(prev.phase==='lobby'?'房间已关闭':prev.phase==='load'?'准备超时，已返回首页':'对局已结束');
        refresh().catch(()=>{if(!g.value)tell('暂时无法同步战绩');});
      }
      return;
    }
    if(!prev||prev.release!==next.release)rememberRelease(next.release);
    if(changed){
      type.value=next.type;tab.value=next.mode;
      pairs.value=[null,null,null];letter.value=0;provisional.value=null;stop();
      if(prev?.id!==next.id)dismiss();
    }
    if(next.phase==='reveal'&&prev?.phase!=='reveal'){
      pressed=null;switchLine(firstLetter(next.result));
    }
    if(next.phase==='end'&&prev?.phase!=='end')stop();
    const at=performance.now();
    if(sent!=null||!prev)offset=next.now-at+(sent==null?0:Math.min(175,(at-sent)/2));
    clock.value=time();
    g.value=next;
    if(!canExit.value)dismiss();
    ready.value=true;
    provisional.value=null;
    if(!animation)runClock();
    const ticket=generation;
    imageError.value=false;
    if(next.phase==='load'||(next.phase==='play'&&next.visual&&(!canvas.value?.firstChild||!painted.value))){
      await nextTick();
      if(ticket!==generation)return;
      if(next.visual&&(!canvas.value?.firstChild||!painted.value)){
        painted.value=false;
        watcher=new AbortController();
        try{
          const image=await drawPortrait(canvas.value,next.visual,watcher.signal);
          if(ticket!==generation){if(image)URL.revokeObjectURL(image);return;}
          if(clue.value)URL.revokeObjectURL(clue.value);
          clue.value=image;painted.value=true;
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
        if(retryReady)return act('ready');
        imageError.value='准备确认失败';
        if(next.code)follow();
        return;
      }
    }
    if(next.phase==='play'&&next.lock&&!prev?.lock&&!sending.value){await nextTick();focusSearch();}
    if(ticket===generation)follow();
  }
  async function recover(retryReady=true){
    if(pending.value)return;
    cancelWatch();
    const token=generation, sent=performance.now();
    try{const data=await request('state');if(token===generation)await receive(data,sent,retryReady);}
    catch{if(token===generation){recovering.value=true;retryTimer=setTimeout(()=>{if(token===generation)recover();},1400);}}
  }
  async function begin(joinCode,restart=false){
    if(busy.value||g.value||!ready.value||recovering.value||album.preview||(!restart&&home.value.pet?.modelUrl&&!loadFailed.value&&!model.value))return;
    busy.value=true;error.value='';
    if(restart)leaving.value='正在重开';
    let next;
    try{
      next=await request('begin',{}, {type:type.value,mode:tab.value,instantResult:true,code:joinCode,favorite:favorite.value,nickname:guestName});
      code.value='';
    }catch(e){
      await recover();
      if(!g.value)tell(e.status?e.message:'未能开始，请检查网络');
      return;
    }finally{
      busy.value=false;
      if(restart)leaving.value='';
    }
    return receive(next);
  }
  function join(){if(/^\d{6}$/.test(code.value))return begin(code.value);tell('请输入六位房间号');}
  let lockRequest,operation,pressed;
  async function act(action,value){
    if(!g.value||(pending.value&&action!=='leave'))return;
    const game=g.value,ms=action==='lock'?provisional.value.ms:Math.max(0,Math.round(time()-game.start));
    operation?.abort();
    const current=operation=new AbortController();
    cancelWatch();pending.value=action;
    const sent=performance.now();
    let next;
    try{
      next=await request('act',{}, {action,value,id:game.id,index:game.index,ms},current.signal);
    }catch(e){
      if(current!==operation)return;
      operation=null;pending.value='';
      await recover(action!=='ready');
      if(g.value?.id!==game.id)return;
      if(action==='leave')tell(e.status?e.message:'退出失败，请重试');
      else if(e.status && !imageError.value && g.value.phase===game.phase && g.value.index===game.index && !g.value.submitted)tell(e.message);
      return;
    }
    if(current!==operation)return;
    operation=null;pending.value='';
    await receive(next,sent);
  }
  function lock(event){
    if(!observing.value||pending.value||confirm.value||leaving.value||event?.button>0||
       event?.type==='pointerdown'&&event.isPrimary===false)return;
    pressed=null;
    const ms=Math.min(duration(g.value.type)-1,Math.max(0,Math.floor(time()-g.value.start)));
    provisional.value={score:points(g.value.type,ms),ms,until:g.value.start+ms+6000};
    nextTick(focusSearch);
    lockRequest=act('lock');
  }
  // Touch disambiguation for final-stage 4-choice buttons (history clue #5).
  function candidateDown(id,event){
    pressed=id&&event.isPrimary&&event.button===0&&remaining.value>0&&typing.value
      ? {id,game:g.value.id,round:g.value.index,pointer:event.pointerId,type:event.pointerType,target:event.currentTarget,
        x:event.clientX,y:event.clientY,at:event.timeStamp} : null;
  }
  function candidateMove(event){
    const down=pressed;
    if(!down||event.pointerId!==down.pointer)return;
    if(Math.hypot(event.clientX-down.x,event.clientY-down.y)>9)pressed=null;
  }
  function candidateCancel(event){
    if(event?.type==='pointerleave'&&!event.buttons)return;
    if(!event||!pressed||event.pointerId==null||event.pointerId===pressed.pointer)pressed=null;
  }
  function chooseCandidate(id,event){
    const down=pressed;
    pressed=null;
    if(!typing.value)return;
    if(!event.detail&&!event.pointerType)return answer(id);
    if(down?.id!==id||down.target!==event.currentTarget||down.game!==g.value.id||down.round!==g.value.index||
       Math.hypot(event.clientX-down.x,event.clientY-down.y)>9||
       (event.pointerType===down.type&&event.pointerId!==down.pointer))return;
    answer(id,event.timeStamp-down.at<350);
  }
  async function answer(value,pressedInTime=false){
    if(confirm.value || leaving.value || !started.value || g.value.submitted || sending.value || (!remaining.value&&!pressedInTime))return;
    const id=g.value.id, round=g.value.index;
    const attempt=sending.value=Symbol();
    pressed=null;
    try {
      searchRef.value?.blur();
      if(provisional.value)await lockRequest;
      if(leaving.value||g.value?.id!==id||g.value.index!==round||g.value.phase!=='play'||g.value.submitted)return;
      if(!g.value.lock&&!casual.includes(g.value.type)){
        tell('锁分未成功，请重试');
        return;
      }
      await act('answer',value);
    }finally{if(sending.value===attempt)sending.value=null;}
  }
  function pair(id){
    const selected=pairs.value.indexOf(id);
    if(selected!==-1)pairs.value[selected]=null;
    pairs.value[letter.value]=id;
    const next=pairs.value.indexOf(null);
    if(next>=0)letter.value=next;
  }
  async function leave(restart=false){
    if(leaving.value||!g.value||(!canExit.value&&g.value.phase!=='end'))return;
    leaving.value=restart?'正在重开':'正在退出';
    pressed=null;
    dismiss();stop();
    try{await act('leave');}finally{leaving.value='';}
    if(!g.value&&restart)return begin(undefined,true);
  }
  function again(){
    if(!g.value||leaving.value)return;
    if(g.value.code)return act('rematch');
    return leave(true);
  }
  let reviewScroll=0;
  function closeReview(restore=true){
    reviewRequest?.abort();reviewRequest=null;
    fetchingReview.value=-1;
    if(reviewClue.value)URL.revokeObjectURL(reviewClue.value);
    reviewClue.value=null;
    if(!review.value)return;
    stop();review.value=null;letter.value=0;
    if(restore)nextTick(()=>{
      const list=document.querySelector('.review-list');
      if(list)list.scrollTop=reviewScroll;
    });
  }
  async function inspect(i){
    const game=g.value;
    if(game?.phase!=='end'||fetchingReview.value>=0)return;
    reviewScroll=document.querySelector('.review-list')?.scrollTop||0;
    const ctrl=reviewRequest=new AbortController();
    fetchingReview.value=i;
    try{
      const row=i===game.count-1?game.result:await request('review',{id:game.id,index:i},null,ctrl.signal);
      let img;
      if(row.visual?.asset)img=await decodeLayer(row.visual.asset,ctrl.signal);
      if(ctrl.signal.aborted || game.id!==g.value?.id){
        if(img)URL.revokeObjectURL(img.src);
        return;
      }
      answerIndex.value=i;reviewClue.value=img?.src;
      switchLine(firstLetter(row));review.value=row;
    }catch(e){
      if(!ctrl.signal.aborted)tell(e.status===409?'本场复盘已结束':'未能载入原题，请重试');
    }finally{if(reviewRequest===ctrl)fetchingReview.value=-1;}
  }
  const inset=computed(()=>review.value?reviewClue.value:clue.value||r.value?.visual?.asset);
  const reviewing=computed(()=>!!review.value);
  function next(){
    if(reviewing.value)return closeReview();
    if(g.value?.phase==='reveal'&&!g.value.code)act('next');
  }

  // Keep one browser entry for a match or overlay. Browser back follows the
  // same exit rules as the on-screen controls, including the last-round lock.
  const layered=computed(()=>!!(g.value||leaving.value||accountModal.open||card.value||album.page||album.preview));
  let returning=false;
  function writeEntry(overlay,replace=false){
    const url=new URL(location.href);
    url.searchParams.delete('room');
    url.searchParams.delete('tab');
    const state={...history.state,identify:overlay?'overlay':'home',tab:tab.value};
    if(replace)history.replaceState(state,'',url);
    else history.pushState(state,'',url);
  }
  const hall=device.installed?device.hallPath:'/zh-Hans/games';
  const initialTab=history.state?.tab||new URLSearchParams(location.search).get('tab');
  if(Object.hasOwn(tabs,initialTab))tab.value=initialTab;
  restoreType(tab.value);
  const disconnectDevice = device.connect(action=>{
    if(action!=='back')return;
    if(layered.value||confirm.value)return back();
    if(tab.value!=='solo')return visit('solo');
    location.replace(hall);
  });
  watch([ready,layered,tab],()=>{
    if(!ready.value)return;
    if(returning){
      if(layered.value){
        // User opened a new overlay before the previous history.back() settled.
        returning=false;
        clearTimeout(returnReset);
        writeEntry(true);
      }
      return;
    }
    if(!history.state?.identify)writeEntry(false,true);
    if(layered.value)writeEntry(true,history.state.identify==='overlay');
    else if(history.state.identify==='overlay'){
      returning=true;
      clearTimeout(returnReset);
      returnReset=setTimeout(()=>{returning=false;},400);
      history.back();
    }else if(history.state.tab!==tab.value)writeEntry(false);
  });
  function back(){
    if(leaving.value)return;
    if(accountModal.open)return closeAccountModal();
    if(album.preview){album.closePreview();return;}
    if(album.page)return album.close();
    if(card.value||confirm.value)return cancelDialog();
    if(review.value||fetchingReview.value>=0)return closeReview();
    if(!g.value)return;
    if(g.value.phase==='end')return leave();
    if(canExit.value)ask('exit');
    else if(g.value.phase==='reveal'&&!g.value.code)next();
  }
  function onPopState(e){
    if(returning){
      returning=false;
      clearTimeout(returnReset);
      writeEntry(layered.value,true);
      return;
    }
    if(layered.value){
      writeEntry(true);
      back();
    }else if(Object.hasOwn(tabs,e.state?.tab)){
      visit(e.state.tab);
      if(e.state.identify==='overlay')writeEntry(false,true);
    }
  }
  function onKeyDown(e){
    if(e.isComposing||e.keyCode===229||e.defaultPrevented||accountModal.open||leaving.value||e.metaKey||e.ctrlKey||e.altKey)return;
    if(e.key==='Escape'){e.preventDefault();if(!e.repeat)back();return;}
    if(e.target.matches('input,select,textarea,[contenteditable]')||confirm.value||card.value||album.preview)return;
    if(e.key==='Enter'){
      // Never hijack Enter when the user explicitly focused a button or link.
      if(e.target.closest('button,a,[role="button"],summary'))return;
      if(!g.value&&!menu.value)return;
      e.preventDefault();
      if(e.repeat)return;
      if(!g.value)return tab.value==='room'&&code.value?join():begin();
      if(reviewing.value||g.value.phase==='reveal')return next();
      if(g.value.phase==='end')return g.value.code&&g.value.me!==g.value.host?null:again();
      if(g.value.phase==='lobby'&&g.value.me===g.value.host&&g.value.players.length>1)return act('start');
      if(observing.value){
        if(g.value.type==='match')return pairs.value.includes(null)?null:answer(pairs.value);
        if(g.value.type==='reverse')return answer(letter.value);
        lock();
      }
    }
    const choice=Number(e.key)-1;
    if((reviewing.value||g.value?.phase==='reveal')&&r.value?.lines?.length>1){
      if(!e.repeat&&choice>=0&&choice<3)switchLine(choice);
      if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
        e.preventDefault();
        switchLine((letter.value+(e.key==='ArrowRight'?1:2))%3);
      }
      return;
    }
    if(!started.value||e.repeat)return;
    if(typing.value&&g.value.choices?.[choice])answer(g.value.choices[choice]);
    else if(observing.value&&casual.includes(g.value.type)){
      if(choice>=0&&choice<3)g.value.type==='match'?pair(g.value.choices[choice]):switchLine(choice);
      if(e.key==='ArrowRight'||e.key==='ArrowLeft')switchLine((letter.value+(e.key==='ArrowRight'?1:2))%3);
    }
  }
  function size(){
    const viewport=window.visualViewport;
    if(viewport&&viewport.scale!==1)return;
    const root=document.documentElement, h=Math.round(viewport?.height||innerHeight);
    root.style.setProperty('--screen',h+'px');
    root.style.setProperty('--pan',Math.round(viewport?.offsetTop||0)+'px');
    root.classList.toggle('compact',h<540);
    root.classList.toggle('keyboard',h<innerHeight-100||h<330||(h<540&&innerWidth<640));
  }
  function resume(){
    if(document.hidden||busy.value||pending.value||!ready.value)return;
    size();
    if(g.value||recovering.value)recover();
    else refresh().then(()=>{
      if(home.value.active&&!g.value)recover();
      else if(tab.value==='rank')rank();
    }).catch(()=>tell('网络连接已断开'));
  }
  function onPageShow(e){if(e.persisted)resume();}
  function onVisibilityChange(){if(document.hidden)stop();else resume();}
  function onOffline(){if(g.value)recovering.value=true;}

  size();
  window.addEventListener('popstate',onPopState);
  document.addEventListener('keydown',onKeyDown);
  window.visualViewport?.addEventListener('resize',size);
  window.visualViewport?.addEventListener('scroll',size);
  window.addEventListener('resize',size);
  window.addEventListener('online',resume);
  window.addEventListener('pageshow',onPageShow);
  document.addEventListener('visibilitychange',onVisibilityChange);
  window.addEventListener('offline',onOffline);

  onUnmounted(()=>{
    cancelWatch();
    cancelAnimationFrame(animation);
    clearTimeout(notice);
    clearTimeout(midnight);
    clearTimeout(returnReset);
    operation?.abort();
    reviewRequest?.abort();
    disconnectDevice?.();
    stop();
    revokeOutline();
    if(clue.value)URL.revokeObjectURL(clue.value);
    if(reviewClue.value)URL.revokeObjectURL(reviewClue.value);
    stage?.dispose();
    window.removeEventListener('popstate',onPopState);
    document.removeEventListener('keydown',onKeyDown);
    window.visualViewport?.removeEventListener('resize',size);
    window.visualViewport?.removeEventListener('scroll',size);
    window.removeEventListener('resize',size);
    window.removeEventListener('online',resume);
    window.removeEventListener('pageshow',onPageShow);
    document.removeEventListener('visibilitychange',onVisibilityChange);
    window.removeEventListener('offline',onOffline);
  });

  const totalCorrect=computed(()=>g.value?.review?.filter(row=>row.correct).length||0);
  const spent=ms=>(ms/1000).toFixed(2)+' 秒';

  return {
    hall,home,g,clue,tab,type,code,board,shelf,ranking,card,loadingBoard,error,confirm,busy,pet,model,album,
    art,frame,portraitFailed,measure,sizeLayer,originalStyle,marker,locate,spot,sample,dailyResult,loadFailed,canvas,searchRef,meterBar,searchFn,
    letter,pairs,playing,rankType,rankFailed,ready,pending,sending,painted,imageError,recovering,
    inspect,reviewing,fetchingReview,answerIndex,closeReview,inset,next,totalCorrect,spent,
    mine,favorite,collection,menu,group,used,cta,person,name,own,podium,position,place,delta,r,line,hero,horseLink,
    canExit,started,typing,observing,remaining,fraction,meterTone,seconds,score,finalChoice,roundKey,letterResult,
    boot,visit,selectGroup,rank,showCard,feature,dismiss,switchLine,listen,invite,recover,begin,join,act,lock,
    answer,pair,candidateDown,candidateMove,candidateCancel,chooseCandidate,ask,cancelDialog,leaving,leave,again,
    account,openAccountModal,openProfileModal,internalLink,navNavigate,appLink,portraitError,shareDaily,shareFinal,
    kinds,visual,casual,tabs,titles,domains,boards,shelves,fields,swatchLabels,intros,awards,formal,badge,link,first,abc,dateLabel,
  };
}
const app=Vue.createApp({setup,components:{Glyph,IdentifySearch}});
registerAccountControls(app,window.UmaRoutes);
app.provide('umaAccount',{account,openAccountModal,session});
app.mount('#issue');
