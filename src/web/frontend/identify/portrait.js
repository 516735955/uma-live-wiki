import { transfer } from './connection.js';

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
  return transfer(url,{signal,limit:4500,retry:true,async decode(res,attempt){
    const img=new Image();
    img.alt=alt;
    img.src=URL.createObjectURL(await res.blob());
    try {
      await img.decode();
      if (attempt.aborted || !img.naturalWidth) throw new Error('题图已失效');
      return img;
    } catch (error) {
      URL.revokeObjectURL(img.src);
      throw error;
    }
  }});
}

export async function drawPortrait(container, visual, signal, label = '本题视觉线索图') {
  if (!container?.isConnected) throw new Error('画布未就绪');
  if(visual.kind==='swatches'){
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
