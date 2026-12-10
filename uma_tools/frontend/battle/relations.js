export const BattleRelations = {
  props: { detail: Object, expected: Array, mode: String },
  emits: ['open'],
  computed: {
    characters() {
      if (this.detail?.characters?.length) return this.detail.characters;
      return this.mode === 'song' ? [] : (this.expected || []).map(a => ({ character_id: a.id, label: a.label, av: a.av }));
    },
    songId() {
      return this.mode === 'song' ? this.expected?.[0]?.id : this.detail?.song_id;
    },
  },
  template: `
    <div class="bg-character-links">
      <div v-for="ch in characters" :key="ch.character_id" class="bg-character-link-row">
        <button type="button" class="bg-chip" @click="$emit('open', 'character', ch.character_id)">
          <img v-if="ch.av" :src="ch.av" alt="">{{ ch.label }}
        </button>
        <button v-if="ch.voice_actor_id" type="button" class="bg-chip" @click="$emit('open', 'voice', ch.voice_actor_id)">
          <img v-if="ch.voice_actor_avatar" :src="ch.voice_actor_avatar" alt="">{{ ch.voice_actor_name }}
        </button>
      </div>
      <div v-if="songId || detail?.album_id" class="bg-character-link-row">
        <button v-if="songId" type="button" class="bg-chip" @click="$emit('open', 'song', songId)">歌曲详情 ↗</button>
        <button v-if="detail?.album_id" type="button" class="bg-chip" @click="$emit('open', 'album', detail.album_id)">专辑详情 ↗</button>
      </div>
    </div>`,
};
