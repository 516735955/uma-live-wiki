import { newsTypeOptions } from '/src/web/frontend/news-taxonomy.js';

const { ref, computed, watch, onUnmounted } = Vue;

const API_RESOURCES = [
  { key: 'news', label: '新闻', path: 'news', idLabel: '新闻编号' },
  { key: 'characters', label: '角色', path: 'characters', idLabel: '角色编号' },
  { key: 'voice-actors', label: '声优', path: 'voice-actors', idLabel: '声优编号' },
  { key: 'songs', label: '歌曲', path: 'songs', idLabel: '歌曲编号' },
  { key: 'albums', label: '专辑', path: 'albums', idLabel: '专辑编号' },
  { key: 'events', label: '活动', path: 'events', idLabel: '活动编号' },
  { key: 'sessions', label: '场次', path: 'sessions', idLabel: '场次编号' },
  { key: 'anime', label: '动画', path: 'anime', idLabel: '动画编号' },
  { key: 'horses', label: '原型马', path: 'horses', idLabel: '原型马编号' },
  { key: 'birthdays', label: '生日', path: 'birthdays', idLabel: '生日记录编号' },
  { key: 'search', label: '全站搜索', path: 'search', idLabel: '不需要编号' },
  { key: 'calendar', label: '日程', path: 'calendar', idLabel: '主题（可选）' },
]

const PRESETS = [
  { label:'角色', resource:'characters', id:'specialweek' },
  { label:'活动新闻', resource:'news', category:'event' },
  { label:'日程', resource:'calendar', id:'character:specialweek' },
]

