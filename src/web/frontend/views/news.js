export const bindings = ["newsItems","newsError","newsLoading","newsRange","newsType","newsTypeOptions","newsQuery","newsTotal","newsHero","newsDetail","newsDetailBody","newsDetailLoading","newsLanguage","setNewsLanguage","newsImage","newsDate","newsTypeOf","newsTypeLabel","newsTitle","openNews","newsHeroCover","newsPage","newsPageCount","newsPageStart","newsPageEnd","newsPageList","setNewsPage","goNewsPage","loadNews","newsLink","routes"];
export const template = `
            <div v-if="newsDetail" class="news-detail">
                <content-state v-if="newsError" state="error" subject="新闻" :reason="newsError" :retry="true" @retry="openNews(newsDetail.announce_id)"></content-state>
                <div v-else-if="newsDetailLoading || (!newsDetail.message_zh && !newsDetail.message)" class="news-body-skeleton" role="status" aria-label="正在加载新闻正文" aria-busy="true"><span v-for="line in 6" :key="line" aria-hidden="true"></span></div>
                <article v-else class="news-article-surface">
                    <header class="news-detail-header">
                        <div class="news-detail-meta">
                            <div class="news-detail-date">
                                <time>{{ newsDate(newsDetail.post_at) || newsDetail.post_at }}</time>
                                <span v-if="newsDetail.region==='Global'" class="news-region-badge">国际服</span>
                                <a class="news-source-link" :href="newsDetail.url || (newsDetail.source==='lantis' ? 'https://umamusume.lantis.jp/' : 'https://umamusume.jp/news/detail?id=' + newsDetail.announce_id)" target="_blank" rel="noopener noreferrer">{{ newsDetail.source_name || '查看原文' }}</a>
                                <a v-for="source in newsDetail.source_links || []" :key="source.url" class="news-source-link" :href="source.url" target="_blank" rel="noopener noreferrer">{{ source.label }}</a>
                            </div>
                            <button type="button" class="news-language" role="switch" aria-label="显示原文" :aria-checked="newsLanguage==='ja'" @click="setNewsLanguage(newsLanguage==='zh'?'ja':'zh')">
                                <span class="news-language-thumb" :class="{'is-ja':newsLanguage==='ja'}" aria-hidden="true"></span>
                                <span :class="{active:newsLanguage==='zh'}" aria-hidden="true">中文</span>
                                <span :class="{active:newsLanguage==='ja'}" aria-hidden="true">{{ newsDetail.source==='supplemental' ? '原文' : '日文' }}</span>
                            </button>
                        </div>
                        <h1 class="news-detail-title">{{ newsLanguage === 'ja' ? newsDetail.title : (newsDetail.title_zh || newsDetail.title) }}</h1>
                        <span v-if="newsLanguage !== 'ja' && newsDetail.translation_state && newsDetail.translation_state !== 'complete'" class="news-translation-status" role="status">{{ newsDetail.translation_fallback_revision ? '当前为上一版译文，最新内容请查看原文。' : '中文翻译尚未完成，当前显示原文。' }}</span>
                        <account-actions kind="news" :entity="String(newsDetail.announce_id || '')" :title="newsDetail.title_zh || newsDetail.title"></account-actions>
                    </header>
                    <div class="news-detail-cover-wrap">
                        <img class="news-detail-cover" v-media-src="newsImage(newsDetail.image_big || newsDetail.image) || '/media/interface/backgrounds/news-card-default.webp'" :data-original="newsDetail.image_big" :alt="newsDetail.title_zh || newsDetail.title">
                    </div>
                    <div class="news-detail-body" :lang="newsLanguage==='ja'||!newsDetail.message_zh?(newsDetail.original_language || 'ja'):'zh-Hans'" v-html="newsDetailBody" @click="onNewsBodyClick"></div>
                </article>
                <template v-if="!newsError && !newsDetailLoading && (newsDetail.message_zh || newsDetail.message)">
                    <news-topics :article-id="String(newsDetail.announce_id || '')" :items="newsDetail.news_topics"></news-topics>
                    <related-news :items="newsDetail.related_news"></related-news>
                </template>
            </div>

            <div v-else class="news-list">
                <content-state v-if="newsError" state="error" subject="新闻" :retry="true" @retry="loadNews(true)"></content-state>

                <p v-if="newsQuery && newsTitleOnly && !newsLoading" class="news-scope-notice" role="status">正文检索暂不可用，当前仅显示标题匹配结果</p>
                <div v-if="!newsError" class="archive-toolbar news-toolbar">
                    <label class="ui-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input type="search" v-model.trim="newsQuery" aria-label="搜索新闻标题或已归档正文" placeholder="搜索新闻标题或正文" autocomplete="off"><button v-if="newsQuery" type="button" @click.prevent="newsQuery=''" aria-label="清空搜索">×</button></label>
                    <interest-buttons kind="news" class="news-follow"></interest-buttons>
                    <div class="archive-controls news-controls">
                        <ui-select v-model="newsRange" label="时间" :options="newsRangeOptions"></ui-select>
                        <ui-select v-model="newsType" label="类型" :options="newsTypeOptions"></ui-select>
                    </div>
                </div>

                <feature-carousel v-if="!newsError && newsRange==='all' && newsType==='all' && !newsQuery" mobile-only label="精选新闻"
                    :slides="newsHero.map(n=>({id:n.announce_id,href:routes.news(n.announce_id),image:newsHeroCover(n),tag:newsTypeLabel(n),title:newsTitle(n)}))"
                    @navigate="(e,s)=>newsLink(e,s.id)">
                  <template #desktop>
                <div v-if="!newsError && newsRange==='all' && newsType==='all' && !newsQuery && (newsItems.length || newsLoading)" class="news-hero-grid">
                    <template v-if="newsItems.length">
                        <a v-for="(n,i) in newsHero" :key="n.announce_id" class="news-hero-card" :class="{'is-primary': i === 0, 'has-cover': !!newsHeroCover(n)}" :href="routes.news(n.announce_id)" @click="newsLink($event,n.announce_id)">
                            <div v-if="newsHeroCover(n)" class="news-hero-media">
                                <img class="news-hero-cover" v-media-src="newsHeroCover(n)" alt="" :loading="i === 0 ? 'eager' : 'lazy'" :fetchpriority="i === 0 ? 'high' : 'auto'" decoding="async">
                            </div>
                            <div class="news-hero-body">
                                <div class="news-hero-meta">
                                    <span class="news-category" :class="newsTypeOf(n)">{{ newsTypeLabel(n) }}</span>
                                    <span class="news-hero-date">{{ newsDate(n.post_at) }}</span>
                                </div>
                                <div class="news-hero-title">{{ newsTitle(n) }}</div>
                            </div>
                        </a>
                    </template>
                    <template v-else>
                        <div v-for="i in 3" :key="'news-skeleton-' + i" class="news-hero-card news-hero-skeleton" :class="{'is-primary': i === 1}" aria-hidden="true">
                            <div class="news-hero-media"><div class="news-hero-cover"></div></div>
                            <div class="news-hero-body">
                                <span class="news-skeleton-line short"></span>
                                <span class="news-skeleton-line"></span>
                            </div>
                        </div>
                    </template>
                </div>
                  </template>
                </feature-carousel>

                <div v-if="!newsError && newsItems.length && !newsLoading" id="news-list-top" class="news-rows">
                    <div class="news-row news-row-head">
                        <span>时间</span>
                        <span>类型</span>
                        <span>标题</span>
                    </div>
                    <a v-for="n in newsItems" :key="n.announce_id" class="news-row" :href="routes.news(n.announce_id)" @click="newsLink($event,n.announce_id)">
                        <span class="nw-d">{{ newsDate(n.post_at) }}</span>
                        <span class="news-category" :class="newsTypeOf(n)">{{ newsTypeLabel(n) }}</span>
                        <span class="nw-title">{{ newsTitle(n) }}<small v-if="newsQuery && n.match_excerpt" class="news-excerpt"><template v-for="(part,i) in excerptParts(n.match_excerpt)" :key="i"><mark v-if="i===1 && part">{{ part }}</mark><template v-else>{{ part }}</template></template></small></span>
                    </a>
                </div>
                <content-state v-if="!newsError && newsLoading" state="loading" subject="新闻"></content-state>
                <content-state v-else-if="!newsError && !newsItems.length && (newsQuery || newsRange!=='all' || newsType!=='all')" state="filtered" subject="新闻" :reason="newsQuery ? '没有找到与「'+newsQuery+'」匹配的新闻' : '当前时间和类型下没有新闻'" :clear="true" @clear="clearNewsFilters"></content-state>
                <content-state v-else-if="!newsError && !newsLoading && !newsItems.length" state="uncollected" subject="新闻"></content-state>

                <div v-if="!newsError && newsItems.length && !newsLoading" class="news-pager">
                    <div class="news-pager-count">显示 {{ newsPageStart }}-{{ newsPageEnd }} 共 {{ newsTotal }} 条</div>
                    <div class="news-pager-btns">
                        <button type="button" class="news-pager-btn" aria-label="第一页" :disabled="newsPage<=1" @click="setNewsPage(1)"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.5 4.25 5.75 8l3.75 3.75M13 4.25 9.25 8 13 11.75"/></svg></button>
                        <button type="button" class="news-pager-btn" aria-label="上一页" :disabled="newsPage<=1" @click="goNewsPage(-1)"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.75 4.25 6 8l3.75 3.75"/></svg></button>
                        <template v-for="(p,i) in newsPageList" :key="'p'+i">
                            <button v-if="p==='…'" type="button" class="news-pager-ellipsis" disabled>…</button>
                            <button v-else type="button" class="news-pager-btn" :class="{active: p===newsPage}" @click="setNewsPage(p)">{{ p }}</button>
                        </template>
                        <button type="button" class="news-pager-btn" aria-label="下一页" :disabled="newsPage>=newsPageCount" @click="goNewsPage(1)"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6.25 4.25 10 8l-3.75 3.75"/></svg></button>
                        <button type="button" class="news-pager-btn" aria-label="最后一页" :disabled="newsPage>=newsPageCount" @click="setNewsPage(newsPageCount)"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 4.25 6.75 8 3 11.75M6.5 4.25 10.25 8 6.5 11.75"/></svg></button>
                    </div>
                </div>
            </div>
        `;
bindings.push("newsRangeOptions", "newsTitleOnly", "excerptParts", "clearNewsFilters", "onNewsBodyClick");
