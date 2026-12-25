import { standee } from './stage-art.js';
import { backdrop } from './coach-scene.js';
import {axes,story,parallel,profile} from './coach-story.js';

const modes={day:'训练日',live:'Live 前夜',friend:'朋友眼中的我'};
const choices=[0,1,-1];
const line=(id,v)=>v===-1?'拿不准':story[id].actions[v][0];
const valid=(id)=>Number.isInteger(id) && story[id];

export default function mount(ctx) {
  const {root,characters,invite,share,save,load,go,esc:e,toast,params}=ctx;
  const letter=invite.current;
  const mode=letter?'friend':Object.hasOwn(modes,ctx.mode)?ctx.mode:'day';
  const co=mode==='friend', live=mode==='live';
  const person=id=>characters.find(c=>c.id===id);
  const getDay=()=>load('day',null);
  const key=co?'visitor-'+letter?.id:mode;
  const old=load(key,null);
  const history=load('history',[]);
  const friend=letter?.publicData;
  const guest=letter && !letter.owner;
  const range=live?[8,9,10,11]:[0,1,2,3,4,5,6,7];
  const hero=person(params.get('with')) || person(getDay()?.hero) || person(ctx.favorite) || person('nicenature') || characters[0];
  const fresh=()=>({ids:friend?.questions || range.slice(),votes:[],index:0,hero:friend?.hero||hero.id,hidden:[],done:false});
  const complete=v=>Array.isArray(v)&&v.length===3&&v.every(x=>choices.includes(x));
  if(letter && (!Array.isArray(friend.questions)||friend.questions.length!==3||
      !friend.questions.every(valid)||!person(friend.hero)|| (letter.secret&&!complete(letter.secret.votes))||
      (letter.response&&!complete(letter.response.votes))||(letter.reply&&!complete(letter.reply.votes)))) {
    throw Object.assign(new Error('手记里的页码不完整，请朋友重新出题'),{status:400});
  }
  let s=co&&!letter?getDay():old || fresh();
  let selected=[], picking=false, pending=false, library=false, showQuestion=false;
  let answer=letter?.response || letter?.reply;
  const student=()=>person(s?.hero)||hero;
  const button=(key,label,kind='',attrs='')=>`<button data-co="${key}" class="${kind}" ${attrs}>${label}</button>`;
  const muted=(text)=>`<p class="co-hint">${e(text)}</p>`;
  const arrow='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12h17m-6-6 6 6-6 6"/></svg>';
  const mast=()=>`<nav class="co-tabs">${Object.keys(modes).map(k=>`<a href="?mode=${k}" ${mode===k?'aria-current="page"':''}>${modes[k]}</a>`).join('')}</nav>`;
  function figure(id) {
    const c=student();
    const {time,scene,quote}=story[id];
    const isLive=id>=8&&id<=11;
    return `<div class="co-scene ${isLive?'concert':''}">
      ${isLive?'':'<canvas aria-hidden="true"></canvas>'}
      <div class="co-time"><time>${time}</time>${scene}</div>
      <div class="co-actor"></div>
      <div class="co-speech"><b>${e(c.name)}</b><p>${quote}</p></div>
      ${s.index===0&&!letter&&!s.done?button('hero','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h17l-4-4M21 16H4l4 4"/></svg>搭档','co-swap','aria-label="换位搭档"'):''}
    </div>`;
  }
  function actionView() {
    const i=s.index, id=s.ids[i], row=story[id];
    const v=s.votes[i], chosen=choices.includes(v);
    const review=s.review!==undefined;
    const order=id%3===0?[1,0]:[0,1];
    const guestNote=guest&&i===s.ids.length-1;
    const text=guest?(v<0?'这次，留给朋友自己揭晓。':'记下了，交卷后一起揭晓。'):v<0?'这一页，等你回来写。':row.actions[v]?.[1];
    const count=s.ids.length;
    return `<article class="co-book">${figure(id)}
      <section class="co-leaf ${chosen&&!showQuestion?'co-chosen':''}">
        <div class="co-index">
          <div class="co-steps">${s.ids.map((_,k)=>`<i class="${k===i?'here':k<i?'past':''}"></i>`).join('')}</div>
          <span>${i+1} / ${count}</span>
        </div>
        <h2 aria-live="polite">${chosen&&!showQuestion?text:row.text}</h2>
        ${guest&&!chosen?'<p class="co-guess">猜猜朋友会怎么选。</p>':''}
        <div class="co-acts">${order.map(j=>button('choose',`<span>${row.actions[j][0]}</span>${v===j?'<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 13l5 5L20 6"/></svg>':arrow}`,'co-choice',`aria-pressed="${v===j}" data-i="${j}"`)).join('')}</div>
        ${guestNote&&chosen?`<label class="co-note">给朋友留句话<textarea maxlength="140" placeholder="还记得那次散场以后……">${e(s.message)}</textarea></label>`:''}
        <div class="co-tools">
          ${review?button('cancel-edit','取消'):i>0?button('previous','上一页'):!guest && history.length?button('history','手记夹'):'<span></span>'}
          ${chosen?button('continue',(review?'更新手记':i+1===count?(guest?'交卷':'翻开手记'):'下一页')+arrow,'co-primary'):''}
          ${button('skip',guest?'拿不准':'跳过','',`aria-pressed="${v===-1}"`)}
        </div>
      </section></article>`;
  }
  function ending(data) {
    if(data.votes[0]===-1)return '训练表的第一行还空着。她把笔夹回封面，约好下一次再填。';
    return data.votes[0]===0?'第二天清晨，门口多了一双摆得整整齐齐的跑鞋。她记得你约好的第一趟。':'第二天清晨，两双跑鞋并排晾在窗边。昨天的最后一圈，有人陪她跑完了。';
  }
  function reviewRow(id,v) {
    if(v<0) return '';
    const muted=s.hidden.includes(id);
    return `<details class="co-evidence"><summary>${muted?'已收起一条记录':story[id].actions[v][2]}</summary>
      <p>${story[id].text}</p><strong>${line(id,v)}</strong>
      <footer>${button('change','改选','',`data-i="${id}"`)+button('hide',muted?'恢复这句话':'这句不像我','',`data-i="${id}"`)}</footer></details>`;
  }
  function dayResult() {
    const {values,title,portrait}=profile(s.ids,s.votes);
    return `<article class="co-report co-complete">
      <header><div class="co-actor"></div>
        <div><h2>${title}</h2><p>${portrait}</p></div>
      </header>
      <blockquote>${ending(s)}</blockquote>
      <div class="co-buttons">${button('ask','请朋友猜三次'+arrow,'co-primary')+button('night','换到 Live 前夜')+button('poster','做成海报')}</div>
      <h3>你写下的四种取舍</h3>
      <div class="co-axes">${values.map(({refs,side},axis)=>{
        const tie=refs.length===2 && side===null;
        return `<section><b>${axes[axis][0]}</b><h4>${side!==null?axes[axis][side+1]:tie?'两次决定不同':refs.length?'这次的决定':'留白'}</h4>
          ${refs.map(x=>reviewRow(x.id,x.v)).join('')}
          ${tie&&s.ids.length<10?button('tie','加答一个情境','',`data-i="${axis}"`):''}
        </section>`;
      }).join('')}</div>
      ${s.votes.includes(-1)?'<h3>留白的手记</h3>'+s.ids.map((id,i)=>s.votes[i]===-1?button('change','补写 · '+story[id].scene,'',`data-i="${id}"`):'').join(''):''}
      <footer>${button('history','手记夹')+button('again','重写今天')+button('hero','换位搭档再来')}</footer>
      </article>`;
  }
  function nightResult() {
    const base=getDay(), rows=parallel.map((k,i)=>({k,i,old:base?.votes[k],now:s.votes[i]}));
    const changed=rows.filter(r=>r.old>=0 && r.now>=0 && r.now!==r.old);
    return `<article class="co-report"><header><img src="${e(student().avatar)}" alt="">
      <div><h2>${changed[0]?.k===0&&changed[0].old===1?'多跑一圈，早点回家':changed.length?'换了舞台，我也改了主意':'灯光熄灭前的四个决定'}</h2>
      <p>${base?.done?`在可以对照的情境中，你有 ${changed.length} 次做了不同的选择。`:'写完训练日，可以把两天的决定放在一起。'}</p></div></header>
      ${rows.map(({k,i,old,now})=>`<div class="co-pair"><div><h3>${story[8+i].scene}</h3>
          ${old>=0?`<p>训练日 · ${story[k].actions[old][2]}</p>`:''}
          <strong>前夜 · ${now>=0?story[8+i].actions[now][2]:'留白'}</strong></div>
          ${button('change','改选','',`data-i="${i+8}"`)}</div>`).join('')}
      <footer>${button('day','回到训练日')+button('ask','请朋友猜三次','co-primary')+button('again','重写前夜')}</footer></article>`;
  }
  const answered=()=>s?.votes.flatMap((v,i)=>(v===0||v===1)?[s.ids[i]]:[])||[];
  function chooseThree() {
    if(ownAnswers().length<3) return `<section class="co-report"><h2>把你的三次决定交给朋友猜</h2>
      <p>先在训练日做出至少三个决定，再挑一挑，哪三次最值得让朋友猜。</p>${button('day','去写训练日','co-primary')}</section>`;
    return `<section class="co-report"><h2>挑三件事，看看朋友眼中的你</h2>
      <p>对方先看到情境，交卷后才能看到这三次选择。其他手记不会寄出。</p>
      ${ownAnswers().map(id=>button('toggle',`<i></i><span><b>${story[id].scene}</b><br>${line(id,s.votes[s.ids.indexOf(id)])}</span>`,'co-choice',`data-i="${id}" aria-pressed="${selected.includes(id)}"`)).join('')}
      <footer>${co?'':button('back','回手记')+''}${button('send','邀请朋友猜 · '+selected.length+' / 3','co-primary',selected.length===3?'':'disabled')}</footer></section>`;
  }
  function ownAnswers(){return s?answered():[];}
  function letters() {
    const votes=letter.secret.votes;
    const order=friend.questions.map((id,i)=>({id,i})).sort((a,b)=>Number(answer?.votes[b.i]!==votes[b.i])-Number(answer?.votes[a.i]!==votes[a.i]));
    const correct=answer?.votes.filter((v,i)=>v===votes[i]).length;
    const message=typeof answer?.message==='string'?answer.message:'';
    return `<article class="co-report">
      <h2>${!answer?'三页手记已经寄出':correct===3?'连这一次，你也猜到了':correct?'三次决定，猜中 '+correct+' 次':'换个角度，再认识一次'}</h2>
      ${!answer?muted('有新回信时，右上角的信封会亮起来。'):''}
      ${message?`<blockquote>${e(message)}</blockquote>`:''}
      ${order.map(({id,i})=>`<div class="co-pair"><div><h3>${story[id].scene}</h3>
      ${answer?`<p>${guest?'你的':'朋友的'}预测 · ${line(id,answer.votes[i])}</p>`:''}
      <strong>${guest?'朋友':'你'}的选择 · ${line(id,votes[i])}</strong></div></div>`).join('')}
      <footer>${button('day',guest?'这次，换你来带队':'回到训练日','co-primary')+
        (!guest?button('resend','再邀请一位朋友'):'')}</footer></article>`;
  }
  function archive() {
    return `<section class="co-report"><h2>手记夹</h2><p>这台设备最近的十二篇手记</p>
      ${history.map((past,i)=>`<details><summary>${e(person(past.hero)?.name)} · ${e(past.label)} · ${new Date(past.at).toLocaleDateString()}</summary>
       ${past.ids.map((id,j)=>`<p>${story[id].scene} · ${line(id,past.votes[j])}</p>`).join('')}</details>`).join('')}
      ${button('back','回到现在','co-primary')}</section>`;
  }
  function render() {
    if(!co||guest&&!answer) save(key,s);
    let content;
    if(library) content=archive();
    else if(letter?.owner || answer) content=letters();
    else if(picking||co&&!guest) content=chooseThree();
    else if(s.done) content=live?nightResult():dayResult();
    else content=actionView();
    const playing=content.startsWith('<article class="co-book"');
    const place=playing?s.ids[s.index]+'-'+s.hero:'';
    const keep=playing&&root.querySelector('.co-scene');
    const previous=keep?.dataset?.place;
    root.innerHTML=`<div class="co-wrap ${live?'co-night':''} ${playing?'co-playing':''}">${mast()}${content}</div>`;
    const scene=root.querySelector('.co-scene');
    if(scene){
      if(keep && previous===place){
        scene.replaceWith(keep);
        return;
      }
      scene.dataset.place=place;
    }
    const canvas=root.querySelector('.co-scene canvas');
    if(canvas) backdrop(canvas,s.ids[s.index]);
    const actor=root.querySelector('.co-actor');
    if(actor) standee(actor,student(),playing&&!live);
  }
  function finish() {
    delete s.review;
    s.done=true;
    const label=live?'Live 前夜':profile(s.ids,s.votes).title;
    const entry=JSON.parse(JSON.stringify({...s,label,at:Date.now()}));
    const previous=history.findIndex(item=>item.at===s.saved);
    if(previous>=0)history.splice(previous,1);
    history.unshift(entry);
    history.splice(12);
    save('history',history);s.saved=entry.at;
  }
  async function handle(btn) {
    const k=btn.dataset.co,i=Number(btn.dataset.i);
    showQuestion=k==='previous'||k==='change';
    if(k==='day'||k==='night')return go('coach',k==='day'?'day':'live');
    if(k==='poster') {
      const x=answered().find(id=>!s.hidden.includes(id));
      return go('poster','solo',{left:s.hero,line:x===undefined?'今天，一起跑到最后。':story[x].actions[s.votes[s.ids.indexOf(x)]][2]+'。'});
    }
    if(k==='hero') {
      const hero=await ctx.pick(s.hero,{title:'今天，陪谁一起训练？'});
      if(!hero)return;
      if(s.done)s=fresh();
      s.hero=hero.id;
    }
    if(k==='history') library=true;
    if(k==='again')s={...fresh(),hero:s.hero};
    if(k==='choose'||k==='skip') {
      s.votes[s.index]=k==='skip'?-1:i;
    }
    if(k==='previous')s.index--;
    if(k==='continue') {
      if(s.review!==undefined)finish();
      else if(s.index<s.ids.length-1)s.index++;
      else if(guest) {
        const reply=await invite.reply({votes:s.votes,message:s.message||''});
        answer=reply.reply;save(key,null);
      } else finish();
    }
    if(k==='change') {
      s.index=s.ids.indexOf(i);s.review=s.votes[s.index];s.done=false;
    }
    if(k==='cancel-edit'){s.votes[s.index]=s.review;delete s.review;s.done=true;}
    if(k==='hide')s.hidden=s.hidden.includes(i)?s.hidden.filter(id=>id!==i):[...s.hidden,i];
    if(k==='tie'){s.ids.push(12+i);s.index=s.ids.length-1;s.done=false;}
    if(k==='ask'){picking=true;selected=answered().slice(0,3);}
    if(k==='toggle') {
      if(selected.includes(i))selected=selected.filter(x=>x!==i);
      else if(selected.length===3)return toast('已经选了三页，先取消其中一页吧');
      else selected.push(i);
    }
    if(k==='back')picking=library=false;
    if(k==='resend')return share({title:'朋友眼中的我',url:location.href.split('&response=')[0]});
    if(k==='send' && selected.length===3) {
      const title='你觉得我会先做什么？';
      const url=await invite.create({mode:'friend',title,publicData:{questions:selected,hero:s.hero},secret:{votes:selected.map(id=>s.votes[s.ids.indexOf(id)])}});
      await share({title,url,text:'三个训练场景，等你翻开我当时的答案。'});
      location.assign(url);
      return;
    }
    render();
    if(k==='choose'||k==='skip') {
      const next=root.querySelector('[data-co=continue]');
      if(next && next.getBoundingClientRect().bottom>innerHeight) next.scrollIntoView({block:'nearest'});
    }
    if(!['toggle','choose','hide','skip'].includes(k))window.scrollTo(0,0);
  }
  document.addEventListener('keydown',event=>{
    if(event.repeat||event.metaKey||event.ctrlKey||event.altKey||document.querySelector('dialog[open]')||
       event.target.closest('textarea,input,button,a')||!root.querySelector('.co-book'))return;
    const next=event.key==='Enter'?root.querySelector('[data-co=continue]'):
      ['1','2'].includes(event.key)?root.querySelectorAll('[data-co=choose]')[Number(event.key)-1]:null;
    if(next){event.preventDefault();next.click();}
  });
  root.oninput=ev=>{if(ev.target.matches('textarea')){s.message=ev.target.value;save(key,s);}};
  root.onclick=ev=>{
    const btn=ev.target.closest('[data-co]');
    if(!btn||pending)return;
    pending=true;
    handle(btn).catch(err=>toast(err.message)).finally(()=>pending=false);
  };
  if(co&&!letter)selected=ownAnswers().slice(0,3);
  render();
}
