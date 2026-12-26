import { replies,propsByScene,ending } from './coach-moments.js';
import { standee } from './stage-art.js';
import { backdrop } from './coach-scene.js';
import { printCard,cardDialog } from './coach-card.js';
import { axes,story,secondEdition,original,chapters,profile } from './coach-story.js';

const modes={day:'训练日',live:'演出前夜',friend:'让朋友猜我'};
const mirrored=[0,2,4,6,8,10,12,15,16,17,20,22,24,26,29,31];
const consequences={0:'录像室的椅背也会变。',2:'照片会换一张。',5:'下一场排练也会换地方。',18:'信封里的画会变。',21:'相纸上会留下新的痕迹。',29:'合照里的衣服会变。',30:'合照时她会想起这张纸条。'};
const props={
  0:['训练表','17:05要去看回放。现在跑一圈，刚好来得及。你把这圈排在哪儿？'],
  1:['分镜纸','暂停键已经被磨得看不见字了。',0,'手机亮起明早的提醒。她把手机翻过去，专心看向屏幕。','她还在微微喘气，椅背上挂着一条湿毛巾。'],
  3:['底片','镜头拍下她迎风的瞬间。',2,'前一张底片上，她的手指还紧紧握着棒。','底片上的两条标线，刚好隔了半步。'],
  8:['通行证','明早第一次上台还可以走位。她把站位贴剪成了一颗星星。'],
  11:['相册','相册里都是今天的排练。',10,'第一张纸上画着话筒和一道浅浅的气息。','那一拍，所有人的肩膀同时抬了起来。'],
  17:['胶带','胶带上写着上场演出的日期。',5,'小厅的地板很窄，这一卷就够了。','走廊里的和声还没散，大厅的灯已经调好了。'],
  19:['明信片','春季开赛日亲启。',18,'信纸的角落写着她起笔的那个风字。','明日两个字旁边，长出了一对翅膀。'],
  20:['车票','学园开往海岸。她在背后勾出一辆巴士，驾驶座上是个大问号。'],
  22:['相纸','背面写着抵达时间。',21,'远处那道木梯从坡顶通向海边。','相机带上还粘着细沙。'],
  25:['话筒','导演在玻璃后面比了个手势。',24,'她指着缆车玻璃上画的小草坪。','她把山顶拉伸时用的毛巾裹在话筒上。'],
  29:['草稿','纸上留了一点铅笔痕。',26,'一双跑鞋印从起点出发，印在纸边。','起点那一圈鞋印，被画成了圆圈。'],
  30:['纸条','毕业那天，再打开瓶塞。'],
  31:['相机','大家都穿着新领的纪念衫。',29,'每件纪念衫的背后都有一只浪尖上的跑鞋。','她们背后的终点线连成了一条海岸。']
};

