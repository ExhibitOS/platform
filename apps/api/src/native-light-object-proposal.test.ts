// SPDX-License-Identifier: AGPL-3.0-or-later
import {randomUUID} from 'node:crypto';
import {sha256} from '@exhibitos/storage';
import {validateLifecycle} from '@exhibitos/spec';
import type {Pool} from 'pg';
import {expect,it} from 'vitest';
import {addRoomSupplementalCeilingFill,applyFurnishingCommand,ensureOrdinaryRoomBaseLight,furnishingsFor,INSTALLATION_NAMESPACE,lightAttachmentPose,lightAttachmentsFor,lightDetailsFor,lightKelvinLinear,LIGHT_ATTACHMENT_NAMESPACE,LIGHT_DETAILS_NAMESPACE,ROOM_CEILING_FILL_PROFILE,setLightDetails,validateArchitecture,validateFurnishings,validateStudioLightDetails} from '@exhibitos/studio-contract';
import {newDraft} from '../../web/src/drafts/example.ts';
import {newLight,newPlacement,syntheticArtwork} from '../../web/src/placement/model.ts';
import {newDoor,newRoom,whiteCubeSurfaces} from '../../web/src/geometry/model.ts';
import type {NativeFixtureScope} from './native-fixture-proposal.ts';
import {nativeLightObjectProposal,type LightObjectCommand} from './native-light-object-proposal.ts';
import {assertLightFixtureDelta} from './light-fixture-admission.ts';
import {buildApp} from './app.ts';
import {etag} from './studio.ts';
function fixture(){
 let candidate=newDraft().candidate;candidate.surfaces=whiteCubeSurfaces(candidate.rooms[0]!);
 const light=newLight(candidate.rooms[0]!.id,'spot');light.transform.position=[0,2,0];candidate.lights.push(light);
 const {id,...fields}=light;candidate=setLightDetails(candidate,id,fields,{fixture:'none'});
 const scope:NativeFixtureScope={workspaceId:randomUUID(),tenantId:randomUUID(),principalId:randomUUID(),exhibitionId:candidate.id,head:'saved-head',requestId:randomUUID(),epoch:randomUUID(),sequence:1};
 return {candidate,light,fields,scope};
}

