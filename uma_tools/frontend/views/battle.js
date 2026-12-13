import { playerPanels } from '/uma_tools/frontend/battle/player-view.js';
import { useBattleController } from '/uma_tools/frontend/battle/battle-controller.js';
import { BattleRelations, gameText } from '/uma_tools/frontend/battle/relations.js';

const BattleAwards = {
  props: { ids:Array, list:Array },
  computed: { earned() { return this.list.filter(a => this.ids?.includes(a.id)); } },
  template: `
    <details v-if="earned.length" class="awards">
      <summary><img src="/uma_tools/img/battle/cup.svg" alt="">解锁 {{earned.length}} 项成就　{{earned[0].name}}</summary>
      <div v-for="a in earned" :key="a.id"><b>{{a.name}}</b>　{{a.desc}}</div>
    </details>`,
};

const BattleGuide = {
  props:{ roles:Array, songs:Array },
  emits:['close'],
  data:() => ({
    tab:0, picks:[], query:'',
    topics:[
      ['游戏介绍','从第一声开始','选一首歌，或认出正在唱歌、说话的角色。声音响起时选项和计时一起出现。每答对一题得 100 分，整局速度与连击最多再得 99 分。'],
      ['猜歌曲','听旋律，认曲名','从四张唱片中选一首。试着点亮第一张唱片。揭晓后再点选项，可以对照试听。'],
      ['Solo','听清一条声线','四位候选都能唱同一段。试着选中第一位歌手。比赛中可以随时切换伴奏。'],
      ['语音','认出说话的人','选一位说话的角色。点第一位试试。答案揭晓后点任一角色，可以从头听完整语音。'],
      ['合唱赛','找出两位歌手','依次点击前两位歌手。点第二位就会提交，提交前可点已选角色取消。两人都正确才得分。'],
      ['盲选','记得名字的一部分也行','输入角色名、拼音、首字母或罗马音，试试输入 tbz。方向键移动，回车选取。正式盲选另有 10 秒输入时间。'],
      ['挑战赛','用有限的生命走得更远','选 1 命或 3 命。答错和超时各扣一命，生命耗尽就结算。同命数分榜，答对题数相同的选手并列。'],
      ['冲线赛','与朋友一起出闸','公开房可从大厅加入，私人房凭码加入。所有选手准备好后一起听题。答对多的领先，同题数比速度与连击，距离相同则并列。']
    ]
  }),
  computed:{
    examples() {
      if (this.tab === 1) return (this.songs || []).slice(0,4);
      const rows = this.roles || [];
      const text = this.query.trim();
      if (!text) return rows.slice(0,4);
      return rows.filter(row => window.UmaSearch?.rank([row.zh,row.ja,row.en,row.aliases],text) < 4).slice(0,7);
    },
    needed(){ return this.tab === 4 ? 2 : 1; },
    done(){ return this.picks.length === this.needed; },
    right(){ return this.tab === 5 || this.examples.slice(0,this.needed).every(r=>this.picks.includes(r.id)); }
  },
  methods:{
    reset(index) { this.tab=index; this.picks=[]; this.query=''; },
    pick(id) {
      if (!id) return;
      if (this.done) this.picks=[];
      this.picks = this.picks.includes(id) ? [] : [...this.picks,id];
    }
  },
  template:`
    <div class="bg-modal-mask guide-mask" @click.self="$emit('close')">
      <section class="battle-guide" role="dialog" aria-modal="true" aria-label="游戏介绍与教学">
        <header><h2>托雷纳听音挑战</h2><button class="bg-icon-btn" @click="$emit('close')" aria-label="关闭教学">×</button></header>
        <nav><button v-for="([label],i) in topics" :class="{active:i===tab}" @click="reset(i)">{{label}}</button></nav>
        <article :key="tab">
          <h2>{{topics[tab][1]}}</h2>
          <p>{{topics[tab][2]}}</p>
          <template v-if="tab===0">
            <button class="bg-btn-primary" @click="reset(1)">试试选歌</button>
            <footer>联系制作者
              <a href="mailto:alaemiryoung@163.com">alaemiryoung@163.com</a><a href="mailto:516735955@qq.com">516735955@qq.com</a>
              <p>感谢溯筌Neazusa给的宝贵建议</p>
            </footer>
          </template>
          <template v-else-if="tab<6">
            <input v-if="tab===5" class="bg-input" placeholder="搜索角色" v-model="query" @input="picks=[]" @keydown.enter.prevent="!$event.isComposing && pick(examples[0]?.id)">
            <div class="guide-options">
              <button v-for="r in examples" :key="r.id" :class="{active:picks.includes(r.id)}" @click="pick(r.id)">
                <img v-if="r.av||r.cover" :src="r.av||r.cover" alt=""><span>{{r.label || r.zh}}</span>
              </button>
            </div>
            <strong v-if="picks.length">{{!done?'再选一位':right?'选对了！':'再试一次'}}</strong>
          </template>
          <template v-else-if="tab===6">
            <div class="guide-lives">{{ '♥'.repeat(3-picks.length) || '挑战结束' }}</div>
            <button class="bg-btn-soft" @click="picks.length===3?picks=[]:picks.push(1)">{{picks.length===3?'再试一次':'模拟答错一题'}}</button>
          </template>
          <div v-else class="guide-race">
            <div v-for="i in [1,2]"><b>{{i===1?'你':'对手'}}</b><progress :value="i===1?picks.length:3" max="5"></progress>{{i===1?picks.length:3}} 题</div>
            <button class="bg-btn-soft" @click="picks.length===5?picks=[]:picks.push(1)">{{picks.length===5?'再试一次':'模拟答对一题'}}</button>
          </div>
        </article>
      </section>
    </div>`,
};

const BattlePhases = {
  props: { clock: Object },
  template: `
    <div class="bg-phases num" :class="{ 'is-answer': !clock.listening }">
      <div :aria-current="clock.listening ? 'step' : null">
        <span>听音</span><strong>{{ clock.listen }}秒</strong>
        <i :style="{ '--left': (clock.listening ? clock.percent : 0) + '%' }"></i>
      </div>
      <div :aria-current="!clock.listening ? 'step' : null">
        <span>作答</span><strong>{{ clock.extra }}秒</strong>
        <i :style="{ '--left': (clock.listening ? 100 : clock.percent) + '%' }"></i>
      </div>
    </div>`,
};

const Dialogue = {
  props: { detail: Object },
  setup() {
    const text = Vue.ref(null), page = Vue.ref(0), pages = Vue.ref(1);
    const observer = new ResizeObserver(() => {
      const { scrollWidth, clientWidth } = text.value;
      pages.value = clientWidth ? Math.max(1, Math.round(scrollWidth / clientWidth)) : 1;
      page.value = Math.min(page.value, pages.value - 1);
    });
    Vue.onMounted(() => observer.observe(text.value));
    Vue.onBeforeUnmount(() => observer.disconnect());
    return { text, page, pages, gameText };
  },
  template: `
    <div class="bg-dlg-lines">
      <div>
        <div ref="text" class="bg-dlg-page" :style="{transform:'translateX('+(-100*page)+'%)'}">
          <p v-if="detail.japanese" class="bg-dlg-jp">「{{ gameText(detail.japanese) }}」</p>
          <p v-if="detail.chinese" class="bg-dlg-zh">{{ gameText(detail.chinese) }}</p>
        </div>
      </div>
      <button v-if="pages>1" type="button" aria-label="下一页台词" @click="page=(page+1)%pages">{{page+1}} / {{pages}}</button>
    </div>`,
};

const BattlePages = {
  props: { rows: Array, cell: Number, tall: Number, current: Number, reset: String, grid: String },
  emits: ['select'],
  setup(props, { emit }) {
    const box = Vue.ref(null), width = Vue.ref(0), height = Vue.ref(0), index = Vue.ref(0);
    let observer;
    Vue.onMounted(() => {
      observer = new ResizeObserver(([entry]) => {
        width.value = entry.contentRect.width;
        height.value = entry.contentRect.height;
      });
      observer.observe(box.value);
    });
    Vue.onBeforeUnmount(() => observer?.disconnect());
    const columns = Vue.computed(() => props.cell ? Math.max(1, Math.floor((width.value + 8) / (props.cell + 8))) : 1);
    const size = Vue.computed(() => {
      const fit = space => columns.value * Math.max(1, Math.floor((space + 8) / (props.tall + 8)));
      return fit(height.value) >= props.rows.length ? fit(height.value) : fit(height.value - 40);
    });
    const count = Vue.computed(() => Math.ceil(props.rows.length / size.value));
    const page = Vue.computed(() => Math.min(Math.max(0,count.value-1),
      props.current == null ? index.value : Math.floor(props.current / size.value)));
    const start = Vue.computed(() => page.value * size.value);
    function turn(by) {
      index.value = page.value + by;
      emit('select', index.value * size.value);
    }
    Vue.watch(() => props.reset, () => { index.value = 0; });
    return { box, columns, count, start, page, turn, size };
  },
  template: `
    <div ref="box" class="battle-pages">
      <div :class="['battle-page',grid]" :style="{'--cols':columns}">
        <slot :items="rows.slice(start,start+size)" :offset="start"></slot>
      </div>
      <nav v-if="count>1" class="battle-pager num" @mousedown.prevent>
        <button type="button" :disabled="page===0" @click="turn(-1)">上一页</button>
        <span>{{page+1}} / {{count}}</span>
        <button type="button" :disabled="page+1>=count" @click="turn(1)">下一页</button>
      </nav>
    </div>`,
};

