// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import {expect,it,vi} from 'vitest';
import type {Exhibition} from '@exhibitos/spec';
import {BENCH_NAMESPACE,surfacePanels,type StaticShadowInventory} from '@exhibitos/studio-contract';
import {bindStaticShadowReceiverNormals} from './static-shadow-receiver-normals';
import {installOwnedStaticShadowReceiverFrames,installOwnedStaticShadowReceivers,ownsStaticShadowReceiverShader,staticShadowReceiverLayout,staticShadowReceiverMaterialUses} from './static-shadow-receiver-pass';
import {staticShadowPanelMaterialGroups} from './static-shadow-private-playback';
import {hasSupportContactMaterialHook,installSupportContactShadows} from './shadows';
import {AssetPeakBudget} from './loading';
import {reclaimSupportContactCache,SUPPORT_CONTACT_RESERVE_BYTES,supportContactFits,supportContacts,updateIdleSupportContact} from './support-contacts';

async function fixture(size=1){
  const scene=new three.Scene(),camera=new three.PerspectiveCamera();
  const light=new three.SpotLight(),other=new three.SpotLight(),material=new three.MeshStandardMaterial();
  light.castShadow=true;
  const mesh=new three.Mesh(new three.PlaneGeometry(size,size),material);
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
  return {renderer,scene,camera,mesh,shader,material,owner,input,light,gl,reserved:()=>reserved};
}

it.each([0,2])('keeps a covered doorway panel apart from the two outside panels (%s)',coveredPanel=>{
  const wall={id:'wall',dimensions:{width:12,height:4}} as Exhibition['surfaces'][number];
  const opening={surfaceId:wall.id,offset:[0,-.9],dimensions:{width:1.2,height:2.2}} as Exhibition['openings'][number];
  const panels=surfacePanels(wall,[opening]);
  expect(panels).toHaveLength(3);
  const proofSha256='a'.repeat(64),light='light/sculpture';
  const coverage:StaticShadowInventory['variants'][number]['coverage']=panels.map((_,index)=>{
    const common={receiver:`surface/wall/${index}/0`,light,proofSha256};
    return index===coveredPanel
      ? {...common,status:'covered',casters:[common.receiver],outsideCasters:[],projections:['depth']}
      : {...common,status:'outside'};
  });
  const scene=new three.Scene(),common=new three.MeshStandardMaterial({side:three.DoubleSide});
  const rows=panels.map(({width,height},index)=>{
    const mesh=new three.Mesh(new three.PlaneGeometry(width,height),common);
    scene.add(mesh);
    return {key:`surface/wall/${index}/0`,mesh,material:common,group:null,normalSha256:proofSha256,current:()=>true};
  });
  const edges=coverage.map(({receiver,light,status})=>({receiver,sourceId:light,status}));
  expect(staticShadowReceiverLayout(rows,edges)).toBeUndefined();

  const groups=staticShadowPanelMaterialGroups(coverage)(wall.id,panels.length);
  expect(groups).toEqual(coveredPanel===0?[0,1,1]:[0,0,1]);
  const materials=[common,common.clone()];
  for(const [index,row] of rows.entries())row.mesh.material=row.material=materials[groups[index]!]!;
  const layout=staticShadowReceiverLayout(rows,edges);
  expect(layout?.size).toBe(2);
  expect(layout?.get(rows[coveredPanel]!.material)?.sources).toEqual([light]);
  expect(layout?.get(rows[1]!.material)?.sources).toEqual([]);
  expect(layout&&staticShadowReceiverMaterialUses(three,scene,layout,rows.length)).toBe(true);
  for(const row of rows)row.mesh.geometry.dispose();
  for(const material of materials)material.dispose();
});