it('advertises fixture-first only for the ready ordinary owner and proposes without writing the saved head', async () => {
 const draft=newDraft(),before=structuredClone(draft),revision=3;
 const tenantId=randomUUID(),userId=randomUUID(),csrf='fixture-first-csrf',token='a'.repeat(43);
 const session={id:randomUUID(),user_id:userId,tenant_id:tenantId,role:'admin',csrf_hash:sha256(Buffer.from(csrf)),
  csrf_token:csrf,expires_at:new Date('2099-01-01T00:00:00Z')};
 const writes:string[]=[];
 const client={query:async(sql:string)=>{
  if(/^(INSERT|UPDATE|DELETE)/.test(sql))writes.push(sql);
  if(sql.includes('SELECT s.*,m.role'))return {rows:[session],rowCount:1};
  if(sql.startsWith('SELECT id,revision,metadata,studio_owner_user_id FROM exhibitions'))
   return {rows:[{id:draft.exhibitionId,revision,metadata:draft,studio_owner_user_id:userId}],rowCount:1};
  return {rows:[],rowCount:0};
 },release:()=>{}};
 const pool={connect:async()=>client} as unknown as Pool;
 const auth={mode:'local' as const,origin:'http://127.0.0.1:13200',bindHost:'127.0.0.1'};
 const owner={tenantId,principalId:userId,workspaceId:randomUUID(),assertDatabase:async()=>{},assertRecord:async()=>{}} as never;
 let ready=true;
 const app=buildApp({pool,auth,nativeOexWorkspace:owner,nativeBoundedEditing:true,runtimeAvailable:()=>ready});
 const url=`/api/v1/tenants/${tenantId}/studio/exhibitions/${draft.exhibitionId}/native-authoring-proposal`;
 const head=etag(revision,draft);
 const headers={host:'127.0.0.1:13200',origin:auth.origin,cookie:`exhibitos_local_session=${token}`,'x-csrf-token':csrf,'if-match':head};
 const {id:lightId,...light}=newLight(draft.candidate.rooms[0]!.id,'spot');
 light.transform.position=[0,2,0];
 const binding={version:1,epoch:randomUUID(),sequence:1,tenantId,principalId:userId,requestId:randomUUID()};
 const request={...binding,type:'add-light-with-fixture',light,settings:{fixture:'spot-can'}};
 const propose=(payload:object,overrides:Record<string,string>={})=>app.inject({method:'POST',url,headers:{...headers,...overrides},payload});
 const capability=()=>app.inject({method:'GET',url:'/api/v1/auth/session',headers});
 try{
  expect((await capability()).json().nativeFixtureFirstAuthoringProfile).toBe('saved-head-fixture-first-v1');
  expect((await propose({expectedRevision:revision,request},{'x-csrf-token':''})).statusCode).toBe(403);
  expect((await propose({expectedRevision:revision-1,request})).statusCode).toBe(412);
  expect((await propose({expectedRevision:revision,request:{...request,principalId:randomUUID()}})).statusCode).toBe(403);
  const missing=await propose({expectedRevision:revision,request:{...request,settings:{fixture:'none'}}});
  expect(missing.statusCode).toBe(422);
  expect(missing.body).toContain('LIGHT_FIXTURE_REQUIRED');
  const reply=await propose({expectedRevision:revision,request});
  expect(reply.statusCode,reply.body).toBe(200);
  expect(reply.headers.etag).toBe(head);
  const proposal=reply.json();
  expect(proposal.lightId).not.toBe(lightId);
  expect(proposal.candidate.lights).toEqual([...before.candidate.lights,{...light,id:proposal.lightId}]);
  expect(lightDetailsFor(proposal.candidate)).toContainEqual({lightId:proposal.lightId,fixture:'spot-can'});
  expect((await propose({expectedRevision:revision,request})).json()).toEqual(proposal);
  ready=false;
  expect((await capability()).json()).not.toHaveProperty('nativeFixtureFirstAuthoringProfile');
  expect((await propose({expectedRevision:revision,request})).statusCode).toBe(503);
  expect(writes).toEqual([]);
  expect(draft).toEqual(before);
 }finally{await app.close();}
});
it('returns the removed legacy point and an exact purpose-only fill promotion with deterministic saved-head recomputation',()=>{
 const f=fixture(),point=f.candidate.lights.find(row=>row.id===f.light.id)!;point.type='point';delete point.beamAngle;
 f.candidate.extensions={...f.candidate.extensions,[LIGHT_DETAILS_NAMESPACE]:{version:1,lights:[{lightId:point.id,fixture:'none',purpose:'room-base',range:10}]}};
 const fillId=randomUUID(),candidate=addRoomSupplementalCeilingFill(f.candidate,point.roomId,point.id,fillId),before=structuredClone(candidate),command={type:'remove-light-object' as const,lightId:point.id};
 const result=nativeLightObjectProposal(candidate,command,f.scope),expected=structuredClone(candidate);expected.lights=expected.lights.filter(row=>row.id!==point.id);
 expected.extensions![LIGHT_DETAILS_NAMESPACE]={version:1,lights:lightDetailsFor(candidate).filter(row=>row.lightId!==point.id).map(row=>row.lightId===fillId?{...row,purpose:'room-base' as const}:row)} as unknown as NonNullable<typeof expected.extensions>[string];
 expect(result).toEqual({candidate:expected,lightId:point.id});expect(validateStudioLightDetails(result.candidate).valid).toBe(true);expect(candidate).toEqual(before);
 expect(nativeLightObjectProposal(candidate,command,f.scope)).toEqual(result);
 expect(()=>nativeLightObjectProposal(result.candidate,command,{...f.scope,head:'new-saved-head',requestId:randomUUID()})).toThrow('LIGHT_OBJECT_REFERENCE');
});
it('derives replay-stable clone identity from the complete authenticated saved-head scope and fails closed on collision',()=>{
 const f=fixture(),before=structuredClone(f.candidate),command={type:'duplicate-light-object' as const,lightId:f.light.id};
 const a=nativeLightObjectProposal(f.candidate,command,f.scope);expect(nativeLightObjectProposal(f.candidate,command,f.scope)).toEqual(a);
 expect(a.lightId).not.toBe(f.light.id);expect(a.candidate.lights).toHaveLength(2);expect(a.candidate.lights.find(x=>x.id===a.lightId)).toMatchObject({...f.fields,id:a.lightId});
 for(const field of ['workspaceId','tenantId','principalId','exhibitionId','head','requestId','epoch','sequence'] as const){
  const scope={...f.scope,[field]:field==='sequence'?2:randomUUID()};expect(nativeLightObjectProposal(f.candidate,command,scope).lightId).not.toBe(a.lightId);
 }
 expect(()=>nativeLightObjectProposal(a.candidate,command,f.scope)).toThrow();expect(f.candidate).toEqual(before);
});
it('keeps GLB selection independent of fixture:none and removes it only through explicit visual:null',()=>{
 const f=fixture(),visual=applyFurnishingCommand(f.candidate,{type:'set-furnishing-visual',hostKind:'light',hostId:f.light.id,catalogId:'museum-track-spot',catalogVersion:1,pose:{position:[0,.15,.0755],yaw:0,scale:1}},{newAssetId:randomUUID()});
 const before=structuredClone(visual),kept=nativeLightObjectProposal(visual,{type:'set-light-object',lightId:f.light.id,light:{...f.fields,intensity:100},settings:{fixture:'none'}},f.scope);
 expect(furnishingsFor(kept.candidate)).toEqual(furnishingsFor(visual));expect(kept.lightId).toBe(f.light.id);
 const removed=nativeLightObjectProposal(visual,{type:'set-light-fixture',lightId:f.light.id,visual:null},f.scope);expect(furnishingsFor(removed.candidate)?.bindings??[]).toHaveLength(0);expect(validateFurnishings(removed.candidate).valid).toBe(true);expect(visual).toEqual(before);
});
it('preserves exact set-object no-ops, returns the removed target, and rejects foreign and invalid furnishing graphs',()=>{
 const f=fixture(),before=structuredClone(f.candidate);
 expect(nativeLightObjectProposal(f.candidate,{type:'set-light-object',lightId:f.light.id,light:f.fields,settings:{fixture:'none'}},f.scope)).toEqual({candidate:before,lightId:f.light.id});
 const removed=nativeLightObjectProposal(f.candidate,{type:'remove-light-object',lightId:f.light.id},f.scope);expect(removed.lightId).toBe(f.light.id);expect(removed.candidate.lights).toHaveLength(0);
 expect(()=>nativeLightObjectProposal(f.candidate,{type:'remove-light-object',lightId:randomUUID()},f.scope)).toThrow();
 const broken=structuredClone(f.candidate);broken.extensions={...broken.extensions,'org.exhibitos.studio/furnishing-visuals':{version:1,assets:[],bindings:[{hostKind:'light',hostId:f.light.id,assetId:randomUUID(),pose:{position:[0,0,0],yaw:0,scale:1}}]}};
 expect(validateFurnishings(broken).valid).toBe(false);expect(()=>nativeLightObjectProposal(broken,{type:'remove-light-object',lightId:f.light.id},f.scope)).toThrow();expect(f.candidate).toEqual(before);
});

