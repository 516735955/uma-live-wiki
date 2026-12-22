import {components} from './identify-mesh.mjs';

// Use the frontal hair islands, excluding the back cap as well as hats,
// ears and ribbons embedded in the same material. Keep the tips attached.
// A few costumes split the frontal fringe into several islands and give the
// back cap the same material. These IDs use the stricter front-facing pass
// below. The mesh itself remains the source of truth, so this is still a
// transparent layer assembled from complete triangles.
const FRONT_FRINGE_COSTUMES = new Set([
  104201, 104240, 105101, 105126, 108101, 109601, 111801, 113001, 113401,
]);

export function bangs(parts, costumeId) {
  const frontPass = FRONT_FRINGE_COSTUMES.has(Number(costumeId));
  return parts.filter(p=>/hair/i.test(p.name)).map(part=>{
    const selected=components(part).filter(ts=>{
      const vertices=[...new Set(ts.flat())];
      if(vertices.some(i=>part.joints[i].some(b=>/Ear|Ribbon|Hat|Acc/i.test(b))))return false;
      const z=vertices.map(i=>part.positions[i][2]),y=vertices.map(i=>part.positions[i][1]);
      // The inner scalp lining runs from the nape to the forehead.
      if(Math.abs(Math.min(...y)-.539)<.002&&Math.min(...z)<0)return false;
      if(frontPass) {
        const averageZ=z.reduce((sum,value)=>sum+value,0)/z.length;
        const hasHairBone=vertices.some(i=>part.joints[i].some(b=>/Hair/.test(b)));
        // Keep the fringe plane in front of the face and above the eyes.
        // This removes the rear cap while retaining split tips.
        if(!hasHairBone || averageZ<.012 || Math.max(...y)<.72)return false;
      }
      if(Math.max(...z)<.117||Math.max(...y)<.77||Math.min(...z)<-.145)return false;
      return vertices.some(i=>part.joints[i].some(b=>/Hair/.test(b)))||
        (Math.min(...y)>.585&&Math.min(...y)<.765&&Math.max(...y)>.845&&Math.min(...z)>.015);
    });
    return {part,triangles:selected.flat()};
  }).filter(row=>row.triangles.length);
}