it.each(['detailed','compact'] as const)('orders stock floor contact before %s ownership and keeps later conflicts fail-closed',async quality=>{
  for(const order of ['settled','before-binding','between-frames','detached-floor','budget-refused'] as const){
    const x=await fixture(8);
    const room=new three.Group(),floor=new three.Group();
    floor.rotation.x=-Math.PI/2;
    room.add(floor);floor.add(x.mesh);x.scene.add(room);
    x.camera.position.set(0,2,3);x.camera.lookAt(0,0,0);
    x.scene.updateMatrixWorld(true);
    const normal=await bindStaticShadowReceiverNormals(three,x.mesh,()=>true,()=>true);
    x.input.receivers[0]!.normalSha256=normal!.sha256;
    const document={
      scripts:[],placements:[],artworks:[],surfaces:[{id:'floor',type:'floor',roomId:'room'}],
      extensions:{[BENCH_NAMESPACE]:{version:1,benches:[{id:'bench',roomId:'room',kind:'backed',
        position:[0,0,0],yaw:0,dimensions:{width:1.6,height:.45,depth:.45}}]}},
    } as unknown as Exhibition;
    const rows=supportContacts(three,document,new Map([['room',room]]),new Map([['floor',floor]]),
      [[{x:0,y:0,width:8,height:8}]],new Map());
    expect(rows).toHaveLength(4);
    const limit=SUPPORT_CONTACT_RESERVE_BYTES+8192;
    let resident=order==='budget-refused'?limit-SUPPORT_CONTACT_RESERVE_BYTES+1:0;
    const budget=new AssetPeakBudget(limit,()=>resident);
    const redraw=vi.fn(),evict=vi.fn(()=>{resident=0;});
    let contact=undefined as ReturnType<typeof installSupportContactShadows>|undefined;
    const admit=vi.fn((draw?:()=>void)=>{
      if(contact)return;
      if(!supportContactFits(budget.total(),limit)&&
        (!draw||!reclaimSupportContactCache({used:()=>budget.total(),limit,keys:['expendable'],evict})))return;
      budget.reserve('contact',SUPPORT_CONTACT_RESERVE_BYTES,limit);
      contact=installSupportContactShadows(three,rows,quality==='compact',vi.fn(),
        {ownsBakedReceiver:ownsStaticShadowReceiverShader});
      contact.setView(x.camera);
      draw?.();
    });
    if(order==='settled'){
      updateIdleSupportContact(false,admit,redraw);
      expect(redraw).toHaveBeenCalledOnce();
      expect(hasSupportContactMaterialHook(x.material)).toBe(true);
      admit.mockClear();redraw.mockClear();
    }
    updateIdleSupportContact(true,admit,redraw);
    expect(admit).not.toHaveBeenCalled();
    expect(evict).not.toHaveBeenCalled();
    expect(redraw).not.toHaveBeenCalled();
    if(order!=='between-frames')admit();
    expect(evict).not.toHaveBeenCalled();
    expect(redraw).not.toHaveBeenCalled();
    if(order==='budget-refused'){
      expect(contact).toBeUndefined();
      expect(ownsStaticShadowReceiverShader(x.material)).toBe(false);
      expect(budget.reservedBytes()).toBe(0);
      updateIdleSupportContact(false,admit,redraw);
      expect(evict).toHaveBeenCalledExactlyOnceWith('expendable');
      expect(redraw).toHaveBeenCalledOnce();
      expect(hasSupportContactMaterialHook(x.material)).toBe(true);
      contact?.dispose();
      budget.release('contact');
      expect(budget.reservedBytes()).toBe(0);
      x.mesh.geometry.dispose();x.material.dispose();
      continue;
    }
    const report=vi.fn();
    const setSuspended=vi.fn((value:boolean)=>{
      x.light.castShadow=!value;
      x.renderer.shadowMap.enabled=!value;
    });
    x.renderer.compile=()=>{
      x.material.onBeforeCompile(x.shader,x.renderer);
      return new Set([x.material]);
    };
    let reservation=0;
    const owner={current:x.owner.current,reserve(bytes:number){
      const key='bake/'+(++reservation);
      try{budget.reserve(key,bytes,limit);}catch{return;}
      return ()=>budget.release(key);
    }};
    const frame=await installOwnedStaticShadowReceiverFrames(three,x.renderer,x.scene,x.camera,owner,{
      ...x.input,quality,sceneCurrent:()=>x.mesh.parent===floor,
      receiverLighting:material=>contact?.receiverFor(material),
      prepareLighting:()=>contact?.setView(x.camera),
      lightingCurrent:()=>contact?.bakedLightingCurrent()??true,
    },{setSuspended},error=>{throw error;},vi.fn(),report);
    try{
      expect(frame?.beforeFrame()).toBe(true);
      contact?.setView(x.camera);
      expect(frame?.beforeFrame('after-lighting')).toBe(true);
      expect(report).not.toHaveBeenCalled();
      // A genuinely new contact still uses the ordinary task's setView-before-render order.
      if(order==='between-frames')updateIdleSupportContact(false,admit,redraw);
      if(order==='detached-floor')floor.remove(x.mesh);
      const accepted=order==='settled'||order==='before-binding';
      expect(contact!.bakedLightingCurrent()).toBe(order!=='between-frames');
      expect(frame?.beforeFrame()).toBe(accepted);
      if(accepted){
        expect(report).not.toHaveBeenCalled();
        expect(x.shader.uniforms.exhibitosContactCount?.value).toBe(4);
        expect(setSuspended.mock.calls).toEqual([[true]]);
      }else{
        expect(report).toHaveBeenCalledExactlyOnceWith({phase:'prepare',reason:order==='between-frames'?'lighting':'mounted'});
        expect(setSuspended.mock.calls).toEqual([[true],[false]]);
        if(order==='between-frames'){
          contact!.setView(x.camera);
          expect(hasSupportContactMaterialHook(x.material)).toBe(true);
        }
      }
    }finally{
      await frame?.dispose();
      contact?.dispose();
      budget.release('contact');
      x.mesh.geometry.dispose();x.material.dispose();
    }
    expect(budget.reservedBytes()).toBe(0);
  }
});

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

