import { device } from '/src/battle/client/device.js';
import { artwork, heights, colors, paint, letters, birthdayOf } from './poster-art.js';

const modes = {solo:'单人海报',seats:'我的三推',duo:'双人接力'};
const labels = ['带我入坑的','让我留下的','最近才懂的'];
const themes = [labels,['想看她开场','想和她谢幕','想陪她坐末班车'],['第一场的主角','上次的惊喜','下一场的期待']];
const layouts = {cover:'月刊封面',birthday:'生日应援',vinyl:'安利唱片',double:'昼夜双照'};
const palettes = {moon:'月夜蓝',sun:'山茶红',mint:'松针绿'};
const formats = {portrait:'竖版',square:'方图',phone:'锁屏'};
const soloLines = {double:'放学铃响到追光灯亮，我一直都在。',cover:'想让你看看她冲线以后，先看向哪里。',birthday:'生日快乐。新的一岁，也要为自己奔跑。',vinyl:'如果只听一首，我想把这一首放给你。'};
const paths = {
  proof:'M15 4h5v5M4 18h3c4 0 6-12 10-12h3M15 14l5 4-5 4M4 6h3c1 0 2 .6 3 2m4 8c1 1 2 2 3 2h3',
  find:'M16 10a6 6 0 1 1-12 0 6 6 0 0 1 12 0m-2 5 6 6',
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
const plain = (value,max=36)=>typeof value==='string'?letters(value.replace(/\r\n?/g,'\n')).slice(0,max).join(''):'';
const validDate=value=>{
  if(typeof value!=='string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d=new Date(value+'T00:00:00Z');
  return Number.isFinite(+d) && d.toISOString().slice(0,10)===value;
};
const oneOf = (key,map,fallback) => typeof key==='string' && Object.hasOwn(map,key) ? key : fallback;
const clamp = (n,min,max,base) => Number.isFinite(n) ? Math.min(max,Math.max(n,min)) : base;
const fit = c => ({x:clamp(c?.x,-.36,.36,0),y:clamp(c?.y,-.4,.3,0),zoom:clamp(c?.zoom,.54,2.3,1)});
const date = new Date().toLocaleDateString('sv-SE');
const copy = value => JSON.parse(JSON.stringify(value));

function pairs(yours,theirs){
  const free=new Set(theirs.map((_,i)=>i).filter(i=>theirs[i].id));
  const matches=[];
  for(const same of [true,false]) yours.forEach((a,i)=>{
    if(!a.id || matches.some(x=>x[0]===i)) return;
    const j=[...free].find(j=>a.id===theirs[j].id && (!same || j===i));
    if(j!=null) {matches.push([i,j]);free.delete(j);}
  });
  if(!matches.length) {
    const both=yours.findIndex((a,i)=>a.id && theirs[i].id);
    matches.push(both>=0?[both,both]:[yours.findIndex(a=>a.id),theirs.findIndex(a=>a.id)]);
  }
  return matches.filter(([i,j])=>i>=0 && j>=0);
}

export default function mount(ctx) {
  const {root,params,invite,save,load,esc,toast,characters,songs} = ctx;
  const people = new Map(characters.map(c=>[c.id,c]));
  const existing = (...ids)=>ids.find(id=>people.has(id)) || '';
  const letter = invite.current;
  const mode = oneOf(ctx.mode,modes,'solo');
  const count = {solo:1,seats:3,duo:2}[mode];
  const key = 'paper-'+mode;
  const controls = {person:'选人',crop:'换装',design:'版式',copy:'写字'};
  let selected=0, panel='person', pending=false, ready=false;
  let reply = letter?.response || letter?.reply, comparison=false;
  const undo=[];
  const editing = ()=>!letter || (!letter.owner && !reply && mode!=='solo');
  const canChange = i=>editing() && !(letter && mode==='duo' && i===0);
  const singles = id=>songs.filter(song=>song.cast?.includes(id));
  const importKey=key+'-incoming';
  const oldDraft=load(key,null);
  const featured=[ctx.favorite,'specialweek','tokaiteio','mejiromcqueen','goldship','riceshower','oguricap','silencesuzuka','daiwascarlet','vodka','nicenature','kitasanblack','satonodiamond','haruurara','agnestachyon'].filter(id=>people.has(id));
  const roster=[...new Set([...featured,...characters.filter(c=>c.avatar).map(c=>c.id)])];
  let strip=0;
  const incoming=!letter && (params.has('left') || params.has('style'));
  const queued=load(importKey,null);
  let importing=!letter && !!(queued || incoming);
  const localKey=letter?key+'-'+letter.id:key;

  function normalize(raw) {
    const slots=Array.from({length:count},(_,i)=>{
      const a=raw?.slots?.[i];
      const id=existing(a?.id);
      const person=people.get(id);
      const uniform=!!person && (a?.uniform===true || !(person.costume || person.costumeHD));
      return {id,line:plain(a?.line,mode==='solo'?64:36),written:a?.written ?? !!a?.line,
        label:plain(a?.label,12)||labels[i],custom:!!a?.custom,uniform,full:uniform && !!a?.full && !!person?.art?.includes('/illustrations/'),
        date:validDate(a?.date)?a.date:'',
        frames:a?.frames && typeof a.frames==='object'?copy(a.frames):{},
        crops:Object.fromEntries(Object.keys(formats).map(k=>[k,fit(a?.crops?.[k])]))};
    });
    return {slots,template:oneOf(raw?.template,layouts,'cover'),format:oneOf(raw?.format,formats,'portrait'),
      color:oneOf(raw?.color,palettes,'moon'),sign:plain(raw?.sign,16),
      songId:singles(slots[0].id).find(song=>song.id===raw?.songId)?.id||''};
  }
  function start() {
    if (letter) {
      const face=normalize(letter.publicData);
      const edited=normalize(load(localKey,null));
      if (mode!=='seats' && !face.slots[0].id) throw Object.assign(new Error('角色已不在本期名册，仍可回自己的作品夹'),{status:409});
      if (mode==='solo') return face;
      if (mode==='duo') {
        selected=letter.owner?0:1;
        face.slots[1]=reply?normalize({slots:[null,reply.slot]}).slots[1]:edited.slots[1];
        if (!reply && !letter.owner) face.slots[1].id=existing(face.slots[1].id,params.get('right'));
        return face;
      }
      if (letter.owner || comparison) return normalize(letter.secret);
      if (reply) return normalize(reply);
      edited.slots.forEach((a,i)=>{a.label=face.slots[i].label;});
      return edited;
    }
    if(importing && queued) return normalize(queued);
    const first=existing(params.get('left'),ctx.favorite,'riceshower',characters[0].id);
    const cup=mode==='seats' && params.get('theme')==='cup';
    const ids=mode==='seats'?(cup?[first,existing(params.get('middle')),existing(params.get('right'))]:['','','']):[first,existing(params.get('right'))];
    const template=oneOf(params.get('template'),layouts,'cover');
    const preset=ids.map((id,i)=>({id,label:cup?['第一票','第二票','第三票'][i]:undefined,
      line:mode==='solo'?soloLines[template]:mode==='duo' && i===0?'最后一首，想听她先唱。':'',written:false}));
    const base=normalize(!incoming && oldDraft?oldDraft:{slots:preset,template,format:params.get('format'),color:params.get('color')});
    if (incoming && params.has('line')) {
      base.slots[0].line=plain(params.get('line'),mode==='solo'?64:36);
      base.slots[0].written=true;
    }
    if (mode!=='seats' && !base.slots[0].id) base.slots[0].id=first;
    if (base.template==='vinyl' && !base.songId) base.songId=singles(first)[0]?.id || '';
    return base;
  }
  let s=start();
  if(mode==='seats' && editing()) selected=Math.max(0,s.slots.findIndex(a=>!a.id));
  if(incoming || params.has('right') || location.search.includes('import=')) {
    const clean=new URL(location.href);
    clean.search=new URLSearchParams({mode,...(letter?{invite:letter.id}:{})});
    history.replaceState(history.state,'',clean);
    if(queued && incoming) toast('已保留上次带入的稿件。存好或放弃后，再接新稿。');
    persist();
  }
  function record() {
    if (!editing()) return;
    const state=JSON.stringify({s,selected});
    if(undo.at(-1)!==state) undo.push(state);
    if(undo.length>30) undo.shift();
    const btn=root.querySelector('[data-do=undo]');
    if(btn) btn.disabled=false;
  }
  function persist() {
    if(!editing()) return;
    if(letter && mode==='duo') return save(localKey,{slots:[null,s.slots[1]]});
    return save(importing?importKey:localKey,s);
  }
  function importBar() {
    return `<div class="ps-letter"><button data-do="return">回到原稿</button><button data-do="keep">存为这份</button></div>`;
  }
  function resolveImport(keep) {
    if(keep && oldDraft && !confirm('用这份作品替换原草稿？原稿会留在作品夹。')) return;
    if(!keep && !confirm('放弃这份带入的草稿，回到原稿？')) return;
    if(keep && oldDraft && !remember(normalize(oldDraft))) return;
    if(keep && !save(key,s)) return;
    if(!save(importKey,null)) return;
    ctx.go('poster',mode);
  }
  function remember(state) {
    const records=load('keepsakes',[]);
    const all=Array.isArray(records)?records.filter(x=>x?.s && Array.isArray(x.s.slots)):[];
    const same=all.find(x=>x.mode===mode && JSON.stringify(x.s)===JSON.stringify(state));
    return save('keepsakes',[{mode,s:copy(state),date:same?.date || date,edited:date},...all.filter(x=>x!==same)].slice(0,12));
  }
  function switchFrame(a,change) {
    const key=()=>[a.id,s.template,a.full?'full':a.uniform?'school':'stage'].join('-');
    a.frames[key()]=copy(a.crops);
    change();
    const prior=a.frames[key()];
    a.crops=Object.fromEntries(Object.keys(formats).map(k=>[k,fit(prior?.[k])]));
  }
  const active=()=>s.slots[selected];
  const crop=()=>active().crops[s.format];
  const byId=id=>people.get(id);
  const filled=()=>s.slots.filter(a=>a.id);
  const q=selector=>root.querySelector(selector);
  const utility=(action,title,art,extra='')=>`<button data-do="${action}" ${extra} title="${title}" aria-label="${title}">${icon(art)}<span>${title}</span></button>`;
  root.innerHTML=`<section class="poster-studio">
    ${importing ? importBar() : letter ? `<div class="ps-letter"><strong>${esc(letter.title)}</strong>${editing()?`<button data-do="new">自己做一张 ${icon('arrow')}</button>`:''}</div>`:
    `<nav class="ps-nav" aria-label="海报类型">${Object.entries(modes).map(([id,name])=>`<a href="?mode=${id}" ${id===mode?'aria-current="page"':''}>${icon(id)}${name}</a>`).join('')}</nav>`}

    <figure class="ps-proof">
      <div class="ps-stage"><canvas aria-label="海报预览" role="img" tabindex="0" width="1440" height="1800"></canvas><div class="ps-drying" role="status">正在排印…</div></div>
      <figcaption>${utility('undo','撤销','undo')}${letter?'':utility('archive','作品夹','folder')}${!letter && mode==='solo'?utility('proof','试一版','proof'):''}</figcaption>
    </figure>
    <div class="ps-tools"></div>
  </section>`;
  const canvas=q('canvas'), stage=q('.ps-stage'), tools=q('.ps-tools');
  let revision=0, currentArt=null, frame, hits=[], canvasError='', exporting=false, turning=false;
  const font=Promise.race([document.fonts.load('800 36px "Encore Display"').catch(()=>{}),new Promise(resolve=>setTimeout(resolve,1800))]);
  async function portraits(data) {
    return Promise.all(data.slots.map(async a=>{
      const person=byId(a.id);
      if(mode!=='solo' || data.template!=='double') return artwork(person,a.uniform,a.full);
      const [image,other]=await Promise.all([artwork(person,a.uniform,a.full),artwork(person,!a.uniform)]);
      return image && {...image,other:other && image.img.src!==other.img.src?other:null};
    }));
  }
  function pack(data,art) {
    const song=singles(data.slots[0].id).find(x=>x.id===data.songId);
    return {...data,mode,song,slots:data.slots.map((a,i)=>({...a,image:art[i],other:art[i]?.other,character:byId(a.id),crop:a.crops[data.format]}))};
  }
  function templateColor(template) {
    return template==='birthday' && s.template!=='birthday' && s.color==='moon' ? 'sun' : s.color;
  }
  function draw(samples=false) {
    if (!currentArt) return;
    const sheet=pack(s,currentArt);
    try {
      hits=paint(canvas,sheet);
      canvasError='';
    } catch(err) {
      canvasError=err.message;
      toast(canvasError);
    }
    syncButtons();
    if(samples) tools.querySelectorAll('[data-style-preview]').forEach(preview=>{
      const template=preview.dataset.stylePreview;
      const a=sheet.slots[0];
      const autoLine=!a.written;
      try { paint(preview,{...sheet,format:'portrait',template,
        color:templateColor(template),song:sheet.song||singles(a.id)[0],
        slots:[{...a,line:autoLine?soloLines[template]:a.line,crop:a.crops.portrait}]},.4); } catch { preview.width=preview.width; }
    });
    canvas.setAttribute('aria-label',modes[mode]+'　'+(filled().length?filled().map(a=>byId(a.id).name+' '+a.line).join('　'):'请选择下方的一席'));
  }
  function redraw() {
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(()=>draw());
  }
  function syncButtons() {
    root.querySelectorAll('[data-output]').forEach(el=>el.disabled=!ready || pending || !!canvasError || !filled().length || (letter && mode==='duo' && !letter.owner && !s.slots[1].id));
    const send=q('[data-do=respond]');
    if (send) send.disabled=pending || !!canvasError || !ready || (mode==='duo' ? !s.slots[1].id || !s.slots[1].line.trim() : !filled().length);
    if(comparison && mode==='seats') q('[data-do=export]').disabled=true;
    const bar=q('figcaption');
    bar.querySelector('[data-do=undo]').hidden=!editing();
    bar.querySelector('[data-do=undo]').disabled=!undo.length;
    const roll=bar.querySelector('[data-do=proof]');
    if(roll) roll.disabled=!ready || pending;
  }
  async function refresh() {
    const token=++revision;
    ready=false;
    currentArt=null;
    stage.style.setProperty('--ps-ratio',720/heights[s.format]);
    q('.ps-drying').textContent='正在排印…';
    if (!stage.classList.contains('has-art')) stage.classList.add('is-drying');
    canvas.classList.toggle('is-fixed',!editing());
    stage.setAttribute('aria-busy','true');
    syncButtons();
    let pics;
    try { pics=await portraits(s); } catch { pics=[]; }
    await font;
    if (revision!==token) return;
    if(s.slots.some((a,i)=>a.id && !pics[i]) || (mode==='solo' && s.template==='double' && !pics[0]?.other)) {
      stage.classList.add('is-drying');
      stage.setAttribute('aria-busy','false');
      q('.ps-drying').innerHTML='<button data-do="retry">插图不完整，重新加载</button>';
      return;
    }
    currentArt=pics;
    draw(true);
    stage.classList.remove('is-drying');
    stage.classList.add('has-art');
    stage.setAttribute('aria-busy','false');
    ready=true;
    if(turning && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      canvas.animate([{clipPath:'inset(0 0 85% 0)'},{clipPath:'inset(0)'}],{duration:245,easing:'cubic-bezier(.12,.75,.28,1)'});
    }
    turning=false;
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
  function bench() {
    const c=byId(active().id);
    const title=mode==='seats'?active().label:mode==='duo'?(selected?'谁来接下一句？':'第一句给谁？'):'选一位上封面';
    const lineup=roster.slice(strip,strip+4).map(byId);
    return `<div class="ps-casting">
      <button data-do="pick" class="ps-find">${icon('find')}<strong>${esc(c?.name || title)}</strong><span>${c?'换人':'搜名字'}</span></button>
      <div class="ps-roll">${lineup.map(p=>`<button data-idol="${esc(p.id)}" aria-label="选择${esc(p.name)}" aria-pressed="${p.id===c?.id}">
        <img src="${esc(p.avatar)}" alt=""><span>${esc(p.name)}</span></button>`).join('')}
      <button data-do="shuffle">${icon('reset')}换一批</button></div></div>`;
  }
  function person() {
    const a=active(), c=byId(a.id);
    const costume=c?.costume||c?.costumeHD;
    const look=a.full && c?.schoolHD && c.art?.includes('/illustrations/')?2:a.uniform||!costume?1:0;
    const looks=['胜负服','校服'];
    if(c?.schoolHD && c.art?.includes('/illustrations/'))looks.push('全身');
    const alternate=mode==='seats' || (mode==='duo' && !letter && s.slots[1].id);
    return `${c ? `<div class="ps-look"><span>服装</span>${looks.map((name,i)=>`<button data-uniform="${i}" aria-pressed="${look===i}" ${!i&&!costume?'disabled':''}>${name}</button>`).join('')}</div>
      ${range()}`:`<button class="ps-find" data-do="pick">${icon('find')}先选一位角色</button>`}
      ${alternate && c ? `<div class="ps-move">${mode==='seats'?`<button data-do="swap">${icon('swap')} 调换席位</button>`:`<button data-do="swap">${icon('swap')} 交换领唱</button>`}
        ${(mode==='seats'||selected===1)&&c?`<button data-do="clear">清空此位</button>`:''}</div>`:''}
      `;
  }

  function available(template,c) {
    if(template==='double') return !!(c?.schoolHD && c.costumeHD);
    if(template==='birthday') return !!birthdayOf(c);
    if(template==='vinyl') return singles(c?.id).length>0;
    return true;
  }
  function design() {
    const tracks=singles(active().id);
    const switcher=(name,set,value)=>`<div class="ps-switch ps-${name}">${Object.entries(set).map(([id,label])=>`<button data-${name}="${id}" aria-pressed="${value===id}">${name==='color'?`<i style="--tone:${colors[id][1]}"></i>`:name==='format'?'<i></i>':''}${label}</button>`).join('')}</div>`;
    return `${mode==='solo' ? `<div class="ps-templates">${Object.entries(layouts).map(([id,title])=>`<button data-template="${id}" ${available(id,byId(active().id))?'':'disabled'} aria-pressed="${s.template===id}"><canvas data-style-preview="${id}" aria-hidden="true"></canvas>${title}</button>`).join('')}</div>`:''}
      ${mode==='solo' && s.template==='vinyl' ? `<button class="ps-track" data-do="track" ${tracks.length?'':'disabled'}>${esc(tracks.length ? songs.find(x=>x.id===s.songId)?.name || '选一首她唱过的歌' : '将附上她的角色档案')}${icon('arrow')}</button>`:''}
      ${switcher('color',palettes,s.color)}
      ${switcher('format',formats,s.format)}
      ${mode==='seats'&&!letter?switcher('theme',{0:'入坑',1:'安可',2:'现场'},String(themes.findIndex(set=>set.every((v,i)=>s.slots[i].label===v)))):''}`;
  }
  function textInput() {
    const a=active();
    const limit=mode==='solo'?64:36;
    return `<label class="ps-counter" for="ps-line">${mode==='duo' ? selected===1?'写下后半句':'写下前半句' : mode==='seats'?esc(active().label):'海报上的话'}<output>${letters(a.line).length} / ${limit}</output></label>
       <textarea id="ps-line" data-field="line" data-limit="${limit}" rows="2" placeholder="${mode==='duo' && selected===1?'写完这句，就能送回合图':'第一次记住她，是因为……'}">${esc(a.line)}</textarea>`;
  }
  function lettering() {
    const a=active();
    return `${mode==='seats' && !letter ? `<label for="ps-label">席签</label><input id="ps-label" data-field="label" data-limit="12" value="${esc(a.label)}">` : ''}
      ${textInput()}
      ${mode==='solo' ? `<div class="ps-starters">${['初见','推荐','寄语'].map((n,i)=>`<button data-starter="${i}">${n}</button>`).join('')}</div>` : ''}
      ${mode==='duo' && (!letter || s.slots[0].id===s.slots[1].id)?`<label for="ps-date">遇见她的日子</label><input id="ps-date" data-field="date" type="date" value="${esc(a.date)}">`:''}
      ${!letter || mode==='seats'?`<label for="ps-sign">署名（可选）</label><input id="ps-sign" data-field="sign" data-limit="16" value="${esc(s.sign)}" placeholder="你的名字">`:''}`;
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
        memory=pairs(yours,theirs).map(([i,j])=>{
          const a=yours[i],b=theirs[j],name=byId(a.id).name;
          const summary=a.id===b.id?'都写了'+name+(i===j?'，同在「'+a.label+'」':'，一人一席'):'你选了'+name+'，朋友选了'+byId(b.id).name;
          return '<details><summary>'+esc(summary)+'</summary><p>我　'+esc(a.label)+'　'+esc(a.line)+'</p><p>朋友　'+esc(b.label)+'　'+esc(b.line)+'</p></details>';
        }).join('');
      }
      return `<div class="ps-final"><h2>${inviteLabel}</h2>
        ${mode==='seats' && reply ? `<div class="ps-switch"><button data-compare="self" aria-pressed="${activeRole}">我的</button><button data-compare="friend" aria-pressed="${!activeRole}">朋友的</button></div>`:''}
        ${memory}
        ${filled().map(a=>`<div class="ps-read"><img src="${esc(byId(a.id).avatar)}" alt=""><div><strong>${esc(byId(a.id).name)}</strong><p>${esc(a.line)}</p></div></div>`).join('')}
        ${mode==='solo'?`<a class="ps-track" href="${song?'/zh-Hans/music/songs/'+encodeURIComponent(song.id):'/zh-Hans/database/characters/'+encodeURIComponent(b.id)}">${song?'听听《'+esc(song.name)+'》':'去看她的档案'}${icon('arrow')}</a>`:''}
        ${mode==='duo' && reply ? `<button class="ps-track" data-do="single">只保存我这一联${icon('download')}</button>`:''}
      </div>`;
    }
    const locked=mode==='duo' && letter;
    const available=Object.entries(controls).filter(([id])=>!(locked && id==='design'));
    return `${avatars()}<nav class="ps-tabs" aria-label="编辑海报">${available.map(([id,label])=>`<button data-panel="${id}" aria-pressed="${panel===id}">${icon(id)}${label}</button>`).join('')}</nav>
      <section class="ps-fields">${panel==='person'?bench():panel==='crop'?person():panel==='design'?design():lettering()}</section>`;
  }
  function footer() {
    const main=mode==='solo'?'发链接':mode==='seats'?'让朋友也选':'邀朋友补右边';
    let action;
    if (!editing()) action=`<button data-do="new">用同款</button>`;
    else if (letter) action=`<button data-do="respond">${icon('send')}${mode==='duo'?'送回合图':'交给朋友'}</button>`;
    else action=`<button data-do="share" data-output>${icon('send')}${main}</button>`;
    return `<div class="ps-publish"><div><button data-do="export" data-output>${icon('download')}${letter && mode==='duo' && !reply?'存单联':'保存'}</button>${action}</div></div>`;
  }
  function render(reload=true) {
    tools.dataset.active=panel;
    tools.innerHTML='<div class="ps-editor">'+panelHTML()+'</div>'+footer();
    if (reload) refresh();
    else { syncButtons(); if (panel==='design') draw(true); }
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
        for (const k of ['id','uniform','full','crops','date','frames']) [a[k],b[k]]=[b[k],a[k]];
      } else {
        const a=active(), b=s.slots[to];
        if(letter) [a.label,b.label]=[b.label,a.label];
        [s.slots[selected],s.slots[to]]=[b,a];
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
    const d=dialog('和哪一席交换？',`<div class="ps-switch">${options}</div><p data-swap></p>
      <div class="ps-pair"><button data-move="all">${letter?'交换回答，保留席签':'交换整张故事卡'}</button>
      <button data-move="id">只换角色</button></div>`);
    const set=index=>{
      to=index;
      const names=[active(),s.slots[to]].map(a=>byId(a.id)?.name || '空位');
      d.querySelector('[data-swap]').textContent='当前　'+names.join('、')+'。调换后　'+names.reverse().join('、')+'。';
      d.querySelectorAll('[data-index]').forEach(btn=>btn.setAttribute('aria-pressed',Number(btn.dataset.index)===index));
    };
    set(to ?? (selected+1)%3);
    d.onclick=e=>{
      const b=e.target.closest('button');
      if (b?.dataset.index) set(Number(b.dataset.index));
      else if(b?.dataset.move) { d.close(); move(b.dataset.move==='id'); }
    };
  }
  async function selectPerson(candidate) {
    const a=active();
    const c=candidate || await ctx.pick(a.id,{title:mode==='seats'?a.label:'选择主角'});
    if (!c || a!==active()) return;
    record();
    switchFrame(a,()=>{
      if(a.id!==c.id) a.date='';
      a.id=c.id;
      if(!c.schoolHD || !c.art?.includes('/illustrations/')) a.full=false;
      if(!c.costumeHD && !c.costume) a.uniform=true;
      if(!c.schoolHD && !c.art?.includes('/illustrations/') && c.costumeHD) a.uniform=false;
      if(mode==='solo' && !available(s.template,c)) {
        s.template='cover';
        if(!a.written) a.line=soloLines.cover;
        toast('这位角色暂时没有对应素材，已切回月刊封面');
      }
    });
    if (mode==='solo') s.songId=singles(a.id)[0]?.id || '';
    if(mode==='seats' && !s.slots.every(slot=>slot.id)) {
      const next=s.slots.findIndex((slot,i)=>i>selected && !slot.id);
      selected=next>=0?next:s.slots.findIndex(slot=>!slot.id);
    }
    if(mode==='duo' && selected===1 && !a.line) panel='copy';
    turning=true;
    persist(); render();
  }
  function work() {
    const {format,template,color,sign,songId}=s;
    return {format,color,sign,...(mode==='solo'?{template,...(template==='vinyl'?{songId}:{})}:{}),
      slots:s.slots.map(({id,line,label,uniform,full,crops,date})=>({
        id,line:id?line:'',uniform,full,crops:{[format]:crops[format]},
        ...(mode==='seats'?{label}:{}),...(mode==='duo' && date?{date}:{})
      }))};
  }
  function confirmInvitation() {
    if(mode==='seats' && s.slots.some(a=>!a.label.trim())) return toast('请写好三条席签');
    const target=mode==='duo' && !letter?'给朋友留半张舞台':letter?'寄出这份回答':mode==='seats'?'邀请朋友填席':'分享这张封面';
    const text=letter?'只交卷一次。出题人会看到这份回答，可以保存图片。':
      mode==='seats'?'拿到链接的人先看到三条席签，交卷后可查看你的推单。':
      mode==='duo'?'只寄左联。拿到链接的人都能看见这一联和署名，接唱后可保存合图。':'拿到链接的人可以查看和保存这张图。';
    const d=dialog(target,`${mode==='seats' && !letter?`<ol>${s.slots.map(a=>`<li>${esc(a.label)}</li>`).join('')}</ol>`:'<canvas></canvas>'}
      ${mode==='duo' && !letter && s.slots[0].date?`<label><input type="checkbox" data-date>附上相遇日 ${esc(s.slots[0].date)}</label>`:''}
      <p>${text}</p><div class="ps-pair"><button data-confirm>${letter?'确认交卷':'生成邀请链接'}</button></div>`);
    d.classList.add('ps-confirm');
    const proof=d.querySelector('canvas');
    if(proof) {
      const model=pack(s,currentArt);
      if(mode==='duo' && !letter) model.slots[1]={id:'',line:''};
      paint(proof,model,1);
    }
    const confirm=d.querySelector('[data-confirm]');
    confirm.onclick=async()=>{
      if(pending) return;
      pending=true;confirm.disabled=true;syncButtons();
      try {
        const include=d.querySelector('[data-date]')?.checked;
        const target=await send(include);
        d.close();
        if(target && d.isConnected) await ctx.share(target);
      } catch(error) {
        if(d.open) d.querySelector('p').textContent=error.message;
        else toast(error.message);
      } finally { pending=false;confirm.disabled=false;syncButtons(); }
    };
  }
  async function send(include) {
    const clean=work();
    if (letter) {
      const result=await invite.reply(mode==='seats'?clean:{slot:clean.slots[1]});
      reply=result.reply;
      letter.secret=result.secret;
      save(localKey,null);
      s=start();
      q('.ps-letter [data-do=new]')?.remove();
      toast('送到了，在「回信」里能再次打开。');
      render();
      return;
    }
    const title=mode==='solo'?byId(active().id).name+'的本命海报':mode==='duo'?'给你留了半个舞台':'这三席你会怎么填？';
    let publicData=clean,secret;
    if(mode==='duo') {
      publicData.slots=publicData.slots.slice(0,1);
      if(!include) delete publicData.slots[0].date;
    } else if(mode==='seats') {
      publicData={slots:s.slots.map(a=>({label:a.label}))};
      secret=clean;
    }
    const url=await invite.create({mode,title,publicData,secret});
    remember(s);
    return {title,text:{solo:'给你看看我的本命封面。',duo:'你想让谁接下一句？',seats:'可以只选一席，选完再交换推单。'}[mode],url};
  }
  async function output(single=false) {
    if (!ready || !filled().length || exporting || canvasError) return;
    if(letter && mode==='duo' && !reply) single=true;
    if(letter && mode==='seats' && comparison) return toast('先切回自己的推单再保存');
    exporting=true;
    const token=revision, state=JSON.stringify(s);
    try {
      cancelAnimationFrame(frame);
      draw();
      if(canvasError) return;
      const index=letter && !letter.owner?1:0;
      let source=canvas;
      if(single) {
        if(!s.slots[index].id) return toast('先选择一位角色');
        source=document.createElement('canvas');
        const model=pack(s,currentArt);
        paint(source,{...model,mode:'solo',sign:index?'':s.sign,template:'cover',slots:[model.slots[index]]});
      }
      const blob=await new Promise(resolve=>source.toBlob(resolve,'image/png'));
      if (!blob) throw new Error('图片生成失败，请再试一次');
      if(token!==revision || state!==JSON.stringify(s) || document.querySelector('dialog[open]')) return;
      const snapshot=copy(s),link=URL.createObjectURL(blob);
      const name=(single?[s.slots[index]]:filled()).map(a=>byId(a.id).name).join('和')+'-'+(single?'单联':modes[mode])+'.png';
      const file=new File([blob],name,{type:'image/png'});
      const shareable=(!letter || mode==='solo' || single) && (device.android || navigator.canShare?.({files:[file]}));
      const d=dialog(single?'我的单联':mode==='duo'?'双人合图':'海报大图',`<img src="${link}" alt="海报成图">
        <p>PNG　${source.width} × ${source.height} 像素</p>
        <div class="ps-pair"><button data-save>保存图片</button>${shareable?'<button data-share>分享图片</button>':''}</div>`);
      d.classList.add('ps-lightbox');
      d.querySelector('[data-save]').onclick=async()=>{
        if(!letter) remember(snapshot);
        if(device.android) {
          try { await device.poster(link,'save'); } catch { d.querySelector('p').textContent='未能保存，请重试'; }
          return;
        }
        const a=document.createElement('a');
        a.download=name; a.href=link;
        d.append(a); a.click(); a.remove();
      };
      const share=d.querySelector('[data-share]');
      if(share) share.onclick=async()=>{
        try {
          if(device.android) await device.poster(link,'share');
          else await navigator.share({files:[file],title:name});
        } catch (error) { if(error.name!=='AbortError') d.querySelector('p').textContent='请先保存，再从相册分享'; }
      };
      d.onclose=()=>setTimeout(()=>URL.revokeObjectURL(link),12000);
    } finally {exporting=false;}
  }
  function reuse() {
    ctx.go('poster',mode,{style:'new',template:s.template,format:s.format,color:s.color});
  }
  function archive() {
    const records=load('keepsakes',[]);
    const works=(Array.isArray(records)?records:[]).filter(item=>item?.mode===mode && Array.isArray(item.s?.slots) && item.s.slots.some(a=>byId(a?.id)));
    const old=ctx.legacy(key);
    if(old && Array.isArray(old.slots) && confirm('这台设备有旧草稿。确认是自己的作品，把旧稿放入对照？')) works.push({date:'设备原稿',s:normalize(old),legacy:true});
    if (!works.length) {
      dialog(modes[mode]+'　作品夹','<p>保存图片后，可以在这里对照最近写下的两份心意。</p>');
      return;
    }
    const versions=[...works,{s,date:'当前草稿'}];
    const different=works.findIndex(work=>JSON.stringify(work.s)!==JSON.stringify(s));
    const d=dialog(modes[mode]+'　作品夹',`<section class="ps-columns">${[Math.max(0,different),works.length].map((index,col)=>
      `<figure><select aria-label="第${col+1}张作品">${versions.map((work,i)=>{
        const a=work.s.slots.find(a=>byId(a.id));
        const title=work.date+'　'+(byId(a?.id)?.name || '未选人');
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
        open.hidden=item===versions.at(-1);
        remove.hidden=open.hidden || !!item.legacy;
        sample.hidden=true;
        if (!a) { quote.textContent='还没有选择主角'; return; }
        quote.textContent='排印中…';
        const art=await portraits(state);
        if (versions[+selector.value]!==item || !d.open) return;
        try {paint(sample,pack(state,art),1);} catch {quote.textContent='需要修改换行，请继续编辑';return;}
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
    if(drag) rollback();
    const data=b.dataset, action=data.do;
    if (action==='retry') return refresh();
    if (action==='return' || action==='keep') return resolveImport(action==='keep');
    if (action==='export' || action==='single') return output(action==='single');
    if (action==='new') return reuse();
    if (data.compare) {
      comparison=data.compare==='friend';
      s=letter.owner ? normalize(comparison ? reply : letter.secret) : normalize(comparison ? letter.secret : reply);
      return render();
    }
    if (!editing()) return;
    if (action==='archive') return archive();
    if(action==='respond' || action==='share') return confirmInvitation();
    if (data.slot) {
      if(suppressSlot) { suppressSlot=false;return; }
      selected=+data.slot;
      if (!active().id) { panel='person';render(false); return selectPerson(); }
      return render(false);
    }
    if (data.panel) {
      if(data.panel==='crop' && !active().id) return selectPerson();
      panel=data.panel;
      render(false);
      q('.ps-tabs [aria-pressed=true]').focus({preventScroll:true});
      return;
    }
    if(action==='shuffle') {
      strip+=4;
      if(strip>=roster.length) strip=0;
      return render(false);
    }
    if(data.idol) return selectPerson(byId(data.idol));
    if(action==='proof') {
      // A new print keeps the chosen person, paper size and handwritten copy.
      const next=Object.keys(layouts).filter(t=>available(t,byId(active().id)));
      const template=next[(next.indexOf(s.template)+1)%next.length];
      const choices=Object.keys(palettes);
      record();
      switchFrame(active(),()=>{s.template=template;});
      const palette=template==='birthday'?'sun':choices[(choices.indexOf(s.color)+1)%choices.length];
      s.color=palette===s.color?choices[(choices.indexOf(s.color)+1)%choices.length]:palette;
      if(template==='vinyl' && !s.songId) s.songId=singles(active().id)[0]?.id || '';
      if(!active().written) active().line=soloLines[template];
      turning=true;
      persist();render();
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
      ({s,selected}=JSON.parse(undo.pop()));
    } else if (action==='reset') {
      record(); active().crops[s.format]=fit();
    } else if (action==='clear') {
      panel='person';record(); s.slots[selected]=normalize({slots:s.slots.map(a=>({label:a.label,custom:a.custom}))}).slots[selected];
    } else if (data.starter) {
      const start=['第一次记住她，是在大家已经谢幕以后。','只留一首给你，我会选这一首。','希望你在后台也能听见这一声安可。'][+data.starter];
      if(active().written && active().line && !confirm('换成“'+start+'”？可以撤销。')) return;
      record();active().line=start;active().written=true;
      persist(); render(false); redraw();
      q('#ps-line').focus();
      return;
    } else if (data.uniform) {
      record();
      switchFrame(active(),()=>{active().uniform=!!Number(data.uniform);active().full=data.uniform==='2';});
    } else if (data.theme) {
      record();
      const replace=s.slots.some(a=>a.custom) && confirm('同时替换自己写过的席签吗？取消将保留自定义席签。');
      s.slots.forEach((a,i)=>{if(!a.custom || replace){a.label=themes[data.theme][i];a.custom=false;}});
    } else if (data.template || data.format || data.color) {
      record();
      if (data.template) {
        if (!active().written) active().line=soloLines[data.template];
        turning=s.template!==data.template;
        s.color=templateColor(data.template);
        switchFrame(active(),()=>{s.template=data.template;});
        if (s.template==='vinyl' && !s.songId) s.songId=singles(active().id)[0]?.id || '';
      }
      if (data.format) s.format=data.format;
      if (data.color) s.color=data.color;
    } else return;
    persist(); render();
  }
  root.onclick=event=>click(event).catch(e=>toast(e.message));
  let editingText, suppressSlot=false;
  tools.onfocusin=event=>{
    const el=event.target;
    if(el.dataset.field || el.id==='ps-zoom') {
      editingText=JSON.stringify(s);
      if(el.dataset.field) root.classList.add('ps-writing');
    }
  };
  tools.onfocusout=()=>root.classList.remove('ps-writing');
  function input(event) {
    if(event.isComposing || pending) return;
    const el=event.target,field=el.dataset.field;
    if(!field && el.id!=='ps-zoom') return;
    if(editingText===JSON.stringify(s)) record();
    if(!field) crop().zoom=+el.value/100;
    else {
      const value=field==='date'?(validDate(el.value)?el.value:''):plain(el.value,+el.dataset.limit);
      if(value!==el.value && field!=='date') el.value=value;
      if(field==='sign') s.sign=value;
      else active()[field]=value;
      if(field==='label') active().custom=true;
      if(field==='line') {
        active().written=true;
        q('output').textContent=letters(value).length+' / '+el.dataset.limit;
      }
    }
    persist(); syncButtons(); redraw();
  }
  tools.oninput=input;
  tools.oncompositionend=input;
  function cancelText() {
    if(!root.classList.contains('ps-writing')) return false;
    if(editingText) {
      const last=JSON.parse(editingText);
      if(JSON.stringify(last)!==JSON.stringify(s)) {
        s=last;
        if(undo.length && JSON.parse(undo.at(-1)).selected===selected) undo.pop();
        persist();
      }
    }
    document.activeElement?.blur(); render(false);redraw();
    return true;
  }
  tools.onkeydown=event=>{
    if(!event.isComposing && event.key==='Escape') cancelText();
  };
  const fingers=new Map();
  let drag, pressedSlot, dragStart;
  function geometry() {
    const [p,b]=fingers.values();
    return {x:(p.x+b.x)/2,y:(p.y+b.y)/2,d:Math.max(1,Math.hypot(p.x-b.x,p.y-b.y))};
  }
  function position(event,rect) {
    return {x:(event.clientX-rect.left)*720/rect.width,y:(event.clientY-rect.top)*heights[s.format]/rect.height};
  }
  function rollback() {
    pressedSlot=undefined;
    if(!drag) return false;
    fingers.clear();
    active().crops[s.format]=drag.crop;
    selected=drag.old;
    drag=null;
    redraw();
    return true;
  }
  ctx.back(()=>rollback() || cancelText());
  canvas.onpointerdown=event=>{
    if(!editing() || !ready || pending || event.button!==0 || fingers.size>=2) return;
    const rect=canvas.getBoundingClientRect(), pos=position(event,rect);
    if(!fingers.size) {
      const hit=hits.slice().reverse().find(h=>pos.x>=h.left && pos.x<=h.right && pos.y>=h.first && pos.y<=h.last);
      if(!hit || !canChange(hit.i)) return;
      const old=selected;
      selected=hit.i;
      drag={...pos,hit,rect,old,crop:copy(crop()),changed:false};
    }
    fingers.set(event.pointerId,pos);
    canvas.setPointerCapture(event.pointerId);
    if(fingers.size===2) {
      drag.pinch={...geometry(),base:copy(crop())};
      drag.changed=true;
    }
  };
  canvas.onpointermove=event=>{
    if(!fingers.has(event.pointerId)) return;
    const pos=position(event,drag.rect), {hit,pinch}=drag;
    fingers.set(event.pointerId,pos);
    if(hit.type!=='portrait') {
      if(Math.hypot(pos.x-drag.x,pos.y-drag.y)>14) drag.changed=true;
      return;
    }
    if(pinch && fingers.size===2) {
      const {x,y,d}=geometry(), base=pinch.base;
      const zoom=clamp(base.zoom*d/pinch.d,.54,2.3,1), ratio=zoom/base.zoom;
      const dx=x-hit.x-(pinch.x-hit.x-base.x*hit.width)*ratio;
      const dy=y-hit.y-(pinch.y-hit.y-base.y*hit.height)*ratio;
      Object.assign(crop(),fit({zoom,x:dx/hit.width,y:dy/hit.height}));
    } else if(!pinch) {
      const x=pos.x-drag.x,y=pos.y-drag.y;
      if(!drag.changed && Math.hypot(x,y)<12) return;
      drag.changed=true;
      Object.assign(crop(),fit({...drag.crop,x:drag.crop.x+x/hit.width,y:drag.crop.y+y/hit.height}));
    }
    redraw();
  };
  canvas.onpointerup=event=>{
    if(!fingers.delete(event.pointerId) || fingers.size) return;
    const state=drag;drag=null;
    if(state.changed) {
      const after=copy(crop());
      if(JSON.stringify(after)!==JSON.stringify(state.crop)) {
        active().crops[s.format]=state.crop;record();
        active().crops[s.format]=after;persist();
      }
      render(false);
    } else if(state.hit.type==='copy') {
      panel='copy';render(false);q('#ps-line')?.focus();
    } else {
      panel='person';render(false);selectPerson().catch(err=>toast(err.message));
    }
  };
  canvas.onpointercancel=rollback;
  canvas.onlostpointercapture=event=>{if(fingers.has(event.pointerId)) rollback();};
  canvas.onkeydown=event=>{
    const d={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowDown:[0,1],ArrowUp:[0,-1]}[event.key];
    if(!d || !canChange(selected) || !ready || pending || !active().id) return;
    event.preventDefault();
    if(!event.repeat) record();
    Object.assign(crop(),fit({...crop(),x:crop().x+d[0]*.02,y:crop().y+d[1]*.02}));
    persist();redraw();
  };
  for(const type of ['resize','blur','pagehide']) window.addEventListener(type,rollback);
  tools.onpointerdown=event=>{
    suppressSlot=false;
    const btn=event.target.closest('[data-slot]');
    if(mode!=='seats' || !btn || pending) return;
    pressedSlot=+btn.dataset.slot;dragStart=event.clientX;
    btn.setPointerCapture(event.pointerId);
  };
  tools.onpointerup=event=>{
    if(pressedSlot===undefined) return;
    const target=document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-slot]');
    if(target && Math.abs(event.clientX-dragStart)>24 && +target.dataset.slot!==pressedSlot) {
      suppressSlot=true;selected=pressedSlot;swap(+target.dataset.slot);
    }
    pressedSlot=undefined;
  };
  tools.onpointercancel=()=>{pressedSlot=undefined;};
  render();
}
