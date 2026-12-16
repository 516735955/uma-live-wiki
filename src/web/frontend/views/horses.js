export const bindings = ["characterImage","characterColor","openCharDetail","otherSection","setOtherSection","curatedVideos","horseFacts","horsesListError","horseDetail","horseQuery","horseSex","horseSexOptions","horseSort","horseSortOptions","horsePage","horseFiltered","horsePaged","horsePageCount","horsePageStart","horsePageEnd","horsePageList","setHorsePage","goHorsePage","horseSexLabel","horseChars","onHorseImageError","retryHorses","routes","horsesTotal","internalLink","racingHref","racingLink","racingThumbFallback","coverStyle","sampleCover"];
export const template = `
            <nav v-if="!['horses','jockeys'].includes(otherSection)" class="entity-tabs" aria-label="其他栏目"><button :class="{active:otherSection==='relationships'}" @click="setOtherSection('relationships')">角色设定相关</button><button v-if="curatedVideos.length" :class="{active:otherSection==='videos'}" @click="setOtherSection('videos')">精选推荐视频</button></nav>
            <section v-if="otherSection==='relationships'" class="entity-section other-section other-relationships-section">
                <div class="other-block">
                    <div class="section-toolbar"><span class="credit-role-tag">赛马娘设定集</span></div>
                    <div class="setting-book-list other-books-grid">
                        <a style="--thumb:url('/media/videos/thumbnails/BV1MsdABFEc7.jpg')" href="https://www.bilibili.com/read/cv48718536" target="_blank" rel="noopener"><b>第 1 册</b><span>阅读</span></a>
                        <a style="--thumb:url('/media/videos/thumbnails/BV1iPV96jEbf.jpg')" href="https://www.bilibili.com/read/cv49894422" target="_blank" rel="noopener"><b>第 2 册</b><span>阅读</span></a>
                        <a style="--thumb:url('/media/videos/thumbnails/BV1UrNA6zEqq.jpg')" href="https://www.bilibili.com/read/cv51385181" target="_blank" rel="noopener"><b>第 3 册</b><span>阅读</span></a>
                        <a style="--thumb:url('/media/videos/thumbnails/BV18FbM6jEA5.jpg')" href="https://www.bilibili.com/read/cv52884578" target="_blank" rel="noopener"><b>第 4 册</b><span>阅读</span></a>
                    </div>
                </div>
                <div class="other-block">
                    <div class="section-toolbar"><span class="credit-role-tag">宿舍室友关系</span></div>
                    <div class="other-roommate-frame">
                        <img v-media-src="'/media/interface/backgrounds/character-roommates.jpg'" alt="宿舍室友关系图" class="roommate-image image-view-trigger" data-original="/media/interface/backgrounds/character-roommates.jpg" loading="lazy">
                        <span class="roommate-zoom-hint" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="6"/><path d="m20 20-4.2-4.2M11 8v6M8 11h6"/></svg>点击放大查看高清图</span>
                    </div>
                </div>
            </section>
            <section v-else-if="otherSection==='videos'" class="entity-section other-section">
                <content-state v-if="!curatedVideos.length" state="uncollected" subject="推荐视频"></content-state>
                <div v-else class="video-library">
                    <a v-for="video in curatedVideos" :key="video.id" :href="'https://www.bilibili.com/video/'+video.id+'/'" target="_blank" rel="noopener"><img v-media-src="'/media/videos/thumbnails/'+video.id+'.jpg'" :alt="video.title" loading="lazy"><b>{{ video.title }}</b><span>观看</span></a>
                </div>
            </section>
            <section v-else-if="otherSection==='horses'" class="horse-db-section">
                <div class="archive-toolbar">
                    <label class="ui-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input type="search" v-model.trim="horseQuery" aria-label="搜索马名或出生日期" placeholder="搜索马名或出生日期" autocomplete="off"><button v-if="horseQuery" type="button" aria-label="清空搜索" @click.prevent="horseQuery=''">×</button></label>
                    <div class="archive-controls">
                        <ui-select v-model="horseSex" label="性别" :options="horseSexOptions"></ui-select>
                        <ui-select v-model="horseSort" label="排序" :options="horseSortOptions"></ui-select>
                    </div>
                </div>
                <content-state v-if="horsesListError" state="error" subject="原型马资料" :retry="true" @retry="retryHorses"></content-state>
                <div v-else-if="horsePaged.length" class="albums-grid album-database-grid racing-horse-grid">
                    <a v-for="(horse,index) in horsePaged" :key="horse.id" class="album-card racing-horse-card" :style="horse.photo ? coverStyle({cover:horse.photo, cover_tint:horse.cover_tint}) : undefined" :href="routes.horses(horse.id)" @click="internalLink($event, () => openHorse(horse.id))">
                        <div class="racing-card-art">
                            <img v-if="horse.photo" class="album-cover" v-media-src="horse.photo" :alt="horse.zh" :loading="index < 4 ? 'eager' : 'lazy'" decoding="async" @load="sampleCover($event, horse.photo)" @error="horse.photo=''">
                            <img v-else class="album-cover racing-fallback-cover" :src="racingThumbFallback(horse.zh, 'horse')" :alt="horse.zh" loading="lazy">
                            <div class="card-veil" aria-hidden="true"><p>View more</p><span class="card-veil-arrow">&gt;</span></div>
                        </div>
                        <div class="album-info">
                            <div class="album-name">{{ horse.zh }}</div>
                            <div class="racing-card-alt">
                                <span v-if="horse.ja && horse.ja !== horse.zh">{{ horse.ja }}</span>
                            </div>
                            <div class="racing-card-tags">
                                <span v-if="horseSexLabel(horse)" class="horse-badge">{{ horseSexLabel(horse) }}</span>
                                <span v-if="horse.born" class="horse-badge racing-num">{{ horse.born }}</span>
                            </div>
                        </div>
                    </a>
                </div>
                <content-state v-else state="filtered" subject="原型马" :clear="true" @clear="horseQuery='';horseSex='';setHorsePage(1)"></content-state>
                <div v-if="horsePaged.length" class="ui-pager">
                    <span class="racing-num">{{ horsePageStart }}–{{ horsePageEnd }} / {{ horsesTotal }}</span>
                    <div>
                        <button :disabled="horsePage<=1" @click="goHorsePage(-1)">上一页</button>
                        <button v-for="(page,index) in horsePageList" :key="index" :class="{active:page===horsePage}" :disabled="page==='…'" @click="setHorsePage(page)">{{ page }}</button>
                        <button :disabled="horsePage>=horsePageCount" @click="goHorsePage(1)">下一页</button>
                    </div>
                </div>
            </section>
        `;
