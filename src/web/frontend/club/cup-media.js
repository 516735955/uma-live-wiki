import { load } from './poster-art.js';

const play='<path d="M6 3 21 12 6 21Z"/>';
const pause='<path d="M5 4h5v16H5Zm9 0h5v16h-5Z"/>';
const labels={idle:'试听',again:'继续听',playing:'暂停',loading:'取消',failed:'重试',ended:'再听一次'};
export const playerLabel = (status='idle')=>`<svg viewBox="0 0 24 24" aria-hidden="true">${status==='playing'?pause:play}</svg>${labels[status]}`;

// A player belongs to a single attempt, including when the same side is tapped twice.
export function previews(root,toast) {
  let active,scene;
  const marks=new Map();
  const retained=new Map();
  function discard(el) {
    el.pause();
    el.removeAttribute('src');
    el.load();
  }
  function clear() {
    for(const el of retained.values()) discard(el);
    retained.clear();
  }
  function paint(key,status) {
    const mark=marks.get(key) || {};
    marks.set(key,{...mark,status});
    for(const btn of root.querySelectorAll('.cp-listen')) {
      if(btn.dataset.key!==key) continue;
      btn.innerHTML=playerLabel(status);
      btn.dataset.status=status;
      btn.setAttribute('aria-label',labels[status]+btn.dataset.name);
    }
  }
  function stop(reason) {
    if(!active) return;
    const {audio,key,timer,events}=active;
    active=null;
    clearInterval(timer);
    events.abort();
    const complete=reason==='ended' || audio.ended;
    const time=complete?0:audio.currentTime || marks.get(key)?.time || 0;
    marks.set(key,{time});
    audio.pause();
    if(!complete && reason!=='failed' && time && audio.readyState>=2 && !audio.seeking) {
      retained.set(key,audio);
      if(retained.size>2) {
        const old=retained.keys().next().value;
        discard(retained.get(old));
        retained.delete(old);
      }
    } else discard(audio);
    paint(key,complete?'ended':reason==='failed'?'failed':time>0?'again':'idle');
    if(reason==='failed') toast('这段试听没能播放，可以重试或凭记忆投票');
  }
  function playSong(song,btn) {
    const key=btn.dataset.key;
    const same=active?.key===key;
    stop();
    if(same) return;
    const held=retained.get(key);
    const audio=held || new Audio();
    retained.delete(key);
    const events=new AbortController();
    const attempt=active={audio,key,events};
    const current=()=>active===attempt;
    const failed=()=>{if(current()) stop('failed');};
    const on=(name,fn)=>audio.addEventListener(name,()=>{if(current()) fn();},{signal:events.signal});
    let last=0, progress=performance.now(), started=false;
    const resume=marks.get(key)?.time || 0;
    paint(key,'loading');
    on('error',failed);
    on('ended',()=>stop('ended'));
    on('pause',()=>{if(started) stop();});
    on('playing',()=>{started=true;progress=performance.now();paint(key,'playing');});
    on('waiting',()=>paint(key,'loading'));
    const start=()=>{
      if(!current() || audio.seeking) return;
      try { audio.play()?.catch(failed); } catch { failed(); }
    };
    if(resume>0 && !held) {
      on('loadedmetadata',()=>{
        if(resume<audio.duration) {
          try { audio.currentTime=resume; } catch { return failed(); }
        }
        if(audio.seeking) audio.addEventListener('seeked',start,{once:true,signal:events.signal});
        else start();
      });
    }
    attempt.timer=setInterval(()=>{
      if(!current()) return;
      if(document.hidden || !btn.isConnected) return stop();
      if(audio.currentTime>last) {
        progress=performance.now();
        last=audio.currentTime;
      } else if(performance.now()-progress>12000) failed();
    },500);
    try {
      if(!held) {
        audio.preload='auto';
        audio.src='/api/battle/club/listen/'+encodeURIComponent(song.id)+(song.version?'?v='+encodeURIComponent(song.version):'');
      }
      if(held || !resume) start();
    } catch { failed(); }
  }
  function enter(next) {
    stop();
    if(next!==scene) {
      clear();
      marks.clear();
      scene=next;
    } else for(const [id,{status}] of marks) paint(id,status);
  }
  window.addEventListener('pagehide',()=>{stop();clear();});
  document.addEventListener('visibilitychange',()=>{if(document.hidden) stop();});
  return {playSong,stop,enter};
}

// A single deadline covers the pair. If one outfit is missing both tickets change tier.
function bounded(work,ms) {
  return new Promise(resolve=>{
    const timer=setTimeout(()=>resolve(null),ms);
    const finish=value=>{clearTimeout(timer);resolve(value);};
    work.then(finish,()=>finish(null));
  });
}
async function image(url) {
  if(!url) return null;
  const img=new Image();
  img.alt='';
  img.draggable=false;
  img.src=url;
  try {
    if(img.decode) await img.decode();
    else if(!img.complete) await new Promise((resolve,reject)=>{img.onload=resolve;img.onerror=reject;});
    return img.naturalWidth?img:null;
  } catch { return null; }
}

async function figures(rows) {
  for(const source of [
    c=>c.costumeHD,
    c=>c.costume && '/api/battle/portrait?id='+encodeURIComponent(c.id),
    c=>c.art?.includes('/illustrations/') && c.art,
    c=>c.schoolHD,
    c=>c.art!==c.avatar && c.art
  ]) {
    const paths=rows.map(source);
    if(!paths.every(Boolean)) continue;
    const arts=await Promise.all(paths.map(load));
    if(arts.every(Boolean)) return arts.map((art,i)=>({...art,bust:!paths[i].includes('/illustrations/')}));
  }
  return null;
}

export async function stage(host,lookup,previous) {
  const slots=[...host.querySelectorAll('[data-art]')];
  if(!slots.length) return true;
  const current=[...previous.querySelectorAll('[data-art]')];
  if(current.length===slots.length && slots.every((slot,i)=>
    slot.dataset.art===current[i].dataset.art && current[i].firstElementChild?.naturalWidth)) {
    slots.forEach((slot,i)=>slot.replaceWith(current[i].cloneNode(true)));
    return true;
  }
  const rows=slots.map(el=>lookup(el.dataset.art));
  if(rows.some(c=>!c)) return false;
  const records=Array.isArray(rows[0].cast);
  const arts=records?null:await bounded(figures(rows),5500);
  if(arts) {
    slots.forEach((slot,i)=>{
      const {img,extent,axis,top,bust}=arts[i];
      const copy=img.cloneNode();
      copy.alt='';
      copy.draggable=false;
      copy.style.setProperty('--size',1/extent);
      copy.style.transform=`translate(${-100*axis}%,${-100*top}%)`;
      slot.classList.toggle('is-bust',bust);
      slot.replaceChildren(copy);
    });
    return true;
  }
  const pics=await bounded(Promise.all(rows.map(async row=>{
    if(!records) return image(row.avatar);
    const cover=await bounded(image(row.art),3500);
    return cover || image(row.avatar);
  })),records?6000:2800);
  if(!pics || pics.some(pic=>!pic)) return false;
  slots.forEach((slot,i)=>{
    slot.classList.add(records?'is-cover':'is-avatar');
    slot.replaceChildren(pics[i]);
  });
  return true;
}

export function warmPair(rows) {
  if(!navigator.connection?.saveData && !document.hidden && rows?.every(c=>c && !c.cast)) void figures(rows).catch(()=>{});
}