export const component = {
  components: { BattleGuide, BattleAwards, BattleRelations, BattlePhases, BattlePages, Dialogue },
  setup() {
    const instance = Vue.getCurrentInstance();
    const ctrl = useBattleController(instance?.proxy?.$root);
    Vue.onMounted(() => {
      instance?.proxy?.$nextTick(() => window.dispatchEvent(new CustomEvent('uma-page-rendered')));
    });
    function verdict(row) {
      if (row.rejection === 'answer_too_fast') return '提交过快';
      if (row.rejection === 'answer_late') return '超时提交';
      if (row.rejection) return '未计分';
      return row.correct ? '答对' : row.timedOut ? '超时' : '答错';
    }
    return { ...ctrl, gameText, verdict };
  },
  template: `
<div class="bg-app" :style="{ ...player.colors, '--game-height': (screen === 'arena' || screen === 'room') ? viewportHeight : null }" :class="{ 'is-arena': screen === 'arena', 'is-finish': phase === 'finish' || roomFinishIntro }">
  <div class="bg-editorial-bg" aria-hidden="true"></div>

  <header class="bg-topbar">
    <div class="bg-top-left">
      <a v-if="screen === 'lobby'" class="bg-ghost-btn" href="/zh-Hans/" aria-label="返回赛马娘演出综合站">
        <span>返回主站</span>
      </a>
      <button v-else type="button" class="bg-ghost-btn" aria-label="退出" @click="requestAction('leave')" :disabled="locked">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>
        <span class="bg-exit-label">退出</span>
      </button>

      <button v-if="screen === 'arena'" type="button" class="bg-ghost-btn" :disabled="locked" aria-label="重开" @click="requestAction('restart')">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 10a8 8 0 1 1 1.5 7M4 4v6h6"/></svg>
        <span class="bg-exit-label">重开</span>
      </button>
      <div v-if="screen !== 'lobby'" class="bg-stage-badge">
        <span v-if="screen === 'arena' && run" class="bg-gate-pill num">
          {{ String(run.played + (phase === 'reveal' || run.status === 'finished' ? 0 : 1)).padStart(2, '0') }}{{ run.config.play === 'challenge' ? '题' : '/' + String(run.config.count).padStart(2, '0') }}
        </span>
        <span class="bg-mode-tag bg-ellipsis">
          {{ screen === 'room' ? ('冲线赛 ' + (roomState?.code || '')) : screen === 'result' ? '答题复盘' : (run?.config?.play === 'race' ? '合唱赛' : activeMode === 'song' ? '猜歌曲' : activeMode === 'chara-solo' ? '猜角色 Solo' : '猜角色语音') }}
        </span>
        <span v-if="screen === 'arena' && run?.practice" class="bg-practice-pill">不计时练习</span>
        <span v-if="screen === 'arena' && run?.config?.play === 'race'" class="bg-chorus-tag num">选2人 {{ selectedIds.length }}/2</span>
      </div>
    </div>

    <nav v-if="screen === 'lobby'" class="bg-tabs" aria-label="游戏导航">
      <button type="button" :class="{ active: tab === 'solo' }" @click="tab = 'solo'">单人</button>
      <button type="button" :class="{ active: tab === 'multi' }" @click="tab = 'multi'">联机</button>
      <button type="button" :class="{ active: tab === 'rank' }" @click="tab = 'rank'">排行</button>
      <button type="button" :class="{ active: tab === 'achievements' }" @click="tab = 'achievements'">荣誉展台</button>
    </nav>

    <div v-if="screen === 'arena' && run?.config.play === 'challenge'" class="bg-life-meter num"
      :class="{last:run.livesLeft === 1, out:run.livesLeft === 0}" role="status"
      :aria-label="'剩余生命 ' + run.livesLeft + '，共 ' + run.config.lives + ' 条'">
      <span class="bg-hearts" aria-hidden="true">
        <svg v-for="n in run.config.lives" :key="n" viewBox="0 0 24 24" :class="{spent:n > run.livesLeft}">
          <path d="M12 21C10 19.3 2 13.5 2 7.9 2 2.6 8.6 1 12 5.6 15.4 1 22 2.6 22 7.9 22 13.5 14 19.3 12 21Z"/>
          <path v-if="n <= run.livesLeft" class="shine" d="M5.2 8.2Q5.3 5.9 7.7 5.8"/>
        </svg>
      </span>
      <strong :key="run.livesLeft">{{ run.livesLeft }}</strong><span>/ {{ run.config.lives }}</span>
    </div>
    <div class="bg-top-right">
      <div v-if="screen === 'arena' && run" class="bg-hud-scores">
        <div class="bg-stat-box"><span>得分</span><strong class="num">{{ run.score }}</strong></div>
        <div v-if="!run.practice" class="bg-stat-box" :class="{ hot: currentStreak >= 3 }"><span>连对</span><strong class="num">{{ currentStreak }}</strong></div>
      </div>
      <button v-else-if="screen === 'lobby'" type="button" class="bg-user-chip" @click="player.account ? openSiteLogin(player) : (nicknameError = '', nicknameDraft = userIdentity.nickname || '', nicknamePrompt = true)">
        <img v-if="userIdentity.avatarUrl" :src="userIdentity.avatarUrl" alt="">
        <span v-else class="bg-user-dot">{{ Array.from(userIdentity.nickname || '游')[0] }}</span>
        <span class="bg-user-name">{{ userIdentity.nickname || '游客' }}</span>
      </button>

      <strong v-if="screen === 'room'" class="network-quality num">{{ network }}</strong>
      <button v-if="screen === 'lobby'" type="button" class="bg-icon-btn" aria-label="游戏介绍与教学" @click="helpOpen=true">
        <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 16v-5m0-3v.2"/></svg>
      </button>
      <button type="button" class="bg-icon-btn" :aria-label="theme === 'dark' ? '切换亮色' : '切换暗色'" @click="toggleTheme">
        <svg v-if="theme === 'light'" viewBox="0 0 24 24" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
        <svg v-else viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.22 4.22l1.42 1.42M18.36 18.36l1.42 1.42M1 12h2M21 12h2M4.22 19.78l1.42-1.42M18.36 5.64l1.42-1.42"/></svg>
      </button>
    </div>
  </header>

  <div v-if="confirmAction" class="bg-modal-mask" @click.self="confirmAction=''">
    <div class="bg-modal" role="dialog" aria-modal="true" aria-label="确认操作">
      <h2>{{ confirmText }}</h2>
      <div class="bg-modal-actions">
        <button class="bg-btn-soft" @click="confirmAction=''">取消</button>
        <button class="bg-btn-primary" @click="confirmLeave">{{confirmAction==='restart'?'确认重开':'确认退出'}}</button>
      </div>
    </div>
  </div>
  <battle-guide v-if="helpOpen" :roles="bootstrap.umaRoster" :songs="bootstrap.pools.song.answers" @close="helpOpen=false"/>
  <button class="bg-chip resume-seat" v-if="screen==='lobby' && resumable" @click="restoreRoomFromUrl(resumable.code)">重连房间 {{resumable.code}}</button>

  <div v-if="stageProgress < 100" class="bg-stage-loading" role="status">
    <div class="shoe-loader" :style="{'--fill':stageProgress+'%'}"><img src="/uma_tools/img/battle/mark.svg" alt=""></div>
    <strong>托雷纳听音挑战</strong>
    <strong class="num">{{ stageProgress }}%</strong>
  </div>
  <div v-else-if="stageError" class="bg-alert" role="alert">
    {{ stageError }} <button type="button" @click="enterStage">重试</button>
    <button type="button" @click="stageError = ''">关闭</button>
  </div>
  <div v-if="toast" class="bg-toast" role="status">{{ toast }}</div>
  <div v-if="errorMsg" class="bg-alert" role="alert">
    <span>{{ errorMsg }}</span>
    <button v-if="!bootstrap" type="button" @click="loadMetadata">重新加载题库</button>
    <button v-else type="button" @click="errorMsg = ''">关闭</button>
  </div>

  ${playerPanels}
  <div v-if="nicknamePrompt && player.panel!=='guestFavorite'" class="bg-modal-mask" @click.self="closeNicknameModal">
    <div class="bg-modal" role="dialog" aria-modal="true" aria-labelledby="game-nickname-title">
      <div class="bg-modal-head">
        <h3 id="game-nickname-title">游客昵称</h3>
        <button type="button" class="bg-icon-btn is-sm" aria-label="关闭" @click="closeNicknameModal">✕</button>
      </div>
      <input class="bg-input" :disabled="savingNickname" v-model="nicknameDraft" aria-label="游客昵称" :aria-invalid="Boolean(nicknameError)" @input="nicknameError = ''" maxlength="16" placeholder="输入 1–8 个中文、字母或数字" autocomplete="nickname" @keydown.enter.prevent="!$event.isComposing && $event.keyCode !== 229 && confirmNickname()">
      <button v-if="!player.account" type="button" class="guest-favorite" :disabled="savingNickname" @click="player.panel='guestFavorite'">
        <img v-if="charInfo(guestFavoriteDraft)?.av" :src="charInfo(guestFavoriteDraft).av" alt="">
        <span>本命马娘</span><strong>{{guestFavoriteDraft ? gameText(charName(guestFavoriteDraft)) : '未设置'}}</strong><b>更换</b>
      </button>
      <p v-if="nicknameError" class="bg-modal-error" role="alert">{{ nicknameError }}</p>
      <div class="bg-modal-actions">
        <button v-if="userIdentity.accountAvailable || userIdentity.kind === 'account'" type="button" :disabled="savingNickname" class="bg-btn-soft" @click="openSiteLogin">登录 / 注册</button>
        <button type="button" class="bg-btn-primary is-sm" :disabled="savingNickname" @click="confirmNickname">保存</button>
      </div>
    </div>
  </div>

  <main class="bg-viewport" :class="{ 'is-room': screen === 'room' }">
    <div v-if="loading" class="bg-center-state">加载中…</div>

    <section v-else-if="screen === 'lobby' && tab === 'solo'" class="bg-lobby-grid" :class="{ 'no-stage': !hasStage }">
      <div class="bg-title-lockup">
        <img class="bg-beat-mark" src="/uma_tools/img/battle/mark.svg" alt="">
        <h1 class="bg-lobby-title">托雷纳<span>听音挑战</span></h1>
      </div>
      <div class="bg-console-card">
        <div class="bg-console-head">
          <div class="bg-hero-switch" role="tablist">
            <button type="button" role="tab" :aria-selected="track === 'chara'" :class="{ active: track === 'chara' }" @click="track = 'chara'; reactLobbyPanel()">猜角色</button>
            <button type="button" role="tab" :aria-selected="track === 'song'" :class="{ active: track === 'song' }" @click="track = 'song'; reactLobbyPanel()">猜歌曲</button>
          </div>
        </div>

        <div v-if="track === 'chara'" class="bg-source-pills">
          <button type="button" :class="{ active: charaSource === 'chara-solo' }" @click="charaSource = 'chara-solo'; reactLobbyPanel()">听 Solo 音轨</button>
          <button type="button" :class="{ active: charaSource === 'chara-voice' }" @click="charaSource = 'chara-voice'; if (soloCfg.play === 'race') soloCfg.play = 'standard'; reactLobbyPanel()">听角色语音</button>
        </div>

        <div v-else class="bg-source-pills pool-size"><i></i>{{activePoolCount}} 首歌曲<i></i></div>
        <div class="bg-play-row" :class="{ 'is-three': track === 'chara' && charaSource === 'chara-solo' }">
          <button type="button" class="bg-play-card" :class="{ active: soloCfg.play === 'standard' }" @click="soloCfg.play = 'standard'; reactLobbyPanel()"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M4 21V4c6-5 10 4 16 0v11c-6 4-10-5-16 0"/></svg>常规赛</button>
          <button type="button" class="bg-play-card" :class="{ active: soloCfg.play === 'challenge' }" @click="soloCfg.play = 'challenge'; reactLobbyPanel()"><svg aria-hidden="true" viewBox="0 0 24 24"><path d="M6 3h12v4q0 8-6 8T6 7zM6 5H2q0 7 6 7m10-7h4q0 7-6 7m-4 3v6m-5 0h10"/></svg>挑战赛</button>
          <button v-if="track === 'chara' && charaSource === 'chara-solo'" type="button" class="bg-play-card" :class="{ active: soloCfg.play === 'race' }" @click="soloCfg.play = 'race'; reactLobbyPanel()"><svg aria-hidden="true" viewBox="0 0 24 24"><ellipse cx="5.5" cy="17" rx="3.5" ry="3"/><ellipse cx="17.5" cy="15" rx="3.5" ry="3"/><path d="M9 17V5l12-2v12M9 9l12-2"/></svg>合唱赛</button>
        </div>

        <div class="bg-settings-box">
          <div class="bg-set-row">
            <span class="bg-set-label">{{ soloCfg.play === 'challenge' ? '生命' : '题数' }}</span>
            <div class="bg-seg" v-if="soloCfg.play !== 'challenge'">
              <button v-for="n in [10, 30]" :key="n" type="button" :class="{ active: soloCfg.count === n }" @click="soloCfg.count = n; reactLobbyPanel()">{{ n }}题</button>
            </div>
            <div class="bg-seg" v-else>
              <button type="button" :class="{ active: soloCfg.lives === 1 }" @click="soloCfg.lives = 1; reactLobbyPanel()">1命</button>
              <button type="button" :class="{ active: soloCfg.lives === 3 }" @click="soloCfg.lives = 3; reactLobbyPanel()">3命</button>
            </div>
          </div>

          <div class="bg-set-row">
            <span class="bg-set-label">作答</span>
            <div class="bg-seg">
              <button type="button" :class="{ active: soloCfg.answerMode === 'choice' }" @click="soloCfg.answerMode = 'choice'; reactLobbyPanel()">四选一</button>
              <button type="button" :class="{ active: soloCfg.answerMode === 'blind' }" @click="soloCfg.answerMode = 'blind'; reactLobbyPanel()">盲选</button>
            </div>
          </div>

          <div class="bg-set-row">
            <span class="bg-set-label">试听</span>
            <div class="bg-seg">
              <button v-for="sec in soloTimeLimits" :key="sec" type="button" :class="{ active: soloCfg.timeLimit === sec, 'is-practice': sec === 0 }" @click="setSoloTimeLimit(sec); reactLobbyPanel()">{{ sec === 0 ? '不计时' : sec + '秒' }}</button>
            </div>
          </div>
        </div>

        <button type="button" v-if="bootstrap?.pools?.[activeMode]?.failed" class="bg-btn-primary bg-launch-cta" @click="loadVoiceSummary">重新加载语音题库</button>
        <button v-else type="button" class="bg-btn-primary bg-launch-cta" :disabled="busy || activePoolCount === 0" @click="startSoloGame">
          {{ busy ? '正在入闸…' : bootstrap?.pools?.[activeMode]?.pending ? '准备中…' : activePoolCount === 0 ? '暂无可用题目' : practiceMode ? '开始练习（不计排名）' : player.account ? '出闸开赛' : '出闸开赛（游客不计排行）' }}
        </button>
      </div>

      <aside class="bg-oshi-stage" v-show="hasStage" :aria-label="activePetInfo.name">
        <div ref="lobbyPetEl" class="bg-pet-canvas"></div>
      </aside>
    </section>

    <section v-else-if="screen === 'lobby' && tab === 'multi'" class="bg-multi-grid" :data-panel="multiPanel">
      <nav class="bg-seg room-tabs">
        <button @click="multiPanel='create'" :class="{active:multiPanel==='create'}">创建房间</button>
        <button @click="multiPanel='join'" :class="{active:multiPanel==='join'}">加入房间</button>
      </nav>
      <div class="bg-panel">
        <div class="bg-panel-head">
          <div>
            <h2>创建冲线赛房间</h2>
          </div>
          <div class="bg-seg">
            <button type="button" :class="{ active: track === 'chara' && charaSource === 'chara-solo' }" @click="track = 'chara'; charaSource = 'chara-solo'">Solo</button>
            <button type="button" :class="{ active: track === 'chara' && charaSource === 'chara-voice' }" @click="track = 'chara'; charaSource = 'chara-voice'">语音</button>
            <button type="button" :class="{ active: track === 'song' }" @click="track = 'song'">歌曲</button>
          </div>
        </div>
        <div class="bg-settings-box">
          <div class="bg-set-row">
            <span class="bg-set-label">房间</span>
            <div class="bg-seg">
              <button type="button" :class="{active:roomCreate.listed}" @click="roomCreate.listed=true">公开</button>
              <button type="button" :class="{active:!roomCreate.listed}" @click="roomCreate.listed=false">私人（凭码加入）</button>
            </div>
          </div>
          <div class="bg-set-row">
            <span class="bg-set-label">题数</span>
            <div class="bg-seg">
              <button v-for="n in [10, 30]" :key="n" type="button" :class="{ active: roomCreate.count === n }" @click="roomCreate.count = n">{{ n }}题</button>
            </div>
          </div>
          <div class="bg-set-row">
            <span class="bg-set-label">作答</span>
            <div class="bg-seg">
              <button type="button" :class="{ active: roomCreate.answerMode === 'choice' }" @click="roomCreate.answerMode = 'choice'">四选一</button>
              <button type="button" :class="{ active: roomCreate.answerMode === 'blind' }" @click="roomCreate.answerMode = 'blind'">盲选</button>
            </div>
          </div>
          <div class="bg-set-row">
            <span class="bg-set-label">试听</span>
            <div class="bg-seg">
              <button v-for="sec in roomTimeLimits" :key="sec" type="button" :class="{ active: roomCreate.timeLimit === sec }" @click="roomCreate.timeLimit = sec">{{ sec }}秒</button>
            </div>
          </div>
        </div>
        <div class="race-entry">
          <img v-if="player.art(player.oshi)" :src="player.art(player.oshi)" alt="">
          <b>{{player.name}}</b>
          <span>{{player.titleOf({...roomCreate,mode:activeMode})}}</span>
        </div>
        <button type="button" class="bg-btn-primary bg-launch-cta" :disabled="roomBusy" @click="createRaceRoom">创建冲线赛房间</button>
      </div>

      <div class="bg-panel bg-scroll-panel">
        <div class="bg-panel-head">
          <div>
            <h2>加入房间</h2>
          </div>
          <button type="button" class="bg-btn-soft is-xs" @click="loadPublicRooms">刷新</button>
        </div>
        <div class="bg-join-bar">
          <input class="bg-input" v-model="roomJoinCode" maxlength="6" placeholder="输入 6 位房间码" @keyup.enter="joinRoomByCode()">
          <button type="button" class="bg-btn-primary is-sm" :disabled="roomBusy" @click="joinRoomByCode()">加入</button>
          <button type="button" class="bg-btn-soft is-sm" :disabled="roomBusy" @click="joinRoomByCode(roomJoinCode, true)">观战</button>
        </div>
        <div class="bg-scroll-body">
          <div v-if="!roomListLoading && roomListError" class="bg-empty">刷新失败，{{ publicRooms.length ? '以下为上次结果' : '请点击刷新重试' }}</div>
          <div v-if="!roomListLoading && !roomListError && !publicRooms.length" class="bg-empty">暂无公开房间</div>
          <battle-pages v-if="publicRooms.length" :rows="publicRooms" :tall="58" grid="bg-room-list" v-slot="{items}">
            <div v-for="r in items" :key="r.code" class="bg-room-row">
              <span class="bg-room-code num">{{ r.code }}</span>
              <span class="bg-room-meta num">{{ r.players }}/{{ r.capacity }}人</span>
              <button type="button" class="bg-btn-primary is-xs" :disabled="roomBusy || !r.open || r.players + r.spectators >= 4 || (r.status !== 'running' && (r.status !== 'waiting' || r.players >= r.capacity))" @click="joinRoomByCode(r.code, r.status === 'running')">{{ r.status === 'running' ? '观战' : '加入' }}</button>
            </div>
          </battle-pages>
        </div>
      </div>
    </section>

    <section v-else-if="screen === 'lobby' && tab === 'rank'" class="bg-panel bg-rank-panel bg-scroll-panel">
      <div class="bg-rank-head">
        <div>
          <h2>特雷森排行榜</h2>
        </div>
        <div class="bg-rank-filters">
          <div class="bg-seg">
            <button type="button" :class="{ active: rankQuery.mode === 'chara-solo' }" @click="rankQuery.mode = 'chara-solo'; loadLeaderboard()">Solo</button>
            <button type="button" :class="{ active: rankQuery.mode === 'chara-voice' }" @click="rankQuery.mode = 'chara-voice'; if (rankQuery.play === 'race') rankQuery.play = 'standard'; loadLeaderboard()">语音</button>
            <button type="button" :class="{ active: rankQuery.mode === 'song' }" @click="rankQuery.mode = 'song'; if (rankQuery.play === 'race') rankQuery.play = 'standard'; loadLeaderboard()">歌曲</button>
          </div>
          <button class="rank-toggle" @click="rankFiltersOpen=!rankFiltersOpen" :aria-expanded="rankFiltersOpen">
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 7h5m6 0h9M2 17h10m6 0h4"/><circle cx="10" cy="7" r="3"/><circle cx="15" cy="17" r="3"/></svg>
            {{player.titleOf(rankQuery,true)}} {{rankQuery.play==='challenge'?rankQuery.lives+'命':rankQuery.count+'题'}}
          </button>
          <div class="rank-details" :class="{open:rankFiltersOpen}">
          <div class="bg-seg">
            <button type="button" :class="{ active: rankQuery.play === 'standard' }" @click="rankQuery.play = 'standard'; loadLeaderboard()">常规赛</button>
            <button type="button" :class="{ active: rankQuery.play === 'challenge' }" @click="rankQuery.play = 'challenge'; loadLeaderboard()">挑战赛</button>
            <button v-if="rankQuery.mode === 'chara-solo'" type="button" :class="{ active: rankQuery.play === 'race' }" @click="rankQuery.play = 'race'; loadLeaderboard()">合唱赛</button>
          </div>
          <div class="bg-seg">
            <button v-for="s in [10, 5, 2]" :key="s" type="button" :class="{ active: rankQuery.timeLimit === s }" @click="rankQuery.timeLimit = s; loadLeaderboard()">{{ s }}秒</button>
          </div>
          <div v-if="rankQuery.play !== 'challenge'" class="bg-seg">
            <button v-for="n in [10, 30]" :key="n" type="button" :class="{ active: rankQuery.count === n }" @click="rankQuery.count = n; loadLeaderboard()">{{ n }}题</button>
          </div>
          <div v-else class="bg-seg">
            <button v-for="n in [1, 3]" :key="n" type="button" :class="{ active: rankQuery.lives === n }" @click="rankQuery.lives = n; loadLeaderboard()">{{ n }}命</button>
          </div>
          <div class="bg-seg">
            <button type="button" :class="{ active: rankQuery.answerMode === 'choice' }" @click="rankQuery.answerMode = 'choice'; loadLeaderboard()">四选一</button>
            <button type="button" :class="{ active: rankQuery.answerMode === 'blind' }" @click="rankQuery.answerMode = 'blind'; loadLeaderboard()">盲选</button>
          </div>
          </div>
        </div>
      </div>
      <div class="bg-scroll-body">
        <div v-if="rankLoading" role="status" aria-label="加载中..."></div>
        <div v-else-if="rankError" class="bg-empty">{{ rankError }} <button type="button" class="bg-link-btn" @click="loadLeaderboard">重试</button></div>
        <div v-else-if="!rankRows.length" class="bg-empty">该分组暂无上榜记录</div>
        <table v-else class="bg-table">
          <caption v-if="rankMine" class="rank-mine">我的排名 #{{rankMine.rank}}　个人最佳 {{rankMine.correct}} 题</caption>
          <thead><tr><th>名次</th><th>训练员</th><th>答对</th><th>评级</th><th>耗时</th></tr></thead>
          <tbody>
            <tr v-for="(row,i) in rankRows" :key="rankOffset+i" :class="{mine:row.mine}">
              <td class="num"><strong :class="'rank-top-' + row.rank">#{{ row.rank }}</strong></td>
              <td><button class="rank-player" :disabled="!row.card" @click="player.card(row.card)">
                <img v-if="row.card && player.art(row.card.oshi)" :src="player.art(row.card.oshi)" loading="lazy" alt="">
                <b>{{row.nickname}}</b>
              </button></td>
              <td class="num"><strong>{{ row.correct }}{{ rankQuery.play==='challenge'?' 题':'/'+row.played }}</strong></td>
              <td class="num">{{ row.level }}</td>
              <td class="num">{{ (row.elapsedMs / 1000).toFixed(2) }}秒</td>
            </tr>
          </tbody>
        </table>
        <nav class="chart-jump" v-if="rankOffset || rankMore">
          <button class="bg-chip" :disabled="!rankOffset" @click="loadLeaderboard(rankOffset-30)">上一页</button>
          <button class="bg-chip" :disabled="!rankMore" @click="loadLeaderboard(rankOffset+30)">下一页</button>
        </nav>
      </div>
    </section>

    <section v-else-if="screen === 'lobby' && tab === 'achievements'" class="bg-honor-layout">
      <div class="bg-honor-stage-card">
        <div v-if="player.account" class="bg-honor-header">
          <div class="bg-honor-rank-wrap">
            <img class="bg-trophy-rank" :key="activeAchievement?.id" :class="{ 'is-lit': activeAchievement?.unlocked }" :src="rankIconFor(highestRankLevel)" :alt="highestRankLevel">
            <div>
              <strong class="bg-honor-name">{{ player.name }}</strong>
              <div v-if="profile.stats?.peakConfig">{{player.titleOf(profile.stats.peakConfig)}}</div>
            </div>
          </div>
          <div class="bg-honor-counter">
            <span>已解锁成就</span>
            <strong class="num">{{ unlockedAchievements.length }} <em>/ {{ achievementList.length }}</em></strong>
          </div>
        </div>

        <div class="bg-honor-header" v-else>
          <h2>特雷森荣誉展台</h2><button class="bg-btn-soft" @click="openSiteLogin">登录</button>
        </div>
        <div v-if="hasStage" class="bg-honor-scene" :class="{ 'is-celebrating': activeAchievement?.unlocked }">
          <div v-if="player.account" class="bg-honor-backdrop-text" aria-hidden="true">{{ highestRankLevel }}</div>
          <div ref="trophyStageEl" class="bg-trophy-canvas"></div>

        </div>
        <div v-else-if="player.art(player.oshi)" class="bg-honor-scene"><img style="height:100%;max-width:100%;object-fit:contain" :src="player.art(player.oshi)" alt=""></div>
        <div v-if="hasStage" class="show-controls">
          <button @click="player.panel='roster'"><img :src="charInfo(showcaseCharacterId)?.av" alt="">{{gameText(charName(showcaseCharacterId))}}<svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="2" y="2" width="6" height="6" rx="1"/><rect x="12" y="2" width="6" height="6" rx="1"/><rect x="2" y="12" width="6" height="6" rx="1"/><rect x="12" y="12" width="6" height="6" rx="1"/></svg></button>
          <button v-if="outfits(showcaseCharacterId).length>0" @click="player.panel='outfit'">换装</button>
        </div>
        <div class="collection" v-if="player.account && player.featured.length">
          <button v-for="id in player.featured" :key="id" @click="player.badge=achievementList.find(a=>a.id===id);player.panel='badge'">
            <img src="/uma_tools/img/battle/cup.svg" alt="">{{player.badgeName(id)}}
          </button>
        </div>
      </div>

      <div class="bg-panel bg-scroll-panel bg-honor-list-panel">
        <div class="bg-honor-filter-bar">
          <div class="bg-seg">
            <button type="button" :class="{ active: achFilter === 'all' }" aria-label="全部类别" @click="achFilter = 'all'">全部</button>
            <button type="button" :class="{ active: achFilter === 'listening' }" @click="achFilter = 'listening'">听音成就</button>
            <button type="button" :class="{ active: achFilter === 'race' }" @click="achFilter = 'race'">竞速成就</button>
            <button type="button" :class="{ active: achFilter === 'room' }" @click="achFilter = 'room'">联机成就</button>
          </div>
        </div>
        <div class="bg-scroll-body">
          <div v-if="!filteredAchievements.length" class="bg-empty">暂无成就</div>
          <battle-pages v-else :rows="filteredAchievements" :reset="achFilter" grid="bg-ach-grid" :cell="258" :tall="105" v-slot="{items}">
            <button v-for="a in items" :key="a.id" type="button"
              class="bg-ach-card" :class="{ unlocked: a.unlocked, fun: a.kind === 'fun', selected: activeAchievement?.id === a.id }"
              @click="reactTrophyAchievement(a);player.badge=a;player.panel='badge'">
              <img class="cup" src="/uma_tools/img/battle/cup.svg" alt="">
              <div class="bg-ach-top">
                <strong class="bg-ellipsis">{{ a.name }}</strong>
                <span v-if="player.account" class="num">{{ a.progress }}/{{ a.target }}</span>
              </div>
              <p class="bg-ach-desc">{{ a.desc }}</p>
              <div v-if="player.account" class="bg-ach-bar"><i :style="{ width: Math.min(100, (a.progress / a.target) * 100) + '%' }"></i></div>
            </button>
          </battle-pages>
        </div>
      </div>
    </section>

    <section v-else-if="screen === 'arena' && run && displayQuestion" class="bg-arena-shell" :class="{ 'is-finish-mode': phase === 'finish', 'no-stage': !hasStage, 'is-blind': run.config.answerMode === 'blind' }">
      <div class="bg-solo-track num" :aria-label="'已答 ' + roundHistory.length + ' 题，答对 ' + run.correct + ' 题'">
        <div class="bg-turf-strip" :key="race.start" :class="{ dense: race.segments.length > 10 }" aria-hidden="true">
          <i v-for="(state, i) in race.segments" :key="race.start + i" :class="state"></i>
        </div>
        <div class="bg-track-count">
          <span>答对 <strong>{{ run.correct }}</strong> 题</span>
          <span class="bg-narrow-stat">得分 <strong>{{ run.score }}</strong></span>
          <span class="bg-narrow-stat" v-if="!run.practice">连对 <strong>{{ currentStreak }}</strong></span>
        </div>
      </div>

      <div v-if="phase === 'finish'" class="bg-finish-stage-wrap" role="status" aria-live="polite">
        <div class="bg-finish-speedlines" aria-hidden="true"></div>
        <div class="bg-finish-banner">
          <h2>GOAL IN</h2>
        </div>
        <aside class="bg-finish-canvas-seat">
          <div ref="arenaPetEl" class="bg-pet-canvas"></div>
        </aside>
        <div class="bg-finish-actions">
          <button type="button" class="bg-btn-primary" @click="showFinishedResult">跳过冲线，进入答题复盘</button>
        </div>
      </div>

      <template v-else>
        <div class="bg-arena-upper" :class="{ 'no-stage': !hasStage }">
          <div class="bg-stage-deck" :class="{ 'is-reveal': phase === 'reveal', 'is-hit': phase === 'reveal' && lastReveal?.correct, 'is-miss': phase === 'reveal' && lastReveal && !lastReveal.correct }">
            <div v-if="judgeBurst" class="bg-burst" :class="'g-' + judgeBurst.grade.toLowerCase()">
              <span class="bg-burst-grade">{{ judgeBurst.grade }}</span>
              <span v-if="judgeBurst.streak >= 3" class="bg-burst-combo">{{ judgeBurst.streak }}连击</span>
            </div>

            <div v-if="phase !== 'reveal'" class="bg-deck-listen" :class="{ 'has-phases': splitClock, 'is-answer': splitClock && !splitClock.listening }">
              <div class="bg-disc-ring" :class="{ urgent: !run.practice && isUrgent, practice: run.practice }" :style="{ '--p': run.practice ? Math.round(listenProgress * 100) : splitClock?.percent ?? timeProgressPct }">
                <div class="bg-disc">
                  <div class="bg-disc-core">
                    <span v-if="splitClock">{{ splitClock.listening ? '听音' : '作答' }}</span>
                    <strong class="num">
                      {{ audioLoading ? '…' : run.practice ? (Math.floor(audioPositionSec) + 's') : clockText(splitClock?.seconds ?? remainingSec) }}
                    </strong>
                  </div>
                </div>
              </div>

              <div class="bg-listen-center">
                <div v-if="audioLoading" class="bg-audio-progress" role="progressbar" :aria-valuenow="Math.round(audioProgress * 100)" aria-valuemin="0" aria-valuemax="100"><i :style="{ width: (audioProgress * 100) + '%' }"></i></div>
                <canvas ref="vizCanvasEl" class="bg-viz-canvas"></canvas>
                <battle-phases v-if="splitClock" :clock="splitClock" />
              </div>

              <div class="bg-listen-tools">
                <span v-if="phase === 'submitting'" role="status">提交中…</span>
                <button v-else-if="needsPlaybackGesture" type="button" class="bg-tool-pill" @click="replayQuestionAudio()">播放</button>
                <template v-else-if="phase !== 'prepare'">
                  <button v-if="soloHasOke" type="button" role="switch" :aria-checked="soloCfg.okeEnabled" aria-label="伴奏开关" class="bg-tool-pill" :class="{ active: soloCfg.okeEnabled }" @click="toggleOkeMix">
                    <span class="bg-switch-track" aria-hidden="true"></span>伴奏
                  </button>
                  <button v-if="!splitClock || splitClock.listening" type="button" class="bg-tool-pill" :disabled="audioLoading || replayLoading" @click="replayQuestionAudio()">
                    {{ replayLoading ? '载入' : '重播' }}
                  </button>
                </template>
              </div>
            </div>

            <div v-else-if="lastReveal" class="bg-deck-reveal">
              <div class="bg-rev-body">
                <template v-if="lastReveal.rejection && !lastReveal.expected?.length">
                  <div class="bg-rev-top-row">
                    <strong class="bg-rev-title">{{ lastReveal.message || '本题不计分' }}</strong>
                  </div>
                </template>

                <template v-else-if="run.config.mode === 'song'">
                  <div class="bg-rev-entity-row">
                    <img v-if="revealSongCover" class="bg-rev-cover" :src="revealSongCover" :alt="lastReveal.expected?.[0]?.label || ''">
                    <div class="bg-rev-main">
                      <div class="bg-rev-top-row">
                        <span class="bg-verdict-pill" :class="lastReveal.correct ? 'ok' : 'bad'">{{ verdict(lastReveal) }}</span>
                        <strong class="bg-rev-title">{{ lastReveal.expected?.[0]?.label }}<span class="song-zh">{{songInfo(lastReveal.expected?.[0]?.id)?.zh}}</span></strong>
                      </div>
                      <p v-if="lastReveal.detail?.lyric_snippet" class="bg-rev-quote">♪ {{ gameText(formatLyric(lastReveal.detail.lyric_snippet)) }}</p>
                      <battle-relations :detail="lastReveal.detail" @open="openEntity" />
                    </div>
                  </div>
                </template>

                <template v-else-if="run.config.mode === 'chara-voice'">
                  <div class="bg-rev-entity-row">
                    <div class="bg-dlg-avatar" :style="{ '--ch-color': revealCharacters[0]?.main || 'var(--turf)' }">
                      <img v-if="revealCharacters[0]?.av" :src="revealCharacters[0].av" :alt="revealCharacters[0].label">
                    </div>
                    <div class="bg-rev-main">
                      <div class="bg-rev-top-row">
                        <span class="bg-verdict-pill" :class="lastReveal.correct ? 'ok' : 'bad'">{{ verdict(lastReveal) }}</span>
                        <strong class="bg-rev-title">{{ gameText(revealCharacters[0]?.label) }}</strong>
                        <span class="bg-dlg-cat">{{ voiceCatLabel(lastReveal.detail?.category) }}</span>
                      </div>
                      <dialogue v-if="lastReveal.detail" :detail="lastReveal.detail" />
                      <div class="bg-rev-links">
                        <battle-relations :detail="lastReveal.detail" @open="openEntity" />
                      </div>
                    </div>
                  </div>
                </template>

                <template v-else>
                  <div class="bg-rev-entity-row">
                    <div class="bg-rev-portraits" :class="{ dual: revealCharacters.length > 1 }">
                      <div v-for="ch in revealCharacters" :key="ch.character_id" class="bg-dlg-avatar" :style="{ '--ch-color': ch.main || 'var(--turf)' }">
                        <img v-if="ch.av" :src="ch.av" :alt="ch.label">
                      </div>
                    </div>
                    <div class="bg-rev-main">
                      <div class="bg-rev-top-row">
                        <span class="bg-verdict-pill" :class="lastReveal.correct ? 'ok' : 'bad'">{{ verdict(lastReveal) }}</span>
                        <strong class="bg-rev-title">{{ gameText(revealCharacters.map(c => c.label).join(' & ')) }}</strong>
                        <span v-if="lastReveal.detail?.song_title" class="bg-rev-song bg-ellipsis">♪ {{ gameText(lastReveal.detail.song_title) }}</span>
                      </div>
                      <battle-relations :detail="lastReveal.detail" @open="openEntity" />
                    </div>
                  </div>
                </template>
              </div>

              <div v-if="run.config.answerMode === 'blind'" class="bg-blind-recap">
                <span>你的答案</span>
                <strong>{{ gameText(lastReveal.answers?.map(id => run.config.mode === 'song' ? songInfo(id)?.title || id : charName(id)).join('、') || '未作答') }}</strong>
                <span v-if="!run.practice && !lastReveal.timedOut" class="num">{{ (lastReveal.elapsedMs / 1000).toFixed(2) }} 秒</span>
              </div>
              <button v-if="lastReveal.replayTokens?.length" class="bg-chip replay-original" @click="replayRound(roundHistory.at(-1))">重听原题</button>
              <button type="button" class="bg-btn-primary bg-next-btn" @click="advanceNextSoloRound">
                {{ run.status === 'finished' ? '冲线' : '下一题' }}
              </button>
            </div>

            <div v-if="!splitClock && !audioLoading" class="bg-deck-progress">
              <i :class="{ urgent: !run.practice && isUrgent }" :style="{ width: (phase === 'reveal' ? 0 : run.practice ? Math.round(listenProgress * 100) : timeProgressPct) + '%' }"></i>
            </div>
          </div>

          <aside class="bg-arena-pet" v-show="hasStage">
            <div ref="arenaPetEl" class="bg-pet-canvas"></div>
          </aside>
        </div>

        <div class="bg-answer-deck">
          <div v-if="phase === 'prepare'" aria-hidden="true"></div>
          <div v-else-if="run.config.answerMode === 'choice'" class="bg-choices">
            <button v-for="(opt, idx) in displayQuestion.options" :key="opt.id" type="button"
              class="bg-choice" :class="['k-' + (idx + 1), optionStateClass(opt.id), {aim:idx===choiceCursor,playing:playingCompareId===opt.id}]"
              :style="run.config.mode !== 'song' && charInfo(opt.id)?.main ? { '--opt-accent': charInfo(opt.id).main } : {}"
              :disabled="phase !== 'reveal' && !soloCanAnswer"
              :aria-label="phase === 'reveal' ? '播放' + opt.label : undefined"
              @pointerdown.left.prevent="$event.isPrimary && choose(opt.id)" @click="!$event.detail && choose(opt.id)">
              <span class="bg-choice-key num">{{ idx + 1 }}</span>
              <img v-if="run.config.mode === 'song' && opt.cover" class="bg-choice-cover" :src="opt.cover" :alt="gameText(opt.label)">
              <img v-else-if="run.config.mode !== 'song' && charInfo(opt.id)?.av" class="bg-choice-av" :src="charInfo(opt.id).av" :alt="gameText(opt.label)">
              <div class="bg-choice-text">
                <span class="bg-choice-title">{{ opt.label }}</span>
                <span v-if="run.config.mode==='song'" class="song-zh">{{songInfo(opt.id)?.zh}}</span>
              </div>
              <span v-if="phase==='reveal'" class="bg-choice-play" :class="{ playing: playingCompareId === opt.id }" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18">
                  <path v-if="playingCompareId === opt.id" d="M4 10v4m4-8v12m4-15v18m4-14v10m4-8v6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
                  <path v-else d="M4 10v4m4-7v10m4-14v18m4-13v8m4-6v4" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
                </svg>
              </span>
            </button>
          </div>

          <div v-else-if="phase !== 'reveal'" class="bg-blind">
            <div class="bg-blind-field" :class="{ shake: blindShake, disabled: busy }">
              <span v-for="sid in selectedIds" :key="sid" class="bg-blind-chip" @click="phase !== 'reveal' && toggleOption(sid)">
                <img v-if="charInfo(sid)?.av" :src="charInfo(sid).av" alt="">
                {{ gameText(run.config.mode === 'song' ? (songInfo(sid)?.title || sid) : charName(sid)) }} ×
              </span>
              <input ref="blindInputEl" class="bg-blind-input" v-model="blindQuery"
                :disabled="busy"
                :placeholder="run.config.mode === 'song' ? '输入曲名或拼音首字母，回车提交' : '输入马娘中文/日文/拼音/声优，回车提交'"
                autocomplete="off" @focus="blindOpen = true" @input="blindOpen = true; blindCursor = 0" @keydown="onBlindKeydown">
            </div>
            <battle-pages v-if="blindOpen && blindCandidates.length && phase !== 'reveal'" class="bg-blind-menu" :rows="blindCandidates" :current="blindCursor" :tall="42" @select="blindCursor=$event" v-slot="{items,offset}">
              <button v-for="(c, i) in items" :key="c.id" type="button" class="bg-blind-opt"
                :class="{ focused: i + offset === blindCursor }" @pointerdown.left.prevent="$event.isPrimary && pickBlindCandidate(c)" @click="!$event.detail && pickBlindCandidate(c)">
                <img v-if="c.cover" class="is-cover" :src="c.cover" alt="">
                <img v-else-if="c.av" :src="c.av" alt="">
                <strong class="bg-ellipsis">{{ gameText(c.label) }}</strong>
                <span v-if="c.sub" class="bg-ellipsis">{{ gameText(c.sub) }}</span>
              </button>
            </battle-pages>
          </div>
        </div>
      </template>
    </section>

    <section v-else-if="screen === 'room' && roomState" class="bg-room-shell" :class="{ 'is-grid-room': !roomFinishIntro && (roomState.status !== 'finished' || roomReveal), 'is-gate': roomState.status === 'waiting', 'is-finished-review': roomState.status === 'finished' && !roomFinishIntro && !roomReveal }">
      <template v-if="roomState.status === 'finished' && !roomFinishIntro && !roomReveal">
        <div class="bg-result-grid">
          <div class="bg-result-left">
            <div class="bg-share-card">
              <div class="bg-share-head">
                <div>
                  <h2>{{ roomState.finishReason === 'not_enough_players' ? '人数不足，本局不计成绩' : roomState.finishReason ? '音频不可用，本局不计成绩' : player.headline(player.roomMatch()) }}</h2>
                </div>
                <span class="bg-rule-pill num">{{ roomState.roundHistory?.length || 0 }}题 {{ roomState.config.timeLimit }}秒{{ roomState.practice ? ' 不计排名' : '' }}</span>
              </div>
              <div v-if="!roomState.finishReason" class="bg-podium-list">
                <div v-for="lane in roomState.lanes.filter(l => l.role === 'player')" :key="'fin-'+lane.id" class="bg-podium-row" :class="{ 'is-self': lane.id === roomState.clientId, 'is-winner': lane.place === 1 }">
                  <span class="bg-place-badge num" :class="'p-' + lane.place">{{ lane.tied?'并列':'' }}{{ lane.place }}着</span>
                  <img v-if="lane.avatarUrl" class="bg-podium-av" :src="lane.avatarUrl" :alt="lane.name">
                  <span v-else class="bg-podium-dot">{{ (lane.name || '选')[0] }}</span>
                  <div class="bg-podium-who">
                    <strong class="bg-ellipsis">{{ lane.name }}</strong>
                    <span v-if="lane.isBot" class="bg-ai-tag">{{ lane.botTag || '陪练' }}</span>
                  </div>
                  <div class="bg-podium-dist num">
                    <strong>{{lane.meters}}m</strong>
                    <span v-if="lane.tied">同着</span>
                    <span v-else-if="lane.behindLabel">{{ lane.behindLabel }}</span>
                  </div>
                </div>
              </div>
            </div>
            <div class="bg-result-actions">
              <battle-awards :ids="roomState.awards" :list="achievementList"/>
              <button v-if="!roomState.finishReason && roomState.clientId===roomState.hostId" class="bg-btn-primary" @click="sendRoomAction('rematch')">原房再战</button>
              <button v-if="!roomState.finishReason" class="bg-btn-soft" @click="player.share('match',player.roomMatch())">分享</button>
              <button type="button" class="bg-btn-primary" @click="sendRoomAction('leave')">返回大厅</button>
            </div>
          </div>

          <div class="bg-result-right">
            <div class="bg-panel bg-scroll-panel bg-review-panel">
              <div class="bg-review-head">
                <h3>答题复盘</h3>
                <span class="num">{{ roomState.roundHistory?.length || 0 }} 题</span>
              </div>
              <div class="bg-scroll-body">
                <div class="bg-review-list">
                  <div v-for="round in roomState.roundHistory" :key="'room-rv-'+round.round"
                    class="bg-review-row bg-room-rv-row"
                    :class="{ expanded: expandedReviewIndex === ('r-' + round.round) }"
                    @click="toggleReviewRow('r-' + round.round)">
                    <div class="bg-rv-top-line">
                      <span class="bg-rv-no num">#{{ round.round }}</span>
                      <img v-if="round.detail?.cover || charInfo(round.expected?.[0]?.id)?.av" class="bg-rv-av" :src="round.detail.cover_preview || round.detail.cover || charInfo(round.expected[0].id).av" alt="">
                      <div class="bg-rv-info">
                        <div class="bg-rv-title bg-ellipsis">{{ (round.expected || []).map(e => e.label).join(' & ') }}<span v-if="roomState.config.mode==='song'" class="song-zh">{{songInfo(round.expected?.[0]?.id)?.zh}}</span></div>
                      </div>
                      <div class="bg-room-rv-outcomes">
                        <span v-for="outcome in round.outcomes" :key="outcome.id" class="bg-outcome-pill"
                          :class="outcome.correct ? 'ok' : 'bad'">
                          <em>{{ outcome.name || '选手' }}</em>
                          <b>{{ outcome.rejection === 'audio_unavailable' ? '未就绪' : outcome.rejection === 'answer_late' ? '超时提交' : outcome.rejection === 'answer_too_fast' ? '提交过快' : outcome.rejection ? '无效作答' : outcome.correct ? '答对' : (outcome.timedOut ? '超时' : '答错') }}</b>
                          <span class="num" v-if="!outcome.rejection">{{ (outcome.elapsedMs / 1000).toFixed(2) }}s</span>
                        </span>
                      </div>
                    </div>
                    <div class="bg-rv-expand-body" @click.stop>
                      <p v-if="round.detail?.japanese" class="bg-rv-quote">{{ gameText(round.detail.japanese) }} {{ gameText(round.detail.chinese) }}</p>
                      <button class="bg-chip is-play" @click.stop="replayRoom(round.round)">{{ playingCompareId === 'room-' + round.round ? '播放中' : '重听' }}</button>
                      <battle-relations v-if="round.detail && round.expected" :detail="round.detail" @open="openEntity" />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </template>

      <div v-else-if="roomFinishIntro" class="bg-finish-stage-wrap">
        <div class="bg-finish-speedlines"></div>
        <div class="bg-finish-banner"><strong>GOAL IN!</strong></div>
        <div class="bg-finish-lanes">
          <b v-for="p in finalists" :key="p.id" class="bg-ellipsis" :class="{ winner: p.place === 1 }">{{ p.name }}</b>
        </div>
        <aside class="bg-finish-canvas-seat"><div ref="arenaPetEl" class="bg-pet-canvas"></div></aside>
        <div class="bg-finish-actions"><button class="bg-btn-primary" @click="skipRoomFinish">跳过冲线</button></div>
      </div>
      <template v-else>
        <div class="bg-panel bg-room-top" :class="{ 'has-lineup': roomHasModels }">
          <div class="bg-room-meta-row">
            <span class="bg-gate-pill num">{{ roomState.status === 'waiting' ? '等待出闸 ' + roomState.players + '/' + roomState.capacity : ('第' + (roomReveal?.round || roomState.round) + '/' + roomState.roundCount + '题') }}</span>
            <span class="bg-rule-pill" v-if="!roomReveal">{{ roomState.config.mode === 'song' ? '猜歌曲' : roomState.config.mode === 'chara-solo' ? 'Solo' : '语音' }} {{ roomState.config.answerMode === 'blind' ? '盲选' : '四选一' }} {{ roomState.config.timeLimit }}秒{{ roomState.practice ? ' 不计排名' : '' }}</span>
            <span v-if="roomLive && roomState.phase === 'playing'" class="bg-room-clock num">{{ splitClock ? (splitClock.listening ? '听音 ' : '作答 ') : '' }}{{ clockText(splitClock?.seconds ?? roomRemainingSec) }}s</span>
            <strong v-if="roomState.phase === 'preparing' && roomState.reconnectUntil">等待选手重连</strong>
            <strong v-else-if="roomReveal" class="bg-room-verdict">本题揭晓</strong>
            <strong v-else-if="!roomLive && roomState.status === 'running'">正在入闸…</strong>
            <div class="bg-room-btns">
              <button type="button" class="bg-btn-soft is-xs" @click="copyRoomInvite">复制房间号</button>
              <button type="button" class="bg-btn-soft is-xs" @click="player.share('invite',roomState)">分享</button>
              <button v-if="isRoomSpectator" type="button" class="bg-btn-soft is-xs" @click="spectatorMuted = !spectatorMuted">{{ spectatorMuted ? '取消静音' : '观战静音' }}</button>
            </div>
          </div>

          <div v-if="roomHasModels" class="room-lineup" :style="{ '--seats': roomSeats.length }">
            <div class="bg-pet-canvas" ref="arenaPetEl"></div>
            <div class="room-labels">
              <div v-for="seat in roomSeats" :key="seat.id" :class="{ mine: seat.id === roomState.clientId }" :data-seat="seat.seat">
                <span class="bg-ellipsis">{{seat.seat+1}}　{{seat.id===roomState.clientId?'我 · ':''}}{{ seat.name }}{{seat.offline?' · 离线':''}}</span>
                <b v-if="roomState.status==='running' && seat.place" class="num">{{seat.place}}着 {{Math.round(seat.meters)}}m</b>
              </div>
            </div>
          </div>
          <div v-if="roomState.status === 'waiting'" class="bg-gate-seats">
            <div v-for="lane in roomSeats" :key="lane.id" class="bg-seat-card is-filled" :class="{ 'is-bot': lane.isBot }">
              <img v-if="roomAvatar(lane.id)" class="bg-seat-av" :src="roomAvatar(lane.id)" :alt="lane.name">
              <span v-else class="bg-seat-dot">{{ (lane.name || '选')[0] }}</span>
              <div class="bg-seat-info">
                <strong class="bg-ellipsis">{{ lane.name }}</strong>
                <span class="bg-seat-sub">{{ lane.isBot ? (lane.botTag || '陪练') : lane.id === roomState.hostId ? '房主' : (lane.ready ? '已就绪' : '等待准备') }}</span>
              </div>
              <button v-if="lane.isBot && canRemoveBot" type="button" class="bg-btn-soft is-xs" :disabled="botActionPending" @click="removeBot">移出</button>
            </div>

            <button v-if="canAddBot" type="button" class="bg-seat-card is-invite" :disabled="botActionPending" @click="addBot">
              <span class="bg-seat-plus" aria-hidden="true">+</span>
              <div class="bg-seat-info">
                <strong>{{ botActionPending ? '正在邀请…' : '邀请陪练' }}</strong>
              </div>
            </button>
          </div>

          <div v-else-if="roomReveal" class="bg-room-reveal" :key="'reveal-' + roomReveal.round">
            <div class="bg-room-solution">
              <div class="round-answer">
                <img v-if="roomAnswerArt" :src="roomAnswerArt" alt="" :class="{album:roomState.config.mode==='song'}">
                <div class="round-title">
              <div class="bg-rev-top-row">
                <span v-if="!isRoomSpectator" class="bg-verdict-pill" :class="roomState.lastResult?.correct ? 'ok' : 'bad'">
                  {{ roomState.lastResult?.correct ? '答对' : roomState.lastResult?.timedOut ? '超时' : roomState.lastResult?.rejection ? '未计分' : '答错' }}
                </span>
                <strong class="bg-rev-title">{{ roomReveal.expected.map(item => item.label).join('、') }}<span v-if="roomState.config.mode==='song'" class="song-zh">{{songInfo(roomReveal.expected[0]?.id)?.zh}}</span></strong>
              </div>
              <p v-if="roomReveal.detail?.song_title" class="bg-rev-quote">♪ {{ gameText(roomReveal.detail.song_title) }}</p>
              <p v-else-if="roomReveal.detail?.japanese" class="bg-rev-quote">{{ gameText(roomReveal.detail.japanese) }}</p>
              <p v-else-if="roomReveal.detail?.lyric_snippet" class="bg-rev-quote">{{ gameText(formatLyric(roomReveal.detail.lyric_snippet)) }}</p>
              <battle-relations :detail="roomReveal.detail" @open="openEntity"/>
                </div>
              </div>
              <div class="bg-outcomes">
                <div v-for="o in roomReveal.outcomes" :key="o.id" class="bg-outcome num" :class="{ myself: o.id === roomState.clientId }">
                  <strong class="round-trainer bg-ellipsis">
                    <img v-if="roomAvatar(o.id)" :src="roomAvatar(o.id)" alt="">
                    <span class="bg-ellipsis">{{ o.name }}</span>
                  </strong>
                  <b :class="o.correct ? 'ok' : 'bad'">{{ o.rejection ? '未计分' : o.correct ? '答对' : o.timedOut ? '超时' : '答错' }}</b>
                  <span>{{ o.timedOut || o.rejection ? '—' : (o.elapsedMs / 1000).toFixed(2) + 's' }}</span>
                  <strong>+{{ o.deltaMeters.toFixed(1) }} m</strong>
                </div>
              </div>
            </div>
          </div>
          <div v-else class="bg-turf">
            <battle-phases v-if="roomLive && roomState.phase === 'playing' && splitClock" :clock="splitClock" />
            <canvas v-if="roomLive && roomState.phase === 'playing'" ref="vizCanvasEl" class="bg-viz-canvas bg-room-spectrum"></canvas>
            <div class="bg-turf-ruler num"><span>起点</span><span>{{ Math.round(roomState.goalMeters / 2) }} m</span><span>{{ roomState.goalMeters }} m</span></div>
            <div v-for="lane in roomState.lanes.filter(l => l.role === 'player')" :key="lane.id" class="bg-turf-lane" :data-seat="lane.seat" :class="{ spurt: lane.spurt,mine:lane.id===roomState.clientId }">
              <div class="bg-turf-person">
                <img v-if="roomAvatar(lane.id)" :src="roomAvatar(lane.id)" alt="">
                <strong class="bg-ellipsis">{{ lane.name }}</strong>
                <span class="bg-place-badge num" :class="'p-' + lane.place">{{ lane.place }}着</span>
              </div>
              <div class="bg-turf-track">
                <div class="bg-turf-bar" :style="{ width: Math.min(100, Math.max(0, (lane.meters / Math.max(1, roomState.goalMeters || roomState.roundCount * 240)) * 100)) + '%' }">
                  <span class="bg-turf-runner" aria-hidden="true" :class="{ stride: lane.deltaMeters > 220 }"></span>
                </div>
              </div>
              <div class="bg-turf-stat num">
                <strong>{{ Math.round(lane.meters) }}m</strong>
                <em v-if="lane.spurt" class="bg-spurt-tag">末脚</em>
                <span v-else-if="lane.tied">同着</span>
                <span v-else-if="lane.behindLabel">{{ lane.behindLabel }}</span>
              </div>
            </div>
          </div>
        </div>

        <div class="bg-room-action" :class="{'is-answered':roomConfirmed && roomLive}">
          <button v-if="roomNeedsGesture && (!isRoomSpectator || !spectatorMuted)" type="button" class="bg-btn-primary" @click="resumeRoomAudio">恢复声音，继续本轮</button>
          <div v-if="roomLive && roomConfirmed && !isRoomSpectator" key="waiting-for-players" class="bg-room-wait">
            <strong>已提交</strong>
            <span class="num">{{ roomState.lanes.filter(l => l.role === 'player' && l.answered).length }} / {{ roomState.players }}</span>
          </div>
          <div v-if="roomState.status === 'waiting'" class="bg-room-wait">
            <button v-if="roomState.hostId !== roomState.clientId && !isRoomSpectator" type="button" class="bg-btn-primary" @click="sendRoomAction('ready', { ready: !roomReady })">{{ roomReady ? '取消准备' : '准备就绪' }}</button>
            <button v-if="roomState.hostId === roomState.clientId" type="button" class="bg-btn-primary" :disabled="!canStartRoom" @click="sendRoomAction('start')">出闸开跑</button>
          </div>

          <div v-else-if="!isRoomSpectator && (roomReveal?.options?.length || roomState.status === 'running' && roomLive && roomState.phase === 'playing' && roomState.question)" class="bg-answer-deck">
            <div v-if="roomState.config.answerMode === 'choice'" class="bg-choices">
              <button v-for="(opt, idx) in (roomReveal?.options || roomState.question.options)" :key="opt.id" type="button"
                class="bg-choice" :class="['k-' + (idx + 1),{aim:idx===choiceCursor,playing:playingCompareId===opt.id,
                  'is-correct':roomReveal?.expected.some(a=>a.id===opt.id),
                  'is-wrong':roomReveal && !roomState.lastResult?.correct && roomState.lastResult?.answers?.includes(opt.id)}]"
                :style="roomState.config.mode !== 'song' && charInfo(opt.id)?.main ? { '--opt-accent': charInfo(opt.id).main } : {}"
                :disabled="!roomReveal && !roomCanAnswer" @pointerdown.left.prevent="$event.isPrimary && choose(opt.id)" @click="!$event.detail && choose(opt.id)">
                <span class="bg-choice-key num">{{ idx + 1 }}</span>
                <img v-if="roomState.config.mode === 'song' && (opt.cover || songInfo(opt.id)?.cover)" class="bg-choice-cover" :src="opt.cover || songInfo(opt.id)?.cover" alt="">
                <img v-else-if="roomState.config.mode !== 'song' && charInfo(opt.id)?.av" class="bg-choice-av" :src="charInfo(opt.id).av" alt="">
                <div class="bg-choice-text"><span class="bg-choice-title">{{ opt.label }}</span>
                  <span v-if="roomState.config.mode==='song'" class="song-zh">{{songInfo(opt.id)?.zh}}</span>
                </div>
              </button>
            </div>
            <div v-else class="bg-blind">
              <div class="bg-blind-field" :class="{ disabled: roomSubmitted }">
                <input class="bg-blind-input" v-model="blindQuery" :disabled="roomSubmitted || !roomRemainingSec"
                  :placeholder="roomConfirmed ? '已提交' : roomSubmitted ? '提交中…' : '输入拼音/中文/日文，回车提交'"
                  autocomplete="off" @focus="blindOpen = true" @input="blindOpen = true; blindCursor = 0" @keydown="onBlindKeydown">
              </div>
              <battle-pages v-if="blindOpen && blindCandidates.length && !roomSubmitted" class="bg-blind-menu" :rows="blindCandidates" :current="blindCursor" :tall="42" @select="blindCursor=$event" v-slot="{items,offset}">
                <button v-for="(c, i) in items" :key="c.id" type="button" class="bg-blind-opt"
                  :class="{ focused: i + offset === blindCursor }" @pointerdown.left.prevent="$event.isPrimary && pickBlindCandidate(c)" @click="!$event.detail && pickBlindCandidate(c)">
                  <img v-if="c.cover" class="is-cover" :src="c.cover" alt="">
                  <img v-else-if="c.av" :src="c.av" alt="">
                  <strong class="bg-ellipsis">{{ gameText(c.label) }}</strong>
                  <span v-if="c.sub">{{c.sub}}</span>
                </button>
              </battle-pages>
            </div>
          </div>
        </div>
      </template>
    </section>

    <section v-else-if="screen === 'result' && resultSummary" class="bg-result-grid bg-solo-result">
      <div class="bg-result-left">
        <div class="bg-share-card">
          <div class="bg-share-head">
            <div>
              <h2 class="bg-ellipsis">{{ gameText(resultSummary.title) }}</h2>
            </div>
            <div v-if="!run.practice" class="bg-rank-badge">
              <img :src="resultSummary.rankIconUrl" :alt="resultSummary.ratingLevel">
              <button type="button" class="bg-formula-i" aria-label="评级公式" @click="showFormula = !showFormula">i</button>
            </div>
          </div>

          <div v-if="showFormula && !run.practice" class="bg-formula-pop num">
            {{resultSummary.rated.nextGoal || '已达到最高评级 UE'}}
          </div>

          <div class="bg-share-metrics">
            <div class="bg-big-score num">{{run.config.play==='challenge' ? resultSummary.correct+' 题' : Math.round(resultSummary.accuracy*100)+'%'}}</div>
            <div class="bg-mini-stats">
              <div v-if="!run.practice"><span>总分</span><strong class="num">{{ resultSummary.score }}</strong></div>
              <div v-if="run.config.play!=='challenge'"><span>命中</span><strong class="num">{{ resultSummary.correct }}/{{ resultSummary.played }}</strong></div>
              <div><span>答对均耗时</span><strong class="num">{{ resultSummary.averageMs ? (resultSummary.averageMs / 1000).toFixed(2) + '秒' : '--' }}</strong></div>
              <div v-if="!run.practice"><span>最高连击</span><strong class="num">{{ resultSummary.bestStreak }}</strong></div>
            </div>
          </div>

          <p v-if="run.personalBest || run.firstResult || run.improvedRating" class="record-flag">
            {{run.firstResult?'首次计榜':run.personalBest?'刷新个人最佳':'评级提升'}} <b>{{run.correct}} 题</b>
            <span v-if="run.improvedRating">{{resultSummary.ratingLevel}}</span>
          </p>
          <battle-awards :list="achievementList" :ids="run.awards"/>
          <p v-if="!run.practice && !run.ranked" class="bg-practice-note">{{ run.reason }}，本局未计入排行</p>

          <div class="bg-wordle-blocks">
            <i v-for="r in roundHistory" :key="'b-'+r.index" :class="r.correct ? 'ok' : 'bad'"></i>
          </div>
        </div>

        <div class="bg-result-actions">
          <div v-if="finishError" class="bg-empty">{{ finishError }} <button type="button" class="bg-link-btn" @click="finalizeSoloRun">重试结算</button></div>
          <button type="button" class="bg-btn-primary" :disabled="busy || !!finishError" @click="startSoloGame">{{ busy ? '正在入闸…' : '再来一局' }}</button>
          <div class="bg-result-sub-btns">
            <button type="button" class="bg-btn-soft" @click="player.share('match',resultSummary)">分享</button>
            <button type="button" class="bg-btn-soft" :disabled="!!finishError" @click="exitSoloGame(false)">返回大厅</button>
          </div>
        </div>
        <div class="bg-panel bg-chart-panel">
          <h3>逐题耗时（秒）</h3>
          <nav class="chart-jump">
            <button v-if="chartPage" class="bg-chip" @click="chartPage--">前 10 题</button>
            <button class="bg-chip" @click="locateRound(chart.slow)">最慢 #{{chart.slow}}</button>
            <button v-if="chart.start" class="bg-chip" @click="locateRound(chart.start)">最长连对 #{{chart.start}}–{{chart.start+chart.longest-1}}</button>
            <button v-if="chart.more" class="bg-chip" @click="chartPage++">后 10 题</button>
          </nav>
          <div class="bg-chart-bars">
            <div v-for="row in chart.rows" @click="locateRound(row.index)" :key="'t-'+row.index" class="bg-chart-col" :class="row.correct ? 'ok' : 'bad'">
              <span class="bg-chart-val num">{{ (row.elapsedMs / 1000).toFixed(1) }}</span>
              <div class="bg-chart-track"><i :style="{ height: Math.max(12, Math.min(100, ((row.elapsedMs / 1000) / Math.max(1, resultSummary.maxSec)) * 100)) + '%' }"></i></div>
              <span class="bg-chart-idx num">{{ row.index }}</span>
            </div>
          </div>
        </div>


      </div>

      <div class="bg-result-right">
        <div class="bg-panel bg-scroll-panel bg-review-panel">
          <div class="bg-review-head">
            <h3>答题复盘</h3>
            <span class="num">{{ roundHistory.length }} 题</span>
          </div>
          <div class="bg-scroll-body">
            <div class="bg-review-list">
              <div v-for="row in roundHistory" :key="'rv-'+row.index" :id="'review-'+row.index"
                class="bg-review-row"
                :class="[row.correct ? 'ok' : 'bad', { expanded: expandedReviewIndex === ('s-' + row.index) }]"
                @click="toggleReviewRow('s-' + row.index)">
                <div class="bg-rv-top-line">
                  <span class="bg-rv-no num">#{{ row.index }}</span>
                  <img v-if="run.config.mode === 'song' && (row.detail?.cover_preview || row.detail?.cover)" class="bg-rv-thumb" :src="row.detail.cover_preview || row.detail.cover" alt="">
                  <img v-else-if="run.config.mode !== 'song' && charInfo(row.expected?.[0]?.id)?.av" class="bg-rv-av" :src="charInfo(row.expected[0].id).av" alt="">
                  <div class="bg-rv-info">
                    <div class="bg-rv-title bg-ellipsis">{{ gameText(row.expected?.map(e => e.label).join(' & ') || (row.rejection === 'audio_required' ? '未播放音频' : '暂无题目信息')) }}<span v-if="run.config.mode==='song'" class="song-zh">{{songInfo(row.expected?.[0]?.id)?.zh}}</span></div>
                  </div>
                  <span class="bg-rv-time num">{{ (row.elapsedMs / 1000).toFixed(1) }}秒</span>
                  <button v-if="row.replayTokens?.length || row.detail?.replayToken" type="button" class="bg-chip is-play"
                    :class="{ playing: playingCompareId === 'review-' + row.index }"
                    @click.stop="replayRound(row)">
                    {{ playingCompareId === 'review-' + row.index ? '播放中' : '重听' }}
                  </button>
                  <span class="bg-verdict-pill" :class="row.correct ? 'ok' : 'bad'">{{ verdict(row) }}</span>
                </div>
                <div class="bg-rv-expand-body" @click.stop>
                  <p v-if="row.detail?.japanese" class="bg-rv-quote">「{{ gameText(row.detail.japanese) }}」{{ gameText(row.detail.chinese ? ' ' + row.detail.chinese : '') }}</p>
                  <battle-relations :detail="row.detail" @open="openEntity" />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  </main>
</div>
  `,
};
