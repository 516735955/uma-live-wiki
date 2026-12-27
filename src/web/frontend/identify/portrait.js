import { transfer } from './connection.js';
const { ref, computed, watch, onBeforeUnmount } = Vue;

// Preserve the original aspect ratio. A tiny eye and a full silhouette should
// never be stretched to the same box, even when the screen rotates.
export function sizeLayer(img) {
  const edge = Math.max(img.naturalWidth, img.naturalHeight);
  if (!edge) return;
  const scale = Math.min(2.75, 1.25 + 48 / edge);
  img.style.setProperty('--detail-width', Math.round(img.naturalWidth * scale) + 'px');
}

// Decoding is part of preparation. Never put a stale response in the next round.
export function decodeLayer(url, signal, alt = '本题视觉线索图') {
  return transfer(url,{signal,limit:5200,retry:true,async decode(res,attempt){
    const declared=Number(res.headers?.get('content-length'));
    if(Number.isFinite(declared)&&declared>32*1024*1024)throw new Error('题图文件过大');
    const blob=await res.blob();
    if(blob.size>32*1024*1024)throw new Error('题图文件过大');
    const img=new Image();
    img.alt=alt;
    img.src=URL.createObjectURL(blob);
    try {
      await img.decode();
      if (attempt.aborted || !img.naturalWidth) throw new Error('题图已失效');
      if(img.naturalWidth*img.naturalHeight>24_000_000)throw new Error('题图像素过大');
      return img;
    } catch (error) {
      URL.revokeObjectURL(img.src);
      throw error;
    }
  }});
}

async function decodeSource(url, signal, alt) {
  if (!url || !url.startsWith('blob:')) return { image: await decodeLayer(url, signal, alt), owned: true };
  const image = new Image();
  image.alt = alt;
  image.src = url;
  await image.decode();
  if (signal.aborted || !image.naturalWidth) throw new Error('题图已失效');
  if (image.naturalWidth * image.naturalHeight > 24_000_000) throw new Error('题图像素过大');
  return { image, owned: false };
}

export async function drawPortrait(container, visual, signal, label = '本题视觉线索图') {
  if (!container?.isConnected) throw new Error('画布未就绪');
  if(visual.kind==='swatches'){
    if(!Array.isArray(visual.colors)||visual.colors.length!==7||visual.colors.some(c=>typeof c!=='string'||!c.trim())){
      throw new Error('配色题素材不完整');
    }
    const grid=document.createElement('div');
    grid.className='spectrum';
    grid.setAttribute('role','img');
    grid.setAttribute('aria-label','七格角色配色');
    for(const color of visual.colors) {
      const tile=document.createElement('i');
      tile.style.backgroundColor=color;
      grid.append(tile);
    }
    container.replaceChildren(grid);
    return;
  }
  const img=await decodeLayer(visual.asset,signal,label);
  if(signal.aborted || !container?.isConnected) {
    URL.revokeObjectURL(img.src);
    throw new Error('画布已切换');
  }
  sizeLayer(img);
  container.replaceChildren(img);
  return img.src;
}
function relativeStyle(locator, ratio, sample, type) {
  if (!locator || !ratio || type === 'silhouette') return null;
  const point = locator.samples?.[sample];
  if (point) return {
    left: (point[0] * 100) + '%',
    top: (point[1] * 100) + '%',
    transform: 'translate(-50%, -50%)',
    '--sample-color': locator.colors?.[sample] || '#f5c556',
  };
  const box = locator.box;
  if (!box) return null;
  return { left: (box[0] * 100) + '%', top: (box[1] * 100) + '%', width: (box[2] * 100) + '%', height: (box[3] * 100) + '%' };
}

