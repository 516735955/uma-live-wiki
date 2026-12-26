import { guests } from './diner-rules.js';

export function prepareCast(characters, kitchen) {
  const cast = guests.map(g => characters.find(c => c.id === g.id));
  const loaded = new Map();
  const portraits = new Map();

  function decode(url) {
    if (!url) return Promise.resolve(null);
    if (loaded.has(url)) return loaded.get(url);
    const img = new Image();
    const task = new Promise(resolve => {
      const timeout = setTimeout(() => { img.removeAttribute('src'); resolve(null); }, 1700);
      img.src = url;
      img.decode().then(() => resolve(img.naturalWidth && img.naturalHeight ? img : null),
        () => resolve(null)).finally(() => clearTimeout(timeout));
    }).then(result => {
      if (!result && loaded.get(url) === task) loaded.delete(url);
      return result;
    });
    loaded.set(url,task);
    return task;
  }

  async function prepare(night = false) {
    const rows = cast.map(async (c,i) => {
      if (!c) return;
      const key = i + (night ? 3 : 0);
      if (portraits.has(key)) return;
      const stands = night ? [c.costumeHD,c.schoolHD] : [c.schoolHD,c.costumeHD];
      const art = c.art && c.art !== c.avatar ? c.art : null;
      for (const url of new Set([...stands,art])) {
        const img = await decode(url);
        if (img && img.naturalWidth >= 256 && img.naturalHeight >= 256) {
          portraits.set(key,{ url, hd:url !== art });
          break;
        }
      }
    });
    if (kitchen) rows.push(...cast.map(async (c,i) => {
      if (await decode(c?.avatar)) portraits.set('avatar'+i,{url:c.avatar});
    }));
    let timer;
    await Promise.race([Promise.all(rows),new Promise(resolve => { timer = setTimeout(resolve,2600); })]);
    clearTimeout(timer);
    // Snapshot the whole table. Late decodes can only appear after a menu change.
    return new Map(portraits);
  }
  return prepare;
}

// The shared client checks for a saved reply after a dropped response. If that
// read also fails, check again before allowing another send from this page.
export function submitReply({ invite, api }) {
  let unresolved;
  return async answer => {
    const letter = invite.current;
    if (unresolved) {
      const current = await api('open',{id:letter.id});
      if (current.reply) {
        Object.assign(letter,current);
        unresolved = null;
        return;
      }
      const previous = unresolved;
      unresolved = null;
      if (JSON.stringify(previous) !== JSON.stringify(answer)) {
        throw Object.assign(new Error('上一份还没送到，确认后再寄这份吧。'),{status:409});
      }
    }
    try { await invite.reply(answer); }
    catch (error) {
      if (!error.status || error.status >= 500) unresolved = answer;
      throw error;
    }
  };
}

export function holdDish(area, { selector, target, current, drop, forecast }) {
  let drag, suppress;
  function release(cancel = true) {
    if (!drag) return;
    const { button, ghost, zone } = drag;
    drag = null;
    if (cancel || ghost) suppress = button;
    ghost?.remove();
    zone?.classList.remove('dn-drop');
    zone?.removeAttribute('data-preview');
    area.classList.remove('dn-dragging');
  }
  area.addEventListener('pointerdown',e => {
    suppress = null;
    if (!e.isPrimary || drag) {
      release();
      return;
    }
    const button = e.target.closest(selector);
    if (!button || e.button !== 0 || !current()) return;
    button.setPointerCapture(e.pointerId);
    drag = { button, id:button.dataset.id, pointer:e.pointerId, x:e.clientX, y:e.clientY, state:current() };
  });
  window.addEventListener('pointerdown',e => {
    if (drag && e.pointerId !== drag.pointer) release();
  });
  const zoneAt = e => document.elementFromPoint(e.clientX,e.clientY)?.closest(target);
  area.addEventListener('pointermove',e => {
    if (drag?.pointer !== e.pointerId) return;
    if (!drag.ghost) {
      if (Math.hypot(e.clientX-drag.x,e.clientY-drag.y) < 10) return;
      drag.ghost = drag.button.querySelector('svg').cloneNode(true);
      drag.ghost.classList.add('dn-drag');
      area.append(drag.ghost);
      area.classList.add('dn-dragging');
    }
    drag.ghost.style.transform = `translate(${e.clientX}px,${e.clientY}px) translate(-50%,-100%)`;
    drag.zone?.classList.remove('dn-drop');
    drag.zone?.removeAttribute('data-preview');
    drag.zone = zoneAt(e);
    if (!drag.zone) return;
    drag.zone.classList.add('dn-drop');
    if (forecast) drag.zone.dataset.preview = forecast(drag.id);
  });
  area.addEventListener('pointerup',e => {
    if (drag?.pointer !== e.pointerId) return;
    const { state, button, ghost, id } = drag;
    const target = zoneAt(e);
    const valid = button.isConnected && state === current() && !button.disabled;
    release(!valid || !ghost && !button.contains(document.elementFromPoint(e.clientX,e.clientY)));
    if (valid && ghost && target && area.contains(target)) drop(id,target,button);
  });
  for (const type of ['lostpointercapture','pointercancel']) area.addEventListener(type,e => {
    if (drag?.pointer === e.pointerId) release();
  });
  area.addEventListener('click',e => {
    if (e.detail && suppress?.contains(e.target)) {
      e.preventDefault();
      e.stopImmediatePropagation();
    }
  },true);
  for (const type of ['blur','resize','pagehide']) window.addEventListener(type,() => release());
  document.addEventListener('visibilitychange',() => release());
  document.addEventListener('visibilitychange',() => {
    if (!document.hidden) return;
    area.getAnimations?.({subtree:true}).forEach(animation => {
      if (animation.effect?.getTiming().iterations !== Infinity) animation.finish();
    });
  });
}

export function bindFields(area) {
  const field = target => target.matches?.('input:not([readonly])');
  let composing = false;
  area.addEventListener('compositionstart',() => { composing = true; });
  area.addEventListener('compositionend',() => { composing = false; });
  area.addEventListener('keydown',e => {
    if (e.isComposing || composing || e.keyCode === 229) return;
    if (e.repeat && (e.key === 'Enter' || e.key === ' ') && !field(e.target)) e.preventDefault();
    if (field(e.target) && (e.key === 'Enter' || e.key === 'Escape')) {
      e.preventDefault();
      e.stopPropagation();
      e.target.blur();
    }
  });
  const viewport = window.visualViewport;
  function edit() {
    const active = document.activeElement;
    const keyboard = area.contains(active) && field(active) && matchMedia('(pointer:coarse)').matches;
    area.classList.toggle('dn-edit',keyboard);
    if (keyboard) {
      area.style.setProperty('--edit-height',(viewport?.height || innerHeight)+'px');
      area.style.setProperty('--edit-top',(viewport?.offsetTop || 0)+'px');
    }
  }
  area.addEventListener('focusin',edit);
  area.addEventListener('focusout',() => requestAnimationFrame(edit));
  viewport?.addEventListener('resize',edit);
  viewport?.addEventListener('scroll',edit);
  area.addEventListener('pointerdown',e => {
    if (!e.target.closest('.dn-finish')) return;
    e.preventDefault();
    if (!composing) document.activeElement?.blur();
  });
  return () => {
    const target = document.activeElement;
    if (!area.contains(target) || !field(target)) return false;
    target.blur();
    return true;
  };
}
