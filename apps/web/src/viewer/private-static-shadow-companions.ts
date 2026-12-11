// SPDX-License-Identifier: AGPL-3.0-or-later
import {freezeCanonical,STATIC_SPOT_PROJECTION_MATH} from '@exhibitos/studio-contract';
import type {PublicPublication} from '../publication-client';
import {parseStaticJson} from '../static-json.mjs';
import {verifiedStaticShadowPublication} from '../static-publication-source';

type Source=Parameters<typeof verifiedStaticShadowPublication>[2];
type ManifestRow=Readonly<{path:string;sha256:string;bytes:number}>;
type Owner=Readonly<{
  signal:AbortSignal;
  current:()=>boolean;
  read:(path:string,maxBytes:number,signal:AbortSignal)=>Promise<Uint8Array>;
}>;
const sha=/^[a-f0-9]{64}$/;
const namespace='local-static-shadow';
const manifestLimit=2*1024*1024;
const entryLimit=25*1024*1024;
const totalLimit=512*1024*1024;
const hash=async(bytes:Uint8Array)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new Uint8Array(bytes))),
  byte=>byte.toString(16).padStart(2,'0')).join('');
const record=(value:unknown):value is Record<string,unknown>=>!!value&&typeof value==='object'&&!Array.isArray(value);
const keys=(value:unknown,expected:string):value is Record<string,unknown>=>record(value)&&
  Object.keys(value).sort().join(',')===expected;
const validBytes=(value:unknown):value is number=>typeof value==='number'&&
  Number.isSafeInteger(value)&&value>=0&&value<=entryLimit;
