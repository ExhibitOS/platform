// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import {expect,it} from 'vitest';
import {bindStaticShadowReceiverNormals} from './static-shadow-receiver-normals';
import {installOwnedStaticShadowReceivers} from './static-shadow-receiver-pass';

async function fixture(){
  const scene=new three.Scene(),camera=new three.PerspectiveCamera();
  const light=new three.SpotLight(),other=new three.SpotLight(),material=new three.MeshStandardMaterial();
  light.castShadow=true;
  const mesh=new three.Mesh(new three.PlaneGeometry(1,1),material);
  scene.add(other,light,mesh);
  const gl={isContextLost:()=>false,fenceSync:()=>({}),flush:()=>{},deleteSync:()=>{},
    ALREADY_SIGNALED:1,clientWaitSync:()=>1,isProgram:()=>true,getProgramParameter:()=>true,getUniformLocation:()=>({})};
  const shader={...three.ShaderLib.physical,uniforms:{}} as Parameters<three.Material['onBeforeCompile']>[0];
  const renderer={getContext:()=>gl,xr:{isPresenting:false},localClippingEnabled:false,clippingPlanes:[],
    capabilities:{maxTextureSize:4096},shadowMap:{enabled:false,needsUpdate:false},
    properties:{get:()=>({uniforms:shader.uniforms,currentProgram:{cacheKey:'stock,'+material.customProgramCacheKey(),program:{}}})}} as unknown as three.WebGLRenderer;
  const bytes=Uint8Array.of(1,2,3,4),digest=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  const sha256=Array.from(digest,value=>value.toString(16).padStart(2,'0')).join('');
  const projection={sourceId:'spot',width:1,height:1,bytes,sha256,clipFromWorld:new three.Matrix4().toArray(),
    normalBias:.01,bias:0,radius:0,intensity:1};
  const normal=await bindStaticShadowReceiverNormals(three,mesh,()=>true,()=>true);
  let reserved=0;
  const owner={current:()=>true,reserve:(count:number)=>{reserved+=count;return ()=>{reserved-=count;};}};
  const input={quality:'compact' as const,
    variants:(['detailed','compact'] as const).map(quality=>({quality,projection:[projection],
      edges:[{receiver:'draw',sourceId:'spot',status:'covered' as const}]})),
    lights:[{sourceId:'spot',kind:'spot' as const,light}],
    receivers:[{key:'draw',mesh,group:null,material,normalSha256:normal!.sha256,current:()=>true}],maxOwnedBytes:8192,
  };
  return {renderer,scene,camera,mesh,shader,material,owner,input,light,reserved:()=>reserved};
}

it('requires the independent normal digest and returns a refused installation’s reservations',async()=>{
  const x=await fixture(),original=x.material.onBeforeCompile;
  x.input.receivers[0]!.normalSha256='0'.repeat(64);
  expect(await installOwnedStaticShadowReceivers(three,x.renderer,x.scene,x.camera,x.owner,x.input)).toBeUndefined();
  expect(x.material.onBeforeCompile).toBe(original);
  expect(x.reserved()).toBe(0);
  x.mesh.geometry.dispose();x.material.dispose();
});

it('retires the receiver if mounted normal bytes drift without an attribute version change',async()=>{
  const x=await fixture();
  const installed=await installOwnedStaticShadowReceivers(three,x.renderer,x.scene,x.camera,x.owner,x.input);
  expect(installed).toBeDefined();
  x.light.castShadow=false;
  expect(installed?.pinProgramSlots()).toBe(true);
  x.material.onBeforeCompile(x.shader,x.renderer);
  expect(installed?.prepareFrame(x.scene,x.camera)).toBe(true);
  expect(x.shader.fragmentShader).toContain('#if UNROLLED_LOOP_INDEX == 1');
  const normal=x.mesh.geometry.getAttribute('normal');
  normal.array[0]=1;
  expect(installed?.prepareFrame(x.scene,x.camera)).toBe(false);
  await installed?.dispose();
  expect(x.reserved()).toBe(0);
  x.mesh.geometry.dispose();x.material.dispose();
});
