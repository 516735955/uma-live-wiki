import { icon, mix, dateText, eventHref, songHref, rules, jacket, gesture } from './grid-common.js';
import { partitions } from './grid-rules.js';

export async function links(ctx) {
  const {api,desk,esc,share,callout,shortStage,images} = ctx;
  let puzzle, cards, key, selected, found, order, seen, advice, hints, timeline, chronology, revealed, spotlight;
  let plan, busy=false, unsafe=false, trap;
  const letter = i=>String.fromCharCode(65+i);
  const byId = id=>cards.get(id);
  const used = () => found.flat();
  const available = () => puzzle.rows.flatMap((_,i)=>used().includes(plan[i][0])?[]:[i]);
  const members = group => group.map(byId);
  const belongs = (ids,i)=>members(ids).every(card=>card.shows.includes(i));
  const liveShows=card=>card.shows.filter(i=>available().includes(i));
  const playable=i=>puzzle.cards.filter(c=>!used().includes(c.id) && c.shows.includes(i));
  const validIds = (ids,count=4)=>Array.isArray(ids) && ids.length<=count &&
    new Set(ids).size===ids.length && ids.every(id=>cards.has(id));
  const eventTitle = (row,i) => `<a href="${eventHref(row)}" rel="noopener" target="_blank">
    <strong>${letter(i)}</strong><span>${esc(row.name.replaceAll(' · ','，'))}</span>${icon('external')}</a>`;
  function chooseShow() {
    return available().sort((a,b)=>playable(b).length-playable(a).length)[0];
  }
  function reset(next,resume,blind=false) {
    puzzle=next;
    cards=new Map(puzzle.cards.map(card=>[card.id,card]));
    key=puzzle.day?'links-'+puzzle.day+'-'+(puzzle.revision || 'original'):'';
    const data=resume && key && ctx.load(key,null) || {};
    const groups=Array.isArray(data.found) && data.found.length<=4 && data.found.every(ids=>validIds(ids) && ids.length===4)
      ? data.found : [];
    found=groups;
    plan=partitions(puzzle.cards,found)[0];
    if (!plan) {
      found=[];
      plan=partitions(puzzle.cards)[0];
    }
    selected=validIds(data.selected) && data.selected.every(id=>!used().includes(id)) ? data.selected : [];
    order=validIds(data.order,16) && data.order.length===16 ? data.order : blind ? mix(cards.keys()) : [...cards.keys()];
    seen=new Set(Array.isArray(data.seen)?data.seen.filter(k=>typeof k==='string'):[]);
    hints=Number.isSafeInteger(data.hints)?data.hints:0;
    revealed=typeof data.revealed==='boolean' ? data.revealed : !blind;
    spotlight=available().includes(data.spotlight) ? data.spotlight : chooseShow();
    chronology=found.length===4 && !!data.chronology;
    timeline=found.length===4 && Array.isArray(data.timeline) && new Set(data.timeline).size===data.timeline.length &&
      data.timeline.every(i=>[0,1,2,3].includes(i)) ? data.timeline : [];
    advice='';
    trap=null;
    images.retain(puzzle,[]);
    render();
  }
  function persist() {
    if (key) unsafe=ctx.save(key,{selected,found,order,seen:[...seen],hints,chronology,timeline,revealed,spotlight})===false;
  }
  function group(ids) {
    const index=plan.findIndex(group=>group.includes(ids[0]));
    const row=puzzle.rows[index];
    const ambiguous=found.length!==4 && puzzle.rows.some((_,i)=>i!==index && belongs(ids,i) &&
      partitions(puzzle.cards.map(card=>ids.includes(card.id)?{...card,shows:[i]}:card),found).length);
    return `<div class="g-record">
      <div class="g-discs">${members(ids).map(card=>`<a href="${songHref(card)}" target="_blank" rel="noopener" aria-label="${esc(card.name)}">${jacket(card,esc,card.name)}</a>`).join('')}</div>
      <div>${ambiguous?'<strong>同台，场次待定</strong>':eventTitle({...row,name:shortStage(row.name)},index)}
      <p>${members(ids).map(c=>esc(c.name)).join('、')}</p></div>
    </div>`;
  }
  function shows() {
    return `<div class="g-programs">
      ${revealed ? available().map(i=>{
        const row=puzzle.rows[i];
        return `<div><button data-act="show" data-arg="${i}" aria-pressed="${spotlight===i}" aria-label="${esc(row.name)}">
          <strong>${letter(i)}</strong><span>${esc(shortStage(row.name))}</span><time>${row.date.slice(5).replace('-','.')}<b>余${playable(i).length}首</b></time>
        </button><a href="${eventHref(row)}" rel="noopener" target="_blank" aria-label="查看${esc(row.name)}">${icon('external')}</a></div>`;
      }).join('') : ''}
    </div>`;
  }
  function bonus() {
    const ordered=[...puzzle.rows.keys()].sort((a,b)=>String(puzzle.rows[a].date).localeCompare(puzzle.rows[b].date));
    const finished=timeline.length===4;
    const dates=puzzle.rows.every(row=>/^\d{4}-\d{2}-\d{2}$/.test(row.date));
    const correct=(i,n)=>puzzle.rows[i].date===puzzle.rows[ordered[n]].date;
    return `<div class="g-finish">
      ${chronology ? `<div class="g-dates">${(finished ? ordered : [0,1,2,3]).map(i=>
        `<button data-act="date" data-arg="${i}" ${finished?'disabled':''} aria-pressed="${timeline.includes(i)}">
        <strong>${finished?puzzle.rows[i].date:timeline.includes(i)?timeline.indexOf(i)+1:icon('plus')}</strong>
        <span>${letter(i)}场${esc(shortStage(puzzle.rows[i].name))}</span>
        ${finished?`<small class="${correct(i,timeline.indexOf(i))?'right':''}">我排第${timeline.indexOf(i)+1}</small>`:''}</button>`).join('')}</div>`
        : dates?`<button class="g-soft" data-act="bonus">还记得演出先后吗？</button>`:''}
      <div class="g-actions">${puzzle.day?`<button data-act="share">${icon('share')}邀朋友</button>`:'<button data-act="week">回到周题</button>'}
      <button class="g-main" data-act="another">换一盘</button></div>
      <button class="g-quiet" data-act="restart">藏起线索再排</button></div>`;
  }
  function render() {
    persist();
    const remaining=order.filter(id=>!used().includes(id));
    const last=found[3] && plan.findIndex(ids=>ids.includes(found[3][0]));
    const count=remaining.length && revealed ? playable(spotlight).length : 0;
    const other=selected.filter(id=>!byId(id).shows.includes(spotlight));
    const title=remaining.length ? revealed ? letter(spotlight)+'场，'+count+'首选4首' : '每场留四首' : !chronology?'全场安可！':timeline.length<4?'从早到晚排四场':
      timeline.every((i,n)=>!n || puzzle.rows[timeline[n-1]].date<=puzzle.rows[i].date)?'顺序全对！':'看看哪一场更早';
    const sub=remaining.length ? advice || (!revealed?'每首歌只用一次':other.length?'圈了'+other.length+'首别场的歌':
      count===4?'刚好四首，跨场的也得留！':'按场次选歌，每首只用一次') : chronology ? timeline.length<4?'再点一次可以撤回':'' :
      '最后四首归'+letter(last)+'场';
    desk.innerHTML=`<section class="g-poster">
      <div class="g-toolbar"><b>${puzzle.day?dateText(puzzle.day)+'周题':'自由练习'}</b>
      <span class="g-total">${found.length}<small>/4组</small></span>
      ${remaining.length?`<button data-act="toggle" aria-pressed="${revealed}">${icon('eye')}${revealed?'藏线索':'看线索'}</button>`:''}
      ${rules(['左上角是这首歌唱过的场次。点场名看对应曲目，圈四首收成一组。每首只能留给一场，先想想别场还够不够四首。','长按唱片或选中后点放大镜查看演出记录。拖动可换位，洗牌不取消选择。'])}</div>
      <div class="g-vinyl">${found.map(group).join('')}${remaining.map(id=>{
        const card=cards.get(id), i=puzzle.cards.indexOf(card), lit=revealed && card.shows.includes(spotlight);
        const showsLeft=revealed?liveShows(card):[];
        return `<div><button data-act="select" data-arg="${i}" class="${lit?'lit':''}" aria-label="${esc(card.name)}${revealed?'，唱过的场次'+showsLeft.map(letter).join('、'):''}" aria-pressed="${selected.includes(id)}">
          ${revealed?`<span class="g-shows">${showsLeft.map(n=>`<i class="${n===spotlight?'current':''}">${letter(n)}</i>`).join('')}</span>`:''}
          ${jacket(card,esc)}<b>${esc(card.name)}</b></button>
          <button class="g-info" data-act="view" data-arg="${i}" aria-label="查阅${esc(card.name)}">${icon('find')}</button></div>`;
      }).join('')}</div>
      ${remaining.length ? `<div class="g-toolbar low"><button data-act="shuffle">${icon('swap')}洗牌</button>
      <button data-act="clear" ${selected.length?'':'disabled'}>取消选择</button>
      <button class="g-main" data-act="submit" ${selected.length===4?'':'disabled'}>${selected.length===4?'排成一场':'已选'+selected.length+'/4'}</button></div>`:
      `<div class="g-toolbar low"><span>试错${seen.size}次</span><span>提示与查阅${hints}次</span></div>`}
    </section>
    <aside class="g-side">
      ${callout(title,sub,'satonodiamond')}
      ${remaining.length ? shows() : bonus()}
      ${remaining.length ? `<div class="g-actions"><button data-act="hint">${icon('help')}${trap?'查余下的歌':'提示两首'}</button>
        ${puzzle.day ? `<button data-act="share">${icon('share')}邀朋友</button>` : '<button data-act="week">回到周题</button>'}</div>` : ''}
    </aside>`;
  }
  function submit() {
    if (selected.length!==4) return;
    const next=partitions(puzzle.cards,[...found,selected])[0];
    if (next) {
      plan=next;
      found.push([...selected]);
      if (found.length===3) found.push([...plan[available()[0]]]);
      spotlight=chooseShow();
      selected=[];
      trap=null;
      return;
    }
    const key=JSON.stringify([...selected].sort());
    const local=available().find(i=>belongs(selected,i));
    trap=local===undefined ? null : plan[local].find(id=>!selected.includes(id) && liveShows(byId(id)).length===1) ??
      plan[local].find(id=>!selected.includes(id));
    if (seen.has(key)) advice='这组试过了';
    else {
      seen.add(key);
      advice=trap?letter(local)+'场都唱过，但别场凑不齐四首了':
        plan.some(group=>selected.filter(id=>group.includes(id)).length===3)?'有三张走在一起':'试试别的组合';
    }
  }
  function inspect(i) {
    const card=puzzle.cards[i];
    hints++;
    persist();
    ctx.sheet(card.name,`<div class="g-inspect">
      <a target="_blank" rel="noopener" href="${songHref(card)}">曲目资料${icon('external')}</a>
      ${card.shows.map(i=>eventTitle(puzzle.rows[i],i)).join('')}</div>`);
  }
  function suggest() {
    hints++;
    if (trap) {
      advice='《'+cards.get(trap).name+'》还能去哪场？';
      return;
    }
    const matching = i=>selected.filter(id=>plan[i].includes(id));
    const best = available().sort((a,b)=>matching(b).length-matching(a).length)[0];
    if (!revealed || matching(best).length>=3) spotlight=best;
    const kept=matching(spotlight);
    selected=[...kept,...mix(plan[spotlight].filter(id=>!kept.includes(id)))].slice(0,Math.max(2,kept.length));
    advice='圈起的'+selected.length+'首能留给同一场';
  }
  const risky=()=>unsafe || !key && (found.length<4 && (selected.length || found.length) || chronology && timeline.length<4);
  async function week() {
    if (!risky() || await ctx.confirmAction('离开后这次进度不会保存','回到周题')) ctx.go('grid','links',{day:ctx.day || weekDay});
  }
  ctx.onLeave(()=>!busy && (!risky() || ctx.confirmAction('离开后这次进度不会保存','离开')));
  ctx.back(()=>{
    if (busy) return true;
    if (chronology) { chronology=false; render(); return true; }
    if (risky() || !key) { week(); return true; }
    return false;
  });
  ctx.onAction(async (act,arg,button)=>{
    if (busy) return;
    const i=Number(arg);
    if (act==='week') return week();
    if (act==='another') {
      busy=true;
      button.textContent='正在核对';
      try { reset(await images.prepare(await api('practice',{links:true})),false); }
      finally { busy=false; button.textContent='换一盘'; }
      return;
    }
    if (act==='share') return share({title:'特雷森关系连连看',
      text:'十六首歌，四场演出。你最先认出哪一组？',url:location.origin+location.pathname+'?mode=links&day='+puzzle.day});
    if (act==='restart') return reset({...puzzle,day:null},false,true);
    if (act==='view') return inspect(i);
    advice='';
    if (act==='select') {
      const id=puzzle.cards[i].id;
      if (selected.includes(id)) selected=selected.filter(n=>n!==id);
      else if (selected.length<4) selected.push(id);
      else { advice='先放回一张'; return render(); }
      trap=null;
    }
    if (act==='submit') submit();
    if (act==='clear') { selected=[]; trap=null; }
    if (act==='shuffle') order=mix(order);
    if (act==='show') { spotlight=i; trap=null; }
    if (act==='toggle') revealed=!revealed;
    if (act==='bonus') chronology=true;
    if (act==='date' && timeline.length<4) timeline=timeline.includes(i)?timeline.filter(x=>x!==i):[...timeline,i];
    if (act==='hint') suggest();
    render();
  });
  gesture(desk,'[data-act=select]',inspect,(from,to)=>{
    const a=order.indexOf(puzzle.cards[from].id), b=order.indexOf(puzzle.cards[to].id);
    [order[a],order[b]]=[order[b],order[a]];
    render();
  });
  const initial=await images.prepare(await api('links',{day:ctx.day}));
  const weekDay=initial.day;
  reset(initial,true);
}
