import { account, accountKinds, accountRequest, subscriptionKinds } from '/src/web/frontend/account-state.js';
import { SubscriptionApi } from '/src/web/frontend/subscription-api.js';
import { SubscriptionCalendar } from '/src/web/frontend/subscription-calendar.js';
import { newsTypeOptions } from '/src/web/frontend/news-taxonomy.js';

const feeds = {character:'characters',voice:'voice-actors',event:'events'};
const icons = {
  search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0Zm-2 5 6 6',
  rss:'M4 4a16 16 0 0 1 16 16M4 10a10 10 0 0 1 10 10M5 18a1 1 0 1 0 0 2 1 1 0 0 0 0-2',
  copy:'M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM4 16q-1 0-1-2V5q0-2 2-2h9q2 0 2 1',
  more:'M5 12a.8.8 0 1 1 0 .1M12 12a.8.8 0 1 1 0 .1M19 12a.8.8 0 1 1 0 .1',
  close:'M6 6l12 12M18 6 6 18',
  news:'M5 4h13v16H5zM9 8h5M9 12h5M9 16h3',
};
const SymbolIcon = {
  props:['name'], setup:() => ({icons}),
  template:'<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path :d="icons[name] || icons.rss"/></svg>',
};
const tabs = [['updates','动态'],['calendar','日历'],['manage','管理订阅'],['api','API']];
const local = url => (url || '').replace('https://umamusumelivewiki.top/','/');
const fallback = '/media/interface/backgrounds/news-card-default.webp';
const dateLabel = new Intl.DateTimeFormat('zh-CN',{month:'long',day:'numeric',timeZone:'Asia/Shanghai'});
const fullDate = new Intl.DateTimeFormat('zh-CN',{dateStyle:'long',timeZone:'Asia/Shanghai'});
const year = new Intl.DateTimeFormat('zh-CN',{year:'numeric',timeZone:'Asia/Shanghai'});
function displayDate(value) {
  const date = new Date(value);
  return (year.format(date)===year.format(new Date()) ? dateLabel : fullDate).format(date);
}
const label = id => newsTypeOptions.find(c => c.value===id)?.label || '新闻';
const allNews = { kind:'news',title:'全部新闻',url:'/feeds/news' };

