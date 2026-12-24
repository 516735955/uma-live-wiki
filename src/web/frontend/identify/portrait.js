import { transfer } from './connection.js';

// Decoding is part of preparation. Never put a stale response in the next round.
export function decodeLayer(url, signal) {
  return transfer(url,{signal,limit:4500,retry:true,async decode(res,attempt){
    const img=new Image();
    img.alt='';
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

export async function drawPortrait(container, visual, signal) {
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
  const img=await decodeLayer(visual.asset,signal);
  if(signal.aborted || !container?.isConnected) {
    URL.revokeObjectURL(img.src);
    return;
  }
  container.replaceChildren(img);
  return img.src;
}
