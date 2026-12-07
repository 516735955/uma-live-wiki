function useNewsRequest(params, path = '/api/news-topics') {
  const { ref, watch, onBeforeUnmount } = Vue;
  const result = ref(null);
  const pending = ref(false);
  const failed = ref(false);
  const attempt = ref(0);
  let controller;
  watch([params, attempt], async ([value]) => {
    controller?.abort();
    result.value = null;
    pending.value = false;
    failed.value = false;
    if (!value) return;
    const current = new AbortController();
    controller = current;
    pending.value = true;
    try {
      const api = window.UmaApi;
      const data = await api.request(path + api.query(value), { signal: current.signal });
      if (!current.signal.aborted) result.value = data;
    } catch (_) {
      if (!current.signal.aborted) failed.value = true;
    } finally {
      if (current === controller) pending.value = false;
    }
  }, { immediate: true });
  onBeforeUnmount(() => controller?.abort());
  return { result, pending, failed, retry: () => { attempt.value++; } };
}

function topicNavigation() {
  const root = Vue.getCurrentInstance().proxy.$root;
  return (event, href) => root.internalLink(event, () => root.navNavigate(href));
}

const NewsSection = {
  props: { label: String, pending: Boolean },
  template: `<section class="entity-section" :aria-label="label" :aria-busy="pending">
    <div class="section-toolbar"><h2 class="credit-role-tag">{{ label }}</h2></div>
    <slot></slot>
  </section>`,
};

export const NewsSchedule = {
  components: { NewsSection },
  props: { eventId: String, sessionId: String, limit: { type: Number, default: 6 } },
  setup(props) {
    const query = Vue.computed(() => props.eventId ? { event: props.eventId, session: props.sessionId || '' } : {});
    const { result, pending, failed, retry } = useNewsRequest(() => query.value, '/api/news-calendar');
    const expanded = Vue.ref(false);
    const rows = Vue.computed(() => result.value?.items || []);
    return {
      items: Vue.computed(() => expanded.value ? rows.value : rows.value.slice(0, props.limit)),
      canExpand: Vue.computed(() => rows.value.length > props.limit), expanded,
      calendar: Vue.computed(() => '/api/news-calendar.ics' + window.UmaApi.query(query.value)),
      pending, failed, retry, navigate: topicNavigation(),
      timezone: row => ({'Asia/Tokyo':'日本时间','Europe/London':'伦敦时间'}[row.zone] || row.zone),
    };
  },
  template: `
    <news-section v-if="items.length || failed" class="news-schedule" :label="eventId ? '场次日程与票务' : '近期日程'" :pending="pending">
      <content-state v-if="failed" state="error" subject="日程" :retry="true" @retry="retry"></content-state>
      <div v-else class="history-list">
        <a v-for="item in items" :key="item.id" :href="eventId ? item.url : item.href"
          :target="eventId || !item.href.startsWith('/') ? '_blank' : null" rel="noopener noreferrer"
          @click="!eventId && item.href.startsWith('/') && navigate($event,item.href)">
          <time :datetime="item.date + (item.time ? 'T' + item.time : '')">{{ item.date }}<span v-if="item.time">{{ item.time }}<template v-if="item.end_time">–{{ item.end_time }}</template> · {{ timezone(item) }}</span></time>
          <strong>{{ item.label }}<template v-if="!eventId"> · {{ item.title }}</template></strong>
          <em v-if="item.status==='cancelled'">已取消</em>
          <em v-else-if="item.status==='scheduled'">预定</em>
          <em v-else-if="eventId">{{ item.link_label || (item.kind==='doors' ? '官方购票' : '来源') }} ↗</em>
        </a>
      </div>
      <div v-if="items.length" class="news-schedule-actions ui-pager">
        <div><button v-if="canExpand" type="button" :aria-expanded="expanded" @click="expanded=!expanded">{{ expanded ? '收起日程' : '显示全部日程' }}</button></div>
        <a class="text-link" :href="calendar">订阅日历（ICS）</a>
      </div>
    </news-section>`,
};

export const NewsTopics = {
  components: { NewsSection },
  props: { articleId: String, items: Array, loading: Boolean },
  setup(props) {
    const { result, pending } = useNewsRequest(() => props.loading || Array.isArray(props.items) || !props.articleId ? null : ({ id: props.articleId }));
    return { topics: Vue.computed(() => props.items || result.value?.topics || []), pending };
  },
  template: `
    <news-section v-if="topics.length || pending || loading" class="news-topics" label="本文话题" :pending="pending || loading">
      <content-state v-if="!topics.length && (pending || loading)" state="loading" subject="话题"></content-state>
      <div class="cast-chip-list">
        <cast-chip v-for="item in topics" :key="item.type+':'+item.id" :type="item.type"
          :color="item.color" :href="item.href" :image="item.image" :label="item.title"></cast-chip>
      </div>
    </news-section>`,
};

export const RelatedNews = {
  components: { NewsSection },
  props: { type: String, entityId: String },
  setup(props) {
    const page = Vue.ref(1);
    Vue.watch(() => [props.type, props.entityId], () => { page.value = 1; }, { flush: 'sync' });
    const { result, pending, failed, retry } = useNewsRequest(() => props.entityId ? ({ type: props.type, id: props.entityId, page: page.value }) : null);
    const shown = Vue.ref(null);
    Vue.watch(() => [props.type, props.entityId], () => { shown.value = null; }, { flush: 'sync' });
    Vue.watch(result, value => { if (value) shown.value = value; });
    function go(next) {
      if (!pending.value && next >= 1 && next <= shown.value?.page_count) page.value = next;
    }
    return { shown, pending, failed, retry, go, navigate: topicNavigation() };
  },
  template: `
    <news-section class="related-news" label="相关新闻" :pending="pending">
      <content-state v-if="failed" state="error" subject="相关新闻" :retry="true" @retry="retry"></content-state>
      <content-state v-else-if="pending && !shown" state="loading" subject="相关新闻"></content-state>
      <content-state v-else-if="!shown?.items.length" state="uncollected" subject="相关新闻"></content-state>
      <div v-if="shown?.items.length" class="history-list">
        <a v-for="item in shown.items" :key="item.id" :href="item.href" @click="navigate($event,item.href)">
          <time :datetime="item.date">{{ item.date }}</time><strong>{{ item.title }}</strong>
        </a>
      </div>
      <div v-if="shown?.page_count>1" class="ui-pager">
        <span>第 {{ shown.page }} / {{ shown.page_count }} 页</span>
        <div><button type="button" :disabled="pending || shown.page===1" @click="go(shown.page-1)">上一页</button><button type="button" :disabled="pending || shown.page===shown.page_count" @click="go(shown.page+1)">下一页</button></div>
      </div>
    </news-section>`,
};
