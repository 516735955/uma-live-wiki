import { icon, mix, dateText, eventHref, songHref, rules, jacket } from './grid-common.js';

export async function links(ctx) {
  const {api,desk,esc,share,callout,shortStage} = ctx;
  let puzzle = await api('links',{day:ctx.day});
  let savedKey, selected, found, order, seen, advice, inspecting, hints, timeline, chronology, misses, revealed, spotlight;
  const groupCards = index => puzzle.cards.filter(card=>card.group===index);
  const available = () => puzzle.rows.flatMap((_,i)=>found.includes(i)?[]:[i]);
  function chooseShow() {
    const count = i => puzzle.cards.filter(card=>!found.includes(card.group) && card.shows.includes(i)).length;
    return available().sort((a,b)=>count(b)-count(a))[0];
  }
  const eventTitle = (row,i) => `<a href="${eventHref(row)}" rel="noopener" target="_blank">
    <strong>${String.fromCharCode(65+i)}</strong><span>${esc(row.name)}</span>${icon('external')}</a>`;
  function persist() {
    if (savedKey) ctx.save(savedKey,{found,order,seen,hints,misses,chronology,timeline,revealed,spotlight,first:puzzle.cards[0].id});
  }
  function reset(resume,blind=false) {
    savedKey = puzzle.day ? 'links-'+puzzle.day : '';
    const saved = resume && savedKey && ctx.load(savedKey,null);
    const data = saved?.first===puzzle.cards[0].id ? saved : {};
    selected = [];
    found = data.found || [];
    order = data.order || (blind ? mix(puzzle.cards.keys()) : [...puzzle.cards.keys()]);
    seen = data.seen || [];
    inspecting = -1;
    advice = '';
    hints = data.hints || 0;
    misses = data.misses || 0;
    revealed = data.revealed ?? !blind;
    spotlight = available().includes(data.spotlight) ? data.spotlight : chooseShow();
    chronology = data.chronology || false;
    timeline = data.timeline || [];
    render();
  }
  function group(index) {
    const row = puzzle.rows[index];
    return `<div class="g-record">
      <div class="g-discs">${groupCards(index).map(card=>`<a href="${songHref(card)}" target="_blank" rel="noopener" title="${esc(card.name)}">${jacket(card,esc,card.name)}</a>`).join('')}</div>
      <div>${eventTitle({...row,name:shortStage(row.name)},index)}
      <p>${groupCards(index).map(c=>esc(c.name)).join(' / ')}</p></div>
    </div>`;
  }
  function prompt() {
    const card = puzzle.cards[inspecting];
    if (card) return `<div class="g-inspect">
      <button class="g-quiet" data-act="back">收起唱片资料</button>
      <h3><a target="_blank" rel="noopener" href="${songHref(card)}">${esc(card.name)} ${icon('external')}</a></h3>
      <p>本题这几场演出唱过这首歌</p>
      ${card.shows.map(i=>eventTitle(puzzle.rows[i],i)).join('')}
    </div>`;
    return `<div class="g-programs">
      ${revealed ? available().map(i=>{
        const row=puzzle.rows[i];
        return `<div><button data-act="show" data-arg="${i}" aria-pressed="${spotlight===i}" title="${esc(row.name)}">
          <strong>${String.fromCharCode(65+i)}</strong><span>${esc(shortStage(row.name))} · ${row.date.slice(5).replace('-','.')}</span>
        </button><a href="${eventHref(row)}" rel="noopener" target="_blank" aria-label="查看${esc(row.name)}">${icon('external')}</a></div>`;
      }).join('') : ''}
    </div>`;
  }
  function bonus() {
    const order = [...puzzle.rows.keys()].sort((a,b)=>puzzle.rows[a].date.localeCompare(puzzle.rows[b].date));
    const finished = timeline.length===4;
    return `<div class="g-finish">
      ${chronology ? `<h3>把四场演出从早到晚排好</h3><div class="g-dates">${(finished ? order : [0,1,2,3]).map(i=>
        `<button data-act="date" data-arg="${i}" ${finished?'disabled':''} aria-pressed="${timeline.includes(i)}"><strong>${finished?puzzle.rows[i].date:timeline.includes(i)?(timeline.indexOf(i)+1)+' ·':'+'}</strong> ${String.fromCharCode(65+i)} · ${esc(shortStage(puzzle.rows[i].name))}</button>`).join('')}</div>
        <p>${finished?timeline.every((i,n)=>i===order[n])?'顺序全对，连时间线也记住了！':'正确时间线如上，看看哪一场更早。':'点节目名排队，再点已选项可撤回。'}</p>`
        : `<button class="g-soft" data-act="bonus">加赛 · 还记得演出先后吗？</button>`}
      <div class="g-actions">${puzzle.day?`<button data-act="share">${icon('share')}请朋友分组</button>`:'<button data-act="week">回到周题</button>'}
      <button class="g-main" data-act="another">换一盘 ${icon('next')}</button></div>
      <button class="g-quiet" data-act="restart">洗牌，隐藏线索再来</button></div>`;
  }
  function render() {
    const remaining = order.filter(i=>!found.includes(puzzle.cards[i].group));
    desk.innerHTML = `<section class="g-poster">
      <div class="g-toolbar"><b>${icon('links')}${puzzle.day?dateText(puzzle.day)+' 周题':'自由练习'}</b>
      <span class="g-total">${found.length}<small> / 4 组</small></span>
      ${remaining.length?`<button data-act="toggle" aria-pressed="${revealed}">${icon('eye')}${revealed?'隐藏线索':'显示线索'}</button>`:''}
      ${rules(['把同一场唱过的四首歌收成一组。点场次可点亮相关唱片。有些歌唱过不止一场，每首只能用一次。','长按唱片或选中后点放大镜查演出记录，拖动唱片可换位。点场名旁的箭头查看节目单。'])}</div>
      <div class="g-stack">${found.map(group).join('')}</div>
      ${remaining.length ? `<div class="g-vinyl">${remaining.map(i=>{
        const card=puzzle.cards[i];
        const lit = revealed && card.shows.includes(spotlight);
        return `<div><button data-act="select" data-arg="${i}" class="${lit?'lit':''}" draggable="true" aria-label="${esc(card.name)}${lit?'，本场唱过':''}" title="${esc(card.name)}" aria-pressed="${selected.includes(i)}">
          ${jacket(card,esc)}<b>${esc(card.name)}</b>
        </button>
        <button class="g-info" data-act="view" data-arg="${i}" aria-label="查阅${esc(card.name)}">${icon('find')}</button></div>`;
      }).join('')}</div>
      <div class="g-toolbar low"><button data-act="shuffle">${icon('swap')}洗牌</button>
      <button data-act="clear" ${selected.length?'':'disabled'}>取消选择</button>
      <button class="g-main" data-act="submit" ${selected.length===4?'':'disabled'}>收成一组 · ${selected.length}/4</button></div>
      <p class="g-reaction" role="status">${esc(advice)}</p>`:''}
    </section>
    <aside class="g-side">
      ${callout(remaining.length?(revealed?'哪四首留给这场？':'哪四首同台过？'):'全场安可！',remaining.length?'':`试错 ${misses} 次 · 提示与查阅 ${hints} 次`,'satonodiamond')}
      ${remaining.length ? prompt() : bonus()}
      ${remaining.length ? `<div class="g-actions"><button data-act="hint">${icon('help')}提示</button>
        ${puzzle.day ? `<button data-act="share">${icon('share')}邀朋友</button>` : '<button data-act="week">回到周题</button>'}</div>` : ''}
    </aside>`;
    persist();
  }
  function submit() {
    if (selected.length !== 4) return;
    const cards = selected.map(i=>puzzle.cards[i]);
    const key = [...selected].sort((a,b)=>a-b).join(',');
    const group = cards[0].group;
    if (cards.every(c=>c.group===group)) {
      found.push(group);
      if (found.length===3) found.push(available()[0]);
      spotlight=chooseShow();
      selected = [];
      advice = '';
    } else if (seen.includes(key)) {
      advice = '这组已经试过了，换一张看看。';
    } else {
      seen.push(key);
      misses++;
      const local = cards[0].shows.some(i=>cards.every(c=>c.shows.includes(i)));
      const near = cards.find(c=>cards.filter(x=>x.group===c.group).length===3);
      if (near) {
        selected = selected.filter(i=>puzzle.cards[i].group===near.group);
        spotlight = near.group;
        advice = local ? '这首跨场曲得留给别场，给这三首再配一张。' : '三首配对了，再补一张。';
      } else {
        selected=[];
        advice = local ? '确实同台过，但剩下的歌就分不完了。换一场试试。' : '这四首分属不同组，换个组合试试。';
      }
    }
  }
  function inspect(i) {
    inspecting = i;
    hints++;
    render();
    if (innerWidth<=800) desk.querySelector('.g-inspect')?.scrollIntoView({block:'nearest'});
  }
  ctx.onAction((act,arg)=>{
    const i=Number(arg);
    if (act==='week') return ctx.go('grid','links');
    if (act==='another') return api('practice',{links:true}).then(next=>{puzzle=next;reset(false);});
    if (act==='share') return share({title:'特雷森 · 关系连连看',
      text:'十六首歌，四场演出。你最先认出哪一组？',url:location.origin+location.pathname+'?mode=links&day='+puzzle.day});
    if (act==='restart') return reset(false,true);
    if (act==='view') return inspect(i);
    inspecting=-1;
    advice='';
    if (act==='select') {
      if (selected.includes(i)) selected=selected.filter(n=>n!==i);
      else if (selected.length<4) selected.push(i);
      else advice='已经选了四张，先点一张取消吧。';
    }
    if (act==='submit') submit();
    if (act==='clear') selected=[];
    if (act==='shuffle') order=mix(order);
    if (act==='show') spotlight=i;
    if (act==='toggle') revealed=!revealed;
    if (act==='bonus') chronology=true;
    if (act==='date') timeline = timeline.includes(i)?timeline.filter(x=>x!==i):[...timeline,i];
    if (act==='hint') {
      const matching = group=>selected.filter(i=>puzzle.cards[i].group===group);
      if (!revealed) spotlight=available().sort((a,b)=>matching(b).length-matching(a).length)[0];
      const peers = puzzle.cards.flatMap((c,index)=>c.group===spotlight?[index]:[]);
      const kept = matching(spotlight);
      selected = [...kept,...mix(peers.filter(i=>!kept.includes(i)))].slice(0,Math.max(2,kept.length));
      hints++;
      advice=selected.length===2?'这两首是同一组，试着找到剩下两首。':'这几首是同一组。';
    }
    render();
    if (act==='back' || act==='hint') desk.querySelector('.g-poster').scrollIntoView({block:'nearest'});
    else if (act==='bonus' || act==='date' || !available().length) desk.querySelector('.g-finish').scrollIntoView({block:'nearest'});
    else if (advice) desk.querySelector('.g-reaction')?.scrollIntoView({block:'nearest'});
  });
  let drag,press;
  desk.ondragstart = e=>{ clearTimeout(press); drag=Number(e.target.closest('[data-act=select]')?.dataset.arg); };
  desk.ondragover = e=>e.preventDefault();
  desk.ondrop = e=>{
    e.preventDefault();
    const to=Number(e.target.closest('[data-act=select]')?.dataset.arg);
    const a=order.indexOf(drag),b=order.indexOf(to);
    if (a<0 || b<0) return;
    [order[a],order[b]]=[order[b],order[a]];
    render();
  };
  desk.onpointerdown = e=>{
    const target=e.target.closest('[data-act=select]');
    if (target) press=setTimeout(()=>inspect(Number(target.dataset.arg)),460);
  };
  desk.onpointerup = desk.onpointercancel = desk.onpointerleave = ()=>clearTimeout(press);
  reset(true);
}
