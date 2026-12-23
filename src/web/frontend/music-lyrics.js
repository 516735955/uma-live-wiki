import { icon, clock } from '/src/web/frontend/player-icons.js';

const readingLabels = { none: '关闭', romaji: '罗马音', kana: '假名' };
const prefKey = 'uma-lyrics-preferences';

// Keep the transcript authoritative. A timing span may cover several readings
// or begin partway through one. Split only the visual fill at those boundaries.
function alignTokens(text, tokens, words) {
  if (!tokens?.length || tokens.map(t => t.text).join('') !== text) return [];
  const result = [];
  let cursor = 0, wordIndex = 0, wordStart = 0;
  for (const token of tokens) {
    const raw = token.text;
    if (!raw) continue;
    const kana = (token.kana || '').replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 96));
    const part = { text: raw, kana, romaji: token.romaji || '', runs: [] };
    if (!/[ぁ-ヿ一-龯々]/.test(raw)) part.kana = part.romaji = '';
    const end = cursor + raw.length;
    while (cursor < end && wordIndex < words.length) {
      const wordEnd = wordStart + words[wordIndex].text.length;
      const from = cursor, to = Math.min(wordEnd, end);
      if (to > from) part.runs.push({
        text: text.slice(from, to), index: wordIndex,
        start: (from - wordStart) / (wordEnd - wordStart),
        length: (to - from) / (wordEnd - wordStart),
      });
      cursor = to;
      if (wordEnd <= end) { wordStart = wordEnd; wordIndex++; }
    }
    cursor = end;
    // Keep Japanese punctuation with the word it belongs to on narrow screens.
    // Retain each timed span so line wrapping never changes the karaoke fill.
    const previous = result.at(-1);
    if (previous && /^[「『（【〈《“‘(]+$/u.test(previous.text)) {
      result.pop();
      part.text = previous.text + raw;
      part.runs.unshift(...previous.runs);
    } else if (previous && /^[」』）】〉》”’)、。，．！？!?…ー]+$/u.test(raw) && !part.romaji && !part.kana) {
      previous.text += raw;
      previous.runs.push(...part.runs);
      continue;
    }
    result.push(part);
  }
  return result;
}

function readLyrics(version) {
  const lyric = version?.lyrics;
  if (!lyric) return [];
  const timing = new Map();
  let last = -1;
  for (const item of lyric.timings || []) {
    if (!item.line_id || !Number.isFinite(item.start_ms) || item.start_ms < 0) continue;
    if (item.start_ms < last || timing.has(item.line_id)) continue;
    timing.set(item.line_id, item);
    last = item.start_ms;
  }
  const rows = (lyric.lines || []).map((text, i) => {
    const id = lyric.line_ids?.[i] || String(i),
      row = timing.get(id);
    const valid = row?.words?.length && row.words.every(w =>
      Number.isFinite(w.start_ms) && w.end_ms > w.start_ms && Number.isFinite(w.end_ms));
    const words = valid && row.words.map(w => w.text).join('') === text ? row.words : [];
    return {
      id,
      text,
      start: row?.start_ms,
      words,
      tokens: alignTokens(text, lyric.reading_tokens_by_id?.[id], words),
      translation: lyric.translation_by_id?.[id] || lyric.translation_lines?.[i],
      kana: lyric.kana_by_id?.[id],
      romaji: lyric.romaji_by_id?.[id],
      auto: lyric.reading_source_by_id?.[id] === 'kuromoji',
      translated: lyric.translation_source_by_id?.[id] === 'netease_tlyric',
    };
  });
  return rows;
}

