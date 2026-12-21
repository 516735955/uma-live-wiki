export function gameText(value) {
  return String(value ?? '').replace(/[\u25b2-\u25c5\u23e9-\u23ef\u276e\u276f\u2039\u203a\ufe0f\u00b7\u2022\u2027\u2219\u22c5\u30fb\uff65\u2190-\u21ff\u2794-\u27bf\u27f0-\u27ff\u2900-\u297f\u2b00-\u2b11\u2b30-\u2b4c]/gu, ' ').trim();
}
const kinds = ['character', 'voice', 'song', 'album'];

export function relationEntries(detail) {
  return (Array.isArray(detail?.relations) ? detail.relations : [])
    .filter(entry => kinds.includes(entry?.kind) && typeof entry.id === 'string' && entry.id);
}

export const BattleRelations = {
  methods: { gameText },
  props: { detail: Object },
  emits: ['open'],
  computed: {
    rows() {
      const rows = [];
      const music = [];
      for (const entry of relationEntries(this.detail)) {
        if (entry.kind === 'song' || entry.kind === 'album') music.push(entry);
        else if (entry.kind === 'character' || !rows.length) rows.push([entry]);
        else rows[rows.length - 1].push(entry);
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
          <img v-if="entry.avatar" :src="entry.avatar" alt="">{{ gameText(entry.label) }}
        </button>
      </div>
    </div>`,
};
