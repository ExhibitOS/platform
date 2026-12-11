// SPDX-License-Identifier: AGPL-3.0-or-later
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,open,realpath} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {encodeOrdinaryStaticShadowSettlement,freezeCanonical} from '@exhibitos/studio-contract';
import {parseStaticJson} from '../apps/web/src/static-json.mjs';
import {ordinaryBaseShadowPlanSource} from './local-static-publication-source.mjs';
import {openNativeOrdinaryShadowObserver,readNativeStaticShadowModule} from './native-ordinary-shadow-observer.mjs';

const CONTROL=4096, METADATA=2*1024*1024, RESOURCE=25*1024*1024, TOTAL=100*1024*1024, RESOURCES=64;
const invalid=()=>Error('STATIC_NATIVE_SHADOW_PROTOCOL');
const sha=value=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&
 Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const positive=(value,limit)=>Number.isSafeInteger(value)&&value>0&&value<=limit;
const sourceKeys=['publicationId','revisionSha256','indexSha256','bodySha256'];
const sameSource=(value,expected)=>exact(value,sourceKeys)&&sourceKeys.every(key=>value[key]===expected[key]);
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const sameFile=(a,b)=>a.dev===b.dev&&a.ino===b.ino&&a.uid===b.uid&&a.mode===b.mode&&
 a.nlink===b.nlink&&a.size===b.size&&a.mtimeNs===b.mtimeNs&&a.ctimeNs===b.ctimeNs;

async function pinPregrantFile(url,size,sha256,signal){
 const path=fileURLToPath(url);
 if(await realpath(path)!==path)throw invalid();
 const handle=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 let bytes;
 try{
  const before=await handle.stat({bigint:true});
  if(!before.isFile()||before.nlink!==1n||(before.mode&0o111n)!==0n||
     before.size!==BigInt(size))throw invalid();
  bytes=Buffer.alloc(size);
  for(let offset=0;offset<size;){
   signal.throwIfAborted();
   const {bytesRead}=await handle.read(bytes,offset,Math.min(size-offset,1024*1024),offset);
   if(!bytesRead)throw invalid();
   offset+=bytesRead;
  }
  const current=async()=>{
   signal.throwIfAborted();
   if(await realpath(path)!==path||!sameFile(before,await lstat(path,{bigint:true})))throw invalid();
   signal.throwIfAborted();
  };
  if(!sameFile(before,await handle.stat({bigint:true}))||digest(bytes)!==sha256)throw invalid();
  await current();
  return current;
 }finally{
  bytes?.fill(0);
  await handle.close();
 }
}

async function independentlyPlan(stage,pins,signal){
 // The separately reviewed Helper must own the sealed installed Runtime and
 // issue these pins. This path reuses its package, not arbitrary modules or a
 // plan received on the App socket. The real planner checks stage identity.
 const plannerURL=new URL('./native-stock-primary-shadow-plan.mjs',import.meta.url);
 const exporterURL=new URL('./export-static-publication.mjs',import.meta.url);
 const sharedStage='./local-static-publication-source.mjs';
 const stageURL=new URL(sharedStage,exporterURL);
 if(new URL(sharedStage,plannerURL).href!==stageURL.href)throw invalid();
 const currentStage=await pinPregrantFile(stageURL,pins.sharedStageBytes,pins.sharedStageSha256,signal);
 const currentPlanner=await pinPregrantFile(plannerURL,pins.bytes,pins.sha256,signal);
 await stage.revalidate();
 await currentStage();
 await currentPlanner();
 const module=await import(plannerURL.href);
 const name='planVerifiedOrdinaryBaseShadowStage';
 if(Object.keys(module).length!==1||typeof module[name]!=='function')throw invalid();
 await currentPlanner();
 await currentStage();
 const plan=await module[name](stage,{signal,current:()=>!signal.aborted});
 await currentPlanner();
 await currentStage();
 await stage.revalidate();
 signal.throwIfAborted();
 if(!exact(plan,['status','planJson'])||plan.status!=='planned'||typeof plan.planJson!=='string'||
    !positive(Buffer.byteLength(plan.planJson),METADATA))throw invalid();
 return Buffer.from(plan.planJson);
}

function settledCaptures(returned,base,source){
 const {plan,captures}=returned;
 if(!exact(plan,['baseManifestSha256','inventory','inventorySha256','projectionPolicySha256','sampling'])||
    plan.baseManifestSha256!==base||!sameSource(plan.inventory?.source,source)||
    !sha(plan.inventorySha256)||!sha(plan.projectionPolicySha256)||
    !Array.isArray(plan.sampling)||!Array.isArray(captures)||!positive(captures.length,RESOURCES)||
    plan.sampling.length!==captures.length)throw invalid();
 let total=0;
 const seen=new Set();
 for(const row of captures){
  if(!exact(row,['quality','light','width','height','sha256','bytes'])||
     !['compact','detailed'].includes(row.quality)||typeof row.light!=='string'||!row.light.length||row.light.length>200||
     !positive(row.width,RESOURCE)||!positive(row.height,RESOURCE)||
     !sha(row.sha256)||!positive(row.bytes,RESOURCE)||row.bytes!==4*row.width*row.height)throw invalid();
  const id=JSON.stringify([row.quality,row.light]);
  total+=row.bytes;
  if(seen.has(id)||total>TOTAL)throw invalid();
  seen.add(id);
 }
 return captures;
}

