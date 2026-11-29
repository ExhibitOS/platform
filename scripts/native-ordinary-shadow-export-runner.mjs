// SPDX-License-Identifier: AGPL-3.0-or-later
import {isAbsolute} from 'node:path';
import {encodeOrdinaryStaticShadowSettlement} from '@exhibitos/studio-contract';
import {parseStaticJson} from '../apps/web/src/static-json.mjs';
import {exportNativeOrdinaryShadowStage} from './export-static-publication.mjs';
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

/** One bounded frame at a time. Kernel/stdin backpressure owns waiting data;
 * the parser doesn't accumulate an unbounded JavaScript queue.
 */
function createReceiver(input,signal,abort){
 let pending,tail=false;
 function reject(){
  const request=pending;
  pending=undefined;
  request?.reject(invalid());
 }
 function pump(){
  if(signal.aborted)return reject();
  if(tail){
   if(input.readableLength)abort();
   return;
  }
  const request=pending;
  if(!request)return;
  if(request.length===undefined){
   const header=input.read(4);
   if(header===null)return;
   if(header.length!==4){header.fill(0);abort();return;}
   const length=header.readUInt32BE(0);
   if(!positive(length,request.limit)||request.expected!==undefined&&length!==request.expected){
    abort();
    return;
   }
   request.length=length;
  }
  const bytes=input.read(request.length);
  if(bytes===null)return;
  if(bytes.length!==request.length){bytes.fill(0);abort();return;}
  pending=undefined;
  request.resolve(bytes);
 }
 input.on('readable',pump);
 input.once('end',abort);
 input.once('error',abort);
 input.once('close',abort);
 signal.addEventListener('abort',reject);
 return {
  read(limit,expected){
   if(signal.aborted||pending||tail)return Promise.reject(invalid());
   return new Promise((resolve,reject)=>{pending={limit,expected,resolve,reject};pump();});
  },
  seal(){
   tail=true;
   pump();
   signal.throwIfAborted();
  },
  close(){
   input.off('readable',pump);input.off('end',abort);input.off('error',abort);input.off('close',abort);
   signal.removeEventListener('abort',reject);
   reject();
   input.destroy();
  },
 };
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

/** The installed Native owner authenticates the channel by creating the
 * private pipes and the held cwd. An ACK is not browser readiness. The owner
 * sends settled only after its exact observer has returned and retired.
 */
export async function runNativeOrdinaryShadowExport({
 origin,publicationId,runtimeRoot,output,input=process.stdin,stdout=process.stdout,
 exporter=exportNativeOrdinaryShadowStage,overallSignal=AbortSignal.timeout(720000),
 readRenderer=readNativeStaticShadowModule,openObserver=openNativeOrdinaryShadowObserver,
 encode=encodeOrdinaryStaticShadowSettlement,
}){
 const url=new URL(origin);
 if(output!=='.'||typeof runtimeRoot!=='string'||!isAbsolute(runtimeRoot)||
    url.origin!==origin||url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||
    !uuid(publicationId))throw invalid();
 const controller=new AbortController(),abort=()=>controller.abort(invalid());
 const signal=AbortSignal.any([controller.signal,overallSignal]),pipe=createReceiver(input,signal,abort);
 const ownedBytes=[];
 let encoded;
 stdout.on('error',abort);
 const json=async limit=>{
  const bytes=await pipe.read(limit);
  try{return parseStaticJson(bytes,limit);}
  finally{bytes.fill(0);}
 };
 const send=async value=>{
  signal.throwIfAborted();
  const data=Buffer.from(JSON.stringify(value));
  if(!positive(data.length,CONTROL))throw invalid();
  const frame=Buffer.alloc(data.length+4);
  frame.writeUInt32BE(data.length);data.copy(frame,4);
  await new Promise((resolve,reject)=>{
   const finish=error=>{signal.removeEventListener('abort',cancel);error?reject(error):resolve();};
   const cancel=()=>finish(invalid());
   signal.addEventListener('abort',cancel,{once:true});
   if(signal.aborted)cancel();else stdout.write(frame,finish);
  });
  signal.throwIfAborted();
 };
 const timed=async(ms,run)=>{
  const timeout=setTimeout(abort,ms);timeout.unref();
  try{return await run();}finally{clearTimeout(timeout);}
 };
 try{
  const startup=await timed(5000,()=>json(CONTROL));
  const ownerIds=['jobId','runtimeGeneration','workspaceId','tenantId','principalId','publicationId'];
  if(!exact(startup,['version','kind',...ownerIds,'revisionSha256','origin','rootIdentity','rendererSha256'])||
     startup.version!==1||startup.kind!=='start'||!ownerIds.every(key=>uuid(startup[key]))||
     startup.origin!==origin||startup.publicationId!==publicationId||!sha(startup.revisionSha256)||!sha(startup.rendererSha256))throw invalid();
  const {jobId,runtimeGeneration,rootIdentity,revisionSha256,rendererSha256}=startup;
  const frameContext={version:1,jobId,runtimeGeneration};
  const sameJob=(value,kind)=>value?.version===1&&value.kind===kind&&
   value.jobId===jobId&&value.runtimeGeneration===runtimeGeneration;
  let base;
  const result=await exporter({origin,publicationId,runtimeRoot,output,signal,shadow:{
   rootIdentity,current:()=>!signal.aborted,
   observe:async(stage,observerSignal,receipt)=>{
    if(base||observerSignal!==signal||receipt?.output!=='.'||receipt.publicationId!==publicationId||
       receipt.revisionSha256!==revisionSha256||!sha(receipt.manifestSha256)||receipt.manifestSha256!==stage.manifestSha256||
       stage.source?.publicationId!==publicationId||stage.source.revisionSha256!==revisionSha256||
       !sha(stage.source.indexSha256)||receipt.indexSha256!==stage.source.indexSha256||!sha(stage.source.bodySha256))throw invalid();
    signal.throwIfAborted();
    base=receipt.manifestSha256;
    const ack=await timed(30000,async()=>{
     const incoming=json(CONTROL);
     incoming.catch(()=>{});
     await send({...frameContext,kind:'base',receipt,source:stage.source});
     return incoming;
    });
    const baseKeys=['version','kind','jobId','runtimeGeneration','baseManifestSha256'];
    if(!sameJob(ack,'verified-base')||!exact(ack,baseKeys)||ack.baseManifestSha256!==base)throw invalid();
    return timed(120000,async()=>{
     const renderer=await readRenderer(rendererSha256,signal);
     let observer;
     try{observer=await openObserver(stage,renderer,signal);}
     finally{renderer.bytes.fill(0);}
     try {
      const request=json(CONTROL);
      request.catch(()=>{});
      await send({...frameContext,kind:'observe',baseManifestSha256:base,origin:observer.origin,cookie:observer.cookie});
      const retire=await request;
      if(!sameJob(retire,'retire-observer')||!exact(retire,baseKeys)||retire.baseManifestSha256!==base)throw invalid();
     } finally {
      await observer.retire();
     }
     signal.throwIfAborted();
     await stage.revalidate();
     await send({...frameContext,kind:'observer-retired',baseManifestSha256:base});
     const returned=await json(METADATA);
     if(!sameJob(returned,'settled')||returned.baseManifestSha256!==base||
        !sameSource(returned.source,stage.source))throw invalid();
     const observationBase={source:stage.source,manifestSha256:base};
     const keys=[...baseKeys,'source','status'];
     if(returned.status==='absent'&&exact(returned,keys)){
      pipe.seal();
      return {observation:{...observationBase,status:'absent',resources:[]}};
     }
     if(returned.status!=='complete'||returned.settlementVersion!==1||
        !exact(returned,[...keys,'settlementVersion','plan','captures']))throw invalid();
     const captures=[];
     for(const {bytes,...row} of settledCaptures(returned,base,stage.source)){
      const pixels=await pipe.read(RESOURCE,bytes);
      ownedBytes.push(pixels);
      captures.push({...row,source:stage.source,manifestSha256:base,pixels});
     }
     pipe.seal();
     encoded=await encode(returned.plan,captures,()=>!signal.aborted);
     if(!encoded||signal.aborted)throw invalid();
     return {plan:encoded.plan,observation:encoded.observation};
    });
   },
  }});
  if(!base||result?.shadow?.baseManifestSha256!==base||result.receipt?.manifestSha256!==result.shadow.manifestSha256)
   throw invalid();
  await send({...frameContext,kind:'final',receipt:result.receipt,shadow:result.shadow});
 }finally{
  try{encoded?.close();}finally{
   for(const bytes of ownedBytes)bytes.fill(0);
   pipe.close();
  }
 }
}
