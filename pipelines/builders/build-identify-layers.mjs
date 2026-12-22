// node pipelines/builders/build-identify-layers.mjs <directory of stage GLBs named by costumeId>
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright';
import {meshParts} from './identify-mesh.mjs';
import {bangs} from './identify-bangs.mjs';
import {render} from './identify-render.mjs';
const base=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../..');
const source=process.argv[2];
const target=process.argv[3] || path.join(base,'src/battle/server/identify-layers');
if(!source)throw Error('Specify GLB directory');
const models=JSON.parse(fs.readFileSync(path.join(base,'data/sources/battle/model-manifest.json'))).models;
const requested=new Set((process.argv[4]||'eyes,tail,hair,shoes,ears,ornament,silhouette').split(','));
const {earLayers}=requested.has('ears')||requested.has('ornament')?await import('./identify-ears.mjs'):{};
const {shoes}=requested.has('shoes')?await import('./identify-shoes.mjs'):{};
const browser=await chromium.launch({channel:process.env.CHROME_CHANNEL||'chrome',headless:true});
const page=await browser.newPage();
// Costume-specific selections reviewed against the projected mesh islands.
// A covered ear is not a bare ear. Outfits remain eligible in other categories.
const otherEar=new Set([102901,103301,103501,103516,104426,105601,105002,108801,110801,111901]);
const unavailable={
  ears:new Set([100201,100230,100343,100846,100946,101226,101501,101510,102020,102143,102202,
    102226,102301,102346,102440,102913,103443,103502,103640,103826,104240,104946,105016,105201,
    105210,105840,106001,106010,106101,106501,106601,106702,106710,106901,107250,108626,108830,
    108901,109201,109301,109701,110401,110410,110501,110523,110601,110623,110840,111301,111626,
    111701,113501,114901]),
  ornament:new Set([100902,100946,109601,110301,100410,100730,101013,101023,101826,101840,102020,102401,102901,103002,103101,103201,103230,103301,104240,104426,105001,105016,105301,106501,107002,107250,107446,108220,108801,109401,110501,111301,112401]),
  hair:new Set([100101,100730,101102,101201,101416,102001,102030,102143,102440,102713,102840,103502,103640,104150,104301,104401,104601,104723,105210,106050,106710,108301,108520,108801,109101,109850,110523]),
  shoes:new Set([103943,109450,110410,113201])
};
const index={},gaps={};
const layer=(parts,pattern)=>parts.filter(p=>pattern.test(p.name)).map(part=>({part,triangles:part.triangles}));
async function silhouette(id){
  const bytes=fs.readFileSync(path.join(base,'media/characters/illustrations',id+'.png'));
  const output=await page.evaluate(async src=>{
    const img=new Image();img.src=src;await img.decode();
    const c=document.createElement('canvas'),ctx=c.getContext('2d');
    c.height=700;c.width=Math.round(700*img.width/img.height);
    ctx.drawImage(img,0,0,c.width,c.height);
    ctx.globalCompositeOperation='source-in';ctx.fillStyle='#20203e';ctx.fillRect(0,0,c.width,c.height);
    return c.toDataURL('image/webp',.92).split(',')[1];
  },'data:image/png;base64,'+bytes.toString('base64'));
  return Buffer.from(output,'base64');
}
async function renderLayer(selected,angle=0,tilt=0,eyes=false){
  if(!selected?.length)return;
  const layers=selected.map(({part,triangles})=>{
    const ids=[...new Set(triangles.flat())],map=new Map(ids.map((id,k)=>[id,k]));
    return {positions:ids.map(i=>part.positions[i]),uvs:ids.map(i=>part.uvs[i]),image:part.image,
      triangles:triangles.map(t=>t.map(i=>map.get(i)))};
  });
  const result=await page.evaluate(render,{layers,angle,tilt,eyes});
  if(result)return Buffer.from(result,'base64');
}
function save(type,file,bytes){
  const dir=path.join(target,type);
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,file+'.webp'),bytes);
}
try {
  for(const m of models){
    const seen={};
    if(requested.has('silhouette'))save('silhouette',m.character_id,await silhouette(m.character_id));
    for(const v of m.variants){
      const file=path.join(source,v.costumeId+'.glb');
      if(!fs.existsSync(file)){
        if(!process.argv[3])throw Error('Missing model '+v.costumeId);
        continue;
      }
      const p=meshParts(fs.readFileSync(file));
      const ear=earLayers?.(p,otherEar.has(Number(v.costumeId)),Number(v.costumeId));
      const item=index[v.costumeId]={};
      for(const type of requested){
        if(type==='silhouette'||unavailable[type]?.has(Number(v.costumeId)))continue;
        const tiles={
          eyes:()=>[layer(p,/_eye_eye/i),0,0,true],tail:()=>[layer(p,/mtail/i),1.05,-.09],
          hair:()=>[bangs(p,Number(v.costumeId))],shoes:()=>[shoes(p,Number(v.costumeId)),-.56,.09],
          ears:()=>[ear.ears],ornament:()=>[ear.ornament]
        };
        const bytes=await renderLayer(...tiles[type]());
        if(!bytes){(gaps[type]??=[]).push(v.costumeId);continue;}
        const variants=seen[type]??=[];
        const prior=variants.find(row=>row.bytes.equals(bytes));
        if(prior){item[type]=prior.id;continue;}
        item[type]=v.costumeId;
        save(type,v.costumeId,bytes);
        variants.push({bytes,id:v.costumeId});
      }
    }
  }
  fs.writeFileSync(path.join(target,'index.json'),JSON.stringify(index)+'\n');
  console.log('Rendered',Object.keys(index).length,'costumes. Unavailable layers:',JSON.stringify(gaps));
}finally{await browser.close()}