it('warms after ordinary map ownership and lighting settle, then restores the exact ordinary hook on refusal',async()=>{
  const x=await fixture();
  const oldHook=x.material.onBeforeCompile,oldKey=x.material.customProgramCacheKey;
  const events:string[]=[];
  const stock=x.shader.fragmentShader;
  const malformed=stock+'\n#include <lights_fragment_begin>';
  x.shader.fragmentShader=malformed;
  x.renderer.compile=()=>{
    events.push('compile');
    x.material.onBeforeCompile(x.shader,x.renderer);
    return new Set([x.material]);
  };
  const frame=await installOwnedStaticShadowReceiverFrames(three,x.renderer,x.scene,x.camera,x.owner,{
    ...x.input,prepareLighting:()=>{
      events.push('lighting');
      expect(x.light.castShadow).toBe(false);
    },
  },{
    setSuspended(value){
      events.push(value?'suspend':'live');
      x.light.castShadow=!value;
      x.renderer.shadowMap.enabled=!value;
    },
  },error=>{throw error;});
  expect(frame).toBeDefined();
  expect(frame?.beforeFrame()).toBe(false);
  expect(events).toEqual(['suspend','lighting','compile','live']);
  expect(x.shader.fragmentShader).toBe(malformed);
  expect(x.shader.uniforms).toEqual({});
  expect(x.material.onBeforeCompile).toBe(oldHook);
  expect(x.material.customProgramCacheKey).toBe(oldKey);
  await frame?.dispose();
  expect(x.reserved()).toBe(0);
  x.mesh.geometry.dispose();x.material.dispose();
});


