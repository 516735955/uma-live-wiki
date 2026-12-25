import { standee } from './stage-art.js';
import { backdrop } from './coach-scene.js';
import {printCard,cardDialog} from './coach-card.js';
import {axes,story,chapters,profile} from './coach-story.js';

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

  const hero=person(params.get('with')) || person(getDay()?.hero) || person(ctx.favorite) || person('nicenature') || characters[0];
  const fresh=(chapter=0)=>({chapter,ids:friend?.questions || (live?[8,9,10,11]:chapters[chapter].ids.slice()),votes:[],index:0,hero:friend?.hero||hero.id,hidden:[],done:false});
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
    const {time,scene}=story[id];
    const isLive=id>=8&&id<=11;
    return `<div class="co-scene ${isLive?'concert':''}">
      ${isLive?'':'<canvas aria-hidden="true"></canvas>'}
      <div class="co-time"><time>${time}</time>${scene}</div>
      <div class="co-actor"></div>
      ${keepsake(id)}
      <div class="co-speech"><b>${e(c.name)}</b><p>${heading(id)}</p></div>
      ${s.index===0&&!letter&&!s.done?button('hero','<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h17l-4-4M21 16H4l4 4"/></svg>搭档','co-swap','aria-label="换位搭档"'):''}
    </div>`;
  }
  function keepsake(id) {
    const from=(source,a,b,otherwise)=>[a,b][s.votes[s.ids.indexOf(source)]]||otherwise;
    const notes={
      0:['训练表','16:40 收队 · 17:05 看录像','录像室在跑道旁，走过去只要三分钟。她在明早的第一格也画了一只小鞋子。'],
      1:['遥控器','00:12  最后一个弯道',from(0,'明早的日程提醒亮了。她把手机翻过去，专心盯着屏幕。','她还在微微喘气，手里的毛巾湿了一角。','暂停键已经被磨得看不见字了。')],
      3:['照片','接棒区 · 17:20',from(2,'画面停在交棒前的三秒。那只手还握得很紧。','两道白色的标线挨在一起。原来半步是这么长。','镜头拍下了她抬头迎风的瞬间。')],
      17:['胶带','排练厅 · 第五排',from(5,'走廊尽头的小厅地板很窄，胶带只剩最后一卷。','走廊里的和声还没散，排练厅的门终于开了。','胶带上还写着上场演出的日期。')],
      19:['明信片','春季开赛日 · 亲启',''],
      8:['通行证','彩排结束 · 19:10','明早第一次上台还可以走位。她把自己的站位贴剪成了一颗小星星。'],
      11:['相册','剩余电量 · 3%',from(10,'最前面那支麦克风，把两个人的呼吸声都录进去了。','画面里所有人的肩膀，在第一拍同时抬了起来。','相册里都是今天的排练。')],
      20:['车票','学园 → 海岸 · 单程','她在车票背后勾出了一辆巴士，驾驶座上画了一个大大的问号。'],
      22:['相纸','合宿纪念 · 仅剩一张',from(21,'远处那道木梯通向海边。她说，天亮就要第一个走下去。','相机的背带上还沾着刚才踩过的细沙。','背面写着你们到达的时间。')],
      25:['话筒','合宿特辑 · 正在录音',from(24,'缆车玻璃上，她画的那块小草坪还没消失。','山顶风大，她拿自己拉伸用的毛巾裹住了话筒。','导演在玻璃后面比了个手势。')],
      29:['底片','送印前 · 最后一版',from(26,'草图的一角只有一双鞋印，和领跑员在起点踩出的那双一样。','草图上有一圈首尾相接的鞋印，和上午换位时一样。','纸上有一点铅笔留下的痕迹。')],
      30:['纸条','毕业那天 · 亲启',''],
      31:['相机','合宿最后一天 · 十秒定时',from(29,'每件纪念衫的背后，都有一只立在浪尖上的跑鞋。','她们背上的终点线排成了一条长长的海岸。','大家都穿着刚拿到的纪念衫。')]
    };
    if(guest)return '';
    const note=notes[id];
    if(!note)return '';
    return `<details class="co-object"><summary><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 3h14v18H5zM9 8h6M9 12h5M9 16h3"/></svg>${note[0]}</summary>
      <div class="co-paper">
        <b>${note[1]}</b>
        ${id===1?`<input aria-label="拖动回放时间" type="range" min="0" max="3" value="3" data-tape>
          <output>00:12 · ${note[2]}</output>`:id===20?
          `<span class="co-ticket">${note[2]}<button data-co="stamp" aria-pressed="${!!s.stamped}">${s.stamped?'已检票':'盖章'}</button></span>`:
          id===19||id===30?`<label>给未来的她，留一句话<input data-letter maxlength="24" value="${e(s.letter)}" placeholder="写在手记里，仅自己可见"></label>`:note[2]}
        <button type="button" data-co="fold">收起</button>
      </div></details>`;
  }
  function heading(id) {
    const said=(source,a,b)=>[a,b][s.votes[s.ids.indexOf(source)]];
    const response={
      1:said(0,'明早要早起哦。','刚才那圈，您跟上了吗？'),
      17:said(5,'小厅的地板真滑。','走廊里也能听见。'),
      19:said(18,'要写那个风字吗？','把翅膀也画上去吧。'),
      22:said(21,'明早要去海边哦。','相机里也进沙子了。'),
      25:said(20,'不许说巴士那个梦哦。','这次也要猜结局吗？'),
      31:said(29,'要拍到背后的浪花哦。','把终点线连起来吧。')
    };
    return (!guest&&response[id])||story[id].quote;
  }
  function actionView() {
    const i=s.index, id=s.ids[i], row=story[id];
    const v=s.votes[i], chosen=choices.includes(v);
    const review=s.review!==undefined;
    // Each dimension appears on both sides, with six of each orientation per chapter.
    const reverse=[0,2,4,6,8,10,12,15,16,17,20,22,24,26,29,31].includes(id);
    const order=reverse?[1,0]:[0,1];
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
  function ending() {
    const get=id=>s.votes[s.ids.indexOf(id)];
    if(s.chapter===1){
      const place=['营地的串灯亮起来时','海水追上鞋尖时'][get(31)]||'冲洗照片那天';
      return place+'，'+(['她把那只玻璃瓶藏在背后。“毕业那天再念给你听。”','她对着镜头比了个数字。你知道，那是她写进瓶子里的目标。'][get(30)]||'她问，明年还一起去吗？');
    }
    return (['第二天，你照约定陪她跑了第一圈。','第二天，她给你带了一双干袜子。“昨天，您跑得也太拼了。”'][get(0)]||'第二天，你们又在跑道边见了面。')+
      (['跑过邮筒时，她又笑了一次。','经过最后一弯，她小声念着信里的数字。'][get(19)]||'');
  }
  function reviewRow(id,v) {
    if(v<0) return '';
    return `<details class="co-evidence"><summary>${story[id].actions[v][2]}</summary>
      <p>${story[id].text}</p><strong>${line(id,v)}</strong>
      <footer>${button('change','回到这一刻','',`data-i="${id}"`)}</footer></details>`;
  }
  function dayResult() {
    const {values,title,portrait,tryNext,code}=profile(s.ids,s.votes);
    const chapter=s.chapter||0;
    const last=history.find(past=>past.at!==s.saved && past.ids.length>=8);
    const prior=last&&profile(last.ids,last.votes);
    const differences=values.flatMap(({side},i)=>side!==null && prior?.values[i].side!=null && prior.values[i].side!==side?
      [axes[i][1+prior.values[i].side]+' → '+axes[i][1+side]]:[]);
    const contrary=values.flatMap(({refs,side},axis)=>side===null?[]:refs.filter(r=>r.v!==side).map(r=>({axis,...r})))[0];
    const again=button('chapter','去'+chapters[1-chapter].name+arrow,'co-primary');
    return `<article class="co-report co-complete">
      <section class="co-summary">
        <button class="co-card" data-co="print" aria-label="放大与保存 · ${title}">
          <canvas role="img" aria-label="${title} · ${portrait}" width="1440" height="1800"></canvas>
          <span>${title}<small>${portrait}</small></span>
        </button>
        <div class="co-ending">
          <h2>${title}</h2>
          <p>${ending()}</p>
          ${s.letter?'<blockquote>「'+e(s.letter)+'」</blockquote>':''}
          ${contrary?`<h3>「${story[contrary.id].scene}」是个例外</h3>
            <p>这几次你更常${axes[contrary.axis][2-contrary.v]}。那一次，${story[contrary.id].actions[contrary.v][2]}。</p>`:''}
          <h3>${code===null?'还缺一页':'下一次，试试看'}</h3><p>${tryNext}</p>
          <div class="co-buttons">${button('print','保存手记','co-primary')+button('look',s.uniform?'换上胜负服':'换上校服')+button('poster','做海报')}</div>
          <div class="co-buttons">${again+button('ask','请朋友猜三次')}</div>
        </div>
      </section>
      ${prior?`<p class="co-last">上次和${e(person(last.hero)?.name)} · ${e(last.label)}<br>${differences.length?differences.join('　'):code!==null&&prior.code===code?'换了一段经历，四种偏好依然相同。':'这次还没有足够的记录作完整对照。'}</p>`:''}
      <h3>翻看你的决定</h3>
      <div class="co-axes">${values.map(({refs,side,left,right},axis)=>{
        const extra=side===null&&!s.ids.includes(12+axis);
        const missing=s.ids.filter((id,i)=>story[id].axis===axis&&s.votes[i]===-1);
        return `<section><b>${axes[axis][0]}</b><h4>${side!==null?axes[axis][side+1]:refs.length>1?'两边都有':'待续'}</h4>
          <div class="co-votes"><span>${axes[axis][1]} · ${left}</span><span>${axes[axis][2]} · ${right}</span></div>
          ${refs.map(x=>reviewRow(x.id,x.v)).join('')}
          ${missing.map(id=>button('change','补写 · '+story[id].scene,'',`data-i="${id}"`)).join('')}
          ${extra&&(!missing.length||refs.length===2)?button('tie','加答一个情境','',`data-i="${axis}"`):''}
        </section>`;
      }).join('')}</div>
      <details><summary>手记怎么算出结果？</summary><p>每个情境只记一个维度，左右两种做法各算一票。至少两次选择同一边，且比另一边多，才记为倾向。跳过不计票，平票可以补写。四个倾向都明确后才会得到 16 种称号之一。Live 前夜和朋友的猜测不计入结果。</p><p>这是一场带队风格的情境游戏，记录你这一次的取舍，未经心理测量学验证。</p></details>
      <footer>${button('night','Live 前夜')+button('history','手记夹')+button('again','重玩本章')+button('hero','换位搭档')}</footer>
      </article>`;
  }
  function nightResult() {
    const base=getDay();
    const rows=profile(base?.ids||[],base?.votes||[]).values.map(({side},i)=>({i,old:base?.done?side:null,now:s.votes[i]}));
    const paired=rows.filter(r=>r.old!==null && r.now>=0);
    const changed=paired.filter(r=>r.now!==r.old);
    return `<article class="co-report"><header><img src="${e(student().avatar)}" alt="">
      <div><h2>${changed.length?'换了舞台，我也改了主意':'灯光熄灭前的四个决定'}</h2>
      <p>${paired.length?`能对照的 ${paired.length} 次取舍里，有 ${changed.length} 次和训练日的倾向不同。`:'两边都有明确选择，才能把决定放在一起看。'}</p></div></header>
      ${rows.map(({i,old,now})=>`<div class="co-pair"><div><h3>${story[8+i].scene}</h3>
          ${old!==null?`<p>训练日 · ${axes[i][old+1]}</p>`:''}
          <strong>前夜 · ${now>=0?story[8+i].actions[now][2]:'留白'}</strong></div>
          ${button('change','改选','',`data-i="${i+8}"`)}</div>`).join('')}
      <footer>${button('day','回到训练日')+button('ask','请朋友猜三次','co-primary')+button('again','重写前夜')}</footer></article>`;
  }
  const answered=()=>s?.votes.flatMap((v,i)=>(v===0||v===1)?[s.ids[i]]:[])||[];
  function chooseThree() {
    if(ownAnswers().length<3) return `<section class="co-report"><h2>把你的三次决定交给朋友猜</h2>
      <p>先在训练日做出至少三个决定，再挑一挑，哪三次最值得让朋友猜。</p>${co?button('day','去写训练日','co-primary'):button('back','回手记补写','co-primary')}</section>`;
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
       ${past.stamped?'<b>海岸站 · 已检票</b>':''}${past.letter?'<blockquote>'+e(past.letter)+'</blockquote>':''}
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
        const prop=keep.querySelector("details");if(prop)prop.open=false;
        scene.replaceWith(keep);
        return;
      }
      scene.dataset.place=place;
    }
    const canvas=root.querySelector('.co-scene canvas');
    if(canvas) backdrop(canvas,s.ids[s.index]);
    const print=root.querySelector('.co-card canvas');
    if(print)printCard(print,student(),profile(s.ids,s.votes),s.chapter,s.uniform===true).catch(()=>toast('插图暂时没加载好，请再试一次'));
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
    if(k==='stamp'){
      s.stamped=true;save(key,s);
      btn.textContent='已检票';btn.setAttribute('aria-pressed','true');
      return;
    }
    if(k==='fold'){btn.closest('details').open=false;return;}
    if(k==='print'){
      const canvas=root.querySelector('.co-card canvas.printed');
      if(!canvas)return toast('还在装订，请稍等片刻');
      return cardDialog(canvas,ctx.sheet);
    }
    if(k==='look')s.uniform=!s.uniform;
    if(k==='chapter')s={...fresh(s.chapter?0:1),hero:s.hero};
    if(k==='day'||k==='night')return go('coach',k==='day'?'day':'live');
    if(k==='poster') {
      const x=answered().find(id=>!s.hidden?.includes(id));
      return go('poster','solo',{left:s.hero,line:x===undefined?'今天，一起跑到最后。':story[x].actions[s.votes[s.ids.indexOf(x)]][2]+'。'});
    }
    if(k==='hero') {
      const hero=await ctx.pick(s.hero,{title:'今天，陪谁一起训练？'});
      if(!hero)return;
      if(s.done)s=fresh(s.chapter);
      s.hero=hero.id;
    }
    if(k==='history') library=true;
    if(k==='again')s={...fresh(s.chapter),hero:s.hero};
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
    if(k==='tie'){s.ids.push(12+i);s.index=s.ids.length-1;s.done=false;}
    if(k==='ask'){
      picking=true;
      const {values}=profile(s.ids,s.votes);
      const exceptions=values.flatMap(({refs,side})=>refs.filter(x=>side!==null&&x.v!==side).map(x=>x.id));
      selected=[...new Set([...exceptions,...answered()])].slice(0,3);
    }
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
    if(!['toggle','choose','look','skip'].includes(k))window.scrollTo(0,0);
  }
  document.addEventListener('keydown',event=>{
    if(event.repeat||event.metaKey||event.ctrlKey||event.altKey||document.querySelector('dialog[open]')||
       event.target.closest('textarea,input,button,a')||!root.querySelector('.co-book'))return;
    const next=event.key==='Enter'?root.querySelector('[data-co=continue]'):
      ['1','2'].includes(event.key)?root.querySelectorAll('[data-co=choose]')[Number(event.key)-1]:null;
    if(next){event.preventDefault();next.click();}
  });
  root.oninput=ev=>{
    const field=ev.target;
    if(field.matches('[data-tape]')){
      const frame=Number(field.value);
      const caption=['她的视线越过了左肩。','她的手臂停了一下。','身后的人追上了半步。','她又看向前方。'][frame];
      field.nextElementSibling.textContent='00:'+String(frame+9).padStart(2,'0')+' · '+caption;
      return;
    }
    if(field.matches('textarea,[data-letter]')){
      s[field.matches('textarea')?'message':'letter']=field.value;
      save(key,s);
    }
  };
  root.onclick=ev=>{
    const btn=ev.target.closest('[data-co]');
    if(!btn||pending)return;
    pending=true;
    handle(btn).catch(err=>toast(err.message)).finally(()=>pending=false);
  };
  if(co&&!letter)selected=ownAnswers().slice(0,3);
  render();
}