const capturePlanKeys=['baseManifestSha256','inventory','inventorySha256','projectionPolicySha256','sampling'];
const capturePlan=plan=>Object.fromEntries(capturePlanKeys.map(name=>[name,plan[name]]));

/** One pre-STAGED observation over the current Native owner's bounded channel.
 * The caller supplies the original authenticated job and its admitted Runtime
 * pins. This exchange neither authorizes a saved head nor emits READY.
 */
export async function observeOwnedOrdinaryShadowStage({stage,receipt,owner,channel,signal}){
 const base=ordinaryBaseShadowPlanSource(stage);
 const {jobId,runtimeGeneration,publicationId,revisionSha256,runtimeManifestSha256,rendererSha256,planner}=owner;
 const {read,send,sendBytes}=channel;
 if(![jobId,runtimeGeneration,publicationId].every(uuid)||
    ![revisionSha256,runtimeManifestSha256,rendererSha256].every(sha)||
    !exact(planner,['bytes','sha256','sharedStageBytes','sharedStageSha256'])||
    !positive(planner.bytes,RESOURCE)||!positive(planner.sharedStageBytes,METADATA)||
    !sha(planner.sha256)||!sha(planner.sharedStageSha256)||
    receipt?.output!=='.'||receipt.publicationId!==publicationId||
    receipt.revisionSha256!==revisionSha256||receipt.manifestSha256!==base.manifestSha256||
    base.source.publicationId!==publicationId||base.source.revisionSha256!==revisionSha256||
    receipt.indexSha256!==base.source.indexSha256)throw invalid();
 const current=()=>!signal.aborted&&base.current();
 const check=()=>{signal.throwIfAborted();if(!current())throw invalid();};
 const context={version:1,jobId,runtimeGeneration};
 const baseManifestSha256=base.manifestSha256;
 const baseKeys=['version','kind','jobId','runtimeGeneration','baseManifestSha256'];
 const sameJob=(value,kind)=>value?.version===1&&value.kind===kind&&value.jobId===jobId&&
  value.runtimeGeneration===runtimeGeneration&&value.baseManifestSha256===baseManifestSha256;
 const receive=async limit=>{
  check();
  const raw=await read(limit);
  try{
   if(!Buffer.isBuffer(raw)||!positive(raw.length,limit))throw invalid();
   const value=parseStaticJson(raw,limit);
   check();
   return value;
  }finally{raw?.fill(0);}
 };

 check();
 await send({...context,kind:'base',receipt,source:base.source});
 const ack=await receive(CONTROL);
 if(!sameJob(ack,'verified-base')||!exact(ack,baseKeys))throw invalid();

 const rawPlan=await independentlyPlan(stage,planner,signal);
 let expectedPlan;
 try{
  check();
  const plan=parseStaticJson(rawPlan,METADATA);
  if(!capturePlanKeys.every(name=>Object.hasOwn(plan??{},name))||
     plan.baseManifestSha256!==baseManifestSha256||!sameSource(plan.inventory?.source,base.source))throw invalid();
  expectedPlan=freezeCanonical(capturePlan(plan));
  await send({...context,kind:'pregrant-plan',baseManifestSha256,runtimeManifestSha256,
   plannerSha256:planner.sha256,source:base.source,planBytes:rawPlan.length,planSha256:digest(rawPlan)});
  await sendBytes(rawPlan,METADATA);
 }finally{rawPlan.fill(0);}

 const renderer=await readNativeStaticShadowModule(rendererSha256,signal);
 let observer;
 try{check();observer=await openNativeOrdinaryShadowObserver(stage,renderer,signal);}
 finally{renderer.bytes.fill(0);}
 try{
  await send({...context,kind:'observe',baseManifestSha256,origin:observer.origin,cookie:observer.cookie});
  const retire=await receive(CONTROL);
  if(!sameJob(retire,'retire-observer')||!exact(retire,baseKeys))throw invalid();
 }finally{await observer.retire();}
 check();
 await base.revalidate();
 check();
 await send({...context,kind:'observer-retired',baseManifestSha256});
 const returned=await receive(METADATA);
 if(!sameJob(returned,'settled')||!sameSource(returned.source,base.source))throw invalid();
 const settledKeys=[...baseKeys,'source','status'];
 const observationBase={source:base.source,manifestSha256:baseManifestSha256};
 if(returned.status==='absent'&&exact(returned,settledKeys)){
  return {observation:{...observationBase,status:'absent',resources:[]},close(){}};
 }
 if(returned.status!=='complete'||returned.settlementVersion!==1||
    !exact(returned,[...settledKeys,'settlementVersion','plan','captures'])||
    freezeCanonical(returned.plan)!==expectedPlan)throw invalid();
 const owned=[];
 try{
  const captures=[];
  for(const {bytes,...row} of settledCaptures(returned,baseManifestSha256,base.source)){
   check();
   const pixels=await read(RESOURCE,bytes);
   if(!Buffer.isBuffer(pixels))throw invalid();
   owned.push(pixels);
   if(pixels.length!==bytes)throw invalid();
   captures.push({...row,source:base.source,manifestSha256:baseManifestSha256,pixels});
  }
  const settlement=await encodeOrdinaryStaticShadowSettlement(returned.plan,captures,current);
  if(!settlement)throw invalid();
  if(!current()){settlement.close();throw invalid();}
  return settlement;
 }finally{for(const pixels of owned)pixels.fill(0);}
}