it.each(['live','baked'] as const)('returns the same frame to live when the %s transfer check fails',async phase=>{
  const x=await fixture(), events:string[]=[];
  const ordinaryHook=x.material.onBeforeCompile;
  let installed=false;
  x.renderer.compile=()=>{throw Error('compile must not run after a refused handoff');};
  const report=vi.fn();
  const frame=await installOwnedStaticShadowReceiverFrames(three,x.renderer,x.scene,x.camera,x.owner,
    {...x.input,quality:'detailed',sceneCurrent:actual=>!installed||actual!==phase},{
      setSuspended(value){events.push(value?'suspend':'resume');},
    },error=>{throw error;},()=>{events.push('warm-up-refused');},report);
  expect(frame).toBeDefined();
  installed=true;
  if(!frame?.beforeFrame())events.push('live draw');
  expect(events).toEqual(phase==='live'?['live draw']:['suspend','warm-up-refused','resume','live draw']);
  expect(report).toHaveBeenCalledExactlyOnceWith({phase:phase==='live'?'live-transfer':'warm-up-pin',reason:'mounted'});
  expect(x.material.onBeforeCompile).toBe(ordinaryHook);
  await frame?.dispose();
  expect(x.reserved()).toBe(0);
  x.mesh.geometry.dispose();x.material.dispose();
});


it.each(['mounted','link'] as const)('latches the actual first %s failure and preserves the one-pass fallback',async reason=>{
  const x=await fixture(),ordinaryHook=x.material.onBeforeCompile;
  const shadowOwner={setSuspended:vi.fn((value:boolean)=>{x.light.castShadow=!value;})};
  const report=vi.fn(()=>{throw Error('observer is isolated');}),warmUpRefused=vi.fn();
  const isProgram=vi.spyOn(x.gl,'isProgram'),getLink=vi.spyOn(x.gl,'getProgramParameter').mockReturnValue(false);
  const getLocation=vi.spyOn(x.gl,'getUniformLocation');
  let compiled=false;
  x.renderer.compile=()=>{
    x.material.onBeforeCompile(x.shader,x.renderer);
    compiled=true;
    return new Set([x.material]);
  };
  const frame=await installOwnedStaticShadowReceiverFrames(three,x.renderer,x.scene,x.camera,x.owner,
    {...x.input,sceneCurrent:()=>!(compiled&&reason==='mounted')},shadowOwner,vi.fn(),warmUpRefused,report);
  expect(frame?.beforeFrame()).toBe(false);
  expect(frame?.beforeFrame()).toBe(false);
  expect(report).toHaveBeenCalledExactlyOnceWith({phase:'prepare',reason});
  expect(isProgram).toHaveBeenCalledTimes(reason==='mounted'?0:1);
  expect(getLink).toHaveBeenCalledTimes(reason==='mounted'?0:1);
  expect(getLocation).not.toHaveBeenCalled();
  expect(warmUpRefused).not.toHaveBeenCalled();
  expect(shadowOwner.setSuspended.mock.calls).toEqual([[true],[false]]);
  expect(x.material.onBeforeCompile).toBe(ordinaryHook);
  await frame?.dispose();
  expect(x.reserved()).toBe(0);
  x.mesh.geometry.dispose();x.material.dispose();
});

it('does not report a successful first prepare, then marks refusal after ordinary lighting',async()=>{
  const x=await fixture(),report=vi.fn();
  let lighting=true;
  x.renderer.compile=()=>{
    x.material.onBeforeCompile(x.shader,x.renderer);
    return new Set([x.material]);
  };
  const frame=await installOwnedStaticShadowReceiverFrames(three,x.renderer,x.scene,x.camera,x.owner,
    {...x.input,lightingCurrent:()=>lighting},{setSuspended:()=>{}},vi.fn(),vi.fn(),report);
  expect(frame?.beforeFrame()).toBe(true);
  expect(report).not.toHaveBeenCalled();
  lighting=false;
  expect(frame?.beforeFrame('after-lighting')).toBe(false);
  expect(report).toHaveBeenCalledExactlyOnceWith({phase:'after-lighting',reason:'lighting'});
  await frame?.dispose();
  expect(x.reserved()).toBe(0);
  x.mesh.geometry.dispose();x.material.dispose();
});

