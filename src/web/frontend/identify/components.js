import { groups, kinds, visual } from './rules.js';
import { Glyph } from './glyph.js';
import { GamePortrait } from './portrait.js';

const { computed, ref, watch, onBeforeUnmount, onMounted, nextTick } = Vue;
const parts = groups.slice(0, 2).flatMap(group => group.types);
const idOf = value => value?.id ?? value;
const wiki = (section, id) => '/zh-Hans/database/' + section + '/' + encodeURIComponent(id);
const characterProps = { charInfo: Function, charName: Function };

function characterLabel(props, value) {
  const id = idOf(value);
  if (!id) return '';
  const row = props.charInfo?.(id);
  const name = props.charName?.(id);
  return value.label || value.zh || row?.zh || (name !== id && name) || value.ja || row?.ja || '未知角色';
}

export const IdentifyTypePicker = {
  name: 'IdentifyTypePicker',
  components: { Glyph },
  props: {
    modelValue: { type: String, default: 'silhouette' },
    allowOverall: Boolean, compact: Boolean, disabled: Boolean, showExample: Boolean,
  },
  emits: ['update:modelValue', 'example'],
  setup(props, { emit }) {
    const group = computed(() => groups.find(({types}) => types.includes(props.modelValue)));
    function select(type) {
      if (!props.disabled && type !== props.modelValue) emit('update:modelValue', type);
    }
    return { group, groups, kinds, visual, select };
  },
  template: `
    <section class="identify-picker" :class="{'is-compact':compact}" aria-label="识马题型">
      <div class="id-groups" role="group" aria-label="题型分类">
        <button v-if="allowOverall" type="button" :disabled="disabled" :aria-pressed="modelValue==='overall'" @click="select('overall')">综合</button>
        <button v-for="item in groups" :key="item.label" type="button" :disabled="disabled"
          :aria-pressed="group===item" @click="group!==item && select(item.types[0])">{{item.label}}</button>
        <button v-if="showExample" type="button" class="id-example" :disabled="disabled || !visual.includes(modelValue)"
          :style="{visibility:visual.includes(modelValue)?'visible':'hidden'}" @click="$emit('example',modelValue)">
          <glyph name="observation"/>看示例
        </button>
      </div>
      <div class="id-types" role="group" aria-label="选择题型">
        <button v-for="type in (group || groups[0]).types" :key="type" type="button" :disabled="disabled"
          :aria-pressed="modelValue===type" @click="select(type)"><glyph :name="type"/>{{kinds[type]}}</button>
      </div>
    </section>`,
};

const Swatches = {
  props: { colors: Array, sample: Number, interactive: Boolean },
  emits: ['pick'],
  template: `
    <div class="identify-strip" :class="{'is-picker':interactive}" :role="interactive?'group':'img'" aria-label="七色取样">
      <template v-for="(color,i) in colors" :key="i">
        <button v-if="interactive" type="button" :aria-label="'取色点'+(i+1)" :aria-pressed="i===sample"
          :style="{backgroundColor:color}" @click="$emit('pick',i)"></button>
        <i v-else :style="{backgroundColor:color}"></i>
      </template>
    </div>`,
};

const VoiceButton = {
  props: { url: String },
  setup(props) {
    const state = ref('idle');
    let player, timer;
    function stop(next = 'idle') {
      clearTimeout(timer);
      if (player) {
        player.onplaying = player.onended = player.onerror = player.onpause = null;
        player.pause();
        player.removeAttribute('src');
        player.load();
        player = null;
      }
      state.value = next;
    }
    async function toggle() {
      if (player) return stop();
      const sound = player = new Audio();
      state.value = 'loading';
      const fail = () => { if (sound === player) stop('error'); };
      sound.onerror = fail;
      sound.onended = sound.onpause = () => { if (sound === player) stop(); };
      sound.onplaying = () => {
        if (sound === player) { clearTimeout(timer); state.value = 'playing'; }
      };
      timer = setTimeout(fail, 10000);
      sound.src = props.url;
      try { await sound.play(); } catch { fail(); }
    }
    function silenceHidden() { if (document.hidden) stop(); }
    watch(() => props.url, () => stop());
    onMounted(() => document.addEventListener('visibilitychange', silenceHidden));
    onBeforeUnmount(() => {
      document.removeEventListener('visibilitychange', silenceHidden);
      stop();
    });
    return { toggle, state };
  },
  template: `
    <button type="button" class="id-action id-voice" :aria-pressed="state==='playing'" @click="toggle">
      <svg viewBox="0 0 20 20" aria-hidden="true" fill="currentColor">
        <rect v-if="state==='playing' || state==='loading'" x="4" y="4" width="12" height="12" rx="2"/>
        <path v-else d="M5 3Q5 1 7 2L18 9Q20 10 18 11L7 18Q5 19 5 17Z"/>
      </svg>{{({idle:'回听原声',loading:'加载中',playing:'播放中',error:'重新播放'})[state]}}
    </button>`,
};