it('changes authored shadow intent through the scoped typed light operation and rejects nonboolean requests atomically',()=>{
 const f=fixture(),before=structuredClone(f.candidate),command={type:'set-light-object' as const,lightId:f.light.id,light:{...f.fields,castsShadow:true},settings:{fixture:'none' as const}};
 const enabled=nativeLightObjectProposal(f.candidate,command,f.scope);expect(enabled.candidate.lights[0]).toEqual({...before.lights[0],castsShadow:true});expect(f.candidate).toEqual(before);
 const disabled=nativeLightObjectProposal(enabled.candidate,{...command,light:{...f.fields,castsShadow:false}},f.scope);expect(disabled.candidate.lights[0]!.castsShadow).toBe(false);
 for(const invalid of ['true',1,null])expect(()=>nativeLightObjectProposal(f.candidate,{...command,light:{...f.fields,castsShadow:invalid as unknown as boolean}},f.scope)).toThrow();expect(f.candidate).toEqual(before);
});

it('creates one built-in or exact installed fixture atomically and preserves the room area path',async()=>{
 const {candidate,fields,scope}=fixture(),original=structuredClone(candidate);
 const command={type:'add-light-with-fixture' as const,light:{...fields,castsShadow:false},settings:{fixture:'spot-can' as const}};
 const builtIn=nativeLightObjectProposal(candidate,command,scope);
 expect(nativeLightObjectProposal(candidate,command,scope)).toEqual(builtIn);
 expect(lightDetailsFor(builtIn.candidate).find(row=>row.lightId===builtIn.lightId)?.fixture).toBe('spot-can');
 await expect(assertLightFixtureDelta(candidate,builtIn.candidate)).resolves.toBeUndefined();

 const visual=nativeLightObjectProposal(candidate,{...command,settings:{fixture:'none'},
  visual:{catalogId:'museum-track-spot',catalogVersion:1,pose:{position:[0,.15,.0755],yaw:0,scale:1}}},scope);
 expect(furnishingsFor(visual.candidate)?.bindings).toEqual([expect.objectContaining({hostId:visual.lightId,hostKind:'light'})]);
 await expect(assertLightFixtureDelta(candidate,visual.candidate)).resolves.toBeUndefined();
 const detached=nativeLightObjectProposal(visual.candidate,{type:'set-light-fixture',lightId:visual.lightId,visual:null},scope);
 await expect(assertLightFixtureDelta(visual.candidate,detached.candidate)).rejects.toMatchObject({code:'LIGHT_FIXTURE_REQUIRED'});
 const removed=nativeLightObjectProposal(visual.candidate,{type:'remove-light-object',lightId:visual.lightId},scope);
 await expect(assertLightFixtureDelta(visual.candidate,removed.candidate)).resolves.toBeUndefined();
 expect(removed.candidate.lights).toEqual(candidate.lights);
 expect(furnishingsFor(removed.candidate)).toBeUndefined();

 expect(()=>nativeLightObjectProposal(candidate,{...command,settings:{fixture:'none'}},scope)).toThrow('LIGHT_FIXTURE_REQUIRED');
 const duplicate=nativeLightObjectProposal(candidate,{type:'duplicate-light-object',lightId:candidate.lights[0]!.id},scope);
 await expect(assertLightFixtureDelta(candidate,duplicate.candidate)).rejects.toMatchObject({code:'LIGHT_FIXTURE_REQUIRED'});
 await expect(assertLightFixtureDelta(candidate,candidate)).resolves.toBeUndefined();
 await expect(assertLightFixtureDelta(undefined,candidate)).rejects.toMatchObject({code:'LIGHT_FIXTURE_REQUIRED'});
 const area=ensureOrdinaryRoomBaseLight(candidate,fields.roomId,randomUUID(),ROOM_CEILING_FILL_PROFILE);
 expect(area.lights.at(-1)?.type).toBe('area');
 await expect(assertLightFixtureDelta(candidate,area)).resolves.toBeUndefined();
 expect(candidate).toEqual(original);
});