it.each(['shadow-flags','resident-map','resident-map-pass'] as const)('keeps the %s warm-up refusal ahead of bindings and compile',async reason=>{
  const x=await fixture(),report=vi.fn(),onWarmUp=vi.fn(),sceneCurrent=vi.fn(()=>true);
  const target=new three.WebGLRenderTarget(1,1);
  const compile=vi.fn(()=>new Set([x.material]));
  x.renderer.compile=compile;
  const frame=await installOwnedStaticShadowReceiverFrames(three,x.renderer,x.scene,x.camera,x.owner,
    {...x.input,sceneCurrent},{setSuspended:()=>{}},vi.fn(),onWarmUp,report);
  const reads=sceneCurrent.mock.calls.length;
  x.renderer.shadowMap.enabled=reason==='shadow-flags';
  x.light.shadow.map=reason==='resident-map-pass'?null:target;
  x.light.shadow.mapPass=target;
  expect(frame?.beforeFrame()).toBe(false);
  expect(report).toHaveBeenCalledExactlyOnceWith({phase:'warm-up-pin',reason});
  expect(sceneCurrent).toHaveBeenCalledTimes(reads);
  expect(compile).not.toHaveBeenCalled();
  expect(onWarmUp).toHaveBeenCalledOnce();
  await frame?.dispose();
  expect(x.reserved()).toBe(0);
  target.dispose();x.mesh.geometry.dispose();x.material.dispose();
});

