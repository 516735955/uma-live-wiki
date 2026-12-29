// The two games supply their own rules, media and commands. Keep one layout
// and one navigation order for pointer, keyboard and native clients.
import { isIdentify } from '/src/web/frontend/battle/game-mode.js';
import { IdentifyMark } from '../identify/glyph.js';

export function tabShift(tabs, next, previous) {
  return Math.sign(tabs.indexOf(next) - tabs.indexOf(previous));
}

export function setGameTheme(theme, next, remember = false) {
  theme.value = next;
  document.documentElement.dataset.theme = next;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content',
    isIdentify ? (next === 'dark' ? '#0b171b' : '#f6f9f6')
      : (next === 'dark' ? '#060b18' : '#f3f5fa'));
  if (remember) try { localStorage.setItem('uma.battle.theme', next); } catch {}
}

export function returnFromLobby({ active, initial, installed, visit, hall }) {
  if (active !== 'solo' && !(installed && active === initial)) return visit('solo');
  if (installed) location.replace(hall);
  else if (hall) location.assign(hall);
}

const GameShell = {
  props: ['tabs', 'active', 'theme', 'shift', 'room', 'blocked'],
  emits: ['visit', 'theme'],
  methods: {
    selectTab(event, id) {
      if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
      const keys = Object.keys(this.tabs);
      const index = keys.indexOf(id);
      const target = { ArrowLeft: index - 1, ArrowRight: index + 1, Home: 0, End: keys.length - 1 }[event.key];
      if (target == null) return;
      event.preventDefault();
      const next = (target + keys.length) % keys.length;
      this.$emit('visit', keys[next]);
      event.currentTarget.parentElement.children[next]?.focus({preventScroll:true});
    },
  },
  template: `
  <div class="bg-app">
    <div class="bg-editorial-bg" aria-hidden="true"></div>
    <header class="bg-topbar" :inert="!!blocked">
      <div class="bg-top-left"><slot name="left"/></div>
      <nav v-if="tabs" class="bg-tabs" aria-label="游戏导航">
        <button v-for="(label, id) in tabs" type="button" :key="id"
          :class="{active: active === id}" :aria-current="active === id ? 'page' : null"
          @keydown="selectTab($event,id)" @click="$emit('visit', id)">{{ label }}</button>
      </nav>
      <slot v-else name="middle"/>
      <div class="bg-top-right">
        <slot name="right"/>
      <button type="button" class="bg-icon-btn" :aria-label="theme === 'dark' ? '切换亮色' : '切换暗色'" @click="$emit('theme')">
        <svg v-if="theme === 'light'" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
        <svg v-else viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg>
      </button>
      </div>
    </header>
    <slot name="overlay"/>
    <main class="bg-viewport" :class="{'is-room':room}" :data-shift="shift" :inert="!!blocked">
      <slot/>
    </main>
  </div>`,
};

const GameLobby = {
  components: { IdentifyMark },
  props: ['title', 'hasStage', 'name'],
  setup: () => ({ isIdentify }),
  template: `
    <section class="bg-lobby-grid" :class="{ 'no-stage': !hasStage }">
      <div class="bg-title-lockup">
        <identify-mark v-if="isIdentify" class="bg-beat-mark"/>
        <i v-else class="bg-beat-mark beat-symbol" aria-hidden="true"></i>
        <h1 class="bg-lobby-title">托雷纳<span>{{title}}</span></h1>
      </div>
      <div class="bg-console-card"><slot/></div>
      <aside class="bg-oshi-stage" v-show="hasStage" :aria-label="name"><slot name="stage"/></aside>
    </section>`,
};

const GameAccount = {
  props: ['avatar', 'name'],
  template: `<button type="button" class="bg-user-chip">
    <img v-if="avatar" :src="avatar" alt="">
    <span v-else class="bg-user-dot"><slot>{{ Array.from(name || '游')[0] }}</slot></span>
    <span class="bg-user-name">{{ name || '游客' }}</span>
  </button>`,
};

const GameConfirm = {
  props: ['title', 'message', 'accept', 'cancel', 'busy'],
  emits: ['cancel', 'accept'],
  mounted() {
    this.restoreTo = document.activeElement;
    this.$refs.cancel.focus({preventScroll:true});
  },
  unmounted() {
    if (this.restoreTo?.isConnected) this.restoreTo.focus({preventScroll:true});
  },
  methods: {
    focusOther(event) {
      event.preventDefault();
      (event.target === this.$refs.cancel ? this.$refs.accept : this.$refs.cancel).focus({preventScroll:true});
    },
  },
  template: `
    <div class="bg-modal-mask" @click.self="!busy && $emit('cancel')">
      <div class="bg-modal leave-dialog" @keydown.tab.stop="focusOther" role="dialog" aria-modal="true" :aria-label="title">
        <h2>{{title}}</h2>
        <p v-if="message">{{message}}</p>
        <div class="bg-modal-actions">
          <button ref="cancel" type="button" class="bg-btn-soft" :disabled="busy" @click="$emit('cancel')">{{cancel || '取消'}}</button>
          <button ref="accept" type="button" class="bg-btn-primary" :disabled="busy" @click="$emit('accept')">{{accept}}</button>
        </div>
      </div>
    </div>`,
};

const GameBoard = {
  props: ['stage', 'reveal', 'correct', 'finish', 'blind'],
  template: `
    <section class="bg-arena-shell" :class="{'is-finish-mode':finish, 'no-stage':!stage, 'is-blind':blind}">
      <slot name="progress"/>
      <slot v-if="finish" name="finish"/>
      <template v-else>
        <div class="bg-arena-upper" :class="{'no-stage':!stage}">
          <div class="bg-stage-deck" :class="{'is-reveal':reveal, 'is-hit':reveal && correct, 'is-miss':reveal && correct === false}">
            <slot/>
          </div>
          <aside v-if="$slots.stage" class="bg-arena-pet" v-show="stage"><slot name="stage"/></aside>
        </div>
        <div class="bg-answer-deck"><slot name="answers"/></div>
      </template>
    </section>`,
};

const GameChoice = {
  props: ['index'],
  template: `<button type="button" class="bg-choice" :class="'k-' + (index + 1)">
    <span class="bg-choice-key num">{{ index + 1 }}</span><slot/>
  </button>`,
};

const GameResults = {
  template: `
    <section class="bg-result-grid">
      <div class="bg-result-left"><slot/></div>
      <div class="bg-result-right">
        <div class="bg-panel bg-scroll-panel bg-review-panel"><slot name="review"/></div>
      </div>
    </section>`,
};

const GameRanking = {
  methods: { reset() { this.$refs.list.scrollTop = 0; } },
  template: `<section class="bg-panel bg-rank-panel bg-scroll-panel">
    <div class="bg-rank-head"><slot name="head"/></div>
    <div ref="list" class="bg-scroll-body standing-page structured-list"><slot/></div>
  </section>`,
};

export const gameShell = {GameShell, GameLobby, GameAccount, GameConfirm, GameBoard, GameChoice, GameResults, GameRanking};
