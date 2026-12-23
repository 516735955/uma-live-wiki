let cropperReady = null;
let stylesReady = null;
const cropperInstances = new WeakMap();

function loadCropperStyles() {
  if (stylesReady) return stylesReady;
  stylesReady = new Promise((resolve, reject) => {
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = '/src/web/frontend/vendor/cropperjs/cropper.min.css';
    link.dataset.umaCropper = '1';
    const fail = () => { clearTimeout(timeout); link.remove(); stylesReady = null; reject(new Error('裁剪样式加载失败，请重试')); };
    const timeout = setTimeout(fail, 12000);
    link.onload = () => { clearTimeout(timeout); resolve(); };
    link.onerror = fail;
    document.head.appendChild(link);
  });
  return stylesReady;
}

function loadCropper() {
  if (window.Cropper) return Promise.resolve(window.Cropper);
  if (cropperReady) return cropperReady;
  const script = document.createElement('script');
  cropperReady = new Promise((resolve, reject) => {
    const fail = () => reject(new Error('裁剪组件加载失败'));
    const timeout = setTimeout(fail, 12000);
    script.onload = () => { clearTimeout(timeout); window.Cropper ? resolve(window.Cropper) : fail(); };
    script.onerror = () => { clearTimeout(timeout); fail(); };
    script.src = '/src/web/frontend/vendor/cropperjs/cropper.min.js';
    script.async = true;
    document.head.appendChild(script);
  }).catch(error => { script.remove(); cropperReady = null; throw error; });
  return cropperReady;
}

