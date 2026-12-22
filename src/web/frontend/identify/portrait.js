// Decode the anonymous tile while the preparation screen still covers it.
export async function drawPortrait(container, visual) {
  if(visual.kind==='swatches'){
    const grid=document.createElement('div');
    grid.className='spectrum';
    for(const color of visual.colors) {
      const tile=document.createElement('i');
      tile.style.backgroundColor=color;
      grid.append(tile);
    }
    container.replaceChildren(grid);
    return;
  }
  const img=new Image();
  img.alt='';
  const res=await fetch(visual.asset,{cache:'no-store',signal:AbortSignal.timeout(12000)});
  if(!res.ok)throw new Error("Missing clue");
  img.src=URL.createObjectURL(await res.blob());
  try { await img.decode(); }
  catch(e) { URL.revokeObjectURL(img.src); throw e; }
  container.replaceChildren(img);
  return img.src;
}
