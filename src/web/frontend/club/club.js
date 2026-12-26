import { device } from '/src/battle/client/device.js';
import { createSelectionSearch } from '../selection-search.js';

const pages = {
  cup:['托雷纳本命杯','guess',()=>import('./cup.js'),'/src/web/frontend/club/cup.css'],
  grid:['特雷森九宫格','daily',()=>import('./grid.js'),'/src/web/frontend/club/grid.css'],
  diner:['小栗帽食堂','lunch',()=>import('./diner.js'),'/src/web/frontend/club/diner.css'],
  coach:['训练员人格测试','day',()=>import('./coach.js'),'/src/web/frontend/club/coach.css'],
  poster:['本命海报','solo',()=>import('./poster.js'),'/src/web/frontend/club/poster.css']
};
const game = location.pathname.split('/').filter(Boolean).pop();
const params = new URLSearchParams(location.search);
const [title,first,init,style] = pages[game];
const root = document.querySelector('#app');
const home = document.querySelector('.club-bar a');
const inbox = document.querySelector('#inbox');
document.body.dataset.game = game;
const insignia = {
  cup: '<path fill="#ffe6a2" d="M8 6H3q1 13 9 12m12-12h5q-1 13-9 12"/><path fill="#eaa352" d="M8 4h16q0 13-8 16-8-3-8-16ZM16 20v6m-6 1h12"/><path fill="#fff7ba" d="m16 6 1.5 3.8 4 .3-3.1 2.7 1 4-3.4-2.2-3.4 2.2 1-4-3.1-2.7 4-.3Z" stroke="none"/>',
  grid:'<rect x="4" y="4" width="24" height="24" rx="5" fill="#d8f1dd"/><path d="M12 4v24m8-24v24M4 12h24M4 20h24"/><circle cx="20" cy="12" r="6" fill="#fbd779"/><path d="m17 12 2 2 4-4"/>',
  diner:'<path fill="#f3ab50" d="M3 21h26l-4 5H7Z"/><path fill="#fff1bc" d="M5 21a11 11 0 1 1 22 0Z"/><path d="M14 6a2 2 0 1 1 4 0l-1 4h-2Z" fill="#e86339"/><path d="M9 19q1-4 5-5" stroke="white"/>',
  coach:'<path d="M6 4h19v24H6q-2 0-2-3V7q0-3 2-3Z" fill="#fff0cc"/><path d="M9 4v24M14 10h7"/><path fill="#ef9986" d="m14 20 12-12 3 3-12 12-5 2Z"/>',
  poster:'<rect x="4" y="5" width="21" height="24" rx="2" fill="#ffcf85" transform="rotate(-8 14 17)"/><path fill="#fff9eb" d="M8 4h20v24H8z"/><path fill="#ab9ad2" d="m18 7 2 6 5 2-5 2-2 5-2-5-5-2 5-2Z"/><path d="M13 25h10"/>'
};
document.querySelector('h1').innerHTML = `<svg aria-hidden="true" class="club-emblem" viewBox="0 0 32 32">${insignia[game]}</svg>${title}`;
document.title = title+'　特雷森内测';
const theme=document.querySelector('#theme');
function applyTheme(value) {
  const dark=value==='dark';
  document.documentElement.dataset.theme=dark?'dark':'light';
  theme.setAttribute('aria-label',dark?'切换日间配色':'切换夜间配色');
  theme.querySelector('svg').innerHTML=dark
    ? '<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M5 19l1.5-1.5m11-11L19 5"/>'
    : '<path d="M21 13a9 9 0 0 1-10-10 9 9 0 1 0 10 10Z"/>';
  const paper=getComputedStyle(document.body).getPropertyValue('--hall-paper').trim();
  device.post('edge',paper);
  document.querySelector('meta[name=theme-color]').content=paper;
}
let preference;
try { preference=localStorage.getItem('uma.battle.theme'); } catch {}
applyTheme(preference || (matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'));
theme.onclick=()=>{
  const next=document.documentElement.dataset.theme==='dark'?'light':'dark';
  applyTheme(next);
  try { localStorage.setItem('uma.battle.theme',next); } catch {}
};
let consume;
function stepBack() {
  const last=[...document.querySelectorAll('dialog[open]')].pop();
  if(last) { last.close();return true; }
  return consume?.()===true;
}
home.onclick=event=>{ if(!event.metaKey && !event.ctrlKey && stepBack()) event.preventDefault(); };
device.connect(type=>{
  if(type==='connected') applyTheme(document.documentElement.dataset.theme);
  if(type==='back' && !stepBack()) location.assign(home.href);
});
function armBack() {
  if(!history.state?.clubPage) history.pushState({...history.state,clubPage:true},'');
}
addEventListener('popstate',()=>{
  if(stepBack()) armBack();
  else if(history.length>1) history.back();
  else location.replace(home.href);
});
function fitSheet() {
  const viewport=window.visualViewport;
  if(viewport) document.documentElement.style.setProperty('--visual-room',Math.max(110,viewport.height-10)+'px');
}
window.visualViewport?.addEventListener('resize',fitSheet);
fitSheet();
const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
let scope, verifying, invalid=false;
const memory=new Map();
addEventListener('beforeunload',event=>{
  if(memory.size && !invalid) { event.preventDefault();event.returnValue=true; }
});
const keyFor=key=>'tracen.'+game+'.'+scope+'.'+key;
function load(key,fallback) {
  const name=keyFor(key);
  try { return JSON.parse(memory.has(name)?memory.get(name):localStorage.getItem(name)) ?? fallback; }
  catch { return fallback; }
}
function save(key,value) {
  if(invalid) return false;
  const name=keyFor(key), raw=JSON.stringify(value);
  try {
    if(value==null) localStorage.removeItem(name);
    else localStorage.setItem(name,raw);
    memory.delete(name);
    return true;
  } catch {
    if(!memory.size) toast('设备未能保存，离开此页会丢失本次改动');
    memory.set(name,raw);
    return false;
  }
}
function legacy(key) {
  try { return JSON.parse(localStorage.getItem('tracen.'+game+'.'+key)); } catch { return null; }
}
let timer;
const notice = document.getElementById('notice');
function toast(text) {
  (document.querySelector('dialog[open]:last-of-type') || document.body).append(notice);
  notice.textContent = text;
  notice.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(()=>notice.hidden=true,3200);
}

async function api(action,data={}) {
  if(invalid) throw new Error('当前身份已变化');
  if(action!=='identity' && action!=='open' && verifying) {
    await verifying;
    if(invalid || document.body.classList.contains('club-away')) throw new Error('请先确认当前身份');
  }
  const controller = new AbortController();
  const timeout = setTimeout(()=>controller.abort(),18000);
  let res, payload;
  try {
    res = await fetch('/api/battle/club/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,scope}),signal:controller.signal});
    payload = await res.json();
  } catch { throw new Error('连接中断，请检查网络后重试'); }
  finally { clearTimeout(timeout); }
  if(res.status===412) {
    invalid=true;
    document.body.classList.add('club-away');
    location.reload();
  }
  if (!res.ok) throw Object.assign(new Error(payload.message || '请稍后重试'),{status:res.status});
  return payload;
}

function urlFor(place,mode,extra={}) {
  const url = new URL('/zh-Hans/games/'+place,location.origin);
  url.search = new URLSearchParams({mode,...extra});
  return url.href;
}
const newId=()=>crypto.randomUUID();
function go(place,mode,extra={}) {
  if(place==='poster' && Object.keys(extra).some(k=>k!=='invite')) {
    const key=newId();
    try {
      sessionStorage.setItem('tracen.transfer.'+key,JSON.stringify({scope,extra,at:Date.now()}));
      extra={import:key,...(extra.invite?{invite:extra.invite}:{})};
    } catch { return toast('设备不允许临时存储，请保存作品后再试'); }
  }
  location.assign(urlFor(place,mode,extra));
}
function restoreImport() {
  if(game!=='poster' || !params.get('import')) return;
  const name='tracen.transfer.'+params.get('import');
  let transfer;
  try { transfer=JSON.parse(sessionStorage.getItem(name));sessionStorage.removeItem(name); } catch {}
  if(transfer?.scope===scope && Date.now()-transfer.at<15*60000) {
    for(const [key,value] of Object.entries(transfer.extra)) if(value!=null) params.set(key,value);
  } else toast('接力内容已过期，请从原作重新带入');
  params.delete('import');
}
function invitationURL(letter) {
  return urlFor(letter.game,letter.mode,{invite:letter.id,...(letter.response ? {response:letter.response} : {})});
}
const sending=new Map();
const invite = {
  current:null,
  async create(data) {
    const target = data.game || game;
    const content={...data,game:target};
    const body=JSON.stringify(content);
    if(sending.has(body)) return sending.get(body);
    const name='pending-create-'+target+'-'+data.mode;
    const last=load(name,null);
    const createId=data.createId || (last?.body===body?last.createId:newId());
    save(name,{body,createId});
    const task=api('create',{...content,createId}).then(({id})=>{
      if(load(name,null)?.createId===createId) save(name,null);
      return invitationURL({game:target,id,mode:data.mode});
    }).finally(()=>sending.delete(body));
    sending.set(body,task);
    return task;
  },
  async reply(reply) {
    const id=this.current.id;
    let result;
    try { result=await api('reply',{id,reply}); }
    catch(error) {
      if(error.status && error.status<500) throw error;
      toast('正在确认是否收到回信');
      result=await api('open',{id});
      if(!result.reply) throw new Error('还没收到回信，选择已保留，请重试');
      toast('已收到回信');
    }
    if(this.current.id===id) Object.assign(this.current,result);
    return result;
  }
};

function sheet(heading,contents) {
  armBack();
  const dlg = document.createElement('dialog');
  dlg.className = 'club-sheet';
  dlg.setAttribute('aria-label',heading);
  dlg.innerHTML = `<header><h2>${esc(heading)}</h2><button aria-label="关闭" class="dismiss"><svg viewBox="0 0 24 24"><path d="m5 5 14 14M5 19 19 5"/></svg></button></header>${contents}`;
  dlg.querySelector('.dismiss').onclick=()=>dlg.close();
  dlg.addEventListener('click',e=>{
    const box=dlg.getBoundingClientRect();
    if(e.target===dlg && (e.clientX<box.left||e.clientX>box.right||e.clientY<box.top||e.clientY>box.bottom)) dlg.close();
  });
  document.body.append(dlg);
  dlg.addEventListener('close',()=>{
    const notice=dlg.querySelector('#notice');
    if(notice) document.body.append(notice);
    dlg.remove();
  },{once:true});
  dlg.showModal();
  return dlg;
}

function share({title,text='',url=location.href,withTitle=false}) {
  const link = new URL(url,location.href).href;
  const copyText=withTitle ? title+' '+link : link;
  const dlg = sheet(title,`<p>${esc(text)}</p><input readonly aria-label="分享链接" value="${esc(copyText)}">
    <div class="club-actions"><button class="copy">${withTitle?'复制成绩和链接':'复制邀请链接'}</button>${navigator.share?'<button class="native">分享</button>':''}</div>
    ${link.includes('invite=')?'<small>从寄出起保留30天。知道链接的人都能打开，可在「回信」里撤回。</small>':''}`);
  const field = dlg.querySelector('input');
  field.onclick=()=>field.select();
  const copy = dlg.querySelector('.copy');
  copy.onclick=async()=>{
    try { await navigator.clipboard.writeText(copyText); copy.textContent='已复制'; }
    catch { field.focus(); field.select(); copy.textContent=document.execCommand('copy')?'已复制':'长按链接复制'; }
  };
  const native=dlg.querySelector('.native');
  if(native) native.onclick=()=>navigator.share({title,text,url:link}).catch(e=>{ if(e.name!=='AbortError') native.textContent='请复制链接'; });
  return new Promise(resolve=>dlg.addEventListener('close',resolve,{once:true}));
}

async function showInbox() {
  const dlg = sheet('我的回信','<div class="club-letters">正在取信…</div>');
  const host = dlg.querySelector('.club-letters');
  let data;
  try { data = await api('inbox'); }
  catch(e) {
    host.innerHTML='<p>'+esc(e.message)+'</p><div class="club-actions"><button>重新取信</button></div>';
    host.querySelector('button').onclick=()=>{dlg.close();showInbox();};
    return;
  }
  if(!dlg.open) return;
  const tabs = {received:'收到的回信',sent:'我的邀请',played:'参与过的'};
  function show(tab) {
    const rows=data[tab];
    host.innerHTML = `<nav>${Object.entries(tabs).map(([id,label])=>`<button aria-pressed="${id===tab}" data-tab="${id}">${label} ${data[id].length}</button>`).join('')}</nav>
      <section>${rows.length?rows.map((row,i)=>`<div><a href="${esc(invitationURL(row))}"><b>${esc(row.title)}</b>
        <small>${pages[row.game][0]}　${new Date(row.created).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}${tab==='sent'?'　'+row.total+' 封回信':''}</small></a>
        ${tab==='sent'?`<button data-send="${i}">再发</button><button data-revoke="${i}">撤回</button>`:''}</div>`).join(''):'<p>还没有信件。</p>'}</section>
      <small>信件保留 30 天。未登录时请用原浏览器查看。</small>`;
    host.onclick=async e=>{
      const btn=e.target.closest('button');
      if(!btn) return;
      const {tab,send,revoke}=btn.dataset;
      if(tab) return show(tab);
      if(send) return share({title:rows[send].title,url:invitationURL(rows[send])});
      if(revoke && confirm('撤回后，原链接和对应回信将一起失效。确定撤回吗？')) {
        try {
          const id=rows[revoke].id;
          btn.disabled=true;
          await api('revoke',{id});
          if(invite.current?.id===id) return go(game,first);
          data=await api('inbox');
          show('sent');
        } catch(err) { btn.disabled=false;btn.textContent='重试';toast(err.message); }
      }
    };
  }
  show(data.received.length?'received':'sent');
  try { localStorage.setItem('tracen.seen.'+scope, String(data.received[0]?.created || 0)); } catch {}
  inbox.classList.remove('unread');
}

function picker(items,song=false) {
  let search;
  return (id,options={},extras={})=>new Promise(resolve=>{
    const used=options.used || extras.used || [];
    const positions=new Map(used.map((key,i)=>[key,used.length===9?'ABC'[Math.floor(i/3)]+(i%3+1):'已选']));
    const entries=items.filter(options.filter || (()=>true));
    const dlg=sheet(options.title || (song?'挑一首歌':'选择角色'),`<input type="search" autofocus placeholder="${song?'输入曲名':'姓名、拼音首字母、假名或英文'}" aria-label="搜索"><section class="club-picker"></section>`);
    const list=dlg.querySelector('section');
    const input=dlg.querySelector('input');
    let choice,composing=false;
    function render() {
      let rows=entries;
      if(input.value.trim()) {
        if (!window.UmaSearch) rows=entries.filter(item=>item.name.includes(input.value));
        else {
          search ??=createSelectionSearch(items.map(item=>({...item,zh:item.zh || item.name,ja:item.jp,label:item.name})),{song});
          const subset=new Set(entries.map(c=>c.id));
          rows=search(input.value).map(hit=>hit.row).filter(c=>subset.has(c.id));
        }
      }
      list.innerHTML=rows.map(c=>`<button ${positions.has(c.id)?'disabled':''} data-id="${esc(c.id)}" aria-pressed="${c.id===id}"><img width="64" height="64" loading="lazy" src="${esc(c.avatar)}" alt=""><span>${esc(c.name)}</span>${positions.has(c.id)?`<small>${positions.get(c.id)}</small>`:''}</button>`).join('') || '<p>没找到，试试换个名字。</p>';
      list.scrollTop=0;
    }
    input.oncompositionstart=()=>{composing=true;};
    input.oncompositionend=()=>{composing=false;render();};
    input.oninput=()=>{if(!composing) render();};
    input.onkeydown=e=>{
      if(composing || e.isComposing || e.keyCode===229) return;
      if(e.key==='ArrowDown' || (e.key==='Enter' && input.value.trim())) {
        e.preventDefault();
        const first=list.querySelector('button:enabled');
        if(e.key==='Enter') first?.click(); else first?.focus();
      }
    };
    dlg.oncancel=e=>{if(composing) e.preventDefault();};
    window.UmaSearch?.ready().then(()=>{
      search=null;
      if(!dlg.open || composing || !input.value.trim()) return;
      const active=document.activeElement?.dataset.id;
      render();
      if(active) list.querySelector('[data-id="'+CSS.escape(active)+'"]')?.focus();
    }).catch(()=>{});
    list.onclick=e=>{
      const button=e.target.closest('[data-id]');
      if(!button || button.disabled) return;
      choice=items.find(c=>c.id===button.dataset.id);
      dlg.close();
    };
    dlg.onclose=()=>resolve(choice || null);
    render();
    input.focus();
  });
}
async function offerRecovery() {
  if(params.has('invite') || params.has('room') || load('old-device-reviewed',false)) return;
  const pattern={
    cup:/^(?:archive-(?:guess|roles|songs|match)|progress-(?:guess|roles|songs|match)|playlist|seen)$/,
    grid:/^(?:completed|blind|(?:day|links)-\d+)$/,
    diner:/^(?:level|lunch\.\d+|tray\.(?:draft|\d+))$/
  }[game];
  if(!pattern) return;
  const prefix='tracen.'+game+'.';
  let names;
  try {
    names=Object.keys(localStorage).filter(name=>name.startsWith(prefix)).map(name=>name.slice(prefix.length))
      .filter(name=>pattern.test(name) && legacy(name)!=null);
  } catch {return;}
  if(!names.length) return;
  const box=sheet('这台设备有旧记录',`<p>旧版没有标注账号。确认是自己的记录后，可以复制到当前身份。原件会保留，已有进度不被替换。</p>
    <div class="club-actions"><button>暂不恢复</button><button data-recover>恢复我的记录</button></div>`);
  box.querySelector('.club-actions').onclick=e=>{
    if(!e.target.matches('button')) return;
    if(e.target.hasAttribute('data-recover')) {
      for(const name of names) {
        const dest=game==='grid' && /-\d+$/.test(name)?name+'-original':name;
        if(load(dest,null)==null && !save(dest,legacy(name))) return;
      }
      save('old-device-reviewed',true);
    }
    box.close();
  };
  return new Promise(resolve=>box.addEventListener('close',resolve,{once:true}));
}

async function start() {
  const css=document.createElement('link');
  css.rel='stylesheet'; css.href=style;
  const ready=new Promise((resolve,reject)=>{css.onload=resolve;css.onerror=()=>reject(new Error('样式暂时无法加载'));});
  document.head.append(css);
  let timeout;
  const [mod,data]=await Promise.race([
    Promise.all([init(),api('start',{game}),ready]),
    new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error('加载超时')),20000);})
  ]).finally(()=>clearTimeout(timeout));
  scope=data.scope || 'device';
  restoreImport();
  armBack();
  await offerRecovery();
  inbox.disabled=false;
  inbox.onclick=showInbox;
  api('inbox').then(({received})=>{
    if(received[0]?.created > Number(localStorage.getItem('tracen.seen.'+scope))) inbox.classList.add('unread');
  }).catch(()=>{});
  if(params.has('invite')) {
    const letter=await api('open',{id:params.get('invite'),response:params.get('response')});
    if(letter.game!==game) throw new Error('请使用原始邀请链接');
    invite.current=letter;
    params.set('mode',letter.mode);
  }
  root.replaceChildren();
  await mod.default({root,mode:params.get('mode') || first,params,...data,api,save,load,legacy,back:fn=>{consume=fn;},esc,share,sheet,toast,invite,go,
    pick:picker(data.characters),pickSong:picker(data.songs,true)});
}
function recheck() {
  if(!scope || scope==='device') { document.body.classList.remove('club-away');return; }
  if(invalid || verifying) return;
  document.body.classList.add('club-away');
  const current=invite.current;
  verifying=(current?api('open',{id:current.id,response:params.get('response')}):api('identity')).then(updated=>{
    if(current && JSON.stringify(current.reply)!==JSON.stringify(updated.reply)) return location.reload();
    document.body.classList.remove('club-away');
  }).catch(error=>{
    if(invalid) return;
    if(error.status===404) return location.reload();
    const box=sheet('连接中断','<p>无法确认当前身份，重新连接后继续。</p><div class="club-actions"><button>重新连接</button></div>');
    box.style.visibility='visible';
    box.querySelector('.dismiss').hidden=true;
    box.querySelector('.club-actions button').onclick=()=>box.close();
    box.onclose=recheck;
  }).finally(()=>{verifying=null;});
}
addEventListener('storage',e=>{
  if(e.key==='uma.battle.theme') applyTheme(e.newValue);
  if(!e.key || /account|auth|session/i.test(e.key)) recheck();
});
addEventListener('pagehide',()=>document.body.classList.add('club-away'));
addEventListener('pageshow',e=>{if(e.persisted) recheck();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden) recheck();});
start().catch(err=>{
  console.error(err);
  root.innerHTML=`<div class="club-splash"><b>${esc(err.status ? err.message : '暂时无法打开，请检查连接后再试。')}</b>
    <div class="club-actions"><button>重新加载</button><a href="/zh-Hans/games/${game}">重新开始</a></div></div>`;
  root.querySelector('button').onclick=()=>location.reload();
});