const Letter = {
  props: { line: Object },
  template: `<blockquote class="identify-quote"><strong v-if="line.zh">{{line.zh}}</strong>
    <span v-if="line.ja && line.ja!==line.zh" lang="ja">{{line.ja}}</span></blockquote>`,
};

const Profile = {
  props: { profile: Object },
  template: `<dl class="id-profile">
    <div><dt>身高</dt><dd>{{profile.height ? profile.height+'cm' : '未公开'}}</dd></div>
    <div><dt>生日</dt><dd>{{profile.birth || '未公开'}}</dd></div>
    <div><dt>官方体重</dt><dd>{{profile.weight || '未公开'}}</dd></div>
  </dl>`,
};

const HistoryHints = {
  props: { clues: Array, count: Number, score: Number, hint: String, evidence: Array, solved: Boolean },
  setup(props) {
    const visible = computed(() => props.solved ? 5 : Math.max(0, Math.min(5, props.count ?? 1)));
    return { visible };
  },
  template: `
    <div class="id-history">
      <div v-if="!solved" class="id-hint-level">
        <b>{{hint || '第'+visible+'条线索'}}</b><strong v-if="score!=null">{{score}}分</strong>
        <slot/>
      </div>
      <ol class="identify-facts" aria-live="polite">
        <li v-for="n in 5" :key="n" :class="{'is-new':!solved && n===visible,'is-conflict':evidence?.[n-1]===false}">
          <b>{{n}}</b>
          <span v-if="n<=visible && clues[n-1]">{{clues[n-1]}}</span>
          <i v-else aria-label="尚未揭示"></i>
          <strong v-if="evidence?.[n-1]===false" aria-label="与误选角色矛盾">×</strong>
        </li>
      </ol>
    </div>`,
};

const matchProps = {
  ...characterProps, compact: Boolean, candidates: Array, blind: Boolean, disabled: Boolean,
  modelValue: Array, search: Function, reveal: Object, outcome: Object, elapsedMs: Function,
};
const matchEvents = ['update:modelValue', 'submit'];

