// SPDX-License-Identifier: AGPL-3.0-or-later
import type {StaticShadowSource} from '@exhibitos/studio-contract';
import {loadOwnedStaticShadowCapturePublication} from './static-publication-source';
import {readOwnerManifest} from './headless-static-shadow-webkit';
import {planOwnedOrdinaryStaticShadows,type OrdinaryStaticShadowPlanDecline} from './viewer/ordinary-static-shadow-plan';
import {openPrivateStaticShadowCompanions} from './viewer/private-static-shadow-companions';
import {ownedStaticShadowStageFetch} from './viewer/static-shadow-stage-fetch';

type Input=Readonly<{generation:string;source:StaticShadowSource;manifestSha256:string}>;
type Job={
  generation:string;abort:AbortController;work:Promise<unknown>;expiry:number;offset:number;
  current:()=>boolean;bytes?:Uint8Array;ack?:Promise<{status:'retired';generation:string}>;
};

const uuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const sha=/^[a-f0-9]{64}$/;
const closed=(value:object|undefined,keys:string)=>!!value&&Object.keys(value).sort().join(',')===keys;
const maxBytes=2*1024*1024;
const chunkSize=49152;
let active:Job|undefined;

function owned(generation:string){
  if(!active||active.generation!==generation)throw Error('STATIC_SHADOW_WK_PLAN_GENERATION');
  return active;
}

function retire(job:Job){
  if(job.ack)return job.ack;
  job.abort.abort();
  clearTimeout(job.expiry);
  job.ack=(async()=>{
    try{await job.work;}
    catch(error){if(!(error instanceof DOMException)||error.name!=='AbortError')throw error;}
    finally{job.bytes?.fill(0);job.bytes=undefined;}
    return {status:'retired' as const,generation:job.generation};
  })();
  return job.ack;
}

/** A separate fresh owner document calculates the independent plan before
 * it can be used in any mounted depth view. */
export async function startOwnedStaticShadowWebKitPlan(input:Input){
  if(active||!globalThis.isSecureContext||!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(location.origin)||
     location.pathname!=='/'||location.search||location.hash)throw Error('STATIC_SHADOW_WK_PLAN_OWNER');
  const pins=structuredClone(input);
  if(!closed(pins,'generation,manifestSha256,source')||!uuid.test(pins.generation)||
     !closed(pins.source,'bodySha256,indexSha256,publicationId,revisionSha256')||
     !uuid.test(pins.source.publicationId)||
     ![pins.source.bodySha256,pins.source.indexSha256,pins.source.revisionSha256,pins.manifestSha256].every(value=>sha.test(value)))
    throw Error('STATIC_SHADOW_WK_PLAN_INPUT');
  const {generation,source,manifestSha256}=pins, origin=location.origin;
  const abort=new AbortController(), signal=abort.signal;
  const current=()=>active===job&&!signal.aborted&&location.origin===origin&&location.pathname==='/'&&
    !location.search&&!location.hash;
  const job:Job={generation,abort,current,work:Promise.resolve(),expiry:0,offset:0};
  active=job;
  job.expiry=window.setTimeout(()=>{void retire(job).catch(()=>{});},65000);
  const work=Promise.resolve().then(async()=>{
    const publication=await loadOwnedStaticShadowCapturePublication(ownedStaticShadowStageFetch(signal,current));
    const check=()=>openPrivateStaticShadowCompanions(publication,source,manifestSha256,
      {signal,current,read:readOwnerManifest});
    if((await check())?.status!=='absent'||!current())throw Error('STATIC_SHADOW_WK_PLAN_SOURCE');
    let reason:OrdinaryStaticShadowPlanDecline|undefined;
    const plan=await planOwnedOrdinaryStaticShadows(publication,source,manifestSha256,
      {current,signal,declined:value=>{reason=value;}});
    if((await check())?.status!=='absent'||!current())throw Error('STATIC_SHADOW_WK_PLAN_SOURCE');
    const identity={generation,source,manifestSha256};
    if(!plan)return {status:'absent' as const,...identity,...(reason?{reason}:{})};
    const bytes=new TextEncoder().encode(JSON.stringify(plan));
    job.bytes=bytes;
    if(!bytes.length||bytes.length>maxBytes)throw Error('STATIC_SHADOW_WK_PLAN_LIMIT');
    const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
    if(!current())throw Error('STATIC_SHADOW_WK_PLAN_RETIRED');
    const sha256=Array.from(hash,value=>value.toString(16).padStart(2,'0')).join('');
    return {status:'planned' as const,...identity,bytes:bytes.length,sha256};
  });
  job.work=work;
  try{return await work;}
  catch(error){if(!signal.aborted)void retire(job).catch(()=>{});throw error;}
}

export function readOwnedStaticShadowWebKitPlanChunk(generation:string,offset:number){
  const job=owned(generation), bytes=job.bytes;
  if(!job.current()||!bytes||offset!==job.offset||offset>=bytes.length)throw Error('STATIC_SHADOW_WK_PLAN_CHUNK');
  const chunk=bytes.subarray(offset,Math.min(offset+chunkSize,bytes.length));
  let base64='';
  for(let i=0;i<chunk.length;i+=12288)base64+=btoa(String.fromCharCode(...chunk.subarray(i,i+12288)));
  job.offset+=chunk.length;
  return {generation,offset,bytes:chunk.length,base64};
}

export function closeOwnedStaticShadowWebKitPlan(generation:string){
  return retire(owned(generation));
}