it.each([false,true])('keeps bounded support-contact composition when a different receiver enters view (prebound %s)', async prebound => {
  const x = await fixture();
  const secondMaterial = new three.MeshStandardMaterial();
  const secondMesh = new three.Mesh(new three.PlaneGeometry(1, 1), secondMaterial);
  const a = new three.Group(), b = new three.Group();
  a.add(x.mesh);
  b.add(secondMesh);
  b.position.x = 32;
  x.scene.add(a, b);
  const aim = (at: number) => {
    x.camera.position.set(at, 0, 3);
    x.camera.lookAt(at, 0, 0);
    x.camera.updateMatrixWorld(true);
  };
  aim(0);
  x.scene.updateMatrixWorld(true);
  const normals = await Promise.all([x.mesh, secondMesh].map(mesh =>
    bindStaticShadowReceiverNormals(three, mesh, () => true, () => true)));
  expect(normals.every(Boolean)).toBe(true);
  const rows = [
    { room:a, receiver:x.mesh, position:[0,0,0], rotation:[0,0,0,1], width:.7, height:.7 },
    { room:b, receiver:secondMesh, position:[0,0,0], rotation:[0,0,0,1], width:.7, height:.7 },
  ] satisfies Parameters<typeof installSupportContactShadows>[1];
  const cap = SUPPORT_CONTACT_RESERVE_BYTES + x.input.maxOwnedBytes;
  const budget = new AssetPeakBudget(cap, () => 0);
  const report = vi.fn();
  expect(supportContactFits(budget.total(), cap)).toBe(true);
  budget.reserve('contact', SUPPORT_CONTACT_RESERVE_BYTES, cap);
  const contact = installSupportContactShadows(three, rows, true, report, {
    ownsBakedReceiver: ownsStaticShadowReceiverShader,
  });
  const shaderB = { ...three.ShaderLib.physical, uniforms:{} } as typeof x.shader;
  const shaders = new Map([[x.material, x.shader], [secondMaterial, shaderB]]);
  Object.assign(x.renderer, { properties:{ get:(material:three.MeshStandardMaterial) => ({
    uniforms:shaders.get(material)?.uniforms,
    currentProgram:{ cacheKey:'stock,' + material.customProgramCacheKey(), program:{} },
  }) } });
  const owner = {
    current:x.owner.current,
    reserve(bytes:number) {
      const key = 'bake/' + ++reserveIndex;
      try { budget.reserve(key, bytes, cap); } catch { return; }
      return () => budget.release(key);
    },
  };
  let reserveIndex = 0;
  let installed: Awaited<ReturnType<typeof installOwnedStaticShadowReceivers>> = undefined;
  try {
    contact.setView(x.camera);
    expect(hasSupportContactMaterialHook(x.material)).toBe(true);
    expect(hasSupportContactMaterialHook(secondMaterial)).toBe(false);
    installed = await installOwnedStaticShadowReceivers(three, x.renderer, x.scene, x.camera, owner, {
      ...x.input,
      receivers: [
        { ...x.input.receivers[0]!, normalSha256:normals[0]!.sha256 },
        { ...x.input.receivers[0]!, key:'second', mesh:secondMesh, material:secondMaterial,
          normalSha256:normals[1]!.sha256 },
      ],
      variants:x.input.variants.map(row => ({ ...row,
        edges:[...row.edges, { ...row.edges[0]!, receiver:'second' }],
      })),
      prepareReceiverLighting:prebound?materials=>contact.prepareBakedReceivers(x.camera,materials):undefined,
      receiverLighting:material => contact.receiverFor(material),
      lightingCurrent:() => contact.bakedLightingCurrent(),
    });
    expect(installed).toBeDefined();
    expect(budget.total()).toBeGreaterThan(SUPPORT_CONTACT_RESERVE_BYTES);
    expect(budget.total()).toBeLessThanOrEqual(cap);
    x.light.castShadow = false;
    expect(installed!.pinProgramSlots()).toBe(true);
    for (const [material, shader] of shaders) material.onBeforeCompile(shader, x.renderer);
    const refusal = vi.fn();
    expect([x.material,secondMaterial].every(ownsStaticShadowReceiverShader)).toBe(true);
    expect(installed!.prepareFrame(x.scene, x.camera, 'after-lighting', refusal)).toBe(true);
    expect(x.shader.uniforms.exhibitosContactCount?.value).toBe(1);
    if(prebound)expect(shaderB.uniforms.exhibitosContactCount?.value).toBe(0);
    else expect(shaderB.uniforms.exhibitosContactCount).toBeUndefined();
    const boundB = secondMaterial.onBeforeCompile;
    aim(32);
    expect(installed!.prepareFrame(x.scene, x.camera, 'prepare', refusal)).toBe(true);
    contact.setView(x.camera);
    expect(secondMaterial.onBeforeCompile).toBe(boundB);
    expect(contact.bakedLightingCurrent()).toBe(prebound);
    expect(installed!.prepareFrame(x.scene, x.camera, 'after-lighting', refusal)).toBe(prebound);
    if(prebound){
      expect(refusal).not.toHaveBeenCalled();
      expect(x.shader.uniforms.exhibitosContactCount?.value).toBe(0);
      expect(shaderB.uniforms.exhibitosContactCount?.value).toBe(1);
      expect(report.mock.lastCall?.[0]).toMatchObject({materials:2,activeContacts:1,textureBytes:0,drawCalls:0});
      // Late changes to the bound contact roster must not replace baked ownership.
      contact.setContacts([rows[0]!,{...rows[1]!,width:.75}]);
      contact.setView(x.camera);
      expect(secondMaterial.onBeforeCompile).toBe(boundB);
      expect(installed!.prepareFrame(x.scene,x.camera,'after-lighting',refusal)).toBe(false);
    }else expect(report.mock.lastCall?.[0]).toMatchObject({materials:1,activeContacts:0,textureBytes:0,drawCalls:0});
    expect(refusal).toHaveBeenCalledExactlyOnceWith({phase:'after-lighting',reason:'lighting'});
  } finally {
    await installed?.dispose();
    contact.dispose();
    budget.release('contact');
    for (const mesh of [x.mesh, secondMesh]) {
      mesh.geometry.dispose();
      mesh.material.dispose();
    }
  }
  expect(budget.reservedBytes()).toBe(0);
});


