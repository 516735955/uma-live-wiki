import { daily } from './grid-daily.js';
import { duel } from './grid-duel.js';
import { links } from './grid-links.js';

import { icon, cellLabel, eventHref, songHref } from './grid-common.js';

const modes = {daily:'每日九宫格',duel:'双人抢格',links:'关系连连看'};
const modeViews = {daily,duel,links};

function shortStage(name) {
  const event = /^(\d+(?:st|nd|rd|th))\s*EVENT/i.exec(name);
  const venue = name.match(/(?:东京|横滨|大阪|名古屋|爱知|埼玉|春季|秋季|幕张)(?=公演)/)?.[0];
  const tour = name.match(/(?:WISH|GAZE|YELL|NEW GATE|EXTRA)/)?.[0];
  if (event) return [event[1], venue || tour].filter(Boolean).join(' ');
  return name.split(' · ')[0].replace(/^\d{4}(?:年(?!终))?/,'').replace(/赛马娘 Pretty Derby/g,'赛马娘');
}

export default async function mount(ctx) {
  const {root,esc,characters,toast} = ctx;
  const mode = Object.hasOwn(modes,ctx.mode) ? ctx.mode : 'daily';
  const people = new Map(characters.map(p => [p.id,p]));
  const paramDay = ctx.invite.current?.publicData?.day ?? ctx.params.get('day');
  const day = paramDay && /^\d+$/.test(paramDay) ? Number(paramDay) : undefined;
  root.innerHTML = `<div class="g-stage">
    <nav class="g-tabs" aria-label="选择玩法">${Object.entries(modes).map(([id,label]) =>
      `<a href="?mode=${id}" ${mode === id ? 'aria-current="page"' : ''}>${icon(id)}${label}</a>`).join('')}</nav>
    <section id="g-desk" aria-label="${modes[mode]}"><div class="club-splash" role="status"><i></i>正在核对节目单…</div></section>
  </div>`;
  const desk = root.querySelector('#g-desk');
  const api = (action,data) => ctx.api('grid/'+action,data);
  function onAction(handler) {
    desk.onclick = async e => {
      const button = e.target.closest('[data-act]');
      if (!button || button.disabled || desk.inert) return;
      try { await handler(button.dataset.act,button.dataset.arg,button); }
      catch(error) { toast(error.message); }
    };
  }

  function boardView(board,slots,active,{marks=[],line=[],available=[],locked=[],selected=-1}={}) {
    return `<div class="g-board">
      <div class="g-cross">${icon('note')}<b>曲目</b><span>场次</span></div>
      ${board.songs.map((song,i)=>`<a class="g-song ${active >= 0 && i===active%3?'focus':''}"
        href="${songHref(song)}" target="_blank" rel="noopener" title="${esc(song.name)}">
        ${song.cover ? `<img src="${esc(song.cover)}" alt="">` : icon('note')}<b>${esc(song.name)}</b></a>`).join('')}
      ${board.rows.map((row,r) => `<a class="g-show ${r===Math.floor(active/3)?'focus':''}" href="${eventHref(row)}" target="_blank" rel="noopener" title="${esc(row.name)}">
        <em>${String.fromCharCode(65+r)}</em><span>${row.date.slice(0,4)}</span><strong>${row.date.slice(5).replace('-','.')}</strong>
        <small>${esc(shortStage(row.name))}</small></a>
        ${[0,1,2].map(c=>{
          const i = r*3+c, p = people.get(slots[i]), mark = marks[i];
          const flags = [p?'filled':'',mark===0?'red':mark===1?'blue':'',line.includes(i)?'win':'',
            i === selected?'moving':'',available.includes(i)?'target':'',locked.includes(i)?'locked':''].join(' ');
          return `<button class="g-cell ${flags}" data-act="cell" data-arg="${i}" aria-label="${cellLabel(i)}，${esc(row.date+' '+board.songs[c].name+'，'+(p?.name || '待选'))}"
            aria-pressed="${i===active}" ${locked.includes(i)?'disabled':''}>
            <small>${cellLabel(i)}</small>${p ? `<img alt="" src="${esc(p.avatar)}"><b>${esc(p.name)}</b>` : icon(available.includes(i)?'move':'plus')}
            ${mark===0||mark===1?`<em>${mark===0?'红':'蓝'}</em>`:''}</button>`;
        }).join('')}`).join('')}
    </div>`;
  }

  function callout(title,line,character='mejiromcqueen') {
    const guest = people.get(character) || characters[0];
    return `<div class="g-marquee" data-cast="${esc(character)}"><div><h2>${esc(title)}</h2><p>${esc(line)}</p></div>
      <img src="${esc(guest.art)}" alt=""></div>`;
  }
  function evidence(board,i) {
    const row=board.rows[Math.floor(i/3)],song=board.songs[i%3];
    return `<div class="g-evidence"><strong>${cellLabel(i)}</strong><div>
      <a target="_blank" rel="noopener" href="${eventHref(row)}"><span>${esc(row.name)}</span> ${icon('external')}</a>
      <p>谁在这场唱过<a target="_blank" rel="noopener" href="${songHref(song)}">《${esc(song.name)}》</a>？</p>
    </div></div>`;
  }
  function candidates(ids,selected) {
    return `<div class="g-candidates">${ids.map(id => {
      const p=people.get(id);
      return `<button data-act="answer" data-arg="${esc(id)}" aria-pressed="${selected===id}">
        <img src="${esc(p.avatar)}" alt=""><b>${esc(p.name)}</b></button>`;
    }).join('')}</div>`;
  }
  await modeViews[mode]({...ctx,desk,mode,day,people,api,onAction,boardView,callout,evidence,candidates});
}
