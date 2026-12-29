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
// Release-local descriptors follow the matching layers across slot switches.
// Older installations can use the shared descriptor file or box geometry.
let visualDescriptors = Object.create(null);
try {
  const local=path.resolve(__dirname,'../../../data/generated/identify-visual-descriptors.json');
  const reviewed=path.join(root, 'identify-hd-v2', 'visual-descriptors.json');
  const descriptorPath = process.env.UMA_IDENTIFY_VISUAL_DESCRIPTORS || (fs.existsSync(reviewed)?reviewed:null) ||
    (fs.existsSync(local)?local:path.join(root, 'identify-visual-descriptors.json'));
  if (fs.existsSync(descriptorPath)) {
    const parsed = JSON.parse(fs.readFileSync(descriptorPath, 'utf8'));
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) visualDescriptors = parsed;
  }
} catch { /* Optional cache is advisory; never prevent the game from starting. */ }
// An isolated identify-hd candidate may publish reviewed geometry and palette
// corrections alongside its assets. Runtime consumes only normalized boxes and
// seven validated swatches; the old release remains the fallback.
let candidateCorrections = Object.create(null);
let candidatePalettes = Object.create(null);
try {
  const manifestPath = process.env.UMA_IDENTIFY_HD_MANIFEST || path.join(root, 'identify-hd-v2', 'candidate-manifest.json');
  if (fs.existsSync(manifestPath)) {
    const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    candidateCorrections = manifest?.corrections?.entries || manifest?.corrections || {};
    candidatePalettes = manifest?.metadata?.palettes || manifest?.palettes || {};
  }
} catch { /* Candidate metadata is optional and must never block startup. */ }
const correctionBox = (owner, costumeId, type) => {
  const row = candidateCorrections[owner+'/'+costumeId] || candidateCorrections[costumeId];
  const value = row?.parts?.[type];
  const box = value?.normalizedBox || value?.normalized_box || value?.box;
  return Array.isArray(box) && box.length===4 && box.every(n=>Number.isFinite(n)&&n>=0&&n<=1)
    && box[2]>0 && box[3]>0 && box[0]+box[2]<=1.000001 && box[1]+box[3]<=1.000001 ? box : null;
};
const paletteCorrection = (owner, costumeId, fallback) => {
  const value = candidatePalettes[owner+'/'+costumeId] || candidatePalettes[owner];
  if (!value || !Array.isArray(value.colors) || !Array.isArray(value.samples)) return fallback;
  if (value.colors.length!==7 || value.samples.length!==7 ||
      !value.colors.every(c=>/^#[a-f0-9]{6}$/i.test(c)) ||
      !value.samples.every(pair=>Array.isArray(pair)&&pair.length===2&&pair.every(n=>Number.isFinite(n)&&n>=0&&n<=1))) return fallback;
  return {colors:value.colors,samples:value.samples};
};
const descriptorFor = asset => {
  const value = visualDescriptors[asset];
  const vector=Array.isArray(value)?value:value?.vector;
  return Array.isArray(vector) && vector.length===(asset.includes('silhouette/')?320:136)
    && vector.every(n=>Number.isFinite(n)&&n>=0&&n<=510) ? vector : null;
};
let approvedAssets = null;
try {
  const manifestPath = path.join(root, 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    const parsed = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    const entries=Object.values(parsed?.entries||{});
    if (entries.length) {
      approvedAssets = new Map(entries.filter(e => e?.path && e.approved !== false &&
        e.category==='stand' && e.char_ids?.length===1).map(e => [e.path,e.char_ids[0]]));
    }
  }
} catch { /* The release's curated outfit and owner lists remain authoritative. */ }

// Resolve optional shared art once per release. The character draw is
// independent of how many outfits the character owns and of variant order.
const wardrobe = new Map(playableUma.map(id=>[id,[
  {id:'school',name:'特雷森制服',full:school(id),...(uniforms[id]||{})},
  ...(alternates[id]||[]).filter(o=>outfitIndex[o.id]?.owner===id &&
    fs.existsSync(path.join(root,o.path)) && (!approvedAssets || approvedAssets.get(o.path)===id)).map(o=>({
    ...o,full:'/api/character-gallery/image?path='+encodeURIComponent(o.path)
  }))
]]));

// Rendering always starts from the source geometry, including retired clues.
function sourceLooks() {
  return [...wardrobe].flatMap(([owner, looks]) => looks.map(({id, full, colors, samples}) => {
    const parts = {};
    for (const type of TYPES) {
      const uniform = id === 'school';
      const box = uniform ? provenance[owner]?.[type]?.box : outfitIndex[id]?.boxes?.[type];
      if (box && (!uniform || layers[owner]?.[type])) {
        parts[type] = { box, asset: uniform ? type+'/'+owner+'.webp' : 'outfits/'+type+'/'+id+'.webp' };
      }
    }
    return {id:owner, look:id, url:full, parts, colors, samples};
  }));
}

const pools = new Map(TYPES.map(type=>{
  const pool = new Map();
  for(const [owner,looks] of wardrobe){
    const entries=[];
    for(const {id,name,full,colors,samples} of looks){
      // School art is intentionally excluded from colour and footwear clues:
      // it is shared styling, so it cannot provide a character-specific
      // challenge. Characters without an authored alternate simply have no
      // entry in these two pools.
      if((type==='colors'||type==='shoes') && id==='school')continue;
      if(candidateCorrections[owner+'/'+id]?.exclude?.includes(type))continue;
      const base={costumeId:id,outfit:name,full};
      if(type==='colors'){
        const corrected=paletteCorrection(owner,id,{colors,samples});
        if(corrected.colors?.length===7 && corrected.samples?.length===7 &&
          corrected.colors.every(c=>/^#[a-f0-9]{6}$/i.test(c)) &&
          corrected.samples.every(pair=>pair.length===2 && pair.every(n=>Number.isFinite(n)&&n>=0&&n<=1)))
          entries.push({...base,...corrected});
      }else if(id==='school'){
        const box = provenance[owner]?.[type]?.box;
        const asset=type+'/'+owner+'.webp';
        const correctedBox=correctionBox(owner,id,type) || box;
        if(layers[owner]?.[type] && correctedBox)entries.push({...base,asset,box:correctedBox,descriptor:descriptorFor(asset)});
      }else{
        const box=outfitIndex[id]?.boxes?.[type];
        const asset='outfits/'+type+'/'+id+'.webp';
        const correctedBox=correctionBox(owner,id,type) || box;
        if(correctedBox)entries.push({...base,asset,box:correctedBox,descriptor:descriptorFor(asset)});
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

// A character with several outfits is still one possible answer. Estimate
// expected appearances by averaging over approved looks and the same 2/5/3
// difficulty mix that is used for a normal deck.
const exposureByType=new Map();
function exposureFor(type){
  if(exposureByType.has(type))return exposureByType.get(type);
  const pool=pools.get(type), groups=[], bias=new Map();
  for(const [answer,looks] of pool)for(const target of looks){
    const rows=[];
    for(const id of pool.keys()){
      if(id===answer)continue;
      const look=chooseLook(type,id,target,false,()=>.5);
      rows.push({id,similarity:descriptorSimilarity(type,look,target)});
    }
    rows.sort((a,b)=>b.similarity-a.similarity);
    for(const [size,weight] of [[10,.2],[7,.5],[4,.3]])
      groups.push({ids:rows.slice(0,size).map(row=>row.id), weight:weight/looks.length});
  }
  // Balance the three available seats, accounting for the fact that even
  // a very rare neighbour can occupy only one seat in a given quartet.
  for(let pass=0;pass<12;pass++){
    const counts=new Map();
    for(const {ids,weight} of groups){
      const selected=ids.map(id=>({id,value:1/(1+Math.exp(bias.get(id)||0))}));
      let total=selected.reduce((sum,x)=>sum+x.value,0);
      for(let i=0;i<4;i++){
        const scale=3/total;
        total=0;
        for(const row of selected){row.value=Math.min(1,row.value*scale);total+=row.value;}
      }
      for(const {id,value} of selected)counts.set(id,(counts.get(id)||0)+value*weight);
    }
    for(const id of pool.keys())bias.set(id,Math.max(-5,Math.min(5,
      (bias.get(id)||0)+.35*((counts.get(id)||0)-3))));
  }
  exposureByType.set(type,bias);
  return bias;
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
  let options=poolFor(type,id).filter(row=>!uniformOnly||row.costumeId==='school');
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
// Shuffle first to avoid roster-order ties. Only re-order eligible neighbours.
function balancedDistractors(type,rows,random,exposure){
  const counts=exposureFor(type);
  const pool=rows.map(row=>({row,priority:(counts.get(row.id)||0)+2*(exposure.get(row.id)||0)
    -row.feedback*20+random()*3}));
  const chosen=pool.sort((a,b)=>a.priority-b.priority).slice(0,3).map(x=>x.row);
  for(const row of chosen)exposure.set(row.id,(exposure.get(row.id)||0)+1);
  return chosen;
}

function buildVisual({type,count=10,seed,uniformOnly=false,feedback,balance=count===10}={}){
  const pool=pools.get(type);
  if(!pool)throw new TypeError('Unknown visual question');
  const rnd=rng(seed);
  // Keep character draw order deterministic from the fixed playableUma roster.
  const eligible = playableUma.filter(id => {
    const entries = pool.get(id);
    if (!entries?.length) return false;
    return uniformOnly ? entries.some(o => o.costumeId === 'school') : true;
  });
  const ordered = shuffle(eligible, rnd);
  // Keep the seeded stream for costumes so a deployment remains reproducible.
  const answers=ordered.slice(0,count);
  const mix=rng('options:'+seed), neighbours=rng('neighbours:'+seed);
  const tiers=count===10?shuffle([0,0,1,1,1,1,1,2,2,2],mix):[];
  const issued=new Set();
  const exposure=new Map();
  return answers.map((answer,questionIndex)=>{
    const options=poolFor(type,answer);
    const chosen = uniformOnly
      ? (options.find(o => o.costumeId === 'school') || options[0])
      : options[Math.floor(rnd()*options.length)];
    const {costumeId,outfit,full,colors,samples,asset,box}=chosen;
    const visual=asset?{kind:'layer',asset}:{kind:'swatches',colors};
    const ranked=ordered.filter(id=>id!==answer).map(id=>{
      const look=chooseLook(type,id,chosen,uniformOnly,mix);
      const similarity=descriptorSimilarity(type,look,chosen);
      return {id,look,similarity,feedback:feedbackAdjustment(feedback,type,answer,id)};
    }).sort((a,b)=>b.similarity-a.similarity);
    // Choose among close neighbours, varying the quartet instead of binding
    // the same three names to an answer on every draw.
    const tier=tiers[questionIndex]??1;
    // Do not make a question hinge on two effectively identical layers. Keep
    // the closest candidates when the pool is too small, but cap them in the
    // normal case so distractors remain visually distinct.
    const distinct=ranked.filter(row=>row.similarity<.985);
    const candidatePool=distinct.length>=3?distinct:ranked;
    const fresh=count===10?candidatePool.filter(row=>!issued.has(row.id)):candidatePool;
    const recent=(fresh.length>=3?fresh:candidatePool).slice(0,[10,7,4][tier]);
    const original=shuffle(recent,mix).slice(0,3);
    const distractors=!balance ? original
      : balancedDistractors(type,recent,neighbours,exposure);
    const choices=shuffle([answer,...distractors.map(row=>row.id)],mix);
    const choiceLooks=Object.fromEntries([[answer,costumeId],...distractors.map(row=>[row.id,row.look.costumeId])]);
    issued.add(answer);
    return {type,answer,choices,choiceLooks,visual,reveal:{full,fullBody:true,costumeId,outfit,
      locator:asset?{box}:{colors,samples}}};
  });
}
module.exports={TYPES,buildVisual,visualOptions,compareVisual,sourceLooks};
