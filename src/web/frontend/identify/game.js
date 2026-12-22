import { account, accountModal, openAccountModal, startAccount } from '../account-state.js';
import { registerAccountControls } from '../account-controls.js';
import { createSelectionSearch, SearchLabel } from '../selection-search.js';
import { kinds, visual, casual, duration, points } from './rules.js';
import { drawPortrait } from './portrait.js';
import { Glyph } from './glyph.js';

const { ref, computed, watch, nextTick, onMounted } = Vue;
const tabs = {solo:'单人',daily:'每日擂台',room:'联机',rank:'排行',album:'图鉴'};
const titles = {solo:'单人挑战',daily:'每日擂台',room:'好友对战'};
const domains = {visual:'视觉',quote:'台词',profile:'档案',history:'史实'};
const boards = {overall:'综合榜',type:'题型榜',daily:'今日榜'};
const shelves = {album:'角色图鉴',badges:'徽章',history:'战绩'};
const fields = {height:'身高 cm',birth:'生日',weight:'体重'};
const intros = {
  quote:'读中日双语留言，猜她是谁。',match:'把三封留言分别交还给写信人。',reverse:'三段话里，哪句是她说的？',
  history:'每四秒揭晓一条线索，越早认出得分越高。',profile:'从身高、生日和体重里认出她。',
};
const awards = Object.fromEntries(Object.entries({
  first:['创刊号','完成首场比赛'],'all-types':['全科记者','参加全部正式题型'],'seven-days':['七日连载','连续七天参与擂台'],
  master:['封面人物','单人挑战达到 9000 分'],'ten-streak':['一气呵成','单局连对十题'],'first-win':['初露锋芒','首次赢得联机比赛'],
  perfect:['完美取材','十道题全部答对'],'room-streak':['三连冠','联机连续赢得三场'],
}).map(([id,a])=>['identify-'+id,a]));
const formal = Object.keys(kinds).filter(t=>!casual.includes(t));
const savedKey = 'identify-release';
const api = '/api/battle/identify/';
const badge = level=>'/media/battle/ranks/'+level.toLowerCase()+'.png';
const link = id=>'/zh-Hans/database/characters/'+encodeURIComponent(id);
const first = id=>Array.isArray(id)?id[0]:id;
const abc = i=>'ABC'[i];
const dateLabel = at=>new Date(at).toLocaleDateString('zh-CN',{timeZone:'Asia/Shanghai',month:'short',day:'numeric'});
const session = startAccount();

