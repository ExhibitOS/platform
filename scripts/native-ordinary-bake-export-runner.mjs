// SPDX-License-Identifier: AGPL-3.0-or-later
import {isAbsolute} from 'node:path';
import {parseStaticJson} from '../apps/web/src/static-json.mjs';
import {exportNativeOrdinaryShadowStage} from './export-static-publication.mjs';
import {openNativeOrdinaryBakePipe} from './native-ordinary-bake-pipe.mjs';
import {observeOwnedOrdinaryShadowStage} from './native-ordinary-shadow-capture.mjs';

const invalid=()=>Error('NATIVE_ORDINARY_BAKE_WORKER');
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(s);
const sha=s=>typeof s==='string'&&/^[a-f0-9]{64}$/.test(s);
const uint64=s=>typeof s==='string'&&/^(?:0|[1-9][0-9]{0,19})$/.test(s)&&BigInt(s)<=18446744073709551615n;
const exact=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const ids=['jobId','runtimeGeneration','workspaceId','tenantId','principalId','publicationId','reservationId'];
const hashes=['revisionSha256','runtimeManifestSha256','rendererSha256'];
const startupKeys=['version','kind',...ids,...hashes,'origin','rootIdentity','planner'];
const stageKeys=['version','kind','jobId','manifestSha256'];

function parse(bytes,limit){
 try{return parseStaticJson(bytes,limit);}
 finally{bytes.fill(0);}
}

/** Invoked solely on the original owned pipe and held cwd, using immutable
 * installed producer roles. The parent owns saved-head/API authority. */
export async function runNativeOrdinaryBakeExport({origin,publicationId,runtimeRoot,output,
 input=process.stdin,stdout=process.stdout,overallSignal=AbortSignal.timeout(720000)}){
 const url=new URL(origin);
 if(url.origin!==origin||url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||!uuid(publicationId)||
    typeof runtimeRoot!=='string'||!isAbsolute(runtimeRoot)||output!=='.')throw invalid();
 const timeout=new AbortController();
 const channel=openNativeOrdinaryBakePipe(input,stdout,AbortSignal.any([overallSignal,timeout.signal]));
 const {signal}=channel;
 const bounded=async(ms,work)=>{
  const timer=setTimeout(()=>timeout.abort(invalid()),ms);
  timer.unref();
  try{return await work();}finally{clearTimeout(timer);}
 };
 try{
  const owner=await bounded(5000,async()=>parse(await channel.startup(),4096));
  if(!exact(owner,startupKeys)||owner.version!==1||owner.kind!=='start'||!ids.every(key=>uuid(owner[key]))||
     !hashes.every(key=>sha(owner[key]))||owner.origin!==origin||owner.publicationId!==publicationId||
     !exact(owner.rootIdentity,['device','inode'])||!uint64(owner.rootIdentity.device)||!uint64(owner.rootIdentity.inode)||
     !exact(owner.planner,['bytes','sha256','sharedStageBytes','sharedStageSha256']))throw invalid();
  let base;
  const result=await exportNativeOrdinaryShadowStage({origin,publicationId,runtimeRoot,output,signal,shadow:{
   rootIdentity:owner.rootIdentity,revisionSha256:owner.revisionSha256,current:()=>!signal.aborted,
   observe:async(stage,stageSignal,receipt)=>{
    if(base||stageSignal!==signal)throw invalid();
    base={manifestSha256:stage.manifestSha256,source:stage.source};
    return bounded(120000,()=>observeOwnedOrdinaryShadowStage({stage,receipt,owner,channel,signal}));
   },
  }});
  const {receipt,shadow}=result;
  if(!base||shadow?.status!=='complete'||shadow.baseManifestSha256!==base.manifestSha256||
     shadow.manifestSha256!==receipt?.manifestSha256||!sha(receipt.manifestSha256)||shadow.manifestSha256===base.manifestSha256||
     receipt.output!=='.'||receipt.publicationId!==publicationId||receipt.revisionSha256!==owner.revisionSha256||
     receipt.indexSha256!==base.source.indexSha256)throw invalid();
  const identity={version:1,jobId:owner.jobId,manifestSha256:receipt.manifestSha256};
  const matches=(value,kind)=>value?.kind===kind&&Object.entries(identity).every(([key,expected])=>value[key]===expected);
  const ack=await bounded(30000,async()=>parse(await channel.exchange({...identity,kind:'staged'},1024),1024));
  if(!exact(ack,stageKeys)||!matches(ack,'verified-staging'))throw invalid();
  const final=await bounded(30000,async()=>parse(await channel.exchange({...identity,kind:'awaiting-authority'},1024),1024));
  if(!exact(final,[...stageKeys,'runtimeGeneration','reservationId','indexSha256','bodySha256','settlement'])||
     !matches(final,'authority-settled')||final.runtimeGeneration!==owner.runtimeGeneration||final.reservationId!==owner.reservationId||
     final.indexSha256!==base.source.indexSha256||final.bodySha256!==base.source.bodySha256||final.settlement!=='complete')throw invalid();
  channel.idle();
  await channel.send({...identity,kind:'ready'},1024);
  channel.idle();
 }finally{channel.close();}
}
