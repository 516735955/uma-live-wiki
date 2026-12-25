import { device } from '/src/battle/client/device.js';
import { artwork, heights, colors, paint } from './poster-art.js';

const modes = {solo:'单推封面',seats:'三席推单',duo:'双人接力'};
const labels = ['带我入坑的','让我留下的','最近才懂的'];
const themes = [labels,['想看她开场','想和她谢幕','想陪她坐末班车'],['第一场的主角','上次的惊喜','下一场的期待']];
const descriptions = ['那天的第一首歌，我到现在还会唱。','因为她，我有了下次还想去的现场。','慢一点，才看见她藏起来的勇气。'];
const layouts = {cover:'月刊封面',birthday:'生日应援',vinyl:'安利唱片',double:'昼夜双照'};
const palettes = {moon:'月夜蓝',sun:'山茶红',mint:'松针绿'};
const formats = {portrait:'竖版',square:'方图',phone:'锁屏'};
const soloLines = {double:'放学铃响到追光灯亮，我一直都在。',cover:'想让你看看她冲线以后，先看向哪里。',birthday:'生日快乐。新的一岁，也要为自己奔跑。',vinyl:'如果只听一首，我想把这一首放给你。'};
const paths = {
  solo:'M5 3h14v18H5zM8 6h8M8 17h8M8 10h4',
  duo:'M2 4h9v16H2zM13 4h9v16h-9zM5 15h3M16 15h3',
  seats:'M3 4h18v16H3zM3 9h18M3 15h18M9 4v16',
  folder:'M3 6h7l2 2h9v12H3zM3 6V4h7l2 2',
  person:'M16 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0M4 21a8 8 0 0 1 16 0',
  design:'M3 3h7v10H3zM14 3h7v5h-7zM3 17h7v4H3zM14 12h7v9h-7z',
  copy:'M4 7V4h16v3M12 4v16M8 20h8',
  send:'M21 3 3 10l8 3 3 8 7-18zm0 0L11 13',
  download:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  expand:'M4 9V4h5m6 0h5v5m0 6v5h-5M9 20H4v-5',
  arrow:'m9 5 7 7-7 7',
  undo:'m8 5-5 5 5 5M3 10h11a6 6 0 0 1 0 12',
  swap:'M4 8h16l-4-4M20 16H4l4 4',
  plus:'M12 4v16M4 12h16',
  reset:'M3 4v6h6m-6 0a9 9 0 1 1 2 8',
  close:'M5 5l14 14M5 19 19 5',
  crop:'M6 3v15h15M3 6h15v15',
  check:'M4 13l5 5L20 6'
};
const icon = key => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[key]}"/></svg>`;
const plain = (value, max=36) => typeof value==='string' ? value.replace(/\s+/g,' ').slice(0,max) : '';
const oneOf = (key,map,fallback) => typeof key==='string' && Object.hasOwn(map,key) ? key : fallback;
const clamp = (n,min,max,base) => Number.isFinite(n) ? Math.min(max,Math.max(n,min)) : base;
const fit = c => ({x:clamp(c?.x,-.36,.36,0),y:clamp(c?.y,-.4,.3,0),zoom:clamp(c?.zoom,.54,2.3,1)});
const date = new Date().toLocaleDateString('sv-SE');
const copy = value => JSON.parse(JSON.stringify(value));