function setup() {
  const home=ref(), g=ref(), tab=ref('solo'), type=ref('colors'), code=ref(''), board=ref('overall'), shelf=ref('album');
  const ranking=ref([]), card=ref(), loadingBoard=ref(false), error=ref(''), confirm=ref(''), busy=ref(false);
  const clue=ref(null), pet=ref(), revealScene=ref(), loadFailed=ref(false), model=ref(false), canvas=ref(), field=ref(), hits=ref();
  const query=ref(''), cursor=ref(0), letter=ref(0), pairs=ref([]), provisional=ref(null), playing=ref(false);
  const mine=computed(()=>home.value?.mine);
  const favorite=computed(()=>home.value?.pet?.companionCharacterId || 'daringtact');
  const collection=computed(()=>mine.value?.collection || []);
  const menu=computed(()=>Object.hasOwn(titles,tab.value));
  const group=computed(()=>visual.includes(type.value)?'visual':casual.includes(type.value)?'quote':type.value);
  const used=t=>mine.value?.dailyTypes[t]?.reserved;
  const cta=computed(()=>tab.value==='room'?'创建房间':tab.value==='daily'?
    (!mine.value?'游客练习':used(type.value)?'再次练习':'今日首战'):casual.includes(type.value)?'开始专题':'开始挑战');
  let index=new Map(), search, stage, audio, notice, boardRequest=0, watcher, generation=0, rendered='', homeRequest=0;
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
  const r=computed(()=>g.value?.result);
  const line=computed(()=>(r.value||g.value)?.lines?.[letter.value]);
  const hero=computed(()=>person(line.value?.characterId||first(r.value?.answer)));
  const horseLink=computed(()=>'/zh-Hans/database/horses/'+encodeURIComponent(r.value.reveal.horseId||hero.value.id));
  const canExit=computed(()=>g.value.phase!=='end'&&!(g.value.index+1===g.value.count&&(g.value.submitted||g.value.phase==='reveal')));
  const clock=ref(0);
  let offset=0;
  const time=()=>performance.now()+offset;
  const started=computed(()=>g.value?.phase==='play'&&clock.value>=g.value.start);
  const typing=computed(()=>started.value&&!g.value.submitted&&!!(g.value.lock||provisional.value));
  const observing=computed(()=>started.value&&!g.value.submitted&&!typing.value&&clock.value<g.value.until);
  const remaining=computed(()=>Math.max(0,(typing.value?(g.value.lock||provisional.value).until:g.value.until)-clock.value));
  const fraction=computed(()=>g.value.phase==='reveal'&&!g.value.code?1:Math.min(1,remaining.value/(typing.value?6000:g.value.phase==='reveal'?7500:duration(g.value.type))));
  const seconds=computed(()=>(Math.ceil(remaining.value/100)/10).toFixed(1));
  const score=computed(()=>g.value.lock?.score??provisional.value?.score??points(g.value.type,clock.value-g.value.start));
  const matches=computed(()=>query.value.trim()?search(query.value):home.value.roster.map(row=>({row})));
  const runClock=()=>{ if (g.value) { if(['play','reveal'].includes(g.value.phase)&&time()-clock.value>=15)clock.value=time(); requestAnimationFrame(runClock); } };
  function tell(message) {
    error.value=message;
    clearTimeout(notice);
    notice=setTimeout(()=>{if(home.value&&g.value?.phase!=='load')error.value='';},3100);
  }
  async function request(op, params={}, body, signal) {
    const active=['state','watch','act'].includes(op);
    const release=active&&(g.value?.release||localStorage.getItem(savedKey));
    const url=api+op+'?'+new URLSearchParams({...params,...(release?{battle_release:release}:{})});
    const timeout=AbortSignal.timeout(op==='watch'?17000:15000);
    const res=await fetch(url,{cache:'no-store',signal:signal?AbortSignal.any([timeout,signal]):timeout,
      ...(body&&{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})});
    const data=await res.json();
    if(!res.ok)throw new Error(data.message||'连接中断，请重试');
    return data;
  }
  async function refresh() {
    const token=++homeRequest;
    let favorite='';
    try{favorite=JSON.parse(localStorage.getItem('uma.battle.profile.v1'))?.guestFavorite||'';}catch{}
    const h=await request('home',{favorite});
    if(token!==homeRequest)return;
    index=new Map(h.roster.map(p=>[p.id,p]));
    search=createSelectionSearch(h.roster);
    home.value=h;
  }
  async function boot() {
    error.value='';
    try {
      await Promise.all([session,window.UmaSearch.ready()]);
      await refresh();
      const inviteCode=new URLSearchParams(location.search).get('room');
      if(inviteCode&&/^\d{6}$/.test(inviteCode)){tab.value='room';code.value=inviteCode;}
      if(home.value.active||localStorage.getItem(savedKey))await recover();
    } catch {tell('资料加载失败，请重试');}
  }
  onMounted(boot);
  watch(()=>accountModal.open,open=>{if(!open&&!g.value)refresh().catch(()=>tell('账号同步失败'));});
  watch([()=>pet.value||revealScene.value,()=>r.value?.reveal?.modelUrl||home.value?.pet?.modelUrl],async ([target,url],previous,onCleanup)=>{
    let cancelled=false;
    onCleanup(()=>{cancelled=true;});
    stage?.dispose(); stage=null; model.value=false; loadFailed.value=false;
    if(!target||!url)return;
    try {
      const {BattleStage3D}=await import('../battle/stage-3d.js');
      if(cancelled||target!==(pet.value||revealScene.value))return;
      const current=stage=new BattleStage3D(target,{mode:target===pet.value?'pet':'feature',onTap:()=>current.triggerReadyPose()});
      const id=target===pet.value?favorite.value:hero.value.id;
      await current.setActors([{id,characterId:id,label:name(id),modelUrl:url,expression:'happy',
        animUrl:'/api/battle/stage/anm_min_eve_type00_music01_loop.umac'}]);
      if(current===stage){
        model.value=!!stage.actors.length;
        loadFailed.value=!model.value;
      }
    } catch { if(!cancelled&&target===(pet.value||revealScene.value))loadFailed.value=true; }
  },{flush:'post'});
  function selectGroup(id){type.value=id==='visual'?'colors':id;}
  function visit(id) {
    tab.value=id;
    if(id!=='solo'&&casual.includes(type.value))type.value='quote';
    if(id==='rank')rank();
  }
  async function rank(){
    const token=++boardRequest;
    ranking.value=[]; loadingBoard.value=true;
    try {const rows=await request('board',{board:board.value,type:type.value});if(token===boardRequest)ranking.value=rows;}
    catch{tell('排行读取失败');}
    finally{if(token===boardRequest)loadingBoard.value=false;}
  }
  async function showCard(account){
    try{card.value=await request('card',{account});}catch{tell('名片读取失败');}
  }
  async function feature(id){
    if(busy.value)return;
    const f=mine.value.featured;
    if(!f.includes(id)&&f.length>=3)return tell('最多精选三枚徽章');
    busy.value=true;
    try{home.value.mine=await request('feature',{}, {ids:f.includes(id)?f.filter(k=>k!==id):f.concat(id)});}
    catch{tell('保存失败，请重试');}finally{busy.value=false;}
  }
  function dismiss(){confirm.value='';card.value=null;}
  function stop(){audio?.pause();audio=null;playing.value=false;}
  function switchLine(i){stop();letter.value=i;}
  async function listen(){
    if(playing.value)return stop();
    const url=api+'voice?'+new URLSearchParams({voice:line.value.voiceId,battle_release:g.value.release});
    const current=audio=new Audio(url);
    current.onended=stop;playing.value=true;
    try{await current.play();}catch{if(current===audio){stop();tell('暂时无法回听');}}
  }
  async function invite(){
    try{await navigator.clipboard.writeText(location.origin+location.pathname+'?room='+g.value.code);tell('邀请链接已复制');}
    catch{tell('房间号 '+g.value.code);}
  }
  // One outstanding watch per tab. A new action supersedes its response.
  function cancelWatch(){generation++;watcher?.abort();}
  async function follow(){
    const game=g.value;
    if(!game||(!game.code&&['end','reveal'].includes(game.phase)))return;
    const token=generation;
    watcher=new AbortController();
    try{
      const next=await request('watch',{v:game.version},null,watcher.signal);
      if(token===generation)await receive(next);
    }catch{
      if(token!==generation)return;
      setTimeout(()=>{if(token===generation)recover();},800);
    }
  }
  async function receive(next, sent){
    cancelWatch();
    const prev=g.value;
    if(clue.value&&(!next||prev?.id!==next.id||prev?.index!==next.index)){
      URL.revokeObjectURL(clue.value);clue.value=null;
    }
    if(!next){
      g.value=null;localStorage.removeItem(savedKey);
      if(prev) {stop();dismiss();await refresh();}
      return;
    }
    if(prev && prev.id===next.id && next.version<prev.version)return follow();
    if(prev?.phase==='play'&&prev.lock&&!next.lock)rendered='';
    if(!prev||prev.release!==next.release)localStorage.setItem(savedKey,next.release);
    if(!prev||prev.id!==next.id||prev.index!==next.index){
      type.value=next.type;tab.value=next.mode;
      query.value='';pairs.value=[null,null,null];letter.value=0;provisional.value=null;rendered='';stop();dismiss();
    }
    if(next.phase==='reveal'&&prev?.phase!=='reveal'){
      switchLine(next.result.correctIndex??0); dismiss();
    }
    if(next.phase==='end'&&prev?.phase!=='end'){
      stop();dismiss();
      if(!next.code)localStorage.removeItem(savedKey);
    }
    const at=performance.now();
    if(sent!=null||!prev)offset=next.now-at+(sent==null?0:Math.min(150,(at-sent)/2));
    clock.value=time();
    g.value=next;
    if(!prev)requestAnimationFrame(runClock);
    if(next.lock||next.submitted||next.phase!=='play')provisional.value=null;
    const ticket=generation;
    if(next.phase==='load'||(next.phase==='play'&&next.visual&&!rendered)){
      await nextTick();
      if(ticket!==generation)return;
      if(next.visual&&!rendered){
        try{
          const image=await drawPortrait(canvas.value,next.visual);
          if(ticket!==generation){if(image)URL.revokeObjectURL(image);return;}
          clue.value=image;rendered=next.visual.asset||'colors';
        }
        catch{if(ticket===generation)tell('图片加载失败，请重试');return;}
      }
      if(ticket!==generation)return;
      if(next.phase==='load'&&!next.ready)return act('ready');
    }
    if(next.phase==='play'&&next.lock&&!prev?.lock){await nextTick();field.value?.focus({preventScroll:true});}
    if(ticket===generation)follow();
  }
  async function recover(){
    cancelWatch();provisional.value=null;
    const token=generation, sent=performance.now();
    try{const data=await request('state');if(token===generation){error.value='';await receive(data,sent);}}
    catch{if(token===generation){tell('正在重新连接');setTimeout(()=>{if(token===generation)recover();},1600);}}
  }
  async function begin(joinCode){
    if(busy.value)return;
    busy.value=true;error.value='';
    try{
      const next=await request('begin',{}, {type:type.value,mode:tab.value,code:joinCode,favorite:favorite.value});
      code.value='';history.replaceState(null,'',location.pathname);
      await receive(next);
    }catch(e){tell(e.message);await recover();}
    finally{busy.value=false;}
  }
  function join(){if(/^\d{6}$/.test(code.value))return begin(code.value);tell('请输入六位房间号');}
  let pending='',lockRequest;
  async function act(action,value){
    if(!g.value||pending)return;
    const game=g.value,ms=action==='lock'?provisional.value.ms:Math.max(0,Math.round(time()-game.start));
    cancelWatch();pending=action;
    const token=generation, sent=performance.now();
    try{
      const next=await request('act',{}, {action,value,id:game.id,index:game.index,ms});
      if(token===generation){pending='';await receive(next,sent);}
    }catch(e){if(token===generation){pending='';tell(e.message);await recover();}}
    finally{if(token===generation)pending='';}
  }
  function lock(){
    if(!observing.value||pending||confirm.value)return;
    const ms=Math.min(duration(g.value.type),Math.max(0,Math.round(clock.value-g.value.start)));
    provisional.value={score:points(g.value.type,ms),ms,until:g.value.start+ms+6000};
    nextTick(()=>field.value?.focus({preventScroll:true}));
    lockRequest=act('lock');
  }
  async function answer(value){
    if(confirm.value || !started.value || g.value.submitted || !remaining.value)return;
    const id=g.value.id, round=g.value.index;
    if(provisional.value)await lockRequest;
    if(g.value?.id!==id||g.value.index!==round||g.value.phase!=='play')return;
    if(!g.value.lock&&!casual.includes(g.value.type))return;
    field.value?.blur();
    return act('answer',value);
  }
  function pair(id){
    const selected=pairs.value.indexOf(id);
    if(selected!==-1)pairs.value[selected]=null;
    pairs.value[letter.value]=id;
    const next=pairs.value.indexOf(null);
    if(next>=0)letter.value=next;
  }
  async function leave(){
    const mode=g.value.mode,t=g.value.type;
    dismiss();await act('leave');
    if(!g.value){tab.value=mode;type.value=t;}
  }
  async function again(){
    dismiss();
    if(g.value.code)return act('rematch');
    await leave();if(!g.value)begin();
  }
  watch(query,()=>{cursor.value=0;if(hits.value)hits.value.scrollTop=0;});
  function navigate(e){
    if(e.isComposing||e.keyCode===229)return;
    if(e.key==='Enter'){
      e.preventDefault();
      if(!e.repeat&&query.value.trim()&&matches.value[cursor.value])answer(matches.value[cursor.value].row.id);
    }else if(['ArrowUp','ArrowDown'].includes(e.key)){
      e.preventDefault();cursor.value=Math.max(0,Math.min(matches.value.length-1,cursor.value+(e.key==='ArrowUp'?-1:1)));
      hits.value?.children[cursor.value]?.scrollIntoView({block:'nearest'});
    }
  }
  document.addEventListener('keydown',e=>{
    if(e.key==='Escape')return dismiss();
    if(!g.value||e.isComposing||e.target.tagName==='INPUT'||confirm.value||e.key!=='Enter')return;
    e.preventDefault();
    if(e.repeat)return;
    if(g.value.phase==='reveal'&&!g.value.code)act('next');
    else if(observing.value&&!casual.includes(g.value.type))lock();
  });
  const size=()=>document.documentElement.style.setProperty('--screen',(window.visualViewport?.height||innerHeight)+'px');
  size();window.visualViewport?.addEventListener('resize',size);
  return {home,g,clue,tab,type,code,board,shelf,ranking,card,loadingBoard,error,confirm,busy,pet,model,revealScene,loadFailed,canvas,field,hits,query,cursor,letter,pairs,playing,
    mine,favorite,collection,menu,group,used,cta,person,name,own,podium,position,place,delta,r,line,hero,horseLink,canExit,started,typing,observing,
    fraction,seconds,score,matches,boot,visit,selectGroup,rank,showCard,feature,dismiss,switchLine,listen,invite,recover,begin,join,act,lock,answer,pair,
    leave,again,navigate,account,openAccountModal,kinds,visual,casual,tabs,titles,domains,boards,shelves,fields,intros,awards,formal,badge,link,first,abc,dateLabel};
}
const app=Vue.createApp({setup,components:{SearchLabel,Glyph}});
registerAccountControls(app,window.UmaRoutes);
app.provide('umaAccount',{account,openAccountModal,session});
app.mount('#issue');
