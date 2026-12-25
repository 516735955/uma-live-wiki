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
const inbox = document.querySelector('.club-bar button');
document.body.dataset.game = game;
const insignia = {
  cup: '<path fill="#ffe6a2" d="M8 6H3q1 13 9 12m12-12h5q-1 13-9 12"/><path fill="#eaa352" d="M8 4h16q0 13-8 16-8-3-8-16ZM16 20v6m-6 1h12"/><path fill="#fff7ba" d="m16 6 1.5 3.8 4 .3-3.1 2.7 1 4-3.4-2.2-3.4 2.2 1-4-3.1-2.7 4-.3Z" stroke="none"/>',
  grid:'<rect x="4" y="4" width="24" height="24" rx="5" fill="#d8f1dd"/><path d="M12 4v24m8-24v24M4 12h24M4 20h24"/><circle cx="20" cy="12" r="6" fill="#fbd779"/><path d="m17 12 2 2 4-4"/>',
  diner:'<path fill="#f3ab50" d="M3 21h26l-4 5H7Z"/><path fill="#fff1bc" d="M5 21a11 11 0 1 1 22 0Z"/><path d="M14 6a2 2 0 1 1 4 0l-1 4h-2Z" fill="#e86339"/><path d="M9 19q1-4 5-5" stroke="white"/>',
  coach:'<path d="M6 4h19v24H6q-2 0-2-3V7q0-3 2-3Z" fill="#fff0cc"/><path d="M9 4v24M14 10h7"/><path fill="#ef9986" d="m14 20 12-12 3 3-12 12-5 2Z"/>',
  poster:'<rect x="4" y="5" width="21" height="24" rx="2" fill="#ffcf85" transform="rotate(-8 14 17)"/><path fill="#fff9eb" d="M8 4h20v24H8z"/><path fill="#ab9ad2" d="m18 7 2 6 5 2-5 2-2 5-2-5-5-2 5-2Z"/><path d="M13 25h10"/>'
};
document.querySelector('h1').innerHTML = `<svg aria-hidden="true" class="club-emblem" viewBox="0 0 32 32">${insignia[game]}</svg>${title}`;
document.title = title+' · 特雷森内测';
device.connect(type=>{
  if(type==='connected') device.post('edge',getComputedStyle(document.body).getPropertyValue('--hall-paper').trim());
  if(type==='back') {
    const last = [...document.querySelectorAll('dialog[open]')].pop();
    if (last) last.close();
    else location.assign(home.href);
  }
});
const esc = value => String(value ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const keyFor = key => 'tracen.'+game+'.'+key;
function load(key,fallback) {
  try { return JSON.parse(localStorage.getItem(keyFor(key))) ?? fallback; } catch { return fallback; }
}
function save(key,value) {
  try { localStorage.setItem(keyFor(key), JSON.stringify(value)); }
  catch { toast('设备空间不足，本次进度只能在当前页使用'); }
}
let timer;
function toast(text) {
  const notice = document.getElementById('notice');
  notice.textContent = text;
  notice.hidden = false;
  clearTimeout(timer);
  timer = setTimeout(()=>notice.hidden=true,3200);
}

async function api(action,data={}) {
  const controller = new AbortController();
  const timeout = setTimeout(()=>controller.abort(),18000);
  let res, payload;
  try {
    res = await fetch('/api/battle/club/'+action,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:controller.signal});
    payload = await res.json();
  } catch { throw new Error('连接中断，请检查网络后重试'); }
  finally { clearTimeout(timeout); }
  if (!res.ok) throw Object.assign(new Error(payload.message || '请稍后重试'),{status:res.status});
  return payload;
}

function urlFor(place,mode,extra={}) {
  const url = new URL('/zh-Hans/games/'+place,location.origin);
  url.search = new URLSearchParams({mode,...extra});
  return url.href;
}
const go = (...args)=>location.assign(urlFor(...args));
function invitationURL(letter) {
  return urlFor(letter.game,letter.mode,{invite:letter.id,...(letter.response ? {response:letter.response} : {})});
}
const invite = {
  current:null,
  async create(data) {
    const target = data.game || game;
    const {id} = await api('create',{...data,game:target});
    return invitationURL({game:target,id,mode:data.mode});
  },
  async reply(reply) {
    const result = await api('reply',{id:this.current.id,reply});
    Object.assign(this.current,result);
    return result;
  }
};

function sheet(heading,contents) {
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
  dlg.addEventListener('close',()=>dlg.remove(),{once:true});
  dlg.showModal();
  return dlg;
}

