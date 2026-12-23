// Build private question sprites from the same official artwork used at reveal.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const base = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const wardrobe = process.argv[2] === '--wardrobe';
const target = process.argv[wardrobe ? 3 : 2] || path.join(base, 'src/battle/server/identify-layers');
const read = file => JSON.parse(fs.readFileSync(path.join(base, file), 'utf8'));
const { playableUma } = read('data/sources/battle/allowlists.json');
const parts = ['ears', 'ornament', 'eyes', 'hair', 'tail', 'shoes'];
const mapping=read('pipelines/builders/identify-art/registration.json');
const atlas = new Map(playableUma.map(id => [id, { silhouette: {source: 'illustrations'} }]));
for (const file of ['ears', 'eyes', 'tails', 'fringe', 'boots']) {
  const masks = read('pipelines/builders/identify-art/' + file + '.json');
  for (const [id, row] of Object.entries(masks)) {
    if (!atlas.has(id)) throw Error('Unknown character ' + id);
    for (const [part, value] of Object.entries(row)) {
      if (part === 'source' || !value) continue;
      const { source = row.source, d } = typeof value === 'string' ? {d: value} : value;
      if (!parts.includes(part) || atlas.get(id)[part] || !['official','illustrations'].includes(source)
          || !/^M.+z$/i.test(d?.trim() || '')) throw Error('Invalid layer ' + id + '/' + part);
      atlas.get(id)[part] = {source, d};
    }
  }
}

async function project({src, paths, outline, trim}) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const sprites = {};
  const boxes = {};
  // Galleries include white and shaded backgrounds. Intersect each hand
  // trace with the figure contour, preserving negative spaces between limbs.
  const mask = new Path2D();
  const footBoundary = new Path2D();
  if (trim) {
    const [s,x,y] = paths.silhouette.transform;
    footBoundary.addPath(new Path2D(trim),new DOMMatrix([s,0,0,s,x,y]));
  }
  if (outline?.length) {
    const [width, height, contours] = outline;
    for (const points of contours) {
      for (let i=0; i<points.length; i+=2) {
        const x=(points[i]+.5)*img.width/width, y=(points[i+1]+.5)*img.height/height;
        if (i===0) mask.moveTo(x,y);
        else mask.lineTo(x,y);
      }
      mask.closePath();
    }
  }
  for (const [type, spec] of Object.entries(paths)) {
    const {d,transform:[scale,tx,ty]}=spec;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', type === 'silhouette' ? {} : {willReadFrequently:true});
    if (type === 'silhouette') {
      canvas.height = 700;
      canvas.width = Math.round(700 * img.width / img.height);
      if(outline?.length) {
        ctx.scale(canvas.width/img.width,canvas.height/img.height);
        if(trim)ctx.clip(footBoundary);
        ctx.fillStyle='#20203e';
        ctx.fill(mask,'evenodd');
        ctx.resetTransform();
      } else ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      ctx.globalCompositeOperation = 'source-in';
      ctx.fillStyle = '#20203e';
      ctx.fillRect(0,0,canvas.width,canvas.height);
      sprites[type] = canvas.toDataURL('image/webp', .92).split(',')[1];
      boxes[type]=[0,0,1,1];
      continue;
    }
    // Keep the original alpha at the outside edge. The traced path defines
    // all interior boundaries, including gaps between strands and accessories.
    canvas.width = img.width;
    canvas.height = img.height;
    // Scale the old hand-traced path without scaling the source image. The
    // clip is therefore in full-body coordinates while pixels stay intact.
    const projectedPath = new Path2D();
    projectedPath.addPath(new Path2D(d), new DOMMatrix([scale, 0, 0, scale, tx, ty]));
    if (outline?.length) ctx.clip(mask,'evenodd');
    if(trim)ctx.clip(footBoundary);
    ctx.clip(projectedPath, 'evenodd');
    ctx.drawImage(img, 0, 0);
    const image = ctx.getImageData(0,0,img.width,img.height);
    const pixels = image.data;
    if (type === 'tail' || type === 'ears' || type === 'shoes' || outline) {
      // The outlines can extend into transparent space. Discard disconnected
      // fragments of a neighbouring limb, retaining both shoes for stance.
      const labels = new Int32Array(img.width*img.height);
      const islands = [];
      for (let start=0; start<labels.length; start++) {
        if (labels[start] || !pixels[start*4+3]) continue;
        const label = islands.length+1;
        labels[start] = label;
        const stack = [start];
        let area = 0;
        while (stack.length) {
          const i = stack.pop();
          area++;
          for (const j of [i-1,i+1,i-img.width,i+img.width]) {
            if (!pixels[j*4+3] || labels[j] || (Math.abs(i-j)===1 && Math.abs(i%img.width-j%img.width)!==1)) continue;
            labels[j] = label;
            stack.push(j);
          }
        }
        islands.push({label,area});
      }
      const keep = islands.sort((a,b)=>b.area-a.area).slice(0,type==='shoes'?2:1);
      if(outline && keep[1]?.area<keep[0]?.area*.12) keep.pop();
      for (let i=0;i<labels.length;i++) {
        if (labels[i] && labels[i]!==keep[0]?.label && labels[i]!==keep[1]?.label) pixels[i*4+3] = 0;
      }
      ctx.putImageData(image,0,0);
    }
    let l=img.width, t=img.height, r=-1, b=-1;
    for (let i=3; i<pixels.length; i+=4) {
      if (!pixels[i]) continue;
      const x=(i>>2)%img.width, y=Math.floor((i>>2)/img.width);
      l=Math.min(l,x); t=Math.min(t,y); r=Math.max(r,x); b=Math.max(b,y);
    }
    if (r<=l || b<=t) throw Error('Empty layer '+type);
    boxes[type]=[(l-2)/img.width,(t-2)/img.height,(r-l+5)/img.width,(b-t+5)/img.height]
      .map(n=>Number(n.toFixed(7)));
    const out = document.createElement('canvas');
    out.width = r-l+5;
    out.height = b-t+5;
    out.getContext('2d').drawImage(canvas, 2-l, 2-t);
    sprites[type] = out.toDataURL('image/webp', 1).split(',')[1];
  }
  return {images: sprites, boxes};
}

