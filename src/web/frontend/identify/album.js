import {transfer} from './connection.js';

const {watch,ref,computed}=Vue;
const galleries=new Map();

async function pictures(id,signal) {
  const key=String(id);
  if(galleries.has(key)) return galleries.get(key);
  const response=await transfer('/api/character-gallery?id='+encodeURIComponent(id)+'&view=stickers',{
    signal,limit:5000,decode:r=>r.json()
  });
  const rows=response.entries||[];
  if (galleries.size>=12) galleries.delete(galleries.keys().next().value);
  galleries.set(key,rows);
  return rows;
}
function sticker(entries,costumeId) {
  if(!costumeId)return;
  const images=entries.filter(e=>e.category==='chibi'&&String(e.costumeId)===String(costumeId));
  return images.find(e=>String(e.pose)==='0011')||images[0];
}

export function useAlbum({home,g,r,hero,answerIndex,reviewing,request,find,tell}) {
  const page=ref(null), query=ref(''), mode=ref('all'), preview=ref(null), albums=ref(null);
  const loading=ref(false), failed=ref(false), stamps=ref(null), memory=ref(null);
  const demoRatio=ref(0), demoLoaded=ref(false), demoFailed=ref(false);
  const photoLoaded=ref(false), photoFailed=ref(false), photoRetry=ref(0);

  const unlocked=computed(()=>home.value?.mine?.discoveries||{});
  const entry=computed(()=>unlocked.value[page.value]||{});
  const progress=computed(()=>Object.values(unlocked.value).reduce((p,c)=>{
    p.parts+=c.parts?.length||0;
    p.looks+=c.outfits?.length||0;
    return p;
  },{parts:0,looks:0}));
  const roster=computed(()=>{
    const rows=query.value.trim()?find(query.value).map(hit=>hit.row):home.value.roster;
    return rows.filter(c=>mode.value==='all'||(mode.value==='found')===!!unlocked.value[c.id]);
  });
  // The detail shelf is a record of discoveries, rather than a catalogue of
  // locked previews.  Keep the server's outfit order, but expose only outfits
  // that this account has actually earned.  This also prevents a thumbnail
  // endpoint from leaking an undiscovered costume through the disabled card.
  const outfits=computed(()=> (albums.value?.outfits||[]).flatMap(o=>{
    if(!Array.isArray(entry.value.outfits)||!entry.value.outfits.some(id=>String(id)===String(o.id)))return [];
    const image=sticker(albums.value.photos,String(o.id))?.url||o.full;
    return [{...o,got:true,thumb:image,image}];
  }));
  const sample=ref(0), zoom=ref(false);
  const demoFrame=computed(()=>demoRatio.value?{
    aspectRatio:String(demoRatio.value),
    width:'min(100cqw,'+(100*demoRatio.value)+'cqh)',
  }:null);
  const pointer=computed(()=>{
    const p=preview.value;
    if(!p || !demoLoaded.value)return null;
    const b=p.box;
    const pt=p.samples?.[sample.value];
    if(pt)return {left:pt[0]*100+'%',top:pt[1]*100+'%','--sample':p.colors[sample.value]};
    if(!b||b[2]===1)return null;
    return {left:b[0]*100+'%',top:b[1]*100+'%',width:b[2]*100+'%',height:b[3]*100+'%'};
  });
  const badgeInfo=ref(null);
  let active, demoController;

  const layerReady=ref(false);
  const demoReady=computed(()=>demoLoaded.value && (!preview.value?.image || layerReady.value));
  function resetPreviewMedia() {
    layerReady.value=false;
    demoRatio.value=0; demoLoaded.value=false; demoFailed.value=false;
    photoLoaded.value=false; photoFailed.value=false; photoRetry.value=0;
  }
  function openPhoto(url, thumb='') {
    if (!url) return;
    resetPreviewMedia();
    preview.value={kind:'photo',url,thumb:thumb && thumb!==url ? thumb : ''};
  }
  function onDemoLoad({target}) {
    if (!target?.isConnected || !target.naturalWidth || !target.naturalHeight) return;
    demoRatio.value=target.naturalWidth/target.naturalHeight;
    demoLoaded.value=true;
  }
  function onDemoError({target}) {
    if(!target?.isConnected)return;
    demoFailed.value=true;
  }
  function onPhotoLoad({target}) {
    if (!target?.isConnected || !target.naturalWidth) return;
    photoLoaded.value=true;
    photoFailed.value=false;
  }
  function onPhotoError() {
    photoLoaded.value=false;
    photoFailed.value=true;
  }
  function retryPreview() {
    const p=preview.value;
    if (!p) return;
    if (p.kind==='photo') {
      photoFailed.value=false;
      photoLoaded.value=false;
      photoRetry.value++;
    } else if (p.id && p.type) {
      demonstrate(p.type, p.character);
    }
  }
  function clearFilters() {
    query.value='';
    mode.value='all';
  }
  function closePreview() {
    demoController?.abort();
    demoController=null;
    preview.value=null;
    resetPreviewMedia();
  }
  async function demonstrate(type,character) {
    demoController?.abort();
    const ctrl=demoController=new AbortController();
    resetPreviewMedia();
    const ticket={kind:'demo',type,character,loading:true};
    sample.value=0;zoom.value=false;
    preview.value=ticket;
    try{
      const ex=await request('example',{type,...(character&&{character})},null,ctrl.signal);
      if(!ctrl.signal.aborted && Vue.toRaw(preview.value)===ticket)preview.value={kind:'demo',type,character,...ex};
    } catch (error) {
      if(ctrl.signal.aborted || Vue.toRaw(preview.value)!==ticket)return;
      preview.value=null;tell(error.status===409&&character?error.message:'示例加载失败，请重试');
    }
  }
  function close(){
    active?.abort();
    closePreview();page.value=null;albums.value=null;
  }
  async function open(id) {
    close();page.value=id;
    const controller=active=new AbortController();
    loading.value=true;failed.value=false;
    try {
      const [options,photos]=await Promise.all([
        request('album',{character:id},null,controller.signal),
        pictures(id,controller.signal).catch(()=>[]),
      ]);
      if(!controller.signal.aborted)albums.value={...options,photos};
    } catch { if(!controller.signal.aborted)failed.value=true; }
    finally {if(!controller.signal.aborted)loading.value=false;}
  }
  // These requests run only after the shared reveal, never on the observation clock.
  const reward=computed(()=>g.value?.phase==='end'&&(
    g.value.progress?.discoveries?.find(d=>d.outfit&&d.outfit!=='school')||
    g.value.progress?.discoveries?.find(d=>d.outfit)));
  watch([()=>r.value?.answer,()=>hero.value?.id,()=>reward.value?.outfit,()=>g.value?.phase,()=>answerIndex?.value,()=>reviewing?.value],async(vals,old,onCleanup)=>{
    const [answer,id,outfit,phase,,isReviewing]=vals;
    stamps.value=null;memory.value=null;badgeInfo.value=null;
    if(!answer)return;
    const controller=new AbortController();
    onCleanup(()=>controller.abort());
    if(outfit && phase==='end' && !isReviewing) {
      const award=reward.value;
      const [rows,book]=await Promise.all([pictures(award.id,controller.signal).catch(()=>[]),
        request('album',{character:award.id},null,controller.signal).catch(()=>null)]);
      if(controller.signal.aborted)return;
      badgeInfo.value=book?.outfits?.find(o=>String(o.id)===outfit) || null;
      memory.value=sticker(rows,outfit)?.url||badgeInfo.value?.full;
    } else if(phase==='reveal'||g.value?.mode==='daily'||isReviewing){
      const rows=await pictures(id,controller.signal).catch(()=>[]);
      if(controller.signal.aborted)return;
      if(r.value?.correct)stamps.value=rows.find(e=>e.category==='stamp'&&e.charIds?.length===1&&!e.caption?.includes('(EN)'))?.url;
    }
  });
  return Vue.reactive({
    sample,pointer,zoom,demoFrame,demoLoaded,demoFailed,demoReady,layerReady,photoLoaded,photoFailed,photoRetry,
    demonstrate,openPhoto,closePreview,clearFilters,onDemoLoad,onDemoError,onPhotoLoad,onPhotoError,retryPreview,
    badgeInfo,page,query,mode,open,close,roster,entry,progress,preview,albums,loading,failed,
    stamps,memory,reward,outfits,
  });
}
