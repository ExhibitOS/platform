// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {PassThrough} from 'node:stream';
import {staticShadowInventorySha256,staticSpotSamplingPolicySha256} from '@exhibitos/studio-contract';
import test from 'node:test';
import {runNativeOrdinaryShadowExport} from './native-ordinary-shadow-export-runner.mjs';

const id=n=>`60000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const origin='http://127.0.0.1:54901',publicationId=id(1),jobId=id(2),runtimeGeneration=id(3);
const context={version:1,jobId,runtimeGeneration};
const source={publicationId,revisionSha256:'a'.repeat(64),indexSha256:'b'.repeat(64),bodySha256:'c'.repeat(64)};
const baseManifestSha256='d'.repeat(64);
const receipt={publicationId,revisionSha256:source.revisionSha256,indexSha256:source.indexSha256,manifestSha256:baseManifestSha256,files:5,bytes:129,output:'.'};
const ack={...context,kind:'verified-base',baseManifestSha256};
const retire={...context,kind:'retire-observer',baseManifestSha256};
const rendererSha256='f'.repeat(64);
const absence={...context,kind:'settled',baseManifestSha256,source,status:'absent'};
const frame=value=>{
 const bytes=Buffer.isBuffer(value)?value:Buffer.from(JSON.stringify(value));
 const header=Buffer.alloc(4);header.writeUInt32BE(bytes.length);
 return Buffer.concat([header,bytes]);
};
async function linkedSettlement(pixels){
 const sha256=createHash('sha256').update(pixels).digest('hex');
 const transform=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
 const projection={key:'spot-depth',light:'spot',kind:'perspective',clipFromWorld:transform,near:.2,far:8,casters:['wall']};
 const inventory={source,realizationPolicySha256:'6'.repeat(64),variants:['compact','detailed'].map(quality=>({
  quality,expectedRoleKeys:['surface'],expectedLightKeys:['spot'],roles:[{key:'surface',outcome:'drawn',provenanceSha256:'7'.repeat(64),
  draws:[{key:'wall',geometrySha256:'8'.repeat(64),worldFromLocal:transform,casts:true,receives:true,
   material:{mode:'opaque',renderSide:'double',shadowSide:'double'}}]}],
  lights:[{key:'spot',kind:'spot',participates:true,realizationSha256:'9'.repeat(64)}],
  coverage:[{light:'spot',receiver:'wall',proofSha256:'5'.repeat(64),status:'covered',
   casters:['wall'],outsideCasters:[],projections:[projection.key]}],projections:[projection],
 }))};
 const sampling=inventory.variants.map(({quality})=>({quality,projection:projection.key,light:'spot',
  width:8,height:8,normalBias:.01,bias:-.0001,radius:0,intensity:1,
  geometry:{beamHalfAngle:.45,projectionHalfAngle:1,projectionAspect:1,spatialGuard:.03,filterInset:.4,minimumNear:.01}}));
 const inventorySha256=await staticShadowInventorySha256(inventory);
 const projectionPolicySha256=await staticSpotSamplingPolicySha256(inventory,sampling);
 assert.ok(inventorySha256&&projectionPolicySha256);
 return {...absence,status:'complete',settlementVersion:1,
  plan:{baseManifestSha256,inventory,inventorySha256,projectionPolicySha256,sampling},
  captures:sampling.map(({quality,light,width,height})=>({quality,light,width,height,sha256,bytes:pixels.length})),
 };
}
function fixture(){
 const input=new PassThrough(),stdout=new PassThrough(),sent=[];
 let bytes=Buffer.alloc(0),observed,binary,checks=[];
 stdout.on('data',chunk=>{
  bytes=Buffer.concat([bytes,chunk]);
  while(bytes.length>=4&&bytes.length>=bytes.readUInt32BE(0)+4){
   const size=bytes.readUInt32BE(0);
   sent.push(JSON.parse(bytes.subarray(4,4+size)));
   bytes=bytes.subarray(4+size);
  }
 });
 const run=runNativeOrdinaryShadowExport({origin,publicationId,runtimeRoot:'/runtime',output:'.',
  input,stdout,overallSignal:AbortSignal.timeout(4000),
  async readRenderer(pin){
   assert.equal(pin,rendererSha256);
   checks.push('module');
   return {bytes:Buffer.from('exact module'),sha256:pin};
  },
  async openObserver(){
   checks.push('opened');
   return {origin:'http://127.0.0.1:54902',cookie:'Q'.repeat(43),async retire(){checks.push('retired');}};
  },
  exporter:async options=>{
   assert.equal(options.shadow.current(),true);
   const outcome=await options.shadow.observe({source,manifestSha256:baseManifestSha256,
    async revalidate(){checks.push('revalidated');}},options.signal,receipt);
   observed=outcome;
   binary=outcome.observation.resources.map(({data})=>Buffer.from(data));
   const status=outcome.observation.status;
   const finalReceipt=status==='absent'?receipt:{...receipt,files:7,bytes:161,manifestSha256:'e'.repeat(64)};
   return {receipt:finalReceipt,shadow:{status,baseManifestSha256,
    manifestSha256:finalReceipt.manifestSha256,files:finalReceipt.files,bytes:finalReceipt.bytes}};
  },
 });
 run.catch(()=>{});
 const startup=frame({...context,kind:'start',workspaceId:id(4),tenantId:id(5),principalId:id(6),
  publicationId,revisionSha256:source.revisionSha256,origin,rootIdentity:{device:'1',inode:'2'},rendererSha256});
 const waitBase=once(stdout,'data');
 input.write(startup.subarray(0,3));
 input.write(startup.subarray(3));
 function waitMessage(){
  return once(stdout,'data').then(()=>sent.at(-1));
 }
 async function begin(){
  const offered=waitMessage();
  input.write(frame(ack));
  assert.deepEqual(await offered,{...context,kind:'observe',baseManifestSha256,origin:'http://127.0.0.1:54902',cookie:'Q'.repeat(43)});
 }
 async function finish(){
  const receipt=waitMessage();
  input.write(frame(retire));
  assert.deepEqual(await receipt,{...context,kind:'observer-retired',baseManifestSha256});
  assert.deepEqual(checks,['module','opened','retired','revalidated']);
 }
 return {input,sent,run,waitBase,begin,finish,checks,get observed(){return observed;},get binary(){return binary;}};
}
test('requires and reuses the exact staged base for the settled ordinary absence',async()=>{
 const f=fixture();await f.waitBase;
 assert.deepEqual(f.sent,[{...context,kind:'base',receipt,source}]);
 await f.begin();await f.finish();
 f.input.write(frame(absence));
 await f.run;
 assert.deepEqual(f.observed,{observation:{source,manifestSha256:baseManifestSha256,status:'absent',resources:[]}});
 assert.equal(f.sent.at(-1).kind,'final');
 assert.equal(f.sent.at(-1).receipt.manifestSha256,baseManifestSha256);
});
test('maps retired frames into one verified candidate and deduplicates exact payloads before final',async()=>{
 const f=fixture();await f.waitBase;
 const pixels=Buffer.alloc(4*8*8,17),settled=await linkedSettlement(pixels);
 await f.begin();await f.finish();
 f.input.write(Buffer.concat([frame(settled),frame(pixels),frame(pixels)]));
 await f.run;
 assert.equal(f.observed?.plan.projectionPolicySha256,settled.plan.projectionPolicySha256);
 assert.equal(f.observed?.observation.candidate.inventorySha256,settled.plan.inventorySha256);
 assert.equal(f.observed?.observation.candidate.variants.length,2);
 assert.deepEqual(f.binary,[pixels]);
 const [resource]=f.observed?.observation.resources;
 assert.equal(resource.sha256,settled.captures[0].sha256);
 assert.deepEqual(resource.data,new Uint8Array(pixels.length));
 assert.equal(f.sent.at(-1).shadow.status,'complete');
});
test('refuses the superseded wire shape, duplicate, missing or mislabelled captures, and raw digest drift',async()=>{
 const pixels=Buffer.alloc(4*8*8,17),settled=await linkedSettlement(pixels);
 for(const bad of [
  {...settled,settlementVersion:undefined,observation:{}},
  {...settled,captures:[settled.captures[0],settled.captures[0]]},
  {...settled,captures:settled.captures.slice(0,1)},
  {...settled,captures:[{...settled.captures[0],light:'foreign'},settled.captures[1]]},
  {...settled,captures:[{...settled.captures[0],sha256:'1'.repeat(64)},settled.captures[1]]},
 ]){
  const f=fixture();await f.waitBase;await f.begin();await f.finish();
  f.input.write(Buffer.concat([frame(bad),frame(pixels),frame(pixels)]));
  await assert.rejects(f.run,/STATIC_NATIVE_SHADOW_PROTOCOL/);
  assert.equal(f.observed,undefined);
  assert.equal(f.sent.at(-1).kind,'observer-retired');
 }
});
test('refuses bad ACK, early settlement and tail data without producing a final receipt',async()=>{
 const bad=fixture();await bad.waitBase;
 bad.input.write(frame({...ack,runtimeGeneration:id(9)}));
 await assert.rejects(bad.run,/STATIC_NATIVE_SHADOW_PROTOCOL/);
 assert.deepEqual(bad.checks,[]);
 const early=fixture();await early.waitBase;await early.begin();
 early.input.write(frame(absence));
 await assert.rejects(early.run,/STATIC_NATIVE_SHADOW_PROTOCOL/);
 assert.deepEqual(early.checks,['module','opened','retired']);
 const trailing=fixture();await trailing.waitBase;await trailing.begin();await trailing.finish();
 trailing.input.write(Buffer.concat([frame(absence),frame({extra:true})]));
 await assert.rejects(trailing.run,/STATIC_NATIVE_SHADOW_PROTOCOL/);
 assert.equal(trailing.sent.at(-1).kind,'observer-retired');
});
test('rejects EOF after any short frame header and destroys stdin',async()=>{
 for(const length of [1,2,3]){
  const f=fixture();await f.waitBase;
  f.input.write(frame(ack).subarray(0,1));
  f.input.end(frame(ack).subarray(1,length));
  await assert.rejects(f.run,/STATIC_NATIVE_SHADOW_PROTOCOL/);
  assert.equal(f.input.destroyed,true);
  assert.equal(f.sent.length,1);
 }
});
test('rejects short JSON and binary bodies at EOF before delivering them',async()=>{
 const pixels=Buffer.alloc(4*8*8,17),settled=await linkedSettlement(pixels);
 const shortJson=frame(absence);
 shortJson.writeUInt32BE(shortJson.length-3);
 const shortBinary=frame(pixels).subarray(0,-1);
 for(const tail of [shortJson,Buffer.concat([frame(settled),shortBinary])]){
  const f=fixture();await f.waitBase;
  await f.begin();await f.finish();
  f.input.end(tail);
  await assert.rejects(f.run,/STATIC_NATIVE_SHADOW_PROTOCOL/);
  assert.equal(f.input.destroyed,true);
  assert.equal(f.observed,undefined);
  assert.equal(f.sent.at(-1).kind,'observer-retired');
 }
});