export const MusicLyrics = {
  props: ['music', 'version', 'song', 'compact'],
  data: () => ({
    readingLabels,
    readingMode: 'romaji',
    showTranslation: true,
    follow: true,
    offset: 0,
    size: 1,
    settings: false,
    frame: null,
    inView: true,
    mediaMs: 0,
    selected: -1,
    returnTimer: null,
  }),
  computed: {
    player() {
      return this.music.player;
    },
    lines() {
      return Vue.markRaw(readLyrics(this.version));
    },
    track() {
      return this.compact ? this.player.current : this.music.trackFor(this.song, this.version);
    },
    same() {
      return !!this.version && this.version.id === this.player.current?.versionId;
    },

    timed() {
      return this.lines.some((row) => row.start != null);
    },
    partial() {
      return this.timed && this.lines.some((row) => row.start == null);
    },
    automatic() {
      return this.lines.some((row) => row.auto);
    },
    hasReading() {
      return this.lines.some(row => row.tokens.some(t => t.romaji || t.kana) || row.kana || row.romaji);
    },
    canTranslation() {
      return this.lines.some((row) => row.translation);
    },
    sourceLabel() {
      const source = this.version?.lyrics?.source || '';
      if (source === 'verified_backing') return '同曲录音比对校时';
      return ({ umamusu_wiki:'Umamusu Wiki', netease_recording_metadata:'网易云音乐', netease:'网易云音乐', netease_yrc:'网易云音乐', utaten:'UtaTen', official:'官方歌词', lyrimuse:'LyriMuse', lrclib:'LRCLIB' })[source.toLowerCase()] || source || '站内整理';
    },
    translationCredit() {
      if (!this.lines.some((row) => row.translated)) return '';
      const name = this.version?.lyrics?.translation_credit;
      return name ? '网易云音乐译文（' + name + '）' : '网易云音乐译文';
    },
    reading() {
      return this.hasReading && this.readingMode !== 'none';
    },
    time() {
      return this.mediaMs + this.offset;
    },
    cues() {
      return this.lines
        .flatMap((line, i) => (line.start == null ? [] : [{ at: line.start, i }]))
        .sort((a, b) => a.at - b.at);
    },
    active() {
      if (!this.same || !this.timed) return -1;
      let lo = 0,
        hi = this.cues.length;
      const time = this.time;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (this.cues[mid].at <= time) lo = mid + 1;
        else hi = mid;
      }
      return this.cues[lo - 1]?.i ?? -1;
    },
    focused() {
      return this.follow && this.same && this.timed ? Math.max(this.active, 0) : this.selected;
    },
  },
  watch: {
    'version.id'() {
      this.init();
    },
    'player.current.id'() {
      this.init();
    },
    'music.focusLine'() {
      this.locate();
    },
    'music.expanded'(open) {
      if (this.compact) return;
      if (open) this.settings = false;
      else if (this.same) this.init();
    },
    'player.status'() {
      this.tick();
    },
    'player.currentTime'() {
      this.tick();
    },
    'player.pendingSeek'() {
      this.tick();
    },
    active(i) {
      if (this.follow && i >= 0) this.reveal(i);
      if (this.lines[i]?.words.length) this.$nextTick(this.tick);
    },
    readingMode: 'layoutChanged',
    showTranslation: 'layoutChanged',
    size: 'layoutChanged',
    offset() {
      this.save();
      this.tick();
    },
  },
  mounted() {
    this.init();
    this.observer = new ResizeObserver(() => {
      this.tick();
      if (this.follow) this.reveal(this.focused, true);
    });
    this.observer.observe(this.$el);
    this.visibility = new IntersectionObserver(([entry]) => {
      this.inView = entry.isIntersecting;
      this.tick();
      if (this.inView && this.follow) this.reveal(this.focused, true);
    });
    this.visibility.observe(this.$el);
    document.addEventListener('pointerdown', this.outside, true);
    document.addEventListener('visibilitychange', this.tick);
  },
  beforeUnmount() {
    this.observer?.disconnect();
    this.visibility?.disconnect();
    document.removeEventListener('pointerdown', this.outside, true);
    clearTimeout(this.returnTimer);
    document.removeEventListener('visibilitychange', this.tick);
    cancelAnimationFrame(this.frame);
  },
  methods: {
    clock,
    layoutChanged() {
      this.save();
      this.$nextTick(this.tick);
      if (this.follow) this.reveal(this.focused, true);
    },
    toggleSettings(name) {
      this.settings = this.settings === name ? false : name;
    },
    dismissSettings(event) {
      if (!this.settings) return;
      event?.stopPropagation();
      this.settings = false;
      this.$refs.adjust?.querySelector('button')?.focus({ preventScroll: true });
    },
    outside(event) {
      if (
        this.settings &&
        !this.$refs.settings?.contains(event.target) &&
        !this.$refs.adjust?.contains(event.target)
      )
        this.settings = false;
    },
    init() {
      clearTimeout(this.returnTimer);
      this.selected = -1;
      this.settings = false;
      this.follow = true;
      this.offset = 0;
      try {
        const prefs = JSON.parse(localStorage.getItem(prefKey) || '{}');
        this.size = Math.max(0.8, Math.min(1.5, Number(prefs.size) || 1));
        this.offset = Math.max(
          -5000,
          Math.min(5000, Number(localStorage.getItem(prefKey + ':' + this.version?.id)) || 0),
        );
        const old = prefs.mode;
        const mode = prefs.readingMode || old;
        this.readingMode = ['none', 'romaji', 'kana'].includes(mode) ? mode : old ? 'none' : 'romaji';
        this.showTranslation = prefs.showTranslation ?? (!old || old === 'translation');
      } catch {}
      this.tick();
      this.locate();
    },
    tick(stamp) {
      cancelAnimationFrame(this.frame);
      if (typeof stamp === 'number' && stamp - this.lastFrame < 30) {
        this.frame = requestAnimationFrame(this.tick);
        return;
      }
      this.lastFrame = performance.now();
      if (!this.same || !this.inView || document.hidden || !this.timed) return;
      const next = Math.round(this.music.currentTime() * 1000);
      if (next !== this.mediaMs) this.mediaMs = next;
      const line = this.lines[this.active];
      if (line?.words.length) {
        const spans = this.$refs.lines?.children[this.active]?.querySelectorAll('.ml-word');
        spans?.forEach((span, index) => {
          const word = line.words[span.dataset.word ?? index];
          if (!word) return;
          const progress = (this.time - word.start_ms) / Math.max(1, word.end_ms - word.start_ms);
          const portion = (progress - Number(span.dataset.from || 0)) / Number(span.dataset.length || 1);
          const fill = Math.round(Math.min(1, Math.max(0, portion)) * 100) + '%';
          if (span.style.getPropertyValue('--fill') !== fill) span.style.setProperty('--fill', fill);
        });
      }
      if (this.player.status === 'playing' && this.timed) {
        this.frame = requestAnimationFrame(this.tick);
      }
    },
    save() {
      try {
        localStorage.setItem(prefKey, JSON.stringify({ readingMode: this.readingMode, showTranslation: this.showTranslation, size: this.size }));
        if (this.version) localStorage.setItem(prefKey + ':' + this.version.id, String(this.offset));
      } catch {}
    },
    locate() {
      const i = this.lines.findIndex((row) => row.id === this.music.focusLine);
      if (i >= 0) {
        this.selected = i;
        this.follow = this.same && this.lines[i].start != null;
        if (!this.compact)
          this.$nextTick(() =>
            requestAnimationFrame(() => {
              const box = this.$refs.lines;
              if (!box?.clientHeight || this.music.expanded || this.music.focusLine !== this.lines[i]?.id) return;
              const section = box.closest('.song-lyrics-section');
              section?.scrollIntoView({ block: 'start', behavior: 'instant' });
            }),
          );
      }
      this.reveal(i >= 0 ? i : this.active, true);
    },
    reveal(i, instant = false) {
      this.$nextTick(() => {
        const box = this.$refs.lines;
        const child = box?.children[Math.max(i, 0)];
        if (!child || !box.clientHeight) return;
        const top = Math.max(0, child.offsetTop - Math.max(0, (box.clientHeight - child.offsetHeight) * 0.42));
        box.scrollTo({
          top,
          behavior:
            instant || i < 0 || matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth',
        });
      });
    },
    browse() {
      if (!this.timed || !this.same) return;
      this.follow = false;
      clearTimeout(this.returnTimer);
      this.returnTimer = setTimeout(this.resume, 5000);
    },
    resume() {
      clearTimeout(this.returnTimer);
      this.follow = true;
      this.selected = -1;
      this.reveal(this.active);
    },
    syncOffset(change) {
      this.offset = change === 0 ? 0 : Math.min(5000, Math.max(-5000, this.offset + change));
    },
    choose(row, i) {
      clearTimeout(this.returnTimer);
      if (row.start == null) { this.follow = false; this.selected = i; return; }
      if (!this.track?.url) return this.music.notify('这个版本暂无音源');
      if (this.same && this.player.duration && row.start > this.player.duration * 1000)
        return this.music.notify('此句超出试听范围');
      this.follow = true;
      this.music.playAt(this.track, Math.max(0, (row.start - this.offset) / 1000));
      this.reveal(i);
    },
  },
  template: `<section class="ml-lyrics" :class="{embedded:!compact}" :style="{'--lyric-scale':size}" @keydown.esc="dismissSettings">
    <div class="ml-lines" v-if="lines.length" ref="lines" @wheel.stop="browse" @touchmove.stop.passive="browse" @pointerdown.self="browse" @keydown.page-down="browse" @keydown.page-up="browse">
      <p v-if="!timed" class="ml-plain">歌词暂时无法滚动</p>
      <button v-for="(row,i) in lines" :key="row.id" :data-line="row.id"
        :class="{current:i===focused||(active>=0 && follow && row.start!=null && row.start===lines[active].start), distant:compact && follow && focused>=0 && Math.abs(i-focused)>2}"
        :aria-current="i===focused?'true':undefined" @click="choose(row,i)">
        <span class="ml-line-main" lang="ja">
          <template v-if="reading && row.tokens.length">
            <span v-for="(token,j) in row.tokens" :key="j" class="ml-unit" :class="{unread:!token[readingMode]}">
              <span v-if="token[readingMode]" class="ml-pronounce" :lang="readingMode==='romaji'?'ja-Latn':'ja'">{{token[readingMode]}}</span>
              <span v-if="i===active && token.runs.length" class="ml-singing"><span v-for="run in token.runs" class="ml-word" :data-word="run.index" :data-from="run.start" :data-length="run.length">{{run.text}}</span></span>
              <span v-else>{{token.text}}</span>
            </span>
          </template>
          <template v-else>
            <span class="ml-pronounce fallback" v-if="reading && row[readingMode]">{{row[readingMode]}}</span>
            <span v-if="row.words.length && i===active" class="ml-singing"><span v-for="word in row.words" class="ml-word">{{word.text}}</span></span>
            <template v-else>{{row.text}}</template>
          </template>
        </span>
        <span v-if="showTranslation && row.translation && row.text!==row.translation" class="ml-line-translation" lang="zh-Hans">{{row.translation}}</span>
      </button>
    </div>
    <p v-else class="ml-blank">{{music.loading && compact?'正在加载歌词':version?.instrumental?'纯音乐':version?'此版本暂无歌词':'暂无歌词'}}</p>
    <button v-if="!follow&&timed&&same" class="ml-resume" @click="resume">${icon('locate')} 当前句</button>
    <div class="ml-lyricbar" ref="adjust" v-if="lines.length">
      <button v-if="hasReading||canTranslation" aria-label="读音与译文" title="读音与译文" :aria-expanded="settings==='language'" @click="toggleSettings('language')">${icon('language')}</button>
      <button aria-label="歌词设置" title="歌词设置" :aria-expanded="settings==='layout'" @click="toggleSettings('layout')">${icon('sliders')}</button>
      <button aria-label="歌词来源" title="歌词来源" :aria-expanded="settings==='source'" @click="toggleSettings('source')">${icon('info')}</button>
    </div>
    <div v-if="settings" ref="settings" class="ml-adjust" role="group" :aria-label="settings==='language'?'读音与译文':settings==='source'?'歌词来源':'歌词设置'">
      <template v-if="settings==='language'">
        <div v-if="hasReading" class="ml-read-choice"><span>读音</span><button v-for="key in ['none','kana','romaji']" :key="key" :class="{on:readingMode===key}" :aria-pressed="readingMode===key" @click="readingMode=key">{{readingLabels[key]}}</button></div>
        <div v-if="canTranslation"><span>中文译文</span><button class="ml-switch" role="switch" aria-label="中文译文" :aria-checked="showTranslation" @click="showTranslation=!showTranslation"></button></div>
      </template>
      <template v-else-if="settings==='layout'">
      <div v-if="lines.length"><span>字号</span><button aria-label="缩小歌词" :disabled="size<=.8" @click="size=Math.max(.8,size-.1)">A−</button>
        <button aria-label="重置字号" @click="size=1">{{Math.round(size*100)}}%</button>
        <button aria-label="放大歌词" :disabled="size>=1.5" @click="size=Math.min(1.5,size+.1)">A＋</button>
      </div>
      <div v-if="timed"><span>歌词偏移</span><button aria-label="歌词延后 0.1 秒" @click="syncOffset(-100)">−</button>
        <button title="重置偏移" @click="syncOffset(0)">{{offset>0?'+':''}}{{(offset/1000).toFixed(1)}}s</button>
        <button aria-label="歌词提前 0.1 秒" @click="syncOffset(100)">＋</button>
      </div>
      </template>
      <template v-else>
        <strong>歌词来源</strong>
        <p>{{sourceLabel}}</p>
        <p v-if="translationCredit">{{translationCredit}}</p>
        <p v-if="automatic">Kuromoji 自动标注读音</p>
      </template>
    </div>
  </section>`,
};
