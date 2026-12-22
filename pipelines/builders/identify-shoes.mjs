import {components} from './identify-mesh.mjs';

// Some models use a single unbroken mesh for the boot and stocking.
// Split only these triangles at the ankle, interpolating UVs at the seam.
function seam(part,group,height) {
  const out=[];
  for(const tri of group) {
    const ring=[];
    for(let i=0;i<3;i++){
      const a=tri[i],b=tri[(i+1)%3],ya=part.positions[a][1],yb=part.positions[b][1];
      if(ya<=height)ring.push(a);
      if((ya>height)===(yb>height))continue;
      const t=(height-ya)/(yb-ya);
      ring.push(part.positions.length);
      for(const array of [part.positions,part.uvs])
        array.push(array[a].map((v,k)=>v+t*(array[b][k]-v)));
    }
    for(let i=2;i<ring.length;i++)out.push([ring[0],ring[i-1],ring[i]]);
  }
  return out;
}

export function shoes(parts,costumeId) {
  return parts.filter(p=>/mbdy/.test(p.name)).map(source=>{
    const part={...source,positions:source.positions.slice(),uvs:source.uvs.slice()};
    const triangles=components(source).flatMap(group=>{
      const vertices=[...new Set(group.flat())];
      const heights=vertices.map(i=>part.positions[i][1]);
      const bottom=Math.min(...heights),top=Math.max(...heights);
      if(bottom>.047||!vertices.some(i=>part.joints[i].some(name=>/Ankle|Knee|Foot|Shoe/i.test(name))))return [];
      if(costumeId===109501&&bottom>.045)return [];
      if(top<.087)return group;
      return bottom<.032?seam(part,group,.045):[];
    });
    return {part,triangles};
  }).filter(row=>row.triangles.length);
}
