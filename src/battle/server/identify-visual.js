'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {rng,shuffle} = require('./identify-random');
const {playableUma} = require('../../../data/sources/battle/allowlists.json');
const layers = require('./identify-layers/index.json');
const provenance = require('./identify-layers/provenance.json');
const uniforms = require('../../../data/sources/battle/identify-costumes.json');
const alternates = require('../../../data/sources/battle/identify-alternates.json');
const {visual:TYPES} = require('../../web/frontend/identify/rules.js');

const root = process.env.UMA_CHARACTER_ASSETS_DIR || '/var/www/umamusume/shared/character_assets';
const school = id => '/media/characters/illustrations/'+id+'.png';
// Resolve optional shared art once per release. The character draw is
// independent of how many outfits the character owns and of variant order.
const wardrobe = new Map(playableUma.map(id=>[id,[
  {id:'school',name:'特雷森制服',full:school(id),...uniforms[id]},
  ...(alternates[id]||[]).filter(o=>fs.existsSync(path.join(root,o.path))).map(o=>({
    ...o,full:'/api/character-gallery/image?path='+encodeURIComponent(o.path)
  }))
]]));
const pools = new Map(TYPES.map(type=>[type,playableUma.filter(id=>type==='colors'||layers[id]?.[type])]));

function visualOptions(id){
  const parts=TYPES.filter(type=>pools.get(type).includes(id));
  const outfits=(wardrobe.get(id)||[]).map(({id,name,full})=>({id,name,full}));
  return {parts,outfits};
}

function compareVisual(type,id){
  if(!pools.get(type)?.includes(id))return null;
  if(type==='colors') return {colors:uniforms[id].colors,samples:uniforms[id].samples};
  return {asset:type+'/'+id+'.webp',box:provenance[id][type].box};
}

function buildVisual({type,count=10,seed}){
  if(!pools.has(type))throw new TypeError('Unknown visual question');
  const rnd=rng(seed);
  return shuffle([...pools.get(type)],rnd).slice(0,count).map(answer=>{
    if(type!=='colors'){
      const {asset,box}=compareVisual(type,answer);
      return {type,answer,visual:{kind:'layer',asset},
        reveal:{full:school(answer),fullBody:true,locator:{box},
          ...(type==='silhouette'&&{costumeId:'school',outfit:'特雷森制服'})}};
    }
    const options=wardrobe.get(answer);
    const {id,name,full,colors,samples}=options[Math.floor(rnd()*options.length)];
    return {type,answer,visual:{kind:'swatches',colors},
      reveal:{full,fullBody:true,costumeId:id,outfit:name,locator:{colors,samples}}};
  });
}
module.exports={TYPES,buildVisual,visualOptions,compareVisual};
