import { trackDrag } from '/src/web/frontend/track-drag.js';
import { icon, clock, createDialogFocusTrap } from '/src/web/frontend/player-icons.js';

export const PlaybackQueue = {
  props: ['music'],
  directives: { trackDrag },
  data: () => ({ confirming: false, origin: null, offset: 0, focusTrap: createDialogFocusTrap() }),
  computed: {
    player() {
      return this.music.player;
    },
    ctl() {
      return this.music.controller;
    },
  },
  mounted() {
    this.findPlaying();
    document.addEventListener('keydown', this.key, true);
    this.$nextTick(() => this.focusTrap.activate(document.querySelector('.playback-queue [role="dialog"]')));
  },
  beforeUnmount() {
    document.removeEventListener('keydown', this.key, true);
    this.focusTrap.deactivate();
  },
  watch: {
    'player.current.id'() {
      this.$nextTick(this.findPlaying);
    },
  },
  methods: {
    clock,
    key(e) {
      if (e.key !== 'Escape' || this.music.popup || this.music.library.shown || this.music.library.commentsTrack)
        return;
      e.stopImmediatePropagation();
      e.preventDefault();
      if (this.confirming) this.confirming = false;
      else this.ctl.closePanel();
    },
    begin(event) {
      if (event.touches.length === 1 && !event.target.closest('button')) this.origin = event.touches[0].clientY;
    },
    slide(event) {
      if (this.origin == null || event.touches.length !== 1) return;
      this.offset = Math.max(0, event.touches[0].clientY - this.origin);
    },
    release(event) {
      if (event.type === 'touchend' && this.offset > 70) this.ctl.closePanel();
      this.offset = 0;
      this.origin = null;
    },
    save() {
      this.ctl.closePanel();
      this.music.library.save(this.player.queue.slice());
    },
    remove(i) {
      const undo = this.ctl.removeQueueItem(i);
      if (undo) this.music.notify('已从播放列表移除', {
        label: '撤销',
        run: () => {
          if (!undo()) this.music.notify('播放列表已变化，无法撤销');
        },
      });
    },
    jump(i) {
      if (i !== this.player.queueIndex) this.ctl.playQueueAt(i);
      else if (!this.ctl.isPlaying()) this.ctl.togglePlay();
      this.ctl.closePanel();
    },
    menu(event, row) {
      this.music.menu(event, row, [], {
        inQueue: true,
        label: '从播放列表移除',
        remove: () => this.remove(this.player.queue.findIndex((t) => t.id === row.id)),
      });
    },
    findPlaying() {
      const box = this.$refs.list;
      const current = box?.querySelector('.is-playing');
      if (!current) return;
      box.scrollTop = Math.max(0, current.offsetTop - (box.clientHeight - current.offsetHeight) / 2);
    },
  },
  template: `<Teleport to="body">
    <div class="mi-pop playback-queue" :class="{immersive:music.expanded}" @click.self="ctl.closePanel()">
      <section role="dialog" aria-modal="true" aria-label="播放列表" :style="{transform:'translateY('+offset+'px)',transition:origin==null?'transform .2s ease':'none'}">
        <header @touchstart.passive="begin" @touchmove.passive="slide" @touchend="release" @touchcancel="release">
          <h2>播放列表 <span>{{player.queue.length}}</span></h2>
          <button aria-label="关闭面板" @click="ctl.closePanel()">${icon('close')}</button>
        </header>
        <div class="mi-queue-tools">
          <template v-if="confirming">
            <span>清空后将停止播放</span>
            <button @click="confirming=false">取消</button>
            <button class="mi-clear" @click="ctl.clearQueue()">确认清空</button>
          </template>
          <template v-else>
            <button @click="findPlaying">${icon('locate')} 当前播放</button>
            <button @click="save">${icon('save')} 加入歌单</button>
            <button @click="confirming=true" aria-label="清空播放列表" title="清空播放列表">${icon('remove')}</button>
          </template>
        </div>
        <ol class="mi-queue-list" ref="list" v-track-drag="ctl.moveQueueItemTo">
          <li v-for="(row,i) in player.queue" :key="row.id" :data-track-id="row.id" class="mi-track-row" :class="{'is-playing':player.queueIndex===i}" :aria-current="player.queueIndex===i?'true':undefined" @contextmenu.prevent="menu($event,row)">
            <button class="mi-track" @click="jump(i)">
              <img v-if="row.cover" v-media-src="row.cover" loading="lazy" alt="">
              <span><b>{{row.name}}</b><small>{{row.artist}}</small></span>
              <time v-if="row.durationMs">{{clock(row.durationMs/1000)}}</time>
            </button>
            <button v-if="player.queue.length>1" data-drag-handle aria-label="拖动调整顺序" title="拖动调整顺序">${icon('grip')}</button>
            <button class="music-more" aria-label="更多操作" @click="menu($event,row)"><music-icon name="more"/></button>
            <button class="mi-remove" aria-label="从播放列表移除" @click="remove(i)">${icon('close')}</button>
          </li>
        </ol>
      </section>
    </div>
  </Teleport>`,
};