export const SubscriptionPanel = {
  components:{ SymbolIcon, SubscriptionCalendar, SubscriptionApi }, props:{ apiOnly:Boolean },
  emits:['navigate'],
  setup(props,context) {
    const { ref,computed,watch,onUnmounted } = Vue;
    const query = ref(''), sheet = ref(null), feedback = ref(''), manualCopy = ref('');
    const sync = Vue.reactive({path:'',enabled:false});
    const favorites = computed(() => account.items.filter(row => row.favorite && subscriptionKinds.has(row.kind)));
    const topics = computed(() => favorites.value.filter(row => row.subscribed)
      .map(row => row.kind+':'+row.entity).sort().join('|'));
    const hasTopics = computed(() => !!topics.value);
    const hasSubscriptions = computed(() => account.newsSubscribed || hasTopics.value);
    const view = Vue.reactive({scope:'', month:'', day:''});
    function showUpcoming() {
      const date = upcoming.value.date;
      Object.assign(view,{scope:'mine',month:date.slice(0,7),day:date});
      active.value='calendar';
    }
    const active = ref(props.apiOnly ? 'api' : 'updates');
    const entries = computed(() => favorites.value.filter(row => [row.title,row.subtitle].some(value =>
      value?.toLowerCase().includes(query.value.trim().toLowerCase()))));
    const updating = ref(true), updateError = ref('');
    const news = ref([]), upcoming = ref(null);
    const paths = window.UmaRoutes;
    const browse = [['活动',paths.events()],['角色',paths.characters()],['声优',paths.voiceActors()]];
    let timer, request;
    function notify(text) {
      clearTimeout(timer);
      feedback.value = text;
      timer = setTimeout(() => feedback.value = '',2000);
    }
    function feedFor(row) {
      sheet.value = {title:row.title,url:'/feeds/'+feeds[row.kind]+'/'+encodeURIComponent(row.entity)};
    }
    async function updateFeed() {
      request?.abort();
      if (!hasSubscriptions.value) {
        news.value = []; upcoming.value=null; updating.value=false; updateError.value='';
        return;
      }
      request = new AbortController();
      const {signal} = request;
      updating.value = true; updateError.value = '';
      try {
        const data = await accountRequest('/subscription-updates',{signal:AbortSignal.any([signal,AbortSignal.timeout(20000)])});
        if (signal.aborted) return;
        news.value = data.news;
        upcoming.value = data.calendar[0];
      } catch (e) { if (!signal.aborted) updateError.value = e.message; }
      finally { if (!signal.aborted) updating.value = false; }
    }
    watch(active,() => { sheet.value = null; feedback.value = manualCopy.value = ''; });
    watch(() => favorites.value.length, count => { if (count<=6) query.value=''; });
    watch(hasTopics,has => { view.scope=has?'mine':'all'; view.day=''; });
    async function copy(path) {
      const url = new URL(path,location.origin).href;
      try { await navigator.clipboard.writeText(url); notify('订阅地址已复制'); }
      catch { manualCopy.value = url; }
      sheet.value=null;
    }
    function openLink(event,path) {
      context.emit('navigate',event,path);
    }
    onUnmounted(() => { clearTimeout(timer); request?.abort(); });
    if (!props.apiOnly) {
      watch([() => account.newsSubscribed,topics],updateFeed,{immediate:true});
      if (!hasSubscriptions.value && !account.loading) active.value='manage';
      else if (account.loading) {
        const stop = watch(() => account.loading, loading => {
          if (loading) return;
          stop();
          if (!hasSubscriptions.value && active.value==='updates') active.value='manage';
        });
      }
    }
    return {accountKinds,active,query,entries,sheet,manualCopy,tabs,sync,feedback,copy,browse,
      favorites,allNews,topics,hasTopics,hasSubscriptions,feedFor,updateFeed,updating,updateError,news,
      upcoming,showUpcoming,view,displayDate,label,local,fallback,openLink};
  },
  template:`
  <div class="sub-panel">
    <nav v-if="!apiOnly" class="sub-tabs account-filter-pills" aria-label="订阅栏目">
      <button v-for="[key,label] in tabs" :key="key" type="button" class="account-pill-chip" :class="{active:active===key}" :aria-pressed="active===key" @click="active=key">{{ label }}</button>
    </nav>
    <div :key="active" class="sub-scroll" :class="{'is-calendar':active==='calendar'}">
      <subscription-api v-if="active==='api'"/>
      <subscription-calendar v-else-if="active==='calendar'" :key="topics" :view="view" :sync="sync" :has-topics="hasTopics"
        @manage="active='manage'" @copy="copy" @navigate="openLink"/>
      <template v-else-if="active==='manage'">
        <div class="sub-item all-news">
          <span class="sub-symbol"><symbol-icon name="news"/></span>
          <strong class="sub-label">全部新闻</strong>
          <interest-buttons kind="news"/>
          <button class="sub-feed" @click="sheet=allNews" aria-label="全部新闻订阅源"><symbol-icon name="more"/></button>
        </div>
        <div v-if="favorites.length>6" class="sub-search">
          <symbol-icon name="search"/><input v-model="query" type="text" inputmode="search" placeholder="搜索收藏" aria-label="搜索收藏">
        </div>
        <div v-for="item in entries" :key="item.kind+item.entity" class="sub-item">
          <img v-if="item.image" :class="{round:item.kind!=='event'}" :src="item.image" loading="lazy" alt="">
          <span v-else class="sub-symbol">{{item.title.slice(0,1)}}</span>
          <a v-if="item.href" class="sub-label" :href="item.href" @click="openLink($event,item.href)">
            <strong>{{item.title}}</strong><span>{{accountKinds[item.kind]}}</span>
          </a>
          <strong v-else class="sub-label">{{item.title}}</strong>
          <interest-buttons :kind="item.kind" :entity="item.entity" :title="item.title"/>
          <button class="sub-feed" @click="feedFor(item)" :aria-label="item.title+'订阅源'"><symbol-icon name="more"/></button>
        </div>
        <p v-if="query && !entries.length">没有匹配的收藏</p>
        <div v-if="!favorites.length" class="sub-browse">
          <p>订阅活动、角色或声优后，可查看相关新闻和日程。订阅的条目会自动加入收藏。</p>
          <a v-for="[name,href] in browse" class="settings-action-btn" :href="href" @click="openLink($event,href)">{{name}}</a>
        </div>
      </template>
      <div v-else-if="updateError" role="alert">{{updateError}} <button @click="updateFeed">重试</button></div>
      <p v-else-if="updating" role="status">正在更新…</p>
      <template v-else>
        <button v-if="upcoming" class="sub-next" @click="showUpcoming">
          <time :datetime="upcoming.date">{{displayDate(upcoming.date)}}</time>
          <strong>{{upcoming.title}}</strong>
          <span class="sub-open-calendar">看日历</span>
        </button>
        <div class="sub-heading"><strong>最新动态</strong><button @click="updateFeed">刷新</button></div>
        <template v-if="!news.length">
          <p v-if="hasSubscriptions">暂无相关新闻</p>
          <button v-else @click="active='manage'">选择订阅内容</button>
        </template>
        <a class="sub-news" v-for="(row,index) in news" :key="row.id" :href="local(row.url)" @click="openLink($event,local(row.url))">
          <img :style="{backgroundImage:'url('+fallback+')'}" :src="local(row.cover)||fallback" :loading="index<3?'eager':'lazy'" @error.once="$event.target.src=fallback" alt="">
          <span><span class="sub-byline">{{label(row.category)}}<time>{{displayDate(row.source_at || row.published_at)}}</time></span><strong>{{row.title}}</strong></span>
        </a>
      </template>
    </div>
    <div v-if="sheet" class="sub-overlay" @click.self="sheet=null">
      <div class="sub-sheet" role="dialog" aria-label="复制订阅源">
        <div class="sub-heading"><strong>{{sheet.title}}</strong><button @click="sheet=null" aria-label="关闭订阅源"><symbol-icon name="close"/></button></div>
        <p>复制到 RSS 阅读器，即可在站外接收更新。</p>
        <button v-for="([ext,label]) in [['xml','RSS'],['json','JSON Feed']]" @click="copy(sheet.url+'.'+ext)"><symbol-icon name="rss"/>复制 {{label}} 地址<symbol-icon name="copy"/></button>
      </div>
    </div>
    <div v-if="manualCopy" class="sub-overlay" @click.self="manualCopy=''">
      <div class="sub-sheet" role="dialog" aria-label="手动复制">
        <div class="sub-heading"><strong>选择并复制地址</strong><button @click="manualCopy=''">关闭</button></div>
        <p class="sub-address">{{manualCopy}}</p>
      </div>
    </div>
    <div v-if="feedback" role="status" class="sub-feedback">{{feedback}}</div>
  </div>`,
};
