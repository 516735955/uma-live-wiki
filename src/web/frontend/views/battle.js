import { gameShell } from './game-shell.js';
import { CharacterPicker } from '../character-picker.js';
import { SearchLabel } from '../selection-search.js';
import { playerPanels } from '/src/web/frontend/battle/player-view.js';
import { useBattleController } from '/src/web/frontend/battle/battle-controller.js';
import { BattleRelations, gameText } from '/src/web/frontend/battle/relations.js';
import { groups as identifyGroups } from '/src/web/frontend/identify/rules.js';
import { isIdentify as identifying, identifyKinds } from '/src/web/frontend/battle/game-mode.js';
import { GamePortrait } from '/src/web/frontend/identify/portrait.js';

// Panels owned by child components participate in the same Back gesture.
function backPanel(field, closed = false) {
  return {
    inject: ['battleBackPanels'],
    created() {
      const close = () => { this[field] = closed; };
      this.$watch(field, (value, previous, cleanup) => {
        if (value === closed) return;
        this.battleBackPanels.add(close);
        cleanup(() => this.battleBackPanels.delete(close));
      }, { flush: 'sync' });
    },
  };
}

const BattleAwards = {
  mixins: [backPanel('open')],
  props: { ids:Array, list:Array },
  data:()=>({ open:false }),
  computed: { earned() { return this.list.filter(a => this.ids?.includes(a.id)); } },
  mounted() { window.addEventListener('keydown',this.closeOnEscape); },
  beforeUnmount() { window.removeEventListener('keydown',this.closeOnEscape); },
  methods: { closeOnEscape(e) { if(e.key==='Escape') this.open=false; } },
  template: `
    <button v-if="earned.length" type="button" class="awards" @click="open=true">
      <img src="/media/battle/cup.svg" alt="">解锁 {{earned.length}} 项成就
    </button>
    <teleport v-if="open && earned.length" to=".bg-app"><div class="bg-modal-mask career-overlay" @click.self="open=false">
      <section class="bg-modal song-info reward-view" role="dialog">
        <header><h2>新成就</h2><button class="bg-icon-btn" @click="open=false" aria-label="关闭成就">×</button></header>
        <div class="earned-list structured-list"><div v-for="item in earned" :key="item.id">
          <strong>{{item.name}}</strong><span>{{item.desc}}</span></div></div>
      </section>
    </div></teleport>`,
};

const BlindResult = {
  props: { groups:Array, playing:String },
  emits: ['listen'],
  template: `
    <div class="blind-result">
      <section v-for="group in groups" :key="group.title">
        <header><h3>{{group.title}}</h3><span v-if="group.time" class="num">{{group.time}}</span></header>
        <div class="blind-cards">
          <component v-for="item in group.items" :is="group.listen ? 'button' : 'div'" :key="item.id"
            :class="['blind-card',item.tone,{playing:group.listen && playing===item.id}]"
            @click="group.listen && $emit('listen',item.id)">
            <img v-if="item.image" :class="{album:item.album}" v-bind="item.image" alt="">
            <div><strong>{{item.label}}</strong><span v-if="item.sub">{{item.sub}}</span></div>
            <b v-if="group.listen">{{playing===item.id?'停止':'回听'}}</b>
          </component>
          <strong v-if="!group.items.length" class="blind-card">未作答</strong>
        </div>
      </section>
    </div>`,
};

const AbilityChart = {
  mixins: [backPanel('selected', -1)],
  props:{ ability:Object, compact:Boolean, coach:Boolean },
  emits:['train'],
  data:()=>({selected:-1, identifying, sources:identifying ? identifyGroups.map(group => group.label) : ['歌曲','Solo','语音','合唱']}),
  computed:{
    axes(){ return this.ability?.dimensions?.length===5 ? this.ability.dimensions :
      ['速度','耐力','力量','根性','智力'].map(label=>({label,value:0,tested:false})); },
    focus(){ return this.axes[this.selected]; },
    solid(){ return this.axes.every(d=>d.tested); },
    sourceMax(){ return Math.max(1,...(this.focus?.parts||[]).map(Number)); },
    explanation(){ if (identifying) return [
      '作答速度占 75%，短时限表现占 25%。','后半程表现占 65%，30 题后半程占 35%。','看答对率，扣除随机猜中的影响。',
      '看答错后的恢复和挑战赛表现。','识别广度占 60%，盲选表现占 40%。'][this.selected];
      return this.coach ? [
      '速度越高，听出答案后交卷越快。',
      '耐力越高，后半程的正确率和速度越稳定。',
      '力量越高，越容易辨认该题型的音频。',
      '根性越高，答错后越容易在下一题找回状态。',
      '智力越高，越容易在该题型中选对答案。',
    ][this.selected] : [
      '作答速度占 75%，短试听表现占 25%。',
      '后半程表现占 65%，30 题后半程占 35%。',
      '根据答对率计算，扣除随机猜中的影响。',
      '看连续失误和挑战赛表现，合唱只看连续失误。',
      '识别广度占 60%，盲选表现占 40%。',
    ][this.selected]; },
  },
  methods:{
    point(i,r){
      const a=i*2*Math.PI/5;
      return [100+r*Math.sin(a),100-r*Math.cos(a)];
    },
    dot(i){ return this.point(i,24+68*this.axes[i].value/1500); },
    path(r){return this.axes.map((_,i)=>(r?this.point(i,r):this.dot(i)).join(',')).join(' ');},
    toggle(i){this.selected=this.selected===i?-1:i;},
  },
  template:`
    <div class="star-chart" :class="{compact}">
      <div v-if="!focus" class="star-chart-plot">
        <svg viewBox="0 0 200 184" role="img" aria-label="五维能力">
          <polygon v-for="r in [24,41,58,75,92]" :points="path(r)" fill="none" stroke="currentColor" :stroke-opacity="r===92?.42:.2"/>
          <line v-for="(d,i) in axes" :x1="point(i,24)[0]" :y1="point(i,24)[1]" :x2="point(i,92)[0]" :y2="point(i,92)[1]" stroke="currentColor" stroke-opacity=".26"/>
          <path v-if="solid" :d="'M'+path()+'Z M'+path(24)+'Z'" fill="currentColor" fill-opacity=".26" fill-rule="evenodd"/>
          <g v-for="(d,i) in axes" :key="d.label" :opacity="selected<0 || selected===i ? 1:.56">
            <line :x1="dot(i)[0]" :y1="dot(i)[1]" :x2="dot((i+1)%5)[0]" :y2="dot((i+1)%5)[1]" stroke="currentColor" stroke-width="2.5"
              :stroke-dasharray="d.tested && axes[(i+1)%5].tested ? null : '4 5'"/>
            <circle :cx="dot(i)[0]" :cy="dot(i)[1]" :r="selected===i?6:4" :fill="d.tested?'currentColor':'none'" stroke="currentColor" stroke-width="1.6"/>
          </g>
          <path d="M88 100h3m3-6v12m6-16v20m6-16v12m3-6h3" stroke="currentColor" stroke-width="3" stroke-linecap="round"/>
        </svg>
        <button v-for="(d,i) in compact ? [] : axes" class="axis" :key="d.label" :aria-pressed="selected===i" @click="toggle(i)">
          <span>{{d.label}}</span><b>{{d.tested?d.value:'未测'}}</b>
        </button>
      </div>
      <template v-if="!compact">
        <div v-if="focus" class="axis-breakdown">
          <div class="axis-breakdown-head">
            <div class="axis-breakdown-rank"><img v-if="focus.level" :src="'/media/battle/ranks/'+focus.level.toLowerCase()+'.png'" :alt="focus.level" width="36"><span>{{focus.label}}</span><strong>{{focus.tested?focus.value:'未测'}}</strong></div>
            <button class="axis-breakdown-close" aria-label="返回五维能力" @click="selected=-1"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m11 5-7 7 7 7M4 12h16"/></svg></button>
          </div>
          <p class="axis-breakdown-note">{{explanation}}</p>
          <button v-for="(label,i) in sources" type="button" class="axis-source" :key="label" :disabled="coach" @click="$emit('train',i+1)">
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <g v-if="identifying">
                <path v-if="i===0" d="M2 12Q12-2 22 12Q12 26 2 12Z M8 12a4 4 0 1 0 8 0 4 4 0 0 0-8 0"/>
                <path v-else-if="i===1" d="M3 10a7 7 0 1 0 14 0 7 7 0 0 0-14 0Zm12 5 6 6M7 10h6m-3-3v6"/>
                <path v-else-if="i===2" d="M5 3h14v18H5zM8 8h8M8 12h8M8 16h5"/>
                <path v-else d="M3 4h18v13H11l-5 4v-4H3zM7 9h10M7 13h6"/>
              </g>
              <path v-else-if="i===0" d="M9 17V6l11-3v11M9 10l11-3M9 17a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0m11-3a3.5 3 0 1 1-7 0 3.5 3 0 1 1 7 0"/>
              <path v-else-if="i===1" d="M9 6a3 3 0 0 1 6 0v6a3 3 0 1 1-6 0zM5 11v1a7 7 0 0 0 14 0v-1m-7 8v3m-3 0h6"/>
              <path v-else-if="i===2" d="M2 10v4m5-9v14m5-17v20m5-15v10m5-7v4"/>
              <path v-else d="M4 8a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0M1.5 20a6 6 0 0 1 12 0M15 5a3.5 3.5 0 0 1 0 7m1 2a6 6 0 0 1 6 6"/>
            </svg>
            <span>{{label}}</span>
            <span class="axis-source-bar"><i :style="{width:((focus.parts?.[i]??0)/sourceMax*100)+'%'}"></i></span>
            <b>{{focus.parts?.[i]??0}}</b>
          </button>
          <p v-if="coach && identifying" class="axis-total">四类题型的分数相加为{{focus.label}}值。</p>
          <p v-else-if="coach" class="axis-total">四项相加为{{focus.label}}值。听到自己的语音或演唱时，陪练会在 1 秒内答对。</p>
          <p v-else class="axis-total">五维原始分取平均，四舍五入后换算为综合分。</p>
        </div>
      </template>
    </div>`
};

const Medal = {
  data:()=>({identifying}),
  props:{id:String,lit:Boolean},
  computed:{family(){return /^(room|race|spectator)/.test(this.id)?1:/^(axis|career)/.test(this.id)?2:/^(duet|harmony|chorus)/.test(this.id)?3:0;}},
  template:`<svg class="listen-medal" :class="{lit}" :data-family="family" viewBox="0 0 56 60" aria-hidden="true">
    <path d="M13 34 8 58 21 52 28 60 34 35 M43 34 48 58 35 52 28 60 22 35" fill="currentColor" opacity=".65"/>
    <path d="M28 1 45 7 54 23 49 41 28 51 7 41 2 23 11 7Z" fill="currentColor"/>
    <circle cx="28" cy="26" r="20" fill="#14233c" stroke="white" stroke-opacity=".7"/>
    <g stroke="currentColor" stroke-width="3" fill="none" stroke-linecap="round" stroke-linejoin="round">
      <path v-if="family===2" d="M28 11 42 22 37 37H19L14 22Z M28 17 36 24 33 32H23L20 24Z"/>
      <path v-else-if="family===1" d="M19 38V15Q26 11 31 15T41 15V28Q35 31 30 28T19 28"/>
      <g v-else-if="identifying">
        <path d="M12 26Q28 5 44 26Q28 47 12 26Z"/>
        <circle cx="28" cy="26" r="6"/>
      </g>
      <path v-else-if="family===3" d="M24 32V18L37 14V29M24 23L37 19M24 32a4 3 0 1 1-8 0 4 3 0 1 1 8 0M37 29a4 3 0 1 1-8 0 4 3 0 1 1 8 0"/>
      <path v-else d="M15 24v4m6-10v16m7-21v26m7-20v14m6-9v4"/>
    </g>
  </svg>`
};

