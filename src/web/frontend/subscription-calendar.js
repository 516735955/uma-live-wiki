import { accountRequest, askAccount } from '/src/web/frontend/account-state.js';

const calendars = { mine:'我的订阅', all:'全部日程', events:'演出与活动', programmes:'官方节目', releases:'专辑发行', birthdays:'角色与声优生日' };
const pad = n => String(n).padStart(2,'0');
const dayInChina = new Intl.DateTimeFormat('sv-SE', { timeZone:'Asia/Shanghai' });
const localPath = url => new URL(url,location.origin).pathname;
const zoneNames = { 'Asia/Tokyo':'日本', 'Asia/Seoul':'韩国', 'Europe/London':'伦敦',
  'America/Los_Angeles':'洛杉矶', 'Asia/Taipei':'台北', 'Asia/Shanghai':'北京' };
const MonthStep = {
  props:{ label:String, forward:Boolean },
  template:`<button type="button" class="cal-step" :aria-label="label">
    <svg viewBox="0 0 20 20" aria-hidden="true"><path :d="forward ? 'm8 5 5 5-5 5' : 'm12 5-5 5 5 5'"/></svg>
  </button>`,
};

export const SubscriptionCalendar = {
  components: { MonthStep },
  props: { view:Object, sync:Object, hasTopics:Boolean },
  emits: ['navigate','manage','copy'],
  setup(props) {
    const { ref,computed,watch,toRefs } = Vue;
    const today = dayInChina.format(new Date());
    const { scope,month,day } = toRefs(props.view);
    if (!scope.value) scope.value = props.hasTopics ? 'mine' : 'all';
    if (!month.value) month.value = today.slice(0,7);
    const rows = ref([]), loading = ref(false), error = ref(''), retry = ref(0);
    const choosing = ref(false), syncOpen = ref(false), saving = ref(false), syncError = ref('');
    const pickYear = ref(0), list = ref(null);
    const isMine = computed(() => scope.value === 'mine');
    const link = computed(() => isMine.value ? props.sync.path : '/calendar/'+scope.value+'.ics');
    const first = computed(() => new Date(month.value+'-01T00:00:00'));
    const monthName = computed(() => first.value.getFullYear()+' 年 '+(first.value.getMonth()+1)+' 月');
    function jump(ym) {
      pickYear.value = 0;
      day.value = '';
      month.value = ym;
    }
    function move(delta) {
      if (pickYear.value) {
        pickYear.value = Math.min(9999,Math.max(1000,pickYear.value+delta));
        return;
      }
      const date = new Date(first.value);
      date.setMonth(date.getMonth()+delta);
      if (date.getFullYear() >= 1000 && date.getFullYear() <= 9999)
        jump(date.getFullYear()+'-'+pad(date.getMonth()+1));
    }
    let touch;
    function swipe(event) {
      const end = event.changedTouches[0];
      if (touch && Math.abs(end.clientX-touch.clientX) > Math.max(48,Math.abs(end.clientY-touch.clientY)*2))
        move(end.clientX>touch.clientX ? -1 : 1);
      touch = null;
    }
    function startSwipe(event) { touch = event.touches.length===1 ? event.touches[0] : null; }
    const days = computed(() => {
      const year = first.value.getFullYear(), m = first.value.getMonth();
      return Array.from({length:new Date(year,m+1,0).getDate()}, (_,i) => month.value+'-'+pad(i+1));
    });
    const monthly = computed(() => rows.value.filter(row => isMine.value ? row.subscribed :
      scope.value==='all' || scope.value===row.collection));
    const marked = computed(() => new Set(monthly.value.map(row => row.date)));
    const agenda = computed(() => day.value ? monthly.value.filter(row => row.date === day.value) : monthly.value);
    watch(scope,() => { syncOpen.value=false; pickYear.value=0; });
    watch([scope,day,month,pickYear],() => {
      if (!list.value) return;
      list.value.scrollTop=0;
      const scroller = list.value.closest('.sub-scroll');
      if (scroller) scroller.scrollTop=0;
    });
    watch([day,loading],() => {
      if (!day.value || loading.value || !list.value) return;
      const scroller = list.value.closest('.sub-scroll');
      if (!scroller || scroller.scrollHeight<=scroller.clientHeight) return;
      const firstItem = list.value.querySelector('.cal-row, p');
      if (!firstItem) return;
      const bottom = firstItem.getBoundingClientRect().bottom - scroller.getBoundingClientRect().bottom;
      if (bottom > 0) scroller.scrollTop += bottom + 8;
    },{flush:'post',immediate:true});
    watch([month,retry], async ([ym],_,cleanup) => {
      rows.value=[]; error.value=''; loading.value=true;
      const request = new AbortController();
      cleanup(() => request.abort());
      try {
        const result = await accountRequest('/calendar?month='+ym,{
          signal:AbortSignal.any([request.signal,AbortSignal.timeout(15000)]),
        });
        if (request.signal.aborted) return;
        rows.value = result.items;
        props.sync.enabled = result.calendarEnabled;
        if (!result.calendarEnabled) props.sync.path = '';
      } catch {
        if (!request.signal.aborted) error.value='日程暂时无法加载';
      } finally { if (!request.signal.aborted) loading.value=false; }
    },{immediate:true});
    function time(row) {
      if (!row.start_at) return '';
      const zone = row.timezone || 'Asia/Tokyo';
      const clock = new Date(row.start_at).toLocaleTimeString('zh-CN',{timeZone:zone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
      return (zoneNames[zone] || '当地')+' '+clock;
    }
    async function setSync(enabled) {
      if (saving.value) return;
      if (props.sync.enabled && !await askAccount(enabled ? '重新生成地址' : '撤销私人地址',
        '使用原地址的日历将停止更新。', enabled ? '重新生成' : '确认撤销')) return;
      saving.value = true; syncError.value = '';
      try {
        const {path} = await accountRequest('/calendar',{method:'POST',body:{enabled}});
        props.sync.path = path || '';
        props.sync.enabled = !!path;
      } catch (e) { syncError.value=e.message; }
      finally { saving.value=false; }
    }
    return { scope,calendars,month,monthName,day,days,first,today,move,jump,pickYear,pad,list,
      swipe,startSwipe,marked,agenda,time,localPath,loading,error,retry,isMine,link,
      choosing,syncOpen,saving,syncError,setSync };
  },
  template:`
    <div class="sub-calendar">
      <div class="sub-heading cal-actions">
        <button class="cal-choose" @click="choosing=true" aria-label="切换日历">
          <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M7 3v4m10-4v4M3 10h18M8 15h2m4 0h2"/></svg>
          {{calendars[scope]}}
        </button>
        <button v-if="!isMine || hasTopics || sync.enabled" class="cal-sync" :disabled="loading || !!error"
          @click="syncError='';syncOpen=true">同步日历</button>
      </div>
      <div v-if="choosing" class="sub-overlay" @click.self="choosing=false" @keydown.esc.stop="choosing=false">
        <div class="sub-sheet" role="dialog" aria-label="日历范围">
          <div class="sub-heading"><strong>切换日历</strong><button @click="choosing=false">关闭</button></div>
          <button v-for="(name,key) in calendars" :key="key" :aria-pressed="scope===key" @click="scope=key;choosing=false">
            {{name}}<svg v-if="scope===key" viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 4 4 8-9"/></svg>
          </button>
        </div>
      </div>
      <div class="cal-layout">
        <div class="cal-book" @touchstart.passive="startSwipe" @touchend.passive="swipe">
          <div class="cal-month">
            <month-step :label="pickYear?'上一年':'上个月'" @click="move(-1)"/>
            <button class="cal-date" :aria-label="pickYear?'返回月历':'选择年月'" :aria-expanded="!!pickYear"
              @click="pickYear=pickYear?0:first.getFullYear()">{{pickYear?pickYear+' 年':monthName}}</button>
            <month-step :label="pickYear?'下一年':'下个月'" forward @click="move(1)"/>
          </div>
          <div v-if="pickYear" class="cal-months">
            <button v-for="m in 12" :key="m" :aria-pressed="month===pickYear+'-'+pad(m)"
              @click="jump(pickYear+'-'+pad(m))">{{m}} 月</button>
            <button class="cal-return" @click="jump(today.slice(0,7))">回到本月</button>
          </div>
          <div v-else class="cal-grid" :class="{dense:marked.size>days.length/2}">
            <span v-for="weekday in '一二三四五六日'">{{weekday}}</span>
            <button v-for="(date,i) in days" :key="date" :style="i===0?{gridColumn:first.getDay() || 7}:null"
              :class="{marked:marked.has(date), today:date===today}" :aria-label="date+(marked.has(date)?' 有日程':'')"
              :aria-pressed="day===date" @click="day=day===date?'':date">{{i+1}}</button>
          </div>
        </div>
        <div class="cal-agenda" ref="list">
          <div class="sub-heading">
            <strong>{{first.getMonth()+1}}月{{day?Number(day.slice(8))+'日':'日程'}}</strong>
            <button v-if="day" @click="day=''">查看全月</button>
            <span v-else-if="!loading && !error && agenda.length">{{agenda.length}} 项</span>
          </div>
          <p v-if="loading" role="status">正在加载日程…</p>
          <p v-else-if="error" role="alert">{{error}} <button @click="retry++">重试</button></p>
          <template v-else-if="isMine && !hasTopics">
            <p>订阅活动、角色或声优后，这里会显示相关日程。</p>
            <button @click="$emit('manage')">管理订阅</button>
          </template>
          <p v-else-if="!agenda.length">{{day?'当天':'本月'}}暂无{{isMine?'订阅':''}}日程</p>
          <div v-for="(item,i) in agenda" :key="item.collection+item.id" class="cal-row"
            :class="{'same-day':i>0 && agenda[i-1].date===item.date}">
            <a :href="localPath(item.url)" @click="$emit('navigate',$event,localPath(item.url))">
              <time v-if="(!day && agenda[i-1]?.date!==item.date) || item.start_at" :datetime="item.start_at || item.date">
                <template v-if="!day && agenda[i-1]?.date!==item.date">{{Number(item.date.slice(5,7))}}月{{Number(item.date.slice(8))}}日</template>
                <span v-if="item.start_at">{{time(item)}}</span>
              </time>
              <strong>{{item.title}}</strong>
              <span v-if="item.venue && item.venue!==item.title">{{item.venue}}</span>
              <span v-if="item.status==='cancelled'">已取消</span>
              <span v-else-if="item.status==='postponed'">已延期</span>
              <span v-else-if="item.status==='partially_cancelled'">部分取消</span>
            </a>
            <a v-if="['events','programmes'].includes(item.collection) && !['cancelled','postponed'].includes(item.status)" :href="'/calendar/sessions/'+encodeURIComponent(item.id)+'.ics'" download :aria-label="'添加到日历 '+item.title">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M13 20H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h13a2 2 0 0 1 2 2v5M7 3v4m9-4v4M3 10h17m-2 5v7m-3.5-3.5h7"/></svg>
            </a>
          </div>
        </div>
      </div>
      <div v-if="syncOpen" class="sub-overlay" @click.self="syncOpen=false">
        <div class="sub-sheet" role="dialog" aria-label="同步日历">
          <div class="sub-heading"><strong>同步到设备</strong><button aria-label="关闭同步" @click="syncOpen=false">关闭</button></div>
          <p>将「{{calendars[scope]}}」的地址粘贴到系统日历的订阅栏，日程会自动更新。下载文件只导入一次。</p>
          <template v-if="isMine">
            <p v-if="syncError" role="alert">{{syncError}}</p>
            <p v-if="sync.enabled">{{link?'私人地址请勿转发。':'已有私人地址。重新生成后，原地址将失效。'}}</p>
            <button v-if="!link" :disabled="saving" @click="setSync(true)">{{sync.enabled?'重新生成私人地址':'生成私人地址'}}</button>
          </template>
          <button v-if="link" @click="$emit('copy',link); syncOpen=false">复制日历地址</button>
          <a v-if="link" :href="link" download>下载日历文件</a>
          <button v-if="isMine && sync.enabled" :disabled="saving" @click="setSync(false)">撤销私人地址</button>
        </div>
      </div>
    </div>`,
};
