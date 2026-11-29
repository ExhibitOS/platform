// SPDX-License-Identifier: AGPL-3.0-or-later
import {expect,test} from 'vitest';
import * as three from 'three';
import {classifyStaticSpotCoverage} from '@exhibitos/studio-contract';
import {createStaticShadowSpotView} from './static-shadow-spot-view';

const worldFromLocal=new three.Matrix4().toArray();
const point=(value:readonly [number,number,number])=>new three.Vector3(...value);
const owners={minimumAimDistance:.001,minimumUpSine:1/256};

function spotView(eye:readonly [number,number,number],target:readonly [number,number,number],angle:number){
 const lamp=new three.SpotLight(0xffffff,100,12,angle);
 lamp.position.copy(point(eye));
 lamp.target.position.copy(point(target));
 const row={key:'spot',kind:'spot',light:lamp,participates:true,support:'built-in'} as const;
 return createStaticShadowSpotView(three,()=>row,{key:'spot',eye,target,up:[0,1,0],angle,
  penumbra:lamp.penumbra,decay:lamp.decay,distance:12,focus:lamp.shadow.focus,aspect:lamp.shadow.aspect},owners)!;
}

function draw(key:string,positions:number[],indices:number[]=[0,1,2]){
 return {key,receives:true,worldFromLocal,positions:new Float32Array(positions),indices:new Uint32Array(indices)};
}

test('a shallow side wall enters the expanded aperture only at a safe depth',()=>{
 const view=spotView([0,0,0],[0,0,-1],.45);
 const rows=[
  draw('side-wall',[2,-1,1,2,1,1,2,1,-8,2,-1,-8],[0,1,2,0,2,3]),
  draw('receiver',[-1,-1,-4,1,-1,-4,0,1,-4]),
 ];
 const keys=rows.map(row=>row.key);
 for(const width of [256,512]){
  const inset=6/width;
  const policy={beamHalfAngle:.45,projectionHalfAngle:Math.atan(Math.tan(.45)*1.05/(1-inset)),
   projectionAspect:1,spatialGuard:.01023,filterInset:inset,minimumNear:.01};
  expect(classifyStaticSpotCoverage(keys,view.bounds(rows,200)!,policy)).toEqual({status:'unresolved',reason:'near-plane'});
  const detached=view.coverage(keys,rows,policy,200);
  expect(detached?.status).toBe('covered');
  if(detached?.status==='covered'){
   expect(detached.casters).toEqual(['receiver','side-wall']);
   expect(detached.near).toBeGreaterThan(.01);
  }
  const mountedRows=rows.map(row=>({...row,positions:row.positions.slice(),indices:row.indices.slice()}));
  expect(view.coverage(keys,mountedRows,policy,200)).toEqual(detached);
 }
});

test('a genuinely near or crossing indexed triangle still refuses and unused vertices do not enter coverage',()=>{
 const view=spotView([0,0,0],[0,0,-1],.45);
 const policy={beamHalfAngle:.45,projectionHalfAngle:.58,projectionAspect:1,spatialGuard:.011,
  filterInset:.025,minimumNear:.01};
 const far=draw('far',[-.1,-.1,-2,.1,-.1,-2,0,.1,-2,0,0,0]);
 expect(view.coverage(['far'],[far],policy,200)?.status).toBe('covered');
 for(const near of [
  draw('near',[-.01,-.01,-.012,.01,-.01,-.012,0,.01,-.012]),
  draw('near',[-.01,-.01,.02,.01,-.01,-1,0,.01,-1]),
 ]){
  expect(view.coverage(['far','near'],[far,near],policy,200)).toEqual({status:'unresolved',reason:'near-plane'});
 }
});
