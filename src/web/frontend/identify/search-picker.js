import { SearchLabel } from '../selection-search.js';

const { ref, computed, watch } = Vue;

// Dedicated search & candidate grid component: isolates the 138-item list from
// the parent's timer ticks and eliminates Vue 3 v-if + v-memo stale VNode bugs
// across rounds.
export const IdentifySearch = {
  components: { SearchLabel },
  props: {
    roster: { type: Array, required: true },
    searchFn: { type: Function, default: null },
    active: { type: Boolean, default: false },
    canSubmit: { type: Boolean, default: false },
    roundKey: { type: String, default: '' },
  },
  emits: ['select'],
  setup(props, { emit, expose }) {
    const field = ref(null);
    const hits = ref(null);
    const query = ref('');
    const cursor = ref(0);
    const navigated = ref(false);
    let pressed = null;

    const matches = computed(() => {
      const q = query.value.trim();
      if (!q) return props.roster.map(row => ({ row }));
      return props.searchFn ? props.searchFn(q) : [];
    });

    const showHighlight = computed(() => Boolean(query.value.trim() || navigated.value));

    watch(() => props.roundKey, () => {
      query.value = '';
      cursor.value = 0;
      navigated.value = false;
      pressed = null;
      if (hits.value) hits.value.scrollTop = 0;
    });

    watch(query, () => {
      pressed = null;
      cursor.value = 0;
      navigated.value = Boolean(query.value.trim());
      if (hits.value) hits.value.scrollTop = 0;
    });

    function resetPressed() { pressed = null; }
    function focus() { field.value?.focus({ preventScroll: true }); }
    function blur() { field.value?.blur(); }

    // Mobile browsers can retarget the lock button's click after the list
    // appears. A physical click must start on this choice in this round.
    function candidateDown(id, event) {
      pressed = id && event.isPrimary && event.button === 0 && props.canSubmit && props.active
        ? {
          id, key: props.roundKey, pointer: event.pointerId, type: event.pointerType,
          target: event.currentTarget, x: event.clientX, y: event.clientY, at: event.timeStamp,
        } : null;
    }

    // A vertical swipe scrolls the candidate list instead of answering.
    function candidateMove(event) {
      const down = pressed;
      if (!down || event.pointerId !== down.pointer) return;
      if (Math.hypot(event.clientX - down.x, event.clientY - down.y) > 9) pressed = null;
    }

    function candidateCancel(event) {
      if (event?.type === 'pointerleave' && !event.buttons) return;
      if (!event || !pressed || event.pointerId == null || event.pointerId === pressed.pointer) pressed = null;
    }

    function chooseCandidate(id, event) {
      const down = pressed;
      pressed = null;
      if (!props.active) return;
      if (!event.detail && !event.pointerType) {
        emit('select', id, false);
        return;
      }
      if (down?.id !== id || down.target !== event.currentTarget || down.key !== props.roundKey ||
          Math.hypot(event.clientX - down.x, event.clientY - down.y) > 9 ||
          (event.pointerType === down.type && event.pointerId !== down.pointer)) return;
      emit('select', id, event.timeStamp - down.at < 350);
    }

    function navigate(e) {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Enter') {
        e.preventDefault();
        if (!e.repeat && showHighlight.value && matches.value[cursor.value]) {
          emit('select', matches.value[cursor.value].row.id, false);
        }
        return;
      }
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
        const list = hits.value;
        const horizontal = ['ArrowLeft', 'ArrowRight'].includes(e.key);
        if (!list || !matches.value.length || e.shiftKey || e.altKey || e.metaKey || e.ctrlKey) return;
        if (horizontal && query.value && field.value?.selectionStart !== query.value.length) return;
        const columns = Math.max(1, getComputedStyle(list).gridTemplateColumns.split(' ').length);
        const step = horizontal ? 1 : (matches.value.length <= columns ? 1 : columns);
        e.preventDefault();
        if (!navigated.value) {
          navigated.value = true;
          cursor.value = 0;
        } else {
          const delta = ['ArrowUp', 'ArrowLeft'].includes(e.key) ? -step : step;
          cursor.value = Math.max(0, Math.min(matches.value.length - 1, cursor.value + delta));
        }
        const row = list.children[cursor.value];
        if (!row) return;
        const area = list.getBoundingClientRect();
        const item = row.getBoundingClientRect();
        if (item.bottom > area.bottom) list.scrollTop += item.bottom - area.bottom;
        if (item.top < area.top) list.scrollTop -= area.top - item.top;
      }
    }

    expose({ focus, blur, resetPressed });

    return {
      field, hits, query, cursor, matches, showHighlight,
      candidateDown, candidateMove, candidateCancel, chooseCandidate, navigate,
    };
  },
  template: `
    <div class="search">
      <input ref="field" v-model="query" placeholder="输入角色名、拼音或简称" aria-label="输入角色名、拼音或简称"
        enterkeyhint="go" autocapitalize="off" autocomplete="off" autocorrect="off" spellcheck="false" @keydown="navigate">
      <div class="list" ref="hits" role="listbox" aria-label="候选角色列表">
        <button v-for="(hit,i) in matches" :key="hit.row.id" type="button" role="option"
          :aria-selected="showHighlight && i===cursor ? 'true' : 'false'"
          :class="{on: showHighlight && i===cursor}" @mousedown.prevent
          @pointerdown="candidateDown(hit.row.id,$event)" @pointermove="candidateMove"
          @pointercancel="candidateCancel" @pointerleave="candidateCancel" @click="chooseCandidate(hit.row.id,$event)">
          <search-label :text="hit.row.zh" :range="hit.field==='zh'?hit.range:null"></search-label>
        </button>
        <p v-if="!matches.length" class="empty-hits" role="status">没有匹配的角色</p>
      </div>
    </div>`,
};
