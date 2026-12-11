// SPDX-License-Identifier: AGPL-3.0-or-later

type Point=readonly [number,number,number];
type Plane=readonly [number,number,number,number];

/** Expand each plane by the maximum projected effect of the light-space
 * position guard. Positive depth here points away from the emitter. */
export function guardedStaticSpotPlanes(xSlope:number,ySlope:number,guard:number):readonly Plane[]{
 const xGuard=guard*(1+xSlope), yGuard=guard*(1+ySlope);
 return [[0,0,1,guard],[-1,0,xSlope,xGuard],[1,0,xSlope,xGuard],[0,-1,ySlope,yGuard],[0,1,ySlope,yGuard]];
}

/** Conservative convex clipping of one effective indexed triangle. Near/far
 * still expand the clipped extrema by the spatial guard at the contract layer. */
export function staticSpotTriangleDepth(
 triangle:readonly [Point,Point,Point], planes:readonly Plane[],
):readonly [number,number]|undefined{
 let polygon:readonly Point[]=triangle;
 const magnitude=Math.max(1,...triangle.flatMap(p=>p.map(Math.abs)));
 for(const [x,y,z,offset] of planes){
  if(!polygon.length)return;
  // Clipping/intersection is Float64. Relax again for arithmetic at a plane
  // boundary so exactly touching triangles cannot disappear due to roundoff.
  const epsilon=64*Number.EPSILON*magnitude*(1+Math.abs(z));
  const distance=(p:Point)=>x*p[0]+y*p[1]+z*p[2]+offset+epsilon;
  const next:Point[]=[];
  let before=polygon[polygon.length-1]!, a=distance(before);
  if(!Number.isFinite(a))throw Error('STATIC_SHADOW_APERTURE_RANGE');
  for(const point of polygon){
   const b=distance(point);
   if(!Number.isFinite(b))throw Error('STATIC_SHADOW_APERTURE_RANGE');
   if((a>=0)!==(b>=0)){
    const fraction=a/(a-b);
    next.push([before[0]+fraction*(point[0]-before[0]),before[1]+fraction*(point[1]-before[1]),
     before[2]+fraction*(point[2]-before[2])]);
   }
   if(b>=0)next.push(point);
   before=point;
   a=b;
  }
  polygon=next;
 }
 if(polygon.length){
  const depths=polygon.map(point=>point[2]);
  return [Math.min(...depths),Math.max(...depths)];
 }
}