async function renderWardrobe(page) {
  const root = process.env.UMA_CHARACTER_ASSETS_DIR;
  if (!root) throw Error('Set UMA_CHARACTER_ASSETS_DIR to the gallery root');
  const costumes = read('data/sources/battle/identify-alternates.json');
  const load = name => read('pipelines/builders/identify-art/alt-'+name+'.json');
  const outlines = load('body'), head = load('head'), shoes = load('shoes'), tails = load('tails'), eyes = load('eyes');
  const folder=path.join(target,'outfits'), index={};
  // Cast shadows intersect these shoes and join both feet in the silhouette.
  const trim={
    '901081':'M0 0H132V124H79L82 134 81 154H71L72 129 58 128 56 139 58 140 57 153H0Z',
    '901041':'M0 0H132V134H88L90 150 95 164 93 169H82L84 154 80 137 60 129 50 156 50 175H0Z',
    '901117':'M0 0H132V127H78L78 139 83 153H70L72 140 70 126 65 131 60 137 61 125 57 128 55 135 59 143 57 154H0V130H50V127H0Z'
  };
  const types=[...parts,'silhouette'];
  for(const part of types)fs.mkdirSync(path.join(folder,part),{recursive:true});
  for(const [owner,looks] of Object.entries(costumes)){
    for(const {id,path:file,samples} of looks){
      if(index[id] || !outlines[id] || !playableUma.includes(owner))throw Error('Check wardrobe '+id);
      const bytes=fs.readFileSync(path.join(root,file));
      const src='data:image/webp;base64,'+bytes.toString('base64');
      const [w,h]=await page.evaluate(async url=>{
        const image=new Image(); image.src=url; await image.decode();
        return [image.width,image.height];
      },src);
      // Body annotations are on a 132px top-aligned sheet. Face annotations
      // use a 180px detail sheet anchored to the first hair sample.
      const scale=Math.min(108/w,148/h);
      const bodyScale=110/(132*scale),faceScale=54/(180*scale);
      const body=[bodyScale,w/2-66*bodyScale,0];
      const face=[faceScale,w*samples[0][0]-90*faceScale,h*samples[0][1]-93.28*faceScale];
      const paths={silhouette:{transform:body}};
      for(const [part,d] of Object.entries({...head[id],eyes:eyes[id],tail:tails[id],shoes:shoes[id]})){
        if(d)paths[part]={d,transform:part==='tail'||part==='shoes'?body:face};
      }
      const rendered=await page.evaluate(project,{src,paths,outline:outlines[id],trim:trim[id]}).catch(e=>{
        throw Error(owner+'/'+id+': '+e.message);
      });
      for(const [type,data] of Object.entries(rendered.images)){
        fs.writeFileSync(path.join(folder,type,id+'.webp'),Buffer.from(data,'base64'));
      }
      index[id]={owner,boxes:rendered.boxes};
    }
  }
  for(const type of types) {
    const dir=path.join(folder,type);
    for(const name of fs.readdirSync(dir)){
      if(/^\d{6}\.webp$/.test(name)&&!index[name.slice(0,-5)]?.boxes[type])fs.unlinkSync(path.join(dir,name));
    }
    console.log(type,Object.values(index).filter(row=>row.boxes[type]).length);
  }
  fs.writeFileSync(path.join(folder,'index.json'),JSON.stringify(index,null,2)+'\n');
}