it('proposes, saves and reopens one ordinary draft with ten linked rooms and one aimed spot per artwork',async()=>{
 const draft=newDraft(),tenantId=randomUUID(),userId=randomUUID(),workspaceId=randomUUID(),csrf='large-scene-csrf',token='a'.repeat(43);
 let revision=3;
 const session={id:randomUUID(),user_id:userId,tenant_id:tenantId,role:'admin',csrf_hash:sha256(Buffer.from(csrf)),
  csrf_token:csrf,expires_at:new Date('2099-01-01T00:00:00Z')};
 const epoch=randomUUID();
 const dimensions={width:12,height:4,depth:8};
 const rooms=Array.from({length:10},(_,i)=>newRoom(`Room ${i+1}`,dimensions,{
  position:[i*12,0,0],rotation:[0,0,0,1],scale:[1,1,1],
 }));
 const groups=rooms.map(whiteCubeSurfaces);
 draft.candidate.rooms=rooms;
 draft.candidate.surfaces=groups.flat();
 for(let i=0;i<rooms.length-1;i++){
  const east=newDoor(groups[i]![3]!.id,{width:1.2,height:2.4},[0,-.8]);
  const west=newDoor(groups[i+1]![2]!.id,{width:1.2,height:2.4},[0,-.8]);
  delete east.exterior;
  delete west.exterior;
  draft.candidate.openings.push({...east,connectsToOpeningId:west.id},{...west,connectsToOpeningId:east.id});
 }
 const installed=[];
 const commands:Extract<LightObjectCommand,{type:'add-light-with-fixture'}>[]=[];
 for(const [roomIndex,room] of rooms.entries()){
  draft.candidate=ensureOrdinaryRoomBaseLight(draft.candidate,room.id,randomUUID(),ROOM_CEILING_FILL_PROFILE);
  const workCount=roomIndex===0?19:9;
  for(let i=0;i<workCount;i++){
   const artwork=syntheticArtwork(commands.length<60?'image':'sculpture');
   const placement=newPlacement(artwork,room.id);
   const x=(i%5-2)*1.7,z=(Math.floor(i/5)-1.5)*1.6;
   placement.transform.position=[x,artwork.artworkType==='image'?1.3:.55,z];
   installed.push(artwork.artworkType==='image'
    ? {placementId:placement.id,frame:{kind:'flat',borderWidth:.04,thickness:.02,depth:0,gap:0,
      matWidth:0,matColor:'#ffffff',material:{preset:'wood',color:'#794f2d',roughness:.65,metalness:0}}}
    : {placementId:placement.id,pedestal:{kind:'box',position:[x,.025,z],yaw:0,dimensions:{width:1.1,depth:1.1,height:.05},
      material:{preset:'paint',color:'#dedede',roughness:.7,metalness:0}}});
   draft.candidate.artworks.push(artwork);
   draft.candidate.placements.push(placement);
   draft.candidate.accessibility.artworkDescriptions.push({placementId:placement.id,text:artwork.metadata.title});
   const {id,...light}=newLight(room.id,'spot');
   const attachment={surfaceId:groups[roomIndex]![5]!.id,anchor:[x,-z+.25] as [number,number],gap:.45};
   light.transform=lightAttachmentPose(groups[roomIndex]![5]!,{...attachment,lightId:id});
   light.targetPlacementId=placement.id;
   light.color=lightKelvinLinear(3500);
   light.castsShadow=true;
   commands.push({type:'add-light-with-fixture',light,attachment,
    settings:{fixture:'spot-can',aim:{kind:'placement-center'},range:12,penumbra:.25,temperatureKelvin:3500}});
  }
 }
 draft.candidate.extensions={...draft.candidate.extensions,[INSTALLATION_NAMESPACE]:{version:1,placements:installed}};
 // Start with a saved head that already has 99 validated bindings.
 const details=lightDetailsFor(draft.candidate),attachments=lightAttachmentsFor(draft.candidate);
 for(const {light,settings,attachment} of commands.slice(0,-1)){
  const lightId=randomUUID();
  draft.candidate.lights.push({...light,id:lightId});
  details.push({...settings,lightId});
  if(attachment)attachments.push({...attachment,lightId});
 }
 draft.candidate.extensions={...draft.candidate.extensions,
  [LIGHT_DETAILS_NAMESPACE]:{version:1,lights:details} as unknown as NonNullable<typeof draft.candidate.extensions>[string],
  [LIGHT_ATTACHMENT_NAMESPACE]:{version:1,lights:attachments} as unknown as NonNullable<typeof draft.candidate.extensions>[string],
 };

 const lifecycle=validateLifecycle(draft);
 expect(lifecycle.valid,JSON.stringify(lifecycle.errors.slice(0,4))).toBe(true);
 const architecture=validateArchitecture(draft.candidate);
 expect(architecture.valid,JSON.stringify(architecture.errors.slice(0,4))).toBe(true);
 let saved=structuredClone(draft),puts=0;
 const client={query:async(sql:string,args?:unknown[])=>{
  if(sql.includes('SELECT s.*,m.role'))return {rows:[session],rowCount:1};
  if(sql.startsWith('SELECT id,revision,metadata,studio_owner_user_id FROM exhibitions'))
   return {rows:[{id:draft.exhibitionId,revision,metadata:structuredClone(saved),studio_owner_user_id:userId}],rowCount:1};
  if(sql.startsWith('UPDATE exhibitions SET metadata=')){
   saved=structuredClone(args![2]) as typeof draft;
   revision=args![3] as number;
   puts++;
  }
  return {rows:[],rowCount:0};
 },release:()=>{}};
 const owner={tenantId,principalId:userId,workspaceId,assertDatabase:async()=>{},assertRecord:async()=>{}} as never;
 const auth={mode:'local' as const,origin:'http://127.0.0.1:13200',bindHost:'127.0.0.1'};
 const app=buildApp({pool:{connect:async()=>client} as unknown as Pool,auth,nativeOexWorkspace:owner,
  nativeBoundedEditing:true,runtimeAvailable:()=>true});
 const url=`/api/v1/tenants/${tenantId}/studio/exhibitions/${draft.exhibitionId}`;
 const oldHead=etag(revision,saved);
 const headers={host:'127.0.0.1:13200',origin:auth.origin,cookie:`exhibitos_local_session=${token}`,
  'x-csrf-token':csrf,'if-match':oldHead};
 try{
  const proposal=await app.inject({method:'POST',url:url+'/native-authoring-proposal',headers,payload:{
   expectedRevision:revision,request:{...commands.at(-1),version:1,epoch,sequence:100,tenantId,
    principalId:userId,requestId:randomUUID()},
  }});
  expect(proposal.statusCode,proposal.body).toBe(200);
  expect(puts).toBe(0);
  const {candidate}=proposal.json<{candidate:typeof draft.candidate}>();
  expect(lightDetailsFor(candidate)).toHaveLength(110);
  expect(lightAttachmentsFor(candidate)).toHaveLength(100);
  expect(candidate.lights.flatMap(light=>light.targetPlacementId?[light.targetPlacementId]:[]))
   .toEqual(candidate.placements.map(placement=>placement.id));
  const payload={draft:{...draft,candidate},requestId:randomUUID()};
  expect(Buffer.byteLength(JSON.stringify(payload))).toBeLessThan(1024*1024);
  const save=await app.inject({method:'PUT',url,headers,payload});
  expect(save.statusCode,save.body).toBe(200);
  expect(puts).toBe(1);
  const reopened=await app.inject({method:'GET',url,headers});
  expect(reopened.statusCode,reopened.body).toBe(200);
  expect(reopened.headers.etag).toBe(save.headers.etag);
  expect(reopened.json().draft.candidate).toEqual(candidate);
  const stale=await app.inject({method:'PUT',url,headers,payload:{...payload,requestId:randomUUID()}});
  expect(stale.statusCode).toBe(412);
  expect(puts).toBe(1);
 }finally{await app.close();}
},20000);