const CareerGain = {
  mixins: [backPanel('full')],
  components:{AbilityChart},
  props:{change:Object,ability:Object,icon:Function},
  data:()=>({t:0,full:false}),
  computed:{
    after(){return this.change?.after||this.ability;},
    gain(){return this.change?.after?this.after.points-(this.change.before?.points||0):0;},
    up(){return this.change?.before && this.after?.level!==this.change.before.level;},
    current(){
      const a=this.after;
      if(!a?.level) return null;
      const before=this.change?this.change.before:a;
      const ease=x=>1-(1-Math.max(0,Math.min(1,x)))**3;
      const tween=(start,end,progress)=>Math.round(start+(end-start)*ease(progress));
      const dimensions=a.dimensions.map((d,i)=>{
        const start=before?.dimensions[i]?.value||0;
        return {...d,value:tween(start,d.value,(this.t-i*.075)/.52),delta:d.value-start};
      });
      return {level:this.t<.72 && before?.level?before.level:a.level,dimensions,
        points:tween(before?.points||0,a.points,(this.t-.28)/.65)};
    },
  },
  mounted(){
    if(!this.change?.after || matchMedia('(prefers-reduced-motion: reduce)').matches) { this.t=1;return; }
    const start=performance.now();
    const step=at=>{
      this.t=Math.min(1,(at-start)/1660);
      if(this.t<1) this.frame=requestAnimationFrame(step);
    };
    this.frame=requestAnimationFrame(step);
  },
  beforeUnmount(){cancelAnimationFrame(this.frame);},
  template:`
    <button class="growth" :class="{rising:gain>0,upgraded:up}" type="button" @click="full=true" aria-label="查看个人五维">
      <span class="growth-title"><img v-if="current" :key="current.level" :src="icon(current.level)" :alt="current.level">
        {{up && t>=.72?'评级提升':'综合能力'}}<strong>{{current?.points??'未定级'}}</strong>
        <em v-if="gain>0">+{{gain}}</em>
      </span>
      <span class="growth-bars">
        <span v-for="(name,i) in ['速度','耐力','力量','根性','智力']" :key="name" :class="{raised:current?.dimensions[i].delta}">
          {{name}}<b>{{current?.dimensions[i].tested?current.dimensions[i].value:'未测'}}</b>
          <i><i :style="{width:(current?.dimensions[i].value||0)/15+'%'}"></i></i>
          <em v-if="current?.dimensions[i].delta>0" :style="{'--i':i}">+{{current.dimensions[i].delta}}</em>
        </span>
      </span>
      <span v-if="gain>0" class="growth-burst"><i v-for="j in 24" :style="{'--j':j}"></i></span>
    </button>
    <teleport v-if="full" to=".bg-app"><div class="bg-modal-mask career-overlay" @click.self="full=false">
      <section class="bg-modal ability-detail" role="dialog"><header><h2>综合能力　{{after?.level?after.points:'未定级'}}</h2>
        <button class="bg-icon-btn" @click="full=false" aria-label="关闭">×</button></header>
        <ability-chart :ability="after" @train="full=false"/>
      </section>
    </div></teleport>`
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
  props:{detail:Object, full:Boolean},
  setup(props) {
    const {speechTrack,seekLine}=Vue.inject('voiceTimeline');
    const list=Vue.ref(null);
    const active=Vue.computed(()=>speechTrack.value?.detail.recording===props.detail.recording ? speechTrack.value : null);
    const lines=Vue.computed(()=>{
      const {japanese='',chinese='',cuts=[]}=props.detail;
      let ja=0,zh=0,time=0;
      const rows=[];
      for (let i=0;i<=cuts.length;i+=3) {
        const endJa=cuts[i+1]??japanese.length, endZh=cuts[i+2]??chinese.length;
        rows.push({at:time,ja:gameText(japanese.slice(ja,endJa)),zh:gameText(chinese.slice(zh,endZh))});
        time=cuts[i]/1000;
        ja=endJa;zh=endZh;
      }
      return rows;
    });
    const current=Vue.computed(()=>{
      const time=active.value?.position??props.detail.clipStart??0;
      for (let i=lines.value.length-1;i>=0;i--) if (lines.value[i].at<=time) return i;
      return -1;
    });
    function follow() {
      const box=list.value;
      const row=box?.children[current.value];
      if (props.full && row) box.scrollTop=row.offsetTop-(box.clientHeight-row.offsetHeight)/2;
    }
    Vue.onMounted(follow);
    Vue.watch(current,follow,{flush:'post'});
    return {active,current,lines,list,seekLine};
  },
  template:`<div v-if="full" ref="list" class="voice-script structured-list">
    <button v-for="(line,i) in lines" type="button" :key="line.at" :aria-current="i===current?'true':null" @click="seekLine(detail,line.at)">
      <span lang="ja">{{line.ja}}</span><span>{{line.zh}}</span>
    </button>
  </div>
  <div v-else class="voice-lines" :class="{speaking:active}" :key="current">
    <p lang="ja">{{lines[current]?.ja}}</p><p>{{lines[current]?.zh}}</p>
  </div>`,
};

const IdentifyPicker = {
  props:{type:String, ranking:Boolean},
  emits:['pick'],
  data:()=>({groups:identifyGroups, labels:identifyKinds, last:{}}),
  computed:{
    group() { return this.groups.find(group => group.types.includes(this.type)); },
  },
  watch:{
    type:{immediate:true, handler(value) { if (this.group) this.last[this.group.label] = value; }},
  },
  template:`
    <div class="bg-console-head">
      <div class="bg-hero-switch identify-groups" role="tablist" aria-label="题型分类">
        <button v-if="ranking" type="button" role="tab" :aria-selected="type==='overall'" :class="{active:type==='overall'}" @click="$emit('pick','overall')">综合</button>
        <button v-for="item in groups" :key="item.label" type="button" role="tab" :aria-selected="group===item"
          :class="{active:group===item}" @click="$emit('pick',last[item.label] || item.types[0])">{{item.label}}</button>
      </div>
    </div>
    <div v-if="group" class="bg-source-pills identify-types" role="group" aria-label="识马题型">
      <button v-for="key in group.types" :key="key" type="button" :data-type="key" :aria-pressed="type===key"
        :class="{active:type===key}" @click="$emit('pick',key)">{{labels[key]}}</button>
    </div>`,
};

const IdentifyClue = {
  data:()=>({playing:false, failed:false}),
  watch:{
    'line.voiceUrl'() { this.playing = this.failed = false; },
  },
  methods:{
    async toggleVoice() {
      const audio = this.$refs.voice;
      if (!audio.paused) return audio.pause();
      if (this.failed) audio.load();
      this.failed = false;
      try { await audio.play(); } catch (error) {
        if (audio === this.$refs.voice && error.name !== 'AbortError') this.failed = true;
      }
    },
  },
  beforeUnmount() { this.$refs.voice?.pause(); },
  components: { GamePortrait },
  props: ['question','reveal','outcome','charName','cluePicture','charInfo','compact'],
  computed: {
    clue() { return (this.reveal && this.outcome?.detail) || this.reveal?.detail || this.question?.clue || {}; },
    actual() { return this.outcome || this.reveal; },
    layer() {
      const current = this.question?.questionId === this.actual?.questionId ? this.question : null;
      return this.clue.image && this.cluePicture(current, this.clue.image)?.src;
    },
    answer() { return this.clue.answer || this.reveal?.expected?.[0]?.id; },
    wrong() { return this.actual?.correct === false && !this.actual?.timedOut && this.actual?.answers?.[0]; },
    other() { return this.clue.alternatives?.find(item => item.id === this.wrong); },
    line() { return this.clue.lines?.find(item => item.id === 'line-' + this.clue.correctIndex) || this.clue.lines?.[0]; },
    otherLine() { return this.clue.lines?.find(item => item.id === this.wrong); },
    status() { return this.actual?.timedOut ? '超时' : this.actual?.correct ? '答对了' : this.wrong ? '答错了' : '答案'; },
    facts() {
      const p = this.clue.profile;
      return p ? [p.height && p.height+' cm', p.birth, p.weight].filter(Boolean) : [];
    },
  },
  template: `
    <section class="identify-clue" :class="{'is-review':compact, 'is-solution':reveal}">
      <template v-if="!reveal">
        <img v-if="clue.kind==='layer'" class="identify-layer" v-bind="cluePicture(question)" alt="本题图像">
        <div v-else-if="clue.colors" class="identify-strip"><i v-for="(color,i) in clue.colors" :key="i" :style="{background:color}"></i></div>
        <div v-else-if="clue.target" class="identify-quote">
          <img v-bind="cluePicture(question)" alt=""><strong>{{charName(clue.target)}}</strong>
          <span>{{clue.prompt || '哪一句是她说的？'}}</span>
        </div>
        <div v-else-if="line" class="identify-quote"><strong>{{line.zh}}</strong><span lang="ja">{{line.ja}}</span></div>
        <ol v-else-if="clue.clues" class="identify-facts"><li v-for="fact in clue.clues" :key="fact">{{fact}}</li></ol>
        <div v-else class="identify-quote"><strong v-for="fact in facts" :key="fact">{{fact}}</strong></div>
      </template>
      <template v-else>
        <game-portrait v-if="clue.full" :type="clue.type" :full="clue.full" :layer="layer" :locator="clue.locator" :name="charName(answer)"/>
        <div class="identify-proof">
          <div class="identify-verdict"><span :class="actual?.correct ? 'ok':'bad'">{{status}}</span><strong>{{charName(answer)}}</strong></div>
          <span v-if="clue.outfit" class="identify-look">{{clue.outfit}}</span>
          <div v-if="clue.image || clue.colors" class="identify-proof-images">
            <div v-if="clue.colors" class="identify-strip"><i v-for="(color,i) in clue.colors" :key="i" :style="{background:color}"></i></div>
            <img v-else-if="clue.type!=='silhouette' || other?.asset" :src="layer" alt="出题部位">
            <img v-if="other?.asset" :src="other.asset" :alt="charName(wrong)">
            <div v-else-if="other?.colors" class="identify-strip"><i v-for="(color,i) in other.colors" :key="i" :style="{background:color}"></i></div>
          </div>
          <div v-else-if="line" class="identify-quote">
            <strong>{{line.zh}}</strong><span lang="ja">{{line.ja}}</span>
            <template v-if="line.voiceUrl && !compact">
              <audio ref="voice" :key="line.voiceUrl" preload="none" :src="line.voiceUrl" @playing="playing=true" @pause="playing=false" @error="failed=true"></audio>
              <button type="button" class="bg-chip is-play" @click="toggleVoice">{{failed ? '重试' : playing ? '暂停' : '听原声'}}</button>
            </template>
          </div>
          <ol v-else-if="clue.clues" class="identify-facts">
            <li v-for="(fact,i) in clue.clues" :key="fact" :class="{bad:wrong && clue.evidence?.[wrong]?.[i]===false}">{{fact}}</li>
          </ol>
          <strong v-else-if="facts.length">{{facts.join(' · ')}}</strong>
          <span v-if="wrong && (!compact || !outcome)" class="identify-mistake">你选了{{clue.type==='reverse' ? (otherLine ? charName(otherLine.characterId)+'的台词' : '另一句台词') : charName(wrong)}}
            <template v-if="clue.profiles?.[wrong]"> · {{clue.profiles[wrong].height}} cm · {{clue.profiles[wrong].birth}} · {{clue.profiles[wrong].weight}}</template>
          </span>
          <slot/>
        </div>
      </template>
    </section>`,
};

