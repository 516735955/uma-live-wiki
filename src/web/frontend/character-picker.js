import { createSelectionSearch, SearchLabel } from './selection-search.js';

export const CharacterPicker = {
  components: { SearchLabel },
  props: { rows:Array, selected:String, disabled:Boolean, game:Boolean },
  emits: ['pick', 'preview'],
  setup(props) {
    const query = Vue.ref('');
    const grid = Vue.ref(null);
    const search = Vue.computed(() => createSelectionSearch(props.rows));
    const items = Vue.computed(() => query.value.trim()
      ? search.value(query.value) : props.rows.map(row => ({ row })));
    Vue.watch(query, () => { if (grid.value) grid.value.scrollTop = 0; }, { flush:'post' });
    return { query, items, grid };
  },
  template: `
    <div :class="game ? 'player-search' : 'settings-search-wrap'">
      <input v-model="query" :class="game ? 'bg-input' : 'account-input settings-search-input'"
        type="search" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="搜索角色" aria-label="搜索角色">
    </div>
    <div :class="game ? 'battle-pages' : 'settings-picker'">
      <div ref="grid" :class="game ? 'battle-page structured-list player-roster' : 'settings-char-grid'">
        <button v-for="{ row, field, range } in items" :key="row.id" type="button" :disabled="disabled"
          :class="game ? { chosen:selected === row.id } : ['settings-char-item',{ active:selected === row.id }]"
          @click="$emit('pick',row.id)" @focus="$emit('preview',row.id)">
          <img v-if="game" :src="row.av" alt="" loading="lazy">
          <span v-else class="settings-char-avatar" :style="{ '--char-color': row.color || 'var(--accent-primary)' }">
            <img v-if="row.image" :src="row.image" alt="" loading="lazy" decoding="async">
            <span v-else>{{ (row.zh || '?').slice(0, 1) }}</span>
          </span>
          <span :class="{ 'settings-char-name': !game }">
            <search-label :text="row.zh || row.ja" :range="field === 'zh' ? range : undefined"/>
          </span>
        </button>
      </div>
    </div>
  `,
};
