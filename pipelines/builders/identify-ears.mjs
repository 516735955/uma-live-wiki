// The ear shell and inner surface share a hair material with ribbons.
// Match complete mesh islands by joint hierarchy and the mirror ear instead
// of splitting the base triangles at their skinning weight threshold.
import {components} from './identify-mesh.mjs';
function describe(part,triangles){
  const ids=[...new Set(triangles.flat())];
  const ranges=[0,1,2].map(axis=>{
    const a=ids.map(i=>part.positions[i][axis]);
    const lo=Math.min(...a),hi=Math.max(...a);
    return [lo,hi,(hi+lo)/2];
  });
  const names=ids.map(i=>part.joints[i][0]).join(' ');
  const influence=ids.filter(i=>/Ear/i.test(part.joints[i][0])).length/ids.length;
  const [[,,x],[bottom,top,y],[,,z]]=ranges;
  const width=ranges[0][1]-ranges[0][0];
  return {
    triangles,x,y,z,bottom,top,influence,width,
    ear:/Ear/i.test(names),
    ribbon:/Ribbon/i.test(names),
    accessory:/Acc(?:essory)?0/i.test(names),
    hair:/Hair/.test(names),
  };
}
const ACCESSORY_OVERRIDES = new Set([100901,102601,102613,102701,102713,104301,104323,104901,104946,107901,112101,113101,113601,114501]);
export function earLayers(parts,otherSide=false,costumeId=null) {
  const ears=[],ornament=[];
  const useAccessoryBones=ACCESSORY_OVERRIDES.has(Number(costumeId));
  for(const part of parts.filter(p=>/hair|_ear|_acc/i.test(p.name))){
    const groups=components(part).map(ts=>describe(part,ts));
    const shells=groups.filter(g=>g.influence>.26&&g.bottom>.83&&g.top>1.04&&g.top-g.bottom>.102&&g.width<.3&&g.triangles.length>18);
    const ear=groups.filter(g=>shells.includes(g)||g.ear&&g.top>1.02&&g.width<.21&&g.bottom>.89&&groups.some(o=>o!==g&&o.ear&&Math.abs(g.x+o.x)<.006&&Math.abs(g.y-o.y)<.005&&Math.abs(g.z-o.z)<.01));
    // Accessories often sit behind the face, so their depth can be negative.
    // Trust the model's accessory bones before applying the front-facing hair
    // heuristics. This recovers bows and flowers without bringing back hair
    // strands as ornaments.
    let candidates=groups.filter(g=>!ear.includes(g)&&!g.hair&&g.z>-.135&&g.bottom>.63&&g.width<.32&&
      (g.ear||g.ribbon||g.bottom>.78&&g.top>.84&&Math.abs(g.x)>.12&&g.z>.005));
    const area=side=>candidates.filter(g=>g.x*side>0).reduce((a,g)=>a+g.triangles.length*(g.ear?2:1),0);
    const side=area(1)>area(-1)?1:-1;
    const single=ear.filter(g=>g.x*side*(otherSide?-1:1)<0);
    if(ear.length)ears.push({part,triangles:(single.length?single:ear).flatMap(g=>g.triangles)});
    if(useAccessoryBones)candidates=groups.filter(g=>!ear.includes(g)&&!g.hair&&
      ((g.accessory&&g.top>.82&&g.bottom>.60&&g.width<.45)||g.ribbon));
    const accessorySide=area(1)>area(-1)?1:-1;
    const decorations=candidates.filter(g=>g.x*accessorySide>0);
    if(decorations.length) ornament.push({part,triangles:decorations.flatMap(g=>g.triangles)});
  }
  return {ears,ornament};
}
