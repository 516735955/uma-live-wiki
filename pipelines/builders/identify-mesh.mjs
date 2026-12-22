// Read uncompressed position, joint and texture channels of the site's GLB models.
export function meshParts(bytes) {
  const end=20+bytes.readUInt32LE(12);
  const doc=JSON.parse(bytes.toString('utf8',20,end));
  const bin=bytes.subarray(end+8);
  function view(i){
    const {byteOffset=0,byteLength}=doc.bufferViews[i];
    return bin.subarray(byteOffset,byteOffset+byteLength);
  }
  function channel(i){
    const a=doc.accessors[i], types={5121:Uint8Array,5123:Uint16Array,5125:Uint32Array,5126:Float32Array};
    const n={VEC2:2,VEC3:3,VEC4:4,SCALAR:1}[a.type],Type=types[a.componentType];
    const raw=view(a.bufferView);
    const data=new Type(raw.buffer,raw.byteOffset+(a.byteOffset||0),n*a.count);
    return Array.from({length:a.count},(_,j)=>Array.from(data.subarray(j*n,j*n+n)));
  }
  const parts=[];
  for(const node of doc.nodes.filter(n=>n.mesh!=null)) {
    const bones=doc.skins[node.skin]?.joints.map(j=>doc.nodes[j].name)||[];
    for (const p of doc.meshes[node.mesh].primitives) {
      const material=doc.materials[p.material],attrs=p.attributes;
      const texture=doc.textures[material.pbrMetallicRoughness.baseColorTexture.index];
      const image=doc.images[texture.extensions?.EXT_texture_webp?.source??texture.source];
      const positions=channel(attrs.POSITION),uvs=channel(attrs.TEXCOORD_0);
      const j=channel(attrs.JOINTS_0),w=channel(attrs.WEIGHTS_0);
      const joints=[],weights=[],triangles=[];
      for(let i=0;i<w.length;i++){
        const order=w[i].map((_,k)=>k).filter(k=>w[i][k]>0).sort((a,b)=>w[i][b]-w[i][a]);
        joints.push(order.map(k=>bones[j[i][k]]));
        weights.push(order.map(k=>w[i][k]));
      }
      const indices=channel(p.indices).flat();
      for(let i=0;i<indices.length;i+=3)triangles.push(indices.slice(i,i+3));
      parts.push({name:material.name,positions,uvs,joints,weights,triangles,
        image:'data:'+image.mimeType+';base64,'+view(image.bufferView).toString('base64')});
    }
  }
  return parts;
}

export function components(part){
  const ids = part.positions.map((_,i)=>i);
  const root = i=>ids[i]===i?i:ids[i]=root(ids[i]);
  for(const [a,b,c] of part.triangles)ids[root(a)]=ids[root(b)]=root(c);
  return Object.values(Object.groupBy(part.triangles, t=>root(t[0])));
}
