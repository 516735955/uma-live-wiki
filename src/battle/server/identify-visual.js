'use strict';
const {rng, shuffle}=require('./identify-random');
const {playableUma}=require('../../../data/sources/battle/allowlists.json');
const layers=require('./identify-layers/index.json');
const palettes=require('../../../data/sources/battle/identify-costumes.json');
const costumes = new Map(require('../../../data/sources/battle/model-manifest.json').models
  .map(m=>[m.character_id,m.variants]));
const TYPES=['colors','ears','ornament','tail','eyes','hair','shoes','silhouette'];
function variants(id,type) {
  // A roster row can briefly arrive before its model manifest during a data
  // refresh. Exclude that row cleanly instead of turning a whole game request
  // into a server error.
  const rows=costumes.get(id)||[];
  if(type==='silhouette')return rows.length?[null]:[];
  return rows.filter(v=>type==='colors'?Array.isArray(palettes[v.costumeId]):Boolean(layers[v.costumeId]?.[type]));
}

function buildVisual({type,count=10,seed}){
  if(!TYPES.includes(type))throw new TypeError('Unknown visual question');
  const rnd=rng(seed);
  const rows=shuffle(playableUma.filter(id=>variants(id,type).length),rnd).slice(0,count);
  return rows.map(answer=>{
    const choices=variants(answer,type);
    const outfit=choices[Math.floor(rnd()*choices.length)];
    const id=outfit?.costumeId;
    const colors=palettes[id];
    const reveal=outfit ? {
      modelUrl:'/api/battle/model?'+new URLSearchParams({id:answer+':'+outfit.outfit,stage:'1'}),
      outfit:outfit.outfitLabel||outfit.originalLabel,
      locator:type==='colors'?{colors}:undefined
    } : {full:'/media/characters/illustrations/'+answer+'.png'};
    const visual=type==='colors'?{kind:'swatches',colors}:
      {kind:'layer',asset:type+'/'+(id?layers[id][type]:answer)+'.webp'};
    return {type,answer,visual,reveal};
  });
}
module.exports={TYPES,buildVisual};
