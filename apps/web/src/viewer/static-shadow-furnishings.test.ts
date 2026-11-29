// SPDX-License-Identifier: AGPL-3.0-or-later
import type {Exhibition} from '@exhibitos/spec';
import {FURNISHING_NAMESPACE,WORKSPACE_FURNISHING_NAMESPACE} from '@exhibitos/studio-contract';
import * as three from 'three';
import {expect,test,vi} from 'vitest';
import {registerFurnishingShadowRoles} from './static-shadow-furnishings';
import {staticShadowMountedRoleIdentity} from './static-shadow-mounted-role-identity';
import {createStaticShadowRealization} from './static-shadow-realization';
import {createOwnerFurnishingScene} from '../workspace-furnishing/owner-scene';
import {mountOwnerWorkspacePlacement} from '../workspace-furnishing/owner-placement';
import {DEVICE_BUDGETS} from './loading';

vi.mock('../workspace-furnishing/owner-placement',()=>({mountOwnerWorkspacePlacement:vi.fn()}));

test('settled bench roles preserve the stock draw and refuse a catalogue rollback',()=>{
  const model=new three.Group(),room=new three.Group(),stock=new three.Group(),fallback=new three.Group();
  const benchMesh=new three.Mesh(new three.BoxGeometry(),new three.MeshBasicMaterial()),fallbackMesh=new three.Mesh(new three.BoxGeometry(),new three.MeshBasicMaterial()),replacement=new three.Mesh(new three.BoxGeometry(),new three.MeshBasicMaterial());
  model.add(room);room.add(stock,fallback);stock.add(benchMesh);fallback.add(fallbackMesh);
  stock.userData.benchId='stock';fallback.userData.benchId='replace';
  const doc={extensions:{[FURNISHING_NAMESPACE]:{bindings:[{hostKind:'bench',hostId:'replace'}]}}} as unknown as Exhibition;
  const stockRole={key:'bench/stock',branch:'stock-bench'},catalogueRole={key:'bench/replace',branch:'catalogue-bench'};
  const scope=createStaticShadowRealization(doc,[stockRole,catalogueRole],()=>true);
  const observer=registerFurnishingShadowRoles(three,doc,model,new Map(),[stock,fallback],scope.attach(doc,()=>true)!);
  expect(scope.read()).toBeUndefined();
  room.add(replacement);fallback.visible=false;
  let current:three.Object3D|undefined=replacement;
  observer.settleCatalogueBench('replace',()=>current);
  expect(scope.read()).toEqual([{...stockRole,roots:[benchMesh]},{...catalogueRole,roots:[replacement]}]);
  fallback.visible=true;
  expect(scope.read()).toBeUndefined();
  fallback.visible=false;
  current=undefined;
  expect(scope.read()).toBeUndefined();
  for(const mesh of [benchMesh,fallbackMesh,replacement]){mesh.geometry.dispose();mesh.material.dispose();}
});

test('workspace placement is observable only after the ordinary publication rights settle',async()=>{
  const id=(n:number)=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
  const roomId=id(1),item={id:id(2),version:1,kind:'bench',name:'Synthetic',rights:{permissions:{display:true,export:true}},
    provenance:'Generated test',model:{mime:'model/gltf-binary',bytes:100,sha256:'a'.repeat(64)}};
  const placement={id:id(3),roomId,furnishingId:item.id,furnishingVersion:1,position:[1,0,1],yaw:0,scale:1};
  const doc={rooms:[{id:roomId,dimensions:{width:10,height:3,depth:10}}],
    extensions:{[WORKSPACE_FURNISHING_NAMESPACE]:{version:1,furnishings:[item],placements:[placement]}}} as unknown as Exhibition;
  const room=new three.Group(),model=new three.Group(),mesh=new three.Mesh(new three.BoxGeometry(),new three.MeshBasicMaterial());
  model.add(room);
  vi.mocked(mountOwnerWorkspacePlacement).mockImplementation(async()=> {
    room.add(mesh);
    return {object:mesh,dispose:()=>mesh.removeFromParent(),enforce:()=>true,seatFootprintMatches:false};
  });
  let rights=true,release!:()=>void,entered!:()=>void;
  const pending=new Promise<void>(resolve=>{release=resolve;});
  const checking=new Promise<void>(resolve=>{entered=resolve;});
  let checks=0;
  const check=async()=>{if(++checks===2){entered();await pending;}};
  const rooms=new Map([[roomId,room]]);
  const runtime=createOwnerFurnishingScene({three,renderer:{} as three.WebGLRenderer,scene:model,rooms,candidate:doc,tenantId:id(9),
    signal:new AbortController().signal,unavailable:()=>false,budget:DEVICE_BUDGETS.desktop,transitionBytes:32*1024*1024,
    resident:()=>0,changed:()=>{},modelSource:()=>({check:async()=>{},open:vi.fn()}),
    publicAuthority:{check,valid:()=>rights}});
  const role={key:`workspace-furnishing/${placement.id}`,branch:'workspace-placement'};
  const source={publicationId:id(9),revisionSha256:'a'.repeat(64),indexSha256:'b'.repeat(64),bodySha256:'c'.repeat(64)};
  expect(staticShadowMountedRoleIdentity(doc,source,role)).toEqual(['ordinary-static-shadow-workspace',
    source,role.key,role.branch,item.id,1,item.model.mime,item.model.bytes,item.model.sha256]);
  expect(staticShadowMountedRoleIdentity(doc,source,{...role,key:`workspace-furnishing/${id(4)}`})).toBeUndefined();
  const scope=createStaticShadowRealization(doc,[role],()=>true);
  const observer=registerFurnishingShadowRoles(three,doc,model,rooms,[],scope.attach(doc,()=>true)!);
  try{
    const start=runtime.start();
    await checking;
    expect(mesh.parent).toBe(room);
    expect(runtime.settledPublicPlacement(placement.id)).toBeUndefined();
    expect(scope.read()).toBeUndefined();
    release();
    expect(await start).toEqual({loaded:1,failed:0});
    observer.settleWorkspace(runtime.settledPublicPlacement);
    expect(scope.read()).toEqual([{...role,roots:[mesh]}]);
    rights=false;
    expect(scope.read()).toBeUndefined();
  }finally{
    release();
    runtime.dispose();
    mesh.geometry.dispose();mesh.material.dispose();
    vi.mocked(mountOwnerWorkspacePlacement).mockReset();
  }
});
