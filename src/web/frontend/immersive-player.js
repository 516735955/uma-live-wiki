import { icon, clock, createDialogFocusTrap } from '/src/web/frontend/player-icons.js';

const portrait = window.matchMedia?.('(max-width: 767px) and (orientation: portrait)');
const panels = [{id:'lyrics',label:'歌词'},{id:'info',label:'信息'},{id:'related',label:'相关'},{id:'comments',label:'评论'}];
export const ImmersivePlayer = {
  props: ['music'],
  data: () => ({
    dragX: 0,
    dragY: 0,

    scrubbing: null,
    fullscreenOwned: false,
    touch: null,
    lyrics: false,
    mobileLayout: !!portrait?.matches,
    scrolled: false,
    commentsReady: false,
    fullscreenActive: false,
    focusTrap: createDialogFocusTrap(),
  }),
  computed: {
    player() {
      return this.music.player;
    },
    ctl() {
      return this.music.controller;
    },
    current() {
      return this.player.current;
    },
    playing() {
      return this.ctl.isPlaying();
    },
    open() {
      return this.music.expanded;
    },
    views() {
      return panels.filter(item => item.id !== 'comments' || this.current?.songId);
    },
    currentView() {
      if (this.scrolled || this.music.tab === 'comments') return 'comments';
      return this.tab;
    },
    tab() {
      return ['related', 'info'].includes(this.music.tab) ? this.music.tab : 'lyrics';
    },
    sourceName() {
      return this.current?.sourceContext?.replace(/\s+\u00b7\s+/g, ' ') || '原场次';
    },
    groupTitle() {
      if (!this.current) return '';
      const label = this.current.album || '';
      return label.replace(/^『ウマ娘 プリティーダービー』\s*/, '') || label;
    },
    release() {
      return (
        this.music.version?.releases?.find((r) => r.audio_url === this.current?.url) ||
        this.music.version?.releases?.find((r) => r.album_id === this.current?.albumId)
      );
    },
    relatedGroups() {
      const versions = [],
        album = [];
      for (const row of this.music.related) (row.songId === this.current.songId ? versions : album).push(row);
      return [
        { label: '其他版本', rows: versions },
        { label: '同专辑曲目', rows: album },
      ].filter((group) => group.rows.length);
    },
    lyricPreview() {
      if (!this.mobileLayout || this.lyrics) return null;
      const lyric = this.music.version?.lyrics;
      const rows = lyric?.timings?.filter(row => row.line_id);
      if (!rows?.length) return lyric?.lines?.length ? { text: '查看歌词' } : null;
      const now = this.progress.position * 1000;
      let active = rows[0];
      for (const row of rows) {
        const start = Number(row.start ?? row.start_ms ?? row.time ?? 0);
        if (start <= now) active = row;
        else break;
      }
      const text = lyric.lines?.[lyric.line_ids?.indexOf(active.line_id)] || active.text;
      if (!text) return null;
      return { text };
    },
    armAngle() {
      // In the SVG coordinate space, move the stylus along the arm's arc at a constant radial pitch.
      const { position, percent } = this.progress;
      if (!this.playing && !position && this.scrubbing == null) return -32;
      const radius = (0.47 - 0.13 * percent / 100) * 300 / 0.645;
      const pivotToCenter = 297.89;
      const arm = 235.08;
      const sweep = Math.acos((pivotToCenter ** 2 + arm ** 2 - radius ** 2) / (2 * pivotToCenter * arm));
      return 33.99 - sweep * 180 / Math.PI;
    },
    progress() {
      const duration = this.player.duration || this.current?.durationMs / 1000 || 0;
      const position = this.scrubbing ?? (this.player.pendingSeek || this.player.currentTime);
      return { duration, position, percent: duration ? Math.min(100, (position / duration) * 100) : 0 };
    },
  },
  mounted() {
    portrait?.addEventListener('change', this.updateLayout);
    document.addEventListener('keydown', this.key);
    document.addEventListener('fullscreenchange', this.fullscreenChanged);
  },
  beforeUnmount() {
    portrait?.removeEventListener('change', this.updateLayout);
    document.removeEventListener('keydown', this.key);
    document.removeEventListener('fullscreenchange', this.fullscreenChanged);
    this.focusTrap.deactivate(false);
  },
  watch: {
    open(v) {
      this.scrolled = this.commentsReady = false;
      this.scrubbing = null;
      this.resetTouch();
      if (v) {
        this.lyrics = this.music.startWithLyrics || ['info', 'related'].includes(this.music.tab) || !!this.music.focusLine;
        this.$nextTick(() => {
          this.panel(this.music.tab, 'instant');
          this.focusTrap.activate(this.$refs.dialog);
        });
      } else if (this.fullscreenOwned && document.fullscreenElement === document.documentElement)
        document.exitFullscreen?.();
      if (!v) this.focusTrap.deactivate();
    },
    'music.tab'(v) {
      if (this.open) this.panel(v);
    },
    'current.songId'() {
      this.commentsReady = this.scrolled || this.music.tab === 'comments';
    },
    'current.id'() {
      this.scrubbing = null;
      if (this.open && !this.scrolled && this.music.tab !== 'comments') this.top();
    },
  },
  methods: {
    updateLayout() { this.mobileLayout = portrait.matches; },
    clock,
    key(e) {
      if (
        !this.open ||
        this.player.panelOpen ||
        document.querySelector('.track-sorting') ||
        e.defaultPrevented ||
        document.querySelector('.account-modal-backdrop') ||
        this.music.popup ||
        this.music.library.shown ||
        this.music.library.commentsTrack
      )
        return;
      if (e.key === 'Escape' && !document.fullscreenElement) {
        if (this.$refs.lyric?.settings) this.$refs.lyric.dismissSettings();
        else if (this.tab !== 'lyrics') this.change('lyrics');
        else if (this.scrolled) this.top();
        else this.music.close();
      }
    },

    updatePosition(event) {
      const position = Number(event.target.value);
      if (this.scrubbing == null) this.music.seek(position);
      else this.scrubbing = position;
    },
    finishSeek() {
      if (this.scrubbing != null) this.music.seek(this.scrubbing);
      this.scrubbing = null;
    },
    panel(tab, behavior = this.motion()) {
      if (tab === 'comments') {
        this.commentsReady = true;
        this.$nextTick(() =>
          this.$refs.scroll?.scrollTo({
            top: this.$refs.body?.offsetHeight || 0,
            behavior,
          }),
        );
      } else if (['info', 'related'].includes(tab) || (tab === 'lyrics' && this.scrolled)) {
        this.lyrics = true;
        this.top();
      }
    },
    motion() {
      return matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';
    },
    top() {
      this.$refs.scroll?.scrollTo({ top: 0, behavior: this.motion() });
    },
    comments() {
      if (this.music.tab === 'comments') this.panel('comments');
      else this.music.tab = 'comments';
    },
    change(tab) {
      this.music.tab = tab;
      if (tab === 'comments') {
        this.panel('comments');
        return;
      }
      if (tab === 'record') {
        this.music.tab = 'lyrics';
        this.lyrics = false;
        this.scrolled = false;
        this.top();
        return;
      }
      this.lyrics = true;
      this.scrolled = false;
      this.top();
      this.$nextTick(() => this.$refs.lyric?.reveal(this.$refs.lyric.focused, true));
    },
    summaryAction() {
      if (this.scrolled || this.music.tab === 'comments') return this.top();
      if (this.mobileLayout && this.lyrics) return this.change('record');
      this.change('info');
    },
    onScroll(event) {
      const top = event.target.scrollTop;
      if (top > 0) this.commentsReady = true;
      this.scrolled = top > 110;
      if (top < 4 && this.music.tab === 'comments') this.music.tab = 'lyrics';
    },
    fullscreenChanged() {
      this.fullscreenActive = !!document.fullscreenElement;
      if (!this.fullscreenActive) this.fullscreenOwned = false;
    },
    flip() {
      if (this.mobileLayout && this.$refs.record?.offsetWidth) {
        this.change('lyrics');
        return;
      }
      this.ctl.togglePlay();
    },
    resetTouch() {
      this.touch = null;
      this.dragX = this.dragY = 0;
    },
    swipeMove(event) {
      if (!this.touch || this.touch.top > 4 || !event.touches.length) return;
      const dx = event.touches[0].clientX - this.touch.x,
        dy = event.touches[0].clientY - this.touch.y;
      if (Math.abs(dx) > Math.abs(dy) * 1.4 && this.player.queue.length > 1 && this.$refs.record?.offsetWidth)
        this.dragX = dx * 0.58;
      else if (dy > 0 && Math.abs(dx) < dy * 0.6) this.dragY = dy * 0.58;
    },
    swipeStart(event) {
      this.resetTouch();
      if (
        event.touches.length !== 1 ||
        event.target.closest('button:not(.mi-vinyl),input,select,textarea,.ml-lines,.mi-pop,.mi-list')
      )
        return;
      const p = event.touches[0];
      this.touch = { x: p.clientX, y: p.clientY, top: this.$refs.scroll.scrollTop };
    },
    swipeEnd(event) {
      const start = this.touch;
      this.resetTouch();
      if (!start || start.top > 4) return;
      const p = event.changedTouches[0],
        dx = p.clientX - start.x,
        dy = p.clientY - start.y;
      if (this.player.queue.length > 1 && Math.abs(dx) > 64 && Math.abs(dx) > Math.abs(dy) * 1.4)
        dx < 0 ? this.ctl.next() : this.ctl.previous();
      else if (dy > 90 && Math.abs(dx) < dy * 0.6) this.music.close();
    },
    sample(e) {
      if (e.target === this.$refs.cover) this.music.sampleCover(e.target);
    },
    async fullscreen() {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else {
          await document.documentElement.requestFullscreen();
          this.fullscreenOwned = true;
        }
      } catch {
        this.music.notify('当前浏览器无法切换全屏');
      }
    },
  },
  template: `<Teleport to="body"><Transition name="mi-rise">
   <section v-if="open && current" ref="dialog" tabindex="-1" class="mi-player" role="dialog" aria-modal="true" aria-label="正在播放" :class="{'show-words':lyrics,'has-scrolled':scrolled,'mi-drag':touch}"
     :style="{...music.lighting,'--drag-x':dragX+'px','--drag-y':dragY+'px'}"
     @touchstart.passive="swipeStart" @touchmove.passive="swipeMove" @touchend="swipeEnd" @touchcancel="resetTouch">
    <Transition name="mi-wash">
      <img v-if="current.cover" :key="current.cover" ref="cover" class="mi-bg" v-media-src="current.cover" alt="" @load="sample">
    </Transition>
    <header class="mi-header">
      <button aria-label="收起播放器" title="收起播放器" @click="music.close()">${icon('minimize')}</button>
      <button class="mi-summary" :aria-label="scrolled?'回到播放页':mobileLayout && lyrics?'回到唱片':'歌曲信息'" @click="summaryAction">
        <img v-if="current.cover" v-media-src="current.cover" alt="">
        <span><b class="mi-singers" v-credit-scroll :key="'title-'+current.id"><span>{{current.name}}</span></b><small class="mi-singers" v-credit-scroll :key="current.id"><span>{{music.singerLine}}</span></small></span>
      </button>
      <button class="mi-full" :title="fullscreenActive?'退出全屏':'全屏'" :aria-label="fullscreenActive?'退出全屏':'全屏'" @click="fullscreen"><music-icon :name="fullscreenActive?'restore':'fullscreen'"/></button>
      <button v-if="mobileLayout && lyrics && !scrolled" class="mi-header-tools" aria-label="切换唱片" title="切换唱片" @click="change('record')"><music-icon name="album"/></button>
      <button v-if="current.songId && (!mobileLayout || !lyrics || scrolled)" class="mi-share" aria-label="分享歌曲" title="分享歌曲" @click="music.share(current)">${icon('share')}</button>
      <nav v-if="!mobileLayout" class="mi-view-tabs" role="tablist" aria-label="播放页视图">
        <button v-for="item in views" :key="item.id" role="tab" :aria-selected="currentView===item.id" @click="change(item.id)">{{item.label}}</button>
      </nav>
    </header>
    <div class="mi-scroll" ref="scroll" @scroll.passive="onScroll">
      <div class="mi-stage" ref="body">
        <div class="mi-left">
          <button ref="record" class="mi-vinyl" :class="{spinning:player.status==='playing'}" @click="flip" aria-label="唱片" :title="mobileLayout?'查看歌词':playing?'暂停':'播放'">
            <div class="mi-disc"><img v-if="current.cover" v-media-src="current.cover" :key="current.id" :alt="current.name"><i></i></div>
            <svg class="mi-arm" viewBox="0 0 300 270" aria-hidden="true">
              <defs><linearGradient id="armSteel" x1="0" y1="0" x2=".9" y2=".15">
                <stop stop-color="#666873"/><stop offset=".23" stop-color="#faf9fa"/><stop offset=".63" stop-color="#cccdd1"/><stop offset="1" stop-color="#70717b"/>
              </linearGradient><radialGradient id="armBearing"><stop stop-color="#fff"/><stop offset=".72" stop-color="#cdccd0"/><stop offset=".9" stop-color="#737378"/><stop offset="1" stop-color="#eee"/></radialGradient></defs>
              <circle cx="49" cy="37" r="32" fill="#0004"/><circle cx="49" cy="37" r="27" fill="#26262b" stroke="#eee8"/>
              <circle cx="49" cy="37" r="24" fill="#111116" stroke="#aaaab2" stroke-width="1.6" stroke-dasharray="1 4"/>
              <g class="mi-arm-movable" :style="{'--arm-angle':armAngle+'deg'}">
                <path fill="none" stroke="#242328" stroke-width="14" stroke-linejoin="round" d="M49 38 L76 163 L149 209"/>
                <path fill="none" stroke="url(#armSteel)" stroke-width="11" stroke-linejoin="round" d="M49 38 L76 163 L149 209"/>
                <path fill="none" stroke="#fff9" stroke-width="2" d="M45 38 L72 164 L146 211"/>
                <g transform="translate(49 37) rotate(-12)">
                  <rect x="-10" y="17" width="20" height="19" rx="3" fill="#292930" stroke="#93949b"/>
                  <path d="M-9 23H9M-9 30H9" stroke="url(#armSteel)" stroke-width="2"/>
                </g>
                <g transform="translate(144 207) rotate(32)">
                  <rect x="-16" y="-8" width="18" height="16" rx="2" fill="#27262d"/>
                  <path d="M-12-7V7M-7-7V7" stroke="#bbbcc4" stroke-width="2"/>
                  <rect y="-13" width="47" height="26" rx="4" fill="url(#armSteel)" stroke="#37373e"/>
                  <rect x="24" y="-10" width="25" height="20" rx="3" fill="#24242c"/>
                  <path d="M12-11v-11q0-3 3-3h26" stroke="#ececef" stroke-linecap="round" fill="none" stroke-width="4"/>
                  <path d="M29-6h9M29 0h9M29 6h9" stroke="#77777e" stroke-width="2"/>
                  <path d="M48-7h4v14h-4" fill="#e76b4d"/>
                  <circle cx="12" cy="-6" r="2.5" fill="#555660"/><circle cx="12" cy="6" r="2.5" fill="#555660"/>
                  <path d="M10-6h4M10 6h4" stroke="#cacace" stroke-width="1.3"/>
                </g>
              </g>
              <circle cx="49" cy="37" r="20" fill="url(#armBearing)"/><circle cx="49" cy="37" r="9" fill="#52525b" stroke="#eee"/><circle cx="49" cy="37" r="6.5" fill="url(#armSteel)"/>
            </svg>
          </button>
          <button v-if="lyricPreview && !lyrics" class="mi-lyric-preview" type="button" aria-label="打开歌词" @click="change('lyrics')">
            <span>{{lyricPreview.text}}</span>
          </button>
          <div class="mi-actions">
            <button v-if="current.songId" :aria-pressed="music.liked(current)" :class="{liked:music.liked(current)}" :title="music.liked(current)?'取消喜欢':'喜欢'" :aria-label="music.liked(current)?'取消喜欢':'喜欢'" @click="music.like(current)">${icon('heart')}</button>
            <button title="加入歌单" aria-label="加入歌单" @click="music.library.save([current])"><music-icon name="save"/></button>
            <button v-if="current.songId" aria-label="评论" title="查看评论" @click="comments">${icon('comment')}</button>
            <button title="更多操作" aria-label="更多操作" @click="music.playbackMenu($event)">${icon('more')}</button>
          </div>
        </div>
        <div class="mi-right" ref="right">
          <div class="mi-meta">
            <h1 :title="current.name"><button :disabled="!current.songId" @click="music.showSong(current)">{{current.name}}</button></h1>
            <div class="mi-byline">
              <button class="mi-artist mi-singers" v-credit-scroll :key="current.id" :title="music.singerLine" @click="change('info')"><span>{{music.singerLine}}</span></button>
              <button v-if="groupTitle" class="mi-album-name" :title="current.album" @click="music.showAlbum(current)" :disabled="!current.albumId">${icon('album')}<span>{{groupTitle}}</span></button>
            </div>
          </div>
          <div v-if="tab!=='lyrics'" class="mi-sidehead">
            <strong>{{tab==='info'?'歌曲信息':'相关歌曲'}}</strong>
            <button aria-label="返回歌词" @click="change('lyrics')">${icon('close')}</button>
          </div>
          <button v-if="music.error" @click="music.loadDetails()">{{music.error}}</button>
          <music-lyrics v-else v-show="tab==='lyrics'" ref="lyric" :music="music" :version="music.version" :song="music.song" :compact="true"/>
          <div v-if="tab==='lyrics'" class="mi-mobile-actions" aria-label="歌曲操作">
            <button v-if="current.songId" :aria-pressed="music.liked(current)" :aria-label="music.liked(current)?'取消喜欢':'喜欢'" @click="music.like(current)">${icon('heart')}</button>
            <button aria-label="加入歌单" @click="music.library.save([current])"><music-icon name="save"/></button>
            <button v-if="current.songId" aria-label="评论" @click="comments">${icon('comment')}</button>
            <button aria-label="更多操作" @click="music.playbackMenu($event)">${icon('more')}</button>
          </div>
          <div v-if="!music.error && tab==='info'" class="mi-list mi-info">
            <button v-if="current.albumId" class="mi-album" @click="music.showAlbum(current)">
              <img v-if="current.cover" v-media-src="current.cover" alt="">
              <span><b>{{groupTitle}}</b><small>{{[release?.release_date,current.discNumber?'第 '+current.discNumber+' 碟':'',current.trackNumber?'第 '+current.trackNumber+' 轨':''].filter(Boolean).join('　')}}</small></span>
            </button>
            <button v-if="current.sourceUrl" class="mi-link" @click="music.origin(current)">{{sourceName}}</button>
            <h3>演唱</h3>
            <div v-for="(v,i) in music.performers" :key="v.id+v.characterId+v.name+i" class="mi-credit mi-role">
              <a v-if="v.characterId" class="performer-chip character-chip mi-performer-chip" :style="{'--chip-color':v.color}" :href="music.routes.characters(v.characterId)" @click.prevent="music.visit(music.routes.characters(v.characterId))"><img v-if="v.characterImage" v-media-src="v.characterImage" alt=""><span>{{v.characterName||v.characterId}}</span></a>
              <span v-else class="performer-chip character-chip mi-performer-chip"><span>{{v.characterName||'歌手'}}</span></span>
              <a v-if="v.id" class="performer-chip voice-chip mi-performer-chip" :style="{'--chip-color':v.color}" :href="music.routes.voiceActors(v.id)" @click.prevent="music.openVoice(v.id)"><img v-if="v.image" v-media-src="v.image" alt=""><span>{{v.name}}</span></a>
              <span v-else class="performer-chip voice-chip mi-performer-chip"><span>{{v.name}}</span></span>
            </div>
            <p v-if="!current.vocalists?.length">{{current.artist}}</p>
            <h3 v-if="music.version?.credits?.length">创作团队</h3>
            <div v-for="c in music.version?.credits" class="mi-credit mi-creator">
              <span>{{c.role_label || c.role}}</span>
              <button :disabled="!c.creator_id" @click="music.visit(music.routes.creators(c.creator_id))">{{c.name}}</button>
            </div>
            <button v-if="music.song?.performance_count" class="mi-link" @click="music.showSong(current,'performances')">相关演出 <span>{{music.song.performance_count}} 场</span></button>
            <button v-if="current.songId" class="mi-link" @click="music.showSong(current)">查看歌曲资料</button>
          </div>
          <div v-if="!music.error && tab==='related'" class="mi-list mi-related">
            <template v-for="group in relatedGroups" :key="group.label">
              <h3>{{group.label}}</h3>
              <div v-for="row in group.rows" :key="row.id" class="mi-track-row" @contextmenu.prevent="music.menu($event,row)">
                <button class="mi-track" @click="music.play(row);change('lyrics')">
                  <img v-if="row.cover" v-media-src="row.cover" alt="">
                  <span><b>{{row.name}}</b><small>{{row.artist}}</small></span>
                  <time v-if="row.durationMs">{{clock(row.durationMs/1000)}}</time>
                </button>
                <music-more :music="music" :track="row"/>
              </div>
            </template>
            <button v-if="music.relatedError" @click="music.loadRelated()">{{music.relatedError}}</button>
            <p v-else-if="music.relatedLoading || music.loading">正在载入曲目</p>
            <p v-else-if="!music.related.length">暂无相关录音</p>
          </div>
        </div>
      </div>
      <div v-if="current.songId" ref="comments" class="mi-comments"><song-comments v-if="commentsReady" :key="current.songId" :song-id="current.songId" :music="music" @jump="top"/></div>
    </div>
    <footer class="mi-footer">
      <div v-if="player.error" class="mi-alert">{{player.error.replace(/。$/, '')}} <button @click="ctl.retry()">重试</button></div>
      <div class="mi-progress">
        <span>{{clock(progress.position)}}</span>
        <input aria-label="播放进度" type="range" min="0" :max="progress.duration||0" :disabled="!progress.duration" step=".1" :value="progress.position"
          :style="{'--progress':progress.percent+'%','--buffer':Math.min(100,(player.buffered||0)/(progress.duration||1)*100)+'%'}"
          @pointerdown="scrubbing=player.currentTime" @pointerup="finishSeek" @pointercancel="scrubbing=null" @change="finishSeek" @input="updatePosition">
        <span>{{clock(progress.duration)}}{{player.sourceStatus==='preview'?' 试听':''}}</span>
      </div>
      <button class="mi-timer" v-if="music.sleepText" aria-label="修改定时关闭" @click="music.playbackMenu($event,'sleep')"><music-icon name="timer"/>{{music.sleepText}}</button>
      <music-transport :music="music"/>
    </footer>
   </section>
  </Transition></Teleport>`,
};
