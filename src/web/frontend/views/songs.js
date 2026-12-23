export const bindings = ["coverThumb","onCatalogImageError","isActive","songCatalog","songCatalogError","songCatalogLoading","loadSongCatalog","songDetail","songSection","setSongSection","songDbQuery","songDbCurrentPage","songDbPage","songDbPageCount","songTotal","songDbPageStart","songDbPageEnd","songDbPageList","setSongDbPage","goSongDbPage","songDetailReleaseVersions","songDetailPerformances","songCreditVersions","creditRoleGroups","songSingerLabel","playableSongRelease","playCatalogSong","playSongPrimary","addSongPrimary","addSongSearchResults","songSearchQueuing","songSearchQueueNotice","playSongRelease","addSongTrack","openSong","openAlbumFromSong","openEventUrl","characterName","characterPerformanceImage","characterColor","voiceName","voicePhoto","releaseSingerLabel","songLyricVersions","songLyricsApplicable","songLyricVersionOptions","selectedSongLyricVersion","selectedSongLyricLines","songLyricVersionId","songLyricTranslation","setSongLyricVersion","expandedSongReleaseId","expandedSongCreditId","songLinkVersion","songLinkRelease","toggleSongRelease","toggleSongCredit","openCreator","openCharacter","openVoice","animeError","songAnimeRelations","retryAnime","songAnimeWorks","internalLink","routes"];
bindings.push("musicPeopleError", "loadMusicPeople");
export const template = `
            <content-state v-if="songCatalogError" state="error" subject="歌曲资料" :retry="true" @retry="loadSongCatalog()"></content-state>
            <template v-if="!songDetail">
                <div class="archive-toolbar">
                    <label class="ui-search"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/></svg><input type="search" v-model.trim="songDbQuery" aria-label="搜索曲名、版本、创作者或歌词" placeholder="搜索曲名、版本、创作者或歌词" autocomplete="off"><button v-if="songDbQuery" type="button" @click.prevent="songDbQuery=''" aria-label="清空搜索">×</button></label>
                    <div class="music-tools">
                      <button @click="music.library.open()"><music-icon name="library"/>歌单</button>
                      <button @click="music.selecting ? music.resetSelection() : music.selecting=true">{{music.selecting ? '完成' : '多选'}}</button>
                      <template v-if="music.selection.length && (music.selecting || music.selection.length>1)">
                        <button @click="music.playAll(music.selection)">播放 {{ music.selection.length }} 首</button>
                        <button @click="music.library.save(music.selection)">收藏到歌单</button>
                        <button @click="music.enqueue(music.selection)">加入队列</button>
                      </template>
                      <button v-else :disabled="songSearchQueuing || songCatalogLoading || !songTotal" @click="addSongSearchResults"><music-icon name="queue"/>全部加入</button>
                      <small v-if="songSearchQueueNotice">{{songSearchQueueNotice}}</small>
                    </div>
                </div>
                <div id="songArchiveTop" class="music-tracklist">
                    <div class="music-line-head"><span>#</span><span>标题</span><span>专辑</span><span>喜欢</span><span>时长</span></div>
                    <template v-if="songCatalogLoading && !songCatalog.songs.length">
                        <div v-for="i in 8" :key="'song-load-'+i" class="archive-card-skeleton" aria-hidden="true"><span></span><span></span></div>
                    </template>
                    <music-row v-for="(song,i) in songDbCurrentPage" :key="song.id" :index="i" :song="song" :query="songDbQuery" :track="music.songTracks[i]" :tracks="music.songTracks" :music="music"></music-row>
                    <content-state v-if="!songCatalogError && !songCatalogLoading && !songDbCurrentPage.length" :state="songDbQuery ? 'filtered' : 'uncollected'" subject="歌曲" :clear="Boolean(songDbQuery)" @clear="songDbQuery='';songDbPage=1"></content-state>
                </div>
                <div v-if="songDbCurrentPage.length" class="ui-pager"><span>{{ songDbPageStart }}–{{ songDbPageEnd }} / {{ songTotal }}</span><div><button :disabled="songDbPage<=1" @click="goSongDbPage(-1)">上一页</button><button v-for="(page,index) in songDbPageList" :key="index" :class="{active:page===songDbPage}" :disabled="page==='…'" @click="setSongDbPage(page)">{{ page }}</button><button :disabled="songDbPage>=songDbPageCount" @click="goSongDbPage(1)">下一页</button></div></div>
            </template>

            <article v-else class="entity-detail song-entity-detail">
                <div class="entity-hero music-archive-hero">
                    <div class="entity-cover album-cover-detail"><img v-media-src="coverThumb(songDetail.cover,720)" :data-original="songDetail.cover" :alt="songDetail.title" fetchpriority="high" @error="onCatalogImageError($event)"></div>
                    <div class="entity-intro">
                        <span class="entity-kind">歌曲</span>
                        <h1>{{ songDetail.title }}</h1>
                        <div class="music-tools music-hero-actions">
                            <button v-if="music.detailTrack?.url" class="primary" aria-label="播放" title="播放" @click="music.play(music.detailTrack)"><music-icon name="play" :filled="true"/></button>
                            <template v-if="music.detailTrack?.songId">
                              <button aria-label="收藏到歌单" title="收藏到歌单" @click="music.library.save([music.detailTrack])"><music-icon name="save"/></button>
                              <button :aria-pressed="music.liked(music.detailTrack)" :aria-label="music.liked(music.detailTrack)?'取消喜欢':'喜欢'" :title="music.liked(music.detailTrack)?'取消喜欢':'喜欢'" @click="music.like(music.detailTrack)">
                                <music-icon name="heart" :filled="music.liked(music.detailTrack)"/>
                              </button>
                            </template>
                            <music-more :music="music" :track="music.detailTrack" :actions="{hero:true}"/>
                            <account-actions edit-only kind="song" :entity="songDetail.id" :title="songDetail.title"></account-actions>
                        </div>
                    </div>
                </div>
                <div class="media-content">
                    <content-state v-if="musicPeopleError" state="error" subject="人物资料" :retry="true" @retry="loadMusicPeople"></content-state>
                    <nav class="entity-tabs" aria-label="歌曲栏目">
                        <button :class="{active:songSection==='releases'}" @click="setSongSection('releases')">收录信息</button>
                        <button :class="{active:songSection==='credits'}" @click="setSongSection('credits')">创作信息</button>
                        <button :class="{active:songSection==='lyrics'}" @click="setSongSection('lyrics')">歌词</button>
                        <button :class="{active:songSection==='performances'}" @click="setSongSection('performances')">出演记录</button>
                        <button :class="{active:songSection==='related'}" @click="setSongSection('related')">相关信息</button>
                    </nav>

                    <section v-if="songSection==='releases'" class="entity-section">
                    <div class="song-version-list ui-disclosure-list">
                        <ui-disclosure v-for="version in songDetailReleaseVersions" :key="version.id" :id="'recording-'+version.id" :open="expandedSongReleaseId===version.id" @toggle="toggleSongRelease(version.id)">
                            <template #title><b>{{ version.title }}</b></template>
                            <template #subtitle>{{ version.version_label || '原始版本' }}</template>
                            <table v-if="version.releases.length" class="data-table">
                                <thead><tr><th>#</th><th>专辑</th><th>发售日</th><th>歌手</th><th>操作</th></tr></thead>
                                <tbody><tr v-for="release in version.releases" @click="music.rowAction($event,music.trackFor(songDetail,version,release))" @contextmenu="music.menu($event,music.trackFor(songDetail,version,release))" @dblclick.stop="music.rowAction($event,music.trackFor(songDetail,version,release))" :key="release.album_id+'-'+release.track_number" :class="{'anime-selected-release':songLinkVersion===version.id && songLinkRelease===release.album_id}">
                                    <td data-label="#">{{ release.track_number }}</td>
                                    <td data-label="专辑"><a class="album-inline" :href="release.album_id ? routes.albums(release.album_id) : routes.query(routes.albums(),{q:release.album_name})" @click="internalLink($event, () => openAlbumFromSong({version:version,release:release}))"><img v-media-src="coverThumb(release.cover,96)" alt="" @error="onCatalogImageError($event)"><span><b>{{ release.album_name }}</b><span class="secondary-line">{{ release.catalog || release.type }}</span></span></a></td>
                                    <td data-label="发售日">{{ release.release_date || '—' }}</td>
                                    <td data-label="歌手" :class="{'no-vocalists':!release.vocalists.length && !releaseSingerLabel(version,release)}"><div v-if="release.vocalists.length" class="performer-chip-list compact"><a v-for="vocalist in release.vocalists" :key="vocalist.voice_actor_id" class="performer-chip voice-chip" :style="{'--chip-color':(vocalist.character && vocalist.character.color_main) || '#3157ed'}" :href="routes.voiceActors(vocalist.voice_actor_id)" @click="internalLink($event, () => openVoice(vocalist.voice_actor_id))"><img v-if="voicePhoto(vocalist.voice_actor_id)" v-media-src="voicePhoto(vocalist.voice_actor_id)" alt=""><span>{{ voiceName(vocalist.voice_actor_id,vocalist.voice_actor_name) }}</span></a></div><span v-else-if="releaseSingerLabel(version,release)">{{ releaseSingerLabel(version,release) }}</span><span v-else>—</span></td>
                                    <td data-label="操作"><music-more :music="music" :track="music.trackFor(songDetail,version,release)"/></td>
                                </tr></tbody>
                            </table>
                        </ui-disclosure>
                        <content-state v-if="!songDetailReleaseVersions.length" state="uncollected" subject="正式音源收录"></content-state>
                    </div>
                    </section>

                    <section v-else-if="songSection==='credits'" class="entity-section song-credit-section">
                        <div v-if="songCreditVersions.length" class="song-credit-list">
                            <div class="song-credit-original">
                                <div v-if="!songCreditVersions[0].is_original" class="section-toolbar"><span class="credit-role-tag">{{ songCreditVersions[0].credit_heading }}</span></div>
                                <song-credit-ledger :groups="creditRoleGroups(songCreditVersions[0])"></song-credit-ledger>
                            </div>
                            <div v-if="songCreditVersions.length > 1" class="song-credit-variants ui-disclosure-list">
                            <ui-disclosure v-for="version in songCreditVersions.slice(1)" :key="version.id" class="song-credit-version" :open="expandedSongCreditId===version.id" @toggle="toggleSongCredit(version.id)">
                                <template #title><b>{{ version.credit_heading }}</b></template>
                                <song-credit-ledger :groups="creditRoleGroups(version)"></song-credit-ledger>
                            </ui-disclosure>
                            </div>
                        </div>
                        <content-state v-else state="uncollected" subject="创作资料"></content-state>
                    </section>

                    <section v-else-if="songSection==='lyrics'" class="entity-section song-lyrics-section">
                        <template v-if="songLyricVersions.length">
                            <div class="lyrics-toolbar">
                                <ui-select v-model="songLyricVersionId" label="录音版本" :options="songLyricVersionOptions" @change="setSongLyricVersion"></ui-select>
                            </div>
                            <music-lyrics :music="music" :version="selectedSongLyricVersion" :song="songDetail"/>
                        </template>
                        <content-state v-else-if="!songLyricsApplicable" state="not_applicable" subject="歌词" reason="该内容为纯音乐或对白、谈话，无歌曲歌词"></content-state>
                        <content-state v-else state="uncollected" subject="歌词"></content-state>
                    </section>

                    <section v-else-if="songSection==='performances'" class="entity-section">
                    <table v-if="songDetailPerformances.length" class="data-table song-performance-table">
                        <colgroup><col style="width:13%"><col style="width:30%"><col style="width:12%"><col style="width:45%"></colgroup>
                        <thead><tr><th>日期</th><th>活动与场次</th><th>版本</th><th>赛马娘角色</th></tr></thead>
                        <tbody><tr v-for="row in songDetailPerformances" :key="row.performance.session_id+'-'+row.performance.performance_index">
                            <td data-label="日期">{{ row.performance.session_date || row.performance.event_date || '—' }}</td>
                            <td data-label="活动与场次"><a class="text-link stacked" :href="row.performance.event_url" @click="internalLink($event, () => openEventUrl(row.performance.event_url))"><b>{{ row.performance.event_title }}</b><span class="secondary-line">{{ row.performance.session_label }}<template v-if="row.display_no">　第 {{ row.display_no }} 首</template></span></a></td>
                            <td data-label="版本">{{ (row.performance.performance_variant && (row.performance.performance_variant.label || row.performance.performance_variant.title)) || row.version.version_label || '原始版本' }}</td>
                            <td data-label="赛马娘角色"><div v-if="row.character_ids.length" class="performer-chip-list compact song-performance-cast"><a v-for="characterId in row.character_ids" :key="characterId" class="performer-chip character-chip" :style="{'--chip-color':characterColor(characterId)}" :href="routes.characters(characterId)" @click="internalLink($event,()=>openCharacter(characterId))"><img v-if="characterPerformanceImage(characterId)" v-media-src="characterPerformanceImage(characterId)" alt=""><span>{{ characterName(characterId) }}</span></a></div><span v-else>—</span></td>
                        </tr></tbody>
                    </table>
                    <content-state v-else state="uncollected" subject="演出记录"></content-state>
                    </section>

                    <template v-else-if="songSection==='related'">
                        <section class="entity-section anime-crosslink-section">
                            <div class="section-toolbar"><span class="credit-role-tag">动画关联</span></div>
                            <content-state v-if="animeError" state="error" subject="动画关联" :retry="true" @retry="retryAnime"></content-state>
                            <anime-participation v-else-if="songAnimeRelations.length" :works="songAnimeWorks" section="music"></anime-participation>
                            <content-state v-else state="uncollected" subject="动画关联"></content-state>
                        </section>
                        <related-news type="song" :entity-id="songDetail.id"></related-news>
                    </template>
                </div>
            </article>
        `;
