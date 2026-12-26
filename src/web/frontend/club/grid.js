import { daily } from './grid-daily.js';
import { duel } from './grid-duel.js';
import { links } from './grid-links.js';

import { artwork, icon, cellLabel, eventHref, songHref, jacket } from './grid-common.js';

const modes = {daily:'每日九宫格',duel:'双人抢格',links:'关系连连看'};
const modeViews = {daily,duel,links};

function shortStage(name) {
  const event = /^(\d+(?:st|nd|rd|th))\s*EVENT/i.exec(name);
  const venue = name.match(/(?:东京|横滨|大阪|名古屋|爱知|埼玉|春季|秋季|幕张)(?=公演)/)?.[0];
  const tour = name.match(/(?:WISH|GAZE|YELL|NEW GATE|EXTRA)/)?.[0];
  if (event) return [event[1], venue || tour].filter(Boolean).join(' ');
  if (/^(?:STARTING GATE|ANIMATION DERBY)/.test(name)) return name.split(' 发售')[0];
  return name.split(/ · |（(?:DAY|本公演)/)[0].replace(/^\d{4}(?:年(?!终))?|\s*\d{4}$/g,'').replace(/赛马娘 Pretty Derby/g,'赛马娘');
}

export default async function mount(ctx) {
  const {root,esc,characters,toast} = ctx;
  const mode = Object.hasOwn(modes,ctx.mode) ? ctx.mode : 'daily';
  const people = new Map(characters.map(p => [p.id,p]));
  const images = artwork(people);
  const paramDay = ctx.invite.current?.publicData?.day ?? ctx.params.get('day');
  const day = paramDay && /^\d+$/.test(paramDay) ? Number(paramDay) : undefined;
  root.innerHTML = `<div class="g-stage" data-mode="${mode}">
    <nav class="g-tabs" aria-label="选择玩法">${Object.entries(modes).map(([id,label]) =>
      `<a href="?mode=${id}" ${mode === id ? 'aria-current="page"' : ''}>${icon(id)}${label}</a>`).join('')}</nav>
    <section id="g-desk" aria-label="${modes[mode]}"><div class="club-splash" role="status"><i></i>正在核对节目单</div></section>
  </div>`;
  const desk = root.querySelector('#g-desk');
  const nav = root.querySelector('.g-tabs');
  let leave;
  nav.addEventListener('click',async e=>{
    const link=e.target.closest('a');
    if (!link || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    if (link.hasAttribute('aria-current')) return;
    if (!leave || await leave()) location.assign(link.href);
  });
  const title = document.querySelector('.club-bar h1');
  const compact = matchMedia('(max-height:655px)');
  function fit() {
    if (compact.matches) title.append(nav);
    else root.firstElementChild.prepend(nav);
    title.classList.toggle('g-compact',compact.matches);
  }
  fit();
  compact.addEventListener?.('change',fit);
  desk.addEventListener('load',({target})=>{
    if (target.matches('.g-marquee img,.g-rivals img')) target.classList.add('ready');
  },true);
  desk.addEventListener('error',({target})=>{
    if (!target.dataset.original) {
      if (target.closest('.g-marquee,.g-rivals')) target.hidden=true;
      return;
    }
    target.classList.remove('g-bust');
    target.src=target.dataset.original;
    delete target.dataset.original;
  },true);
  function previewCell(button) {
    const index = button ? Number(button.dataset.arg) : -1;
    desk.querySelectorAll('.g-show').forEach((row,r)=>row.classList.toggle('preview',r===Math.floor(index/3)));
    desk.querySelectorAll('.g-song').forEach((song,c)=>song.classList.toggle('preview',c===index%3));
  }
  desk.addEventListener('pointerover',e=>{
    if (e.pointerType==='mouse') previewCell(e.target.closest('.g-cell:not(:disabled)'));
  });
  desk.addEventListener('pointerleave',()=>previewCell());
  desk.addEventListener('focusin',e=>previewCell(e.target.closest('.g-cell:focus-visible')));
  const api = (action,data) => ctx.api('grid/'+action,data);
  function back(fn) {
    ctx.back(fn);
    document.addEventListener('keydown',event=>{
      if (event.key==='Escape' && !event.isComposing && !event.repeat && !document.querySelector('dialog[open]') && fn()) event.preventDefault();
    });
  }
  function onAction(handler, timed=[]) {
    const invoke = async (e,button) => {
      if (!button || button.disabled || !button.isConnected || desk.inert) return;
      if (button.dataset.act==='rules') {
        ctx.sheet('玩法说明',button.nextElementSibling.innerHTML);
        return;
      }
      try { await handler(button.dataset.act,button.dataset.arg,button,e); }
      catch(error) { if (desk.isConnected) toast(error.status ? error.message : '暂时没能完成，请再试一次'); }
      if (!e.detail && !button.isConnected && document.activeElement===document.body) {
        const replacement = [...desk.querySelectorAll('[data-act]')].find(item=>
          item.dataset.act===button.dataset.act && item.dataset.arg===button.dataset.arg && !item.disabled);
        (replacement || desk.querySelector('.g-candidates button,.g-main:not(:disabled)'))?.focus({preventScroll:true});
      }
    };
    let suppressClick=false;
    const instant = e=>{
      suppressClick=false;
      const button=e.target.closest('[data-act]');
      if (!button || !timed.includes(button.dataset.act) || e.isComposing) return;
      if (e.type==='keydown' && (!['Enter',' '].includes(e.key) || e.repeat)) return;
      if (e.type==='pointerdown' && (!e.isPrimary || e.button)) return;
      suppressClick=e.type==='pointerdown';
      if (suppressClick) desk.setPointerCapture?.(e.pointerId);
      e.preventDefault();
      invoke(e,button);
    };
    desk.addEventListener('pointerdown',instant);
    desk.addEventListener('keydown',instant);
    desk.onclick = e=>{
      if (suppressClick && e.detail) {
        suppressClick=false;
        e.preventDefault();
        return;
      }
      const button=e.target.closest('[data-act]');
      if (button && (!e.detail || !timed.includes(button.dataset.act))) invoke(e,button);
    };
  }

  function boardView(board,slots,active,{marks=[],line=[],available=[],locked=[],selected=-1,labels=false,sources=[],blocked=[],clues=[]}={}) {
    const point=i=>(i%3*2+1)+','+(Math.floor(i/3)*2+1);
    const streak=line.length===3?`<svg class="g-streak" viewBox="0 0 6 6" preserveAspectRatio="none" aria-hidden="true">
      <path d="M${point(line[0])}L${point(line[2])}" vector-effect="non-scaling-stroke"/></svg>`:'';
    return `<div class="g-board">${streak}
      <div class="g-cross"><b>曲目</b><span>场次</span></div>
      ${board.songs.map((song,i)=>`<a class="g-song ${active >= 0 && i===active%3?'focus':''}"
        href="${songHref(song)}" target="_blank" rel="noopener" aria-label="${esc(song.name)}">
        <span class="g-jacket">${jacket(song,esc)}</span><b>${esc(song.name)}</b></a>`).join('')}
      ${board.rows.map((row,r) => `<a class="g-show ${r===Math.floor(active/3)?'focus':''}" href="${eventHref(row)}" target="_blank" rel="noopener" aria-label="${esc(row.name)}">
        <span>${row.date.slice(0,4)}</span><strong>${row.date.slice(5).replace('-','.')}</strong>
        <small>${esc(shortStage(row.name))}</small></a>
        ${[0,1,2].map(c=>{
          const i = r*3+c, p = people.get(slots[i]), mark = marks[i], clue=clues[i];
          const flags = [p?'filled':'',mark===0?'red':mark===1?'blue':'',line.includes(i)?'win':'',
            i === selected?'moving':'',available.includes(i)?'target':'',locked.includes(i)?'locked':'',sources.includes(i)?'source':'',blocked.includes(i)?'blocked':''].join(' ');
          return `<button class="g-cell ${flags} ${clue?.state || ''}" data-act="cell" data-arg="${i}" aria-label="${cellLabel(i)}，${esc(row.date+' '+board.songs[c].name+'，'+(p?.name || (blocked.includes(i)?'无人可选':clue?.label || '待选')))}"
            aria-pressed="${i===active}" ${locked.includes(i)||blocked.includes(i)?'disabled':''}>
            ${p ? `<img draggable="false" alt="" src="${esc(p.avatar)}"><b>${esc(p.name)}</b>` : blocked.includes(i)?'<b>无人可选</b>':clue?.content || icon(available.includes(i)?(selected>=0?'move':'mic'):i===active?'mic':'plus')}
            ${p && available.includes(i)?icon('swap'):sources.includes(i)?icon('move'):''}
            ${labels||selected>=0?`<small>${cellLabel(i)}</small>`:''}
            ${mark===0||mark===1?`<em>${mark===0?'红':'蓝'}</em>`:''}</button>`;
        }).join('')}`).join('')}
    </div>`;
  }

  function callout(title,line,character='mejiromcqueen') {
    const guest = people.get(character);
    const portrait = guest?.costumeHD || guest?.schoolHD;
    return `<div class="g-marquee ${[...title+(line||'')].length>25?'long':''}" role="status" data-cast="${esc(character)}"><div><h2>${esc(title)}</h2>${line?`<p>${esc(line)}</p>`:''}</div>
      ${guest?`<img ${portrait?`class="g-bust" data-original="${esc(guest.art)}"`:''} src="${esc(portrait || guest.art)}" alt="">`:''}</div>`;
  }
  function candidates(ids,selected,clue) {
    return `<div class="g-candidates" style="--choices:${ids.length || 1}">${ids.map(id => {
      const p=people.get(id);
      return `<button data-act="answer" data-arg="${esc(id)}" aria-pressed="${selected===id}">
        <span><img src="${esc(p.avatar)}" alt=""></span><b>${esc(p.name)}</b>${clue?clue(id):''}</button>`;
    }).join('')}</div>`;
  }
  function question(board,i) {
    const row=board.rows[Math.floor(i/3)];
    const when=row.date.slice(5).split('-').map(Number);
    const year=board.rows.some(other=>other!==row && other.date.slice(5)===row.date.slice(5)) ? row.date.slice(0,4)+'年' : '';
    return '谁在'+year+when[0]+'月'+when[1]+'日唱过《'+board.songs[i%3].name+'》？';
  }
  function confirmAction(text,label) {
    return new Promise(resolve=>{
      const dlg=ctx.sheet(text,`<div class="club-actions"><button>取消</button><button>${esc(label)}</button></div>`);
      const [cancel,proceed]=dlg.querySelectorAll('.club-actions button');
      cancel.onclick=()=>dlg.close();
      proceed.onclick=()=>dlg.close('yes');
      dlg.onclose=()=>resolve(dlg.returnValue==='yes');
    });
  }
  await modeViews[mode]({...ctx,desk,images,question,confirmAction,mode,day,people,api,onAction,boardView,callout,back,onLeave:fn=>{leave=fn;},candidates,shortStage});
}
