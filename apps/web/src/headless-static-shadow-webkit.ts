// SPDX-License-Identifier: AGPL-3.0-or-later
import {captureOwnedExportShadow,type ShadowCapturePlan} from './headless-static-shadow';

const sha=/^[a-f0-9]{64}$/;
const uuid=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const chunkSize=49152;
const mib=1024*1024;
type Capture=NonNullable<Awaited<ReturnType<typeof captureOwnedExportShadow>>>;
type Input=Readonly<{generation:string;plan:ShadowCapturePlan;browserLimit:number}>;
type Source=ShadowCapturePlan['depth']['source'];

const sameSource=(expected:Source,actual:Source)=>expected.publicationId===actual.publicationId&&
  expected.revisionSha256===actual.revisionSha256&&expected.indexSha256===actual.indexSha256&&expected.bodySha256===actual.bodySha256;

export async function readOwnerManifest(path:string,limit:number,signal:AbortSignal) {
  if(path!=='static-export-manifest.json'||!Number.isSafeInteger(limit)||limit<1||limit>2*mib)
    throw Error('STATIC_SHADOW_WK_MEMBER');
  const response=await fetch('/static-export-manifest.json',{credentials:'same-origin',cache:'no-store',redirect:'error',signal});
  const length=Number(response.headers.get('content-length'));
  if(!response.ok||!response.body||!Number.isSafeInteger(length)||length<1||length>limit){
    await response.body?.cancel();
    throw Error('STATIC_SHADOW_WK_MEMBER');
  }
  const body=new Uint8Array(length),reader=response.body.getReader();
  let offset=0;
  try{
    for(;;){
      signal.throwIfAborted();
      const {done,value}=await reader.read();
      if(done)break;
      if(value.length>body.length-offset)throw Error('STATIC_SHADOW_WK_MEMBER');
      body.set(value,offset);
      offset+=value.length;
    }
    if(offset!==body.length||signal.aborted)throw Error('STATIC_SHADOW_WK_MEMBER');
    return body;
  }catch(error){
    await reader.cancel().catch(()=>{});
    throw error;
  }finally{reader.releaseLock();}
}

type Job={
  generation:string;retiring:boolean;ack?:Promise<{status:'retired';generation:string}>;
  abort:AbortController;work:Promise<unknown>;expiry:number;current():boolean;reservedBytes():number;
  capture?:Capture;ready:boolean;offset:number;
};

// This module belongs to one fresh nonpersistent, authenticated document.
// Keeping the generation after retirement prevents reopening it by replay.
let active:Job|undefined;

function exactJob(generation:string){
  if(!active||active.generation!==generation)throw Error('STATIC_SHADOW_WK_GENERATION');
  return active;
}

function retire(job:Job){
  if(job.ack)return job.ack;
  job.retiring=true;
  clearTimeout(job.expiry);
  job.abort.abort();
  job.ack=(async()=>{
    try{await job.work;}
    finally{
      job.ready=false;
      const capture=job.capture;
      job.capture=undefined;
      capture?.close();
    }
    if(job.reservedBytes()!==0)throw Error('STATIC_SHADOW_WK_RELEASE_UNCONFIRMED');
    return {status:'retired' as const,generation:job.generation};
  })();
  return job.ack;
}

