import { modes, music, prompts, bracket, chooseThree, draw, empty, questions, validQuestions, picked,
  clearChoice, titleRecord, track, raw, openingCup, rematch, encore } from './cup-rules.js';
import { previews, stage, warmPair } from './cup-media.js';
import { views, button } from './cup-views.js';

export { bracket };

const clean=text=>text.replace(/\s+/g,' ').trim();
const unique=xs=>[...new Set(xs)];
const copy=value=>JSON.parse(JSON.stringify(value));
const keys=row=>row.draw || row.questions.flatMap(q=>q.pair);
const holder=row=>row.lineage?.at(-1)?.id;
const total=row=>Array.isArray(row?.votes)?row.votes.filter(Number.isInteger).length:0;
const firstEmpty=(row,mode)=>row.questions.findIndex((q,i)=>!picked(row.votes[i],mode));
const fourURL=(row,ids)=>{
  const url=new URL(location.pathname,location.origin);
  url.search=new URLSearchParams({mode:'songs',four:ids.map(raw).join(','),topic:row.topic,
    versions:JSON.stringify(ids.map(k=>row.tracks[k].version || ''))});
  return url.href;
};

export default function mount(ctx) {
  const {root,params,invite,load,save,toast,share,go,sheet,esc:e}=ctx;
  const letter=invite.current;
  const mode=letter?.mode || (Object.hasOwn(modes,ctx.mode)?ctx.mode:'guess');
  const songs=mode==='songs', matching=mode==='match', tree=songs||mode==='roles';
  const topics=songs?music:prompts;
  const items=new Map();
  function register(rows,prefix) {
    const ids=[];
    for(const row of rows) {
      if(!row?.id || !row.name) continue;
      const key=prefix+row.id;
      if(items.has(key)) continue;
      items.set(key,row);
      ids.push(key);
    }
    return ids;
  }
  const roles=register(ctx.characters,'r:'), tracks=register(ctx.songs,'s:');
  const pool=songs?tracks:roles;
  const favorite='r:'+ctx.favorite;
  const session='progress-'+(letter?.id || mode);
  const archiveKey='archive-'+mode;
  const saved=load(session,null);
  let version=saved?.revision;
  const player=previews(root,toast);
  const inHistory=()=>past!=null;
  const row=()=>past || state;
  const reply=()=>letter?.response || letter?.reply;
  const lookup=k=>(page==='playlistView' && storedList?.tracks?.[k]) || row()?.tracks?.[k] || items.get(k);
  const cursor=()=>tree?state.votes.length:state.index;
  const current=()=>tree?bracket(state.draw,state.votes).match:state.questions[state.index];
  let state,past=null,pages=[],page='home',replacing=-1,expanded=false,animate=false,revealed;
  let loading=false,busy=false,serial=0,conflict=false,unsaved=false,expired=false;
  let memoryHistory,storedList=load('playlist',null);
  const historyRows=()=>{
    const rows=memoryHistory || load(archiveKey,[]);
    return Array.isArray(rows)?rows.filter(r=>r?.id && Array.isArray(r.votes)):[];
  };
  const view=views({mode,topics,lookup,letter,esc:e,pool,history:historyRows,playlist:()=>storedList});
  function snapshot(s) {
    const old=s.tracks;
    s.tracks={};
    for(const key of keys(s).filter(track)) {
      const source=old?.[key] || items.get(key);
      if(!source) continue;
      const {id,name,art,avatar,recording,version,startSec,durationSec,album,year,cast,zh}=source;
      s.tracks[key]={id,name,art,avatar,recording,version,startSec,durationSec,album,year,cast,zh};
    }
    return s;
  }
  function fresh(topic=tree&&!songs?3:0,size=8,defending=null,opening=false) {
    const result={...empty(),topic};
    if(tree) {
      result.draw=opening && !songs?openingCup(pool,favorite):draw(pool,size,defending?.champion.id || favorite,defending?.draw);
      if(!result.draw) return null;
      if(defending) result.lineage=[...(defending.lineage || []),defending.champion].slice(-7);
    } else {
      result.questions=questions(mode,roles,tracks,favorite,!load('seen',false)&&!topic,topic);
      if(!result.questions) return null;
    }
    return snapshot(result);
  }
  function available(s,key) {
    if(!letter && s.done && track(key) && s.tracks?.[key]?.name) return true;
    return items.has(key) && (!s.tracks?.[key]?.version || items.get(key).version===s.tracks[key].version);
  }
  function valid(s) {
    if(!s?.id || !Array.isArray(s.votes) || !Array.isArray(s.notes) ||
       !Array.isArray(s.publish) || !topics[s.topic]) return false;
    if(tree) {
      const result=bracket(s.draw,s.votes);
      return result && (songs || s.draw.length!==4) && s.draw.every(key=>track(key)===songs && available(s,key)) &&
        !!s.done===!!result.winner && (!s.done || s.champion?.id===result.winner);
    }
    return validQuestions(s.questions,mode,key=>available(s,key)) && Number.isInteger(s.index) &&
      s.index>=0 && s.index<s.questions.length && s.votes.length<=s.questions.length &&
      s.votes.every(v=>v==null || picked(v,mode)) && (!s.done || firstEmpty(s,mode)<0);
  }
  function incoming() {
    const qs=letter.publicData?.questions;
    if(!Array.isArray(qs) || !qs.every(q=>Array.isArray(q?.pair))) return null;
    const list=qs.map(({pair,text,kind,versions})=>{
      const song=kind?kind==='song':!items.has('r:'+pair[0]);
      return {text,pair:pair.map((id,k)=>{
        const key=(song?'s:':'r:')+id;
        return versions?.[k] && versions[k]!==items.get(key)?.version?'':key;
      })};
    });
    if(!validQuestions(list,mode,key=>items.has(key))) return null;
    if([letter.secret,reply()].some(a=>a && (!Array.isArray(a.votes) || a.votes.length!==list.length || !a.votes.every(v=>picked(v,mode))))) return null;
    const draft=saved?.id && !reply() && !letter.owner?saved:empty();
    return snapshot({...draft,questions:list});
  }
  function remember(s) {
    const rows=historyRows();
    const index=rows.findIndex(entry=>entry.id===s.id);
    if(index<0) rows.unshift(s);
    else rows[index]=s;
    const next=rows.slice(0,12);
    if(unsaved || save(archiveKey,next)===false) {memoryHistory=copy(next);return false;}
    memoryHistory=null;
    return true;
  }
  function stale() {
    return load(session,null)?.revision!==version;
  }
  function persist() {
    if(!state || conflict || (letter && (letter.owner || reply()))) return;
    if(stale()) {
      conflict=true;
      render();
      return;
    }
    const s=row();
    s.revision=crypto.randomUUID();
    if(s===state) {
      unsaved=save(session,s)===false;
      version=s.revision;
    }
    if(!letter && s.done) {
      if(s!==state) unsaved=false;
      if(!remember(s)) unsaved=true;
      save('seen',true);
    }
    const retry=root.querySelector('[data-do=save]');
    if(retry) retry.hidden=!unsaved;
  }
  function complete() {
    state.done=true;
    state.date=Date.now();
    if(tree) state.champion=titleRecord(state);
    else state.label=state.questions.map((q,i)=>items.get(q.pair[state.votes[i]])?.name).filter(Boolean).join('、') || '本场全部跳过';
    persist();
  }
  function restart(s,edit=false) {
    if(!s) return toast('名单还没备齐，原票根已保留');
    state=s;
    past=null;
    page=edit?'edit':'home';
    pages=edit?[{page:'home'}]:[];
    replacing=-1;
    persist();
    render();
  }
  function jump(target) {
    pages.push({page,scroll:root.querySelector('.cp-list')?.scrollTop || 0});
    page=target;
    render();
  }
  function back() {
    if(!pages.length) return false;
    const prev=pages.pop();
    if(page==='past') past=null;
    if(page==='preview') replacing=-1;
    page=prev.page;
    render(prev.scroll);
    return true;
  }

  function listFor(s) {
    if(!s.draw) return s.questions;
    return bracket(s.draw,s.votes).rounds.slice(0,s.draw.length/2).map(({pair})=>({pair,text:topics[s.topic]}));
  }
  function playlist(s) {
    const {rounds,winner}=bracket(s.draw,s.votes);
    const losers=rounds.map(r=>r.pair[1-r.vote]);
    const second=losers[s.tag] || losers[s.pin] || losers.at(-1);
    const list=[winner,second],labels=['安可曲','散场曲'];
    rounds.forEach(({size},i)=>{
      if(losers[i]===second) return;
      list.push(losers[i]);
      labels.push(size===2?'决赛':size===4?'半决赛':size+'强');
    });
    return {keys:list,labels,tracks:s.tracks};
  }
  function content() {
    const s=row();
    switch(page) {
      case 'edit':return view.setup(state);
      case 'history':return view.archive();
      case 'ladder':return view.ladder(s);
      case 'again':return view.again(s);
      case 'records':case 'partner':return view.records(s,page==='partner');
      case 'preview':return view.preview(s,listFor(s),replacing);
      case 'front':return view.ballot({...empty(),questions:s.chosen.map(i=>listFor(s)[i])},true);
      case 'playlistView':case 'relisten': {
        const p=page==='playlistView'?storedList:playlist(s);
        return view.list(p.keys,p.labels);
      }
    }
    if(letter && reply()) return view.reveal(state,expanded,animate,revealed);
    if(letter?.owner) return view.owner(state);
    return s.done?view.final(s,inHistory()):view.ballot(state);
  }

  const nav=`<nav class="cp-nav" aria-label="本命杯玩法">${Object.entries(modes).map(([k,title])=>
    `<a href="?mode=${k}" ${mode===k?'aria-current="page"':''}>${title}</a>`).join('')}</nav>`;
  function message(label,action) {
    root.innerHTML=`<div class="cp-page">${nav}<div class="cp-wait" role="status"><b>${label}</b>${action || ''}</div></div>`;
  }
  function failure() {
    if(expired) return message('这封邀请已失效',button('personal','回到我的票根'));
    if(conflict) return message('这局在另一页更新了',button('reload','重新读取'));
    const unavailable=letter || saved || state;
    const text=unavailable?'原题的人物或录音暂时不可用，进度仍保留。':'本场名单还没备齐。';
    message(text,button('reload','重新加载')+(unavailable?button('personal',letter?'继续自己的比赛':'另开一局'):
      mode!=='roles' && roles.length>=8?'<a href="?mode=roles">试试角色杯</a>':''));
  }
  async function render(scroll=0,focus='') {
    const turn=++serial;
    player.stop();
    loading=false;
    if(conflict || expired || !state || !valid(row())) return failure();
    const frame=document.createElement('div');
    frame.className='cp-page';
    const playing=page==='home' && !state.done && !reply() && !letter?.owner;
    const scene=[row().id,page,playing?cursor():'end'].join('/');
    try {
      frame.innerHTML=nav+content()+button('save','仅在当前页，重试保存','cp-retry',unsaved?'':'hidden');
      loading=true;
      if(!root.children.length) message('正在准备两张票…');
      root.setAttribute('aria-busy','true');
      const complete=await stage(frame,lookup,root);
      if(turn!==serial) return;
      if(!complete && frame.querySelector('.cp-stage')) {
        message('两张票还没准备好，进度已保留。',button('retry','重新加载')+(pages.length?button('return','返回'):''));
        return;
      }
      if(!complete) frame.querySelectorAll('[data-art]').forEach(slot=>{
        slot.textContent=lookup(slot.dataset.art)?.name || '';
        slot.classList.add('cp-text-art');
      });
      root.replaceChildren(frame);
      player.enter(scene);
      animate=false;
      const list=frame.querySelector('.cp-list');
      if(list) list.scrollTop=scroll;
      if(focus==='[data-do=relayLine]') frame.querySelector(focus)?.scrollIntoView({block:'nearest'});
      const answers=frame.querySelector('.cp-reveal .cp-list');
      if(expanded && answers) {
        const detail=answers.querySelector('.cp-detail');
        if(detail) answers.scrollTop+=detail.getBoundingClientRect().top-answers.getBoundingClientRect().top;
      }
      if(focus) frame.querySelector(focus)?.focus({preventScroll:true});
      if(playing) {
        const next=tree?bracket(state.draw,state.votes).next:state.questions[state.index+1]?.pair;
        if(next) warmPair(next.map(lookup));
      }
    } catch {
      if(turn===serial) message('暂时无法展示这张票。',button('retry','重新展示')+button('reload','重新读取'));
    } finally {
      if(turn===serial) {
        loading=false;
        root.removeAttribute('aria-busy');
      }
    }
  }

  function modal(title,body,actions) {
    player.stop();
    const dlg=sheet(title,body+`<div class="club-actions">${actions.map((t,i)=>`<button type="button" value="${i}">${e(t)}</button>`).join('')}</div>`);
    return new Promise(resolve=>{
      for(const btn of dlg.querySelectorAll('.club-actions button')) btn.onclick=()=>dlg.close(btn.value);
      dlg.addEventListener('close',()=>resolve(dlg.returnValue===''?-1:Number(dlg.returnValue)),{once:true});
    });
  }
  async function confirmReset(s) {
    if(s?.done || !s || !total(s)) return true;
    return await modal('重新抽签？',`<p>本局已投${total(s)}票，重新抽签会清掉这些选择。</p>`,['继续本局','重新抽签'])===1;
  }
  function write(title,text,max,{note=false,i,extra='',insert}={}) {
    player.stop();
    const dlg=sheet(title,`${extra}<textarea aria-label="${e(title)}" maxlength="${max}" rows="3">${e(text)}</textarea>
      ${note && letter?`<label class="cp-attach"><input type="checkbox" ${state.publish[i]?'checked':''}>随回信附上这句话</label>`:''}
      <div class="club-actions"><button type="button">确定</button></div>`);
    const field=dlg.querySelector('textarea');
    const submit=dlg.querySelector('.club-actions button');
    const attached=dlg.querySelector('input');
    const sync=()=>{
      submit.disabled=!note && (!clean(field.value) || field.value.length>max);
      if(attached) {
        attached.disabled=!field.value.trim();
        if(attached.disabled) attached.checked=false;
      }
      if(note) {
        state.notes[i]=field.value;
        state.publish[i]=!!attached?.checked;
        persist();
      }
    };
    field.oninput=sync;
    const copyButton=dlg.querySelector('.cp-insert');
    if(copyButton) copyButton.onclick=()=>{
      field.value=insert;
      field.focus();
      sync();
      if(field.value.length>max) copyButton.textContent='请将海报文字改到'+max+'字以内';
    };
    if(attached) attached.onchange=sync;
    submit.onclick=()=>dlg.close('ok');
    sync();
    field.focus();
    return new Promise(resolve=>dlg.addEventListener('close',()=>resolve(dlg.returnValue==='ok'?clean(field.value):null),{once:true}));
  }
  async function question(i) {
    const q=state.questions[i];
    const text=await write('第'+(i+1)+'票',q.text,42);
    if(!text || text===clean(q.text)) return false;
    q.text=text;
    clearChoice(state,i);
    persist();
    return true;
  }
  async function change(index) {
    const all=keys(state);
    const key=all[index];
    if(holder(state)===key) return;
    const song=track(key);
    const pick=song?ctx.pickSong:ctx.pick;
    const chosen=await pick(raw(key),{filter:x=>x.id===raw(key) || !all.includes((song?'s:':'r:')+x.id)});
    if(!chosen || chosen.id===raw(key)) return;
    const next=(song?'s:':'r:')+chosen.id;
    if(!items.has(next) || all.includes(next)) return;
    if(tree) state.draw[index]=next;
    else {
      const pos=Math.floor(index/2);
      state.questions[pos].pair[index%2]=next;
      clearChoice(state,pos);
    }
    snapshot(state);
    persist();
  }
  function pickThree() {
    const s=row();
    const qs=listFor(s);
    if(qs.length<3 || !valid(s)) return toast('首轮还没有三场独立对阵');
    if(!s.chosen) {
      s.chosen=tree?chooseThree(s):qs.map((_,i)=>i);
      s.relay=null;
    }
    jump('preview');
  }
  function invitation(s) {
    const chosen=s.chosen;
    if(!valid(s) || !s.done || chosen.length!==(matching?5:3) || unique(chosen).length!==chosen.length) return null;
    const qs=chosen.map(i=>listFor(s)[i]);
    if(!validQuestions(qs,matching?'match':'guess',key=>available(s,key)) || qs.some(q=>q.text.length>42)) return null;
    const votes=chosen.map(i=>s.votes[i]);
    if(!votes.every(v=>picked(v,mode))) return null;
    const notes=chosen.map(i=>s.publish[i] && s.votes[i]>=0?s.notes[i] || '':'');
    const questions=qs.map(({text,pair})=>({text,pair:pair.map(raw),kind:track(pair[0])?'song':'role',
      ...(track(pair[0])?{versions:pair.map(k=>lookup(k).version)}:{})}));
    const title=matching?'我们有几票相同？':'三张票，你能猜中我的本命吗？';
    return {title,mode:matching?'match':'guess',publicData:{questions},secret:{votes,notes},relay:s.relay,previous:s.previous};
  }
  async function send() {
    const s=row();
    const data=invitation(s);
    if(!data) return toast('请核对每一票，题目最多42字');
    const text=JSON.stringify(data);
    if(s.sent?.text===text) return resend(s.sent.id);
    if(s.creating?.text!==text) s.creating={text,createId:crypto.randomUUID()};
    persist();
    if(conflict) return;
    const turn=serial;
    const btn=root.querySelector('[data-do=send]');
    btn.textContent='正在确认';
    try {
      const url=await invite.create({...data,createId:s.creating.createId});
      if(turn!==serial || conflict) return;
      s.sent={id:new URL(url,location.href).searchParams.get('invite'),text};
      s.creating=null;
      persist();
      if(conflict) return;
      back();
      await share({title:data.title,text:'交卷后再翻开我的选择。',url});
    } catch(error) {
      if(turn!==serial) return;
      btn.textContent='重新确认';
      toast(error.status?error.message:'还不能确认邀请，请用同一张票重新确认');
    }
  }
  async function resend(id) {
    const turn=serial;
    try {
      const current=await ctx.api('open',{id});
      if(!current.owner || turn!==serial) return;
      const url=new URL(location.pathname,location.origin);
      url.search=new URLSearchParams({mode:current.mode,invite:id});
      await share({title:current.title,url:url.href});
    } catch(error) {
      if(error.status===404 && !letter) {row().sent=null;persist();render();}
      throw error;
    }
  }
  async function submit() {
    const payload=state.pending || {votes:state.votes.slice(),pin:state.pin,
      notes:state.votes.map((v,i)=>matching && v>=0 && state.publish[i]?state.notes[i] || '':'')};
    state.pending=payload;
    persist();
    if(conflict) return;
    const btn=root.querySelector('[data-do=next]');
    btn.textContent='正在确认';
    const result=await invite.reply(payload);
    if(!result.reply || !result.secret) throw new Error('尚未收到完整回信');
    Object.assign(letter,result);
    if(result.reply.votes.some((v,i)=>v!==payload.votes[i]) || result.reply.pin!==payload.pin) toast('已找到你先交的那份');
    save(session,null);
    animate=true;
    render();
  }
  function vote(i,btn) {
    const at=cursor();
    if(i===-1 || (picked(state.votes[at]) && i!==state.votes[at])) {
      const pin=state.pin;
      clearChoice(state,at);
      if(i>=0) state.pin=pin;
    }
    state.votes[at]=i;
    if(!tree) {
      player.stop();
      persist();
      return render(0,btn.matches(':focus-visible')?i===-1?'[data-do=skip]':`.cp-vote[data-i="${i}"]`:'');
    }
    player.stop();
    const entry=btn.closest('.cp-entry');
    entry.classList.add('voted');
    const final=state.votes.length===state.draw.length-1;
    entry.querySelector('.cp-vote span').textContent=final?'冠军':'晋级';
    const slot=root.querySelector('.cp-slots .now');
    if(slot) {
      const portrait=lookup(entry.querySelector('[data-art]').dataset.art);
      if(portrait.avatar) {
        const img=new Image();
        img.alt=portrait.name;
        img.src=portrait.avatar;
        slot.replaceChildren(img);
      }
      slot.classList.add('lit');
    }
    if(final) complete();
    else persist();
    const focus=btn.matches(':focus-visible')?`.cp-vote[data-i="${i}"]`:'';
    const turn=serial;
    return new Promise(resolve=>setTimeout(()=>{
      if(turn===serial) render(0,focus);
      resolve();
    },matchMedia('(prefers-reduced-motion: reduce)').matches?0:final?440:285));
  }
  async function reverse() {
    const qs=copy(state.questions);
    const target='progress-'+mode;
    const previous=load(target,null);
    if(previous && !previous.done) {
      const option=await modal('还有一份未完成的题单',`<p>原稿已投${total(previous)}票。用这组题会替换原稿。</p>`,['继续原稿','用这组题']);
      if(option===0) return go('cup',mode);
      if(option!==1) return;
    }
    if(previous?.revision!==load(target,null)?.revision) return toast('原稿已在另一页更新，请重新选择');
    const change=matching || letter.owner || view.summary(state).same.length===3;
    const next=snapshot({...empty(),questions:qs,revise:change,previous:matching?letter.id:undefined});
    if(save(target,next)!==false) go('cup',mode);
  }
  async function poster(op) {
    const s=row();
    if(op==='trio') {
      const ids=s.questions.map((q,i)=>q.pair[s.votes[i]]).filter(key=>key&&!track(key)).map(raw);
      if(ids.length===3) go('poster','seats',{left:ids[0],middle:ids[1],right:ids[2],theme:'cup'});
      return;
    }
    const rounds=bracket(s.draw,s.votes).rounds;
    const r=rounds[s.tag] || rounds[s.pin] || rounds.at(-1);
    const left=s.champion.id,right=r.pair[1-r.vote];
    const title=op==='solo'?'单推封面':'双人海报';
    const note=s.notes[s.draw.length-2];
    const max=op==='solo'?64:36;
    const text=await write(title,topics[s.topic],max,{insert:note,extra:`<p>${e(lookup(left).name)}${op==='duo'?' 和 '+e(lookup(right).name):''}</p>
      ${note?`<button class="cp-insert" type="button">改用决赛理由</button>`:''}`});
    if(text) go('poster',op,{left:raw(left),...(op==='duo'?{right:raw(right)}:{}),line:text});
  }

  async function click(btn) {
    const {do:op,key}=btn.dataset;
    const i=Number(btn.dataset.i);
    if(op==='reload') return location.reload();
    if(op==='personal') {
      if(letter) return go('cup',mode);
      if(await confirmReset(state || saved)) restart(fresh());
      return;
    }
    if(op==='return') return back();
    if(op==='retry') return render();
    if(op==='save') {persist();return;}
    const s=row();
    if(!s || conflict) return;
    const at=cursor();
    const position=root.querySelector('.cp-list')?.scrollTop || 0;
    if(op==='listen') return player.playSong(lookup(key),btn);
    player.stop();
    if(op==='turn') {
      revealed=i;
      expanded=false;
      return render(0,btn.matches(':focus-visible')?`[data-do=turn][data-i="${i}"]`:'');
    }
    if(op==='read') return sheet('原题','<p>'+e(s.questions[revealed ?? view.summary(s).first].text)+'</p>');
    if(op==='profile') {
      const pair=page==='front'?listFor(s)[s.chosen[0]].pair:reply()?s.questions[revealed ?? view.summary(s).first].pair:current().pair;
      return sheet(lookup(key).name,view.profile(key,pair));
    }
    if(op==='vote' || op==='select' || op==='skip') return vote(op==='skip'?-1:i,btn);
    if(op==='next') {
      if(!picked(state.votes[at],mode)) return;
      const missing=firstEmpty(state,mode);
      if(at+1<state.questions.length) state.index++;
      else if(missing!==-1) state.index=missing;
      else if(letter) return submit();
      else complete();
    }
    if(op==='pin') state.pin=state.pin===at?-1:at;
    if(op==='reserve') {
      if(state.pin>=0 && state.pin!==i && await modal(songs?'换散场曲？':'转让返场票？',
        '<p>'+e(btn.dataset.confirm)+'</p>',['保留原选','换成这'+(songs?'首':'位')])!==1) return;
      state.pin=state.pin===i?-1:i;
    }
    if(op==='note') await write('这一票的理由',state.notes[at] || '',60,{note:true,i:at});
    if(op==='back') {
      if(tree) {
        state.votes.pop();
        state.notes.length=state.votes.length;
        state.publish.length=state.votes.length;
        if(state.pin>=state.votes.length) state.pin=-1;
      } else state.index--;
    }
    if(op==='edit' || op==='history' || op==='front' || op==='records' || op==='partner' || op==='again' || op==='ladder' ||
      op==='relisten' || op==='playlistView') return jump(op);
    if(op==='ready') {
      if(!tree && firstEmpty(state,mode)>=0) state.index=firstEmpty(state,mode);
      persist();
      return back();
    }
    if(op==='question') await question(i);
    if(op==='change') await change(i);
    if(op==='topic') state.topic=i;
    if(op==='size' || op==='random') {
      if(op==='random' && await modal('换一批候选？',`<p>题目保留，已投的${total(state)}票会清空。</p>`,['取消','换一批'])!==1) return;
      const n=op==='size'?i:state.draw?.length;
      if(tree && holder(state)) {
        const prev=historyRows().find(r=>r.champion?.id===holder(state) && r.champion.edition===state.lineage.at(-1).edition);
        const roster=draw(pool,n,holder(state),prev?.draw);
        if(!roster) return toast('名单还没备齐');
        return restart(snapshot({...empty(),draw:roster,topic:state.topic,lineage:state.lineage}),true);
      }
      const next=fresh(tree?state.topic:(state.topic+1)%topics.length,n);
      if(next && !tree) next.questions.forEach((q,j)=>{
        if(track(q.pair[0])===track(state.questions[j].pair[0])) q.text=state.questions[j].text;
      });
      return restart(next,true);
    }
    if(op==='reset') {
      if(!await confirmReset(state)) return;
      return restart(fresh(tree?s.topic:(s.topic+1)%topics.length,s.draw?.length));
    }
    if(op==='preview') return pickThree();
    if(op==='send') return send();
    if(op==='replacePick') replacing=replacing===i?-1:i;
    if(op==='choose') {
      const old=s.chosen[0];
      s.chosen=s.chosen.map(j=>j===replacing?i:j).sort((a,b)=>a-b);
      s.publish[replacing]=s.publish[i]=false;
      if(old!==s.chosen[0]) s.relay=null;
      replacing=-1;
    }
    if(op==='relayLine') {
      const line=await write('海报左席',s.relay.line,36);
      if(line) s.relay.line=line;
    }
    if(op==='past') {
      const entry=historyRows()[i];
      if(!valid(entry)) return toast('这份票根的原始名单已不齐全');
      if(entry.id===state.id) return back();
      past=entry;
      return jump('past');
    }
    if(op==='tag') {
      s.tag=i;
      persist();
      return back();
    }
    if(['defend','theme','redo','revise','rematch'].includes(op)) {
      if(!await confirmReset(state)) return;
      if(op==='defend') return restart(fresh(s.topic,s.draw.length,s));
      if(keys(s).some(k=>!items.has(k) || (s.tracks?.[k]?.version && items.get(k).version!==s.tracks[k].version)))
        return toast('原题的录音暂时不可用，票根仍保留');
      const next=snapshot({...empty(),before:s.id,topic:op==='theme'||op==='rematch'?(s.topic+1)%topics.length:s.topic,
        ...(tree?{draw:op==='rematch'?rematch(s):s.draw.slice()}:{questions:copy(s.questions)})});
      if(op==='rematch') {
        const [champion,challenger]=encore(s);
        next.rematch={champion,challenger};
      }
      restart(next,op==='revise');
      if(op==='revise') {await question(0);render();}
      return;
    }
    if(op==='playlist') {
      const list=playlist(s);
      if(save('playlist',list)!==false) {
        storedList=list;
        toast('已收藏到本机，在歌曲杯票根里重听');
      }
      return;
    }
    if(op==='four') {
      const ids=bracket(s.draw,s.votes).rounds.filter(r=>r.size===4).flatMap(r=>r.pair);
      return share({title:'用这四首开一杯',text:'可以换入自己的歌，结果只留在本机。',url:fourURL(s,ids)});
    }
    if(op==='respond') {
      const id=letter.secret.poster;
      if(!/^[\w-]{22}$/.test(id)) return toast('海报邀请已失效');
      const vote=reply().votes[0];
      const right=vote===letter.secret.votes[0]?null:raw(state.questions[0].pair[vote]);
      return go('poster','duo',{invite:id,...(right?{right}:{})});
    }
    if(['trio','solo','duo'].includes(op)) return poster(op);
    if(op==='reverse') return reverse();
    if(op==='resend') return resend(letter?.id || s.sent.id);
    if(op==='score') {
      const {score}=view.summary(state);
      return share({title:'本命杯，'+score,url:location.origin+location.pathname+'?mode='+mode,withTitle:true});
    }
    if(op==='all') expanded=!expanded;
    persist();
    render(op==='all'?0:position);
  }

  root.onchange=async event=>{
    const input=event.target;
    const s=row();
    if(input.hasAttribute('data-publish')) s.publish[input.dataset.publish]=input.checked;
    if(input.hasAttribute('data-relay')) {
      const i=s.chosen[0];
      const q=listFor(s)[i];
      const id=raw(q.pair[s.votes[i]]);
      let line=q.text;
      if(input.checked && line.length>36) line=await write('海报左席，请改到36字以内',line,36);
      s.relay=input.checked && line?{id,line}:null;
      render(root.querySelector('.cp-list')?.scrollTop,input.checked?'[data-do=relayLine]':'');
    }
    persist();
  };
  let gesture;
  root.addEventListener('pointerdown',event=>{
    if(!event.isPrimary || event.button!==0) return;
    gesture={id:event.pointerId,btn:event.target.closest('button'),turn:serial,x:event.clientX,y:event.clientY,cancel:busy || loading};
  });
  function checkGesture(event) {
    if(!gesture || gesture.id!==event.pointerId) return;
    if(event.type==='pointercancel' || Math.hypot(gesture.x-event.clientX,gesture.y-event.clientY)>12 ||
      document.elementFromPoint(event.clientX,event.clientY)?.closest('button')!==gesture.btn) gesture.cancel=true;
  }
  for(const event of ['pointercancel','pointermove','pointerup']) root.addEventListener(event,checkGesture);
  root.onclick=async event=>{
    const btn=event.target.closest('button[data-do]');
    if(!btn || btn.disabled || loading || busy || conflict && btn.dataset.do!=='reload') return;
    if(event.detail && gesture && (gesture.cancel || gesture.btn!==btn || gesture.turn!==serial ||
      (gesture.id>0 && event.pointerId>0 && event.pointerId!==gesture.id))) return;
    if(!letter && !unsaved && btn.dataset.do!=='reload' && stale()) {
      conflict=true;
      return render();
    }
    busy=true;
    try { await click(btn); }
    catch(error) {
      if(letter && error.status===404) {
        expired=true;
        save(session,null);
        render();
      } else {
        if(state?.pending) {
          state.pending=null;
          persist();
          render();
        }
        toast(error.status?error.message:'暂时无法确认，请重试');
      }
    } finally {busy=false;}
  };
  document.addEventListener('keydown',event=>{
    if(event.isComposing || event.keyCode===229 || event.metaKey || event.ctrlKey || event.altKey ||
       document.querySelector('dialog[open]') || event.target.closest('input,textarea,select')) return;
    if(event.repeat && ['Enter',' '].includes(event.key)) event.preventDefault();
    if(busy || loading || page!=='home' || event.repeat) return;
    const side=['ArrowLeft','ArrowRight'].indexOf(event.key);
    const btn=root.querySelectorAll('.cp-vote')[side];
    if(btn) {event.preventDefault();btn.focus();}
  });
  ctx.back?.(()=>{
    player.stop();
    if(expanded) {expanded=false;render();return true;}
    if(busy || loading) return false;
    return back();
  });
  window.addEventListener('storage',()=>{
    if(!letter && !conflict && !unsaved && stale()) {conflict=true;render();}
  });
  document.querySelector('#inbox')?.addEventListener('click',()=>player.stop());
  const menu=document.createElement('button');
  menu.className='cp-mode';
  menu.type='button';
  menu.innerHTML=e(modes[mode])+'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg>';
  menu.onclick=()=>{player.stop();sheet('本命杯玩法',nav);};
  document.querySelector('.club-bar h1')?.after(menu);

  async function start() {
    state=letter?incoming():saved || fresh(undefined,8,null,!historyRows().length);
    if(songs && !letter && params.has('four')) {
      const ids=params.get('four').split(',').map(id=>'s:'+id);
      const topic=Number(params.get('topic') || 0);
      let versions;
      try {versions=JSON.parse(params.get('versions') || 'null');} catch {versions=[];}
      const validFour=ids.length===4 && unique(ids).length===4 && music[topic] && ids.every((id,i)=>
        items.has(id) && (!versions || versions[i]===items.get(id).version));
      history.replaceState(history.state,'','?mode=songs');
      if(!validFour) toast('这四首歌的原版暂时不可用，已保留个人进度');
      else if(!saved || saved.done || await modal('打开朋友的四强？',`<p>原稿已投${total(saved)}票。用这四首会替换原稿。</p>`,['继续原稿','用这四首'])===1)
        return restart(snapshot({...empty(),draw:ids,topic}),true);
    }
    if(!state || !valid(state)) return failure();
    if(state.pending) state.pending=null;
    if(!letter && state.done && !historyRows().some(r=>r.id===state.id && r.revision===state.revision))
      unsaved=!remember(state);
    if(letter && reply()) save(session,null);
    if(!saved) persist();
    if(state.revise) {
      state.revise=false;
      persist();
      jump('edit');
      await question(0);
    }
    render();
  }
  return start();
}