export const IdentifyMatchBoard = {
  name: 'IdentifyMatchBoard',
  components: { Letter, VoiceButton },
  props: { ...matchProps, lines: { type: Array, required: true }, questionId: String },
  emits: matchEvents,
  setup(props, { emit }) {
    const active = ref(0);
    const draft = ref([]);
    const submitted = ref(false);
    const query = ref('');
    const results = ref([]);
    const searching = ref(false);
    const failed = ref(false);
    const cursor = ref(0);
    const names = new Map();
    const slots = ['A','B','C'];
    const actual = computed(() => props.outcome || props.reveal);
    const locked = computed(() => !!props.reveal || props.disabled || submitted.value);
    const complete = computed(() => slots.every((_, i) => draft.value[i]) && new Set(draft.value).size === 3);
    const label = value => characterLabel(props, names.get(value) || props.candidates?.find(c => c.id===value) || value);
    function expected(i) {
      const detail = actual.value?.detail || props.reveal?.detail;
      return props.lines[i]?.characterId ?? detail?.pair?.[i] ?? detail?.answer?.[i] ?? props.reveal?.expected?.[i]?.id;
    }
    function chosen(i) {
      if (!props.reveal) return draft.value[i];
      return !actual.value?.timedOut && !actual.value?.rejection && actual.value?.answers?.[i];
    }
    function mark(i) {
      return chosen(i) && expected(i) ? (chosen(i) === expected(i) ? '✓' : '×') : '';
    }
    function change(i) {
      active.value = i;
      query.value = '';
    }
    function assign(item) {
      if (locked.value || !item?.id) return;
      names.set(item.id, item);
      const next = slots.map((_, i) => draft.value[i] === item.id ? null : draft.value[i] || null);
      next[active.value] = item.id;
      draft.value = next;
      emit('update:modelValue', next.slice());
      const open = slots.map((_, i) => (active.value+i+1)%3).find(i => !next[i]);
      change(open ?? active.value);
    }
    function submit() {
      if (locked.value || !complete.value) return;
      submitted.value = true;
      emit('submit', draft.value.slice(), props.elapsedMs?.());
    }
    watch(() => props.questionId, (_, previous) => {
      names.clear();
      change(0);
      submitted.value = false;
      draft.value = previous == null ? props.modelValue?.slice() || [] : [];
    }, { immediate: true });
    watch(() => props.modelValue, value => { draft.value = value?.slice() || []; });
    watch(() => props.disabled, value => { if (!value) submitted.value = false; });
    watch([query, locked], async ([text, blocked], _, invalidate) => {
      cursor.value = 0;
      results.value = [];
      failed.value = searching.value = false;
      if (blocked || !text.trim()) return;
      searching.value = true;
      let stale = false;
      invalidate(() => { stale = true; });
      try {
        const rows = await props.search?.(text.trim());
        if (!stale) results.value = rows || [];
      } catch { if (!stale) failed.value = true; }
      finally { if (!stale) searching.value = false; }
    });
    function navigate(event) {
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === 'Enter') assign(results.value[cursor.value]);
      else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        cursor.value = Math.max(0, Math.min(results.value.length-1, cursor.value + (event.key==='ArrowDown'?1:-1)));
        event.target.parentElement.querySelectorAll('button')[cursor.value]?.scrollIntoView({block:'nearest'});
      } else return;
      event.preventDefault();
    }
    return { slots, active, draft, change, assign, submit, complete, locked, submitted, label, mark, expected,
      chosen, actual, query, results, searching, failed, navigate, cursor, wiki };
  },
  template: `
    <div class="identify-match" :class="{'is-solution':reveal,'is-compact':compact}">
      <div class="id-letters" role="group" aria-label="三封留言">
        <button v-for="(name,i) in slots" :key="name" type="button" :aria-pressed="i===active" @click="change(i)">
          <b>{{name}}</b><span>{{reveal ? label(expected(i)) : chosen(i) ? label(chosen(i)) : '待配对'}}</span>
          <strong v-if="reveal && mark(i)" :class="mark(i)==='×'?'bad':'ok'">{{mark(i)}}</strong>
        </button>
      </div>
      <letter :key="active" :line="lines[active]"/>
      <template v-if="!reveal">
        <div v-if="blind" class="id-search">
          <input type="search" v-model="query" :disabled="locked" placeholder="搜索马娘" :aria-label="'为'+slots[active]+'搜索马娘'" @keydown.stop="navigate">
          <div class="id-results" v-if="query.trim()">
            <button v-for="(item,i) in results" type="button" :key="item.id" :disabled="locked"
              :aria-current="cursor===i" @mousedown.prevent @click="assign(item)">
              {{label(item)}}<b v-if="draft.includes(item.id)">{{slots[draft.indexOf(item.id)]}}</b>
            </button>
            <span v-if="!results.length">{{searching?'搜索中…':failed?'搜索失败，请重新输入':'没有匹配的角色'}}</span>
          </div>
        </div>
        <div v-else class="id-candidates">
          <button v-for="item in candidates" :key="item.id" type="button" :disabled="locked"
            :aria-pressed="draft.includes(item.id)" @click="assign(item)">
            <img v-if="item.av || charInfo?.(item.id)?.av" :src="item.av || charInfo(item.id).av" alt="">
            <span>{{label(item)}}</span><b v-if="draft.includes(item.id)">{{slots[draft.indexOf(item.id)]}}</b>
          </button>
        </div>
        <button type="button" class="id-submit" :disabled="locked || !complete"
          @pointerdown.left.prevent="$event.isPrimary && submit()" @click="!$event.detail && submit()">{{submitted?'提交中…':'提交配对'}}</button>
      </template>
      <div v-else class="id-match-footer">
        <div class="identify-verdict">
          <b v-if="actual?.timedOut" class="bad">超时</b>
          <b v-else-if="mark(active)" :class="mark(active)==='×'?'bad':'ok'">{{mark(active)==='×'?'答错了':'答对了'}}</b>
          <strong>✓ {{label(expected(active))}}</strong>
          <span class="identify-mistake" v-if="mark(active)==='×'">× 你选了{{label(chosen(active))}}</span>
        </div>
        <div class="id-actions">
          <voice-button v-if="lines[active]?.voiceUrl" :key="active" :url="lines[active].voiceUrl"/>
          <a v-if="expected(active)" class="id-action" :href="wiki('characters',expected(active))" target="_blank" rel="noopener">角色资料</a>
          <slot/>
        </div>
      </div>
    </div>`,
};

