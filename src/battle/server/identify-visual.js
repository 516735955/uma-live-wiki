'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {rng,shuffle} = require('./identify-random');
const {playableUma} = require('../../../data/sources/battle/allowlists.json');
const layers = require('./identify-layers/index.json');
const provenance = require('./identify-layers/provenance.json');
const uniforms = require('../../../data/sources/battle/identify-costumes.json');
const alternates = require('../../../data/sources/battle/identify-alternates.json');
const outfitIndex = require('./identify-layers/outfits/index.json');
const {visual:TYPES} = require('../../web/frontend/identify/rules.js');

const root = process.env.UMA_CHARACTER_ASSETS_DIR || '/var/www/umamusume/shared/character_assets';
const school = id => '/media/characters/illustrations/'+id+'.png';
// Resolve optional shared art once per release. The character draw is
// independent of how many outfits the character owns and of variant order.
const wardrobe = new Map(playableUma.map(id=>[id,[
  {id:'school',name:'特雷森制服',full:school(id),...uniforms[id]},
  ...(alternates[id]||[]).filter(o=>outfitIndex[o.id]?.owner===id && fs.existsSync(path.join(root,o.path))).map(o=>({
    ...o,full:'/api/character-gallery/image?path='+encodeURIComponent(o.path)
  }))
]]));

const pools = new Map(TYPES.map(type=>{
  const pool = new Map();
  for(const [owner,looks] of wardrobe){
    const entries=[];
    for(const {id,name,full,colors,samples} of looks){
      const base={costumeId:id,outfit:name,full};
      if(type==='colors')entries.push({...base,colors,samples});
      else if(id==='school'){
        if(layers[owner][type])entries.push({...base,asset:type+'/'+owner+'.webp',box:provenance[owner][type].box});
      }else{
        const box=outfitIndex[id].boxes[type];
        if(box)entries.push({...base,asset:'outfits/'+type+'/'+id+'.webp',box});
      }
    }
    if(entries.length)pool.set(owner,entries);
  }
  return [type,pool];
}));

function visualOptions(id){
  const parts=TYPES.filter(type=>pools.get(type).has(id));
  const outfits=(wardrobe.get(id)||[]).map(({id,name,full})=>({id,name,full}));
  return {parts,outfits};
}

function compareVisual(type,id,costumeId){
  const rows=pools.get(type)?.get(id);
  if(!rows)return null;
  return (costumeId ? rows.find(o=>o.costumeId===costumeId) : rows[0])||null;
}

function buildVisual({type,count=10,seed,uniformOnly=false}){
  const pool=pools.get(type);
  if(!pool)throw new TypeError('Unknown visual question');
  const rnd=rng(seed);
  const candidates=uniformOnly?[...pool.keys()].filter(id=>layers[id]?.[type]):[...pool.keys()];
  return shuffle(candidates,rnd).slice(0,count).map(answer=>{
    const options=pool.get(answer);
    const {costumeId,outfit,full,colors,samples,asset,box}=options[uniformOnly?0:Math.floor(rnd()*options.length)];
    const visual=asset?{kind:'layer',asset}:{kind:'swatches',colors};
    return {type,answer,visual,reveal:{full,fullBody:true,costumeId,outfit,
      locator:asset?{box}:{colors,samples}}};
  });
}
module.exports={TYPES,buildVisual,visualOptions,compareVisual};
