import { paths } from '/src/web/frontend/player-icons.js';

export const MusicIcon = {
  props: ['name', 'filled'],
  setup: () => ({ paths }),
  template: `<svg width="20" height="20" viewBox="0 0 24 24" :fill="filled?'currentColor':'none'" stroke="currentColor" :stroke-width="name==='more'?3.5:1.65" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path :d="paths[name]" :fill="filled?'currentColor':'none'"/></svg>`,
};

export const MusicMore = {
  props: ['track', 'tracks', 'music', 'actions'],
  template: `<button v-if="track" class="music-more" type="button" aria-label="更多操作" title="更多操作" @click.stop="music.menu($event,track,tracks,actions)" @contextmenu.prevent.stop="music.menu($event,track,tracks,actions)"><music-icon name="more"/></button>`,
};

export const MusicRow = {
  props: ['music', 'track', 'tracks', 'index', 'song', 'query', 'actions'],
  data: () => ({ timer: null, held: false, all: false }),
  computed: {
    current() {
      return this.track.url && this.music.player.current?.url === this.track.url;
    },
    selected() {
      return this.music.selection.some((t) => t.id === this.track.id);
    },
    matches() {
      return this.song?.lyric_matches || [];
    },
    duration() {
      return this.track.durationMs || (this.current && this.music.player.duration * 1000);
    },
  },
  methods: {
    choose(event) {
      if (this.held) {
        this.held = false;
        return;
      }
      if (!this.music.selecting && matchMedia('(max-width:760px),(pointer:coarse)').matches) return this.play();
      this.music.select(event, this.track, this.tracks, this.index);
    },
    artwork(e) {
      if (e.metaKey || e.ctrlKey || e.shiftKey) return;
      e.preventDefault();
      if (this.held || this.music.selecting) return this.choose(e);
      this.music.showSong(this.track);
    },
    start(e) {
      if (e.pointerType !== 'touch' || !e.isPrimary || e.target.closest('button')) return;
      this.held = false;
      this.timer = setTimeout(() => {
        this.held = true;
        this.music.selecting = true;
        this.music.select(e, this.track, this.tracks, this.index);
      }, 480);
    },
    stop() {
      clearTimeout(this.timer);
    },
    play() {
      this.track.url ? this.music.play(this.track, this.tracks) : this.music.showSong(this.track);
    },
    clock(ms) {
      const n = Math.floor(ms / 1000);
      return Math.floor(n / 60) + ':' + String(n % 60).padStart(2, '0');
    },
    parts(text) {
      const q = String(this.query || '').trim();
      const n = q ? text.toLowerCase().indexOf(q.toLowerCase()) : -1;
      return n < 0 ? [text] : [text.slice(0, n), text.slice(n, n + q.length), text.slice(n + q.length)];
    },
  },
  beforeUnmount() {
    this.stop();
  },
  template: `<article class="music-line" :class="{selected,current}">
    <div class="music-line-main" tabindex="0" @keydown.enter.self="play" @keydown.shift.f10.prevent="music.menu($event,track,tracks,actions)"
      @click="choose" @dblclick.self="!music.selecting && play()" @contextmenu.prevent="!held && music.menu($event,track,tracks,actions)"
      @pointerdown="start" @pointermove="stop" @pointercancel="stop" @pointerup="stop" @pointerleave="stop">
      <button class="music-index" :aria-label="music.selecting?'选择':track.url?'播放':'歌曲详情'" @click.stop="music.selecting ? choose($event) : play()">
        <span v-if="music.selecting" class="music-check"><music-icon v-if="selected" name="check"/></span>
        <template v-else><span v-if="current" class="music-eq"><i/><i/><i/></span><span v-else>{{String(index+1).padStart(2,'0')}}</span><music-icon name="play" filled="true"/></template>
      </button>
      <a class="music-art" :href="music.routes.songs(track.songId)" :aria-label="'歌曲资料 '+track.name"
        @click.stop="artwork">
        <img v-if="track.cover" v-media-src="track.cover" loading="lazy" alt="" draggable="false"><span v-else class="music-cover"><music-icon name="song"/></span>
      </a>
      <div class="music-name" @dblclick.stop="!music.selecting && play()"><strong>{{track.name}}</strong>
        <span>{{track.artist}}<template v-if="track.versionLabel && !track.name.includes(track.versionLabel)">（{{track.versionLabel}}）</template><em v-if="!track.url" class="music-unavailable">暂无音源</em></span></div>
      <button class="music-album" @click.stop="music.showAlbum(track)" :disabled="!track.albumId">{{track.album || '—'}}</button>
      <button class="music-love" :class="{liked:music.liked(track)}" aria-label="喜欢" @click.stop="music.like(track)"><music-icon name="heart" :filled="music.liked(track)"/></button>
      <span class="music-length">{{duration ? clock(duration) : !track.url ? '暂无音源' : '–:––'}}</span>
      <music-more :music="music" :track="track" :tracks="tracks" :actions="actions"/>
    </div>
    <div v-if="matches.length" class="music-hits">
      <button v-for="hit in matches.slice(0,all?matches.length:2)" :key="hit.version_id+hit.line_id" :title="hit.start_ms!=null && song.lyric_recordings?.[hit.version_id]?.audio_url?'播放这一句':'定位到歌词'" @click="music.playMatch(song,hit)">
        <time><music-icon v-if="hit.start_ms!=null && song.lyric_recordings?.[hit.version_id]?.audio_url" name="play" filled="true"/>{{hit.start_ms==null ? '第 '+hit.line+' 行' : clock(hit.start_ms)}}</time>
        <span><template v-for="(part,i) in parts(hit.text)"><mark v-if="i===1">{{part}}</mark><template v-else>{{part}}</template></template></span>
        <small>{{hit.label===song.title?'原版':hit.label}}</small>
      </button><button v-if="matches.length>2" @click="all=!all">{{all?'收起':'查看全部 '+matches.length+' 处'}}</button>
    </div>
  </article>`,
};

