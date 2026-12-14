import { BattleAudioEngine } from './audio-engine.js';
import { BattleApiClient } from './api-client.js';
import { distanceFor, careerLevels, careerValue, rateListening } from './rating-and-achievements.js';
import { gameText } from './relations.js';

const titles=['听音挑战','猜歌曲','Solo','语音','合唱赛','盲选','挑战赛','冲线赛','评级','关于'];
const prompts=['听见旋律，认出歌名','哪一首歌？','谁在唱这句？','这是谁的声音？','找出两位演唱者','听音后，输入答案','守住最后一条命','谁先冲线？'];
const { ref,computed,watch,onMounted,onBeforeUnmount }=Vue;

export const BattleGuide = {
  props:{roles:Array,songs:Array,search:Function,mode:String,icon:Function},
  emits:['close','choose'],
  setup(props) {
    const tab=ref(0), preview=ref(0), pick=ref([]), question=ref(null), stage=ref('demo');
    const query=ref(''), wave=ref(null), track=ref(-1), backing=ref(false);
    const streak=ref(0), lives=ref(3), allowance=ref(3), hits=ref(0), race=ref([]), rating=ref(500);
    const solo=ref(false), score=ref(9), length=ref(10), seconds=ref(3);
    const api=new BattleApiClient(), engine=new BattleAudioEngine();
    const mode=computed(()=>tab.value===5?props.mode:[2,4].includes(tab.value)?'chara-solo':tab.value===3?'chara-voice':'song');
    const demo=computed(()=>stage.value==='demo');
    const answers=computed(()=>question.value?.expected.map(x=>x.id)||[]);
    const visible=computed(()=>question.value?.examples || (mode.value==='song'?props.songs:props.roles).slice(0,4));
    const done=computed(()=>stage.value==='revealed');
    const correct=computed(()=>done.value && answers.value.every(id=>pick.value.includes(id)));
    const options=computed(()=>tab.value===5 && !demo.value ?
      done.value ? [...new Map([...question.value.expected,...pick.value.map(id=>chosen.value)].map(x=>[x.id,x])).values()] :
      props.search(query.value,mode.value):visible.value);
    const chosen=ref(null);
    const role=id=>props.roles.find(x=>x.id===id);
    const photo=o=>o.cover||o.av||role(o.id)?.av||props.songs.find(x=>x.id===o.id)?.cover;
    const label=o=>gameText(o.label||o.title||o.zh||o.ja||o.id);
    const tier=computed(()=>solo.value?rateListening({correct:score.value,played:length.value,correctElapsedMs:score.value*seconds.value*1000}).level:
      careerLevels.findLast(x=>x.threshold<=rating.value).level);
    const scale=computed(()=>careerValue(rating.value,'evaluation'));
    const sample=computed(()=>demo.value && preview.value>=2?[1,3].slice(0,tab.value===4?2:1):[]);
    let audioStart=0, offsetSec=0, duration=5, sequence=0, frame, abort, auto, began, timers=[],audioTurn=0;
    function stop() {
      sequence++;audioTurn++;abort?.abort();engine.stop();cancelAnimationFrame(frame);
      clearInterval(auto);timers.forEach(clearTimeout);timers=[];
    }
    function reset(){
      stop();preview.value=0;pick.value=[];query.value='';question.value=null;chosen.value=null;
      track.value=-1;stage.value='demo';streak.value=0;hits.value=0;lives.value=allowance.value;
      race.value=[];backing.value=false;
      if (tab.value<8) auto=setInterval(()=>{preview.value=(preview.value+1)%5;},880);
    }
    watch(tab,reset);
    onMounted(reset);
    onBeforeUnmount(()=>{stop();engine.dispose();});
    function draw(){
      const canvas=wave.value;
      if (!canvas) return;
      const ctx=canvas.getContext('2d');
      ctx.clearRect(0,0,canvas.width,canvas.height);
      const voices=engine.playing?.sources?.slice(0,tab.value===4?2:1)||[];
      const bands=voices.length||1;
      for(let j=0;j<bands;j++){
        const data=voices[j]?.buffer?.getChannelData(0)||engine.getWaveformData();
        if(!data.length)continue;
        ctx.fillStyle=j?'#efa75a':getComputedStyle(canvas).color;
        const h=canvas.height/bands;
        for(let i=0;i<100;i++){
          const source=voices[j]?.buffer;
          const offset=Math.floor(source?(offsetSec+duration*i/100)*source.sampleRate:data.length*i/100);
          let peak=0;
          for(let k=0;k<80;k++){
            const n=data[offset+k]||0;
            peak=Math.max(peak,voices[j]?Math.abs(n):Math.abs(n-128)/128);
          }
          const height=Math.max(3,Math.min(.88,peak*3)*h);
          ctx.fillRect(i*6+1,h*(j+.5)-height/2,4,height);
        }
      }
      const x=Math.min(600,(performance.now()-audioStart)*.6/duration);
      ctx.fillStyle=getComputedStyle(canvas).color;
      ctx.fillRect(x,0,3,canvas.height);
      if(!voices.length || x<600)frame=requestAnimationFrame(draw);
    }
    async function sound(clip,part=-1,first=false) {
      const key=++audioTurn;
      engine.stop();cancelAnimationFrame(frame);
      const url=token=>api.audioUrl(token,{release:question.value.mediaRelease,playToEnd:clip.playToEnd});
      const tracks=part<0?clip.audioTokens:[clip.audioTokens[part]];
      engine.setOkeVolume(backing.value ? .65 : 0);
      const playing=await engine.play({tracks:tracks.map(url),oke:clip.okeToken?url(clip.okeToken):undefined,
        seconds:5,segment:'window',playToEnd:clip.playToEnd,startSec:clip.startSec||0,
        onEnded:()=>{if(key===audioTurn)cancelAnimationFrame(frame);}});
      if(!playing || key!==audioTurn)return;
      track.value=part;
      audioStart=performance.now();
      offsetSec=playing.offset||0;duration=playing.duration||5;
      if(first) began=audioStart;
      if(first){
        stage.value='answer';
        if(tab.value===7){
          race.value=[null,null,null,null];
          [1250,2720,4350].forEach((ms,i)=>timers.push(setTimeout(()=>race.value[i+1]=ms,ms)));
        }
      }
      await Vue.nextTick();
      draw();
    }
    async function start(part=-1){
      stop();
      const ticket=sequence;
      if(!lives.value){streak.value=0;hits.value=0;lives.value=allowance.value;}
      question.value=null;stage.value='loading';query.value='';pick.value=[];chosen.value=null;
      abort=new AbortController();
      try{
        await engine.resume();
        if(ticket!==sequence)return;
        const q=await api.request('lesson',{body:{mode:mode.value,duo:tab.value===4},signal:abort.signal});
        if(ticket!==sequence)return;
        question.value=q;
        await sound(q.clip,part,true);
      }catch {if(ticket===sequence)stage.value='error';}
    }
    function listen(clip,part=-1) {
      if (demo.value) return start();
      const ticket=sequence;
      sound(clip,part).catch(()=>{if(ticket===sequence)stage.value='error';});
    }
    function choose(o){
      if(demo.value)return start();
      if(done.value) return listen(o.reference||question.value.clip);
      if(stage.value!=='answer')return;
      if(pick.value.includes(o.id)){pick.value=pick.value.filter(id=>id!==o.id);return;}
      pick.value.push(o.id);
      if(pick.value.length<answers.value.length)return;
      const elapsed=performance.now()-began;
      chosen.value=o;stage.value='revealed';audioTurn++;engine.stop();
      streak.value=correct.value?streak.value+1:0;cancelAnimationFrame(frame);
      if(tab.value===6){if(correct.value)hits.value++;else lives.value--;}
      if(tab.value===7){timers.forEach(clearTimeout);race.value=[elapsed,1250,2720,4350];}
    }
    const racers=computed(()=>['你','二号','三号','四号'].map((name,i)=>{
      const ms=demo.value?[1800,1250,2720,4350][i]:race.value[i];
      const finish=done.value||demo.value && preview.value>=3;
      const distance=finish?distanceFor(i===0?(demo.value||correct.value):i!==2,ms,5,i===0?streak.value:1):0;
      const order=ms?1+(demo.value?[1800,1250,2720,4350]:race.value).filter(x=>x && x<ms).length:0;
      return {name,order:demo.value&&preview.value<2?0:order,distance,finish};
    }));
    const switchLives=n=>{allowance.value=n;reset();};
    function toggleBacking(){backing.value=!backing.value;engine.setOkeVolume(backing.value ? .65 : 0);}
    return {tab,streak,titles,prompts,stage,query,wave,track,pick,question,lives,allowance,hits,sample,visible,demo,done,mode,answers,
      rating,tier,scale,solo,score,length,seconds,careerLevels,racers,correct,options,photo,label,backing,toggleBacking,
      switchLives,choose,start,listen,gameText};
  },
  template:`
  <div class="bg-modal-mask guide-mask" @click.self="$emit('close')">
    <section class="listening-studio" role="dialog" aria-label="玩法手册">
      <header><h2>玩法手册</h2><button class="bg-icon-btn" @click="$emit('close')" aria-label="关闭教学">×</button></header>
      <nav><button v-for="(title,i) in titles" :key="title" :aria-pressed="tab===i" @click="tab=i">{{title}}</button></nav>
      <main v-if="tab===9" class="studio-about">
        <img src="/uma_tools/img/battle/mark.svg" alt="">
        <h2>托雷纳听音挑战</h2>
        <a href="mailto:alaemiryoung@163.com">alaemiryoung@163.com</a>
        <a href="mailto:516735955@qq.com">516735955@qq.com</a>
        <strong>感谢溯筌Neazusa给的宝贵建议</strong>
      </main>
      <main v-else-if="tab===8" class="studio-grades">
        <div class="bg-seg"><button :class="{active:!solo}" @click="solo=false">综合评级</button><button :class="{active:solo}" @click="solo=true">单局评级</button></div>
        <div class="grade-track"><button v-for="row in careerLevels" :class="{selected:tier===row.level}" :disabled="solo" @click="rating=row.threshold"><img :src="icon(row.level)" :alt="row.level"></button></div>
        <div class="rating-demo"><img :src="icon(tier)" :alt="tier">
          <div v-if="!solo"><strong>综合 {{scale}}</strong>
            <input type="range" min="0" max="1000" v-model.number="rating" aria-label="综合进度">
            <div class="weights"><span v-for="(name,i) in ['歌曲','Solo','语音','合唱']">{{name}} {{i===3?40:20}}%</span></div>
          </div>
          <div v-else>
            <button class="bg-chip" @click="length=length===10?30:10;score=Math.min(score,length)">{{length}}题</button>
            <label>答对 {{score}}<input type="range" min="0" :max="length" v-model.number="score"></label>
            <label>平均 {{seconds}} 秒<input type="range" min=".5" max="10" step=".1" v-model.number="seconds"></label>
          </div>
        </div>
      </main>
      <main v-else class="sound-lab" :data-topic="tab" :key="'lesson-'+tab">
        <div class="studio-mixer">
          <h3>{{done?(tab===6?'答对 '+hits+' 题':correct?'答对了':'再听一次'):prompts[tab]}}</h3>
          <div v-if="tab===7" class="studio-race">
            <div v-for="runner in racers"><b>{{runner.name}}</b><i :style="{width:runner.finish?runner.distance/2.1+'%':'0%'}"></i><span>{{runner.finish?runner.distance.toFixed(2)+' m':runner.order?'第'+runner.order+'答':'听音中'}}</span></div>
          </div>
          <template v-else>
            <div v-if="tab===6" class="studio-heart"><button v-for="n in [1,3]" :aria-pressed="allowance===n" @click="switchLives(n)">{{n}}命</button><strong>{{'♥'.repeat(lives)||'结束'}}</strong>连中 {{streak}}</div>
            <div class="studio-signal">
              <canvas ref="wave" width="600" height="128" v-show="!demo && question"></canvas>
              <div v-if="demo || !question" class="silent-beat"><i v-for="n in 44" :style="{'--n':n,height:(14+Math.abs(Math.sin(n*.37)*Math.cos(n*.13))*80)+'%'}"></i></div>
            </div>
            <div v-if="tab===4" class="studio-mix">
              <button v-for="(label,i) in ['合听','声部一','声部二']" :aria-pressed="track===i-1" :disabled="stage==='loading'||stage==='error'" @click="demo?start(i-1):listen(question.clip,i-1)">{{label}}</button>
            </div>
            <button v-if="tab===2 && (demo || question?.clip.okeToken)" class="bg-chip" @click="toggleBacking">伴奏 {{backing?'开':'关'}}</button>
            <p v-if="tab===3 && done && question.dialogue">{{gameText(question.dialogue)}}</p>
          </template>
          <div class="studio-play">
            <button class="bg-btn-primary" :disabled="stage==='loading'" @click="stage==='answer'?listen(question.clip):start()">{{stage==='loading'?'准备中':stage==='error'?'重新载入':done?'换一题':demo?'开始试听':'重听'}}</button>
            <button v-if="tab" class="bg-btn-soft" @click="$emit('choose',tab)">进入{{titles[tab]}}</button>
          </div>
        </div>
        <div class="studio-desk" :class="{'text-entry':tab===5}">
          <template v-if="tab===5 && !done">
            <input class="bg-input" placeholder="输入名称、简拼或罗马音" v-model="query" @focus="demo && start()" @keydown.enter="!$event.isComposing && options.length && choose(options[0])">
          </template>
          <div v-if="stage==='loading' || stage==='error'" class="studio-wait">{{stage==='error'?'音频暂不可用':'正在准备音频'}}</div>
          <div v-else-if="!options.length" class="studio-wait">{{query?'没有匹配的结果':'输入名称查找答案'}}</div>
          <div v-else :class="tab===5?'studio-results structured-list':'studio-options'">
            <button v-for="(o,i) in options" :key="o.id" :class="{picked:demo?sample.includes(i):pick.includes(o.id),hit:done&&answers.includes(o.id),miss:done&&pick.includes(o.id)&&!answers.includes(o.id)}" @click="choose(o)">
              <img v-if="photo(o)" :class="{cover:mode==='song'}" :src="photo(o)" alt="">
              <b>{{label(o)}}</b>
            </button>
          </div>
        </div>
      </main>
    </section>
  </div>`,
};
