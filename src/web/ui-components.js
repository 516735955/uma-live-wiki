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
          <button v-if="group" class="ui-select-back" type="button" @click="back">‹ {{ label }}　{{ group.label }}</button>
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
      player: { type: Object, required: true }
    },
    emits: ['toggle-play', 'previous', 'next', 'seek', 'skip', 'volume', 'quality', 'quality-open', 'toggle-mute', 'play-at', 'toggle-panel', 'close-panel', 'cycle-mode', 'dismiss', 'retry', 'remove-item', 'move-item', 'clear', 'open-voice', 'open-song'],
    data: function () { return { draggingIndex: -1, dragStartY: 0, dragOffsetY: 0, dragRaf: 0, pendingClientY: 0, pendingClientX: 0, pointerId: null, titleOverflow: false, artistOverflow: false, resizeObserver: null }; },
    computed: {
      current: function () { return this.player.current || null; },
      playing: function () { return this.player.status === 'playing' || this.player.status === 'buffering'; },
      loading: function () { return this.player.status === 'loading' || this.player.status === 'buffering'; },
      playedPercent: function () {
        return this.player.duration ? Math.min(100, Math.max(0, this.player.currentTime / this.player.duration * 100)) : 0;
      },
      bufferedPercent: function () {
        return this.player.duration ? Math.min(100, Math.max(this.playedPercent, this.player.buffered / this.player.duration * 100)) : 0;
      },
      progressStyle: function () {
        return { '--audio-played': this.playedPercent + '%', '--audio-buffered': this.bufferedPercent + '%' };
      },
      modeLabel: function () {
        return ({ list: '列表循环', one: '单曲循环', shuffle: '随机播放' })[this.player.playbackMode] || '列表循环';
      },
      qualityLabels: function () {
        return { standard: '标准', exhigh: '极高', lossless: '无损', hires: '高解析度无损' };
      },
      qualityTags: function () {
        return { standard: 'LQ', exhigh: 'HQ', lossless: 'SQ', hires: 'Hi-Res' };
      },
      qualityBadge: function () {
        return this.qualityTags[this.player.actualQuality || this.player.quality];
      },
      qualityAriaLabel: function () {
        return '播放音质，' + (this.player.actualQuality ? '当前 ' : '目标 ') + this.qualityBadge;
      },
      qualityMenuOptions: function () {
        const options = Object.keys(this.qualityLabels)
          .filter(value => value === 'exhigh' || this.player.qualityOptions.includes(value))
          .map(value => ({ value, label: this.qualityLabels[value], tag: this.qualityTags[value], current: value === this.player.actualQuality }));
        if (this.player.qualityLoading) options.push({ value: 'quality-status', disabled: true, label: '正在检查可用音质' });
        return options;
      },
      statusText: function () {
        return ({
          loading: '正在载入', playing: '播放中', paused: '已暂停', buffering: '正在缓冲',
          ended: '播放结束', error: this.player.error || '音源暂时无法播放'
        })[this.player.status] || '';
      },
      queuePosition: function () {
        return this.player.queueIndex >= 0 ? (this.player.queueIndex + 1) + ' / ' + this.player.queue.length : this.player.queue.length + ' 首';
      }
    },
    watch: {
      'player.panelOpen': function (open) {
        if (!open) return;
        this.$nextTick(this.scrollCurrentIntoView);
      },
      'player.queueIndex': function () {
        if (this.player.panelOpen) this.$nextTick(this.scrollCurrentIntoView);
        this.$nextTick(this.measureOverflow);
      },
      'player.current.name': function () {
        this.$nextTick(this.refreshOverflowObservers);
      },
      'player.current.artist': function () { this.$nextTick(this.measureOverflow); },
      'player.current.vocalists': function () { this.$nextTick(this.measureOverflow); },
      'player.visible': function (visible) {
        if (visible) this.$nextTick(this.refreshOverflowObservers);
      }
    },
    mounted: function () {
      document.addEventListener('keydown', this.onDocumentKeydown);
      document.addEventListener('pointerdown', this.onDocumentPointerdown);
      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver(this.measureOverflow);
      }
      this.$nextTick(this.refreshOverflowObservers);
    },
    beforeUnmount: function () {
      document.removeEventListener('keydown', this.onDocumentKeydown);
      document.removeEventListener('pointerdown', this.onDocumentPointerdown);
      document.removeEventListener('pointermove', this.onDragMove);
      document.removeEventListener('pointerup', this.onDragEnd);
      document.removeEventListener('pointercancel', this.onDragEnd);
      if (this.resizeObserver) this.resizeObserver.disconnect();
    },
    methods: {
      formatTime: function (seconds) {
        const value = Math.max(0, Number(seconds) || 0);
        const minutes = Math.floor(value / 60);
        return minutes + ':' + String(Math.floor(value % 60)).padStart(2, '0');
      },
      onSeek: function (event) { this.$emit('seek', Number(event.target.value)); },
      onDocumentKeydown: function (event) {
        if (event.defaultPrevented) return;
        if (event.key === 'Escape' && this.player.panelOpen) { this.$emit('close-panel'); return; }
        if (!this.player.current || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
        const target = event.target;
        if (target && target.closest && target.closest('input,textarea,select,button,a,[contenteditable="true"],[role="button"],[role="option"],[role="listbox"],.ui-select-control,.pswp')) return;
        if (event.key === ' ' || event.code === 'Space') { event.preventDefault(); if (!event.repeat) this.$emit('toggle-play'); }
        else if (event.key === 'ArrowLeft') { event.preventDefault(); this.$emit('skip', -15); }
        else if (event.key === 'ArrowRight') { event.preventDefault(); this.$emit('skip', 15); }
        else if (event.key === 'ArrowUp') { event.preventDefault(); this.$emit('volume', Math.min(1, this.player.volume + 0.05)); }
        else if (event.key === 'ArrowDown') { event.preventDefault(); this.$emit('volume', Math.max(0, this.player.volume - 0.05)); }
      },
      onDocumentPointerdown: function (event) {
        if (!this.player.panelOpen) return;
        const panel = this.$refs.queuePanel;
        const toggle = this.$refs.queueToggle;
        if (panel && !panel.contains(event.target) && toggle && !toggle.contains(event.target)) this.$emit('close-panel');
      },
      onImageError: function (event) {
        event.currentTarget.classList.add('is-missing');
        window.UmaMedia.fallback(event.currentTarget, '');
      },
      onImageLoad: function (event) { event.currentTarget.classList.remove('is-missing'); },
      queueArtist: function (track) {
        if (track && track.vocalists && track.vocalists.length) {
          return track.vocalists.map(function (vocalist) { return vocalist.name; }).filter(Boolean).join(' / ');
        }
        return (track && track.artist) || '';
      },
      scrollCurrentIntoView: function () {
        const list = this.$refs.queueList;
        if (!list) return;
        const row = list.querySelector('[aria-current="true"]');
        if (row) row.scrollIntoView({ block: 'nearest' });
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
      measureOverflow: function () {
        const title = this.$refs.titleViewport;
        const artist = this.$refs.artistViewport;
        this.titleOverflow = !!(title && title.scrollWidth > title.clientWidth + 2);
        this.artistOverflow = !!(artist && artist.scrollWidth > artist.clientWidth + 2);
        [title, artist].forEach(function (viewport) {
          if (!viewport) return;
          const distance = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
          viewport.style.setProperty('--overflow-distance', distance + 'px');
          viewport.style.setProperty('--marquee-duration', Math.min(45, Math.max(18, distance / 24)) + 's');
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
      startDrag: function (event, index) {
        if (this.player.queue.length < 2) return;
        event.preventDefault();
        this.draggingIndex = index;
        this.dragStartY = event.clientY;
        this.dragOffsetY = 0;
        this.pointerId = event.pointerId;
        document.addEventListener('pointermove', this.onDragMove, { passive: false });
        document.addEventListener('pointerup', this.onDragEnd);
        document.addEventListener('pointercancel', this.onDragEnd);
      },
      onDragMove: function (event) {
        if (this.draggingIndex < 0 || (this.pointerId != null && event.pointerId !== this.pointerId)) return;
        event.preventDefault();
        this.pendingClientX = event.clientX;
        this.pendingClientY = event.clientY;
        if (this.dragRaf) return;
        this.dragRaf = requestAnimationFrame(() => {
          this.dragRaf = 0;
          if (this.draggingIndex < 0) return;
          this.dragOffsetY = this.pendingClientY - this.dragStartY;
          const list = this.$refs.queueList;
          if (!list) return;
          const rows = Array.from(list.querySelectorAll('.audio-queue-row'));
          let nextIndex = this.draggingIndex;
          for (let i = 0; i < rows.length; i++) {
            if (i === this.draggingIndex) continue;
            const rect = rows[i].getBoundingClientRect();
            const mid = rect.top + rect.height * 0.5;
            if (i < this.draggingIndex && this.pendingClientY < mid) { nextIndex = i; break; }
            if (i > this.draggingIndex && this.pendingClientY > mid) { nextIndex = i; }
          }
          if (nextIndex !== this.draggingIndex) {
            const activeRow = rows[this.draggingIndex];
            const stepH = activeRow ? activeRow.getBoundingClientRect().height : 56;
            const delta = nextIndex - this.draggingIndex;
            this.$emit('move-item', this.draggingIndex, nextIndex);
            this.draggingIndex = nextIndex;
            this.dragStartY += delta * stepH;
            this.dragOffsetY = this.pendingClientY - this.dragStartY;
          }
        });
      },
      onDragEnd: function () {
        if (this.dragRaf) { cancelAnimationFrame(this.dragRaf); this.dragRaf = 0; }
        this.draggingIndex = -1;
        this.dragOffsetY = 0;
        this.pointerId = null;
        document.removeEventListener('pointermove', this.onDragMove);
        document.removeEventListener('pointerup', this.onDragEnd);
        document.removeEventListener('pointercancel', this.onDragEnd);
      }
    },
    template: `
      <template v-if="player.visible && (current || player.queue.length)">
        <section v-if="player.panelOpen" ref="queuePanel" class="audio-panel" role="region" aria-labelledby="audio-panel-title">
          <header class="audio-panel-head">
            <h2 id="audio-panel-title">播放列表 <em>{{ queuePosition }}</em></h2>
            <button class="audio-panel-clear" type="button" :disabled="!player.queue.length" @click="$emit('clear')">清空</button>
            <button ref="closePanel" class="audio-icon-btn audio-panel-close" type="button" aria-label="关闭播放列表" @click="$emit('close-panel')">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
            </button>
          </header>
          <div ref="queueList" class="audio-queue" role="list" aria-label="播放列表">
            <div v-for="(track,index) in player.queue" :key="track.id+'-'+index" class="audio-queue-row" :class="{active:index===player.queueIndex,dragging:index===draggingIndex}" :style="index===draggingIndex ? { transform: 'translate3d(0,' + dragOffsetY + 'px,0) scale(1.015)', zIndex: 12 } : null" role="listitem" :data-index="index" :aria-current="index===player.queueIndex?'true':undefined">
              <button class="audio-queue-drag" type="button" aria-label="拖动调整顺序" @pointerdown="startDrag($event,index)"><svg viewBox="0 0 20 20" aria-hidden="true"><path d="M6 5h8M6 10h8M6 15h8"/></svg></button>
              <button class="audio-queue-play" type="button" :aria-label="'播放 '+track.name" @click="$emit('play-at',index)">
                <span class="audio-queue-number">{{ index + 1 }}</span>
                <span v-if="index===player.queueIndex && playing" class="audio-playing-bars" aria-label="当前曲目"><i></i><i></i><i></i></span>
              </button>
              <button class="audio-queue-copy" type="button" :disabled="!track.songId" @click="openSong(track)"><b>{{ track.name }}</b><small>{{ queueArtist(track) }}</small></button>
              <button class="audio-queue-remove" type="button" aria-label="从播放列表移除" @click="$emit('remove-item',index)"><svg viewBox="0 0 20 20"><path d="M5 5l10 10M15 5 5 15"/></svg></button>
            </div>
          </div>
        </section>

        <section class="audio-dock" :class="['is-'+player.status,{expanded:player.panelOpen}]" role="region" aria-label="音频播放器" :style="progressStyle">
          <div class="audio-dock-inner">
            <div class="audio-cover">
              <img v-if="current && current.cover" v-media-src="current.cover" alt="" @error="onImageError" @load="onImageLoad">
              <span v-if="current && playing" class="audio-playing-bars" aria-hidden="true"><i></i><i></i><i></i></span>
            </div>
            <div class="audio-dock-copy">
              <button class="audio-title-link" type="button" :disabled="!current || !current.songId" @click="openSong(current)"><span ref="titleViewport" class="audio-overflow-viewport" :class="{'is-overflowing':titleOverflow}"><b class="audio-title audio-overflow-track">{{ current ? current.name : '播放列表' }}<small v-if="player.sourceStatus === 'preview'" class="audio-preview">试听</small></b></span></button>
              <div ref="artistViewport" class="audio-overflow-viewport audio-artist-viewport" :class="{'is-overflowing':artistOverflow}">
                <div v-if="current && current.vocalists.length" class="audio-dock-vocalists audio-overflow-track" aria-label="演唱声优">
                  <template v-for="vocalist in current.vocalists" :key="vocalist.id || vocalist.name">
                    <button v-if="vocalist.id" type="button" @click="openVoice(vocalist)">{{ vocalist.name }}</button>
                    <span v-else>{{ vocalist.name }}</span>
                  </template>
                </div>
                <span v-else class="audio-dock-artist audio-overflow-track">{{ current ? current.artist : '选择一首开始播放' }}</span>
              </div>
            </div>
            <div class="audio-dock-controls">
              <button class="audio-control audio-mode" type="button" :aria-label="modeLabel" @click="$emit('cycle-mode')">
                <svg v-if="player.playbackMode==='shuffle'" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h3c4 0 5 10 9 10h4M17 14l3 3-3 3M4 17h3c1.5 0 2.6-1.4 3.6-3M15 7h5M17 4l3 3-3 3"/></svg>
                <svg v-else viewBox="0 0 24 24" aria-hidden="true"><path d="M17 3l3 3-3 3M4 6h16M7 21l-3-3 3-3M20 18H4"/><path v-if="player.playbackMode==='one'" d="M11 10h2v5"/></svg>
              </button>
              <button class="audio-control" type="button" :disabled="!current" aria-label="上一首" @click="$emit('previous')"><svg class="audio-solid" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h2v14H6zM18 6 9 12l9 6z"/></svg></button>
              <button class="audio-control audio-skip" type="button" :disabled="!current" aria-label="后退 15 秒" @click="$emit('skip',-15)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 7H4V3M4.5 7.5a8 8 0 1 1-.3 8.4M9 11h1v5M15 11h-3v2h1.4a1.5 1.5 0 0 1 0 3H12"/></svg></button>
              <button class="audio-control audio-control-primary" type="button" :disabled="!current" :aria-label="playing?'暂停':'播放'" @click="$emit('toggle-play')">
                <span v-if="loading" class="audio-arc-loader" aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="8"/></svg></span>
                <svg v-else-if="playing" viewBox="0 0 24 24"><path d="M7 5h4v14H7zM14 5h4v14h-4z"/></svg>
                <svg v-else viewBox="0 0 24 24"><path d="m8 5 11 7-11 7z"/></svg>
              </button>
              <button class="audio-control audio-skip" type="button" :disabled="!current" aria-label="前进 15 秒" @click="$emit('skip',15)"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 7h4V3m-.5 4.5a8 8 0 1 0 .3 8.4M9 11h1v5M15 11h-3v2h1.4a1.5 1.5 0 0 1 0 3H12"/></svg></button>
              <button class="audio-control" type="button" :disabled="!current" aria-label="下一首" @click="$emit('next')"><svg class="audio-solid" viewBox="0 0 24 24" aria-hidden="true"><path d="M16 5h2v14h-2zM6 6l9 6-9 6z"/></svg></button>
            </div>
            <div class="audio-dock-progress">
              <span>{{ formatTime(player.currentTime) }}</span>
              <input type="range" min="0" :max="player.duration || 0" step="0.1" :value="player.currentTime" :disabled="!current || !player.duration" aria-label="播放进度" :aria-valuetext="formatTime(player.currentTime)+' / '+formatTime(player.duration)" @input="onSeek">
              <span>{{ formatTime(player.duration) }}</span>
            </div>
            <div class="audio-output-controls">
              <ui-select v-if="current" :key="current.id" class="audio-quality" :model-value="player.quality" :options="qualityMenuOptions" :trigger-label="qualityBadge" :aria-label="qualityAriaLabel" @open="$emit('quality-open')" @change="$emit('quality',$event)">
                <template #option="{ option }">
                  <span class="audio-quality-option">
                    <span class="audio-quality-name">{{ option.label }}<span v-if="option.tag" class="audio-quality-code">{{ option.tag }}</span></span>
                    <span v-if="option.current" class="audio-quality-current">当前</span>
                  </span>
                </template>
              </ui-select>
              <div class="audio-volume">
                <button class="audio-control" type="button" :aria-label="player.muted?'取消静音':'静音'" @click="$emit('toggle-mute')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 9v6h4l5 4V5L9 9z"/><path v-if="!player.muted && player.volume>0" d="M17 9a4 4 0 0 1 0 6M19 6a8 8 0 0 1 0 12"/><path v-else d="m17 9 5 6M22 9l-5 6"/></svg></button>
                <input type="range" min="0" max="1" step="0.05" :value="player.muted?0:player.volume" aria-label="音量" @input="$emit('volume',Number($event.target.value))">
              </div>
            </div>
            <button ref="queueToggle" class="audio-queue-toggle" type="button" :class="{active:player.panelOpen}" aria-label="播放列表" :aria-expanded="player.panelOpen" @click="$emit('toggle-panel')">
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>
              <em>{{ player.queue.length }}</em>
            </button>
            <button class="audio-dismiss" type="button" aria-label="关闭播放器" @click="$emit('dismiss')"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17"/></svg></button>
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