export const SubscriptionApi = {
  name: 'SubscriptionApi',
  setup() {
    const selected = ref('角色')
    const limitsOpen = ref(false)
    const picker = ref('')
    const choices = computed(() => picker.value === '资源'
      ? API_RESOURCES.map(({key,label}) => [key,label])
      : newsTypeOptions.map(({value,label}) => [value === 'all' ? '' : value,label]))
    function choose(value) {
      if (picker.value === '资源') {
        if (resource.value !== value) onResourceChange()
        resource.value = value
      } else category.value = value
      picker.value = ''
    }
    const resource = ref('characters')
    const id = ref('specialweek')
    const keyword = ref('')
    const category = ref('')
    const limit = ref('3')
    const responseText = ref('')
    const error = ref('')
    const loading = ref(false)
    const copied = ref(false)
    const jsonCopied = ref(false)

    const currentResource = computed(() => API_RESOURCES.find(item => item.key === resource.value) || API_RESOURCES[0])
    const endpoint = computed(() => {
      const path = '/api/v1/' + currentResource.value.path
      const trimmedId = id.value.trim()
      if (trimmedId && !['calendar','search'].includes(resource.value)) return path+'/'+encodeURIComponent(trimmedId)
      const params = new URLSearchParams()
      if (resource.value === 'news' && category.value) params.set('category', category.value)
      if (keyword.value.trim()) params.set('q', keyword.value.trim())
      if (resource.value === 'calendar' && trimmedId) params.set('topic', trimmedId)
      params.set('limit', limit.value)
      return path+'?'+params
    })

    let request
    const clearResult = () => {
      request?.abort()
      loading.value = false
      responseText.value = error.value = ''
      copied.value = jsonCopied.value = false
    }
    watch(endpoint, clearResult, { flush:'sync' })
    onUnmounted(clearResult)
    const runRequest = async () => {
      clearResult()
      request = new AbortController()
      const {signal} = request
      loading.value = true
      try {
        const response = await fetch(endpoint.value,{signal})
        const body = await response.json()
        if (!response.ok) throw new Error(body.error || '请求失败（'+response.status+'）')
        if (!signal.aborted) responseText.value = JSON.stringify(body,null,2)
      } catch (err) {
        if (!signal.aborted) error.value = err.message || '请求失败，请稍后重试'
      } finally {
        if (!signal.aborted) loading.value = false
      }
    }

    const applyPreset = preset => {
      selected.value = preset.label
      resource.value = preset.resource
      id.value = preset.id || ''
      category.value = preset.category || ''
      keyword.value = ''
      limit.value = '3'
      runRequest()
    }
    void runRequest()
    const lines = computed(() => responseText.value.split('\n').map(line => {
      const key = line.match(/^\s*"[^"]+": /)?.[0] || ''
      return [key,line.slice(key.length)]
    }))

    const copyText = async (text, flag) => {
      try {
        await navigator.clipboard.writeText(text)
        flag.value = true
        window.setTimeout(() => { flag.value = false }, 1400)
      } catch {
        error.value = '复制失败，请手动选择地址复制'
      }
    }

    const copyEndpoint = () => copyText(location.origin + endpoint.value, copied)
    const copyJson = () => copyText(responseText.value, jsonCopied)

    const onResourceChange = () => {
      id.value = ''
      category.value = ''
      keyword.value = ''
      responseText.value = ''
      error.value = ''
    }

    return {
      API_RESOURCES,
      PRESETS,
      resource,
      id,
      keyword,
      category,
      limit,
      currentResource,
      endpoint,
      responseText,
      lines, selected, newsTypeOptions,
      error,
      loading,
      copied,
      jsonCopied,
      runRequest,
      applyPreset,
      copyEndpoint,
      copyJson,
      picker, choices, choose, limitsOpen,
    }
  },
  template: `
    <section class="api-console" aria-label="开放 API">
      <div class="api-console-links">
        <button @click="limitsOpen=!limitsOpen" :aria-expanded="limitsOpen">{{limitsOpen ? '收起说明' : '使用说明'}}</button>
        <a href="/api/v1/" target="_blank" rel="noreferrer">接口目录</a>
        <a href="/api/v1/openapi.json" target="_blank" rel="noreferrer">OpenAPI</a>
      </div>
      <div v-if="limitsOpen" class="api-help">
        <p>免费读取公开资料、新闻摘要与日程，无需密钥。每个 IP 每分钟可请求 120 次，超限后按 Retry-After 等待。</p>
        <p>列表从第 1 页开始，每页最多 50 条。用 /api/v1/changes?cursor=0 获取变更，保存 next_cursor 继续同步。</p>
        <p>音频、歌词全文、模型、用户信息和游戏内部数据不开放。</p>
      </div>
      <div class="api-console-presets account-filter-pills" aria-label="快速查询">
        <button v-for="preset in PRESETS" :key="preset.label" type="button" class="account-pill-chip"
          :class="{active:selected===preset.label}" :aria-pressed="selected===preset.label" @click="applyPreset(preset)">{{preset.label}}</button>
        <button type="button" class="account-pill-chip" :class="{active:selected==='custom'}" :aria-pressed="selected==='custom'" @click="selected='custom'">自定义</button>
      </div>
      <form v-if="selected==='custom'" class="api-console-form" @submit.prevent="runRequest">
        <div class="api-field">
          <span>资源</span><button class="settings-action-btn" type="button" aria-label="选择资源" @click="picker='资源'">{{currentResource.label}}</button>
        </div>
        <label v-if="resource!=='search'" class="api-field">{{currentResource.idLabel}}
          <input v-model="id" :placeholder="resource==='calendar'?'character:specialweek':'留空查看列表'">
        </label>
        <template v-if="!id.trim() || resource==='calendar'">
          <div v-if="resource==='news'" class="api-field">新闻分类
            <button class="settings-action-btn" type="button" aria-label="选择新闻分类" @click="picker='新闻分类'">{{newsTypeOptions.find(row=>row.value===category)?.label || '全部'}}</button>
          </div>
          <label class="api-field">关键词<input v-model="keyword" maxlength="120" inputmode="search" :placeholder="resource==='search'?'请输入关键词':'可选'"></label>
          <div class="api-field">返回条数
            <div class="api-limit"><button v-for="n in [3,10,20,50]" type="button" :aria-pressed="Number(limit)===n" @click="limit=String(n)">{{n}}</button></div>
          </div>
        </template>
        <button class="settings-action-btn is-accent" type="submit" :disabled="loading || (resource==='search'&&!keyword.trim())">{{loading?'请求中…':'运行请求'}}</button>
      </form>
      <div v-if="picker" class="sub-overlay" @click.self="picker=''" @keydown.esc.stop="picker=''">
        <div class="sub-sheet" role="dialog" :aria-label="picker">
          <div class="sub-heading"><strong>选择{{picker}}</strong><button @click="picker=''">关闭</button></div>
          <div class="api-choices">
            <button v-for="[value,label] in choices" :key="value" class="settings-action-btn"
              :class="{active:(picker==='资源'?resource:category)===value}" @click="choose(value)">{{label}}</button>
          </div>
        </div>
      </div>
      <div class="api-console-request">
        <strong>GET</strong><code tabindex="0">{{endpoint}}</code>
        <button @click="copyEndpoint" aria-label="复制请求地址">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path v-if="copied" d="m4 12 5 5L20 6"/>
            <path v-else d="M10 8h9q2 0 2 2v9q0 2-2 2h-9q-2 0-2-2v-9q0-2 2-2ZM4 16q-1 0-1-2V5q0-2 2-2h9q2 0 2 1"/>
          </svg>
        </button>
      </div>
      <p v-if="error" role="alert" class="api-console-error">{{error}} <button @click="runRequest">重试</button></p>
      <div v-if="responseText" class="api-console-result">
        <div class="api-console-result-head">
          <strong>返回结果</strong>
          <button type="button" @click="copyJson">{{ jsonCopied ? '已复制' : '复制 JSON' }}</button>
        </div>
        <pre tabindex="0"><span v-for="[key,value] in lines" class="api-code-line"><span>{{key}}</span>{{value}}</span></pre>
      </div>
      <p v-else-if="loading" role="status">正在查询…</p>
    </section>
  `,
}