export default function mount(ctx) {
  const {root,params,invite,save,load,esc,toast,characters,songs} = ctx;
  const people = new Map(characters.map(c=>[c.id,c]));
  const existing = (...ids)=>ids.find(id=>people.has(id)) || '';
  const letter = invite.current;
  const mode = oneOf(ctx.mode,modes,'solo');
  const count = {solo:1,seats:3,duo:2}[mode];
  const key = 'paper-'+mode;
  const controls = {person:'主角',design:'版式',copy:'文字'};
  let selected=0, panel=mode==='solo'?'design':'person', pending=false, ready=false;
  let reply = letter?.response || letter?.reply, comparison=false;
  const undo=[];
  const editing = ()=>!letter || (!letter.owner && !reply && mode!=='solo');
  const canChange = i=>editing() && !(letter && mode==='duo' && i===0);
  const singles = id=>songs.filter(song=>song.cast?.includes(id));
  const localKey=letter ? key+'-'+letter.id : key;

  function normalize(raw) {
    const slots=Array.from({length:count},(_,i)=>{
      const a=raw?.slots?.[i];
      return {id:existing(a?.id),line:plain(a?.line,mode==='solo'?64:36),
        label:plain(a?.label,12)||labels[i],uniform:a?.uniform===true,full:a?.uniform===true&&a?.full===true,
        date:/^\d{4}-\d{2}-\d{2}$/.test(a?.date)?a.date:date,
        crops:Object.fromEntries(Object.keys(formats).map(k=>[k,fit(a?.crops?.[k])]))};
    });
    return {slots,template:oneOf(raw?.template,layouts,'cover'),format:oneOf(raw?.format,formats,'portrait'),
      color:oneOf(raw?.color,palettes,'moon'),sign:plain(raw?.sign,16),
      songId:singles(slots[0].id).find(song=>song.id===raw?.songId)?.id||''};
  }
  function start() {
    const saved=load(key,null);
    const first=existing(params.get('left'),ctx.favorite,'riceshower',characters[0].id);
    const cup=mode==='seats'&&params.get('theme')==='cup';
    const defaults=cup?[first,existing(params.get('middle'),'silencesuzuka'),existing(params.get('right'),'specialweek')]:mode==='seats'?['specialweek','silencesuzuka',first]:[first,existing(params.get('right'),'tokaiteio')];
    const preset=defaults.map((id,i)=>({id,label:cup?['第一票','第二票','第三票'][i]:undefined,line:cup?['第一眼就想把这一票给你。','想再看一遍你站上舞台的样子。','安可的时候，请再回来一次吧。'][i]:mode==='seats'?descriptions[i]:mode==='duo'?(i?'开头归你，最后一句我们一起唱。':'最后一首，想听她先唱。'):soloLines.cover}));
    const base=normalize(saved && !params.has('left') ? saved : {slots:preset,template:params.get('template')});
    if (params.has('line')) base.slots[0].line=plain(params.get('line'),mode==='solo'?64:36);
    if (mode==='solo' && !base.slots[0].id) base.slots[0].id=first;
    if (!letter) return base;
    const face=normalize(letter.publicData);
    const edited=normalize(load(localKey,null));
    if (mode==='solo') {
      if (!face.slots[0].id) throw new Error('角色已不在本期名册');
      return face;
    }
    if (mode==='duo') {
      selected=1;
      if (!face.slots[0].id) throw new Error('无法找到领唱者');
      face.slots[1]=reply ? normalize({slots:[null,reply?.slot]}).slots[1] : edited.slots[1];
      if (!reply && !letter.owner) face.slots[1].id=existing(face.slots[1].id,params.get('right'));
      return face;
    }
    if (letter.owner || comparison) return normalize(letter.secret);
    if (reply) return normalize(reply);
    edited.slots.forEach((a,i)=>{a.label=face.slots[i].label;});
    return edited;
  }
  let s=start();
  function record() {
    if (!editing()) return;
    const state=JSON.stringify(s);
    if (undo.at(-1)!==state) undo.push(state);
    if (undo.length>30) undo.shift();
    const btn=root.querySelector('[data-do=undo]');
    if (btn) btn.disabled=false;
  }
  function persist() {
    if (!editing()) return;
    save(localKey,s);
    if (!letter && location.search.includes('left=')) history.replaceState(history.state,'','?mode='+mode);
  }
  const active=()=>s.slots[selected];
  const crop=()=>active().crops[s.format];
  const byId=id=>people.get(id);
  const filled=()=>s.slots.filter(a=>a.id);
  const q=selector=>root.querySelector(selector);
  const utility=(action,title,art,extra='')=>`<button data-do="${action}" ${extra} title="${title}" aria-label="${title}">${icon(art)}<span>${title}</span></button>`;
  root.innerHTML=`<section class="poster-studio">
    ${letter ? `<div class="ps-letter"><strong>${esc(letter.title)}</strong>${editing()?`<button data-do="new">自己做一张 ${icon('arrow')}</button>`:''}</div>`:
    `<nav class="ps-nav" aria-label="海报类型">${Object.entries(modes).map(([id,name])=>`<a href="?mode=${id}" ${id===mode?'aria-current="page"':''}>${icon(id)}${name}</a>`).join('')}</nav>`}

    <figure class="ps-proof">
      <div class="ps-stage"><canvas aria-label="海报预览" role="img" width="1440" height="1800"></canvas><div class="ps-drying" role="status">正在排印…</div></div>
      <figcaption>${utility('undo','撤销','undo')}${letter?'':utility('archive','作品夹','folder')}${utility('preview','大图','expand','data-output')}</figcaption>
    </figure>
    <div class="ps-tools"></div>
  </section>`;
  const canvas=q('canvas'), stage=q('.ps-stage'), tools=q('.ps-tools');
  let revision=0, currentArt=null, frame;
  const font=document.fonts.load('800 36px "Encore Display"').catch(()=>{});
  async function portraits(data) {
    return Promise.all(data.slots.map(async a=>{
      const person=byId(a.id);
      if(mode!=='solo')return artwork(person,a.uniform,a.full);
      const [image,other]=await Promise.all([artwork(person,a.uniform,a.full),artwork(person,!a.uniform)]);
      return image && {...image,other};
    }));
  }
  function pack(data,art) {
    const song=singles(data.slots[0].id).find(x=>x.id===data.songId);
    return {...data,mode,song,slots:data.slots.map((a,i)=>({...a,image:art[i],other:art[i]?.other,character:byId(a.id),crop:a.crops[data.format]}))};
  }
  function templateColor(template) {
    return template==='birthday' && s.template!=='birthday' && s.color==='moon' ? 'sun' : s.color;
  }
  function draw() {
    if (!currentArt) return;
    const sheet=pack(s,currentArt);
    paint(canvas,sheet);
    tools.querySelectorAll('[data-style-preview]').forEach(preview=>{
      const template=preview.dataset.stylePreview;
      const a=sheet.slots[0];
      const autoLine=Object.values(soloLines).includes(a.line);
      paint(preview,{...sheet,format:'portrait',template,
        color:templateColor(template),song:sheet.song||singles(a.id)[0],
        slots:[{...a,line:autoLine?soloLines[template]:a.line,crop:a.crops.portrait}]},.4);
    });
    canvas.setAttribute('aria-label',modes[mode]+' · '+(filled().length?filled().map(a=>byId(a.id).name+' '+a.line).join('　'):'请选择下方的一席'));
  }
  function redraw() {
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(draw);
  }
  function syncButtons() {
    root.querySelectorAll('[data-output]').forEach(el=>el.disabled=!ready || pending || !filled().length);
    const send=q('[data-do=respond]');
    if (send) send.disabled=pending || !ready || (mode==='duo' ? !s.slots[1].id || !s.slots[1].line.trim() : !filled().length);
    const bar=q('figcaption');
    bar.querySelector('[data-do=undo]').hidden=!editing();
    bar.querySelector('[data-do=undo]').disabled=!undo.length;
  }
  async function refresh() {
    const token=++revision;
    ready=false;
    currentArt=null;
    stage.style.setProperty('--ps-ratio',720/heights[s.format]);
    if (!stage.classList.contains('has-art')) stage.classList.add('is-drying');
    canvas.classList.toggle('is-fixed',!editing());
    stage.setAttribute('aria-busy','true');
    syncButtons();
    const pics=await portraits(s);
    await font;
    if (revision!==token) return;
    currentArt=pics;
    draw();
    stage.classList.remove('is-drying');
    stage.classList.add('has-art');
    stage.setAttribute('aria-busy','false');
    ready=true;
    syncButtons();
    if (pics.some((img,i)=>!img && s.slots[i].id)) toast('角色图片暂未加载，已切换为字标版。');
    else if (pics.some((img,i)=>img?.school && !s.slots[i].uniform && (byId(s.slots[i].id)?.costume || byId(s.slots[i].id)?.costumeHD))) toast('胜负服加载失败，已换校园装');
  }

  function avatars() {
    if (mode==='solo') return '';
    return `<div class="ps-roles">${s.slots.map((a,i)=>{
      const c=byId(a.id);
      const label=mode==='duo' ? (i?'接唱':'领唱') : a.label;
      return `<button data-slot="${i}" aria-pressed="${selected===i}" ${!canChange(i)?'disabled':''}>${c?`<img src="${esc(c.avatar)}" alt="">`:icon('plus')}<span>${esc(label)}</span></button>`;
    }).join('')}</div>`;
  }

  function range() {
    return `<div class="ps-zoom"><label for="ps-zoom">${icon('crop')}取景</label><input id="ps-zoom" type="range" min="54" max="230" value="${Math.round(crop().zoom*100)}"><button data-do="reset">${icon('reset')}复位</button></div>`;
  }
  function picker() {
    const a=active(), c=byId(a.id);
    return `<button class="ps-person" data-do="pick">${c ? `<img src="${esc(c.avatar)}" alt=""><strong>${esc(c.name)}</strong>更换`:`${icon('plus')} 选择${mode==='duo'?'接唱的人':esc(a.label)}`}${icon('arrow')}</button>`;
  }
  function person() {
    const a=active(), c=byId(a.id);
    const costume=c?.costume||c?.costumeHD;
    const look=a.full && c?.schoolHD && c.art?.includes('/illustrations/')?2:a.uniform||!costume?1:0;
    const looks=['胜负服','校服'];
    if(c?.schoolHD && c.art?.includes('/illustrations/'))looks.push('全身');
    const alternate=mode==='seats' || (mode==='duo' && !letter);
    return `${mode==='solo'?'':picker()}
      ${c ? `<div class="ps-look"><span>服装</span>${looks.map((name,i)=>`<button data-uniform="${i}" aria-pressed="${look===i}" ${!i&&!costume?'disabled':''}>${name}</button>`).join('')}</div>
      ${range()}`:''}
      ${alternate ? `<div class="ps-move">${mode==='seats'?`<button data-do="swap">${icon('swap')} 调换席位</button>`:`<button data-do="swap">${icon('swap')} 交换领唱</button>`}
        ${(mode==='seats'||selected===1)&&c?`<button data-do="clear">清空此位</button>`:''}</div>`:''}
      ${mode==='duo' && letter && c?textInput():''}`;
  }

  function design() {
    const tracks=singles(active().id);
    const switcher=(name,set,value)=>`<div class="ps-switch ps-${name}">${Object.entries(set).map(([id,label])=>`<button data-${name}="${id}" aria-pressed="${value===id}">${name==='color'?`<i style="--tone:${colors[id][1]}"></i>`:name==='format'?'<i></i>':''}${label}</button>`).join('')}</div>`;
    return `${mode==='solo' ? `<div class="ps-templates">${Object.entries(layouts).map(([id,title])=>`<button data-template="${id}" aria-pressed="${s.template===id}"><canvas data-style-preview="${id}" aria-hidden="true"></canvas>${title}</button>`).join('')}</div>`:''}
      ${mode==='solo' && s.template==='vinyl' ? `<button class="ps-track" data-do="track" ${tracks.length?'':'disabled'}>${esc(tracks.length ? songs.find(x=>x.id===s.songId)?.name || '选一首她唱过的歌' : '将附上她的角色档案')}${icon('arrow')}</button>`:''}
      ${switcher('color',palettes,s.color)}
      ${switcher('format',formats,s.format)}
      ${mode==='seats'&&!letter?switcher('theme',{0:'入坑',1:'安可',2:'现场'},String(themes.findIndex(set=>set.every((v,i)=>s.slots[i].label===v)))):''}`;
  }
  function textInput() {
    const a=active();
    const limit=mode==='solo'?64:36;
    return `<label class="ps-counter" for="ps-line">${mode==='duo' ? selected===1?'你来接下一句':'第一句' : '寄语'}<output>${a.line.length} / ${limit}</output></label>
       <textarea id="ps-line" data-field="line" maxlength="${limit}" rows="2" placeholder="这一刻，你想说什么？">${esc(a.line)}</textarea>`;
  }
  function lettering() {
    const a=active();
    return `${mode==='seats' && !letter ? `<label for="ps-label">席签</label><input id="ps-label" data-field="label" maxlength="12" value="${esc(a.label)}">` : ''}
      ${textInput()}
      ${mode==='solo' ? `<div class="ps-starters">${['初见','推荐','寄语'].map((n,i)=>`<button data-starter="${i}">${n}</button>`).join('')}</div>` : ''}
      ${mode==='duo' && s.slots[0].id===s.slots[1].id?`<label for="ps-date">遇见她的日子</label><input id="ps-date" data-field="date" type="date" value="${esc(a.date)}">`:''}
      ${!letter || mode==='seats'?`<label for="ps-sign">署名（可选）</label><input id="ps-sign" data-field="sign" maxlength="16" value="${esc(s.sign)}" placeholder="你的名字">`:''}`;
  }
  function panelHTML() {
    if (!editing()) {
      const b=filled()[0];
      const song=s.template==='vinyl' && songs.find(x=>x.id===s.songId);
      const inviteLabel=mode==='duo' && !reply ? '还差朋友的一句' : mode==='seats' && reply ? '我们的两份推单' : modes[mode];
      const activeRole=!comparison;
      let memory='';
      if (mode==='seats' && reply) {
        const yours=normalize(letter.owner?letter.secret:reply).slots;
        const theirs=normalize(letter.owner?reply:letter.secret).slots;
        const shared=yours.find(a=>a.id && theirs.some(b=>a.id===b.id));
        const other=shared && theirs.find(b=>shared.id===b.id);
        if (shared) memory=shared.label===other.label
          ? '你们都把'+byId(shared.id).name+'写在了「'+shared.label+'」。'
          : '都选了'+byId(shared.id).name+'。你写的是「'+shared.label+'」，朋友写的是「'+other.label+'」。';
      }
      return `<div class="ps-final"><h2>${inviteLabel}</h2>
        ${mode==='seats' && reply ? `<div class="ps-switch"><button data-compare="self" aria-pressed="${activeRole}">我的</button><button data-compare="friend" aria-pressed="${!activeRole}">朋友的</button></div>`:''}
        ${memory?`<p class="ps-memory">${esc(memory)}</p>`:''}
        ${filled().map(a=>`<div class="ps-read"><img src="${esc(byId(a.id).avatar)}" alt=""><div><strong>${esc(byId(a.id).name)}</strong><p>${esc(a.line)}</p></div></div>`).join('')}
        ${mode==='solo'?`<a class="ps-track" href="${song?'/zh-Hans/music/songs/'+encodeURIComponent(song.id):'/zh-Hans/database/characters/'+encodeURIComponent(b.id)}">${song?'听听《'+esc(song.name)+'》':'去看她的档案'}${icon('arrow')}</a>`:''}
        ${mode==='duo' ? `<button class="ps-track" data-do="single">只保存我这一联${icon('download')}</button>`:''}
      </div>`;
    }
    const locked=mode==='duo' && letter;
    const available=Object.entries(controls).filter(([id])=>!(locked && id==='design'));
    return `${mode==='solo'?picker():avatars()}<nav class="ps-tabs" aria-label="编辑海报">${available.map(([id,label])=>`<button data-panel="${id}" aria-pressed="${panel===id}">${icon(id)}${label}</button>`).join('')}</nav>
      <section class="ps-fields">${panel==='person'?person():panel==='design'?design():lettering()}</section>`;
  }
  function footer() {
    const main=mode==='solo'?'分享':mode==='seats'?'邀好友填席':'邀请接唱';
    let action;
    if (!editing()) action=`<button data-do="new">用同款</button>`;
    else if (letter) action=`<button data-do="respond">${icon('send')}${mode==='duo'?'送回合图':'交给朋友'}</button>`;
    else action=`<button data-do="share" data-output>${icon('send')}${main}</button>`;
    const prompt=letter ? (editing() ? '仅可提交一次，只有你们两人可见。' : '') :
      {solo:'',duo:'只分享左联，右联留给朋友。',seats:'先分享席签，朋友填好后再交换推单。'}[mode];
    return `<div class="ps-publish"><div><button data-do="export" data-output>${icon('download')}保存</button>${action}</div>${prompt?`<p>${prompt}</p>`:''}</div>`;
  }
  function render(reload=true) {
    tools.dataset.active=panel;
    tools.innerHTML='<div class="ps-editor">'+panelHTML()+'</div>'+footer();
    if (reload) refresh();
    else { syncButtons(); if (panel==='design') redraw(); }
  }

  function dialog(title,body) {
    const dlg=document.createElement('dialog');
    dlg.className='ps-modal';
    dlg.innerHTML=`<header><strong>${title}</strong><button aria-label="关闭">${icon('close')}</button></header>${body}`;
    q('.poster-studio').append(dlg);
    dlg.querySelector('button').onclick=()=>dlg.close();
    dlg.addEventListener('close',()=>dlg.remove(),{once:true});
    dlg.showModal();
    return dlg;
  }
  function swap(to) {
    if (!canChange(selected)) return;
    const move=idsOnly=>{
      record();
      if (idsOnly) {
        const a=active(), b=s.slots[to];
        for (const k of ['id','uniform','full','crops']) [a[k],b[k]]=[b[k],a[k]];
      } else {
        [s.slots[selected],s.slots[to]]=[s.slots[to],s.slots[selected]];
      }
      selected=to;
      persist(); render();
    };
    if (mode==='duo') {
      if (!s.slots[1].id) return toast('先选好两位主角');
      to=1-selected;
      move(false);
      return;
    }
    const options=s.slots.map((a,i)=>i===selected?'':`<button data-index="${i}">${esc(a.label)}</button>`).join('');
    const d=dialog('和哪一席交换？',`<div class="ps-switch">${options}</div>
      <div class="ps-pair"><button data-move="all">交换整张故事卡</button>
      <button data-move="id">只换角色</button></div>`);
    const set=index=>{
      to=index;
      d.querySelectorAll('[data-index]').forEach(btn=>btn.setAttribute('aria-pressed',Number(btn.dataset.index)===index));
    };
    set(to ?? (selected+1)%3);
    d.onclick=e=>{
      const b=e.target.closest('button');
      if (b?.dataset.index) set(Number(b.dataset.index));
      else if(b?.dataset.move) { d.close(); move(b.dataset.move==='id'); }
    };
  }
  async function selectPerson() {
    const a=active();
    const c=await ctx.pick(a.id,{title:mode==='seats'?a.label:'选择主角'});
    if (!c) return;
    record();
    a.id=c.id;
    if(!c.schoolHD || !c.art?.includes('/illustrations/')) a.full=false;
    a.crops=normalize(null).slots[0].crops;
    if (mode==='solo') s.songId=singles(a.id)[0]?.id || '';
    persist(); render();
  }
  async function send() {
    if (letter) {
      const result=await invite.reply(mode==='seats'?s:{slot:s.slots[1]});
      reply=result.reply;
      letter.secret=result.secret;
      save(localKey,null);
      s=start();
      q('.ps-letter [data-do=new]')?.remove();
      toast('送到了，在「回信」里能再次打开。');
      render();
      window.scrollTo({top:0,behavior:'instant'});
      return;
    }
    const title=mode==='solo'?byId(active().id).name+'的本命海报':mode==='duo'?'给你留了半个舞台':'这三席你会怎么填？';
    let publicData={...s,songId:s.template==='vinyl'?s.songId:''}, secret;
    if (mode==='duo') {
      if (!s.slots[0].id) return toast('先选出领唱的人');
      publicData={color:s.color,format:s.format,sign:s.sign,slots:s.slots.slice(0,1)};
    } else if (mode==='seats') {
      publicData={slots:s.slots.map(a=>({label:a.label}))};
      secret=s;
    }
    const url=await invite.create({mode,title,publicData,secret});
    const text={solo:'给你看看我的本命封面。',duo:'你想让谁接下一句？',seats:'可以只选一席，选完再交换推单。'}[mode];
    await ctx.share({title,text:title+' · '+text,url});
  }
  async function output(single=false,preview=false) {
    if (!ready || !filled().length) return;
    draw();
    const snapshot={mode,s:copy(s),date};
    let source=canvas;
    if (single || (mode==='duo' && !s.slots[1].id && !preview)) {
      const index=letter && !letter.owner ? 1:0;
      const a=s.slots[index];
      if (!a.id) return toast('先选择一位角色');
      source=document.createElement('canvas');
      const sheet=pack(s,currentArt);
      paint(source,{...sheet,mode:'solo',sign:index?'':s.sign,template:'cover',slots:[sheet.slots[index]]});
    }
    const blob=await new Promise(resolve=>source.toBlob(resolve,'image/png'));
    if (!blob) throw new Error('图片生成失败，请再试一次');
    const link=URL.createObjectURL(blob);
    const name=filled().map(a=>byId(a.id).name).join('·')+'-'+modes[mode]+'.png';
    const download=async()=>{
      if (!letter) {
        const records=load('keepsakes',[]);
        const rest=records.filter(x=>x.mode!==mode || JSON.stringify(x.s)!==JSON.stringify(snapshot.s));
        save('keepsakes',[snapshot,...rest].slice(0,12));
      }
      if (device.android) return device.poster(link,'save');
      const a=document.createElement('a');
      a.download=name; a.href=link;
      document.body.append(a); a.click(); a.remove();
    };
    if (preview || (!device.android && /iPhone|iPad/.test(navigator.userAgent))) {
      const file=new File([blob],name,{type:'image/png'});
      const shareable=(!letter || mode==='solo' || single) && (device.android || navigator.canShare?.({files:[file]}));
      const d=dialog('海报大图',`<img src="${link}" alt="海报成图">
        <p>PNG · ${source.width} × ${source.height} 像素</p>
        <div class="ps-pair"><button data-save>保存 PNG</button>${shareable?'<button data-share>分享图片</button>':''}</div>`);
      d.classList.add('ps-lightbox');
      d.querySelector('[data-save]').onclick=download;
      const share=d.querySelector('[data-share]');
      if (share) share.onclick=async()=>{
        try {
          if (device.android) await device.poster(link,'share');
          else await navigator.share({files:[file],title:name});
        } catch (e) { if (e.name!=='AbortError') toast('请先保存，再从相册分享'); }
      };
      d.onclose=()=>URL.revokeObjectURL(link);
    } else {
      try { await download(); }
      finally { setTimeout(()=>URL.revokeObjectURL(link),20000); }
    }
  }

  function reuse() {
    const base=normalize({template:s.template,format:s.format,color:s.color});
    const ids=[existing(ctx.favorite,'riceshower',characters[0]?.id),'tokaiteio','specialweek'];
    base.slots.forEach((a,i)=>{
      a.id=existing(ids[i]);
      a.line=mode==='solo'?soloLines[s.template]:'';
      a.label=s.slots[i].label;
    });
    save(key,base);
    ctx.go('poster',mode);
  }
  function archive() {
    const records=load('keepsakes',[]);
    const works=records.filter(item=>item.mode===mode && item.s.slots.some(a=>byId(a.id)));
    if (!works.length) {
      dialog(modes[mode]+' · 作品夹','<p>保存图片后，可以在这里对照最近写下的两份心意。</p>');
      return;
    }
    const versions=[...works,{s,date:'当前草稿'}];
    const different=works.findIndex(work=>JSON.stringify(work.s)!==JSON.stringify(s));
    const d=dialog(modes[mode]+' · 作品夹',`<section class="ps-columns">${[Math.max(0,different),works.length].map((index,col)=>
      `<figure><select aria-label="第${col+1}张作品">${versions.map((work,i)=>{
        const a=work.s.slots.find(a=>byId(a.id));
        const title=work.date+' · '+(byId(a?.id)?.name || '未选人');
        return `<option value="${i}" ${index===i?'selected':''}>${esc(title)}</option>`;
      }).join('')}</select><canvas aria-hidden="true"></canvas><p></p><div class="ps-pair"><button data-delete>移除</button><button data-open>继续编辑</button></div></figure>`).join('')}</section>`);
    d.classList.add('ps-comparison');
    for(const box of d.querySelectorAll('figure')) {
      const selector=box.querySelector('select');
      const remove=box.querySelector('[data-delete]');
      const open=box.querySelector('[data-open]');
      const sample=box.querySelector('canvas');
      const quote=box.querySelector('p');
      const preview=async()=>{
        const item=versions[+selector.value];
        const state=normalize(item.s);
        const a=state.slots.find(a=>a.id);
        open.hidden=remove.hidden=item===versions.at(-1);
        sample.hidden=true;
        if (!a) { quote.textContent='还没有选择主角'; return; }
        quote.textContent='排印中…';
        const art=await portraits(state);
        if (versions[+selector.value]!==item || !d.open) return;
        paint(sample,pack(state,art),1);
        sample.hidden=false;
        quote.textContent=a.line || a.label;
      };
      selector.onchange=preview;
      open.onclick=()=>{
        d.close(); record();
        s=normalize(versions[+selector.value].s);
        selected=0;
        persist(); render();
      };
      remove.onclick=()=>{
        if (!confirm('从作品夹移除这张海报？已保存的图片不会受影响。')) return;
        save('keepsakes',records.filter(item=>item!==versions[+selector.value]));
        d.close(); archive();
      };
      preview();
    }
  }
  async function click(event) {
    const b=event.target.closest('button');
    if (!b || b.closest('dialog') || b.disabled || pending) return;
    const data=b.dataset, action=data.do;
    if (action==='preview') return output(false,true);
    if (action==='export' || action==='single') return output(action==='single');
    if (action==='new') return reuse();
    if (data.compare) {
      comparison=data.compare==='friend';
      s=letter.owner ? normalize(comparison ? reply : letter.secret) : normalize(comparison ? letter.secret : reply);
      return render();
    }
    if (!editing()) return;
    if (action==='archive') return archive();
    if (action==='respond' || action==='share') {
      pending=true; syncButtons();
      try { await send(); }
      finally { pending=false; syncButtons(); }
      return;
    }
    if (data.slot) {
      selected=+data.slot;
      if (!active().id) { render(false); return selectPerson(); }
      return render(false);
    }
    if (data.panel) {
      panel=data.panel;
      render(false);
      q('.ps-tabs [aria-pressed=true]').focus({preventScroll:true});
      return;
    }
    if (action==='pick') return selectPerson();
    if (action==='swap') return swap();
    if (action==='track') {
      const song=await ctx.pickSong(s.songId,{filter:x=>x.cast.includes(active().id),title:'挑一首推荐曲'});
      if (!song) return;
      record(); s.songId=song.id;
    } else if (action==='undo') {
      if (!undo.length) return;
      s=JSON.parse(undo.pop());
    } else if (action==='reset') {
      record(); active().crops[s.format]=fit();
    } else if (action==='clear') {
      record(); active().id=''; active().line='';
    } else if (data.starter) {
      record(); active().line=['我第一次记住她，是因为','只听一首的话，我想推荐','今天想对她说，'][+data.starter];
      persist(); render(false); redraw();
      q('#ps-line').focus();
      return;
    } else if (data.uniform) {
      record(); active().uniform=!!Number(data.uniform);active().full=data.uniform==='2';
      active().crops=normalize(null).slots[0].crops;
    } else if (data.theme) {
      record();
      s.slots.forEach((a,i)=>{a.label=themes[data.theme][i];});
    } else if (data.template || data.format || data.color) {
      record();
      if (data.template) {
        if (Object.values(soloLines).includes(active().line)) active().line=soloLines[data.template];
        s.color=templateColor(data.template);
        s.template=data.template;
        if (s.template==='vinyl' && !s.songId) s.songId=singles(active().id)[0]?.id || '';
      }
      if (data.format) s.format=data.format;
      if (data.color) s.color=data.color;
    } else return;
    persist(); render();
  }
  root.onclick=event=>click(event).catch(e=>toast(e.message));
  tools.onfocusin=e=>{
    if (e.target.matches('input,textarea')) record();
  };
  tools.oninput=e=>{
    const el=e.target, field=el.dataset.field;
    if (el.id==='ps-zoom') crop().zoom=+el.value/100;
    else if (field==='sign') s.sign=plain(el.value,16);
    else if (field) {
      active()[field]=plain(el.value,el.maxLength>0?el.maxLength:36);
      if (field==='line') q('output').textContent=el.value.length+' / '+el.maxLength;
    }
    persist(); syncButtons(); redraw();
  };
  tools.onkeydown=e=>{
    if (e.key==='Escape' && e.target.matches('input,textarea')) e.target.blur();
  };

  const fingers=new Map();
  let drag, selectedBefore, pressedSlot, dragStart;
  const distance=()=>{
    const [p1,p2]=fingers.values();
    return p2?Math.hypot(p1.x-p2.x,p1.y-p2.y):0;
  };
  function indexAt(x,y) {
    if (mode==='duo') return x<.5?0:1;
    if (mode==='solo') return 0;
    const H=heights[s.format], top=H===1280?284:110;
    const visible=filled();
    if (!visible.length) return clamp(Math.floor((y*H-top)/(H-top-45)*3),0,2,0);
    const i=clamp(Math.floor((y*H-top)/(H-top-45)*visible.length),0,visible.length-1,0);
    return s.slots.indexOf(visible[i]);
  }
  canvas.onpointerdown=e=>{
    if (!editing() || !ready || pending || e.button!==0) return;
    const r=canvas.getBoundingClientRect();
    const x=(e.clientX-r.left)/r.width, y=(e.clientY-r.top)/r.height;
    const i=indexAt(x,y);
    if (!fingers.size) {
      if (!canChange(i)) return;
      selectedBefore=selected;
      selected=i;
      const rows=mode==='seats' && filled().length>1;
      const onText=rows ? (filled().indexOf(active())===1 ? x<.5 : x>.5) : y>1-210/heights[s.format];
      drag={x,y,rect:r,crop:copy(crop()),changed:false,lettering:active().id && onText};
    }
    fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    canvas.setPointerCapture(e.pointerId);
    if (fingers.size===2) {
      if (!drag.changed) record();
      drag.distance=distance(); drag.zoom=crop().zoom; drag.changed=true;
    }
  };
  canvas.onpointermove=e=>{
    if (!fingers.has(e.pointerId)) return;
    fingers.set(e.pointerId,{x:e.clientX,y:e.clientY});
    if (fingers.size===2 && drag.distance) crop().zoom=clamp(distance()/drag.distance*drag.zoom,.54,2.3,1);
    else if (fingers.size===1 && !drag.distance) {
      const dx=(e.clientX-drag.rect.left)/drag.rect.width-drag.x;
      const dy=(e.clientY-drag.rect.top)/drag.rect.height-drag.y;
      if (!drag.changed && Math.abs(dx)+Math.abs(dy)<.015) return;
      if (!drag.changed) record();
      drag.changed=true;
      const vertical=mode==='seats'?filled().length:1;
      Object.assign(crop(),fit({...drag.crop,x:drag.crop.x+dx*(mode==='duo'?2:vertical>1?720/404:1),y:drag.crop.y+dy*vertical}));
    }
    redraw();
  };
  canvas.onpointercancel=canvas.onpointerup=e=>{
    if (!fingers.delete(e.pointerId) || fingers.size) return;
    if (drag.changed) { persist(); render(false); }
    else if (e.type==='pointerup') {
      if (drag.lettering) { panel='copy'; render(false); q('#ps-line').focus(); }
      else { panel='person'; render(false); selectPerson().catch(e=>toast(e.message)); }
    } else selected=selectedBefore;
    drag=null;
  };
  tools.onpointerdown=e=>{
    const btn=e.target.closest('[data-slot]');
    if (mode!=='seats' || !btn) return;
    pressedSlot=Number(btn.dataset.slot);
    dragStart=e.clientX;
    btn.setPointerCapture(e.pointerId);
  };
  tools.onpointerup=e=>{
    if (pressedSlot===undefined) return;
    const target=document.elementFromPoint(e.clientX,e.clientY)?.closest('[data-slot]');
    if (target && Math.abs(e.clientX-dragStart)>24 && +target.dataset.slot!==pressedSlot) {
      selected=pressedSlot;
      swap(+target.dataset.slot);
    }
    pressedSlot=undefined;
  };
  tools.onpointercancel=()=>{pressedSlot=undefined;};
  render();
}
