import { standee, warmCast } from './stage-art.js';

const modes = {guess:'猜我本命',roles:'角色杯',songs:'歌曲杯',match:'默契赛'};
const prompts = [
  '最后一首安可，交给谁？','谁来唱响今晚的第一首歌？','雨停以后，想和谁并肩走回去？',
  '只剩一张前排票，想看谁的舞台？','散场后的末班车，想和谁同座？','要向朋友介绍这个世界，你会先介绍谁？',
  '合宿第一晚，想和谁聊到天亮？','谁能让你在终点前再拼一次？'
];
const music = ['散场以后，最想再听一遍的是？','跑到最后两百米，哪一首最合适？','雨天回家的路上，想听哪一首？','开场的第一束灯光，留给哪一首？'];
const shuffle = values => {
  const items=values.slice();
  for(let i=items.length-1;i>0;i--) {
    const j=Math.floor(Math.random()*(i+1));
    [items[i],items[j]]=[items[j],items[i]];
  }
  return items;
};
const stamp = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 2 3 6 7 1-5 5 1.4 7-6.4-3.3L5.6 21 7 14 2 9l7-1Z"/></svg>';
const play = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 3 21 12 6 21Z"/></svg>';
const heart = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 21 3.5 12C-2 5 7 0 12 6c5-6 14-1 8.5 6Z"/></svg>';

// Rebuilding from the original draw keeps a previous-round undo deterministic.
export function bracket(draw,votes) {
  let pool=draw.slice(), next=[], offset=0;
  const rounds=[];
  while(pool.length>1) {
    for(let i=0;i<pool.length;i+=2) {
      const pair=pool.slice(i,i+2);
      const vote=votes[offset++];
      const match={pair,size:pool.length,position:i/2+1,vote};
      rounds.push(match);
      if(vote===undefined) return {rounds,match};
      next.push(pair[vote]);
    }
    pool=next;next=[];
  }
  return {rounds,winner:pool[0]};
}