function share({title,text='',url=location.href,withTitle=false}) {
  const link = new URL(url,location.href).href;
  const copyText=withTitle ? title+' '+link : link;
  const dlg = sheet(title,`<p>${esc(text)}</p><input readonly aria-label="分享链接" value="${esc(copyText)}">
    <div class="club-actions"><button class="copy">${withTitle?'复制成绩和链接':'复制邀请链接'}</button>${navigator.share?'<button class="native">分享</button>':''}</div>
    ${link.includes('invite=')?'<small>邀请 30 天有效，可在「回信」中撤回。</small>':''}`);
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
  catch(e) { host.textContent=e.message; return; }
  const tabs = {received:'收到的回信',sent:'我的邀请',played:'参与过的'};
  function show(tab) {
    const rows=data[tab];
    host.innerHTML = `<nav>${Object.entries(tabs).map(([id,label])=>`<button aria-pressed="${id===tab}" data-tab="${id}">${label} ${data[id].length}</button>`).join('')}</nav>
      <section>${rows.length?rows.map((row,i)=>`<div><a href="${esc(invitationURL(row))}"><b>${esc(row.title)}</b>
        <small>${pages[row.game][0]} · ${new Date(row.created).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}${tab==='sent'?' · '+row.total+' 封回信':''}</small></a>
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
          await api('revoke',{id});
          if(invite.current?.id===id) return go(game,first);
          data=await api('inbox');
          show('sent');
        } catch(err) { btn.textContent='重试'; }
      }
    };
  }
  show(data.received.length?'received':'sent');
  try { localStorage.setItem('tracen.seen', String(Date.now())); } catch {}
  inbox.classList.remove('unread');
}

function picker(items,song=false) {
  let search;
  return (id,options={})=>new Promise(resolve=>{
    const entries=items.filter(options.filter || (()=>true));
    const dlg=sheet(options.title || (song?'挑一首歌':'选择角色'),`<input type="search" autofocus placeholder="${song?'输入曲名':'姓名、拼音首字母、假名或英文'}" aria-label="搜索"><section class="club-picker"></section>`);
    const list=dlg.querySelector('section');
    const input=dlg.querySelector('input');
    let choice;
    function render() {
      let rows=entries;
      if(input.value.trim()) {
        search ??=createSelectionSearch(items.map(item=>({...item,zh:item.zh || item.name,ja:item.jp,label:item.name})),{song});
        const subset=new Set(entries.map(c=>c.id));
        rows=search(input.value).map(hit=>hit.row).filter(c=>subset.has(c.id));
      }
      list.innerHTML=rows.map(c=>`<button data-id="${esc(c.id)}" aria-pressed="${c.id===id}"><img width="64" height="64" loading="lazy" src="${esc(c.avatar)}" alt=""><span>${esc(c.name)}</span></button>`).join('') || '<p>没找到，试试换个名字。</p>';
      list.scrollTop=0;
    }
    input.oninput=render;
    list.onclick=e=>{
      const button=e.target.closest('[data-id]');
      if(!button) return;
      choice=items.find(c=>c.id===button.dataset.id);
      dlg.close();
    };
    dlg.onclose=()=>resolve(choice || null);
    render();
    input.focus();
  });
}
async function start() {
  const css=document.createElement('link');
  css.rel='stylesheet'; css.href=style;
  const ready=new Promise((resolve,reject)=>{css.onload=resolve;css.onerror=()=>reject(new Error('样式暂时无法加载'));});
  document.head.append(css);
  const [mod,data]=await Promise.all([init(),api('start',{game}),ready]);
  inbox.disabled=false;
  inbox.onclick=showInbox;
  api('inbox').then(({received})=>{
    if(received[0]?.created > Number(localStorage.getItem('tracen.seen'))) inbox.classList.add('unread');
  }).catch(()=>{});
  if(params.has('invite')) {
    const letter=await api('open',{id:params.get('invite'),response:params.get('response')});
    if(letter.game!==game) throw new Error('请使用原始邀请链接');
    invite.current=letter;
    params.set('mode',letter.mode);
  }
  root.replaceChildren();
  await mod.default({root,mode:params.get('mode') || first,params,...data,api,save,load,esc,share,sheet,toast,invite,go,
    pick:picker(data.characters),pickSong:picker(data.songs,true)});
}
start().catch(err=>{
  console.error(err);
  root.innerHTML=`<div class="club-splash"><b>${esc(err.status ? err.message : '暂时无法打开，请检查连接后再试。')}</b>
    <div class="club-actions"><button>重新加载</button><a href="/zh-Hans/games/${game}">重新开始</a></div></div>`;
  root.querySelector('button').onclick=()=>location.reload();
});