export default function mount(ctx) {
  const {root,params,invite,save,load,legacy,go,esc:e,toast,sheet,characters}=ctx;
  const letter=invite.current, face=letter?.publicData, guest=letter && !letter.owner;
  const mode=letter?'friend':Object.hasOwn(modes,ctx.mode)?ctx.mode:'day';
  const live=mode==='live', choose=mode==='friend' && !letter;
  const person=id=>characters.find(c=>c.id===id);
  const copy=value=>JSON.parse(JSON.stringify(value));
  const validVote=v=>v===0 || v===1;
  const complete=v=>Array.isArray(v) && v.length===3 && v.every(x=>validVote(x) || x===-1);
  const validIds=ids=>Array.isArray(ids) && ids.length>0 && ids.length<=16 &&
    ids.every(id=>Number.isInteger(id) && story[id]) && new Set(ids).size===ids.length;
  if(letter && (!validIds(face?.questions) || face.questions.length!==3 || !person(face.hero) ||
      ![1,2,3].includes(face.edition ?? 1) || (letter.secret && !complete(letter.secret.votes)) ||
      (letter.reply && !complete(letter.reply.votes)) || (letter.response && !complete(letter.response.votes)))) {
    throw Object.assign(new Error('手记页码不完整，请朋友重新出题'),{status:400});
  }
  function safe(book) {
    if(!book || !validIds(book.ids) || !person(book.hero) || !Array.isArray(book.votes) ||
       book.votes.length>book.ids.length || !book.votes.every(v=>validVote(v)||v===-1) ||
       ![1,2,3].includes(book.edition ?? 1)) return false;
    const list=book.ids[0]===8?[8,9,10,11]:chapters[book.chapter ?? 0]?.ids;
    return list && list.every((id,i)=>book.ids[i]===id) && book.ids.slice(list.length).every(id=>id>=12 && id<=15)
      && (book.done?book.votes.length===book.ids.length:
        Number.isInteger(book.index) && book.index>=0 && book.index<book.ids.length && book.index<=book.votes.length);
  }
  const library=load('notebook',{});
  const records=Array.isArray(library.records)?library.records.filter(safe).slice(0,12):[];
  const lastDay=records.find(x=>x.done && x.ids.length>=12);
  const current=live?'live':'day';
  const key='visitor-'+letter?.id;
  const hero=person(params.get('with')) || person(library.day?.hero) || person(ctx.favorite) || person('nicenature') || characters[0];
  const prior=load(key,null);
  const make=(chapter=0,actor=hero.id)=>({
    uid:crypto.randomUUID(),edition:face?.edition ?? (letter?1:3),
    mirror:letter?false:Math.random()<.5,chapter,hero:face?.hero || actor,
    ids:face?.questions || (live?[8,9,10,11]:[...chapters[chapter].ids]),
    votes:[],index:0,hidden:[],done:false,
    reference:live && lastDay ? snapshot(lastDay):null
  });
  function snapshot(book) {
    const {ids,votes,hero,chapter,edition,uid}=book;
    return copy({ids,votes,hero,chapter,edition,uid,done:true});
  }
  const self=safe(library[current])?library[current]:null;
  let s=letter?(guest && prior?.hero===face.hero && prior.edition===(face.edition ?? 1) &&
    JSON.stringify(prior.ids)===JSON.stringify(face.questions) && Array.isArray(prior.votes) &&
    prior.votes.every(x=>validVote(x)||x===-1) && prior.index>=0 && prior.index<3?prior:make())
    :choose?copy(self?.done?self:lastDay || make()):self || make();
  let answer=letter?.response || letter?.reply;
  let originalBook=!letter && !choose && safe(library.before?.[current]) && library.before[current].uid===s.uid?library.before[current]:null;
  let selected=[], waiting=false, revealPrompt=false, receipt, focusRow, activeIndex=0;
  const get=(id,book=s)=>book.votes[book.ids.indexOf(id)];
  const textOf=book=>book.edition===3?story:book.edition===2?secondEdition:original;
  const row=id=>textOf(s)[id];
  const recall=(id,book=s)=>textOf(book)[id].actions[get(id,book)]?.[2];
  const label=book=>book.ids[0]===8?'演出前夜':profile(book.ids,book.votes).title;
  const chosen=()=>s.ids.filter(id=>validVote(get(id)));
  const student=()=>person(s.hero);
  const chapterName=book=>book.ids[0]===8?'演出前夜':chapters[book.chapter || 0].name;
  const btn=(key,label,kind='',attr='')=>`<button data-co="${key}" class="${kind}" ${attr}>${label}</button>`;
  const icon=(path)=>`<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${path}"/></svg>`;
  const next=icon('M3 12h17m-6-6 6 6-6 6');
  const tick=icon('M4 13l5 5L20 6');
  const pageIcon=icon('M5 3h14v18H5zM9 8h6M9 12h5M9 16h3');
  const primary=(key,label,attr='')=>btn(key,label,'co-primary',attr);
  const data=i=>`data-i="${i}"`;
  function persist() {
    if(letter) return guest && !answer?save(key,s):true;
    if(choose) return true;
    library.records=records;
    library[current]=s;
    library.before ??={};
    library.before[current]=originalBook;
    return save('notebook',library);
  }
  function finish() {
    s.at ||= Date.now();
    s.updated=Date.now();
    s.index=s.ids.length-1;
    s.done=true;
    originalBook=null;
    const n=records.findIndex(item=>item.uid===s.uid);
    if(n>=0) records.splice(n,1);
    records.unshift(copy(s));
    records.splice(12);
    receipt=persist();
  }
  function storyEcho(id) {
    if(letter || !(s.edition>=2)) return row(id).quote;
    const echo={
      1:[0,'明早要早起哦。','刚才那圈，您跟上了吗？'],
      3:[2,'还看得见手指的印子呢。','两条线原来差了半步。'],
      17:[5,'小厅里的脚步声真响。','刚才的和声，走廊里都能听见。'],
      19:[18,'要写那个风字吗？','把翅膀也画上去吧。'],
      22:[21,'从坡顶看海真漂亮。','相机里也进沙子了。'],
      25:[20,'这次换您开巴士吧。','画在车票上的手，您还记得吗？'],
      31:[29,'要拍到背后的浪花哦。','把终点线连起来吧。']
    }[id];
    return (echo && validVote(get(echo[0])) && echo[1+get(echo[0])]) || row(id).quote;
  }
  function scene(id,speech,prop=true) {
    const {time,scene}=row(id);
    const concert=id>=8 && id<=11;
    const page=prop && !letter && s.edition>=2;
    const slip=page && propsByScene[id];
    const note=page && (slip || props[id]);
    const vote=page?get(id):null;
    const last=!prop && s.done && !letter && s.edition>=2 && !choose?ending(s,get):null;
    const picked=validVote(vote) && !revealPrompt;
    const when=last?last[0]:time;
    const spoken=last?last[2]:picked?replies[id][vote]:speech;
    return `<section class="co-scene ${concert?'concert':''} ${last?'co-afterword':''}" data-place="${id}-${s.hero}-${!!prop}-${s.uniform}-${last?.[1] || ''}" data-reaction="${picked?vote:''}">
      ${concert?'':'<canvas aria-hidden="true"></canvas>'}
      <div class="co-time"><time>${when}</time>${last?id===0?'跑道边的长椅':id===31?'洗出的合影':'归途':scene}</div>
      <div class="co-actor"></div>
      ${note?btn('prop',pageIcon+`<span>${note[0]}${picked && slip?`<small>${slip[1+vote]}</small>`:id===20 && s.stamped?'<small>已盖章</small>':''}</span>`,'co-object'):''}
      <div class="co-speech"><b>${e(student().name)}</b><p aria-live="polite">${spoken}</p></div>
      ${prop && s.index===0 && !letter && !originalBook?btn('hero',icon('M3 8h17l-4-4M21 16H4l4 4')+'换搭档','co-swap'):''}
    </section>`;
  }
  function openProp(id) {
    const slip=propsByScene[id];
    const [name,neutral,source,a,b]=props[id] || [slip[0],row(id).text];
    const caption=s.edition>=2 && validVote(get(source))?[a,b][get(source)]:neutral;
    const privateNote=id===19 || id===30;
    const frames=['她的视线越过了左肩。','她的手臂停了一下。','身后的人追上了半步。','她又看向前方。'];
    const dlg=sheet(name,`<div class="co-insert co-prop"><p>${caption}</p>
      ${id===1?`<label>弯道分镜纸<input type="range" aria-label="查看分镜" min="9" max="12" value="12"></label><output>第12秒　${frames[3]}</output>`:''}
      ${slip && !privateNote && id!==20?`<div class="co-pick-slip">${slip.slice(1).map((label,i)=>btn('decide',label+(get(id)===i?tick:''),'',data(i)+' aria-pressed="'+(get(id)===i)+'"')).join('')}</div>`:''}
      ${privateNote?`<label>给未来的她，只有自己能看见<textarea maxlength="48" placeholder="那天想和她说……">${e(s.letter || '')}</textarea></label>`:''}
      <div class="club-actions"><button>${privateNote?'放进信封':id===20?s.stamped?'已盖章':'盖章':'收起'}</button></div></div>`);
    dlg.querySelectorAll('[data-co=decide]').forEach(b=>b.onclick=()=>{
      dlg.close();
      root.querySelector('[data-co=choose][data-i="'+b.dataset.i+'"]')?.click();
    });
    const tape=dlg.querySelector('input');
    if(tape) tape.oninput=()=>{dlg.querySelector('output').textContent='第'+tape.value+'秒　'+frames[tape.value-9];};
    dlg.querySelector('.club-actions button').onclick=()=>{
      if(privateNote) s.letter=dlg.querySelector('textarea').value;
      if(id===20) {s.stamped=true;render();}
      persist();
      dlg.close();
    };
  }
  function pageView() {
    const i=s.index, id=s.ids[i], r=row(id), v=s.votes[i], end=i===s.ids.length-1;
    const order=mirrored.includes(id)!==!!s.mirror?[1,0]:[0,1];
    const set=validVote(v) || v===-1;
    const reply=guest?'记下了，交卷后和朋友一起揭晓。':v<0?'这一页先留白。':r.actions[v]?.[1];
    const changes=originalBook && get(id,originalBook)!==v && consequences[id];
    const prompt=guest?'猜朋友的选择。'+r.text:r.text;
    const direction=guest?'朋友会选哪句？':originalBook?'改写这一幕':set && !revealPrompt?(v===-1?'这次跳过':'她的回应'):live?'演出前夜':s.chapter?'海边合宿':'你会怎么做？';
    const nextPlace=row(s.ids[i+1])?.scene;
    const advance=originalBook?'更新手记':end?guest?'确认回信':live?'看今晚的选择':'看测试结果':guest?'下一题':set?nextPlace:'下一幕';
    return `<article class="co-book"><div class="co-scene-wrap">${scene(id,storyEcho(id))}</div>
      <section class="co-desk">
        <div class="co-index"><span>${direction}</span>${s.ids.map((_,n)=>`<i class="${n===i?'active':s.votes[n]===-1?'blank':n<i?'marked':''}"></i>`).join('')}<b>${i+1} / ${s.ids.length}</b></div>
        <button class="co-prompt" data-co="read" ${set?'':'disabled'} aria-live="polite"><span>${set && !revealPrompt?reply+(changes?' '+changes:''):prompt}</span>${set?`<small>${revealPrompt?'看回应':'再看一遍'}</small>`:''}</button>
        <div class="co-acts">${order.map(j=>btn('choose',`<i>${v===j?tick:''}</i><span>${r.actions[j][0]}</span>`,'co-choice',`aria-pressed="${v===j}" ${data(j)}`)).join('')}</div>
        <footer class="co-tools">
          ${originalBook?btn('cancel-edit','取消'):i>0?btn('previous','上一页'):guest?'<span></span>':btn('history','手记夹')}
          ${btn('skip',guest?'拿不准':'跳过','','aria-pressed="'+(v===-1)+'"')}
          ${primary('continue',advance+next,set?'':'disabled')}
        </footer>
      </section></article>`;
  }
  function goodbye() {
    if(live) return '灯灭了，明天见。';
    if(s.chapter) return (['串灯亮起来了。','海水追到鞋尖啦。'][get(31)] || '合照洗出来了。')+
      (['毕业那天再一起念吧。','还记得瓶子里的数字吗？'][get(30)] || '明年再来吧。');
    return (['明早第一圈，你真的来了。','昨天那一圈，跑得真开心。'][get(0)] || '又在跑道边见面了。');
  }
  function evidence(book=s,visible=false) {
    const {values}=profile(book.ids,book.votes);
    const valid=book.ids.filter(id=>validVote(get(id,book)) && !(visible && book.hidden?.includes(id)));
    const contrast=valid.filter(id=>{
      const axis=values[story[id].axis];
      return axis.side!==null && axis.side!==get(id,book);
    });
    const closing=book.chapter?[31,30,29]:[16,19,18];
    const pool=[...new Set([book.pin,...closing.filter(id=>contrast.includes(id)),...contrast,...valid])].filter(id=>valid.includes(id));
    const id=pool[activeIndex%pool.length], axis=story[id]?.axis;
    const peers=valid.filter(x=>x!==id && story[x].axis===axis);
    const prefix=book.edition>=2?'你':'';
    const explain=x=>prefix+recall(x,book);
    const first=peers.find(x=>get(x,book)!==get(id,book)) ?? peers[0] ?? valid.find(x=>x!==id);
    if(id!=null && contrast.includes(id) && peers.length>=2 && book.edition>=2) {
      const keep=peers.filter(x=>get(x,book)!==get(id,book));
      if(keep.length>=2) {
        const general=[
          ['你习惯照原来的约定走','你总能在计划外找到机会'],
          ['你常把第一步留给她','你常先动手，给她一个开头'],
          ['你会先停下来看看她','你总在找大家合拍的那一刻'],
          ['你更想留住当时的感受','你更想留个下次能比的记号']
        ][axis][get(keep[0],book)];
        return {pool,contrast,id,text:general+'。你'+recall(keep[0],book)+'，也'+recall(keep[1],book)+'。这一次，你却'+recall(id,book)+'。'};
      }
    }
    const kind=first!=null && story[first].axis===axis && get(first,book)!==get(id,book);
    return {pool,contrast,id,text:id==null?'留白的地方，也可以等下次一起写。':
      (first!=null?explain(first)+'。'+(kind?'但在'+textOf(book)[id].scene+'，':''):'')+explain(id)+'。'};
  }
  function comparison() {
    const other=live?s.reference:records.find(book=>book.uid!==s.uid && book.chapter!==s.chapter &&
      book.ids.length>=12 && book.edition===s.edition);
    if(!other || !safe(other)) return [];
    const aligned=other.chapter?[21,25,23,22]:[0,1,2,3];
    return (live?[8,9,10,11]:s.chapter?[21,25,23,22]:[0,1,2,3]).flatMap((id,axis)=>{
      if(!validVote(get(id))) return [];
      const prev=recall(aligned[axis],other);
      const prior=profile(other.ids,other.votes).values[axis];
      const title=chapterName(other)+'，和'+person(other.hero).name+'一起时，';
      const start=prev?title+prev:prior.side!=null?title+'你更常'+axes[axis][1+prior.side]:'';
      return [{id,text:(start?start+'。':'')+row(id).scene+'，'+recall(id)+'。'}];
    });
  }
  function result() {
    const {title,code,tryNext}=profile(s.ids,s.votes);
    const end=s.edition>=2 && ending(s,get);
    const proof=evidence(), pairs=comparison();
    const timed=live?pairs.length:proof.pool.length;
    const open=s.ids.find(id=>get(id)===-1);
    const moment=live?pairs[activeIndex%pairs.length]:proof;
    const action=live?primary('day','回到训练日'+next):code===null && open!=null?
      primary('change','补写这一页'+next,data(open)):primary('chapter','去'+chapters[1-s.chapter].name+next);
    return `<article class="co-book co-report"><div class="co-scene-wrap">${scene(live?11:s.chapter?31:0,goodbye(),false)}</div>
      <section class="co-desk">
        <h2>${live?'灯灭前的四个决定':title}</h2>
        <div class="co-reading">
          ${end?`<p class="co-ending">${end[1]}</p>`:''}
          ${btn('change',moment?.text || '今晚留白，想好了再写。','co-proof',moment?.id!=null?data(moment.id):'disabled')}
          ${!live && code===null?`<p>${tryNext}</p>`:''}
          ${receipt===false?'<p role="status">本篇还没存到设备，请先保存图片。</p>':''}
        </div>
        <div class="co-review">${btn('why',live?'回顾四幕':'为什么是我？')}${timed>1?btn('more','换条线索'):''}
          ${!live?btn('print','保存手记'):''}</div>
        <div class="co-end-actions">${chosen().length && s.edition>=2?btn('whatif','如果当时…'):''}${action}</div>
      </section></article>`;
  }
  function alternate() {
    const main=live?11:s.chapter?31:0;
    const options=chosen().map(id=>{
      const other=copy(s);
      other.votes[other.ids.indexOf(id)]=1-get(id);
      const alt=profile(other.ids,other.votes).title;
      return {id,alt,changed:!live && label(s)!==alt};
    }).sort((a,b)=>Number(b.id===main)-Number(a.id===main)||Number(b.changed)-Number(a.changed));
    const dlg=panel('如果当时换个选法',`<div class="co-alternate"></div>
      <div class="club-actions"><button data-stay>保留原结局</button>${btn('adopt','改成这一版')}</div>`);
    dlg.querySelector('[data-stay]').onclick=()=>dlg.close();
    function compare(n) {
      const {id,alt,changed}=options[n], current=get(id), other=1-current;
      const r=row(id);
      const after=ending(s,x=>x===id?other:get(x));
      const delta=live || !changed?'':`<p class="co-shift">${label(s)} ${next} ${alt}</p>`;
      dlg.querySelector('.co-alternate').innerHTML=`
        <div class="co-flip"><button data-step="-1" aria-label="上一幕">${next}</button><b>${r.scene}</b><button data-step="1" aria-label="下一幕">${next}</button></div>
        <div class="co-before"><small>当时</small>${r.actions[current][0]}</div>
        <div class="co-after"><small>如果改选</small>${r.actions[other][0]}</div>
        <blockquote><b>${e(student().name)}</b>「${id===main && after?after[2]:replies[id][other]}」</blockquote>
        <p>${id===main && after?after[1]:r.actions[other][1]}</p>${delta}`;
      for(const b of dlg.querySelectorAll('[data-step]')) {
        b.disabled=options.length<2;
        b.onclick=()=>compare((n+Number(b.dataset.step)+options.length)%options.length);
      }
      dlg.querySelector('[data-co=adopt]').dataset.i=id;
    }
    compare(0);
  }
  function openLedger(focus) {
    const report=profile(s.ids,s.votes);
    function record(id) {
      const v=get(id);
      const title=validVote(v)?recall(id):'还空着';
      return `<details data-entry="${id}" ${focus===id?'open':''}>
        <summary>${row(id).scene}　${title}</summary><p>${row(id).text}</p>
        ${row(id).actions.map(([a],j)=>`<p class="${v===j?'co-chosen':''}">${a}</p>`).join('')}
        <div class="co-row">${btn('change','回到这一刻','',data(id))}
          ${validVote(v)?btn('pin',s.pin===id?'已选作纪念':'选作纪念','',data(id))+
            btn('hide',s.hidden.includes(id)?'放回图片':'不印这句','',data(id)):''}</div></details>`;
    }
    const content=report.values.map(({left,right,side},axis)=>{
      const ids=s.ids.filter(id=>story[id].axis===axis);
      const status=side===null?(left===right && left?'两边都有':'还没写够'):axes[axis][1+side];
      return `<section><h3>${axes[axis][0]}　${live?'':status}</h3>
        ${live?'':`<p>${axes[axis][1]} ${left}次，${axes[axis][2]} ${right}次</p>`}
        ${ids.map(record).join('')}
        ${!live && left===1 && right===1 && !ids.includes(12+axis)?btn('extra','换个情境再想想','',data(12+axis)):''}</section>`;
    }).join('');
    const other=comparison();
    const box=panel(chapterName(s),`<div class="co-ledger">
      ${!live && report.code!=null?`<h3>${report.title}</h3><p>${report.portrait}</p><p>${report.tryNext}</p>`:''}
      ${s.stamped?'<h3>海岸线车票　已盖章</h3>':''}
      ${s.letter?`<blockquote>留给未来的她<br>${e(s.letter)}</blockquote>`:''}${content}
      ${other.length?`<h3>换个地方，你会怎么选？</h3>${other.map(r=>`<p>${r.text}</p>`).join('')}`:''}
      <p>只记录这一篇的选择。留白不计票，至少两次且超过另一边才写下倾向。</p></div>`);
    if(focus!=null) box.querySelector('[open]')?.scrollIntoView({block:'nearest'});
  }
  function openLibrary() {
    const old=[legacy('day'),legacy('live'),legacy('history')].some(Boolean);
    panel('手记夹',`<div class="co-list">${records.map((item,i)=>btn('visit',`<b>${e(label(item))}</b><small>${chapterName(item)}　${e(person(item.hero).name)}　${new Date(item.at).toLocaleDateString('zh-CN')}</small>`,'',data(i))).join('') || '<p>写完第一篇，就会收在这里。</p>'}
      ${old?btn('recover','查看这台设备的旧手记'):''}</div>`);
  }
  function recover() {
    const archive=legacy('history');
    const list=[legacy('day'),legacy('live'),...Array.isArray(archive)?archive:[]].filter(safe);
    const box=sheet('设备旧稿',`<p>旧稿没有标注账号。确认是你的作品后，选择一篇另存。原稿仍留在这台设备上。</p>
      <div class="co-list">${list.map((item,i)=>btn('old',chapterName(item)+'　'+(item.done?'已完成':'未写完'),'',data(i))).join('') || '<p>没有可以恢复的完整页码。</p>'}</div>`);
    box.onclick=ev=>{
      const target=ev.target.closest('[data-co=old]');
      if(!target) return;
      const book=list[+target.dataset.i];
      const uid='old-'+(book.saved || book.at || book.ids[0]);
      visit({...book,uid,at:book.saved || book.at || Date.now(),hidden:book.hidden || [],edition:1,chapter:book.chapter || 0});
    };
  }
  function visit(book) {
    const place=book.ids[0]===8?'live':'day';
    if(!library[place]?.done && library[place]?.votes?.length && !confirm('打开这篇将替换本地尚未完成的篇章，继续吗？')) return;
    library[place]=copy(book);
    library.records=records;
    if(library.before) delete library.before[place];
    if(!save('notebook',library)) return;
    go('coach',place);
  }
  function panel(title,contents) {
    const box=sheet(title,contents);
    box.classList.add('co-panel');
    box.addEventListener('click',dispatch);
    return box;
  }
  function closePanel() {
    document.querySelector('dialog[open]:last-of-type')?.close();
  }
  function edit(id) {
    if(!s.done) return;
    closePanel();
    originalBook=copy(s);
    focusRow=id;
    if(!s.ids.includes(id)) s.ids.push(id);
    s.index=s.ids.indexOf(id);
    s.done=false;
    revealPrompt=true;
    render();
  }
  function cancel() {
    const id=focusRow ?? s.ids[s.index];
    s=originalBook;originalBook=null;
    render();openLedger(id);
  }
  function menu() {
    panel('篇目',`<div class="co-list">${mode==='day' && !originalBook?btn('chapter','去'+chapters[1-s.chapter].name):btn('day','回到训练日')}${btn('night','演出前夜')}
      ${btn('friend','朋友眼中的我')}${btn('history','手记夹')}
      ${!letter && !choose && !originalBook?btn('hero','换位搭档')+btn('again','重写本章'):''}
      ${!letter && s.done && !choose && !live?btn('poster','做本命海报'):''}</div>`);
  }
  function askView() {
    const list=chosen();
    const ready=s.done && list.length>=3;
    if(!ready) {
      const resume=self && !self.done && self.votes.length;
      return `<article class="co-book co-report"><div class="co-scene-wrap">${scene(1,'猜猜看，谁会先按下暂停？',false)}</div>
        <section class="co-desk">
          <h2>请朋友猜三次</h2>
          <div class="co-reading"><p>从你写完的训练日里挑三页，让朋友替你做选择。交卷时，再看看彼此猜反的是哪一刻。</p></div>
          <div class="co-review">${btn('history','手记夹')}<span>${resume?'写到第'+(self.index+1)+'页':s.done?'留白的页还可以补写':'先写下自己的选择'}</span></div>
          ${primary('day',(resume?'继续训练日':s.done?'补写手记':'从雨后的跑道开始')+next)}
        </section></article>`;
    }
    return `<article class="co-invite"><h2>请朋友猜三次</h2>
      <div class="co-list">${list.map(id=>btn('toggle',`${row(id).scene}<small>${recall(id)}</small>${selected.includes(id)?tick:''}`,'',data(id)+` aria-pressed="${selected.includes(id)}"`)).join('')}</div>
        <footer><span>已选${selected.length}页${selected.length<3?'，还差'+(3-selected.length)+'页':''}</span>${primary('preview','预看邀请',selected.length===3?'':'disabled')}</footer></article>`;
  }
  function openInvitation() {
    const r=row(selected[0]);
    panel('朋友会看到',`<div class="co-insert"><b>${e(student().name)}　${r.scene}</b>
      <p>猜猜朋友会怎么做。${r.text}</p>${r.actions.map(a=>`<p>${a[0]}</p>`).join('')}
      <small>只寄出${selected.map(id=>row(id).scene).join('、')}。交卷后才会揭晓原选项。字条和整篇手记留在本机。</small></div>
      <div class="club-actions">${btn('send','生成邀请链接')}</div>`);
  }
  function letterView() {
    const votes=letter.secret.votes, picks=answer?.votes;
    const order=face.questions.map((id,i)=>({id,i})).sort((a,b)=>rank(a.i)-rank(b.i));
    function rank(i) { return !picks || picks[i]===-1?2:Number(picks[i]===votes[i]); }
    const total=picks?.filter(validVote).length;
    const same=picks?.filter((v,i)=>v===votes[i]).length;
    const score=answer?total?`猜了${total}次，猜中${same}次${total<3?'，还有'+(3-total)+'页没猜':''}`:'三页都留给你说':'等朋友来猜';
    return `<article class="co-invite"><h2>${score}</h2><div class="co-list">
      ${answer?.message?`<blockquote>${e(answer.message)}</blockquote>`:''}
      ${order.map(({id,i})=>`<section><h3>${row(id).scene}</h3>
        ${answer?`<p>${guest?'你猜':'朋友猜'}　${row(id).actions[picks[i]]?.[0] || '拿不准'}</p>`:''}
        <p class="co-chosen">${guest?'朋友选':'你选'}　${row(id).actions[votes[i]][0]}</p></section>`).join('')}</div>
      <footer>${!guest?btn('resend','再邀请'):''}${primary('day',guest?'写自己的手记':'回到训练日')}</footer></article>`;
  }
  function render() {
    const keep=root.querySelector('.co-scene');
    const scroll=root.querySelector('.co-list')?.scrollTop || 0;
    const main=letter && (letter.owner || answer)?letterView():choose?askView():s.done?result():pageView();
    root.innerHTML=`<div class="co-wrap"><nav class="co-tabs">
      ${Object.entries(modes).map(([id,name])=>`<a href="?mode=${id}" ${mode===id?'aria-current="page"':''}>${name}</a>`).join('')}
      ${btn('menu',pageIcon+'篇目')}</nav>${main}</div>`;
    const list=root.querySelector('.co-list');
    if(list) list.scrollTop=scroll;
    const view=root.querySelector('.co-scene');
    if(view && view.dataset.place===keep?.dataset.place && keep.querySelector('.co-actor')?.hasChildNodes()) {
      // Keep the decoded portrait and the location, not stale dialogue.
      for(const selector of ['.co-actor','canvas']) {
        const layer=keep.querySelector(selector);
        if(layer) view.querySelector(selector)?.replaceWith(layer);
      }
    } else if(view) {
      const canvas=view.querySelector('canvas');
      if(canvas) { try { backdrop(canvas,Number(view.dataset.place.split('-')[0]),{done:s.done && !choose && !letter,photo:get(31),room:get(5),run:get(0)}); } catch {} }
      const actor=view.querySelector('.co-actor');
      const loading=standee(actor,student(),!s.done && !live);
      const book=view.closest('.co-book');
      if(book) {
        book.classList.add('co-setting');
        book.inert=true;
        loading.catch(()=>{actor.textContent=student().name;}).finally(()=>{
          if(!book.isConnected) return;
          book.inert=false;
          book.classList.remove('co-setting');
        });
      }
    }
    if(!s.done || originalBook) persist();

  }
  function print() {
    const box=panel('保存手记',`<div class="co-card"><canvas width="1440" height="1800"></canvas><p>正在装订…</p></div>
      <div class="club-actions">${btn('look','换装')}${btn('export','查看大图','','disabled')}</div>`);
    const canvas=box.querySelector('canvas'), report=profile(s.ids,s.votes);
    report.portrait=evidence(s,true).text;
    report.at=s.at;
    const actor=student();
    if(!actor.schoolHD || !actor.costumeHD) box.querySelector('[data-co=look]').hidden=true;
    printCard(canvas,actor,report,s.chapter,s.uniform===true).then(()=>{
      if(!box.open) return;
      box.querySelector('.co-card p').remove();
      box.querySelector('[data-co=export]').disabled=false;
    }).catch(()=>{
      if(!box.open) return;
      box.querySelector('.co-card p').innerHTML=btn('retry','插图加载失败，点此重绘');
    });
  }
  function sendReply() {
    const box=panel('交卷前',`<div class="co-insert"><label>给朋友留句话，可不填
      <textarea maxlength="140" placeholder="还记得那次散场以后……">${e(s.message || '')}</textarea></label>
      <small>交卷后答案就定下来了，只有出题人和你能看见这封回信。</small></div>
      <div class="club-actions">${btn('submit','交卷揭晓')}</div>`);
    const field=box.querySelector('textarea');
    field.oninput=event=>{if(!event.isComposing){s.message=field.value;persist();}};
  }
  async function act(button) {
    const k=button.dataset.co, i=Number(button.dataset.i);
    if(k==='prop') return openProp(s.ids[s.index]);
    if(k==='menu') return menu();
    if(k==='history') {closePanel();return openLibrary();}
    if(k==='visit') return visit(records[i]);
    if(k==='recover') return recover();
    if(k==='day' || k==='friend' || k==='night') return go('coach',k==='night'?'live':k);
    if(k==='why') return openLedger();
    if(k==='whatif') return alternate();
    if(k==='adopt') {
      if(!s.done || !chosen().includes(i)) return;
      closePanel();
      s.votes[s.ids.indexOf(i)]=1-get(i);
      s.pin=i;activeIndex=0;
      finish();render();return;
    }
    if(k==='change' || k==='extra') return edit(i);
    if(k==='cancel-edit') return cancel();
    if(k==='retry' || k==='look' || k==='print') {
      closePanel();
      if(k==='look') {s.uniform=!s.uniform;finish();}
      return print();
    }
    if(k==='export') return cardDialog(button.closest('dialog').querySelector('canvas'),sheet);
    if(k==='preview') return openInvitation();
    if(k==='resend') {
      const url=new URL(location.href);
      url.searchParams.delete('response');
      return ctx.share({title:'猜猜我会怎么选',url:url.href});
    }
    if(k==='send') {
      const title='你觉得我会先做什么？';
      const url=await invite.create({mode:'friend',title,publicData:{questions:selected,hero:s.hero,edition:s.edition || 1},
        secret:{votes:selected.map(id=>get(id))}});
      if(button.isConnected) {closePanel();await ctx.share({title,url,text:'三个训练场景，等你翻开我当时的答案。'});}
      return;
    }
    if(k==='poster') {
      closePanel();
      const allowed=chosen().filter(id=>!s.hidden.includes(id));
      return panel('把哪一句带到海报上？',`<div class="co-list">${allowed.map(id=>btn('transfer',recall(id),'',data(id))).join('')}${btn('transfer','只带搭档','',data(-1))}</div>`);
    }
    if(k==='transfer') return go('poster','solo',{left:s.hero,line:i===-1?'':recall(i)+'。'});
    if(k==='pin' || k==='hide') {
      if(k==='pin') {s.pin=i;activeIndex=0;}
      else s.hidden=s.hidden.includes(i)?s.hidden.filter(id=>id!==i):[...s.hidden,i];
      finish();render();closePanel();return openLedger(i);
    }
    if(k==='hero' || k==='chapter' || k==='again') {
      closePanel();
      if(!s.done && (s.index || s.votes.length) && !confirm('另写一篇会替换未完成的选择，继续吗？')) return;
      const nextHero=k==='hero'?await ctx.pick(s.hero,{title:'今天，陪谁一起训练？'}):student();
      if(!nextHero) return;
      s=make(k==='chapter'?1-s.chapter:s.chapter,nextHero.id);
      activeIndex=0;
    }
    if(k==='toggle') {
      if(selected.includes(i)) selected=selected.filter(id=>id!==i);
      else if(selected.length>=3) return toast('先取消一页，再换入新的一页');
      else selected.push(i);
    }
    if(k==='more') activeIndex++;
    revealPrompt=k==='read'?!revealPrompt:k==='previous';
    if(k==='choose' || k==='skip') s.votes[s.index]=k==='skip'?-1:i;
    if(k==='previous') s.index=Math.max(0,s.index-1);
    if(k==='continue') {
      if(originalBook) {
        const id=s.ids[s.index];
        finish();render();return openLedger(id);
      }
      if(s.index<s.ids.length-1) {
        s.index++;
        revealPrompt=true;
      }
      else if(guest) return sendReply();
      else finish();
    }
    if(k==='submit') {
      s.message=button.closest('dialog').querySelector('textarea').value;
      persist();
      const reply=await invite.reply({votes:s.votes,message:s.message});
      answer=reply.reply;
      save(key,null);
      button.closest('dialog')?.close();
    }
    render();
  }
  function dispatch(event) {
    const button=event.target.closest('[data-co]');
    if(!button || button.disabled || waiting) return;
    waiting=true;
    button.disabled=true;
    act(button).catch(error=>toast(error.message)).finally(()=>{
      waiting=false;
      if(button.isConnected) button.disabled=false;
    });
  }
  // Preserve the semantic vote at press time. A pointer cancel or slide off the paper restores the previous page state.
  let pressed;
  function release(cancel) {
    if(!pressed) return;
    const {votes,prompt}=pressed;
    pressed=null;
    if(cancel) {s.votes=votes;revealPrompt=prompt;render();}
  }
  root.addEventListener('pointerdown',event=>{
    const button=event.target.closest('[data-co=choose],[data-co=skip]');
    if(!button || waiting || pressed || !event.isPrimary || event.button!==0) return;
    pressed={id:event.pointerId,box:button.getBoundingClientRect(),votes:s.votes.slice(),prompt:revealPrompt};
    root.setPointerCapture(event.pointerId);
    dispatch(event);
  });
  root.addEventListener('pointerup',event=>{
    if(event.pointerId!==pressed?.id) return;
    const r=pressed.box;
    release(event.clientX<r.left || event.clientX>r.right || event.clientY<r.top || event.clientY>r.bottom);
  });
  for(const type of ['pointercancel','lostpointercapture']) root.addEventListener(type,event=>{
    if(event.pointerId===pressed?.id) release(true);
  });
  for(const type of ['blur','resize','pagehide']) addEventListener(type,()=>release(true));
  root.onclick=event=>{if(!pressed) dispatch(event);};
  ctx.back(()=>{
    if(pressed) {release(true);return true;}
    if(originalBook) {cancel();return true;}
    return false;
  });
  document.addEventListener('keydown',event=>{
    if(pressed || event.repeat || event.isComposing || event.metaKey || event.ctrlKey || event.altKey ||
      document.querySelector('dialog[open]') || event.target.closest('textarea,input,button,a')) return;
    const target=event.key==='Enter'?root.querySelector('[data-co=continue]'):
      ['1','2'].includes(event.key)?root.querySelectorAll('[data-co=choose]')[Number(event.key)-1]:null;
    if(target) {event.preventDefault();target.click();}
  });
  if(choose) selected=[...new Set([...evidence().contrast,...chosen()])].slice(0,3);
  render();
  if(!letter && self && !choose && person(params.get('with')) && params.get('with')!==s.hero) {
    const actor=person(params.get('with'));
    const box=sheet('已有手记',`<p>当前是和${e(student().name)}的手记。另写会替换未完成的篇章。</p><div class="club-actions"><button>和${e(actor.name)}另写</button></div>`);
    box.querySelector('.club-actions button').onclick=()=>{s=make(s.chapter,actor.id);originalBook=null;box.close();render();};
  }
}
