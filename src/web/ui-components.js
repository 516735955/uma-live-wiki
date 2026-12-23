(function () {
  'use strict';

  let sequence = 0;
  function searchText(value) {
    var shared = window.UmaSearch;
    return shared ? shared.fields(value) : String(value || '').normalize('NFKC').toLowerCase().replace(/[\s　]+/g, ' ').trim();
  }
  function scrollBehavior() { return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'; }
  const addedTimers = new WeakMap();
  function cancelAdded(target) { window.clearTimeout(addedTimers.get(target)); addedTimers.delete(target); }
  function flashAdded(target, update) {
    cancelAdded(target);
    update(true);
    addedTimers.set(target, window.setTimeout(() => { addedTimers.delete(target); update(false); }, 900));
  }
  const UiSelect = {
    props: {
      modelValue: { type: [String, Number], default: '' },
      options: { type: Array, default: function () { return []; } },
      label: { type: String, default: '' },
      floating: { type: Boolean, default: false },
      menuMinWidth: { type: Number, default: 0 },
      menuClass: { type: String, default: '' },
      ariaLabel: { type: String, default: '' },
      triggerLabel: { type: String, default: '' }
    },
    emits: ['update:modelValue', 'change', 'open'],
    data: function () {
      sequence += 1;
      return { open: false, activeIndex: -1, groupValue: null, menuShift: 0, menuAbove: false, menuHeight: 286, menuX: 0, menuY: 0, menuWidth: 0, listId: 'ui-select-' + sequence };
    },
    computed: {
      selectedOption: function () {
        const value = String(this.modelValue);
        return this.options.flatMap(option => [option, ...(option.children || [])]).find(function (option) {
          return String(option.value) === value;
        }) || this.options.find(option => !option.disabled) || { label: '' };
      },
      group: {
        get() { return this.options.find(option => String(option.value) === this.groupValue && option.children) || null; },
        set(option) { this.groupValue = option ? String(option.value) : null; }
      },
      visibleOptions: function () { return this.group ? this.group.children : this.options; },
      menuStyle() {
        const style = { transform: 'translateX(' + this.menuShift + 'px)', maxWidth: 'calc(100vw - 16px)', maxHeight: this.menuHeight + 'px' };
        return this.floating
          ? { ...style, position: 'fixed', left: this.menuX + 'px', right: 'auto', top: this.menuY + 'px', bottom: 'auto', width: this.menuWidth + 'px', zIndex: 1000 }
          : { ...style, top: this.menuAbove ? 'auto' : undefined, bottom: this.menuAbove ? 'calc(100% + 7px)' : undefined };
      }
    },
    watch: {
      options: { deep: true, handler() { if (this.open) { this.activeIndex = this.initialIndex(); this.positionMenu(); } } },
      modelValue() { if (this.open) this.activeIndex = this.initialIndex(); }
    },
    mounted: function () {
      document.addEventListener('pointerdown', this.onOutside);
      window.addEventListener('resize', this.positionMenu);
      window.addEventListener('scroll', this.onScroll, true);
      window.visualViewport?.addEventListener('resize', this.positionMenu);
      window.visualViewport?.addEventListener('scroll', this.positionMenu);
    },
    beforeUnmount: function () {
      document.removeEventListener('pointerdown', this.onOutside);
      window.removeEventListener('resize', this.positionMenu);
      window.removeEventListener('scroll', this.onScroll, true);
      window.visualViewport?.removeEventListener('resize', this.positionMenu);
      window.visualViewport?.removeEventListener('scroll', this.positionMenu);
    },
    methods: {
      initialIndex: function () {
        const selected = this.visibleOptions.findIndex(option => !option.disabled && String(option.value) === String(this.modelValue));
        return selected >= 0 ? selected : this.visibleOptions.findIndex(option => !option.disabled);
      },
      positionMenu: function () {
        if (!this.open) return;
        this.$nextTick(() => {
          if (!this.open || !this.$refs.trigger || !this.$refs.menu) return;
          const trigger = this.$refs.trigger.getBoundingClientRect();
          const viewport = window.visualViewport;
          const height = viewport?.height || window.innerHeight, top = viewport?.offsetTop || 0;
          const below = top + height - trigger.bottom - 16, above = trigger.top - top - 16;
          this.menuAbove = below < 180 && above > below;
          this.menuHeight = Math.max(40, Math.min(286, window.innerWidth <= 700 ? height * .52 : 286, this.menuAbove ? above : below));
          if (this.floating) {
            this.menuX = trigger.left;
            this.menuWidth = Math.max(trigger.width, this.menuMinWidth);
            this.menuY = this.menuAbove ? Math.max(top + 8, trigger.top - this.menuHeight - 7) : trigger.bottom + 7;
          }
          this.menuShift = 0;
          this.$nextTick(() => {
            if (!this.open || !this.$refs.menu) return;
            const rect = this.$refs.menu.getBoundingClientRect();
            const left = viewport?.offsetLeft || 0;
            const right = left + (viewport?.width || document.documentElement.clientWidth);
            this.menuShift = rect.right > right - 8 ? right - 8 - rect.right : rect.left < left + 8 ? left + 8 - rect.left : 0;
            this.revealActive();
          });
        });
      },
      revealActive: function () {
        this.$nextTick(() => {
          const menu = this.$refs.menu;
          const option = menu?.querySelectorAll('[role="option"]')[this.activeIndex];
          if (option && menu) {
            const bounds = option.getBoundingClientRect(), container = menu.getBoundingClientRect();
            if (bounds.top < container.top) menu.scrollTop -= container.top - bounds.top;
            else if (bounds.bottom > container.bottom) menu.scrollTop += bounds.bottom - container.bottom;
          }
        });
      },
      back: function () {
        this.group = null;
        this.activeIndex = this.initialIndex();
        this.$refs.trigger?.focus();
        this.revealActive();
        this.positionMenu();
      },
      onOutside: function (event) {
        if (this.open && !this.$el.contains(event.target) && !this.$refs.menu?.contains(event.target)) this.close();
      },
      onScroll(event) { if (this.floating && !this.$refs.menu?.contains(event.target)) this.positionMenu(); },
      close: function (restoreFocus = false) { this.open = false; this.activeIndex = -1; this.group = null; if (restoreFocus) this.$refs.trigger?.focus(); },
      toggle: function () {
        if (this.open) { this.close(); return; }
        this.open = true;
        this.$emit('open');
        this.group = this.options.find(option => (option.children || []).some(child => String(child.value) === String(this.modelValue))) || null;
        this.activeIndex = this.initialIndex();
        this.positionMenu();
      },
      choose: function (option) {
        if (!option || option.disabled) return;
        if (option.children) { this.group = option; this.activeIndex = this.initialIndex(); this.$refs.trigger?.focus(); this.positionMenu(); return; }
        this.$emit('update:modelValue', option.value);
        this.$emit('change', option.value);
        this.close();
        this.$nextTick(() => {
          if (this.$refs.trigger) this.$refs.trigger.focus({ preventScroll: this.floating });
        });
      },
      onKeydown: function (event) {
        if (event.key === 'Escape' && this.open) { event.preventDefault(); event.stopPropagation(); this.close(true); return; }
        if (event.key === 'Tab') { if (this.$refs.menu?.contains(document.activeElement)) this.$refs.trigger?.focus(); this.close(); return; }
        if (event.key === 'ArrowLeft' && this.group) { event.preventDefault(); this.back(); return; }
        if (event.key === 'ArrowRight' && this.open) { event.preventDefault(); const option = this.visibleOptions[this.activeIndex]; if (option?.children) this.choose(option); return; }
        if (this.open && ['Home', 'End'].includes(event.key)) {
          event.preventDefault();
          const indices = this.visibleOptions.flatMap((option, index) => option.disabled ? [] : [index]);
          this.activeIndex = event.key === 'Home' ? indices[0] : indices.at(-1);
          this.revealActive(); return;
        }
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          if (!this.open) this.toggle();
          else this.choose(this.visibleOptions[this.activeIndex]);
          return;
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
        event.preventDefault();
        if (!this.visibleOptions.some(function (option) { return !option.disabled; })) return;
        if (!this.open) { this.toggle(); return; }
        const direction = event.key === 'ArrowDown' ? 1 : -1;
        const total = this.visibleOptions.length;
        if (!total) return;
        let next = this.activeIndex < 0 ? 0 : this.activeIndex;
        do { next = (next + direction + total) % total; } while (this.visibleOptions[next] && this.visibleOptions[next].disabled);
        this.activeIndex = next;
        this.revealActive();
      }
    },
    template: `
      <div class="ui-select-control" :class="{open:open}">
        <span v-if="label" class="ui-select-label">{{ label }}</span>
        <button ref="trigger" class="ui-select-trigger" type="button" role="combobox" aria-autocomplete="none" aria-haspopup="listbox" :aria-label="ariaLabel || label" :aria-expanded="open" :aria-controls="listId" :aria-activedescendant="open && activeIndex>=0 ? listId+'-option-'+activeIndex : undefined" @click="toggle" @keydown="onKeydown">
          <span>{{ triggerLabel || selectedOption.label }}</span>
          <svg viewBox="0 0 20 20" aria-hidden="true"><path d="m6 8 4 4 4-4"/></svg>
        </button>
        <teleport to="body" :disabled="!floating"><div ref="menu" v-show="open" :id="listId" class="ui-select-menu" :class="menuClass" :style="menuStyle" role="listbox" @keydown="onKeydown">
          <button v-if="group" class="ui-select-back" type="button" @click="back">返回{{ label }}　{{ group.label }}</button>
          <button v-for="(option,index) in visibleOptions" :id="listId+'-option-'+index" :key="String(option.value)" type="button" role="option" tabindex="-1" :disabled="option.disabled" :aria-selected="String(option.value)===String(modelValue)" :class="{selected:String(option.value)===String(modelValue),active:index===activeIndex}" @pointerenter="activeIndex=index" @click="choose(option)">
            <slot name="option" :option="option"><span>{{ option.label }}</span></slot>
            <svg v-if="option.children" viewBox="0 0 20 20" aria-hidden="true"><path d="m8 5 5 5-5 5"/></svg>
            <svg v-else-if="String(option.value)===String(modelValue)" viewBox="0 0 20 20" aria-hidden="true"><path d="m4 10 4 4 8-8"/></svg>
          </button>
        </div></teleport>
      </div>`
  };

  const UiDisclosure = {
    props: {
      open: { type: Boolean, default: false },
      disabled: { type: Boolean, default: false }
    },
    emits: ['toggle'],
    template: `
      <article class="ui-disclosure" :class="{open:open,disabled:disabled,'has-leading':!!$slots.leading,'has-meta':!!$slots.meta}">
        <button class="ui-disclosure-summary" type="button" :disabled="disabled" :aria-expanded="open" @click="$emit('toggle')">
          <span v-if="$slots.leading" class="ui-disclosure-leading"><slot name="leading"></slot></span>
          <span class="ui-disclosure-copy"><slot name="title"></slot><small v-if="$slots.subtitle"><slot name="subtitle"></slot></small></span>
          <span v-if="$slots.meta" class="ui-disclosure-meta"><slot name="meta"></slot></span>
          <svg class="ui-disclosure-chevron" viewBox="0 0 24 24" aria-hidden="true"><path d="m7 9 5 5 5-5"/></svg>
        </button>
        <div v-if="open" class="ui-disclosure-detail"><slot></slot></div>
      </article>`
  };

  const EntityActions = {
    props: {
      playLabel: { type: String, default: '播放' },
      addLabel: { type: String, default: '加入播放列表' },
      size: { type: String, default: 'regular' },
      addOnly: { type: Boolean, default: false },
      labelled: { type: Boolean, default: false },
      busy: { type: Boolean, default: false },
      disabled: { type: Boolean, default: false },
      notice: { type: String, default: '' },
      playing: { type: Boolean, default: false }
    },
    emits: ['play', 'add'],
    data() { return { added: false }; },
    beforeUnmount() { cancelAdded(this); },
    methods: {
      add() {
        if (this.busy || this.disabled) return;
        this.$emit('add');
        if (!this.labelled) flashAdded(this, added => { this.added = added; });
      }
    },
    template: `
      <span class="entity-actions" :class="['entity-actions-' + size, {'entity-actions-labelled':labelled}]">
        <button v-if="!addOnly" class="entity-action entity-action-play" type="button" :disabled="disabled || busy" :class="{playing:playing}" :aria-label="playing?'暂停':playLabel" @click.stop="$emit('play')">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="playing?'M7 5h4v14H7zM14 5h4v14h-4z':'m8 5 11 7-11 7z'"/></svg>
        </button>
        <button class="entity-action entity-action-add" :class="{'entity-action-added':labelled ? notice.startsWith('已加入') : added}" type="button" :disabled="disabled || busy" :aria-busy="busy" :aria-label="labelled ? (busy ? '加入中…' : (notice || addLabel)) : (added?'已加入播放列表':addLabel)" @click.stop="add">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="(labelled ? notice.startsWith('已加入') : added)?'m5 12 4 4 10-10':'M12 5v14M5 12h14'"/></svg>
          <span v-if="labelled" aria-live="polite">{{ busy ? '加入中…' : (notice || addLabel) }}</span>
        </button>
      </span>`
  };

  const AudioDock = {
    components: { UiSelect },
    props: {
      player: { type: Object, required: true },
      music: { type: Object, default: null }
    },
    emits: ['toggle-play', 'previous', 'next', 'seek', 'skip', 'volume', 'toggle-mute', 'toggle-panel', 'close-panel', 'cycle-mode', 'dismiss', 'retry', 'open-voice', 'open-song', 'expand'],
    data: function () { return { scrubTime: null, dockStartX: 0, dockStartY: 0, dockPointerId: null, titleOverflow: false, artistOverflow: false, resizeObserver: null }; },
    computed: {
      current: function () { return this.player.current || null; },
      position: function () { return this.scrubTime ?? (this.player.pendingSeek || this.player.currentTime); },
      duration: function () { return this.player.duration || this.current?.durationMs / 1000 || 0; },
      playedPercent: function () {
        return this.duration ? Math.min(100, Math.max(0, this.position / this.duration * 100)) : 0;
      },
      bufferedPercent: function () {
        return this.duration ? Math.min(100, Math.max(this.playedPercent, this.player.buffered / this.duration * 100)) : 0;
      },
      progressStyle: function () {
        return {
          '--audio-played': this.playedPercent + '%',
          '--audio-buffered': this.bufferedPercent + '%',
          '--level': (this.player.muted ? 0 : this.player.volume * 100) + '%',
        };
      },
      statusText: function () {
        return ({
          loading: '正在载入', playing: '播放中', paused: '已暂停', buffering: '正在缓冲',
          ended: '播放结束', error: this.player.error || '音源暂时无法播放'
        })[this.player.status] || '';
      },

    },
    watch: {
      'player.current.id': function () { this.scrubTime = null; },
      'player.queueIndex': function () {
        this.$nextTick(this.measureOverflow);
      },
      'player.current.name': function () {
        this.$nextTick(this.refreshOverflowObservers);
      },
      'player.current.artist': function () { this.$nextTick(this.measureOverflow); },
      'music.performers': function () { this.$nextTick(this.measureOverflow); },
      'player.visible': function (visible) {
        if (visible) this.$nextTick(this.refreshOverflowObservers);
      }
    },
    mounted: function () {
      document.addEventListener('keydown', this.onDocumentKeydown);
      document.addEventListener('pointerdown', this.onDockGestureStart, true);
      document.addEventListener('pointerup', this.onDockGestureEnd, true);
      document.addEventListener('pointercancel', this.cancelDockGesture, true);
      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver(this.measureOverflow);
      }
      this.$nextTick(this.refreshOverflowObservers);
    },
    beforeUnmount: function () {
      document.removeEventListener('keydown', this.onDocumentKeydown);
      document.removeEventListener('pointerdown', this.onDockGestureStart, true);
      document.removeEventListener('pointerup', this.onDockGestureEnd, true);
      document.removeEventListener('pointercancel', this.cancelDockGesture, true);
      if (this.resizeObserver) this.resizeObserver.disconnect();
    },
    methods: {
      formatTime: function (seconds) {
        const value = Math.max(0, Number(seconds) || 0);
        const minutes = Math.floor(value / 60);
        return minutes + ':' + String(Math.floor(value % 60)).padStart(2, '0');
      },
      onSeek: function () {
        if (this.scrubTime == null) return;
        this.$emit('seek', this.scrubTime);
        this.scrubTime = null;
      },

      onDocumentKeydown: function (event) {
        if (event.defaultPrevented || this.music?.popup || this.music?.library.shown || this.music?.library.commentsTrack ||
            document.querySelector('[aria-modal="true"],.mi-pop,.account-modal-backdrop')) return;
        if (event.key === 'Escape' && this.player.panelOpen) { this.$emit('close-panel'); return; }
        if (!this.player.current || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        const target = event.target;
        if (target && target.closest && target.closest('input,textarea,select,button,a,[contenteditable="true"],[role="button"],[role="option"],[role="listbox"],[aria-modal="true"],.ui-select-control,.pswp')) return;
        if (event.key === ' ' || event.code === 'Space') { event.preventDefault(); if (!event.repeat) this.$emit('toggle-play'); }
        else if (event.key === 'ArrowLeft') { event.preventDefault(); this.$emit('skip', -15); }
        else if (event.key === 'ArrowRight') { event.preventDefault(); this.$emit('skip', 15); }
        else if (event.key === 'n' || event.key === 'N') { event.preventDefault(); this.$emit('next'); }
        else if (event.key === 'p' || event.key === 'P') { event.preventDefault(); this.$emit('previous'); }
        else if (event.key === 'ArrowUp') { event.preventDefault(); this.$emit('volume', Math.min(1, this.player.volume + 0.05)); }
        else if (event.key === 'ArrowDown') { event.preventDefault(); this.$emit('volume', Math.max(0, this.player.volume - 0.05)); }
      },

      onDockGestureStart: function (event) {
        const dock = event.target.closest && event.target.closest('.audio-dock');
        if (!dock || event.button !== 0 || event.isPrimary === false) return;
        if (event.target.closest('button,input,.audio-dock-copy') &&
            !(event.pointerType === 'touch' && event.target.closest('.audio-dock-copy'))) return;
        this.blockTapUntil = 0;
        this.dockStartX = event.clientX; this.dockStartY = event.clientY; this.dockPointerId = event.pointerId;
      },
      onDockGestureEnd: function (event) {
        if (this.dockPointerId !== event.pointerId) return;
        const dx = event.clientX - this.dockStartX; const dy = event.clientY - this.dockStartY;
        this.dockPointerId = null;
        if (Math.max(Math.abs(dx), Math.abs(dy)) >= 10) this.blockTapUntil = performance.now() + 360;
        if (event.pointerType === 'touch' && Math.abs(dx) >= 64 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          if (this.player.queue.length > 1) this.$emit(dx < 0 ? 'next' : 'previous');
          return;
        }
        if (Math.abs(dy) < 70 || Math.abs(dy) < Math.abs(dx)) return;
        if (dy < 0) this.$emit('expand');
        else this.$emit('dismiss');
      },
      cancelDockGesture: function () { this.dockPointerId = null; },
      guardDockTap: function (event) {
        if (performance.now() < this.blockTapUntil && event.detail) {
          event.preventDefault();
          event.stopPropagation();
        }
      },
      onImageError: function (event) {
        event.currentTarget.classList.add('is-missing');
        window.UmaMedia.fallback(event.currentTarget, '');
      },
      onImageLoad: function (event) {
        event.currentTarget.classList.remove('is-missing');
      },

      openVoice: function (vocalist) {
        if (!vocalist || !vocalist.id) return;
        this.$emit('close-panel');
        this.$emit('open-voice', vocalist.id);
      },
      openSong: function (track) {
        if (!track || !track.songId) return;
        this.$emit('open-song', track.songId);
      },
      openTitle: function (track) {
        if (!track) return;
        if (typeof window !== 'undefined' && window.matchMedia && window.matchMedia('(max-width: 767px)').matches) {
          this.$emit('expand');
          return;
        }
        this.openSong(track);
      },
      measureOverflow: function () {
        const title = this.$refs.titleViewport;
        const artist = this.$refs.artistViewport;
        this.titleOverflow = !!(title && title.scrollWidth > title.clientWidth + 2);
        this.artistOverflow = !!(artist && artist.scrollWidth > artist.clientWidth + 2);
        [title, artist].forEach(function (viewport) {
          if (!viewport) return;
          const distance = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
          viewport.style.setProperty('--overflow-distance', distance + 'px');
          viewport.style.setProperty('--marquee-duration', Math.max(6, distance / 26 + 2) + 's');
        });
      },
      refreshOverflowObservers: function () {
        if (this.resizeObserver) {
          this.resizeObserver.disconnect();
          if (this.$refs.titleViewport) this.resizeObserver.observe(this.$refs.titleViewport);
          if (this.$refs.artistViewport) this.resizeObserver.observe(this.$refs.artistViewport);
        }
        this.measureOverflow();
      },
    },
    template: `
      <template v-if="player.visible && (current || player.queue.length)">
        <section class="audio-dock" :class="['is-'+player.status,{expanded:player.panelOpen}]" role="region" aria-label="音频播放器" :style="progressStyle">
          <div class="audio-dock-inner" @click.capture="guardDockTap">
            <div class="audio-cover" role="button" @click="$emit('expand')" aria-label="展开播放页" tabindex="0" @contextmenu.prevent="music.menu($event,current)" @keydown.enter="$emit('expand')" @keydown.space.prevent="$emit('expand')">
              <img v-if="current && current.cover" :key="current.cover" v-media-src="current.cover" alt="" @error="onImageError" @load="onImageLoad">
            </div>
            <div class="audio-dock-copy">
              <button class="audio-title-link" type="button" :disabled="!current || !current.songId" @click="openTitle(current)"><span ref="titleViewport" class="audio-overflow-viewport" :class="{'is-overflowing':titleOverflow}"><b class="audio-title audio-overflow-track">{{ current ? current.name : '播放列表' }}<small v-if="player.sourceStatus === 'preview'" class="audio-preview">试听</small></b></span></button>
              <div ref="artistViewport" class="audio-overflow-viewport audio-artist-viewport" :class="{'is-overflowing':artistOverflow}">
                <div v-if="current && music.performers.length" class="audio-dock-vocalists audio-overflow-track" aria-label="演唱声优">
                  <template v-for="(vocalist,i) in music.performers" :key="i">
                    <span v-if="i" class="audio-divider"> / </span>
                    <button v-if="vocalist.id" type="button" @click="openVoice(vocalist)">{{ vocalist.name }}</button>
                    <span v-else>{{ vocalist.name }}</span>
                  </template>
                </div>
                <span v-else class="audio-dock-artist audio-overflow-track">{{ current ? current.artist : '选择一首开始播放' }}</span>
              </div>
            </div>
            <button class="audio-favorite" type="button" :disabled="!current?.songId" :aria-pressed="music.liked(current)" :aria-label="music.liked(current)?'取消喜欢':'喜欢'" @click="music.like(current)">
              <music-icon name="heart" :filled="music.liked(current)"/>
            </button>
            <music-transport :music="music" dock></music-transport>
            <div class="audio-dock-progress">
              <span>{{ formatTime(position) }}</span>
              <input type="range" min="0" :max="duration" step="0.1" :value="position" :disabled="!current || !duration" aria-label="播放进度" :aria-valuetext="formatTime(position)+' / '+formatTime(duration)"
                @input="scrubTime=Number($event.target.value)" @change="onSeek" @pointerup="onSeek" @pointercancel="scrubTime=null">
              <span>{{ formatTime(duration) }}</span>
            </div>
            <div class="audio-dock-tools">
              <div class="audio-output-controls"><music-output :music="music" dock></music-output></div>
              <button class="audio-expand" type="button" aria-label="展开沉浸式播放器" @click="$emit('expand')">
                <music-icon name="fullscreen"/>
              </button>
              <button class="audio-dismiss" type="button" aria-label="关闭播放器" @click="$emit('dismiss')"><music-icon name="close"/></button>
            </div>
            <button class="audio-dismiss audio-dismiss-mobile" type="button" aria-label="关闭播放器" @click="$emit('dismiss')"><music-icon name="close"/></button>
          </div>
          <div v-if="player.status==='error'" class="audio-error" role="alert"><span>{{ player.error }}</span><button type="button" @click="$emit('retry')">重试</button></div>
          <div class="audio-live-status" aria-live="polite">{{ statusText }}</div>
        </section>
      </template>`
  };

  const UiTableScroll = {
    data: () => ({left:false,right:false}),
    methods: {
      measure() {
        const el=this.$refs.viewport;
        if(!el)return;
        this.left=el.scrollLeft>1;
        this.right=el.scrollLeft+el.clientWidth<el.scrollWidth-1;
      },
      move(direction) { this.$refs.viewport.scrollBy({left:direction*this.$refs.viewport.clientWidth*.7,behavior:scrollBehavior()}); }
    },
    mounted() {
      this.measure();
      this.observer=new ResizeObserver(this.measure);
      this.observer.observe(this.$refs.viewport);
      if(this.$refs.viewport.firstElementChild)this.observer.observe(this.$refs.viewport.firstElementChild);
    },
    updated() { this.measure(); },
    beforeUnmount() { this.observer?.disconnect(); },
    template: `<div class="ui-table-scroll" :class="{'can-scroll-left':left,'can-scroll-right':right}">
      <div v-if="left || right" class="ui-table-scroll-controls">
        <button :disabled="!left" class="ui-table-scroll-control" type="button" aria-label="查看左侧列" @click="move(-1)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14 6-6 6 6 6"/></svg></button>
        <button :disabled="!right" class="ui-table-scroll-control" type="button" aria-label="查看右侧列" @click="move(1)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m10 6 6 6-6 6"/></svg></button>
      </div>
      <div ref="viewport" class="horse-table-wrap" tabindex="0" aria-label="表格" @scroll.passive="measure"><slot></slot></div>
    </div>`
  };
  const identityPortraitCache = new Map();
  function identityPortrait(person) {
    const name = String((person && person.name) || '人物').trim();
    if (identityPortraitCache.has(name)) return identityPortraitCache.get(name);
    const glyph = (Array.from(name)[0] || '人').toUpperCase();
    const escaped = glyph.replace(/[&<>"']/g, character => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[character]));
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 96 96"><rect x="4" y="4" width="88" height="88" rx="10" fill="#f4f6ff"/><path d="M16 28V16h12M68 80h12V68" fill="none" stroke="#264983" stroke-width="3"/><text x="48" y="66" text-anchor="middle" font-family="sans-serif" font-size="54" font-weight="800" fill="#264983">${escaped}</text><path d="M78 4h14v14Z" fill="#ff7b16"/></svg>`;
    const url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    identityPortraitCache.set(name,url);
    return url;
  }
  window.UmaUi = Object.freeze({ UiTableScroll: UiTableScroll, UiSelect: UiSelect, UiDisclosure: UiDisclosure, EntityActions: EntityActions, AudioDock: AudioDock, identityPortrait: identityPortrait, searchText: searchText, flashAdded: flashAdded, scrollBehavior: scrollBehavior });
})();
