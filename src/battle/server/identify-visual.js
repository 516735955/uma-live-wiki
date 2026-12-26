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
// This optional cache is generated on the authorized Wiki server from the
// isolated WebP layers. It is intentionally not part of the release package:
// the server can regenerate it when the image set changes, while local/dev
// installs safely retain the box-based fallback below.
let visualDescriptors = Object.create(null);
try {
  const descriptorPath = process.env.UMA_IDENTIFY_VISUAL_DESCRIPTORS ||
    path.join(root, 'identify-visual-descriptors.json');
  if (fs.existsSync(descriptorPath)) {
    const parsed = JSON.parse(fs.readFileSync(descriptorPath, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) visualDescriptors = parsed;
  }
} catch { /* Optional cache is advisory; never prevent the game from starting. */ }
const descriptorFor = asset => {
  const value = visualDescriptors[asset];
  return Array.isArray(value) ? value : (Array.isArray(value?.vector) ? value.vector : null);
};
let approvedAssets = null;
try {
  const manifestPath = path.join(root, 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    if (Array.isArray(parsed?.entries)) {
      approvedAssets = new Set(parsed.entries.filter(e => e?.path && e.approved !== false).map(e => String(e.path)));
    }
  }
} catch { /* Fall back to on-disk existence check when manifest is unavailable. */ }

// Resolve optional shared art once per release. The character draw is
// independent of how many outfits the character owns and of variant order.
const wardrobe = new Map(playableUma.map(id=>[id,[
  {id:'school',name:'特雷森制服',full:school(id),...(uniforms[id]||{})},
  ...(alternates[id]||[]).filter(o=>outfitIndex[o.id]?.owner===id &&
    fs.existsSync(path.join(root,o.path)) && (!approvedAssets || approvedAssets.has(o.path))).map(o=>({
    ...o,full:'/api/character-gallery/image?path='+encodeURIComponent(o.path)
  }))
]]));

const pools = new Map(TYPES.map(type=>{
  const pool = new Map();
  for(const [owner,looks] of wardrobe){
    const entries=[];
    for(const {id,name,full,colors,samples} of looks){
      const base={costumeId:id,outfit:name,full};
      if(type==='colors'){
        if(Array.isArray(colors) && colors.length) entries.push({...base,colors,samples});
      }else if(id==='school'){
        const box = provenance[owner]?.[type]?.box;
        const asset=type+'/'+owner+'.webp';
        if(layers[owner]?.[type] && box)entries.push({...base,asset,box,descriptor:descriptorFor(asset)});
      }else{
        const box=outfitIndex[id]?.boxes?.[type];
        const asset='outfits/'+type+'/'+id+'.webp';
        if(box)entries.push({...base,asset,box,descriptor:descriptorFor(asset)});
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

function hexRgb(value){
  const match=/^#?([0-9a-f]{6})$/i.exec(String(value||''));
  if(!match)return [0,0,0];
  const n=Number.parseInt(match[1],16);
  return [n>>16,(n>>8)&255,n&255];
}

function lookDescriptor(type,look){
  if(type==='colors'){
    const colors=(look.colors||[]).map(hexRgb);
    if(!colors.length)return [0,0,0];
    return [0,1,2].map(channel=>colors.reduce((sum,rgb)=>sum+rgb[channel],0)/colors.length/255)
      .concat(colors.map(rgb=>rgb.map(v=>v/255)).flat());
  }
  const [x,y,width,height]=look.box||[0,0,1,1];
  return [x,y,width,height,x+width/2,y+height/2,width*height,width/Math.max(height,0.001)];
}

const distances=new WeakMap();
function descriptorSimilarity(type,left,right){
  let table=distances.get(left);
  if(!table)distances.set(left,table=new WeakMap());
  let value=table.get(right);
  if(value===undefined){
    value=compareDescriptors(type,left,right);
    table.set(right,value);
  }
  return value;
}
function compareDescriptors(type,left,right){
  if(type!=='colors' && left?.descriptor?.length && right?.descriptor?.length){
    const length=Math.min(left.descriptor.length,right.descriptor.length);
    let distance=0;
    for(let i=0;i<length;i++)distance+=Math.abs(left.descriptor[i]-right.descriptor[i]);
    return 1/(1+distance/(Math.max(1,length)*48));
  }
  const a=left.signature??=lookDescriptor(type,left);
  const b=right.signature??=lookDescriptor(type,right);
  let distance=0;
  for(let i=0;i<Math.min(a.length,b.length);i++)distance+=Math.abs(a[i]-b[i])*(type==='colors'||i!==7?1:0.12);
  return 1/(1+distance/Math.max(1,a.length));
}

function poolFor(type,id){return pools.get(type)?.get(id)||[];}

function chooseLook(type,id,target,uniformOnly,random){
  const options=poolFor(type,id).filter(row=>!uniformOnly||row.costumeId==='school');
  if(!options.length)return null;
  if(!target||options.length===1)return options[0];
  let best=null,maximum=-1;
  for(const look of options){
    const value=descriptorSimilarity(type,look,target);
    if(value>maximum || (value===maximum && random()<.5)){best=look;maximum=value;}
  }
  return best;
}

function feedbackAdjustment(feedback,type,answer,candidate){
  if(typeof feedback!=='function')return 0;
  const value=Number(feedback(type,answer,candidate));
  if(!Number.isFinite(value))return 0;
  return Math.max(0,Math.min(1,value))*.045;
}

function buildVisual({type,count=10,seed,uniformOnly=false,feedback}={}){
  const pool=pools.get(type);
  if(!pool)throw new TypeError('Unknown visual question');
  const rnd=rng(seed);
  // Keep character draw order deterministic from the fixed playableUma roster so
  // adding an optional alternate costume on disk never reshuffles daily picks.
  const eligible = playableUma.filter(id => {
    const entries = pool.get(id);
    if (!entries?.length) return false;
    return uniformOnly ? entries.some(o => o.costumeId === 'school') : true;
  });
  const ordered = shuffle(eligible, rnd);
  // The shuffle is complete. Keep its seeded stream for costumes so a
  // deployment cannot change today's already issued illustration.
  const answers=ordered.slice(0,count);
  const mix=rng('options:'+seed);
  const tiers=count===10?shuffle([0,0,1,1,1,1,1,2,2,2],mix):[];
  const issued=new Set();
  return answers.map((answer,questionIndex)=>{
    const options=poolFor(type,answer);
    const chosen = uniformOnly
      ? (options.find(o => o.costumeId === 'school') || options[0])
      : options[Math.floor(rnd()*options.length)];
    const {costumeId,outfit,full,colors,samples,asset,box}=chosen;
    const visual=asset?{kind:'layer',asset}:{kind:'swatches',colors};
    const ranked=ordered.filter(id=>id!==answer).map(id=>{
      const look=chooseLook(type,id,chosen,uniformOnly,mix);
      return {id,look,similarity:descriptorSimilarity(type,look,chosen)+feedbackAdjustment(feedback,type,answer,id)};
    }).sort((a,b)=>b.similarity-a.similarity);
    // Choose among close neighbours, varying the quartet instead of binding
    // the same three names to an answer on every draw.
    const tier=tiers[questionIndex]??1;
    const fresh=count===10?ranked.filter(row=>!issued.has(row.id)):ranked;
    const recent=(fresh.length>=3?fresh:ranked).slice(0,[10,7,4][tier]);
    const distractors=shuffle(recent,mix).slice(0,3);
    const choices=shuffle([answer,...distractors.map(row=>row.id)],mix);
    const choiceLooks=Object.fromEntries([[answer,costumeId],...distractors.map(row=>[row.id,row.look.costumeId])]);
    issued.add(answer);
    return {type,answer,choices,choiceLooks,visual,reveal:{full,fullBody:true,costumeId,outfit,
      locator:asset?{box}:{colors,samples}}};
  });
}
module.exports={TYPES,buildVisual,visualOptions,compareVisual};