it('bounds pinned offscreen contact hooks and protects them from ordinary view eviction',()=>{
  const geometry=new three.PlaneGeometry(1,1);
  const scene=new three.Scene(),room=new three.Group(),camera=new three.PerspectiveCamera();
  scene.add(room);
  const meshes=Array.from({length:17},(_,index)=>{
    const mesh=new three.Mesh(geometry,new three.MeshStandardMaterial());
    mesh.position.x=index*32;
    room.add(mesh);
    return mesh;
  });
  const rows:Parameters<typeof installSupportContactShadows>[1]=meshes.map(receiver=>({
    room,receiver,position:[0,0,0],rotation:[0,0,0,1],width:.7,height:.7,
  }));
  const aim=(x:number)=>{
    camera.position.set(x,0,3);camera.lookAt(x,0,0);camera.updateMatrixWorld(true);
  };
  const report=vi.fn();
  const contact=installSupportContactShadows(three,rows,true,report,{ownsBakedReceiver:()=>false});
  try{
    aim(0);
    scene.updateMatrixWorld(true);
    const materials=meshes.map(mesh=>mesh.material);
    expect(contact.prepareBakedReceivers(camera,materials)).toBeUndefined();
    expect(report.mock.lastCall?.[0]).toMatchObject({materials:1});
    const release=contact.prepareBakedReceivers(camera,materials.slice(0,16));
    expect(release).toBeDefined();
    expect(report.mock.lastCall?.[0]).toMatchObject({materials:16});
    expect(contact.prepareBakedReceivers(camera,materials.slice(0,16))).toBeUndefined();
    const former=materials[0]!.onBeforeCompile;
    aim(16*32);contact.setView(camera);
    expect(materials[0]!.onBeforeCompile).toBe(former);
    expect(hasSupportContactMaterialHook(materials[16]!)).toBe(false);
    release!();
    contact.setView(camera);
    expect(hasSupportContactMaterialHook(materials[0]!)).toBe(true);
    expect(hasSupportContactMaterialHook(materials[16]!)).toBe(true);
    expect(report.mock.lastCall?.[0]).toMatchObject({materials:2});
  }finally{
    contact.dispose();geometry.dispose();
    for(const mesh of meshes)mesh.material.dispose();
  }
});


it('restores added contact hooks when a later predecessor is foreign',()=>{
  const geometry=new three.PlaneGeometry(1,1);
  const room=new three.Group(),camera=new three.PerspectiveCamera();
  const meshes=Array.from({length:3},(_,index)=>{
    const mesh=new three.Mesh(geometry,new three.MeshStandardMaterial());
    mesh.position.x=index*32;room.add(mesh);return mesh;
  });
  const [a,b,foreign]=meshes.map(mesh=>mesh.material) as [three.MeshStandardMaterial,three.MeshStandardMaterial,three.MeshStandardMaterial];
  const foreignHook=vi.fn();
  foreign.onBeforeCompile=foreignHook;
  camera.position.set(0,0,3);camera.lookAt(0,0,0);camera.updateMatrixWorld(true);
  const rows:Parameters<typeof installSupportContactShadows>[1]=meshes.map(receiver=>({
    room,receiver,position:[0,0,0],rotation:[0,0,0,1],width:.7,height:.7,
  }));
  const contact=installSupportContactShadows(three,rows,true,vi.fn(),{ownsBakedReceiver:()=>false});
  try{
    contact.setView(camera);
    const aHook=a.onBeforeCompile,bHook=b.onBeforeCompile,bKey=b.customProgramCacheKey;
    expect(contact.prepareBakedReceivers(camera,[a,b,foreign])).toBeUndefined();
    expect(b.onBeforeCompile).toBe(bHook);
    expect(b.customProgramCacheKey).toBe(bKey);
    expect(foreign.onBeforeCompile).toBe(foreignHook);
    expect(a.onBeforeCompile).toBe(aHook);
    expect(a.userData.exhibitosSupportContact.exhibitosContactCount.value).toBe(1);
    expect(contact.bakedLightingCurrent()).toBe(true);
    const release=contact.prepareBakedReceivers(camera,[a,b]);
    expect(release).toBeDefined();
    release!();
    expect(b.onBeforeCompile).toBe(bHook);
    expect(b.customProgramCacheKey).toBe(bKey);
    expect(a.onBeforeCompile).toBe(aHook);
    expect(a.userData.exhibitosSupportContact.exhibitosContactCount.value).toBe(1);
  }finally{
    contact.dispose();geometry.dispose();
    for(const mesh of meshes)mesh.material.dispose();
  }
});
