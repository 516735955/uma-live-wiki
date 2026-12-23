// Build private question sprites from the same official artwork used at reveal.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const base = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const target = process.argv[2] || path.join(base, 'src/battle/server/identify-layers');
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

async function project({src, paths}) {
  const img = new Image();
  img.src = src;
  await img.decode();
  const sprites = {};
  const boxes = {};
  for (const [type, spec] of Object.entries(paths)) {
    const {d,transform:[scale,tx,ty]}=spec;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', type === 'silhouette' ? {} : {willReadFrequently:true});
    if (type === 'silhouette') {
      canvas.height = 700;
      canvas.width = Math.round(700 * img.width / img.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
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
    ctx.clip(projectedPath, 'evenodd');
    ctx.drawImage(img, 0, 0);
    const image = ctx.getImageData(0,0,img.width,img.height);
    const pixels = image.data;
    if (type === 'tail' || type === 'ears' || type === 'shoes') {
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

const index = {};
const provenanceIndex = {};
const browser = await chromium.launch({channel:process.env.CHROME_CHANNEL || 'chrome', headless:true});
try {
  const page = await browser.newPage();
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
} finally {
  await browser.close();
}