async function renderSchool(page) {
  const index = {};
  const provenanceIndex = {};
  for (const type of [...parts,'silhouette']) fs.mkdirSync(path.join(target, type), {recursive:true});
  for (const [id, layers] of atlas) {
    index[id] = {};
    const provenance = {};
    // Use one canonical full-body source for every clue. The hand masks keep
    // their original coordinate basis so this remains reproducible.
    const source = 'illustrations';
    const bytes = fs.readFileSync(path.join(base,'media/characters',source,id+'.png'));
    const src = 'data:image/png;base64,' + bytes.toString('base64');
    const paths = {};
    for (const [type,row] of Object.entries(layers)) {
      const transform=row.source==='official'?mapping[id]:[1,0,0];
      if(!transform) throw Error('No matching portrait for '+id);
      paths[type]={d:row.d,transform};
    }
    const rendered = await page.evaluate(project,{src,paths}).catch(e=>{ throw Error(id+': '+e.message); });
    for (const [type,data] of Object.entries(rendered.images)) {
      fs.writeFileSync(path.join(target,type,id+'.webp'), Buffer.from(data,'base64'));
      index[id][type] = source;
      provenance[type]={box:rendered.boxes[type]};
    }
    provenanceIndex[id] = provenance;
  }
  fs.writeFileSync(path.join(target,'index.json'), JSON.stringify(index, null, 2)+'\n');
  fs.writeFileSync(path.join(target,'provenance.json'), JSON.stringify(provenanceIndex, null, 2)+'\n');
  for (const type of parts) {
    const dir = path.join(target,type);
    const expected = new Set(playableUma.filter(id=>index[id][type]).map(id=>id+'.webp'));
    for (const file of fs.readdirSync(dir)) {
      if (file.endsWith('.webp') && !expected.has(file)) fs.unlinkSync(path.join(dir,file));
    }
    console.log(type,expected.size);
  }
}
const browser = await chromium.launch({channel:process.env.CHROME_CHANNEL || 'chrome', headless:true});
try {
  const page = await browser.newPage();
  if (wardrobe) await renderWardrobe(page);
  else await renderSchool(page);
} finally {
  await browser.close();
}
