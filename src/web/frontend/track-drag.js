// Drag only the visible rows. Vue owns their order, so a cancelled gesture never mutates the list.
function attach(list, props) {
  const container = list.closest('[data-track-scroll]') || list;
  // A phone playlist scrolls with the page. The queue and wide layouts scroll internally.
  function scrollArea() {
    const page = getComputedStyle(container).overflowY === 'visible';
    const scroller = page ? document.scrollingElement : container;
    const box = container.getBoundingClientRect();
    const library = container !== list;
    const dock = library && document.querySelector('.audio-dock')?.getBoundingClientRect();
    const header = library && document.querySelector('.sub-header')?.getBoundingClientRect();
    const toolbar = container.querySelector('[data-track-toolbar]')?.getBoundingClientRect();
    return {
      scroller,
      top: Math.max(page ? 0 : box.top, header?.bottom || 0, page ? 0 : toolbar?.bottom || 0),
      bottom: Math.min(page ? innerHeight : box.bottom, dock?.top || innerHeight),
    };
  }
  const rows = () => Array.from(list.children).filter((node) => node.hasAttribute('data-track-id'));
  const grip = (event) => event.target.closest('[data-drag-handle]');
  const lock = (node) => node.disabled || node.getAttribute('aria-disabled') === 'true';
  let moving, frame;
  function finish(event) {
    if (!moving || (event?.pointerId != null && event.pointerId !== moving.id)) return;
    if (event?.type === 'pointerup' && moving.started) {
      cancelAnimationFrame(frame);
      moving.y = event.clientY;
      render(false);
    }
    const { item, handle, origin, target, items, id, started } = moving;
    const apply = event?.type === 'pointerup' && started && target !== origin;
    moving = null;
    cancelAnimationFrame(frame);
    window.removeEventListener('pointermove', move);
    window.removeEventListener('pointerup', finish);
    window.removeEventListener('pointercancel', finish);
    window.removeEventListener('keydown', escape, true);
    window.removeEventListener('blur', finish);
    window.removeEventListener('resize', finish);
    handle.removeEventListener('lostpointercapture', finish);
    if (handle.hasPointerCapture?.(id)) handle.releasePointerCapture(id);
    list.classList.remove('track-sorting');
    item.classList.remove('track-held');
    for (const row of items) row.style.removeProperty('--shift');
    if (apply && items.length === list.children.length && items.every((el, i) => el === list.children[i]))
      props.move(origin, target);
  }
  function escape(e) {
    if (e.key !== 'Escape') return;
    e.stopImmediatePropagation();
    finish();
  }
  function render(scroll = true) {
    frame = 0;
    const s = moving;
    if (!s?.started) return;
    const { scroller } = s;
    const edge = Math.max(1, Math.min(54, (s.bottom - s.top) * 0.23));
    const distance = Math.min(s.y - s.top, s.bottom - s.y);
    if (scroll && distance < edge) {
      const start = scroller.scrollTop;
      const speed = Math.min(21, 1 + 20 * ((edge - distance) / edge) ** 2);
      // Read the new position in this frame even when the page uses smooth scrolling.
      scroller.scrollBy({ top: s.y < (s.top + s.bottom) / 2 ? -speed : speed, behavior: 'instant' });
      if (start !== scroller.scrollTop) frame = requestAnimationFrame(render);
    }
    const travel = s.y - s.start + scroller.scrollTop - s.scroll;
    const delta = Math.min(s.max, Math.max(s.min, travel));
    const center = s.centers[s.origin] + delta;
    let to = s.origin;
    while (to + 1 < s.items.length && center >= s.centers[to + 1] - s.height * 0.4) to++;
    while (to > 0 && center <= s.centers[to - 1] + s.height * 0.4) to--;
    if (to !== s.target) {
      for (let n = Math.min(s.origin, s.target, to); n <= Math.max(s.origin, s.target, to); n++) {
        if (n === s.origin) continue;
        const shift = n > s.origin && n <= to ? -s.height : n < s.origin && n >= to ? s.height : 0;
        s.items[n].style.setProperty('--shift', shift + 'px');
      }
      s.target = to;
    }
    s.item.style.setProperty('--shift', delta + 'px');
  }
  function move(e) {
    if (!moving || moving.id !== e.pointerId) return;
    moving.y = e.clientY;
    if (!moving.started) {
      if (Math.abs(moving.y - moving.start) < 4) return;
      moving.started = true;
      list.classList.add('track-sorting');
      moving.item.classList.add('track-held');
    }
    if (!frame) frame = requestAnimationFrame(render);
  }
  function start(e) {
    if (e.button !== 0 || e.isPrimary === false || moving) return;
    const handle = grip(e);
    if (!handle || lock(handle)) return;
    const item = handle.closest('[data-track-id]');
    const items = rows(),
      origin = items.indexOf(item);
    if (items.length < 2 || origin < 0) return;
    e.preventDefault();
    const { scroller, top, bottom } = scrollArea();
    const rects = items.map((node) => node.getBoundingClientRect());
    const centers = rects.map((rect) => rect.top + rect.height / 2);
    const height = rects[origin].height;
    moving = {
      item,
      items,
      handle,
      origin,
      height,
      centers,
      top,
      bottom,
      scroller,
      target: origin,
      id: e.pointerId,
      start: e.clientY,
      y: e.clientY,
      scroll: scroller.scrollTop,
      min: rects[0].top - rects[origin].top,
      max: rects.at(-1).bottom - rects[origin].bottom,
    };
    handle.setPointerCapture?.(e.pointerId);
    handle.addEventListener('lostpointercapture', finish);
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('keydown', escape, true);
    window.addEventListener('blur', finish);
    window.addEventListener('resize', finish);
  }
  function key(e) {
    const handle = grip(e);
    if (!handle || lock(handle) || moving || !['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    const items = rows();
    const from = items.indexOf(handle.closest('[data-track-id]'));
    const to = e.key === 'Home' ? 0 : e.key === 'End' ? items.length - 1 : from + (e.key === 'ArrowUp' ? -1 : 1);
    if (from === to || from < 0 || to < 0 || to >= items.length) return;
    props.move(from, to);
    Vue.nextTick(() => {
      if (!handle.isConnected) return;
      handle.focus({ preventScroll: true });
      const rect = handle.getBoundingClientRect();
      const { scroller, top, bottom } = scrollArea();
      if (rect.top < top) scroller.scrollTop -= top - rect.top + 8;
      if (rect.bottom > bottom) scroller.scrollTop += rect.bottom - bottom + 8;
    });
  }
  list.addEventListener('pointerdown', start);
  list.addEventListener('keydown', key);
  return () => {
    finish();
    list.removeEventListener('pointerdown', start);
    list.removeEventListener('keydown', key);
  };
}

export const trackDrag = {
  mounted(el, binding) {
    const props = { move: binding.value };
    props.release = attach(el, props);
    el._trackDrag = props;
  },
  updated(el, binding) {
    el._trackDrag.move = binding.value;
  },
  beforeUnmount(el) {
    el._trackDrag.release();
    delete el._trackDrag;
  },
};
