import {transfer} from './connection.js';

const {watch,ref,computed}=Vue;
const galleries=new Map();

async function pictures(id,signal) {
  if(galleries.has(id)) return galleries.get(id);
  const response=await transfer('/api/character-gallery?id='+encodeURIComponent(id),{
    signal,limit:5000,decode:r=>r.json()
  });
  const rows=response.entries||[];
  if (galleries.size>=12) galleries.delete(galleries.keys().next().value);
  galleries.set(id,rows);
  return rows;
}
function sticker(entries,costumeId) {
  if(!costumeId)return;
  const images=entries.filter(e=>e.category==='chibi'&&String(e.costumeId)===String(costumeId));
  return images.find(e=>String(e.pose)==='0011')||images[0];
}
export function useAlbum({home,g,r,hero,request,find,tell}) {
  const page=ref(null), query=ref(''), mode=ref('all'), preview=ref(null), albums=ref(null);
  const loading=ref(false), failed=ref(false), stamps=ref(null), memory=ref(null);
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
  const outfits=computed(()=> (albums.value?.outfits||[]).map(o=>({
    ...o,got:entry.value.outfits?.includes(String(o.id)), image:sticker(albums.value.photos,String(o.id))?.url||o.full
  })));
  const souvenir=computed(()=>entry.value.correct? (albums.value?.photos||[]).filter(e=>
    ['valentines','support','socials','1koma','anime','story'].includes(e.category)
  ):[]);
  const sample=ref(0), zoom=ref(false);
  const pointer=computed(()=>{
    const p=preview.value;
    const b=p?.box;
    const pt=p?.samples?.[sample.value];
    if(pt)return {left:pt[0]*100+'%',top:pt[1]*100+'%',background:p.colors[sample.value]};
    if(!b||b[2]===1)return null;
    return {left:(b[0]+b[2]/2)*100+'%',top:(b[1]+b[3]/2)*100+'%'};
  });
  const memento=ref(null);
  const badgeInfo=ref(null);
  let active;
  async function demonstrate(type,character) {
    const ticket={type,loading:true};
    sample.value=0;zoom.value=false;
    preview.value=ticket;
    try{
      const ex=await request('example',{type,...(character&&{character})});
      if(Vue.toRaw(preview.value)===ticket)preview.value=ex;
    } catch {
      if(Vue.toRaw(preview.value)!==ticket)return;
      preview.value=null;tell('示例读取失败，请重试');
    }
  }
  function close(){
    active?.abort();
    preview.value=null;page.value=null;albums.value=null;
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
  watch([()=>r.value?.answer,()=>hero.value?.id,()=>reward.value?.outfit,()=>g.value?.phase],async(vals,old,onCleanup)=>{
    const [answer,id,outfit,phase]=vals;
    stamps.value=null;memory.value=null;memento.value=null;badgeInfo.value=null;
    if(!answer)return;
    const controller=new AbortController();
    onCleanup(()=>controller.abort());
    if(outfit && phase==='end') {
      const award=reward.value;
      const [rows,book]=await Promise.all([pictures(award.id,controller.signal).catch(()=>[]),
        request('album',{character:award.id},null,controller.signal).catch(()=>null)]);
      if(controller.signal.aborted)return;
      badgeInfo.value=book?.outfits.find(o=>String(o.id)===outfit);
      memory.value=sticker(rows,outfit)?.url||badgeInfo.value?.full;
    } else if(phase==='reveal'||g.value?.mode==='daily'||phase==='end'&&r.value!==g.value.result){
      const rows=await pictures(id,controller.signal).catch(()=>[]);
      if(controller.signal.aborted)return;
      if(r.value?.correct)stamps.value=rows.find(e=>e.category==='stamp'&&e.charIds?.length===1&&!e.caption?.includes('(EN)'))?.url;
      const gifts=rows.filter(e=>e.category==='valentines'&&e.width!==e.height&&e.charIds?.length===1);
      memento.value=gifts[g.value.index%gifts.length]||rows.find(e=>e.category==='socials'&&e.charIds?.length===1);
    }
  });
  return Vue.reactive({sample,pointer,zoom,demonstrate,memento,badgeInfo,page,query,mode,open,close,roster,entry,progress,preview,albums,loading,failed,stamps,memory,reward,outfits,souvenir});
}