const DetailArt = {
  components: { Swatches },
  props: { image: String, colors: Array, sample: Number, interactive: Boolean, label: String },
  emits: ['pick'],
  template: `
    <div class="id-art">
      <swatches v-if="colors?.length" :colors="colors" :sample="sample" :interactive="interactive" @pick="$emit('pick',$event)"/>
      <img v-else-if="image" class="identify-layer" :src="image" :alt="label">
    </div>`,
};

const PortraitPlate = {
  components: { GamePortrait },
  props: { data: Object, sample: Number, name: String, layer: String },
  template: `
    <figure class="id-plate">
      <game-portrait :full="data.full" :type="data.type" :layer="layer" :outline="data.outline"
        :bust="data.bust" :locator="data.locator" :sample="sample" :name="name"/>
      <figcaption v-if="data.outfit">{{data.outfit}}</figcaption>
    </figure>`,
};

export const IdentifyClueStage = {
  name: 'IdentifyClueStage',
  components: { Swatches, PortraitPlate, DetailArt, Letter, Profile, HistoryHints, VoiceButton, IdentifyMatchBoard },
  props: {
    ...matchProps, question: Object, cluePicture: Function,
    historyCount: Number, historyScore: Number, historyHint: String, historyLoading: Boolean,
  },
  emits: [...matchEvents, 'next-clue'],
  setup(props, { emit }) {
    const sample = ref(0);
    const actual = computed(() => props.outcome || props.reveal);
    const clue = computed(() => props.reveal
      ? (props.outcome?.detail || props.reveal.detail || {})
      : (props.question?.clue || {}));
    const round = computed(() => props.reveal?.questionId || props.outcome?.questionId || props.question?.questionId || clue.value.ticket);
    watch([round, () => clue.value.full], () => { sample.value = 0; });
    const match = computed(() => clue.value.type === 'match' && clue.value.lines?.length === 3);
    const picture = computed(() => {
      if (props.reveal) {
        if (!clue.value.image) return {};
        const current = props.question?.questionId && props.question.questionId === round.value ? props.question : null;
        return props.cluePicture?.(current, clue.value.image) || { src: clue.value.image };
      }
      if (clue.value.kind !== 'layer' && !clue.value.target) return {};
      return props.cluePicture?.(props.question) || { src: clue.value.image || props.charInfo?.(clue.value.target)?.av };
    });
    const answer = computed(() => clue.value.answer || clue.value.target || props.reveal?.expected?.[0]?.id);
    const wrong = computed(() => {
      const result = actual.value;
      if (!props.reveal || result.correct !== false || result.timedOut || result.rejection) return null;
      return result.answers?.[0] || null;
    });
    const other = computed(() => wrong.value && clue.value.alternatives?.find(item => item.id === wrong.value));
    const line = computed(() => clue.value.lines?.find(row => row.id === 'line-'+clue.value.correctIndex) || clue.value.lines?.[0]);
    const otherLine = computed(() => {
      if (!wrong.value) return null;
      return clue.value.lines?.find(row => row.id === wrong.value || row.characterId === wrong.value)
        || other.value?.line || (other.value?.zh || other.value?.ja ? other.value : null);
    });
    const label = value => characterLabel(props, value);
    const wrongLabel = computed(() => {
      if (clue.value.type === 'reverse') return otherLine.value ? label(otherLine.value.characterId)+'的台词' : '其他台词';
      return label(wrong.value);
    });
    const status = computed(() => actual.value?.timedOut ? '超时' : actual.value?.correct ? '答对了' : wrong.value ? '答错了' : '答案');
    const links = computed(() => [
      ['角色资料', 'characters', answer.value],
      ['原型马', 'horses', clue.value.horseId],
      ['赛事', 'races', clue.value.raceId],
    ].filter(([, , id]) => id).map(([name, section, id]) => ({ name, href: wiki(section, id) })));
    const submit = (ids, time) => emit('submit', ids, time);
    return { clue, round, match, picture, answer, wrong, other, line, otherLine, label, wrongLabel, status,
      links, sample, actual, submit };
  },
  template: `
    <section class="identify-clue" :class="{'is-compact':compact, 'is-solution':reveal, 'is-match':match,
      'has-portrait':reveal && clue.full, 'has-miss':wrong}" :data-type="clue.type">
      <identify-match-board v-if="match" :question-id="round" :lines="clue.lines" :compact="compact"
        :candidates="candidates || question?.options || reveal?.options" :blind="blind" :disabled="disabled"
        :char-info="charInfo" :char-name="charName" :search="search" :elapsed-ms="elapsedMs" :reveal="reveal" :outcome="outcome"
        :model-value="modelValue" @update:model-value="$emit('update:modelValue',$event)" @submit="submit"><slot/></identify-match-board>
      <template v-else-if="!reveal">
        <div v-if="clue.kind==='layer'" class="id-art"><img class="identify-layer" v-bind="picture" alt="本题图像"></div>
        <swatches v-else-if="clue.colors" :colors="clue.colors"/>
        <profile v-else-if="clue.profile" :profile="clue.profile"/>
        <history-hints v-else-if="clue.clues" :clues="clue.clues" :count="historyCount ?? clue.clues.length"
          :score="historyScore" :hint="historyHint">
          <button v-if="!clue.stepMs && clue.clues.length < clue.clueCount" class="id-action" type="button"
            :disabled="disabled || historyLoading" @click="$emit('next-clue')">下一条线索</button>
        </history-hints>
        <div v-else-if="clue.target" class="id-target">
          <img v-bind="picture" alt=""><strong>{{label(clue.target)}}</strong><span>哪一句是她说的？</span>
        </div>
        <letter v-else-if="line" :line="line"/>
      </template>
      <template v-else>
        <portrait-plate v-if="clue.full" :data="clue" :layer="picture.src" :sample="sample" :name="label(answer)"/>
        <div class="identify-proof">
          <div class="identify-verdict">
            <b :class="{ok:actual?.correct,bad:wrong || actual?.timedOut}">{{status}}</b>
            <strong>✓ {{label(answer)}}</strong>
            <span v-if="wrong" class="identify-mistake">× 你选了{{wrongLabel}}</span>
          </div>
          <div v-if="clue.image || clue.colors" class="id-comparison" :class="{'is-pair':other?.asset || other?.colors}">
            <detail-art :image="picture.src" :colors="clue.colors" :label="label(answer)+'的题图'"
              :interactive="!!clue.locator?.samples?.length" :sample="sample" @pick="sample=$event"/>
            <detail-art v-if="other?.asset || other?.colors" :image="other.asset" :colors="other.colors" :label="wrongLabel+'的题图'"/>
          </div>
          <history-hints v-else-if="clue.clues" :clues="clue.clues" solved :evidence="wrong ? clue.evidence?.[wrong] : undefined"/>
          <div v-else-if="clue.profile || line" class="id-comparison" :class="{'is-pair':otherLine || (wrong && clue.profiles?.[wrong])}">
            <profile v-if="clue.profile" :profile="clue.profile"/>
            <letter v-else-if="line" :line="line"/>
            <profile v-if="wrong && clue.profiles?.[wrong]" :profile="clue.profiles[wrong]"/>
            <letter v-else-if="otherLine" :line="otherLine"/>
          </div>
          <div class="id-actions">
            <voice-button v-if="line?.voiceUrl" :url="line.voiceUrl"/>
            <a v-for="link in links" :key="link.name" class="id-action" :href="link.href" target="_blank" rel="noopener">{{link.name}}</a>
            <slot/>
          </div>
        </div>
      </template>
    </section>`,
};

