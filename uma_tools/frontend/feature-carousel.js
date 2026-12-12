export const FeatureCarousel = {
  props: { slides: { type: Array, required: true }, label: String, mobileOnly: Boolean },
  emits: ['navigate'],
  setup(props) {
    const { ref, computed, watch, onMounted, onBeforeUnmount, nextTick } = Vue;
    const media = window.matchMedia('(max-width: 760px)');
    const narrow = ref(media.matches);
    const enabled = computed(() => !props.mobileOnly || narrow.value);
    const track = ref(null);
    const active = ref(0);
    let timer;
    let touching = false;
    let hovering = false;
    let visible = typeof IntersectionObserver === 'undefined';
    const observer = visible ? null : new IntersectionObserver(entries => {
      for (const entry of entries) if (entry.target === track.value) visible = entry.isIntersecting;
      schedule();
    });
    watch(track, (el, old) => {
      if (old) observer?.unobserve(old);
      if (observer) visible = false;
      if (el) observer?.observe(el);
      schedule();
    }, { flush: 'post' });
    function schedule() {
      clearTimeout(timer);
      if (visible && enabled.value && props.slides.length > 1 && !document.hidden && !touching && !hovering)
        timer = setTimeout(() => go((active.value + 1) % props.slides.length), 5500);
    }
    function go(index) {
      const el = track.value;
      if (!el) return;
      el.scrollTo({ left: el.clientWidth * index, behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      schedule();
    }
    function scrolled() {
      if (track.value?.clientWidth) active.value = Math.round(track.value.scrollLeft / track.value.clientWidth);
      schedule();
    }
    function hold(value) { touching = value; schedule(); }
    function hover(e, value) { if (e.pointerType === 'mouse') { hovering = value; schedule(); } }
    function resize() {
      narrow.value = media.matches;
      nextTick(() => { if (track.value) track.value.scrollLeft = active.value * track.value.clientWidth; schedule(); });
    }
    watch(() => props.slides.map(s => s.href).join('|'), () => { active.value = 0; resize(); });
    function release() { if (touching) hold(false); }
    onMounted(() => {
      window.addEventListener('resize', resize);
      window.addEventListener('pointerup', release);
      window.addEventListener('pointercancel', release);
      document.addEventListener('visibilitychange', schedule);
      schedule();
    });
    onBeforeUnmount(() => {
      observer?.disconnect();
      window.removeEventListener('resize', resize);
      window.removeEventListener('pointerup', release);
      window.removeEventListener('pointercancel', release);
      document.removeEventListener('visibilitychange', schedule);
      clearTimeout(timer);
    });
    return { enabled, track, active, go, hold, hover, scrolled };
  },
  template: `<slot v-if="!enabled" name="desktop"></slot>
  <section v-else-if="slides.length" class="feature-carousel" :aria-label="label"
    @pointerenter="hover($event,true)" @pointerleave="hover($event,false)"
    @pointerdown="hold(true)" @pointerup="hold(false)" @pointercancel="hold(false)" @lostpointercapture="hold(false)">
    <div class="feature-carousel-track" ref="track" @scroll.passive="scrolled">
      <a v-for="(s,i) in slides" :key="s.href" :href="s.href" @click="$emit('navigate',$event,s)" class="feature-carousel-slide">
        <img v-media-src="s.image" alt="" :loading="i ? 'lazy':'eager'">
        <div class="feature-carousel-caption"><span>{{s.tag}}</span><strong>{{s.title}}</strong></div>
      </a>
    </div>
    <div v-if="slides.length>1" class="feature-carousel-dots"><button v-for="(s,i) in slides" type="button"
      :key="s.href" :aria-label="'第 '+(i+1)+' 张'" :aria-current="i===active?'true':null" @click="go(i)"></button></div>
  </section>`,
};