export default function mount(ctx) {
  const {root,characters,songs,load,save,esc:e,params,invite,toast,share,go}=ctx;
  const byID=new Map([...characters,...songs].map(c=>[c.id,c]));
  const letter=invite.current;
  const mode=Object.hasOwn(modes,ctx.mode)?ctx.mode:'guess';
  const elimination=['roles','songs'].includes(mode);
  const isMusic=mode==='songs';
  const topicSet=isMusic?music:prompts;
  let state, reveal=letter?.response || letter?.reply;
  let expanded=false, historyOpen=false, editing=false, selecting=false;
  let busy=false;
  const audio = new Audio();
  let recording;
  const marks = new Map();
  const name = id=>e(byID.get(id)?.name || '未知');
  const latest=()=>load('archive-'+mode,[]);
  const defender=()=>state.lineage?.at(-1);
  const stageName=size=>size===2?'决赛':size+' 强';
  const dateLabel=date=>new Date(date).toLocaleDateString('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit'});
  const session='progress-'+(letter?.id || mode);
  const song=id=>Array.isArray(byID.get(id)?.cast);
  const validQuestion=q=>q && typeof q.text==='string' && Array.isArray(q.pair) && q.pair.length===2 &&
    q.pair.every(id=>byID.has(id)) && q.pair[0]!==q.pair[1];
  const validVotes=(v,n)=>Array.isArray(v) && v.length===n && v.every(x=>[-1,0,1].includes(x));
  const empty = ()=>({votes:[],notes:[],pin:-1,index:0,topic:0,done:false,tag:-1,relay:true});
  function newDraw(n=8,topic=0,custom) {
    const tags = shuffle(characters.map(c=>c.id));
    const ids=tags.filter(id=>id!==ctx.favorite);
    if(byID.has(ctx.favorite)) ids.unshift(ctx.favorite);
    const tracks=shuffle(songs.map(s=>s.id));
    const fresh={...empty(),topic,draw:custom|| (isMusic?tracks:ids).slice(0,n)};
    if(!elimination) {
      const start=load('seen',false)||topic?ids:['riceshower','tokaiteio','oguricap','mejiromcqueen','silencesuzuka','specialweek'];
      const pairIDs=mode==='match'||!start.every(id=>byID.has(id))?ids:start;
      fresh.questions=Array.from({length:mode==='match'?5:3},(_,i)=>{
        const track=mode==='match' && i>=3 && tracks.length>=4;
        return {text:track?music[(i-3+topic)%music.length]:prompts[(i+topic)%prompts.length],
          pair:track ? tracks.slice((i-3)*2,(i-2)*2) : pairIDs.slice(i*2,i*2+2)};
      });
    }
    return fresh;
  }
  function init() {
    const stored = load(session,null);
    if(letter) {
      const qs=letter.publicData.questions;
      if(!Array.isArray(qs)||qs.length!==(mode==='match'?5:3)||!qs.every(validQuestion) ||
        (letter.secret && !validVotes(letter.secret.votes,qs.length))) throw Object.assign(new Error('这张签表里的候选已变更，请朋友重新出题。'),{status:409});
      if(reveal && !validVotes(reveal.votes,qs.length)) throw Object.assign(new Error('回信不完整'),{status:422});
      return {...empty(),...stored,questions:qs};
    }
    if(isMusic && songs.length<8) return null;
    if(stored && (elimination?stored.draw?.every(id=>byID.has(id)):stored.questions?.every(validQuestion))) return stored;
    return newDraw();
  }
  state=init();
  function action(key,text,cls='',extra='') {
    return `<button type="button" class="${cls}" data-do="${key}" ${extra}>${text}</button>`;
  }
  function avatar(id) {
    return `<img class="cp-mini" src="${e(byID.get(id)?.avatar)}" alt="">`;
  }
  function stop() {
    if(recording) marks.set(recording,audio.currentTime);
    audio.pause();
    recording=null;
    root.querySelectorAll('.cp-listen').forEach(el=>{el.innerHTML=play+'试听';el.classList.remove('playing');});
  }
  audio.onended=()=>{stop();audio.currentTime=0;};
  window.addEventListener('pagehide',stop);
  document.addEventListener('visibilitychange',()=>{if(document.hidden) stop();});
  async function listen(id,btn) {
    const old=recording;
    stop();
    if(old===id) return;
    recording=id;
    btn.textContent='加载中…';
    audio.src='/api/battle/club/listen/'+encodeURIComponent(id);
    const at=marks.get(id);
    if(at && at<11.8) audio.currentTime=at;
    try {
      await audio.play();
      if(recording===id) {btn.textContent='暂停';btn.classList.add('playing');}
    } catch {
      if(recording===id) {stop();toast('这段试听没有加载成功。可以再试，或凭记忆投票。');}
    }
  }
  const active=()=>elimination?bracket(state.draw,state.votes).match:state.questions[state.index];
  const cursor=()=>elimination?state.votes.length:state.index;
  const swap='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h17l-4-4M21 16H4l4 4" stroke-linecap="round"/></svg>';
  const write='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m4 20 5-1L21 7l-4-4L5 15Zm10-14 4 4"/></svg>';
  function card(id,i,allowEdit) {
    const c=byID.get(id),track=song(id);
    const selected=!elimination && state.votes[state.index]===i;
    const image=track?`<img src="${e(c.avatar || c.art)}" alt="" decoding="async">`:`<span class="cp-figure" data-actor="${e(id)}"></span>`;
    const title=track?c.cast.map(k=>byID.get(k)?.name).filter(Boolean).join('、') || c.album:c.jp;
    return `<article class="cp-entry ${track?'track':''} ${selected?'voted':''}">
      <button class="cp-vote" data-do="vote" data-i="${i}" aria-label="选${name(id)}" aria-pressed="${selected}" title="${e(title)}">
        <span class="cp-pic">${image}</span>
        <span class="cp-name"><b>${name(id)}</b></span>
        <span class="cp-vote-text">${heart}${selected?'已投票':letter && mode==='guess'?'猜这票':track?'投给这首':'投给她'}</span>
      </button>
      ${defender()?.id===id?'<span class="cp-holder">卫冕冠军</span>':allowEdit?action('replace',swap,'cp-replace',`data-i="${i}" aria-label="换${track?'歌':'人'}，当前${name(id)}"`):''}
      ${track?action('listen',play+'试听','cp-listen',`data-id="${e(id)}"`):''}
    </article>`;
  }
  function frame(body) {
    return `<div class="cp-page">
      <nav class="cp-nav" aria-label="本命杯玩法">${Object.entries(modes).map(([k,v])=>`<a href="?mode=${k}" ${mode===k?'aria-current="page"':''}>${v}</a>`).join('')}</nav>
      ${body}</div>`;
  }
  function ballot() {
    const q=active(), n=elimination?state.draw.length-1:state.questions.length;
    const i=cursor(), picked=Number.isInteger(state.votes[i]);
    const tag=elimination?'留一张返场票':letter && mode==='guess'?'这票我最有把握':'最难选的一票';
    const title=elimination?topicSet[state.topic]:q.text;
    const context=elimination?(q.size===2?'决赛':q.size+' 进 '+q.size/2):
      letter?(mode==='match'?'测测你们的默契':'猜猜朋友把票给了谁'):'选出我的返场阵容';
    const note=!(letter&&mode==='guess');
    return `<div class="cp-stage">
      <div class="cp-meter">
        <strong>${defender()?`第 ${defender().edition+1} 届 · `:''}${context}</strong>
        <div class="cp-runs">${Array.from({length:Math.min(8,n)},(_,j)=>`<i class="${j<Math.floor((i+1)*Math.min(n,8)/n)?'lit':''}"></i>`).join('')}</div>
        <span>${i+1} / ${n}</span>
      </div>
      <h2 class="${title.length<=13?'cp-short':''}">${e(title)}</h2>
      <div class="cp-choices">${q.pair.map((id,k)=>card(id,k,!letter && (!elimination||!i))).join('')}
        <i aria-hidden="true">VS</i></div>
      <div class="cp-controls">
        <div>${i?action('back','上一票','cp-link'):defender()?action('reset','重新抽签','cp-link'):!letter?action('edit',elimination?'调整签表':'改题','cp-link'):''}
        ${i && !letter?action('reset','重开','cp-link'):''}
        ${!letter && !i && latest().length?action('history','票根','cp-link'):''}</div>
        <div>${mode==='match'?action('skip','跳过','cp-link'):''}
        ${action('pin',stamp,'cp-pin',`aria-label="${tag}" title="${tag}" aria-pressed="${state.pin===i}"`)}
        ${note?action('note',write,'cp-note',`aria-label="写投票理由" title="写投票理由" aria-expanded="${!!state.notes[i]}"`):''}</div>
        ${elimination?'':action('next',i+1===n?(letter?'揭晓答案':'看我的返场阵容'):'下一票','cp-primary',picked?'':'hidden')}
      </div>
      ${note?`<div class="cp-detail" ${state.notes[i]?'':'hidden'}>
        <input data-note maxlength="60" aria-label="这一票的理由" placeholder="${letter?'理由会随回信寄出':'写下这一票的理由'}" value="${e(state.notes[i])}">
      </div>`:''}
    </div>`;
  }
  function setup() {
    const ids=elimination?state.draw:state.questions.flatMap(q=>q.pair);
    return `<section class="cp-panel"><h2>${elimination?'调整签表':'这次想问什么？'}</h2>
      ${elimination?`<div class="cp-sizes">${[8,16,32].map(n=>action('size',n+' 强','',`data-i="${n}" aria-pressed="${n===ids.length}"`)).join('')}</div>
        <div class="cp-themes">${topicSet.map((t,i)=>action('topic',t,'',`data-i="${i}" aria-pressed="${state.topic===i}"`)).join('')}</div>`:
        state.questions.map((q,i)=>`<label class="cp-custom">第 ${i+1} 票<input maxlength="42" data-question="${i}" value="${e(q.text)}"></label>`).join('')}
      <p>点图片即可换${isMusic?'歌':'人'}。</p>
      <div class="cp-draw">${ids.map((id,i)=>action('change',avatar(id)+name(id),'',`data-i="${i}"`)).join('')}</div>
      <footer>${action('random','换一批')+action('ready','开始投票','cp-primary')}</footer></section>`;
  }
  function questionList() {
    if(elimination) {
      const {rounds}=bracket(state.draw,state.votes);
      return rounds.slice(0,state.draw.length/2).map(({pair})=>({pair,text:topicSet[state.topic]}));
    }
    return state.questions;
  }
  function preview() {
    const qs=questionList();
    return `<section class="cp-panel">
      <h2>${elimination?'挑三票给朋友猜':'发出这张邀请'}</h2>
      <p>${elimination?'只选首轮，后面的晋级结果会泄题。':'拿到链接的人交卷后才能看到答案。'}</p>
      ${qs.map((q,i)=>`<div class="cp-row">
        ${elimination?`<input type="checkbox" aria-label="选择第 ${i+1} 票" value="${i}" data-vote ${state.chosen.includes(i)?'checked':''}>`:''}
        <div><b>${e(q.text)}</b><span>${q.pair.map((id,k)=>`<span class="${state.votes[i]===k?'cp-my':''}">${avatar(id)}${name(id)}</span>`).join(' / ')}</span>
        ${state.notes[i]?`<label><input type="checkbox" data-publish value="${i}"> 揭晓时附上「${e(state.notes[i])}」</label>`:''}</div>
      </div>`).join('')}
      ${mode!=='match'&&!qs.some(q=>song(q.pair[0]))?'<label class="cp-relay"><input type="checkbox" data-relay checked> 用第一票邀请朋友合做海报</label>':''}
      <footer>${action('return','再想想')+action('send','生成邀请','cp-primary')}</footer>
      </section>`;
  }
  function selections(row) {
    return row.questions.map((q,i)=>({id:q.pair[row.votes[i]],i,text:q.text})).filter(p=>byID.has(p.id));
  }
  const castIDs=row=>selections(row).filter(p=>!song(p.id)).map(p=>p.id);
  function ticket(row) {
    const cast=selections(row);
    const people=cast.filter(p=>!song(p.id));
    const tracks=cast.filter(p=>song(p.id));
    const pinned=cast.find(p=>p.i===row.pin);
    const line=pinned || cast.find(p=>row.notes?.[p.i]);
    return `<div class="cp-ticket">
      <header><span>${dateLabel(row.date)}</span><span>${cast.length} / ${row.questions.length} 票</span></header>
      <h2>${cast.length?'我的返场阵容':'这次，把票留到下一场'}</h2>
      ${people.length?`<div class="cp-lineup">${people.map(({id})=>`<div>
        <span class="cp-figure" data-actor="${e(id)}"></span><b>${name(id)}</b></div>`).join('')}</div>`:''}
      ${tracks.map(({id})=>`<div class="cp-track">${avatar(id)}<b>${name(id)}</b>${action('listen',play+'试听','cp-listen',`data-id="${e(id)}"`)}</div>`).join('')}
      ${line?`<div class="cp-quote">${pinned?stamp+'最难选的一票 · ':''}${name(line.id)}<br>${e(row.notes?.[line.i] || line.text)}</div>`:''}
    </div>`;
  }
  function personal() {
    const trio=castIDs(state).length===3;
    return `<section class="cp-panel cp-final cp-personal">
      ${ticket(state)}
      <footer class="cp-actions">${(trio?action('trio','做三人合照','cp-primary'):action('reset','再抽一组','cp-primary'))+action('preview',mode==='match'?'邀请朋友测默契':'邀请朋友猜')}</footer>
      <div class="cp-links">${action('history','我的票根','cp-link')+action(trio?'reset':'revote',trio?'再抽一组':'原题再选','cp-link')}</div>
      <details><summary>回看每一票</summary>${state.questions.map((q,i)=>`<div class="cp-row">
        <div><b>${e(q.text)}</b><span>${e(state.notes[i])}</span></div>
        ${state.votes[i]<0?'跳过':`<b>${name(q.pair[state.votes[i]])}</b>`}</div>`).join('')}</details>
    </section>`;
  }
  function titleRecord(rounds,winner) {
    const last=defender();
    return {id:winner,runner:rounds.at(-1).pair[1-rounds.at(-1).vote],
      edition:(last?.edition || 0)+1, wins:last?.id===winner?last.wins+1:1};
  }
  function titleHistory(champion,rounds) {
    const holder=defender();
    if (!holder) return '';
    const lost=rounds.find(r=>r.pair[1-r.vote]===holder.id);
    return `<p class="cp-defense">${lost?`${name(holder.id)} 在 ${stageName(lost.size)} 负于 ${name(lost.pair[lost.vote])}，${holder.wins>1?holder.wins+' 连冠就此终结':'未能卫冕'}。`:
      `决赛战胜 ${name(champion.runner)}，连续 ${champion.wins} 届夺冠。`}</p>
      <details><summary>守擂回顾 · 第 ${champion.edition} 届</summary>
      ${[...state.lineage,champion].reverse().map(r=>`<div class="cp-row">
        <span>第 ${r.edition} 届</span>${avatar(r.id)}<div><b>${name(r.id)}</b><span>亚军 · ${name(r.runner)}</span></div>
        <b>${r.wins>1?r.wins+' 连冠':r.edition===1?'首冠':'新王'}</b></div>`).join('')}</details>`;
  }
  function results() {
    if (!elimination) return personal();
    const {rounds,winner}=bracket(state.draw,state.votes);
    const champion=titleRecord(rounds,winner);
    const losers=rounds.map(r=>r.pair[1-r.vote]);
    const runner=losers.at(-1);
    const plus=losers[state.tag] || losers[state.pin] || runner;
    const other=latest().find((x,i)=>i>0 && x.draw?.join()===state.draw.join());
    const previous=other?bracket(other.draw,other.votes).rounds:[];
    const changed=rounds.filter((r,i)=>previous[i]?.pair.join()===r.pair.join() && r.vote!==previous[i].vote);
    return `<section class="cp-panel cp-final cp-results">
      <div class="cp-crowned">
        ${isMusic?`<img class="cp-cover" alt="" src="${e(byID.get(winner).art)}">`:`<div class="cp-figure" data-actor="${e(winner)}"></div>`}
        <div><div class="cp-title"><img class="cp-cup" src="/media/battle/cup.svg" alt="">${champion.wins>1?champion.wins+' 连冠':defender()?'新冠军':modes[mode]+'冠军'}</div>
          <h2>${name(winner)}</h2><p>${topicSet[state.topic]}</p></div>
      </div>
      ${other?`<p>同一签表，有 ${changed.length} 场对决你改了票。</p>`:''}
      <div class="cp-partner">${avatar(plus)}<span>${isMusic?'散场曲':'返场搭档'}</span><b>${name(plus)}</b></div>
      <footer class="cp-actions">${action('defend','迎战新阵容','cp-primary')+action(isMusic?'playlist':'duo',isMusic?'收藏我的曲单':'做双人海报')}</footer>
      <div class="cp-links">${state.draw.length>=8?action('preview','选三票给朋友猜','cp-link'):action('four','让朋友改写四强','cp-link')}${action('history','我的票根','cp-link')}</div>
      ${titleHistory(champion,rounds)}
      <details><summary>更多玩法</summary><div class="cp-more">${action('theme','换个主题')+action('reset','重抽签表')}
        ${isMusic?(state.draw.length>=8?action('four','让朋友改写四强'):''):action('solo','做单推封面')}</div></details>
      <details><summary>回看全部 ${rounds.length} 票 · 换${isMusic?'散场曲':'返场搭档'}</summary>${rounds.map((r,i)=>`<div class="cp-row">
        <div><b>${r.size===2?'决赛':r.size+' 强'} · ${name(r.pair[r.vote])}</b><span>另一边是 ${name(losers[i])}</span>${e(state.notes[i])}</div>
        ${action('tag',plus===losers[i]?'已选':'邀请返场','',`data-i="${i}" aria-pressed="${plus===losers[i]}"`)}</div>`).join('')}</details>
      ${isMusic?`<details><summary>重听这 ${state.draw.length} 首歌</summary><div class="cp-records">${[winner,...losers.reverse()].map(id=>`<div>${avatar(id)}<a href="/zh-Hans/music/songs/${encodeURIComponent(id)}">${name(id)}</a>${action('listen',play+'试听','cp-listen',`data-id="${e(id)}"`)}</div>`).join('')}</div></details>`:''}
    </section>`;
  }
  function revealPage() {
    const {secret,publicData}=letter;
    const votes=secret.votes;
    const compare=reveal?.votes;
    const mine=letter.owner?votes:compare;
    const theirs=letter.owner?compare:votes;
    const qs=publicData.questions;
    const comparable=qs.map((q,i)=>i).filter(i=>compare && compare[i]>=0 && votes[i]>=0);
    const hits=comparable.filter(i=>votes[i]===compare[i]).length;
    const guessed=letter.mode==='guess';
    const priority=Number.isInteger(reveal?.pin) && qs[reveal.pin]?reveal.pin:comparable.find(i=>votes[i]!==compare[i])??0;
    const order=[priority,...qs.map((q,i)=>i).filter(i=>i!==priority)];
    const side=(id,caption)=>`<div>${id?avatar(id):''}<span>${caption}</span><b>${id?name(id):'不熟，跳过'}</b></div>`;
    const wrong=comparable.includes(priority)&&votes[priority]!==compare[priority];
    return `<section class="cp-panel cp-final">
      <h2>${!compare?'邀请已发出':!comparable.length?'这次没有共同作答的题':guessed?`猜中 ${hits} / ${comparable.length} 票`:`${comparable.length} 票里，有 ${hits} 票相同`}</h2>
      <p>${!compare?'朋友交卷后，可以在「回信」里逐封打开。':guessed&&reveal.pin===priority?(wrong?'最有把握的一票，居然猜错了。':'信心章押对了！'):wrong?'你们在这里做了不同的选择。':'把你们的选择放在一起看看。'}</p>
      ${order.slice(0,expanded||!compare?qs.length:1).map(i=>{
        const q=qs[i];
        return `<div class="cp-reveal"><h3>${e(q.text)}</h3>
          <div class="cp-winners">${side(q.pair[mine[i]],guessed&&!letter.owner?'你的预测':'你的选择')}${compare?side(q.pair[theirs[i]],guessed&&letter.owner?'朋友的预测':'朋友的选择'):''}</div>
          ${[secret.notes?.[i],reveal?.notes?.[i]].filter(v=>typeof v==='string' && v).map(v=>`<blockquote>“${e(v)}”</blockquote>`).join('')}</div>`;
      }).join('')}
      ${compare&&!expanded?action('all','展开剩下的 '+(qs.length-1)+' 票','cp-link'):''}
      <footer>${!compare?action('resend','再邀请一位朋友','cp-primary'):!letter.owner && publicData.relay && secret.poster?action('respond','把另一半舞台送给朋友','cp-primary'):''}
      ${action('reverse',letter.owner?'换一道题':'换你猜我',compare?'cp-primary':'')}</footer>
      ${compare?action('score','分享成绩，不公开答案','cp-link'):''}</section>`;
  }
  function archive() {
    return `<section class="cp-panel cp-archive"><h2>我的票根</h2>
      ${action('return','回到本场','cp-link')}
      ${latest().map((row,i)=>{
        const usable=elimination?row.draw?.every(id=>byID.has(id)):row.questions?.every(validQuestion);
        const crown=row.champion;
        const label=crown?name(crown.id)+' · '+(crown.wins>1?crown.wins+' 连冠':topicSet[row.topic]):e(row.label);
        return `<div class="cp-row">${crown&&byID.has(crown.id)?avatar(crown.id):''}<div><b>${label}</b>
          <span>${dateLabel(row.date)} · ${row.votes.length} 票${crown?' · 第 '+crown.edition+' 届':''}</span>
          ${crown?`<span>亚军 · ${name(crown.runner)}</span>`:''}</div>${usable?action('redo','原题再选','',`data-i="${i}"`):'已下架'}</div>
          ${usable&&!elimination?`<details><summary>回看返场阵容</summary>${ticket(row)}
            ${castIDs(row).length===3?action('trio','做三人合照','cp-link',`data-i="${i}"`):''}</details>`:''}`;
      }).join('')}
      ${isMusic?load('playlist',[]).filter(id=>byID.has(id)).map(id=>`<div class="cp-row">${avatar(id)}${name(id)}${action('listen',play+'试听','cp-listen',`data-id="${e(id)}"`)}</div>`).join(''):''}
    </section>`;
  }
  function castFigures(host) {
    host.querySelectorAll('[data-actor]').forEach(el=>standee(el,byID.get(el.dataset.actor)));
  }
  function render() {
    stop();
    if(!state) {
      root.innerHTML=frame('<div class="cp-panel">曲库暂未就绪，请稍后重试。也可以先玩角色杯。</div>');
      return;
    }
    if(!letter?.owner && !reveal) save(session,state);
    const page=historyOpen?archive:editing?setup:selecting?preview:letter?.owner||reveal?revealPage:state.done?results:ballot;
    root.innerHTML=frame(page());
    if(page===archive) root.querySelectorAll('details').forEach(section=>{
      section.ontoggle=()=>{if(section.open && section.querySelector('[data-actor]:empty')) castFigures(section);};
    });
    else castFigures(root);
    if(page===ballot && !isMusic){
      const next=elimination ? bracket(state.draw,state.votes.concat(0)).match : state.questions[state.index+1];
      if(next) warmCast(next.pair.map(id=>byID.get(id)));
    }
    window.scrollTo(0,0);
  }
  function remember(label,champion) {
    save('seen',true);
    state.date=Date.now();
    const {date,votes,draw,questions,topic,pin,notes}=state;
    save('archive-'+mode,[{date,votes,draw,questions,topic,pin,notes,label,champion},...latest()].slice(0,12));
  }
  function reset(next) {
    if(letter) {save('progress-'+mode,next);return go('cup',mode);}
    state=next;
    selecting=editing=historyOpen=false;
  }
  async function send() {
    const qs=questionList();
    const chosen=elimination?[...root.querySelectorAll('[data-vote]:checked')].map(c=>Number(c.value)):qs.map((q,i)=>i);
    if(elimination && chosen.length!==3) return toast('请从首轮选出三票');
    const notes=chosen.map(i=>root.querySelector(`[data-publish][value="${i}"]`)?.checked?state.notes[i]:'');
    const questions=chosen.map(i=>qs[i]);
    const votes=chosen.map(i=>state.votes[i]);
    const relay=!!root.querySelector('[data-relay]:checked');
    const target=mode==='match'?'match':'guess';
    const title=target==='match'?'我们有几票相同？':'三张票，你能猜中我的本命吗？';
    let poster='';
    if(relay) {
      const id=questions[0].pair[votes[0]];
      const url=await invite.create({game:'poster',mode:'duo',title:'给你留了半张舞台',publicData:{slots:[{id,line:notes[0] || '最后一首，想听她先唱。'}]}});
      poster=new URL(url).searchParams.get('invite');
    }
    const url=await invite.create({mode:target,title,publicData:{questions,relay},secret:{votes,notes,poster}});
    await share({title,text:'交卷后再翻开我的选择。',url});
    selecting=false;
  }
  async function click(btn) {
    if(busy||!state) return;
    const {do:op,id}=btn.dataset;
    const i=Number(btn.dataset.i);
    if(op==='listen') return listen(id,btn);
    const at=cursor();
    if(op==='note') {
      const detail=root.querySelector('.cp-detail');
      detail.hidden=!detail.hidden;
      btn.setAttribute('aria-expanded',String(!detail.hidden));
      if(!detail.hidden) detail.querySelector('input').focus();
      return;
    }
    if(op==='pin') {
      state.pin=state.pin===at?-1:at;
      btn.setAttribute('aria-pressed',String(state.pin===at));
      save(session,state);
      return toast(state.pin!==at?'已取消标记':elimination?'这一票落选的搭档将返场':letter && mode==='guess'?'这是你最有把握的一票':'记下了最难选的一票');
    }
    if(op==='vote' || op==='skip') {
      state.votes[at]=op==='skip'?-1:i;
      const cards=root.querySelectorAll('.cp-entry');
      cards.forEach((card,index)=>{
        const selected=index===state.votes[at];
        card.classList.toggle('voted',selected);
        card.querySelector('.cp-vote').setAttribute('aria-pressed',String(selected));
        card.querySelector('.cp-vote-text').innerHTML=heart+(selected?'已投票':letter&&mode==='guess'?'猜这票':card.classList.contains('track')?'投给这首':'投给她');
      });
      if(!elimination) {
        const next=root.querySelector('[data-do=next]');
        next.hidden=false;
        if(next.getBoundingClientRect().bottom>innerHeight) next.scrollIntoView({block:'nearest'});
        save(session,state);
        return;
      }
      stop();
      if(state.votes.length===state.draw.length-1) {
        state.done=true;
        const {rounds,winner}=bracket(state.draw,state.votes);
        remember(topicSet[state.topic]+' '+byID.get(winner).name,titleRecord(rounds,winner));
      }
      save(session,state);
      if(!matchMedia('(prefers-reduced-motion: reduce)').matches) await new Promise(resolve=>setTimeout(resolve,310));
    }
    if(op==='edit') editing=true;
    if(op==='size'||op==='random') {
      const old=state.questions;
      state=newDraw(op==='size'?i:state.draw.length,!elimination?(state.topic+1)%prompts.length:state.topic);
      if(!elimination && old) state.questions.forEach((q,k)=>q.text=old[k].text);
    }
    if(op==='topic') state.topic=i;
    if(op==='ready') {
      if(state.questions?.some(q=>!q.text.trim())) return toast('把每道题写完再开始');
      editing=false;
    }
    if(op==='change'||op==='replace') {
      const all=elimination?state.draw:state.questions.flatMap(q=>q.pair);
      const index=op==='change'?i:(elimination?0:at*2)+i;
      const cur=all[index];
      const chosen=await (song(cur)?ctx.pickSong:ctx.pick)(cur,{filter:v=>!all.includes(v.id)||v.id===cur});
      if(!chosen) return;
      if(elimination) state.draw[index]=chosen.id;
      else {
        const pos=Math.floor(index/2);
        state.questions[pos].pair[index%2]=chosen.id;
        if(chosen.id!==cur) {state.votes[pos]=null;state.notes[pos]='';}
      }
    }
    if(op==='back') {
      if(elimination) {state.votes.pop();state.notes.length=state.votes.length+1;if(state.pin>cursor()) state.pin=-1;}
      else state.index--;
    }
    if(op==='next') {
      if(!Number.isInteger(state.votes[at]))return;
      if(state.index<state.questions.length-1) state.index++;
      else if(letter) {
        const result=await invite.reply({votes:state.votes,pin:state.pin,notes:mode==='match'?state.notes:[]});
        reveal=result.reply;save(session,null);
      } else {
        state.done=true;
        remember(selections(state).map(p=>byID.get(p.id).name).join('、') || '本场全部跳过');
      }
    }
    if(op==='preview') {
      selecting=true;
      const options=questionList().map((q,i)=>i);
      state.chosen=options.sort((a,b)=>Number(b===state.pin)-Number(a===state.pin)||Number(!!state.notes[b])-Number(!!state.notes[a])).slice(0,3);
    }
    if(op==='return') selecting=historyOpen=false;
    if(op==='send') await send();
    if(op==='tag') state.tag=i;
    if(op==='trio') {
      const [left,middle,right]=castIDs(historyOpen?latest()[i]:state);
      return go('poster','seats',{left,middle,right,theme:'cup'});
    }
    if(op==='revote') reset({...newDraw(8,state.topic),questions:state.questions});
    if(op==='defend') {
      const {rounds,winner}=bracket(state.draw,state.votes);
      const lineage=[...(state.lineage||[]),titleRecord(rounds,winner)].slice(-7);
      const pool=shuffle((isMusic?songs:characters).map(c=>c.id).filter(id=>id!==winner));
      // Exhaust fresh challengers before allowing a rematch in a small catalog.
      pool.sort((a,b)=>Number(state.draw.includes(a))-Number(state.draw.includes(b)));
      reset({...newDraw(state.draw.length,state.topic,[winner,...pool.slice(0,state.draw.length-1)]),lineage});
    }
    if(op==='reset') {
      if(!state.done && !confirm('结束当前投票，重新抽签？')) return;
      reset(newDraw(state.draw?.length||8,(state.topic+1)%topicSet.length));
    }
    if(op==='theme') reset(newDraw(state.draw.length,(state.topic+1)%topicSet.length,state.draw));
    if(op==='history') historyOpen=true;
    if(op==='redo') {
      const past=latest()[i];
      reset({...newDraw(8,past.topic,past.draw),questions:past.questions});
    }
    if(op==='all') expanded=true;
    if(op==='reverse') {
      const next=newDraw();
      next.questions=state.questions.map((q,k)=>({...q,text:letter.owner?(song(q.pair[0])?music[(k+1)%4]:prompts[(k+2)%8]):q.text}));
      return reset(next);
    }
    if(op==='resend') return share({title:letter.title,url:location.href});
    if(op==='respond') {
      const key=letter.secret.poster;
      if(!/^[\w-]{22}$/.test(key)) return toast('海报邀请已失效');
      const q=letter.publicData.questions[0], chosen=q.pair[reveal.votes[0]];
      return go('poster','duo',{invite:key,right:chosen===q.pair[letter.secret.votes[0]]?q.pair[1-reveal.votes[0]]:chosen});
    }
    if(op==='score') {
      const hits=letter.secret.votes.filter((v,i)=>v>=0 && v===reveal.votes[i]).length;
      const count=letter.secret.votes.filter((v,i)=>v>=0 && reveal.votes[i]>=0).length;
      const score=mode==='guess'?'猜中 '+hits+' / '+count+' 票':count+' 票中有 '+hits+' 票相同';
      return share({title:'本命杯 · '+score,text:'换一组题，看看你和朋友有多默契。',url:location.origin+location.pathname+'?mode='+mode,withTitle:true});
    }
    if(['duo','solo','playlist','four'].includes(op)) {
      const {rounds,winner}=bracket(state.draw,state.votes);
      const losers=rounds.map(r=>r.pair[1-r.vote]);
      if(op==='playlist') {
        save('playlist',[winner,...losers.reverse()]);toast('已收藏，在歌曲杯的「票根」里重听');
      } else if(op==='four') {
        const last=rounds.filter(r=>r.size===4).flatMap(r=>r.pair);
        return share({title:'我选出的四强，换你来排',text:'打开后可以换入自己的歌。',url:location.origin+location.pathname+'?mode=songs&four='+encodeURIComponent(last.join(','))});
      } else return go('poster',op,{left:winner,right:losers[state.tag]||losers[state.pin]||losers.at(-1),line:state.notes.at(-1)||topicSet[state.topic]});
    }
    render();
  }
  document.addEventListener('keydown',event=>{
    if(event.repeat||event.metaKey||event.ctrlKey||event.altKey||document.querySelector('dialog[open]')||
      event.target.closest('input,textarea,button,a')||!root.querySelector('.cp-stage'))return;
    const index=['ArrowLeft','ArrowRight'].indexOf(event.key);
    const button=index>=0?root.querySelectorAll('.cp-vote')[index]:
      event.key==='Enter'?root.querySelector('[data-do=next]:not([hidden])'):null;
    if(button){event.preventDefault();button.click();}
  });
  root.oninput=ev=>{
    if(ev.target.hasAttribute('data-note')) state.notes[cursor()]=ev.target.value;
    if(ev.target.hasAttribute('data-question')) state.questions[ev.target.dataset.question].text=ev.target.value;
    save(session,state);
  };
  root.onclick=ev=>{
    const btn=ev.target.closest('button[data-do]');
    if(!btn || busy) return;
    const pending=click(btn);
    busy=true;
    pending.catch(err=>toast(err.message)).finally(()=>{busy=false;});
  };
  if(isMusic && !letter && params.has('four')) {
    const four=params.get('four').split(',');
    if(four.length===4 && new Set(four).size===4 && four.every(song)) {
      state=newDraw(4,0,four);editing=true;history.replaceState(null,'','?mode=songs');
    }
  }
  render();
}
