// Keep the original photo in memory only. Save a small, square thumbnail.
export const PlaylistCover = {
  props: ['modelValue'],
  emits: ['update:modelValue', 'error', 'busy'],
  data: () => ({ image: null, drag: null, zoom: 1, x: 0, y: 0, revision: 0 }),
  beforeUnmount() { this.revision++; },
  methods: {
    async read(event) {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      if (!['image/jpeg','image/webp','image/png'].includes(file.type) || file.size > 12 * 1024 * 1024)
        return this.$emit('error', '请选用 12 MB 以内的 JPG、PNG 或 WebP 图片');
      const ticket = ++this.revision;
      const src = URL.createObjectURL(file);
      this.$emit('busy', true);
      this.$emit('error', '');
      try {
        const img = new Image();
        img.src = src;
        await img.decode();
        if (ticket !== this.revision) return;
        this.image = Vue.markRaw(img);
        this.zoom = 1;
        this.x = this.y = 0;
        await this.$nextTick();
        this.paint();
        this.save();
      } catch {
        if (ticket === this.revision) this.$emit('error', '图片无法读取，请换一张');
      } finally {
        URL.revokeObjectURL(src);
        if (ticket === this.revision) this.$emit('busy', false);
      }
    },
    paint() {
      if (!this.image || !this.$refs.canvas) return;
      const { naturalWidth: width, naturalHeight: height } = this.image;
      const edge = Math.min(width, height) / this.zoom;
      const clamp = (n, limit) => Math.max(-limit, Math.min(limit, n));
      this.x = clamp(this.x, (width - edge) / 2);
      this.y = clamp(this.y, (height - edge) / 2);
      const ctx = this.$refs.canvas.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, 384, 384);
      ctx.drawImage(this.image, (width-edge)/2 - this.x, (height-edge)/2 - this.y, edge, edge, 0, 0, 384, 384);
    },
    start(event) {
      event.target.setPointerCapture(event.pointerId);
      this.drag = { x: event.clientX, y: event.clientY };
    },
    move(event) {
      if (!this.drag) return;
      const ratio = Math.min(this.image.naturalWidth, this.image.naturalHeight) / this.zoom / event.target.clientWidth;
      this.x += (event.clientX - this.drag.x) * ratio;
      this.y += (event.clientY - this.drag.y) * ratio;
      this.drag = { x: event.clientX, y: event.clientY };
      this.paint();
    },
    save() {
      this.drag = null;
      for (const quality of [.86, .72, .55, .4]) {
        const data = this.$refs.canvas.toDataURL('image/jpeg', quality);
        if (data.length < 120000) {
          this.$emit('update:modelValue', data);
          this.$emit('error', '');
          return;
        }
      }
      this.$emit('error', '图片压缩失败，请换一张');
    },
    reset() {
      this.revision++;
      this.image = this.drag = null;
      this.$emit('busy', false);
      this.$emit('error', '');
      this.$emit('update:modelValue', '');
    },
  },
  template: `
    <div class="ml-photo">
      <input ref="file" type="file" hidden accept="image/png,image/jpeg,image/webp" @change="read">
      <canvas v-if="image" width="384" height="384" ref="canvas" aria-label="拖动裁剪封面"
        @pointerdown="start" @pointermove="move" @lostpointercapture="save"></canvas>
      <button v-else class="ml-photo-square" type="button" aria-label="选择封面" @click="$refs.file.click()">
        <img v-if="modelValue" :src="modelValue" alt=""><music-icon v-else name="album"/>
      </button>
      <div>
        <button type="button" @click="$refs.file.click()">{{modelValue?'更换封面':'上传封面'}}</button>
        <input v-if="image" type="range" min="1" max="3" step="0.02" aria-label="缩放封面"
          :value="zoom" @input="zoom=Number($event.target.value);paint();save()">
        <button type="button" v-if="modelValue" @click="reset">恢复默认封面</button>
      </div>
    </div>
  `,
};