export const IdentifyDemoModal = {
  name: 'IdentifyDemoModal',
  components: { PortraitPlate, DetailArt },
  props: { ...characterProps, demo: Object, title: String, loading: Boolean, error: [Boolean, String, Object] },
  emits: ['close', 'retry'],
  setup(props, { emit }) {
    const dialog = ref(null);
    const sample = ref(0);
    const name = computed(() => props.demo?.name || characterLabel(props, props.demo?.id || props.demo?.answer));
    watch(() => props.demo, () => { sample.value = 0; });
    function keydown(event) {
      if (event.key !== 'Escape' || event.isComposing) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      emit('close');
    }
    onMounted(() => {
      dialog.value.showModal();
      window.addEventListener('keydown', keydown, true);
    });
    onBeforeUnmount(() => {
      window.removeEventListener('keydown', keydown, true);
      dialog.value?.close();
    });
    return { dialog, name, sample, kinds };
  },
  template: `
    <teleport to="body">
      <dialog ref="dialog" class="identify-demo" :aria-label="title || '看示例'" @keydown.stop @cancel.prevent="$emit('close')">
        <header>
          <h2>{{title || kinds[demo?.type] || '看示例'}}</h2>
          <button type="button" aria-label="关闭" autofocus @click="$emit('close')">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18"/></svg>
          </button>
        </header>
        <div v-if="loading" role="status" class="id-notice">正在加载立绘…</div>
        <div v-else-if="error || !demo?.full" role="alert" class="id-notice">立绘加载失败
          <button class="id-action" type="button" @click="$emit('retry')">重新加载</button>
        </div>
        <div v-else class="id-demo-body" :class="{'is-outfit':!demo.image && !demo.colors}">
          <portrait-plate :data="demo" :layer="demo.image" :sample="sample" :name="name"/>
          <div v-if="demo.image || demo.colors" class="id-demo-detail">
            <strong>{{name}}</strong>
            <detail-art :image="demo.image" :colors="demo.colors" :sample="sample" :label="name+kinds[demo.type]"
              :interactive="!!demo.locator?.samples?.length" @pick="sample=$event"/>
          </div>
        </div>
      </dialog>
    </teleport>`,
};

