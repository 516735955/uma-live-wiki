function useTopicRequest(params) {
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
    if (!value?.id) return;
    const current = new AbortController();
    controller = current;
    pending.value = true;
    try {
      const api = window.UmaApi;
      const data = await api.request('/api/news-topics' + api.query(value), { signal: current.signal });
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

export const NewsTopics = {
  components: { NewsSection },
  props: { articleId: String, items: Array, loading: Boolean },
  setup(props) {
    const { result, pending } = useTopicRequest(() => props.loading || Array.isArray(props.items) ? null : ({ id: props.articleId }));
    const topics = Vue.computed(() => props.items || result.value?.topics || []);
    const labels = { event: '活动', anime: '动画', album: '专辑', song: '歌曲', character: '角色', voice: '声优', subject: '主题' };
    const groups = Vue.computed(() => topics.value.length <= 6 ? [{ label: '', items: topics.value }]
      : Object.entries(labels).map(([type, label]) => ({ label, items: topics.value.filter(item => item.type === type) }))
        .filter(group => group.items.length));
    return { groups, topics, pending };
  },
  template: `
    <news-section class="news-topics" label="本文标签" :pending="pending || loading">
      <p v-if="!topics.length && !pending && !loading">暂无</p>
      <content-state v-if="!topics.length && (pending || loading)" state="loading" subject="话题"></content-state>
      <div v-for="group in groups" :key="group.label" class="news-topic-group">
        <h3 v-if="group.label">{{ group.label }}</h3>
        <div class="cast-chip-list">
          <template v-for="item in group.items" :key="item.type+':'+item.id">
            <span v-if="item.type === 'subject'" class="performer-chip">{{ item.title }}</span>
            <cast-chip v-else :type="item.type" :color="item.color" :href="item.href" :image="item.image" :label="item.title"></cast-chip>
          </template>
        </div>
      </div>
    </news-section>`,
};

export const RelatedNews = {
  components: { NewsSection },
  props: { type: String, entityId: String, items: Array },
  setup(props) {
    const page = Vue.ref(1);
    Vue.watch(() => [props.type, props.entityId, props.items], () => { page.value = 1; }, { flush: 'sync' });
    const { result, pending, failed, retry } = useTopicRequest(() => ({ type: props.type, id: props.entityId, page: page.value }));
    const shown = Vue.ref(null);
    Vue.watch(() => [props.type, props.entityId], () => { shown.value = null; }, { flush: 'sync' });
    Vue.watch(result, value => { if (value) shown.value = value; });
    function go(next) {
      if (!pending.value && next >= 1 && next <= listing.value?.page_count) page.value = next;
    }
    const root = Vue.getCurrentInstance().proxy.$root;
    const listing = Vue.computed(() => Array.isArray(props.items) ? {
      items: props.items.slice((page.value - 1) * 3, page.value * 3).map(item => ({ ...item, href: root.routes.news(item.id) })),
      page: page.value, page_count: Math.ceil(props.items.length / 3),
    } : shown.value);
    return { shown: listing, pending, failed, retry, go, navigate: topicNavigation() };
  },
  template: `
    <news-section class="related-news" label="相关新闻" :pending="pending">
      <content-state v-if="failed" state="error" subject="相关新闻" :retry="true" @retry="retry"></content-state>
      <content-state v-else-if="pending && !shown" state="loading" subject="相关新闻"></content-state>
      <content-state v-else-if="!shown?.items.length" state="uncollected" subject="相关新闻"></content-state>
      <div v-if="shown?.items.length" class="history-list">
        <a v-for="item in shown.items" :key="item.id" :href="item.href" class="related-news-row" @click="navigate($event,item.href)">
          <time :datetime="item.date">{{ item.date }}</time>
          <strong class="related-news-title">{{ item.title }}</strong>
          <span v-if="item.source_name" class="related-news-source">{{ item.source_name }}</span>
        </a>
      </div>
      <div v-if="shown?.page_count>1" class="ui-pager">
        <span>第 {{ shown.page }} / {{ shown.page_count }} 页</span>
        <div><button type="button" :disabled="pending || shown.page===1" @click="go(shown.page-1)">上一页</button><button type="button" :disabled="pending || shown.page===shown.page_count" @click="go(shown.page+1)">下一页</button></div>
      </div>
    </news-section>`,
};
