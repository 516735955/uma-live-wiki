// Render only selected mesh islands with their original UVs. Orthographic
// projection, back-to-front depth tests and a transparent four-sample canvas
// keep the layers independent of the browser GPU and any character pose.
export async function render({layers,angle=0,tilt=0,eyes=false}) {
  const c=Math.cos(angle),s=Math.sin(angle),ct=Math.cos(tilt),st=Math.sin(tilt);
  const transform=([x,y,z])=>{
    const d=x*s+z*c;
    return [x*c-z*s,-y*ct+d*st,d*ct+y*st];
  };
  const surface=(w,h)=>{
    const node=document.createElement('canvas');node.width=w;node.height=h;
    return node.getContext('2d',{willReadFrequently:true});
  };
  let x0=Infinity,y0=Infinity,x1=-Infinity,y1=-Infinity;
  for(const part of layers){
    part.positions=part.positions.map(transform);
    for(const t of part.triangles)for(const i of t){
      const [x,y]=part.positions[i];
      x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
    }
  }
  if(!(x1>x0&&y1>y0))return null;
  const scale=760/Math.max(x1-x0,y1-y0),w=Math.ceil((x1-x0)*scale)+16,h=Math.ceil((y1-y0)*scale)+16;
  const dst=surface(w,h),pixels=dst.createImageData(w,h);
  const data=new Uint32Array(pixels.data.buffer),depth=new Float32Array(w*h).fill(-Infinity);
  for(const part of layers){
    const img=new Image();img.src=part.image;await img.decode();
    const tw=img.width,th=img.height,src=surface(tw,th);
    src.drawImage(img,0,0);
    const rgba=new Uint32Array(src.getImageData(0,0,tw,th).data.buffer);
    const pos=part.positions.map(([x,y,z],i)=>[(x-x0)*scale+8,(y-y0)*scale+8,z,...part.uvs[i]]);
    for(const [i,j,k] of part.triangles){
      const [ax,ay,az,au,av]=pos[i],[bx,by,bz,bu,bv]=pos[j],[cx,cy,cz,cu,cv]=pos[k];
      const denom=(by-cy)*(ax-cx)+(cx-bx)*(ay-cy);
      if(Math.abs(denom)<1e-7)continue;
      const l=Math.ceil(Math.min(ax,bx,cx)),r=Math.max(ax,bx,cx),b=Math.max(ay,by,cy);
      for(let y=Math.ceil(Math.min(ay,by,cy));y<=b;y++)for(let x=l;x<=r;x++){
        const a=((by-cy)*(x-cx)+(cx-bx)*(y-cy))/denom;
        if(a<-.00001)continue;
        const f=((cy-ay)*(x-cx)+(ax-cx)*(y-cy))/denom,t=1-a-f;
        if(f<-.00001||t<-.00001)continue;
        const z=a*az+f*bz+t*cz,p=y*w+x;
        if(z<depth[p])continue;
        const u=a*au+f*bu+t*cu,v=a*av+f*bv+t*cv;
        const color=rgba[Math.floor((v-Math.floor(v))*th)*tw+Math.floor((u-Math.floor(u))*tw)];
        if((color>>>24)<90)continue;
        data[p]=color;depth[p]=z;
      }
    }
  }
  if(!data.some(Boolean))return null;
  if(eyes){
    // Discard the skin rim around the eye decal, without erasing sclera or iris.
    const pixelsByColor=new Map();
    for(const c of data) if(c&&(c&255)>175&&((c>>8)&255)>120&&(c&255)-((c>>16)&255)>19)
      pixelsByColor.set(c,(pixelsByColor.get(c)||0)+1);
    const [skin]=[...pixelsByColor].sort((a,b)=>b[1]-a[1])[0]||[];
    if(skin)for(let i=0;i<data.length;i++){
      const color=data[i];
      if(color&&Math.abs((skin&255)-(color&255))+Math.abs(((skin>>8)&255)-((color>>8)&255))+Math.abs(((skin>>16)&255)-((color>>16)&255))<66)data[i]=0;
    }
  }
  // Tiny disconnected patches come from atlas seams and shared materials.
  // Preserve the two separate eyes, shoes and any intentional negative space.
  const visited=new Uint8Array(w*h),stack=new Int32Array(w*h),islands=[];
  for(let i=0;i<data.length;i++){
    if(!data[i]||visited[i])continue;
    let n=1;
    stack[0]=i;visited[i]=1;
    for(let k=0;k<n;k++){
      const p=stack[k];
      for(let dy=-w;dy<=w;dy+=w)for(let q=p+dy-1;q<=p+dy+1;q++){
        if(!visited[q]&&data[q]){stack[n++]=q;visited[q]=1;}
      }
    }
    islands.push(stack.slice(0,n));
  }
  const max=islands.reduce((v,a)=>Math.max(v,a.length),0);
  if(!max)return null;
  for(const a of islands)if(a.length<max*(eyes ? .04 : .018))for(const i of a)data[i]=0;
  dst.putImageData(pixels,0,0);
  const output=surface(Math.ceil(w/2),Math.ceil(h/2));
  output.imageSmoothingQuality='high';
  output.drawImage(dst.canvas,0,0,output.canvas.width,output.canvas.height);
  return output.canvas.toDataURL('image/webp',.94).split(',')[1];
}