const validPath=(path:unknown):path is string=>typeof path==='string'&&path.length<=240&&
  /^(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(path)&&
  path.split('/').every(part=>!part.endsWith('.'));
const sameSource=(value:unknown,source:Source)=>keys(value,'bodySha256,indexSha256,publicationId,revisionSha256')&&
  value.publicationId===source.publicationId&&value.revisionSha256===source.revisionSha256&&
  value.indexSha256===source.indexSha256&&value.bodySha256===source.bodySha256;

/** Stage-owned read only. This attests companion bytes, never geometric
 * coverage or permission to suspend the ordinary live shadow controller. */
export async function openPrivateStaticShadowCompanions(
  publication:PublicPublication,source:Source,manifestSha256:string,owner:Owner,
) {
  const proof=verifiedStaticShadowPublication(publication,publication.exhibition,source);
  const check=publication.local?.check;
  if(!proof||!check||!sha.test(manifestSha256)||owner.signal.aborted||!owner.current())return;
  let contentCurrent:Awaited<ReturnType<typeof proof.pinContent>>;
  try{contentCurrent=await proof.pinContent();}catch{return;}
  const current=()=>!owner.signal.aborted&&owner.current()&&contentCurrent?.()===true;
  if(!current())return;
  const read=async(path:string,limit:number,digest:string,length?:number)=>{
    if(!current())throw Error('STATIC_SHADOW_SOURCE_CHANGED');
    await check();
    if(!current())throw Error('STATIC_SHADOW_SOURCE_CHANGED');
    const bytes=await owner.read(path,limit,owner.signal);
    if(!current()||!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>limit||
      length!==undefined&&bytes.length!==length||await hash(bytes)!==digest)throw Error('STATIC_SHADOW_MEMBER');
    await check();
    if(!current())throw Error('STATIC_SHADOW_SOURCE_CHANGED');
    return bytes;
  };
  try{
    const manifest=parseStaticJson(await read('static-export-manifest.json',manifestLimit,manifestSha256),manifestLimit);
    if(!record(manifest)||manifest.format!=='exhibitos-static-publication-v1'||manifest.publicationId!==source.publicationId||
      manifest.revisionSha256!==source.revisionSha256||manifest.indexSha256!==source.indexSha256||
      !Array.isArray(manifest.files)||manifest.files.length>20000)return;
    const files=new Map<string,ManifestRow>(), companions:ManifestRow[]=[];
    let total=0;
    for(const row of manifest.files){
      if(!record(row))return;
      const path=row.path;
      if(!validPath(path)||path==='static-export-manifest.json'||files.has(path)||
        !validBytes(row.bytes)||typeof row.sha256!=='string'||!sha.test(row.sha256))return;
      total+=row.bytes;
      if(total>totalLimit)return;
      const entry={path,bytes:row.bytes,sha256:row.sha256};
      files.set(path,entry);
      if(path.split('/',1)[0]?.toLowerCase()!==namespace){
        if(companions.length)return;
        continue;
      }
      if(!keys(row,'bytes,path,sha256')||!entry.bytes||
        path!==namespace+'/'+entry.sha256+(companions.length?'.bin':'.json'))return;
      companions.push(entry);
    }
    if(files.get('static-publication-index.json')?.sha256!==source.indexSha256||
      files.get('data/'+source.bodySha256+'.json')?.sha256!==source.bodySha256)return;
    const [descriptor,...members]=companions;
    const binding={source:Object.freeze({...source}),manifestSha256,current};
    if(!descriptor)return current()?{status:'absent' as const,...binding}:undefined;
    if(descriptor.bytes>manifestLimit||!members.length||
      members.some((row,i)=>i>0&&row.sha256<=members[i-1]!.sha256))return;
    const descriptorBytes=await read(descriptor.path,descriptor.bytes,descriptor.sha256,descriptor.bytes);
    const candidate=parseStaticJson(descriptorBytes,manifestLimit);
    const unmarked=keys(candidate,'inventorySha256,projectionPolicySha256,source,variants,version');
    const marked=keys(candidate,'inventorySha256,projectionMath,projectionPolicySha256,source,variants,version')&&
      candidate.projectionMath===STATIC_SPOT_PROJECTION_MATH;
    if((!unmarked&&!marked)||
      candidate.version!==1||!sameSource(candidate.source,source)||
      typeof candidate.inventorySha256!=='string'||!sha.test(candidate.inventorySha256)||
      typeof candidate.projectionPolicySha256!=='string'||!sha.test(candidate.projectionPolicySha256)||
      !Array.isArray(candidate.variants)||candidate.variants.length!==2||
      freezeCanonical(candidate)!==new TextDecoder().decode(descriptorBytes))return;
    const resources=new Map(members.map(row=>[row.sha256,row]));
    const qualities=new Set<string>(), used=new Set<string>();
    for(const variant of candidate.variants){
      if(!keys(variant,'coverage,projections,quality')||
        (variant.quality!=='detailed'&&variant.quality!=='compact')||qualities.has(variant.quality)||
        !Array.isArray(variant.projections)||!variant.projections.length||!Array.isArray(variant.coverage))return;
      qualities.add(variant.quality);
      for(const projection of variant.projections){
        const resource=projection?.resource;
        if(!keys(resource,'bytes,sha256')||typeof resource.sha256!=='string'||!resources.has(resource.sha256)||
          resources.get(resource.sha256)!.bytes!==resource.bytes)return;
        used.add(resource.sha256);
      }
    }
    if(used.size!==resources.size||!current())return;
    return {status:'complete' as const,descriptorSha256:descriptor.sha256,...binding,
      candidate:candidate as Record<string,unknown>&{projectionMath?:typeof STATIC_SPOT_PROJECTION_MATH},
      resources:members.map(({sha256,bytes})=>({sha256,bytes})),
      async readResource(digest:string){
        const row=resources.get(digest);
        if(!row)throw Error('STATIC_SHADOW_RESOURCE');
        return read(row.path,row.bytes,row.sha256,row.bytes);
      }};
  }catch{
    // An unavailable optional bake leaves the existing ordinary route intact.
    return;
  }
}

type PrivateShadowReceipt=NonNullable<Awaited<ReturnType<typeof openPrivateStaticShadowCompanions>>>;
const privateReceipts=new WeakMap<PublicPublication,PrivateShadowReceipt>();
const nativeShadowSource='/__exhibitos/local-static-shadow/v1';

export function privateStaticShadowCompanions(publication:PublicPublication|undefined,scene:PublicPublication['exhibition']){
  if(!publication||publication.exhibition!==scene)return;
  const receipt=privateReceipts.get(publication);
  if(receipt?.status==='complete'&&receipt.current())return receipt;
}

/** Native's existing authorized, ordinary loopback opener supplies the
 * committed receipt pin out of band. No manifest or namespace discovery is
 * attempted on public hosts, and a missing private response leaves live view. */
export async function attachNativeStaticShadowCompanions(publication:PublicPublication,source:Source,signal:AbortSignal,ownerCurrent:()=>boolean){
  const origin=globalThis.location?.origin;
  const proof=verifiedStaticShadowPublication(publication,publication.exhibition,source);
  if(!proof||!origin||!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(origin))return;
  const current=()=>!signal.aborted&&ownerCurrent()&&proof.current()&&globalThis.location?.origin===origin;
  const read=async(path:string,maxBytes:number,ownerSignal:AbortSignal)=>{
    const control=path===nativeShadowSource;
    const signal=AbortSignal.any([ownerSignal,AbortSignal.timeout(path.endsWith('.bin')?30000:5000)]);
    if(!current())throw Error('STATIC_SHADOW_SOURCE_CHANGED');
    const response=await fetch(control?path:'/'+path,{cache:'no-store',credentials:'same-origin',redirect:'error',signal});
    if(!response.ok||!response.body||response.url!==origin+(control?path:'/'+path)){
      await response.body?.cancel();
      throw Error('STATIC_SHADOW_PRIVATE_SOURCE');
    }
    const reader=response.body.getReader(),chunks:Uint8Array[]=[];
    let length=0;
    try{
      for(;;){
        const {done,value}=await reader.read();
        if(!current()||signal.aborted)throw Error('STATIC_SHADOW_SOURCE_CHANGED');
        if(done)break;
        length+=value.length;
        if(length>maxBytes)throw Error('STATIC_SHADOW_MEMBER');
        chunks.push(value);
      }
    }catch(error){await reader.cancel();throw error;}
    finally{reader.releaseLock();}
    const data=new Uint8Array(length);
    let offset=0;
    for(const chunk of chunks){data.set(chunk,offset);offset+=chunk.length;}
    return data;
  };
  try{
    const control=parseStaticJson(await read(nativeShadowSource,4096,signal),4096);
    if(!keys(control,'manifestSha256,source,version')||control.version!==1||
      typeof control.manifestSha256!=='string'||!sameSource(control.source,source))return;
    const value=await openPrivateStaticShadowCompanions(publication,source,control.manifestSha256,
      {signal,current,read});
    if(value?.status==='complete'&&value.current())privateReceipts.set(publication,value);
  }catch{
    // The normal Viewer and its live shadow policy are still available.
  }
}
