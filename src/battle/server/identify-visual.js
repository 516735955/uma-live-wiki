'use strict';
const {rng, shuffle}=require('./identify-random');
const {playableUma}=require('../../../data/sources/battle/allowlists.json');
const layers=require('./identify-layers/index.json');
const palettes=require('../../../data/sources/battle/identify-costumes.json');
const costumes = new Map(require('../../../data/sources/battle/model-manifest.json').models
  .map(m=>[m.character_id,m.variants]));
const TYPES=['colors','ears','ornament','tail','eyes','hair','shoes','silhouette'];
function buildVisual({type,count=10,seed}){
  if(!TYPES.includes(type))throw new TypeError('Unknown visual question');
  const rnd=rng(seed);
  const eligible=new Map();
  for(const id of playableUma){
    if(type==='colors'){
      const outfits=(costumes.get(id)||[]).filter(v=>Array.isArray(palettes[v.costumeId]));
      if(outfits.length)eligible.set(id,outfits);
    }else if(layers[id]?.[type]){
      eligible.set(id,layers[id][type]);
    }
  }
  return shuffle([...eligible.keys()],rnd).slice(0,count).map(answer=>{
    const source=eligible.get(answer);
    if(type!=='colors'){
      return {type,answer,
        visual:{kind:'layer',asset:type+'/'+answer+'.webp'},
        reveal:{full:'/media/characters/'+source+'/'+answer+'.png',fullBody:source==='illustrations'}
      };
    }
    const outfit=source[Math.floor(rnd()*source.length)];
    const colors=palettes[outfit.costumeId];
    return {type,answer,visual:{kind:'swatches',colors},reveal:{
      modelUrl:'/api/battle/model?'+new URLSearchParams({id:answer+':'+outfit.outfit,stage:'1'}),
      outfit:outfit.outfitLabel||outfit.originalLabel,locator:{colors}
    }};
  });
}
module.exports={TYPES,buildVisual};
