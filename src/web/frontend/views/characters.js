export const bindings = ["coverThumb","onCatalogImageError","isActive","voiceHrefByName","openEvent","eventKindLabel","playRelationRelease","addSongTrack","relationSong","relationSongVersions","relationReleaseVocalists","expandedRelationSongId","toggleRelationSong","openAlbumFromSong","voiceName","voicePhoto","voicePhotoByName","charDetail","charSort","characterSortOptions","charSection","charHasPedigree","setCharSection","charAppearance","characterGallery","galleryRevealed","galleryGroups","charHistoryQuery","charHistoryKind","charHistoryEvents","horseUrlForCharacter","horseVideosForCharacter","openVoice","appearanceIsLoading","appearanceError","retryAppearance","loadCharacterGallery","pedigreeStatus","pedigreeError","retryPedigree","animeError","retryAnime","characterAnimeWorks","animeLink","appearanceSessionLabel","appearanceDateLabel","historyKindOptions","routes","internalLink","daringTactHeroActive","daringTactCrowned"];
bindings.push("charPedigreeApplicable");
bindings.push("daringTactCharacterId");
export const template = `
            <template v-if="!charDetail">
                <div class="archive-toolbar">
                    <label class="ui-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input class="c-search" id="cIntroSearch" aria-label="搜索角色名或声优名" placeholder="搜索角色名或声优名" autocomplete="off"></label>
                    <ui-select v-model="charSort" label="排序" :options="characterSortOptions"></ui-select>
                </div>
                <div class="cio-list loading" id="cIntroList"><ul class="cio-grid" id="cIntroGrid"></ul><div id="cIntroNoData"><content-state state="filtered" subject="角色"></content-state></div></div>
            </template>
            <article v-else id="cIntroDetail" class="entity-detail character-entity-detail" :class="{'dt-celebration-detail': daringTactHeroActive && charDetail.id === daringTactCharacterId, 'is-crowned': daringTactHeroActive && charDetail.id === daringTactCharacterId && daringTactCrowned()}" :style="{'--entity-accent':charDetail.main || '#3157ed','--entity-sub':charDetail.sub || '#ffa932'}">
                <div class="entity-hero" :class="{'entity-hero-text':!charDetail.img}">
                    <div v-if="daringTactHeroActive && charDetail.id === daringTactCharacterId" class="dt-detail-hero-bg"><daring-tact-hero mode="banner"></daring-tact-hero></div>
                    <div v-if="charDetail.img" class="entity-cover character-cover"><img v-media-src="charDetail.img" :alt="charDetail.zh" fetchpriority="high"></div>
                    <div class="entity-intro">
                        <span class="entity-kind">角色</span><h1>{{ charDetail.zh }}</h1>
                        <account-actions kind="character" :entity="charDetail.id" :title="charDetail.zh"></account-actions>
                        <p class="entity-reading">{{ charDetail.ja }}<template v-if="charDetail.en">　{{ charDetail.en }}</template></p>
                        <div v-if="charDetail.cv_zh || horseUrlForCharacter(charDetail.id) || charDetail.role_type==='uma'" class="hero-chip-row">
                            <a v-if="voiceHrefByName(charDetail.cv_zh)" class="performer-chip voice-chip" :style="{'--chip-color':charDetail.main}" :href="voiceHrefByName(charDetail.cv_zh)" @click="animeLink($event,voiceHrefByName(charDetail.cv_zh))"><img v-if="voicePhotoByName(charDetail.cv_zh)" v-media-src="voicePhotoByName(charDetail.cv_zh)" alt=""><span>{{ charDetail.cv_zh }}</span></a>
                            <span v-else-if="charDetail.cv_zh" class="performer-chip voice-chip" :style="{'--chip-color':charDetail.main}">{{ charDetail.cv_zh }}</span>
                            <a v-if="horseUrlForCharacter(charDetail.id)" class="horse-link-chip char-proto-entry" :href="horseUrlForCharacter(charDetail.id)" @click="animeLink($event,horseUrlForCharacter(charDetail.id))"><span>原型马档案</span><svg class="racing-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></a>
                            <a v-if="charDetail.role_type==='uma'" class="horse-link-chip char-proto-entry" :href="'/zh-Hans/games/poster?mode=solo&amp;left='+encodeURIComponent(charDetail.id)"><span>制作本命海报</span><svg class="racing-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6"/></svg></a>
                        </div>
                    </div>
                    <aside v-if="horseVideosForCharacter(charDetail.id).length" class="hero-video-aside">
                        <b>原型马解说视频</b>
                        <a v-for="video in horseVideosForCharacter(charDetail.id)" :key="video.id" class="horse-link-chip" :href="'https://www.bilibili.com/video/'+video.id+'/'" target="_blank" rel="noopener">{{ video.title }}</a>
                    </aside>
                </div>
                <nav class="entity-tabs" aria-label="角色栏目">
                    <button :class="{active:charSection==='profile'}" @click="setCharSection('profile')">角色信息</button>
                    <button :class="{active:charSection==='gallery'}" @click="setCharSection('gallery')">图库</button>
                    <button :class="{active:charSection==='pedigree'}" @click="setCharSection('pedigree')">血统溯源</button>
                    <button :class="{active:charSection==='songs'}" @click="setCharSection('songs')">歌曲信息</button>
                    <button :class="{active:charSection==='anime'}" @click="setCharSection('anime')">动画出演</button>
                    <button :class="{active:charSection==='events'}" @click="setCharSection('events')">活动出演</button>
                    <button :class="{active:charSection==='news'}" @click="setCharSection('news')">相关新闻</button>
                </nav>
                <section v-show="charSection==='profile'" class="entity-section character-profile" :class="{'has-illustration':charDetail.illustration}">
                    <img v-if="charDetail.illustration" :key="charDetail.id" class="profile-illustration image-view-trigger"
                         v-media-src="charDetail.illustration" :data-original="charDetail.illustration" :alt="charDetail.zh+'全身立绘'">
                    <dl v-if="charDetail.birth || charDetail.height || charDetail.weight || charDetail.sankak" class="profile-facts">
                        <div v-if="charDetail.birth"><dt>生日</dt><dd>{{ charDetail.birth }}</dd></div>
                        <div v-if="charDetail.height"><dt>身高</dt><dd>{{ charDetail.height }}cm</dd></div>
                        <div v-if="charDetail.weight"><dt>体重</dt><dd>{{ charDetail.weight }}</dd></div>
                        <div v-if="charDetail.sankak"><dt>三围</dt><dd>{{ String(charDetail.sankak).replace(/·/g, '  ') }}</dd></div>
                    </dl>
                    <div class="c-detail-block" id="cDetailBlock"></div>
                </section>
                <section v-if="charSection==='gallery'" class="entity-section character-gallery" aria-label="角色图库">
                    <div v-if="characterGallery.loading" class="ui-state ui-state-loading" role="status">图库加载中</div>
                    <content-state v-else-if="characterGallery.error" state="error" subject="角色图库" :retry="true" @retry="loadCharacterGallery(charDetail.id, true)"></content-state>
                    <content-state v-else-if="!galleryGroups.length" state="uncollected" subject="角色图库"></content-state>
                    <template v-else>
                      <section v-for="group in galleryGroups" :key="group.key" class="art-section" :data-art="group.key">
                        <h2>{{group.label}}</h2>
                        <div v-for="part in group.parts" :key="part.key" class="art-series" :class="{'is-mini':part.name==='迷你角色'}">
                          <h3 v-if="part.name && group.key!=='story'">{{part.name}}</h3>
                          <button v-if="group.key==='story'" type="button" class="art-reveal"
                            :aria-expanded="!!galleryRevealed[part.key]" @click="galleryRevealed[part.key]=!galleryRevealed[part.key]">
                            <strong>{{part.name}}</strong><span>{{galleryRevealed[part.key]?'收起':'查看剧情图'}}</span>
                          </button>
                          <div v-if="group.key!=='story'||galleryRevealed[part.key]" class="art-grid">
                            <figure v-for="item in part.items" :key="item.id" class="art-plate" :class="{'is-tall':item.height>item.width*1.1}">
                              <button v-if="galleryRevealed['error:'+item.id]" type="button" class="art-retry"
                                @click="delete galleryRevealed['error:'+item.id]">重新载入图片</button>
                              <button v-else type="button" class="image-view-trigger art-image" :aria-label="'放大查看'+item.label">
                                <img v-gallery-preview :key="item.url" :data-thumb="item.thumb" :data-srcset="item.srcset" :data-sizes="item.sizes"
                                  :data-original="item.url" :data-source="item.sourceUrl || null" :data-published="item.published || null"
                                  :width="item.width" :height="item.height" :alt="item.label" loading="lazy" decoding="async"
                                  @error="galleryRevealed['error:'+item.id]=true">
                              </button>
                              <figcaption v-if="group.key!=='story'">{{item.label}}</figcaption>
                            </figure>
                          </div>
                        </div>
                      </section>
                    </template>
                </section>
                <section v-if="charSection==='pedigree'" class="pedigree-section">
                    <div v-if="!charHasPedigree || pedigreeStatus==='uncollected'" class="entity-section">
                        <content-state :state="charPedigreeApplicable ? 'uncollected' : 'not_applicable'" subject="血统资料"></content-state>
                    </div>
                    <div v-else-if="pedigreeStatus==='loading' || pedigreeStatus==='idle'" class="ui-state ui-state-loading" role="status">血统关系加载中</div>
                    <content-state v-else-if="pedigreeStatus==='error'" state="error" subject="血统关系" :retry="true" @retry="retryPedigree"></content-state>
                    <div v-else id="cCharBlood"></div>
                </section>
                <section v-if="charSection==='songs'" class="entity-section">
                    <div v-if="appearanceIsLoading('character',charDetail.id)" class="ui-state ui-state-loading">歌曲信息加载中</div>
                    <content-state v-else-if="appearanceError('character',charDetail.id)" state="error" subject="歌曲信息" :retry="true" @retry="retryAppearance('character',charDetail.id)"></content-state>
                    <div v-else-if="charAppearance.songs.length" class="relation-song-list">
                        <ui-disclosure v-for="song in charAppearance.songs" :key="song.song_id" class="relation-song-row" :open="expandedRelationSongId===song.song_id" @toggle="toggleRelationSong(song.song_id)">
                            <template #leading><img v-if="(relationSong(song)||{}).cover" v-media-src="coverThumb((relationSong(song)||{}).cover,112)" alt=""><span v-else class="song-cover-fallback" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M9 18V6l10-2v12M9 10l10-2"/><circle cx="6" cy="18" r="3"/><circle cx="16" cy="16" r="3"/></svg></span></template><template #title><b>{{ song.name }}</b></template>
                            <div class="relation-song-detail">
                                <section v-for="version in relationSongVersions(song,'character',charDetail.id)" :key="version.id" class="relation-version">
                                    <header><a class="text-link" :href="routes.songs(song.song_id)" @click="animeLink($event,$event.currentTarget.href)">{{ version.title }}</a><span>{{ version.version_label || '原始版本' }}</span></header>
                                    <div v-for="release in version.releases" @contextmenu="music.menu($event,music.trackFor(relationSong(song),version,release))" @dblclick="music.play(music.trackFor(relationSong(song),version,release))" :key="release.album_id+'-'+release.track_number" class="relation-release">
                                        <a class="album-inline" :href="release.album_id ? routes.albums(release.album_id) : routes.query(routes.albums(),{q:release.album_name})" @click="internalLink($event, () => openAlbumFromSong({version:version,release:release}))"><img v-media-src="coverThumb(release.cover,88)" alt="" @error="onCatalogImageError($event)"><span><b>{{ release.album_name }}</b><span class="secondary-line">{{ release.release_date || '日期待补' }}　{{ release.catalog || release.type }}</span></span></a>
                                        <div class="performer-chip-list compact"><a v-for="vocalist in relationReleaseVocalists(release,'character',charDetail.id)" :key="vocalist.voice_actor_id+'-'+(vocalist.character_id || '')" class="performer-chip voice-chip" :style="{'--chip-color':(vocalist.character && vocalist.character.color_main) || '#3157ed'}" :href="routes.voiceActors(vocalist.voice_actor_id)" @click="internalLink($event, () => openVoice(vocalist.voice_actor_id))"><img v-if="voicePhoto(vocalist.voice_actor_id)" v-media-src="voicePhoto(vocalist.voice_actor_id)" alt=""><span>{{ voiceName(vocalist.voice_actor_id,vocalist.voice_actor_name) }}</span></a></div>
                                        <music-more :music="music" :track="music.trackFor(relationSong(song),version,release)"/>
                                    </div>
                                </section>

                            </div>
                        </ui-disclosure>
                    </div>
                    <content-state v-else state="uncollected" subject="演唱歌曲"></content-state>
                </section>
                <section v-if="charSection==='anime'" class="entity-section">
                    <content-state v-if="animeError" state="error" subject="动画关联" :retry="true" @retry="retryAnime"></content-state>
                    <anime-participation v-else-if="characterAnimeWorks.length" :works="characterAnimeWorks" :self-character-id="charDetail.id"></anime-participation>
                    <content-state v-else state="uncollected" subject="动画出演"></content-state>
                </section>
                <section v-if="charSection==='events'" class="entity-section">
                    <div class="archive-toolbar compact"><label class="ui-search"><svg viewBox="0 0 24 24"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input type="search" v-model.trim="charHistoryQuery" aria-label="搜索活动或年份" placeholder="搜索活动或年份"></label><ui-select v-model="charHistoryKind" label="类型" :options="historyKindOptions"></ui-select></div>
                    <div v-if="appearanceIsLoading('character',charDetail.id)" class="ui-state ui-state-loading">出演记录加载中</div>
                    <content-state v-else-if="appearanceError('character',charDetail.id)" state="error" subject="出演记录" :retry="true" @retry="retryAppearance('character',charDetail.id)"></content-state>
                    <activity-history v-else-if="charHistoryEvents.length" :events="charHistoryEvents" :routes="routes" :date-label="appearanceDateLabel" :kind-label="eventKindLabel" :session-label="appearanceSessionLabel" @open="openEvent($event.event_id,$event.session_id)"></activity-history>
                    <content-state v-else-if="charHistoryQuery || charHistoryKind!=='all'" state="filtered" subject="演出活动" :clear="true" @clear="charHistoryQuery='';charHistoryKind='all'"></content-state>
                    <content-state v-else state="uncollected" subject="演出活动"></content-state>
                </section>
                <related-news v-if="charSection==='news'" type="character" :entity-id="charDetail.id"></related-news>
            </article>
        `;
