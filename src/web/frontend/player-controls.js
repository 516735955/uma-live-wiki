// Observe both ends so late fonts, new credits and viewport changes adjust the travel.
export const creditScroll = {
  mounted(el) {
    const track = el.firstElementChild;
    const measure = () => {
      const distance = Math.ceil(track.getBoundingClientRect().width - el.clientWidth);
      el.classList.toggle('is-overflowing', distance > 2);
      el.style.setProperty('--overflow-distance', Math.max(0, distance) + 'px');
      el.style.setProperty('--marquee-duration', Math.max(6, distance / 26 + 2) + 's');
    };
    if (typeof ResizeObserver !== 'undefined') {
      el._creditObserver = new ResizeObserver(measure);
      el._creditObserver.observe(el);
      el._creditObserver.observe(track);
    }
    measure();
  },
  beforeUnmount(el) { el._creditObserver?.disconnect(); },
};
export const MusicTransport = {
  props: { music: Object, dock: Boolean },
  computed: {
    ctl() { return this.music.controller; },
    player() { return this.music.player; },
    playing() { return this.ctl.isPlaying(); },
    mode() {
      return { list: '列表循环', one: '单曲循环', shuffle: '随机播放' }[this.player.playbackMode];
    },
  },
  template: `
    <div :class="dock ? 'audio-dock-controls' : 'mi-controls'">
      <div :class="dock ? 'audio-seek-tools' : 'mi-seek-tools'">
        <button type="button" aria-label="后退 15 秒" title="后退 15 秒" @click="ctl.seekBy(-15)"><music-icon name="back15"/></button>
        <button type="button" aria-label="前进 15 秒" title="前进 15 秒" @click="ctl.seekBy(15)"><music-icon name="forward15"/></button>
      </div>
      <button type="button" :title="mode" :aria-label="mode" @click="ctl.cyclePlaybackMode()">
        <music-icon :name="player.playbackMode"/>
      </button>
      <button type="button" aria-label="上一首" @click="ctl.previous()"><music-icon name="prev" :filled="true"/></button>
      <button type="button" :class="dock ? 'audio-control-primary' : 'mi-play'" :aria-busy="player.status==='loading'||player.status==='buffering'"
          :aria-label="playing?'暂停':'播放'" @click="ctl.togglePlay()">
        <music-icon :name="playing?'pause':'play'" :filled="true"/>
      </button>
      <button type="button" aria-label="下一首" @click="ctl.next()"><music-icon name="next" :filled="true"/></button>
      <button type="button" :class="{'audio-queue-toggle':dock}" aria-label="播放列表" title="播放列表"
          :aria-expanded="player.panelOpen" @click="ctl.togglePanel()">
        <music-icon name="queue"/><sup>{{player.queue.length}}</sup>
      </button>
      <div v-if="!dock" class="mi-volume" :style="{'--level':(player.muted?0:player.volume*100)+'%'}">
        <music-output :music="music" />
      </div>
    </div>`,
};

export const MusicOutput = {
  props: { music: Object, dock: Boolean },
  computed: {
    player() { return this.music.player; },
    volumeLabel() { return this.player.muted ? '取消静音' : '静音'; },
  },
  template: `
    <button type="button" :class="dock?'audio-rate':'mi-choice'" @click="music.playbackMenu($event,'rate')" aria-label="播放速度" title="播放速度">{{player.playbackRate}}×</button>
    <button type="button" :class="dock?'audio-rate audio-quality':'mi-choice'" @click="music.playbackMenu($event,'quality')" aria-label="音质" title="音质">{{music.qualityNames[player.actualQuality||player.quality]}}</button>
    <button type="button" :title="volumeLabel" :aria-label="volumeLabel" @click="music.controller.toggleMute()"><music-icon :name="player.muted||!player.volume?'mute':'volume'"/></button>
    <input type="range" min="0" max="1" step=".01" aria-label="音量" :value="player.muted?0:player.volume" @input="music.controller.setVolume(+$event.target.value)">`,
};

export function sampleCover(music, img) {
  const cover = music.player.current?.cover;
  if (!cover || !img.naturalWidth || music.coverTone?.cover === cover) return;
  const tone = { cover, mix: '#514660', tint: '#344761' };
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 32;
  try {
    // Use two dominant hues from the cover to light the backdrop.
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img, 0, 0, 32, 32);
    const pixels = ctx.getImageData(0, 0, 32, 32).data;
    const bins = Array.from({ length: 12 }, (_, h) => ({ h, weight: 0, channels: [0, 0, 0] }));
    for (let i = 0; i < pixels.length; i += 4) {
      const rgb = [pixels[i], pixels[i + 1], pixels[i + 2]];
      const [r, g, b] = rgb,
        max = Math.max(...rgb),
        range = max - Math.min(...rgb);
      if (pixels[i + 3] < 150 || range < 26 || max < 52) continue;
      const hue = max === r ? (g - b) / range : max === g ? 2 + (b - r) / range : 4 + (r - g) / range;
      const bin = bins[(Math.round(hue * 2) + 12) % 12];
      const w = range * range;
      bin.weight += w;
      rgb.forEach((channel, k) => (bin.channels[k] += channel * w));
    }
    const [primary, ...rest] = bins.sort((a, b) => b.weight - a.weight);
    if (!primary.weight) throw new Error('Neutral cover');
    const secondary = rest.find(
      (bin) =>
        bin.weight > primary.weight * 0.1 &&
        Math.abs(bin.h - primary.h) >= 2 &&
        Math.abs(bin.h - primary.h) <= 10,
    );
    const color = (bin) => 'rgb(' + bin.channels.map((n) => Math.round(n / bin.weight)).join(',') + ')';
    tone.mix = color(primary);
    tone.tint = secondary ? color(secondary) : '#323848';
  } catch {
    // Unreadable and neutral artwork keeps the default lighting.
  }
  music.coverTone = tone;
}
