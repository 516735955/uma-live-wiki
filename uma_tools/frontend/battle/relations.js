const kinds = ['character', 'voice', 'song', 'album'];

export function relationEntries(detail) {
  return (Array.isArray(detail?.relations) ? detail.relations : [])
    .filter(entry => kinds.includes(entry?.kind) && typeof entry.id === 'string' && entry.id);
}

export const BattleRelations = {
  props: { detail: Object, expected: Array, mode: String },
  emits: ['open'],
  computed: {
    rows() {
      const rows = [];
      const music = [];
      for (const entry of relationEntries(this.detail)) {
        if (entry.kind === 'song' || entry.kind === 'album') music.push(entry);
        else if (entry.kind === 'character' || !rows.length) rows.push([entry]);
        else rows.at(-1).push(entry);
      }
      if (music.length) rows.push(music);
      return rows;
    },
  },
  template: `
    <div v-if="rows.length" class="bg-character-links">
      <div v-for="row in rows" :key="row[0].kind + ':' + row[0].id" class="bg-character-link-row">
        <button v-for="entry in row" :key="entry.kind + ':' + entry.id" type="button" class="bg-chip"
          @click="$emit('open', entry.kind, entry.id)">
          <img v-if="entry.avatar" :src="entry.avatar" alt="">{{ entry.label }}
        </button>
      </div>
    </div>`,
};