export async function startOwnedStaticShadowWebKitCapture(input:Input) {
  if(active||!globalThis.isSecureContext||!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(location.origin)||
    location.pathname!=='/'||location.search||location.hash)throw Error('STATIC_SHADOW_WK_OWNER');
  const {generation,plan,browserLimit}=structuredClone(input);
  const source=plan?.depth?.source;
  const {width,height}=plan?.depth?.limits??{};
  const bytes=width===undefined||height===undefined?0:4*width*height;
  if(!uuid.test(generation)||!source?.publicationId||
    ![source.revisionSha256,source.indexSha256,source.bodySha256,plan.baseManifestSha256].every(value=>sha.test(value))||
    !Number.isSafeInteger(width)||!width||width<1||!Number.isSafeInteger(height)||!height||height<1||bytes>25*mib||
    !Number.isSafeInteger(browserLimit)||browserLimit<bytes||browserLimit>256*mib||
    (plan.depth.quality!=='detailed'&&plan.depth.quality!=='compact')||!plan.depth.spot?.key)
    throw Error('STATIC_SHADOW_WK_INPUT');
  const origin=location.origin;
  const abort=new AbortController();
  let reserved=0;
  const current=()=>active===job&&!job.retiring&&!abort.signal.aborted&&location.origin===origin&&
    location.pathname==='/'&&!location.search&&!location.hash;
  const job:Job={generation,retiring:false,abort,work:Promise.resolve(),expiry:0,ready:false,offset:0,
    current,reservedBytes:()=>reserved};
  active=job;
  const reserve=(count:number)=>{
    if(!current()||!Number.isSafeInteger(count)||count<1||count>browserLimit-reserved)return;
    reserved+=count;
    let released=false;
    return ()=>{if(!released){released=true;reserved-=count;}};
  };
  job.expiry=window.setTimeout(()=>{void retire(job).catch(()=>{});},65000);
  const work=Promise.resolve().then(async()=>{
    try{
      job.capture=await captureOwnedExportShadow(plan,{signal:abort.signal,current,reserve,read:readOwnerManifest});
    }catch(error){
      if(!abort.signal.aborted||!(error instanceof DOMException)||error.name!=='AbortError')throw error;
    }
    if(!current())return;
    const capture=job.capture;
    const manifestSha256=plan.baseManifestSha256;
    if(!capture)return {status:'absent' as const,generation,source,manifestSha256};
    const {pixels}=capture;
    if(!sameSource(source,capture.source)||capture.manifestSha256!==manifestSha256||
      capture.light!==plan.depth.spot.key||capture.quality!==plan.depth.quality||
      capture.width!==width||capture.height!==height||!(pixels instanceof Uint8Array)||
      !(pixels.buffer instanceof ArrayBuffer)||pixels.byteLength!==bytes)throw Error('STATIC_SHADOW_WK_CAPTURE');
    const release=reserve(bytes);
    if(!release)throw Error('STATIC_SHADOW_WK_BUDGET');
    let sha256:string;
    try{
      const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',pixels as Uint8Array<ArrayBuffer>));
      sha256=Array.from(digest,value=>value.toString(16).padStart(2,'0')).join('');
    }finally{release();}
    if(!current())return;
    job.ready=true;
    return {status:'captured' as const,generation,source,manifestSha256,light:capture.light,quality:capture.quality,width,height,bytes,sha256};
  });
  job.work=work;
  try{
    const result=await work;
    if(!result||!current())throw Error('STATIC_SHADOW_WK_RETIRED');
    return result;
  }catch(error){
    if(!job.retiring)void retire(job).catch(()=>{});
    throw error;
  }
}

export function readOwnedStaticShadowWebKitChunk(generation:string,offset:number) {
  const job=exactJob(generation), pixels=job.capture?.pixels;
  if(!job.current()||!job.ready||!pixels||offset!==job.offset||offset>=pixels.byteLength)
    throw Error('STATIC_SHADOW_WK_CHUNK');
  const chunk=pixels.subarray(offset,Math.min(offset+chunkSize,pixels.byteLength));
  const modern=(chunk as Uint8Array & {toBase64?:()=>string}).toBase64;
  let base64='';
  if(typeof modern==='function')base64=modern.call(chunk);
  else{
    // Each nonfinal slice is divisible by three, so padding occurs only once.
    for(let i=0;i<chunk.byteLength;i+=12288)
      base64+=btoa(String.fromCharCode(...chunk.subarray(i,i+12288)));
  }
  job.offset+=chunk.byteLength;
  return {generation,offset,bytes:chunk.byteLength,base64};
}

export function closeOwnedStaticShadowWebKitCapture(generation:string){
  return retire(exactJob(generation));
}
