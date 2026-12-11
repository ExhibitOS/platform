// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import {expect,it} from 'vitest';
import type {Exhibition} from '@exhibitos/spec';
import {freezeCanonical} from '@exhibitos/studio-contract';
import type {ShadowCapturePlan} from '../headless-static-shadow';
import {COMPACT_SHADOW_RESERVE_BYTES,installBoundedShadows} from './shadows';
import {staticShadowGeometrySha256} from './static-shadow-canonical-draws';
import {bindOrdinaryShadowMountedPlayback} from './static-shadow-playback-witness';
import {createStaticShadowRealization} from './static-shadow-realization';
import {createStaticShadowSpotView} from './static-shadow-spot-view';

const sha=async(text:string)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))),
  byte=>byte.toString(16).padStart(2,'0')).join('');

it('binds detached draw and aperture proofs to exact registered meshes and refuses later draw drift',async()=>{
  const exhibition={lights:[],rooms:[],artworks:[],placements:[],extensions:{}} as unknown as Exhibition;
  const source={publicationId:'synthetic',revisionSha256:'a'.repeat(64),indexSha256:'b'.repeat(64),bodySha256:'c'.repeat(64)};
  const role={key:'surface/synthetic',branch:'surface-panels'},key=role.key+'/0/0';
  const provenanceSha256=await sha(freezeCanonical(['ordinary-static-shadow-architecture',source,role.key,role.branch]));
  const geometry=new three.PlaneGeometry(.5,.5);
  const positions=new Float32Array(geometry.getAttribute('position').array);
  const indices=new Uint32Array(geometry.index!.array);
  geometry.dispose();
  const worldFromLocal=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,-2,1] as const;
  const geometrySha256=(await staticShadowGeometrySha256({positions,indices},()=>true))!;
  const expected=[{key:role.key,outcome:'drawn' as const,provenanceSha256,draws:[
    {key,geometrySha256,worldFromLocal,material:{mode:'opaque' as const,renderSide:'double' as const,shadowSide:'double' as const},
      casts:true,receives:true},
  ]}];
  const scene=new three.Scene(),light=new three.SpotLight(0xffffff,1,10,.2);
  light.position.set(0,0,0);
  light.target.position.set(0,0,-1);
  scene.add(light,light.target);
  const observedLight={key:'light/synthetic',light,kind:'spot' as const,participates:true,support:'generated-sun' as const};
  const spot={key:observedLight.key,eye:[0,0,0],target:[0,0,-1],up:[0,1,0],angle:light.angle,penumbra:light.penumbra,
    distance:light.distance,decay:light.decay,focus:light.shadow.focus,aspect:light.shadow.aspect} as const;
  const basis={minimumAimDistance:.001,minimumUpSine:.001};
  const geometryPolicy={beamHalfAngle:.2,projectionHalfAngle:.5,projectionAspect:1,
    spatialGuard:.02,filterInset:.1,minimumNear:.01};
  const view=createStaticShadowSpotView(three,()=>observedLight,spot,basis)!;
  const covered=view.coverage([key],[{key,positions,indices,worldFromLocal,receives:true}],geometryPolicy,2000);
  expect(covered?.status).toBe('covered');
  if(covered?.status!=='covered')throw Error('synthetic aperture');
  const projection={near:covered.near,far:covered.far,projectionHalfAngle:.5,projectionAspect:1};
  const plan:ShadowCapturePlan={baseManifestSha256:'d'.repeat(64),roles:[role],artwork:[],depth:{
    source,quality:'compact',expected,spot,basis,geometryPolicy,projection,coverage:{...covered,clipFromWorld:view.clipFromWorld(projection)!},
    optics:{lights:[{key:observedLight.key,kind:observedLight.kind,participates:true,support:observedLight.support}],links:[]},limits:{width:32,height:32,maxReferences:2000,maxScalars:2000,
      maxDigestBytes:4096,driverAllowanceBytes:0},
  }};
  const mesh=new three.Mesh(new three.PlaneGeometry(.5,.5),new three.MeshStandardMaterial({side:three.DoubleSide}));
  mesh.position.z=-2;scene.add(mesh);
  const realization=createStaticShadowRealization(exhibition,[role],()=>true);
  realization.attach(exhibition,()=>true)?.(role,()=>[mesh]);
  realization.observeOptics(()=>({lights:[observedLight],links:[]}));
  let bytes=0;
  const refusals:string[]=[];
  const scope={three,scene,camera:new three.PerspectiveCamera(),
    renderer:{localClippingEnabled:false,clippingPlanes:[]} as unknown as three.WebGLRenderer,
    quality:'compact' as const,signal:new AbortController().signal,current:()=>true,realization,
    reserve(count:number){bytes+=count;return ()=>{bytes-=count;};},
    mountedFailure(reason:string){refusals.push(reason);},
  };
  const result=await bindOrdinaryShadowMountedPlayback(scope,exhibition,[plan]);
  expect(refusals).toEqual([]);
  expect(result?.receivers[0]).toMatchObject({key,mesh,group:null});
  expect(result?.lights[0]?.light).toBe(light);
  expect(result?.current()).toBe(true);
  mesh.material.transparent=true;
  expect(await bindOrdinaryShadowMountedPlayback(scope,exhibition,[plan])).toBeUndefined();
  expect(refusals).toEqual(['draw-material']);
  mesh.material.transparent=false;
  expect(await bindOrdinaryShadowMountedPlayback({...scope,reserve:()=>undefined},exhibition,[plan])).toBeUndefined();
  expect(refusals).toEqual(['draw-material','draw-budget']);
  const stale=new AbortController();
  const interrupted=bindOrdinaryShadowMountedPlayback({...scope,signal:stale.signal},exhibition,[plan]);
  stale.abort();
  expect(await interrupted).toBeUndefined();
  expect(refusals).toEqual(['draw-material','draw-budget']);
  const renderer=Object.assign(scope.renderer,{shadowMap:{enabled:false,autoUpdate:true,type:three.PCFShadowMap}});
  const live=installBoundedShadows(three,renderer,[{light,room:scene,authoredCastShadow:true,
    sculptureRoom:{width:4,height:3,depth:4}}],true,COMPACT_SHADOW_RESERVE_BYTES,()=>{});
  try{
    live.flush();
    const readLiveShadowHooks=live.readMountedShadowHooks;
    expect(typeof readLiveShadowHooks(mesh)).toBe('function');
    expect(await bindOrdinaryShadowMountedPlayback(scope,exhibition,[plan])).toBeUndefined();
    expect(refusals.at(-1)).toBe('draw-geometry');
    const bound=await bindOrdinaryShadowMountedPlayback({...scope,readLiveShadowHooks},exhibition,[plan]);
    expect(bound?.current('live')).toBe(true);
    expect(bound?.current('baked')).toBe(false);
    live.setSuspended(true);
    expect(readLiveShadowHooks(mesh)).toBeUndefined();
    expect(bound?.current('baked')).toBe(true);
    bound?.close();
  }finally{live.dispose();}
  mesh.geometry.getAttribute('position').array[0]=123;
  expect(result?.current()).toBe(false);
  result?.close();
  expect(bytes).toBe(0);
  mesh.geometry.dispose();mesh.material.dispose();
});
