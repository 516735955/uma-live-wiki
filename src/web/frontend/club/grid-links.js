import { icon, mix, dateText, eventHref, songHref, rules, jacket } from './grid-common.js';

export async function links(ctx) {
  const {api,desk,esc,share,callout} = ctx;
  let puzzle = await api('links',{day:ctx.day});
  let savedKey, selected, found, order, seen, advice, inspecting, hints, timeline, chronology, misses, revealed;
  const groupCards = index => puzzle.cards.filter(card=>card.group===index);
  const eventTitle = (row,i) => `<a href="${eventHref(row)}" rel="noopener" target="_blank">
    <strong>${String.fromCharCode(65+i)}</strong><span>${esc(row.name)}</span>${icon('external')}</a>`;
  function persist() {
    if (savedKey) ctx.save(savedKey,{found,order,seen,hints,misses,chronology,timeline,revealed,first:puzzle.cards[0].id});
  }
  function reset(resume) {
    savedKey = puzzle.day ? 'links-'+puzzle.day : '';
    const saved = resume && savedKey && ctx.load(savedKey,null);
    const data = saved?.first===puzzle.cards[0].id ? saved : {};
    selected = [];
    found = data.found || [];
    order = data.order || puzzle.cards.map((_,i)=>i);
    seen = data.seen || [];
    inspecting = -1;
    advice = '';
    hints = data.hints || 0;
    misses = data.misses || 0;
    revealed = data.revealed ?? true;
    chronology = data.chronology || false;
    timeline = data.timeline || [];
    render();
  }
  function group(index) {
    const row = puzzle.rows[index];
    return `<div class="g-record">
      <div class="g-discs">${groupCards(index).map(card=>`<a href="${songHref(card)}" target="_blank" rel="noopener" title="${esc(card.name)}">${jacket(card,esc,card.name)}</a>`).join('')}</div>
      <div>${eventTitle(row,index)}${timeline.length===4?`<small>${row.date}</small>`:''}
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
    const open = puzzle.rows.flatMap((row,i)=>found.includes(i)?[]:[eventTitle(row,i)]);
    return `<div class="g-programs">
      <button data-act="toggle" aria-label="${revealed?'隐藏':'展开'}节目单" aria-expanded="${revealed}">节目单 ${icon('eye')}</button>
      ${revealed ? open.join('') : '<p>场名已隐藏，点上方可展开。</p>'}
    </div>`;
  }
  function bonus() {
    const order = [...puzzle.rows.keys()].sort((a,b)=>puzzle.rows[a].date.localeCompare(puzzle.rows[b].date));
    const finished = timeline.length===4;
    return `<div class="g-finish">
      <h3>${chronology?'把四场演出从早到晚排好':'四场节目单都齐了！'}</h3>
      ${chronology ? `<div class="g-dates">${(finished ? order : [...timeline,...[0,1,2,3].filter(i=>!timeline.includes(i))]).map(i=>
        `<button data-act="date" data-arg="${i}" ${finished?'disabled':''} aria-pressed="${timeline.includes(i)}"><strong>${finished?puzzle.rows[i].date:timeline.includes(i)?(timeline.indexOf(i)+1)+' ·':'+'}</strong> ${esc(puzzle.rows[i].name)}</button>`).join('')}</div>
        <p>${finished?timeline.every((i,n)=>i===order[n])?'顺序全对，连时间线也记住了！':'正确时间线如上，看看哪一场更早。':'点节目名排队，再点已选项可撤回。'}</p>`
        : `<p>你从《${esc(groupCards(found[0])[0].name)}》这组找到了突破口。补一题，还记得演出先后吗？</p>
          <button class="g-soft" data-act="bonus">试试演出时间线</button>`}
      <div class="g-actions">${puzzle.day?`<button data-act="share">${icon('share')}请朋友分组</button>`:''}
      <button class="g-main" data-act="another">换一盘 ${icon('next')}</button></div>
      <button class="g-quiet" data-act="restart">重排这四场</button></div>`;
  }
  function render() {
    const remaining = order.filter(i=>!found.includes(puzzle.cards[i].group));
    desk.innerHTML = `<section class="g-poster">
      <div class="g-toolbar"><b>${icon('links')}${puzzle.day?dateText(puzzle.day)+' 周题':'自由练习'}</b>
      <span class="g-total">${found.length}<small> / 4 组</small></span>
      ${rules(['找出同场演唱过的四首歌，分成四组。每首歌只能使用一次，有些歌在多场演出中都出现过。','长按唱片或选中后点放大镜查演出记录，拖动唱片可换位。点场名打开原始节目单。'])}</div>
      <div class="g-stack">${found.map(group).join('')}</div>
      ${remaining.length ? `<div class="g-vinyl">${remaining.map(i=>{
        const card=puzzle.cards[i];
        return `<div><button data-act="select" data-arg="${i}" draggable="true" aria-label="${esc(card.name)}" title="${esc(card.name)}" aria-pressed="${selected.includes(i)}">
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
      ${callout(remaining.length?'哪四首同台过？':'全场安可！',remaining.length?'':`试错 ${misses} 次 · 提示与查阅 ${hints} 次`,'satonodiamond')}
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
      selected = [];
      advice = '收录成功！这四首属于 '+puzzle.rows[group].name+'。';
    } else if (seen.includes(key)) {
      advice = '这组已经试过了，换一张看看。';
    } else {
      seen.push(key);
      misses++;
      const local = cards[0].shows.some(i=>cards.every(c=>c.shows.includes(i)));
      const near = cards.some(c=>cards.filter(x=>x.group===c.group).length===3);
      advice = local ? '确实同台过，但剩下的歌就分不完了。看看跨场曲。' :
        near?'有三首走在一起，再换一张试试。':'这四首还不能归在一场，换组看看。';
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
    if (act==='restart') return reset(false);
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
    if (act==='toggle') revealed=!revealed;
    if (act==='bonus') chronology=true;
    if (act==='date') timeline = timeline.includes(i)?timeline.filter(x=>x!==i):[...timeline,i];
    if (act==='hint') {
      const first = puzzle.cards.find(card=>!found.includes(card.group) && card.shows.filter(n=>!found.includes(n)).length===1);
      if (first) {
        const peers = puzzle.cards.flatMap((c,index)=>c.group===first.group ? [index]:[]);
        selected = mix(peers).slice(0,2);
        hints++;
        advice='这两首是同一组，试着找到剩下两首。';
      }
    }
    render();
    if (act==='back' || act==='hint') desk.querySelector('.g-poster').scrollIntoView({block:'nearest'});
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