const BattlePages = {
  props:{rows:Array,cell:Number,current:Number,reset:String,grid:String,position:Number},
  setup(props) {
    const list=Vue.ref(null);
    Vue.onMounted(()=>{ if (props.position) list.value.scrollTop=props.position; });
    Vue.watch(()=>props.reset,()=>{if(list.value) list.value.scrollTop=0;});
    Vue.watch(()=>props.current, i=>list.value?.children[i]?.scrollIntoView({block:'center'}),{flush:'post'});
    return {list};
  },
  template:`<div class="battle-pages">
    <div ref="list" tabindex="0" :class="['battle-page','structured-list',grid]"
      :style="{gridTemplateColumns:cell?'repeat(auto-fill,minmax(min(100%,'+cell+'px),1fr))':'minmax(0,1fr)'}">
      <slot :items="rows"/>
    </div>
  </div>`,
};

export const component = {
  components: { ...gameShell, CharacterPicker, SearchLabel, GamePortrait, IdentifyPicker, IdentifyClue, CareerGain, Medal, BlindResult, AbilityChart, BattleAwards, BattleRelations, BattlePhases, BattlePages, Dialogue },
  setup() {
    const instance = Vue.getCurrentInstance();
    const ctrl = useBattleController(instance?.proxy?.$root);
    Vue.onMounted(() => {
      instance?.proxy?.$nextTick(() => window.dispatchEvent(new CustomEvent('uma-page-rendered')));
    });
    function verdict(row) {
      return row.correct ? '答对' : row.timedOut ? '超时' : '答错';
    }
    const podium = Vue.computed(() => {
      const state = ctrl.roomState.value;
      if (!state || state.status !== 'finished') return [];
      return ctrl.finalists.value.map(lane => {
        const rounds = (state.roundHistory || []).map(r => r.outcomes.find(o => o.id === lane.id));
        const hits = rounds.filter(o => o?.correct);
        const average = hits.length ? (hits.reduce((sum,o) => sum + o.elapsedMs, 0) / hits.length / 1000).toFixed(2) + ' 秒' : '—';
        return { ...lane, rounds, hits:hits.length, average };
      });
    });
    return { ...ctrl, gameText, verdict, podium };
  },
  template: `
<game-shell :theme="theme" @theme="toggleTheme" :active="tab" @visit="tab=$event"
  :tabs="screen==='lobby' ? {solo:'单人',multi:'联机',rank:'排行',achievements:'荣誉展台'} : null"
  :shift="screen==='lobby' ? tabDirection : null" :room="screen==='room'" :style="{ ...player.colors, '--game-height': (screen === 'arena' || screen === 'room') ? viewportHeight : null }" :class="{ 'is-arena': screen === 'arena', 'is-finish': phase === 'finish' || roomFinishIntro }">
  <template #left>
      <a v-if="(device.installed || device.fromPreview) && screen === 'lobby'" class="bg-ghost-btn hall-return" :href="device.hallPath" aria-label="游戏大厅">
        <i class="hall-symbol" aria-hidden="true"></i><span>大厅</span>
      </a>
      <a v-else-if="screen === 'lobby'" class="bg-ghost-btn" href="/zh-Hans/" aria-label="返回赛马娘演出综合站">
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
          {{ screen === 'room' ? ('冲线赛 ' + (roomState?.code || '')) : screen === 'result' ? '答题复盘' : isIdentify ? identifyLabel(activeMode) : (run?.config?.play === 'race' ? '合唱赛' : activeMode === 'song' ? '猜歌曲' : activeMode === 'chara-solo' ? '猜角色 Solo' : '猜角色语音') }}
        </span>
        <span v-if="screen === 'arena' && run?.practice" class="bg-practice-pill">不计时练习</span>
        <span v-if="screen === 'arena' && run?.config?.play === 'race'" class="bg-chorus-tag num">选2人 {{ selectedIds.length }}/2</span>
      </div>
  </template>
  <template #middle>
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
  </template>
  <template #right>
      <div v-if="screen === 'arena' && run" class="bg-hud-scores">
        <div class="bg-stat-box"><span>得分</span><strong class="num">{{ run.score }}</strong></div>
        <div v-if="!run.practice" class="bg-stat-box" :class="{ hot: currentStreak >= 3 }"><span>连对</span><strong class="num">{{ currentStreak }}</strong></div>
      </div>
      <game-account :avatar="userIdentity.avatarUrl" :name="userIdentity.nickname" v-else-if="screen === 'lobby'" @click="player.account ? openSiteLogin(player) : (nicknameError = '', nicknameDraft = userIdentity.nickname || '', nicknamePrompt = true)"/>

      <strong v-if="screen === 'room'" class="network-quality num">{{ network }}</strong>
      <button v-if="phoneWeb && screen === 'lobby'" type="button" class="bg-icon-btn get-app" :aria-label="appleMobile ? '添加到主屏幕' : '下载特雷森游戏大厅 APP'" @click="showInstall=true">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path v-if="appleMobile" d="M12 15V2M7 7l5-5 5 5M7 10H4v11h16V10h-3"/><path v-else d="M12 3v12m-5-5 5 5 5-5M4 16v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/></svg>
      </button>
      <button v-if="screen === 'lobby'" type="button" class="bg-icon-btn" :aria-label="'关于'+gameName" @click="player.credits">
        <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 16v-5m0-3v.2"/></svg>
      </button>
  </template>
  <template #overlay>

  <div v-if="showInstall" class="bg-modal-mask install-mask" @click.self="showInstall=false">
    <section class="install-invite" role="dialog" aria-modal="true" aria-labelledby="install-heading">
      <button class="bg-icon-btn" aria-label="关闭下载公告" @click="showInstall=false">×</button>
      <div class="install-emblem" aria-hidden="true"><i class="hall-symbol"></i></div>
      <div class="install-message">
        <h2 id="install-heading">{{ appleMobile ? '添加到主屏幕' : '特雷森游戏大厅' }}</h2>
        <p>{{ appleMobile ? '在 Safari 打开本页，轻点“共享”，选择“添加到主屏幕”，即可全屏游戏。' : isIdentify ? '全屏识马，横竖屏自由切换。' : '全屏听音，横竖屏自由切换。' }}</p>
        <a v-if="!appleMobile" :href="installURL" download>下载 Android 版</a>
        <button @click="showInstall=false">继续网页版</button>
      </div>
    </section>
  </div>

  <game-confirm v-if="confirmAction" :title="confirmAction==='restart'?'重新开始？':screen==='room'?'离开房间？':'退出本局？'"
    :message="confirmText" :accept="confirmAction==='restart'?'确认重开':'确认退出'" @cancel="confirmAction=''" @accept="confirmLeave"/>
  <div v-if="soloRecovery && !soloNotice" class="bg-modal-mask solo-recovery-mask">
    <section class="bg-modal leave-dialog solo-recovery-dialog" role="dialog" aria-modal="true" aria-labelledby="solo-recovery-title">
      <h2 id="solo-recovery-title">{{soloRecovery.otherDevice?'另一台设备有未完成的对局':'发现未完成的对局'}}</h2>
      <p>{{isIdentify ? identifyLabel(soloRecovery.config.mode) : soloRecovery.config.mode==='song'?'猜歌曲':soloRecovery.config.mode==='chara-solo'?'猜角色 Solo':'猜角色语音'}} · {{soloRecovery.practice?'练习模式':soloRecovery.config.play==='challenge'?'挑战赛':soloRecovery.config.play==='race'?'合唱赛':'常规赛'}}</p>
      <p class="solo-recovery-progress">已作答 {{soloRecovery.played||0}} 题，当前得分 {{soloRecovery.score||0}}</p>
      <p>继续后停留在第 {{soloRecovery.played}} 题的作答结果，点击“下一题”才会继续。</p>
      <p v-if="soloRecovery.otherDevice">在这里继续后，原设备将停止答题。放弃会删除这局进度。</p>
      <p v-if="soloRecovery.question?.issuedAt != null && !soloRecovery.practice">第 {{soloRecovery.played+1}} 题已开始计时，恢复不会重置计时。</p>
      <p v-if="recoveryError" class="bg-modal-error" role="alert">{{recoveryError}}</p>
      <div class="bg-modal-actions">
        <button type="button" class="bg-btn-soft" :disabled="recoveryBusy" @click="discardSolo">放弃本局</button>
        <button type="button" class="bg-btn-primary" :disabled="recoveryBusy" @click="resumeSolo">{{recoveryBusy?'处理中…':soloRecovery.otherDevice?'在此继续':'继续上局'}}</button>
      </div>
      <button v-if="soloRecovery.otherDevice" class="bg-btn-soft recovery-stay" :disabled="recoveryBusy" @click="soloRecovery=null">留在原设备</button>
    </section>
  </div>
  <div v-if="soloNotice" class="bg-modal-mask solo-recovery-mask">
    <section class="bg-modal leave-dialog solo-recovery-dialog" role="alertdialog" aria-modal="true" aria-labelledby="solo-notice-title">
      <h2 id="solo-notice-title">对局状态已更新</h2>
      <p>{{soloNotice}}</p>
      <div class="bg-modal-actions"><button class="bg-btn-primary" @click="soloNotice=''">返回大厅</button></div>
    </section>
  </div>
  <div v-if="reviewDetail" class="bg-modal-mask" @click.self="expandedReviewIndex=null">
    <section class="bg-modal song-info" role="dialog">
      <header><h2>第 {{reviewDetail.round||reviewDetail.index}} 题</h2><button class="bg-icon-btn" aria-label="关闭详情" @click="expandedReviewIndex=null">×</button></header>
      <identify-clue v-if="isIdentify" :reveal="reviewDetail" :clue-picture="cluePicture" :char-name="charName" :char-info="charInfo"/>
      <strong v-else>{{gameText(reviewDetail.expected?.map(r=>r.label).join('、'))}}</strong>
      <p v-if="!isIdentify && reviewDetail.answers">你的答案　{{gameText(reviewDetail.answers.map(id=>songInfo(id)?.title || charName(id)).join('、') || '未作答')}}</p>
      <div class="review-results" v-for="o in reviewDetail.outcomes" :key="o.id">
        <span class="bg-ellipsis">{{gameText(o.name)}}</span><b :class="o.correct?'ok':'bad'">{{verdict(o)}}</b>
        <span>{{(o.elapsedMs/1000).toFixed(2)}}秒</span><b>{{o.deltaMeters.toFixed(2)}} m</b>
      </div>
      <dialogue v-if="reviewDetail.detail?.japanese" :detail="reviewDetail.detail" full/>
      <battle-relations v-if="!isIdentify && reviewDetail.detail" :detail="reviewDetail.detail" @open="openEntity"/>
    </section>
  </div>
  <div v-if="infoDetail" class="bg-modal-mask" @click.self="infoDetail=null">
    <section class="bg-modal song-info" role="dialog" aria-label="本题详情">
      <header><h2>{{ gameText(infoDetail.song_title || (infoDetail.japanese ? '语音台词' : '本题详情')) }}</h2><button class="bg-icon-btn" aria-label="关闭详情" @click="infoDetail=null">×</button></header>
      <dialogue v-if="infoDetail.japanese" :detail="infoDetail" full/>
      <p v-else-if="infoDetail.lyric_snippet">{{gameText(formatLyric(infoDetail.lyric_snippet))}}</p>
      <battle-relations :detail="infoDetail" @open="openEntity"/>
    </section>
  </div>
  <button class="bg-chip resume-seat" v-if="screen==='lobby' && resumable" :disabled="roomBusy" @click="restoreRoomFromUrl(resumable.code,resumable.mediaRelease)">重连房间 {{resumable.code}}</button>

  <div v-if="stageProgress < 100" class="bg-stage-loading" role="status">
    <div class="shoe-loader" :style="{'--fill':stageProgress+'%'}"><i class="beat-symbol" aria-hidden="true"></i></div>
    <strong>{{gameName}}</strong>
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

  </template>
    <div v-if="loading" class="bg-center-state">加载中…</div>

    <game-lobby v-else-if="screen === 'lobby' && tab === 'solo'" :title="isIdentify ? '识马挑战' : '听音挑战'" :has-stage="hasStage" :name="activePetInfo.name">
        <identify-picker v-if="isIdentify" :type="identifyType" @pick="setIdentifyType"/>
        <div v-else class="bg-console-head">
          <div class="bg-hero-switch" role="tablist">
            <button type="button" role="tab" :aria-selected="track === 'chara'" :class="{ active: track === 'chara' }" @click="track = 'chara'; reactLobbyPanel()">猜角色</button>
            <button type="button" role="tab" :aria-selected="track === 'song'" :class="{ active: track === 'song' }" @click="track = 'song'; reactLobbyPanel()">猜歌曲</button>
          </div>
        </div>

        <div v-if="!isIdentify && track === 'chara'" class="bg-source-pills">
          <button type="button" :class="{ active: charaSource === 'chara-solo' }" @click="charaSource = 'chara-solo'; reactLobbyPanel()">听 Solo 音轨</button>
          <button type="button" :class="{ active: charaSource === 'chara-voice' }" @click="charaSource = 'chara-voice'; if (soloCfg.play === 'race') soloCfg.play = 'standard'; reactLobbyPanel()">听角色语音</button>
        </div>

        <div v-else-if="!isIdentify" class="bg-source-pills pool-size"><i></i>{{activePoolCount}} 首歌曲<i></i></div>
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
              <button type="button" :class="{ active: soloCfg.answerMode === 'choice' }" @click="soloCfg.answerMode = 'choice'; reactLobbyPanel()">{{ soloCfg.play === 'race' ? '四选二' : '四选一' }}</button>
              <button type="button" :class="{ active: soloCfg.answerMode === 'blind' }" @click="soloCfg.answerMode = 'blind'; reactLobbyPanel()">盲选</button>
            </div>
          </div>

          <div class="bg-set-row">
            <span class="bg-set-label">{{ isIdentify ? '时限' : '试听' }}</span>
            <div class="bg-seg">
              <button v-for="sec in soloTimeLimits" :key="sec" type="button" :class="{ active: soloCfg.timeLimit === sec, 'is-practice': sec === 0 }" @click="setSoloTimeLimit(sec); reactLobbyPanel()">{{ sec === 0 ? '不计时' : timeLabel(soloCfg,sec) + '秒' }}</button>
            </div>
          </div>
        </div>

        <button type="button" v-if="!isIdentify && bootstrap?.pools?.[activeMode]?.failed" class="bg-btn-primary bg-launch-cta" @click="loadVoiceSummary">重新加载语音题库</button>
        <button v-else type="button" class="bg-btn-primary bg-launch-cta" :disabled="busy || activePoolCount === 0" @click="startSoloGame">
          {{ busy ? '正在入闸…' : bootstrap?.pools?.[activeMode]?.pending ? '准备中…' : activePoolCount === 0 ? '暂无可用题目' : practiceMode ? '开始练习（不计排名）' : player.account ? '出闸开赛' : '出闸开赛（游客不计排行）' }}
        </button>
      <template #stage><div ref="lobbyPetEl" class="bg-pet-canvas"></div></template>
    </game-lobby>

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
          <div v-if="isIdentify" class="identify-chooser">
            <identify-picker :type="identifyType" @pick="setIdentifyType"/>
          </div>
          <div class="bg-seg" v-else>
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
              <button type="button" :class="{active:!roomCreate.listed}" @click="roomCreate.listed=false">{{ device.installed ? '凭码加入' : '私人（凭码加入）' }}</button>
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
            <span class="bg-set-label">{{ isIdentify ? '时限' : '试听' }}</span>
            <div class="bg-seg">
              <button v-for="sec in roomTimeLimits" :key="sec" type="button" :class="{ active: roomCreate.timeLimit === sec }" @click="roomCreate.timeLimit = sec">{{ timeLabel(roomCreate,sec) }}秒</button>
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
              <span class="bg-room-meta num"><template v-if="isIdentify">{{identifyLabel(r.config.mode)}} · </template>{{ r.players }}/{{ r.capacity }}人</span>
              <button type="button" class="bg-btn-primary is-xs" :disabled="roomBusy || !r.open || r.players + r.spectators >= 4 || (r.status !== 'running' && (r.status !== 'waiting' || r.players >= r.capacity))" @click="joinRoomByCode(r.code, r.status === 'running')">{{ r.status === 'running' ? '观战' : '加入' }}</button>
            </div>
          </battle-pages>
        </div>
      </div>
    </section>

    <game-ranking v-else-if="screen==='lobby' && tab==='rank'" ref="rankBox">
      <template #head>
        <div>
          <h2>特雷森排行榜</h2>
        </div>
        <div class="bg-rank-filters">
          <div v-if="isIdentify" class="identify-chooser">
            <identify-picker ranking :type="rankQuery.mode.replace(/^identify-/, '')" @pick="setRankMode($event);loadLeaderboard()"/>
          </div>
          <div v-else class="bg-seg">
            <button type="button" :class="{active:rankQuery.mode==='overall'}" @click="rankQuery.mode='overall';loadLeaderboard()">综合</button>
            <button type="button" :class="{ active: rankQuery.mode === 'chara-solo' }" @click="rankQuery.mode = 'chara-solo'; loadLeaderboard()">Solo</button>
            <button type="button" :class="{ active: rankQuery.mode === 'chara-voice' }" @click="rankQuery.mode = 'chara-voice'; if (rankQuery.play === 'race') rankQuery.play = 'standard'; loadLeaderboard()">语音</button>
            <button type="button" :class="{ active: rankQuery.mode === 'song' }" @click="rankQuery.mode = 'song'; if (rankQuery.play === 'race') rankQuery.play = 'standard'; loadLeaderboard()">歌曲</button>
          </div>
          <button v-if="rankQuery.mode!=='overall'" class="rank-toggle" @click="rankFiltersOpen=!rankFiltersOpen" :aria-expanded="rankFiltersOpen">
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2"><path d="M2 7h5m6 0h9M2 17h10m6 0h4"/><circle cx="10" cy="7" r="3"/><circle cx="15" cy="17" r="3"/></svg>
            {{player.titleOf(rankQuery,true)}}
          </button>
          <div v-if="rankQuery.mode!=='overall'" class="rank-details" :class="{open:rankFiltersOpen}">
          <div class="bg-seg">
            <button type="button" :class="{ active: rankQuery.play === 'standard' }" @click="rankQuery.play = 'standard'; loadLeaderboard()">常规赛</button>
            <button type="button" :class="{ active: rankQuery.play === 'challenge' }" @click="rankQuery.play = 'challenge'; loadLeaderboard()">挑战赛</button>
            <button v-if="rankQuery.mode === 'chara-solo'" type="button" :class="{ active: rankQuery.play === 'race' }" @click="rankQuery.play = 'race'; loadLeaderboard()">合唱赛</button>
          </div>
          <div class="bg-seg">
            <button v-for="s in [10, 5, 2]" :key="s" type="button" :class="{ active: rankQuery.timeLimit === s }" @click="rankQuery.timeLimit = s; loadLeaderboard()">{{ timeLabel(rankQuery,s) }}秒</button>
          </div>
          <div v-if="rankQuery.play !== 'challenge'" class="bg-seg">
            <button v-for="n in [10, 30]" :key="n" type="button" :class="{ active: rankQuery.count === n }" @click="rankQuery.count = n; loadLeaderboard()">{{ n }}题</button>
          </div>
          <div v-else class="bg-seg">
            <button v-for="n in [1, 3]" :key="n" type="button" :class="{ active: rankQuery.lives === n }" @click="rankQuery.lives = n; loadLeaderboard()">{{ n }}命</button>
          </div>
          <div class="bg-seg">
            <button type="button" :class="{ active: rankQuery.answerMode === 'choice' }" @click="rankQuery.answerMode = 'choice'; loadLeaderboard()">{{rankQuery.play==='race'?'四选二':'四选一'}}</button>
            <button type="button" :class="{ active: rankQuery.answerMode === 'blind' }" @click="rankQuery.answerMode = 'blind'; loadLeaderboard()">盲选</button>
          </div>
          </div>
        </div>
      </template>
        <div v-if="rankLoading" class="league-wait" role="status" aria-label="正在加载排行榜"><i class="beat-symbol" aria-hidden="true"></i></div>
        <div v-else-if="rankError" class="bg-empty">{{ rankError }} <button type="button" class="bg-link-btn" @click="loadLeaderboard()">重试</button></div>
        <div v-else-if="!rankRows.length" class="bg-empty">该分组暂无上榜记录</div>
        <template v-else>
          <div class="league" :class="{overall:rankQuery.mode==='overall'}">
            <div class="league-head">
              <span>名次</span><span class="league-name">训练员</span><span class="league-oshiname">本命</span>
              <template v-if="rankQuery.mode==='overall'">
                <span class="league-skills"><span v-for="d in ['速度','耐力','力量','根性','智力']">{{d}}</span></span>
                <span>综合分</span>
              </template>
              <template v-else><span class="league-detail">答对</span><span class="league-score">得分</span><span class="league-detail">耗时</span></template>
              <span>评级</span>
            </div>
            <button v-for="(row,i) in rankRows" :key="i" class="league-row num" :class="{mine:row.mine}" :disabled="!row.card" @click="player.card(row.card)">
              <b :class="'rank-top-'+row.rank">#{{row.rank}}</b>
              <span class="league-person">
                <img v-if="row.portrait" class="league-avatar" :src="row.portrait" loading="lazy" @error="row.portrait=row.portrait===row.fallback?'':row.fallback" alt="">
                <span v-else class="league-avatar" aria-hidden="true"><i class="hall-symbol"></i></span>
                <strong :title="row.nickname">{{gameText(row.nickname)}}</strong>
              </span>
              <span class="league-favorite" :title="row.oshiName" :aria-label="row.oshiName ? '本命马娘 '+row.oshiName : '未设置本命马娘'">
                <span v-if="row.oshiPortrait && row.oshiPortrait!==row.portrait" class="league-stand">
                  <img class="league-oshi" :src="row.oshiPortrait" loading="lazy" @error="row.oshiPortrait=''" alt="">
                </span>
                <span v-if="row.oshiName" class="league-role" :class="{ 'name-only': !row.oshiPortrait || row.oshiPortrait===row.portrait }">{{gameText(row.oshiName)}}</span>
                <span v-else class="league-unset" aria-hidden="true">—</span>
              </span>
              <span v-if="rankQuery.mode==='overall'" class="league-skills">
                <span v-for="d in row.card?.ability?.dimensions" :key="d.label">{{d.tested?d.value:'未测'}}<i :style="{width:d.value/15+'%'}"></i></span>
              </span>
              <span v-else class="league-hits">{{row.correct}}{{rankQuery.play==='challenge'?'题':'/'+row.played}}</span>
              <strong class="league-score">{{row.score}}</strong>
              <span v-if="rankQuery.mode!=='overall'" class="league-time"
                :class="{ 'long-time': row.elapsedMs>=100000, 'extended-time': row.elapsedMs>=1000000 }">{{(row.elapsedMs/1000).toFixed(3)}}<span class="league-unit">秒</span></span>
              <img class="rank-emblem" :src="row.badge" :alt="row.level">
            </button>
          </div>
        </template>
    </game-ranking>

    <section v-else-if="screen === 'lobby' && tab === 'achievements'" class="bg-honor-layout exhibition" :class="{'wall-open':collectionOpen}">
      <nav class="exhibit-nav bg-seg">
        <button :class="{active:!collectionOpen}" @click="collectionOpen=false">个人展台</button>
        <button :class="{active:collectionOpen}" @click="collectionOpen=true">成就收藏</button>
      </nav>
      <div class="bg-honor-stage-card">
        <div v-if="player.account" class="bg-honor-header">
          <div class="bg-honor-rank-wrap">
            <img v-if="highestRankLevel" class="bg-trophy-rank" :key="activeAchievement?.id" :class="{ 'is-lit': activeAchievement?.unlocked }" :src="rankIconFor(highestRankLevel)" :alt="highestRankLevel">
            <div>
              <strong class="bg-honor-name">{{ player.name }}</strong>
              <span class="honor-label">{{highestRankLevel?'综合 '+profile.stats.ability.points:'未定级'}}</span>
            </div>
          </div>
          <div class="bg-honor-counter">
            <span>成就</span>
            <strong class="num">{{ unlockedAchievements.length }} <em>/ {{ achievementList.length }}</em></strong>
          </div>
        </div>

        <div class="bg-honor-header" v-else>
          <h2>特雷森荣誉展台</h2><button class="bg-btn-soft" @click="openSiteLogin">登录</button>
        </div>
        <div class="bg-honor-scene" :class="{ 'is-celebrating': activeAchievement?.unlocked }">
          <ability-chart v-if="player.account" :ability="profile.stats?.ability" @train="trainMode"/>
          <div class="stage-actor">
          <img v-if="!hasStage" :src="player.art(player.oshi)" alt="">
          <div v-else ref="trophyStageEl" class="bg-trophy-canvas" :style="{visibility:trophyReady?'visible':'hidden'}"></div>
          <div v-if="hasStage && !trophyReady" class="model-pending" role="status"><i></i>加载中</div>

        </div>
        </div>
        <div v-if="hasStage" class="show-controls">
          <button @click="player.panel='roster'"><img :src="charInfo(showcaseCharacterId)?.av" alt="">{{gameText(charName(showcaseCharacterId))}}<svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><rect x="2" y="2" width="6" height="6" rx="1"/><rect x="12" y="2" width="6" height="6" rx="1"/><rect x="2" y="12" width="6" height="6" rx="1"/><rect x="12" y="12" width="6" height="6" rx="1"/></svg></button>
          <button v-if="outfits(showcaseCharacterId).length>0" @click="player.panel='outfit'">换装</button>
        </div>
        <div class="collection" v-if="player.account && player.featured.length">
          <button v-for="id in player.featured" :key="id" @click="player.badge=achievementList.find(a=>a.id===id);player.panel='badge'">
            <medal :id="id" :lit="true"/>{{player.badgeName(id)}}
          </button>
        </div>
      </div>

      <div class="bg-panel bg-scroll-panel bg-honor-list-panel">
        <div class="bg-honor-filter-bar">
          <div class="bg-seg">
            <button type="button" :class="{ active: achFilter === 'all' }" aria-label="全部类别" @click="achFilter = 'all'">全部</button>
            <button type="button" :class="{ active: achFilter === 'listening' }" @click="achFilter = 'listening'">{{isIdentify ? '识马成就' : '听音成就'}}</button>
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
              <medal :id="a.id" :lit="a.unlocked"/>
              <div class="bg-ach-top">
                <strong class="bg-ellipsis">{{ a.name }}</strong>
                <span v-if="player.account && !a.unlocked" class="num">{{ a.progress }}/{{ a.target }}</span>
              </div>

              <div v-if="player.account && !a.unlocked" class="bg-ach-bar"><i :style="{ width: Math.min(100, (a.progress / a.target) * 100) + '%' }"></i></div>
            </button>
          </battle-pages>
        </div>
      </div>
    </section>

    <game-board v-else-if="screen === 'arena' && run && displayQuestion" :stage="hasStage"
      :reveal="phase==='reveal'" :correct="lastReveal?.correct" :finish="phase==='finish'" :blind="run.config.answerMode==='blind'">
      <template #progress>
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
      </template>
      <template #finish>
      <div class="bg-finish-stage-wrap" role="status" aria-live="polite">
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
      </template>
      <template #default>
        <div v-if="judgeBurst" class="bg-burst" :class="'g-' + judgeBurst.grade.toLowerCase()">
          <span class="bg-burst-grade">{{ judgeBurst.grade }}</span>
          <span v-if="judgeBurst.streak >= 3" class="bg-burst-combo">{{ judgeBurst.streak }}连击</span>
        </div>
        <template v-if="isIdentify">
          <div v-if="phase==='prepare'" class="identify-prepare">
            <button v-if="needsPlaybackGesture" class="bg-tool-pill" @click="replayQuestionAudio()">重新加载</button>
            <span v-else role="status">题目加载中…</span>
          </div>
          <identify-clue v-else :question="displayQuestion" :reveal="phase==='reveal' ? lastReveal : null" :clue-picture="cluePicture" :char-name="charName" :char-info="charInfo">
            <button type="button" class="bg-btn-primary bg-next-btn" @click="advanceNextSoloRound">{{ run.status === 'finished' ? '冲线' : '下一题' }}</button>
          </identify-clue>
          <template v-if="!run.practice && phase!=='reveal' && phase!=='prepare'">
            <span class="identify-clock num" :class="{bad:isUrgent}">{{clockText(remainingSec)}}</span>
            <div class="bg-deck-progress"><i :class="{urgent:isUrgent}" :style="{width:timeProgressPct+'%'}"></i></div>
          </template>
        </template>
        <template v-else>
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
                <button v-else-if="needsPlaybackGesture" type="button" class="bg-tool-pill" @click="replayQuestionAudio()">{{ retryPictures ? '重新加载' : '播放' }}</button>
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
                    <img v-if="revealSongCover" class="bg-rev-cover" v-bind="picture(revealSongCover)" :alt="lastReveal.expected?.[0]?.label || ''">
                    <div class="bg-rev-main">
                      <div class="bg-rev-top-row">
                        <span class="bg-verdict-pill" :class="lastReveal.correct ? 'ok' : 'bad'">{{ verdict(lastReveal) }}</span>
                        <strong class="bg-rev-title">{{ gameText(lastReveal.expected?.[0]?.label) }}<span class="song-zh">{{gameText(songInfo(lastReveal.expected?.[0]?.id)?.zh)}}</span></strong>
                      </div>
                      <p v-if="lastReveal.detail?.lyric_snippet" class="bg-rev-quote">♪ {{ gameText(formatLyric(lastReveal.detail.lyric_snippet)) }}</p>
                    </div>
                  </div>
                </template>

                <template v-else-if="run.config.mode === 'chara-voice'">
                  <div class="bg-rev-entity-row">
                    <div class="bg-dlg-avatar" :style="{ '--ch-color': revealCharacters[0]?.main || 'var(--turf)' }">
                      <img v-if="revealCharacters[0]?.av" v-bind="picture(revealCharacters[0].av, revealCharacters[0].character_id)" :alt="revealCharacters[0].label">
                    </div>
                    <div class="bg-rev-main">
                      <div class="bg-rev-top-row">
                        <span class="bg-verdict-pill" :class="lastReveal.correct ? 'ok' : 'bad'">{{ verdict(lastReveal) }}</span>
                        <strong class="bg-rev-title">{{ gameText(revealCharacters[0]?.label) }}</strong>
                        <span class="bg-dlg-cat">{{ voiceCatLabel(lastReveal.detail?.category) }}</span>
                      </div>
                      <dialogue v-if="lastReveal.detail" :detail="lastReveal.detail" />
                    </div>
                  </div>
                </template>

                <template v-else>
                  <div class="bg-rev-entity-row">
                    <div class="bg-rev-portraits" :class="{ dual: revealCharacters.length > 1 }">
                      <div v-for="ch in revealCharacters" :key="ch.character_id" class="bg-dlg-avatar" :style="{ '--ch-color': ch.main || 'var(--turf)' }">
                        <img v-if="ch.av" v-bind="picture(ch.av, ch.character_id)" :alt="ch.label">
                      </div>
                    </div>
                    <div class="bg-rev-main">
                      <div class="bg-rev-top-row">
                        <span class="bg-verdict-pill" :class="lastReveal.correct ? 'ok' : 'bad'">{{ verdict(lastReveal) }}</span>
                        <strong class="bg-rev-title">{{ gameText(revealCharacters.map(c => c.label).join(' & ')) }}</strong>
                        <span v-if="lastReveal.detail?.song_title" class="bg-rev-song bg-ellipsis">♪ {{ gameText(lastReveal.detail.song_title) }}</span>
                      </div>
                    </div>
                  </div>
                </template>
              </div>

              <button v-if="lastReveal.detail" class="bg-chip answer-details" @click="infoDetail=lastReveal.detail">详情</button>
              <button v-if="lastReveal.replayTokens?.length" class="bg-chip replay-original" @click="replayRound(roundHistory[roundHistory.length - 1])">重听原题</button>
              <button type="button" class="bg-btn-primary bg-next-btn" @click="advanceNextSoloRound">
                {{ run.status === 'finished' ? '冲线' : '下一题' }}
              </button>
            </div>

            <div v-if="!splitClock && !audioLoading" class="bg-deck-progress">
              <i :class="{ urgent: !run.practice && isUrgent }" :style="{ width: (phase === 'reveal' ? 0 : run.practice ? Math.round(listenProgress * 100) : timeProgressPct) + '%' }"></i>
            </div>
        </template>
      </template>
      <template #stage><div ref="arenaPetEl" class="bg-pet-canvas"></div></template>
      <template #answers>
          <div v-if="phase === 'prepare'" aria-hidden="true"></div>
          <div v-else-if="run.config.answerMode === 'choice'" class="bg-choices">
            <game-choice :index="idx" v-for="(opt, idx) in displayQuestion.options" :key="opt.id"
              :class="[ optionStateClass(opt.id), {aim:idx===choiceCursor,playing:playingCompareId===opt.id}]"
              :style="run.config.mode !== 'song' && charInfo(opt.id)?.main ? { '--opt-accent': charInfo(opt.id).main } : {}"
              :disabled="phase === 'reveal' ? isIdentify : !soloCanAnswer"
              :aria-label="!isIdentify && phase === 'reveal' ? '播放' + opt.label : undefined"
              @pointerdown.left.prevent="$event.isPrimary && choose(opt.id)" @click="!$event.detail && choose(opt.id)">
              <img v-if="!isIdentify && run.config.mode === 'song'" class="bg-choice-cover" v-bind="picture(opt.cover || songInfo(opt.id)?.cover)" :alt="gameText(opt.label)">
              <img v-else-if="!isIdentify || identifyType !== 'reverse'" class="bg-choice-av" v-bind="picture(charInfo(opt.id)?.av, opt.id)" :alt="gameText(opt.label)">
              <div class="bg-choice-text">
                <span class="bg-choice-title">{{ gameText(opt.label) }}<span v-if="isIdentify && opt.ja && opt.ja !== opt.label" lang="ja">{{ opt.ja }}</span></span>
                <span v-if="run.config.mode==='song'" class="song-zh">{{gameText(songInfo(opt.id)?.zh)}}</span>
              </div>
              <span v-if="!isIdentify && phase==='reveal'" class="bg-choice-play" :class="{ playing: playingCompareId === opt.id }" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="18" height="18">
                  <path v-if="playingCompareId === opt.id" d="M4 10v4m4-8v12m4-15v18m4-14v10m4-8v6" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
                  <path v-else d="M4 10v4m4-7v10m4-14v18m4-13v8m4-6v4" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"/>
                </svg>
              </span>
            </game-choice>
          </div>

          <blind-result v-else-if="phase==='reveal' && lastReveal" :groups="blindResult" :playing="playingCompareId" @listen="choose"/>
          <div v-else class="bg-blind">
            <div class="bg-blind-field" :class="{ shake: blindShake, disabled: busy }">
              <span v-for="sid in (isIdentify ? [] : selectedIds)" :key="sid" class="bg-blind-chip" @click="phase !== 'reveal' && toggleOption(sid)">
                <img v-if="charInfo(sid)?.av" v-bind="picture(charInfo(sid).av, sid)" alt="">
                {{ gameText(run.config.mode === 'song' ? (songInfo(sid)?.title || sid) : charName(sid)) }} ×
              </span>
              <input ref="blindInputEl" class="bg-blind-input" v-model="blindQuery"
                :disabled="busy"
                :aria-busy="busy"
                :placeholder="isIdentify && busy ? '提交中…' : isIdentify ? (identifyType==='reverse' ? '搜索台词' : '搜索马娘、拼音或日文') : run.config.mode === 'song' ? '搜索曲名或拼音首字母' : '搜索马娘、拼音或声优'"
                autocomplete="off" autocapitalize="off" spellcheck="false"
                @focus="blindOpen = true" @input="!$event.isComposing && (blindOpen = true)" @keydown="onBlindKeydown">
            </div>
            <div v-if="blindOpen && blindCandidates.length && phase !== 'reveal'" class="bg-blind-menu">
              <button v-for="(c, i) in blindCandidates" :key="c.id" type="button" class="bg-blind-opt"
                :class="{ focused: i === blindCursor }" @mousedown.prevent
                  @pointerdown.left="beginBlindPress($event,c)" @pointermove="moveBlindPress" @pointercancel="cancelBlindPress"
                  @pointerup="finishBlindPress" @click="!$event.detail && pickBlindCandidate(c)">
                <img v-if="c.cover" loading="lazy" class="is-cover" v-bind="picture(c.cover)" alt="">
                <img v-else-if="c.av" loading="lazy" v-bind="picture(c.av, c.id)" alt="">
                <strong :class="identifyType==='reverse' ? 'identify-line' : 'bg-ellipsis'"><search-label :text="gameText(c.label)" :range="c.labelRange"/></strong>
                <span v-if="c.sub" class="bg-ellipsis"><search-label :text="gameText(c.sub)" :range="c.subRange"/></span>
              </button>
            </div>
            <button v-else-if="!busy && !blindQuery" type="button" class="blind-focus" aria-label="输入答案" @click="blindInputEl?.focus()">
              <svg viewBox="0 0 280 88" aria-hidden="true">
                <g v-if="isIdentify">
                  <path d="M56 31V20h14m16 0h14v11m0 26v11H86m-16 0H56V57M180 31V20h14m16 0h14v11m0 26v11h-14m-16 0h-14V57"/>
                  <path d="M62 44q16-21 32 0-16 21-32 0Zm124 0q16-21 32 0-16 21-32 0Z"/>
                  <circle cx="78" cy="44" r="5"/><circle cx="202" cy="44" r="5"/>
                </g>
                <g v-else id="listen-line"><path d="M5 42v4m10-12v20m10-29v38m10-30v22m10-14v6m10-22v38m10-45v52m10-36v20m10-14v8m10-16v24"/></g>
                <use v-if="!isIdentify" href="#listen-line" transform="translate(280 0) scale(-1 1)"/>
                <circle cx="140" cy="44" r="32"/><circle cx="137" cy="41" r="11"/><path d="m145 49 9 9"/>
              </svg>
            </button>
            <strong v-else-if="!busy && !blindCandidates.length" class="blind-none">没有匹配的结果</strong>
          </div>
      </template>
    </game-board>

    <section v-else-if="screen === 'room' && roomState" class="bg-room-shell" :class="{ 'is-grid-room': !roomFinishIntro && (roomState.status !== 'finished' || roomReveal), 'is-gate': roomState.status === 'waiting', 'is-finished-review': roomState.status === 'finished' && !roomFinishIntro && !roomReveal }">
      <template v-if="roomState.status === 'finished' && !roomFinishIntro && !roomReveal">
        <game-results>
            <div class="bg-share-card">
              <div class="bg-share-head room-podium-head">
                <div>
                  <h2>{{ roomState.finishReason === 'not_enough_players' ? '人数不足，本局不计成绩' : roomState.finishReason ? (isIdentify ? '题目加载失败，本局不计成绩' : '音频不可用，本局不计成绩') : player.headline(player.roomMatch()).split('　')[0] }}</h2>
                </div>
                <span class="bg-rule-pill num">{{ roomState.roundHistory?.length || 0 }}题 {{ timeLabel(roomState.config) }}秒{{ roomState.practice ? ' 不计排名' : '' }}</span>
              </div>
              <div v-if="!roomState.finishReason" class="bg-podium-list">
                <div v-for="lane in podium" :key="'fin-'+lane.id" class="bg-podium-row" :class="{ 'is-self': lane.id === roomState.clientId, 'is-winner': lane.place === 1 }">
                  <span class="bg-place-badge num" :class="'p-' + lane.place">{{ lane.tied?'并列':'' }}{{ lane.place }}着</span>
                  <img v-if="roomAvatar(lane.id)" class="bg-podium-av" :src="roomAvatar(lane.id)" alt="">
                  <span v-else class="bg-podium-dot">{{ (lane.name || '选')[0] }}</span>
                  <div class="bg-podium-who">
                    <strong class="bg-ellipsis">{{ gameText(lane.name) }}</strong>
                    <span class="bg-ai-tag">{{lane.isBot?'陪练':lane.id===roomState.clientId?'我':lane.id===roomState.hostId?'房主':'选手'}}</span>
                  </div>
                  <div class="bg-podium-dist num">
                    <strong>{{lane.meters.toFixed(2)}} m</strong>
                    <span v-if="lane.tied">同着</span>
                    <span v-else-if="lane.behindLabel">{{ lane.behindLabel }}</span>
                  </div>
                  <div class="podium-record num">
                    <span>答对 <b>{{lane.hits}} / {{lane.rounds.length}}</b></span>
                    <span>答对均耗时 <b>{{lane.average}}</b></span>
                    <div class="podium-steps" aria-hidden="true">
                      <i v-for="(row,i) in lane.rounds" :key="i" :class="{hit:row?.correct}" :title="'第'+(i+1)+'题 '+(row?verdict(row):'未作答')"></i>
                    </div>
                  </div>
                </div>
              </div>
            </div>
            <battle-awards :ids="roomState.awards" :list="achievementList"/>
            <div class="bg-result-actions room-end-actions">
              <button v-if="!roomState.finishReason && roomState.clientId===roomState.hostId" class="bg-btn-primary" @click="sendRoomAction('rematch')">原房再战</button>
              <button v-if="!roomState.finishReason" class="bg-btn-soft" @click="player.share('match',player.roomMatch())">分享</button>
              <button type="button" class="bg-btn-soft" @click="sendRoomAction('leave')">返回大厅</button>
            </div>
          <template #review>
              <div class="bg-review-head">
                <h3>答题复盘</h3>
                <span class="num">{{ roomState.roundHistory?.length || 0 }} 题</span>
              </div>
              <div class="bg-scroll-body">
                <battle-pages :rows="roomState.roundHistory" :tall="84" grid="bg-review-list" v-slot="{items}">
                  <div v-for="round in items" :key="'room-rv-'+round.round"
                    class="bg-review-row bg-room-rv-row"
                    :class="{ expanded: expandedReviewIndex === ('r-' + round.round) }"
                    @click="toggleReviewRow('r-' + round.round)">
                    <div class="bg-rv-top-line">
                      <span class="bg-rv-no num">#{{ round.round }}</span>
                      <img v-if="round.detail?.cover_preview || round.detail?.cover || charInfo(round.expected?.[0]?.id)?.av" class="bg-rv-av" :class="{album:roomState.config.mode==='song'}" v-bind="picture(round.detail?.cover_preview || round.detail?.cover || charInfo(round.expected[0].id).av, roomState.config.mode==='song' ? null : round.expected[0].id)" alt="">
                      <div class="bg-rv-info">
                        <div class="bg-rv-title bg-ellipsis">{{ gameText((round.expected || []).map(e => e.label).join(' & ')) }}<span v-if="roomState.config.mode==='song'" class="song-zh">{{gameText(songInfo(round.expected?.[0]?.id)?.zh)}}</span></div>
                      </div>
                      <template v-for="outcome in round.outcomes.filter(o=>o.id===roomState.clientId)" :key="outcome.id">
                        <span class="room-review-time num">{{outcome.rejection || outcome.timedOut ? '—' : (outcome.elapsedMs/1000).toFixed(2)+' 秒'}}</span>
                        <span class="bg-verdict-pill" :class="outcome.correct?'ok':'bad'">{{verdict(outcome)}}</span>
                      </template>
                      <button v-if="!isIdentify" class="bg-chip is-play" @click.stop="replayRoom(round.round)">{{playingCompareId==='room-'+round.round?'播放中':'重听'}}</button>
                    </div>
                  </div>
                </battle-pages>
              </div>
          </template>
        </game-results>
      </template>

      <div v-else-if="roomFinishIntro" class="bg-finish-stage-wrap">
        <div class="bg-finish-speedlines"></div>
        <div class="bg-finish-banner"><strong>GOAL IN!</strong></div>
        <div class="bg-finish-lanes" :style="{'--seats': finalists.length}">
          <b v-for="p in finalists" :key="p.id" :class="{ winner: p.place === 1 }">
            <span class="bg-ellipsis">{{ p.name }}</span>
            <small>{{ p.tied ? '同着' : p.behindLabel || '第 1 名' }}</small>
          </b>
        </div>
        <aside class="bg-finish-canvas-seat"><div ref="arenaPetEl" class="bg-pet-canvas"></div></aside>
        <div class="bg-finish-actions"><button class="bg-btn-primary" @click="skipRoomFinish">跳过冲线</button></div>
      </div>
      <template v-else>
        <div class="bg-panel bg-room-top" :class="{ 'has-lineup': roomHasModels }">
          <div class="bg-room-meta-row">
            <span class="bg-gate-pill num">{{ roomState.status === 'waiting' ? '等待出闸 ' + roomState.players + '/' + roomState.capacity : ('第' + (roomReveal?.round || roomState.round) + '/' + roomState.roundCount + '题') }}</span>
            <span class="bg-rule-pill">{{ isIdentify ? identifyLabel(roomState.config.mode) : roomState.config.mode === 'song' ? '猜歌曲' : roomState.config.mode === 'chara-solo' ? 'Solo' : '语音' }} {{ roomState.config.answerMode === 'blind' ? '盲选' : '四选一' }}<span class="room-rule-extra"> {{ timeLabel(roomState.config) }}秒{{ roomState.practice ? ' 不计排名' : '' }}</span></span>
            <span v-if="roomLive && roomState.phase === 'playing'" class="bg-room-clock num">{{ splitClock ? (splitClock.listening ? '听音 ' : '作答 ') : '' }}{{ clockText(splitClock?.seconds ?? roomRemainingSec) }}s</span>
            <strong v-if="roomState.phase === 'preparing' && roomState.reconnectUntil">等待选手重连</strong>
            <strong v-else-if="roomReveal" class="bg-room-verdict">本题揭晓</strong>
            <strong v-else-if="!roomLive && roomState.status === 'running'">正在入闸…</strong>
            <div v-if="roomState.status==='waiting'||isRoomSpectator" class="bg-room-btns">
              <button type="button" class="bg-btn-soft is-xs" @click="copyRoomInvite">复制房间号</button>
              <button type="button" class="bg-btn-soft is-xs" @click="player.share('invite',roomState)">分享</button>
              <button v-if="!isIdentify && isRoomSpectator" type="button" class="bg-btn-soft is-xs" @click="spectatorMuted = !spectatorMuted">{{ spectatorMuted ? '取消静音' : '观战静音' }}</button>
            </div>
          </div>

          <div v-if="roomHasModels" class="room-lineup" :style="{ '--seats': roomSeats.length }">
            <div class="bg-pet-canvas" ref="arenaPetEl"></div>
          </div>
          <div v-if="roomState.status === 'waiting'" class="lineup-cards" :data-count="roomSeats.length" :style="{'--seats':roomSeats.length}">
            <div v-for="lane in roomSeats" :key="lane.id" class="lane-entry" :data-seat="lane.seat" :class="{mine:lane.id===roomState.clientId}">
              <button type="button" class="lane-profile" @click="seatDetail=lane.id" :disabled="!lane.ability" :title="gameText(lane.name)">
                <span class="lane-face">
                  <img v-if="roomAvatar(lane.id)" :src="roomAvatar(lane.id)" alt="">
                  <b>{{lane.seat+1}}</b>
                </span>
                <span class="lane-name">{{gameText(lane.name)}}</span>
                <span class="lane-role">{{lane.id===roomState.clientId?'我　':''}}{{lane.offline?'离线':lane.isBot?'陪练':lane.id===roomState.hostId?'房主':lane.ready?'已就绪':'等待准备'}}</span>
                <ability-chart compact :ability="lane.ability"/>
                <strong v-if="lane.ability"><img :src="rankIconFor(lane.ability.level)" :alt="lane.ability.level">{{lane.ability.points}}</strong>
                <strong v-else class="lane-unrated">{{lane.guest?'游客':'未定级'}}</strong>
              </button>
              <button v-if="lane.isBot && canRemoveBot" type="button" class="bg-btn-soft is-xs" :disabled="botActionPending" @click="removeBot">移出</button>
              <teleport v-if="seatDetail===lane.id && lane.ability" to=".bg-app"><div class="bg-modal-mask career-overlay" @click.self="seatDetail=null">
                <section class="bg-modal ability-detail" role="dialog"><header><h2>{{gameText(lane.name)}}</h2>
                  <button class="bg-icon-btn" @click="seatDetail=null" aria-label="关闭">×</button></header>
                  <ability-chart :ability="lane.ability" :coach="lane.isBot" @train="seatDetail=null"/>
                </section>
              </div></teleport>
            </div>
            <button v-if="canAddBot" type="button" class="bg-seat-card is-invite" :disabled="botActionPending" @click="addBot">
              <span class="bg-seat-plus" aria-hidden="true">+</span>
              <div class="bg-seat-info">
                <strong>{{ botActionPending ? '正在邀请…' : '邀请陪练' }}</strong>
              </div>
            </button>
          </div>

          <template v-else>
            <div class="race-summary">
              <identify-clue v-if="isIdentify && (roomReveal || roomLive)" :question="roomReveal ? roomState.revealedQuestion : roomState.question || roomState.submittedQuestion" :reveal="roomReveal" :outcome="roomState.lastResult" :clue-picture="cluePicture" :char-name="charName" :char-info="charInfo" :compact="true"/>
              <div v-else-if="roomReveal" class="race-answer">
                <img v-if="roomAnswerArt" v-bind="picture(roomAnswerArt, roomState.config.mode==='song' ? null : roomReveal.expected[0].id)" alt="" :class="{album:roomState.config.mode==='song'}">
                <div>
                  <strong>{{ gameText(roomReveal.expected.map(item=>item.label).join('、')) }}</strong>
                  <span v-if="roomState.config.mode==='song'">{{gameText(songInfo(roomReveal.expected[0]?.id)?.zh)}}</span>
                  <span v-else-if="roomReveal.detail?.song_title">{{gameText(roomReveal.detail.song_title)}}</span>
                </div>
                <button class="bg-chip" @click="infoDetail=roomReveal.detail">详情</button>
              </div>
              <battle-phases v-else-if="roomLive && splitClock" :clock="splitClock"/>
              <canvas v-else-if="roomLive" ref="vizCanvasEl" class="bg-viz-canvas bg-room-spectrum"></canvas>
              <div class="race-countdown"><i :style="{width:(roomReveal?100:roomLive?roomRemainingSec/roomState.answerLimitSec*100:0)+'%'}"></i></div>
            </div>
            <div class="race-board" :class="{'has-verdict':!!roomReveal}">
              <div class="race-row num" v-for="lane in raceRows" :key="lane.id" :data-seat="lane.seat"
                :class="{mine:lane.id===roomState.clientId,'has-result':!!lane.result,submitted:lane.order && !lane.result}">
                <div class="race-who">
                  <b>{{lane.seat+1}}</b><img v-if="roomAvatar(lane.id)" :src="roomAvatar(lane.id)" alt="">
                  <strong class="bg-ellipsis">{{gameText(lane.name)}}</strong><em v-if="lane.id===roomState.clientId">我</em>
                </div>
                <b class="race-status" :class="lane.result ? lane.result.correct ? 'ok' : 'bad' : ''">{{lane.state}}</b>
                <span class="race-time">{{lane.result ? lane.result.timedOut || lane.result.rejection ? '未作答' : (lane.result.elapsedMs/1000).toFixed(2)+'秒' : lane.place+'着'}}</span>
                <span class="race-distance">
                  <b v-if="lane.result" :class="{gain:lane.result.correct}">{{lane.result.correct?'+'+lane.deltaMeters.toFixed(2):'0'}} m</b>
                  <b v-else>{{lane.meters.toFixed(2)}} m</b>
                </span>
                <div class="bg-turf-track" role="meter" :aria-label="lane.name" :aria-valuenow="lane.meters" :aria-valuemax="roomState.goalMeters">
                  <i class="bg-turf-bar" :style="{width:lane.percent+'%'}"></i>
                </div>
              </div>
            </div>
          </template>
        </div>

        <div class="bg-room-action" :class="{'is-answered':roomConfirmed && roomLive}">
          <button v-if="roomNeedsGesture && (!isRoomSpectator || !spectatorMuted)" type="button" class="bg-btn-primary" @click="resumeRoomAudio">{{ isIdentify ? '重新加载' : '恢复声音，继续本轮' }}</button>
          <div v-if="roomLive && roomConfirmed && !isRoomSpectator && !roomState.submittedOptions?.length" key="waiting-for-players" class="bg-room-wait">
            <strong>已提交</strong>
            <span class="num">{{ roomState.lanes.filter(l => l.role === 'player' && l.answered).length }} / {{ roomState.players }}</span>
          </div>
          <div v-if="roomState.status === 'waiting'" class="bg-room-wait">
            <button v-if="roomState.hostId !== roomState.clientId && !isRoomSpectator" type="button" class="bg-btn-primary" @click="sendRoomAction('ready', { ready: !roomReady })">{{ roomReady ? '取消准备' : '准备就绪' }}</button>
            <button v-if="roomState.hostId === roomState.clientId" type="button" class="bg-btn-primary" :disabled="!canStartRoom" @click="sendRoomAction('start')">出闸开跑</button>
          </div>

          <blind-result v-else-if="!isRoomSpectator && roomReveal && roomState.config.answerMode==='blind'" :groups="blindResult" :playing="playingCompareId" @listen="choose"/>
          <div v-else-if="!isRoomSpectator && (roomReveal?.options?.length || roomState.status === 'running' && roomLive && roomState.phase === 'playing' && (roomState.question||roomState.submittedOptions?.length))" class="bg-answer-deck">
            <div v-if="roomState.config.answerMode === 'choice'" class="bg-choices">
              <game-choice :index="idx" v-for="(opt, idx) in (roomReveal?.options || roomState.question?.options || roomState.submittedOptions)" :key="opt.id"
                :class="[{aim:idx===choiceCursor,playing:playingCompareId===opt.id,
                  'held-choice':roomLive && roomState.submittedOptions && opt.id===roomState.submittedId,
                  'is-correct':roomReveal?.expected.some(a=>a.id===opt.id),
                  'is-wrong':roomReveal && !roomState.lastResult?.correct && roomState.lastResult?.answers?.includes(opt.id)}]"
                :style="roomState.config.mode !== 'song' && charInfo(opt.id)?.main ? { '--opt-accent': charInfo(opt.id).main } : {}"
                :disabled="roomReveal ? isIdentify : !roomCanAnswer" @pointerdown.left.prevent="$event.isPrimary && choose(opt.id)" @click="!$event.detail && choose(opt.id)">
                <img v-if="!isIdentify && roomState.config.mode === 'song'" class="bg-choice-cover" v-bind="picture(opt.cover || songInfo(opt.id)?.cover)" alt="">
                <img v-else-if="!isIdentify || identifyType !== 'reverse'" class="bg-choice-av" v-bind="picture(charInfo(opt.id)?.av, opt.id)" alt="">
                <div class="bg-choice-text"><span class="bg-choice-title">{{ gameText(opt.label) }}<span v-if="isIdentify && opt.ja && opt.ja !== opt.label" lang="ja">{{ opt.ja }}</span></span>
                  <span v-if="roomState.config.mode==='song'" class="song-zh">{{gameText(songInfo(opt.id)?.zh)}}</span>
                </div>
              </game-choice>
            </div>
            <div v-else class="bg-blind">
              <div class="bg-blind-field" :class="{ disabled: roomSubmitted }">
                <input class="bg-blind-input" v-model="blindQuery" :disabled="roomSubmitted || !roomRemainingSec || (isIdentify && !roomCanAnswer)"
                  :placeholder="roomConfirmed ? '已提交' : roomSubmitted ? '提交中…' : identifyType==='reverse' ? '搜索台词' : '输入拼音/中文/日文，回车提交'"
                  autocomplete="off" autocapitalize="off" spellcheck="false"
                  @focus="blindOpen = true" @input="!$event.isComposing && (blindOpen = true)" @keydown="onBlindKeydown">
              </div>
              <div v-if="blindOpen && blindCandidates.length && !roomSubmitted" class="bg-blind-menu">
                <button v-for="(c, i) in blindCandidates" :key="c.id" type="button" class="bg-blind-opt"
                  :class="{ focused: i === blindCursor }" @mousedown.prevent
                  @pointerdown.left="beginBlindPress($event,c)" @pointermove="moveBlindPress" @pointercancel="cancelBlindPress"
                  @pointerup="finishBlindPress" @click="!$event.detail && pickBlindCandidate(c)">
                  <img v-if="c.cover" loading="lazy" class="is-cover" v-bind="picture(c.cover)" alt="">
                  <img v-else-if="c.av" loading="lazy" v-bind="picture(c.av, c.id)" alt="">
                  <strong :class="identifyType==='reverse' ? 'identify-line' : 'bg-ellipsis'"><search-label :text="gameText(c.label)" :range="c.labelRange"/></strong>
                  <span v-if="c.sub" class="bg-ellipsis"><search-label :text="gameText(c.sub)" :range="c.subRange"/></span>
                </button>
              </div>
            </div>
          </div>
        </div>
      </template>
    </section>

    <game-results v-else-if="screen === 'result' && resultSummary" class="bg-solo-result">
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

          <teleport v-if="showFormula && !run.practice" to=".bg-app"><div class="bg-modal-mask career-overlay" @click.self="showFormula=false">
            <section class="bg-modal song-info" role="dialog">
              <header><h2>本局评级</h2><button type="button" class="bg-icon-btn" aria-label="关闭评级" @click="showFormula=false">×</button></header>
              <strong>{{resultSummary.rated.nextGoal || '已达到最高评级 UE'}}</strong>
            </section>
          </div></teleport>

          <div class="bg-share-metrics">
            <div class="bg-big-score num">{{run.config.play==='challenge' ? resultSummary.correct+' 题' : resultSummary.correct+'/'+resultSummary.played}}</div>
            <div class="bg-mini-stats">
              <div v-if="!run.practice"><span>总分</span><strong class="num">{{ resultSummary.score }}</strong></div>
              <div><span>答对均耗时</span><strong class="num">{{ resultSummary.averageMs ? (resultSummary.averageMs / 1000).toFixed(2) + '秒' : '--' }}</strong></div>
              <div v-if="!run.practice"><span>最高连击</span><strong class="num">{{ resultSummary.bestStreak }}</strong></div>
            </div>
          </div>

          <p v-if="run.personalBest || run.firstResult || run.improvedRating" class="record-flag">
            {{run.firstResult?'首次计榜':run.personalBest?'刷新个人最佳':'评级提升'}}

          </p>
          <battle-awards :list="achievementList" :ids="run.awards"/>
          <p v-if="!run.practice && !run.ranked" class="bg-practice-note">{{ run.reason }}，本局未计入排行</p>

        </div>
        <career-gain :key="run.runId" :change="run.careerChange" :ability="profile.stats?.ability" :icon="rankIconFor"/>
        <div class="bg-result-actions">
          <div v-if="finishError" class="bg-empty">{{ finishError }} <button type="button" class="bg-link-btn" @click="finalizeSoloRun">重试结算</button></div>
          <button type="button" class="bg-btn-primary" :disabled="busy || !!finishError" @click="startSoloGame">{{ busy ? '正在入闸…' : '再来一局' }}</button>
          <div class="bg-result-sub-btns">
            <button type="button" class="bg-btn-soft" @click="player.share('match',resultSummary)">分享</button>
            <button type="button" class="bg-btn-soft" :disabled="!!finishError" @click="exitSoloGame(false)">返回大厅</button>
          </div>
        </div>
        <teleport v-if="chartOpen" to=".bg-app"><div class="bg-modal-mask career-overlay" @click.self="chartOpen=false">
        <div class="bg-modal bg-chart-panel song-info" role="dialog">
          <header><h2>逐题耗时（秒）</h2><button class="bg-icon-btn" aria-label="关闭耗时" @click="chartOpen=false">×</button></header>
          <nav class="chart-jump">
            <button v-if="chartPage" class="bg-chip" @click="chartPage=null">全局</button>
            <button class="bg-chip" @click="locateRound(chart.slow)">最慢 #{{chart.slow}}</button>
            <button v-if="chart.start" class="bg-chip" @click="locateRound(chart.start)">最长连对 #{{chart.start}}–{{chart.start+chart.longest-1}}</button>
          </nav>
          <div class="bg-chart-bars">
            <div v-for="row in chart.rows" @click="row.end ? chartPage=row : locateRound(row.index)" :key="'t-'+row.index" class="bg-chart-col" :class="row.correct ? 'ok' : 'bad'">
              <span class="bg-chart-val num">{{ (row.elapsedMs / 1000).toFixed(1) }}</span>
              <div class="bg-chart-track"><i :style="{ height: Math.max(12, Math.min(100, ((row.elapsedMs / 1000) / Math.max(1, resultSummary.maxSec)) * 100)) + '%' }"></i></div>
              <span class="bg-chart-idx num">{{ row.end ? row.index+'–'+row.end : row.index }}</span>
            </div>
          </div>
        </div>
        </div></teleport>
      <template #review>
          <div class="bg-review-head">
            <h3>答题复盘</h3>
            <button class="bg-chip" @click="chartOpen=true">逐题耗时</button><span class="num">{{ roundHistory.length }} 题</span>
          </div>
          <div class="bg-scroll-body">
            <battle-pages :rows="roundHistory" :tall="84" :current="reviewPage" @select="reviewPage=$event;expandedReviewIndex=null" grid="bg-review-list" v-slot="{items}">
              <div v-for="row in items" :key="'rv-'+row.index" :id="'review-'+row.index"
                class="bg-review-row"
                :class="[row.correct ? 'ok' : 'bad', { expanded: expandedReviewIndex === ('s-' + row.index) }]"
                @click="toggleReviewRow('s-' + row.index)">
                <div class="bg-rv-top-line">
                  <span class="bg-rv-no num">#{{ row.index }}</span>
                  <img v-if="run.config.mode === 'song' && (row.detail?.cover_preview || row.detail?.cover)" class="bg-rv-thumb" v-bind="picture(row.detail.cover_preview || row.detail.cover)" alt="">
                  <img v-else-if="run.config.mode !== 'song' && charInfo(row.expected?.[0]?.id)?.av" class="bg-rv-av" v-bind="picture(charInfo(row.expected[0].id).av, row.expected[0].id)" alt="">
                  <div class="bg-rv-info">
                    <div class="bg-rv-title bg-ellipsis">{{ gameText(row.expected?.map(e => e.label).join(' & ') || (row.rejection === 'audio_required' ? (isIdentify ? '题图未加载' : '未播放音频') : '暂无题目信息')) }}<span v-if="run.config.mode==='song'" class="song-zh">{{gameText(songInfo(row.expected?.[0]?.id)?.zh)}}</span></div>
                  </div>
                  <span class="bg-rv-time num">{{ (row.elapsedMs / 1000).toFixed(1) }}秒</span>
                  <button v-if="!isIdentify && (row.replayTokens?.length || row.detail?.replayToken)" type="button" class="bg-chip is-play"
                    :class="{ playing: playingCompareId === 'review-' + row.index }"
                    @click.stop="replayRound(row)">
                    {{ playingCompareId === 'review-' + row.index ? '播放中' : '重听' }}
                  </button>
                  <span class="bg-verdict-pill" :class="row.correct ? 'ok' : 'bad'">{{ verdict(row) }}</span>
                </div>

              </div>
            </battle-pages>
          </div>
      </template>
    </game-results>
</game-shell>
  `,
};
