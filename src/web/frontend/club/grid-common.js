const icons = {
  daily:'M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18',
  duel:'M4 3l2 1 13 13-2 2L4 6zM14 20l6-6m-2 4 3 3M14 8l4-4 2-1-1 3-3 3m-6 5-5 5-2-2 5-5M4 14l6 6m-4-2-3 3',
  links:'M10 13a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-2 2M14 11a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l2-2',
  share:'M12 15V3m-5 5 5-5 5 5M4 13v7h16v-7',
  undo:'M4 10h10a6 6 0 0 1 0 12h-3M9 5l-5 5 5 5',
  help:'M9 18h6m-5 3h4m-5-6c0-3-4-3-4-7a7 7 0 0 1 14 0c0 4-4 4-4 7Z',
  mic:'M10 10a5.5 5.5 0 1 1 4 4L6 21l-3-3 7-8Zm0 0 4 4m-1-10 7 7M5 20l-2 2',
  rules:'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0ZM9 9a3 3 0 1 1 5 2l-2 2v.5m0 3v.1',
  eye:'M2 12Q12-3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  close:'M6 6l12 12M6 18 18 6',
  find:'M18 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM16 16l5 5',
  next:'M5 12h14m-6-6 6 6-6 6',
  check:'m4 12 5 5L20 6',
  external:'M14 4h6v6m0-6L10 14m7-1v7H4V7h7',
  plus:'M12 5v14M5 12h14',
  move:'M3 12h18m-5-5 5 5-5 5M8 7l-5 5 5 5',
  swap:'M3 8h17l-4-4M21 16H4l4 4',
  note:'M9 16V5l11-2v12m-11 1a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0Zm11-2a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0Z',
  day:'M4 5h16v16H4zM4 10h16M8 3v4m8-4v4m-8 7h2m4 0h2m-8 3h2',
};
export const icon = key => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${icons[key]}"/></svg>`;
export function jacket(card,esc,alt='') {
  if (!card.image) return `<span class="g-no-image">${esc(card.name)}</span>`;
  return `<img draggable="false" alt="${esc(alt)}" src="${esc(card.image)}">`;
}
export const rules = text => `<button class="g-rules" data-act="rules" aria-label="玩法说明">${icon('rules')}</button>
  <template>${text.map(line=>`<p>${line}</p>`).join('')}</template>`;

// Keep each decoded image alive for the board that owns it. Failed jobs
// release only their own entry so the next attempt can use the same URL.
export function artwork(people) {
  const jobs = new Map();
  function ready(url) {
    if (!url) return Promise.reject(new Error('缺少图片'));
    if (jobs.has(url)) return jobs.get(url);
    const img = new Image();
    const job = new Promise((resolve,reject)=>{
      const timer = setTimeout(()=>{ img.src=''; reject(new Error('图片未能及时打开')); },7000);
      img.onerror = ()=>{ clearTimeout(timer); reject(new Error('图片暂时打不开')); };
      img.onload = async ()=>{
        try {
          if (img.decode) await img.decode();
          resolve(img);
        } catch(error) { reject(error); }
        finally { clearTimeout(timer); }
      };
      img.src = url;
    });
    jobs.set(url,job);
    job.catch(()=>{ if (jobs.get(url)===job) jobs.delete(url); });
    return job;
  }
  async function prepare(board,ids=[]) {
    const cards = board.cards || board.songs;
    const width = devicePixelRatio > 1.6 ? 320 : 160;
    const covers = cards.map(async card=>{
      if (!card.cover || card.cover.endsWith('/placeholder.webp')) return;
      const thumb='/api/image?path='+encodeURIComponent(card.cover)+'&w='+width;
      await ready(thumb).then(()=>card.image=thumb).catch(async ()=>{
        await ready(card.cover);
        card.image=card.cover;
      });
    });
    const faces = [...new Set(ids.filter(Boolean))].map(async id=>{
      const p = people.get(id);
      if (!p) throw new Error('名单需要重新核对');
      await ready(p.avatar).catch(async ()=>{
        const fallback=p.schoolHD || p.costumeHD;
        await ready(fallback);
        p.avatar=fallback;
      });
    });
    await Promise.all([...covers,...faces]);
    return board;
  }
  function retain(board,ids) {
    const kept = new Set((board.cards || board.songs).map(c=>c.image));
    for (const id of ids) kept.add(people.get(id)?.avatar);
    for (const url of jobs.keys()) if (!kept.has(url)) jobs.delete(url);
  }
  return {prepare,retain};
}

// Capture the pointer, not just the initial button. A long press or a
// cancelled drag cannot activate the new button underneath it on release.
export function gesture(desk,selector,hold,drop) {
  let press, suppress;
  function clear() {
    clearTimeout(press?.timer);
    press?.el.classList.remove('dragging');
    press?.over?.classList.remove('drop');
    press=null;
  }
  desk.addEventListener('contextmenu',e=>{ if(e.target.closest(selector)) e.preventDefault(); });
  desk.addEventListener('pointerdown',e=>{
    clear();
    suppress=false;
    const el=e.target.closest(selector);
    if (!el || e.button || !e.isPrimary) return;
    el.setPointerCapture?.(e.pointerId);
    const current = press = {el,x:e.clientX,y:e.clientY,id:e.pointerId};
    press.timer=setTimeout(()=>{
      if (press !== current || !el.isConnected) return;
      clear();
      suppress=true;
      hold(Number(el.dataset.arg));
    },450);
  });
  desk.addEventListener('pointermove',e=>{
    if (!press || e.pointerId!==press.id) return;
    if (!suppress && Math.hypot(press.x-e.clientX,press.y-e.clientY)<9) return;
    suppress=true;
    clearTimeout(press.timer);
    if (!drop) return clear();
    press.el.classList.add('dragging');
    press.over?.classList.remove('drop');
    press.over=document.elementFromPoint(e.clientX,e.clientY)?.closest(selector);
    press.over?.classList.add('drop');
  });
  desk.addEventListener('pointerup',e=>{
    if (!press || e.pointerId!==press.id) return;
    const {el,over}=press;
    clear();
    if (drop && over && el!==over) drop(Number(el.dataset.arg),Number(over.dataset.arg));
  });
  desk.addEventListener('click',e=>{
    if (suppress && e.detail) { e.stopImmediatePropagation(); e.preventDefault(); suppress=false; }
  },true);
  for (const name of ['pointercancel','lostpointercapture']) desk.addEventListener(name,clear);
  window.addEventListener('pagehide',clear);
}
export const dateText = n => new Date(n * 86400000).toISOString().slice(0,10).replaceAll('-','.');
export const cellLabel = i => String.fromCharCode(65 + Math.floor(i/3)) + (i%3 + 1);
export const eventHref = row => '/zh-Hans/events/' + encodeURIComponent(row.event) + '/sessions/' + encodeURIComponent(row.session);
export const songHref = song => '/zh-Hans/music/songs/' + encodeURIComponent(song.id);
export const mix = list => {
  const result = [...list];
  for (let i = result.length-1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i+1));
    [result[i],result[j]] = [result[j],result[i]];
  }
  return result;
};