export const MusicMenu = {
  props: ['music'],
  data: () => ({ page: '', y: 0, drag: 0 }),
  computed: {
    panel() {
      return this.music.popup;
    },
    track() {
      return this.panel?.track;
    },
    setting() {
      return this.panel?.actions?.selection || (['rate', 'quality', 'sleep'].includes(this.page) ? this.page : '');
    },
    title() {
      return { sleep: '定时关闭', rate: '播放速度', quality: '音质' }[this.setting];
    },
    options() {
      if (!this.panel) return [];
      const m = this.music,
        { track: t, tracks, actions, items, versions, count } = this.panel;
      const one = items.length === 1,
        canPlay = items.some((row) => row.url);
      const opts = [];
      const add = (icon, label, run, group = false, disabled = false) =>
        opts.push({ icon, label, run, group, disabled });
      if (actions?.commands) {
        if (this.page === 'order') return [{ icon: 'close', label: '返回', run: '' }, ...actions.orders];
        return actions.commands;
      }
      if (this.setting) {
        const choice = (label, selected, run) => opts.push({ label, selected, run });
        if (this.setting === 'sleep') {
          choice('关闭', !m.player.sleepUntil, () => m.setSleep(0));
          choice('播完这首', m.player.sleepUntil === -1, () => m.setSleep('end'));
          for (const minutes of [10, 20, 30, 45, 60, 90])
            choice(minutes + ' 分钟', false, () => m.setSleep(minutes));
        } else if (this.setting === 'rate') {
          for (const rate of m.rates) choice(rate + '×', rate === m.player.playbackRate, () => m.rate(rate));
        } else {
          const active = m.player.actualQuality || m.player.quality;
          for (const [id, label] of Object.entries(m.qualityNames)) {
            if (m.player.qualityOptions.includes(id) || id === m.player.actualQuality)
              choice(label, id === active, () => m.controller.setQuality(id));
          }
          if (!opts.length) add('quality', m.player.qualityLoading ? '正在检查音质' : '暂时无法获取音质', null, false, true);
        }
        return opts;
      }
      if (this.page) {
        add('close', '返回', () => {
          this.page = '';
        });
        if (this.page === 'versions')
          versions.forEach((row) =>
            add('album', row.versionLabel || row.name, () => (row.url ? m.play(row) : m.showSong(row))),
          );
        else t.vocalists.filter((v) => v.id).forEach((v) => add('person', v.name, () => m.openVoice(v.id)));
        return opts;
      }
      if (actions?.nowPlaying) {
        add('timer', '定时关闭', 'sleep');
        if (matchMedia('(max-width: 950px), (pointer: coarse)').matches) {
          add('speed', '播放速度', 'rate');
          add('quality', '音质', 'quality');
          if (t.songId) add('share', '分享歌曲', () => m.share(t));
        }
        add('song', '歌曲信息', () => m.open('info'), true);
        add('album', '相关歌曲', () => m.open('related'));
        if (t.sourceUrl) add('show', '查看原场次', () => m.origin(t));
        if (t.songId) add('show', '相关演出', () => m.showSong(t, 'performances'));
        add('copy', '复制歌曲名称', () => m.copy(t.name), true);
        return opts;
      }
      if (!actions?.hero) add(
        'play',
        one ? '播放' : '播放所选 ' + items.length + ' 首',
        () => (one ? m.play(t, tracks) : m.playAll(items)),
        false,
        !canPlay,
      );
      if (!one || t.id !== m.player.current?.id) add('next', '下一首播放', () => m.next(items), false, !canPlay);
      if (one && t.songId)
        add('comment', '查看评论' + (count != null ? ' (' + count + ')' : ''), () => m.comment(t));
      if (!actions?.hero) add('save', '加入歌单', () => m.library.save(items), true);
      if (!actions?.inQueue) add('queue', '加入播放列表', () => m.enqueue(items), false, !canPlay);
      if (one) {
        if (t.songId && !actions?.hero) add('heart', m.liked(t) ? '取消喜欢' : '喜欢', () => m.like(t));
        if (t.versionId && m.liked(t) && m.library.likes.get(t.songId) !== t.versionId)
          add('heart', '将此版本设为喜欢', () => m.like(t, true));
        if (t.sourceUrl && !actions?.playlist && !actions?.remove) add('show', '查看原场次', () => m.origin(t));
        if (t.songId) add('share', '分享或复制链接', () => m.share(t), true);
        add('copy', '复制歌曲名称', () => m.copy(t.name));
        if (versions.length) add('album', '其他版本（' + versions.length + '）', 'versions', true);
        if (t.vocalists?.some((v) => v.id)) add('person', '歌手 ' + t.artist, 'artists');
        if (t.albumId) add('album', '专辑 ' + t.album, () => m.showAlbum(t));
        if (t.songId) {
          if (!actions?.hero) add('song', '歌曲资料', () => m.showSong(t));
          add('show', '相关演出', () => m.showSong(t, 'performances'));
          if (m.maintainer) add('quality', '检查音源', () => m.inspectSource(t));
        }
      }
      if (actions?.remove) add('remove', actions.label || '从列表移除', () => actions.remove(t), true);
      return opts;
    },
  },
  watch: {
    panel(value) {
      this.page = '';
      this.drag = 0;
      if (value) this.$nextTick(this.position);
    },
    options() {
      this.$nextTick(this.position);
    },
  },
  methods: {
    position() {
      const box = this.$refs.menu;
      if (!box || !this.panel) return;
      const rect = this.panel.anchor?.getBoundingClientRect();
      const anchored = rect && this.panel.actions?.commands;
      const left = anchored ? rect.right - box.offsetWidth : rect ? rect.left + (rect.width - box.offsetWidth) / 2 : this.panel.x;
      box.style.left = Math.max(8, Math.min(left, innerWidth - box.offsetWidth - 9)) + 'px';
      const surface = this.panel.anchor?.closest('.audio-dock,.mi-footer');
      const anchor = anchored
        ? (rect.bottom + box.offsetHeight + 16 <= innerHeight ? rect.bottom + 8 : rect.top - box.offsetHeight - 8)
        : surface?.getBoundingClientRect().top ?? rect?.top ?? this.panel.y;
      const top = this.setting
        ? Math.max(8, Math.min(anchor - box.offsetHeight - 8, innerHeight - box.offsetHeight - 9))
        : Math.max(8, Math.min(anchor, innerHeight - box.offsetHeight - 9));
      box.style.top = top + 'px';
    },
    runNotice() {
      const { noticeAction } = this.music;
      this.music.notice = '';
      this.music.noticeAction = null;
      noticeAction?.run();
    },
    act(opt) {
      if (typeof opt.run === 'string') {
        if (opt.run === 'quality') this.music.controller.loadQualityOptions();
        this.page = opt.run;
        this.$refs.menu.scrollTop = 0;
        return;
      }
      const back = this.page && opt.icon === 'close';
      if (!back) {
        if (this.panel.actions?.inQueue && opt.icon !== 'remove') this.music.controller.closePanel();
        this.music.dismissMenu();
      }
      opt.run();
    },
    keys(e) {
      if (!this.panel) return;
      if (e.key === 'Escape') {
        e.stopImmediatePropagation();
        this.music.dismissMenu();
      }
      if (!['ArrowDown', 'ArrowUp'].includes(e.key)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      const buttons = Array.from(this.$refs.menu.querySelectorAll('button:enabled'));
      const idx = buttons.indexOf(document.activeElement);
      buttons[(idx + (e.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length]?.focus();
    },
  },
  mounted() {
    window.addEventListener('resize', this.position);
    window.addEventListener('keydown', this.keys, true);
  },
  beforeUnmount() {
    window.removeEventListener('resize', this.position);
    window.removeEventListener('keydown', this.keys, true);
  },
  template: `<Teleport to="body"><div v-if="panel" class="music-overlay" :class="{immersive:music.expanded,setting:!!setting,commands:!!panel.actions?.commands}" @click.self="music.dismissMenu()" @contextmenu.self.prevent="music.dismissMenu()">
    <div ref="menu" class="music-context" role="menu" :aria-label="title || (panel.actions?.commands && panel.actions.label) || '歌曲操作'" @contextmenu.prevent :style="{transform:'translateY('+drag+'px)'}"
      @touchstart="y=$event.touches[0].clientY" @touchmove="drag=$refs.menu.scrollTop?0:Math.max(0,$event.touches[0].clientY-y)"
      @touchcancel="drag=0" @touchend="drag>75?music.dismissMenu():drag=0">
      <header v-if="!setting && !page"><img v-if="track.cover" v-media-src="track.cover" alt=""><div><b>{{track.name}}</b><span>{{track.artist}}</span></div></header>
      <div v-if="panel.actions?.nowPlaying && !page && !setting" class="music-jump">
        <button aria-label="后退 15 秒" @click="music.controller.seekBy(-15)"><music-icon name="back15"/></button>
        <button aria-label="前进 15 秒" @click="music.controller.seekBy(15)"><music-icon name="forward15"/></button>
      </div>
      <button v-for="(opt,i) in options" :role="opt.selected!=null?'menuitemradio':'menuitem'" :aria-checked="opt.selected" :key="i" :class="{split:opt.group,danger:opt.danger}" :disabled="opt.disabled" @click="act(opt)">
        <music-icon v-if="opt.icon" :name="opt.icon"/><span>{{opt.label}}</span>
        <music-icon v-if="opt.selected" name="check"/>
        <b v-else-if="opt.run==='sleep' && music.sleepText">{{music.sleepText}}</b>
        <b v-else-if="opt.run==='rate'">{{music.player.playbackRate}}×</b>
        <b v-else-if="opt.run==='quality'">{{music.qualityNames[music.player.actualQuality||music.player.quality]}}</b>
      </button>
    </div>
  </div><Transition><div role="status" class="music-notice" v-if="music.notice">{{music.notice}}<button v-if="music.noticeAction" @click="runNotice">{{music.noticeAction.label}}</button></div></Transition></Teleport>`,
};