export const PhotoCropper = {
  props: {
    modelValue: { type: String, default: '' },
    variant: { type: String, default: 'avatar' },
    outputSize: { type: Number, default: 256 },
    maxBytes: { type: Number, default: 12 * 1024 * 1024 },
    saving: Boolean,
    accept: { type: String, default: 'image/*,.heic,.heif,.avif,.webp,.png,.jpg,.jpeg,.gif,.bmp,.tiff' },
  },
  emits: ['update:modelValue', 'error', 'busy', 'save'],
  data: () => ({ previewUrl: '', cropReady: false, revision: 0 }),
  beforeUnmount() { this.destroy(); },
  methods: {
    async read(event) {
      const file = event.target.files?.[0];
      event.target.value = '';
      if (!file) return;
      if (file.size > this.maxBytes) {
        this.$emit('error', '图片体积不能超过 ' + Math.round(this.maxBytes / 1024 / 1024) + 'MB');
        return;
      }
      const accepted = this.variant === 'playlist'
        ? ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)
        : file.type.startsWith('image/');
      if (!accepted) {
        this.$emit('error', this.variant === 'playlist'
          ? '请选用 12 MB 以内的 JPG、PNG 或 WebP 图片'
          : '请选择有效的图片文件');
        return;
      }
      const ticket = ++this.revision;
      this.destroy(false);
      this.$emit('busy', true);
      this.$emit('error', '');
      const src = URL.createObjectURL(file);
      this.previewUrl = src;
      try {
        const [, Cropper] = await Promise.all([loadCropperStyles(), loadCropper()]);
        await this.$nextTick();
        if (ticket !== this.revision || !this.$refs.image) return;
        await this.$refs.image.decode();
        if (ticket !== this.revision || !this.$refs.image) return;
        const cropper = new Cropper(this.$refs.image, {
          aspectRatio: 1, viewMode: 1, dragMode: 'move', autoCropArea: .9,
          responsive: true, restore: false, guides: false, center: true,
          highlight: false, cropBoxMovable: false, cropBoxResizable: false,
          toggleDragModeOnDblclick: false, background: false,
          ready: () => {
            if (ticket !== this.revision) return;
            cropperInstances.set(this, cropper);
            this.cropReady = true;
            this.$emit('busy', false);
          },
        });
        cropperInstances.set(this, cropper);
      } catch (error) {
        if (ticket !== this.revision) return;
        this.destroy();
        this.$emit('error', '无法载入裁剪工具或图片，请重试或改用 PNG、JPEG 文件。未上传原图。');
        this.$emit('busy', false);
      }
    },
    commit() {
      if (!this.previewUrl) return true;
      const cropper = cropperInstances.get(this);
      if (!this.cropReady || !cropper) return false;
      const canvas = cropper.getCroppedCanvas({
        width: this.outputSize, height: this.outputSize,
        fillColor: this.variant === 'playlist' ? '#fff' : 'transparent',
        imageSmoothingEnabled: true, imageSmoothingQuality: 'high',
      });
      if (!canvas) return this.$emit('error', '裁剪画布不可用');
      let data;
      if (this.variant === 'avatar') {
        data = canvas.toDataURL('image/webp', .88);
        if (!data.startsWith('data:image/webp')) data = canvas.toDataURL('image/png');
      } else {
        for (const quality of [.86, .72, .55, .4]) {
          const candidate = canvas.toDataURL('image/jpeg', quality);
          if (candidate.length <= 160 * 1024) { data = candidate; break; }
        }
        if (!data) return this.$emit('error', '图片压缩失败，请换一张');
      }
      this.$emit('update:modelValue', data);
      this.$emit('error', '');
      return true;
    },
    zoom(delta) { cropperInstances.get(this)?.zoom(delta); },
    resetCrop() { cropperInstances.get(this)?.reset(); },
    choose() { this.$refs.file?.click(); },
    destroy(invalidate = true) {
      if (invalidate) this.revision++;
      this.cropReady = false;
      const cropper = cropperInstances.get(this);
      if (cropper) { try { cropper.destroy(); } catch {} cropperInstances.delete(this); }
      if (this.previewUrl) { URL.revokeObjectURL(this.previewUrl); this.previewUrl = ''; }
    },
    reset() { this.destroy(); this.$emit('busy', false); this.$emit('error', ''); this.$emit('update:modelValue', ''); },
  },
  template: `
    <div class="photo-cropper" :class="['photo-cropper--' + variant, variant === 'avatar' ? 'avatar-cropper-box' : '']">
      <input ref="file" class="account-visually-hidden" type="file" :accept="variant === 'playlist' ? 'image/jpeg,image/png,image/webp' : accept" @change="read">
      <template v-if="previewUrl">
        <div class="photo-cropper-stage avatar-cropper-stage"><img ref="image" :src="previewUrl" alt=""></div>
        <div class="photo-cropper-toolbar avatar-cropper-toolbar">
          <div class="photo-cropper-actions avatar-zoom-group">
            <button type="button" class="settings-action-btn" aria-label="缩小" @click="zoom(-.15)">−</button>
            <button type="button" class="settings-action-btn" aria-label="放大" @click="zoom(.15)">+</button>
            <button type="button" class="settings-action-btn" @click="resetCrop">重置</button>
            <button type="button" class="settings-action-btn" @click="choose">重选</button>
          </div>
          <button v-if="variant === 'avatar'" type="button" class="account-primary" :disabled="saving || !cropReady" @click="commit() && $emit('save')">{{saving ? '保存中…' : '保存头像'}}</button>
        </div>
      </template>
      <div v-else-if="modelValue && variant === 'playlist'" class="photo-cropper-existing">
        <button type="button" class="photo-cropper-empty" @click="choose"><img :src="modelValue" alt="当前封面"></button>
        <div class="photo-cropper-empty-actions">
          <button type="button" @click="choose">更换封面</button>
          <button type="button" @click="reset">恢复默认</button>
        </div>
      </div>
      <button v-else type="button" class="avatar-dropzone" @click="choose">
        <span class="avatar-drop-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24"><rect x="3" y="4" width="18" height="16" rx="3"/><circle cx="9" cy="10" r="2"/><path d="M4 18q5-6 9-3t8-2"/></svg>
        </span>
        <span class="avatar-drop-title">{{variant === 'playlist' ? '上传封面' : '选择图片'}}</span>
        <span v-if="variant === 'avatar'" class="avatar-drop-formats">PNG / JPG / WebP / GIF / AVIF / HEIC</span>
      </button>
    </div>
  `,
};