export const GamePortrait = {
  name: 'GamePortrait',
  props: {
    full: { type: String, default: '' },
    locator: { type: Object, default: null },
    sample: { type: Number, default: 0 },
    outline: { type: String, default: '' },
    layer: { type: String, default: '' },
    type: { type: String, default: '' },
    name: { type: String, default: '角色立绘' },
    bust: { type: Boolean, default: false },
  },
  emits: ['retry', 'ready', 'error'],
  setup(props, { emit }) {
    const source = ref(null);
    const mask = ref('');
    const detail = ref(null);
    const partial = ref('');
    const ratio = ref(0);
    const loading = ref(false);
    const failed = ref(false);
    const retry = ref(0);
    let controller = null;
    let urls = [];
    function release() {
      for (const url of urls) URL.revokeObjectURL(url);
      urls = [];
    }
    function reset() {
      controller?.abort();
      controller = new AbortController();
      release();
      source.value = mask.value = detail.value = null;
      partial.value = props.layer || '';
      ratio.value = 0;
      loading.value = true;
      failed.value = false;
    }
    async function load() {
      reset();
      const runController = controller;
      const signal = controller.signal;
      const loaded = [];
      const decode = (url, alt) => decodeSource(url, signal, alt).then(result => {
        loaded.push(result);
        return result.image;
      });
      try {
        if (!props.full) throw new Error('缺少原画');
        const result = await Promise.all([
          decode(props.full, props.name),
          props.outline ? decode(props.outline, props.name + '轮廓') : null,
          props.layer && props.type !== 'silhouette' && props.locator?.box
            ? decode(props.layer, props.name + '局部')
            : null,
        ]);
        if (signal.aborted) {
          for (const result of loaded) {
            if (result.owned) URL.revokeObjectURL(result.image.src);
          }
          return;
        }
        const full = result[0], outline = result[1], layer = result[2];
        urls = loaded.filter(result => result.owned).map(result => result.image.src);
        source.value = full;
        mask.value = outline?.src || '';
        detail.value = layer;
        ratio.value = full.naturalWidth / full.naturalHeight;
        loading.value = false;
        emit('ready');
      } catch (error) {
        for (const result of loaded) if (result.owned) URL.revokeObjectURL(result.image.src);
        if (!signal.aborted) {
          loading.value = false;
          failed.value = true;
          emit('error', error);
          runController.abort();
        }
      }
    }
    function retryLoad() { retry.value++; emit('retry'); }
    const frameStyle = computed(() => ratio.value ? {
      aspectRatio: String(ratio.value),
      width: 'min(100cqw, ' + (ratio.value * 100) + 'cqh)',
      height: 'min(100cqh, ' + (100 / ratio.value) + 'cqw)',
    } : null);
    const locatorStyle = computed(() => relativeStyle(props.locator, ratio.value, props.sample, props.type));
    const detailStyle = computed(() => {
      if (!props.locator?.box || props.type === 'silhouette') return null;
      const box = props.locator.box;
      return {
        left: (box[0] * 100) + '%',
        top: (box[1] * 100) + '%',
        width: (box[2] * 100) + '%',
        height: (box[3] * 100) + '%',
      };
    });
    const maskStyle = computed(() => mask.value ? {
      maskImage: 'url(' + mask.value + ')',
      WebkitMaskImage: 'url(' + mask.value + ')',
      maskSize: '100% 100%',
      WebkitMaskSize: '100% 100%',
    } : null);
    watch(() => [props.full, props.outline, props.layer, props.type, retry.value], load, { immediate: true });
    onBeforeUnmount(() => { controller?.abort(); release(); });
    return { source, detail, partial, loading, failed, frameStyle, locatorStyle, detailStyle, maskStyle, retryLoad };
  },
  template: '<div class="game-portrait" :class="{\'is-bust\': bust, \'is-loading\': loading, \'is-failed\': failed}" :aria-label="name" role="img">' +
    '<div v-if="loading" class="game-portrait__loading" role="status" aria-label="立绘加载中"><i aria-hidden="true"></i></div>' +
    '<div v-else-if="failed" class="game-portrait__error" role="alert"><img v-if="partial" class="game-portrait__partial" :src="partial" alt=""><span>图片加载失败</span><button type="button" @click="retryLoad">重新加载</button></div>' +
    '<div v-else class="game-portrait__frame" :style="frameStyle"><img class="game-portrait__original" :src="source.src" :alt="name" :style="maskStyle">' +
    '<div v-if="detail" class="game-portrait__detail" :style="detailStyle"><img :src="detail.src" alt=""></div>' +
    '<i v-if="locatorStyle" class="game-portrait__locator" :class="{\'is-sample\': locator?.samples?.[sample]}" :style="locatorStyle" aria-hidden="true"></i></div></div>',
}