export const IdentifyAlbumPanel = {
  name: 'IdentifyAlbumPanel',
  components: { Glyph, IdentifyDemoModal },
  props: {
    characters: { type: Array, required: true },
    collection: { type: Object, default: () => ({}) },
    loggedIn: Boolean, loadAlbum: { type: Function, required: true }, loadExample: { type: Function, required: true },
  },
  setup(props) {
    const grid = ref(null);
    const query = ref('');
    const filter = ref(0);
    const selected = ref(null);
    const detail = ref(null);
    const loading = ref(false);
    const error = ref(false);
    const preview = ref(null);
    const backPanels = Vue.inject('battleBackPanels', null);
    watch(selected, (row, _, cleanup) => {
      if (!row || !backPanels) return;
      const close = () => {
        if (preview.value) preview.value = null;
        else back();
      };
      backPanels.add(close);
      cleanup(() => backPanels.delete(close));
    }, { flush:'sync' });
    const reload = ref(0);
    const filters = ['全部','已点亮','未点亮'];
    const name = row => row.zh || row.label || row.ja || row.name;
    const record = row => props.loggedIn && props.collection[row.id];
    const lit = row => !!(record(row)?.correct || record(row)?.parts?.length || record(row)?.outfits?.length);
    const stats = computed(() => {
      let count = 0, found = 0, outfits = 0;
      for (const row of props.characters) {
        if (lit(row)) count++;
        found += record(row)?.parts?.length || 0;
        outfits += record(row)?.outfits?.length || 0;
      }
      return { count, found, outfits };
    });
    const rows = computed(() => {
      const term = query.value.trim().normalize('NFKC').toLowerCase();
      return props.characters.filter(row => (!filter.value || lit(row)===(filter.value===1)) &&
        (!term || [name(row), row.ja, row.en, row.pinyin, row.aliases].some(text =>
          text && String(text).normalize('NFKC').toLowerCase().includes(term))));
    });
    watch([query, filter], () => { if (grid.value) grid.value.scrollTop = 0; });
    watch(() => props.loggedIn, () => { selected.value = null; });
    watch([selected, reload, () => props.loggedIn], async ([row], _, invalidate) => {
      preview.value = detail.value = null;
      error.value = loading.value = false;
      if (!row) return;
      let stale = false;
      invalidate(() => { stale = true; });
      loading.value = true;
      try {
        const result = await props.loadAlbum(row.id);
        if (!stale && result?.id === row.id) detail.value = result;
        else if (!stale) error.value = true;
      } catch { if (!stale) error.value = true; }
      finally { if (!stale) loading.value = false; }
    });
    async function showPart(type) {
      const row = selected.value;
      const task = { loading:true, title:kinds[type], type };
      preview.value = task;
      try {
        const demo = await props.loadExample(type, row.id);
        if (Vue.toRaw(preview.value) === task) preview.value = { type, title:kinds[type], demo:{...demo, name:name(row)} };
      } catch {
        if (Vue.toRaw(preview.value) === task) preview.value = { type, title:kinds[type], error:true };
      }
    }
    function showOutfit(look) {
      preview.value = { title:name(selected.value), demo:{ full:look.full, outfit:look.name, name:name(selected.value), bust:look.bust } };
    }
    function back() {
      const id = selected.value?.id;
      selected.value = null;
      nextTick(() => grid.value?.children[rows.value.findIndex(row => row.id === id)]?.focus({ preventScroll:true }));
    }
    return { grid, query, filter, filters, rows, lit, selected, stats, parts, kinds, name, detail,
      loading, error, reload, preview, showPart, showOutfit, back };
  },
  template: `
    <section class="identify-album" aria-label="角色图鉴">
        <div class="id-album-browse" v-show="!selected">
          <div v-if="!loggedIn" class="id-counts">登录后答对正式视觉题，即可点亮部位和造型</div>
          <div v-else class="id-counts">
            <span>已点亮 <b>{{stats.count}}</b>/{{characters.length}}</span>
            <span>部位 <b>{{stats.found}}</b></span><span>造型 <b>{{stats.outfits}}</b></span>
          </div>
          <div class="id-filters">
            <input v-model="query" type="search" aria-label="搜索角色" placeholder="搜索角色">
            <div role="group" aria-label="点亮状态">
              <button v-for="(label,i) in filters" type="button" :key="i" :aria-pressed="i===filter" @click="filter=i">{{label}}</button>
            </div>
          </div>
          <div class="id-roster" ref="grid">
            <button v-for="row in rows" :key="row.id" type="button" :class="{'is-lit':lit(row)}"
              :aria-label="name(row)+(lit(row)?'，已点亮':'，未点亮')" @click="selected=row">
              <img v-if="row.av" :src="row.av" loading="lazy" alt=""><glyph v-else name="silhouette"/>
              <span>{{name(row)}}</span>
            </button>
            <div v-if="!rows.length" class="id-notice">{{query ? '没有匹配的角色' : filter===1 ? '还没有点亮角色' : '暂无角色'}}</div>
          </div>
        </div>
        <div v-if="selected" class="id-album-page">
          <header><button type="button" class="id-action" @click="back">返回图鉴</button>
            <strong>{{name(selected)}}</strong></header>
          <div v-if="loading" class="id-notice" role="status">加载中…</div>
          <div v-else-if="error" class="id-notice" role="alert">图鉴加载失败<button class="id-action" type="button" @click="reload++">重试</button></div>
          <div v-else-if="detail" class="id-unlocks">
            <h3>视觉部位 <b>{{detail.unlockedParts.length}}/8</b></h3>
            <div class="id-parts">
              <button v-for="type in parts" type="button" :key="type" :disabled="!detail.unlockedParts.includes(type)"
                :aria-label="kinds[type]+(!detail.parts.includes(type)?'，无此题型':detail.unlockedParts.includes(type)?'，已点亮':'，未点亮')"
                :class="{'is-absent':!detail.parts.includes(type)}" @click="showPart(type)">
                <glyph :name="type"/>{{kinds[type]}}</button>
            </div>
            <h3>角色造型 <b>{{detail.outfits.filter(o=>o.unlocked).length}}/{{detail.outfits.length}}</b></h3>
            <div class="id-outfits">
              <button v-for="look in detail.outfits" :key="look.id" type="button" :disabled="!look.unlocked || !look.full" @click="showOutfit(look)">
                <img v-if="look.unlocked && look.full" :src="look.full" alt=""><glyph v-else name="silhouette"/>
                {{look.name}}
              </button>
            </div>
          </div>
        </div>
        <identify-demo-modal v-if="preview" :demo="preview.demo" :title="preview.title" :loading="preview.loading"
          :error="preview.error" @close="preview=null" @retry="showPart(preview.type)"/>
    </section>`,
};
