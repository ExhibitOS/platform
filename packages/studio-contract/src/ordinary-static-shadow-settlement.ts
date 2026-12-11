// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  STATIC_SHADOW_BAKE_VERSION, bindStaticShadowBake, staticShadowInventorySha256,
  type StaticShadowBakeCandidate, type StaticShadowSource,
} from './static-shadow-bake.js';
import {staticSpotSamplingPolicySha256,staticSpotSamplingProjectionRecipe,type StaticSpotSamplingRow} from './static-shadow-sampling-policy.js';
import type {OrdinaryShadowObservation,OrdinaryShadowPlan} from './ordinary-static-shadow-producer.js';

type Pin = Pick<OrdinaryShadowPlan,'inventory'|'projectionPolicySha256'> & Readonly<{
  baseManifestSha256:string;
  inventorySha256:string;
  sampling:readonly StaticSpotSamplingRow[];
}>;
type Captured = Readonly<{
  source:StaticShadowSource;manifestSha256:string;quality:StaticSpotSamplingRow['quality'];light:string;
  width:number;height:number;sha256:string;pixels:Uint8Array;
}>;
const key=(quality:string,light:string)=>JSON.stringify([quality,light]);
const hex=/^[a-f0-9]{64}$/;
const maximumBytes=25*1024*1024;
const maximumTotal=100*1024*1024;
const maximumResources=64;
const sameSource=(a:StaticShadowSource,b:StaticShadowSource)=>
  a.publicationId===b.publicationId&&a.revisionSha256===b.revisionSha256&&
  a.indexSha256===b.indexSha256&&a.bodySha256===b.bodySha256;
const digest=async(data:Uint8Array<ArrayBuffer>)=>Array.from(
  new Uint8Array(await crypto.subtle.digest('SHA-256',data)),byte=>byte.toString(16).padStart(2,'0')).join('');

/** Join retired same-job mounted rasters to the independently issued plan.
 * A missing/malformed/foreign capture cannot be reported as ordinary absence.
 * The caller retains and explicitly closes its returned transport bytes. */
export async function encodeOrdinaryStaticShadowSettlement(
  independent:Pin, captures:readonly Captured[], current:()=>boolean,
):Promise<{plan:OrdinaryShadowPlan;observation:OrdinaryShadowObservation;close:()=>void}|undefined>{
  if(!current()||!hex.test(independent.baseManifestSha256)||!captures.length||captures.length>maximumResources)return;
  const {inventory,inventorySha256,projectionPolicySha256,baseManifestSha256,sampling}=structuredClone(independent);
  const recipe=staticSpotSamplingProjectionRecipe(sampling);
  if(!recipe)return;
  const marker=recipe.projectionMath===undefined?{}:{projectionMath:recipe.projectionMath};
  const reservations=new Map<string,StaticSpotSamplingRow>();
  for(const row of sampling){
    const id=key(row.quality,row.light);
    if(reservations.has(id))return;
    reservations.set(id,row);
  }
  if(reservations.size!==captures.length)return;
  const scoped=new Map<string,{capture:Captured;data:Uint8Array<ArrayBuffer>}>();
  let bytes=0,transferred=false;
  const close=()=>{for(const {data} of scoped.values())data.fill(0);};
  try{
    for(const capture of captures){
      const id=key(capture.quality,capture.light), row=reservations.get(id);
      if(!current()||!row||scoped.has(id)||!sameSource(capture.source,inventory.source)||
         capture.manifestSha256!==baseManifestSha256||!hex.test(capture.sha256)||
         capture.width!==row.width||capture.height!==row.height||!(capture.pixels instanceof Uint8Array)||
         !(capture.pixels.buffer instanceof ArrayBuffer)||capture.pixels.byteLength!==4*row.width*row.height||
         !capture.pixels.byteLength||capture.pixels.byteLength>maximumBytes)return;
      bytes+=capture.pixels.byteLength;
      if(bytes>maximumTotal)return;
      scoped.set(id,{capture:{...capture,source:{...capture.source}},data:new Uint8Array(capture.pixels)});
    }
    if(await staticShadowInventorySha256(inventory)!==inventorySha256||
       await staticSpotSamplingPolicySha256(inventory,sampling)!==projectionPolicySha256||!current())return;
    const resources=new Map<string,Uint8Array<ArrayBuffer>>();
    const verified=new Map<string,{sha256:string;bytes:number}>();
    for(const [id,{capture,data}] of scoped){
      if(await digest(data)!==capture.sha256||!current())return;
      if(!resources.has(capture.sha256))resources.set(capture.sha256,data);
      verified.set(id,{sha256:capture.sha256,bytes:data.byteLength});
    }
    const variants:StaticShadowBakeCandidate['variants'][number][]=[];
    for(const variant of inventory.variants){
      const projections=[];
      for(const projection of variant.projections){
        const id=key(variant.quality,projection.light), resource=verified.get(id);
        if(!resource||reservations.get(id)?.projection!==projection.key)return;
        projections.push({...projection,resource});
      }
      const coverage=variant.coverage.flatMap(edge=>edge.status==='covered'
        ? [{light:edge.light,receiver:edge.receiver,proofSha256:edge.proofSha256,projections:edge.projections}]:[]);
      variants.push({quality:variant.quality,projections,coverage});
    }
    const candidate:StaticShadowBakeCandidate={version:STATIC_SHADOW_BAKE_VERSION,source:inventory.source,
      inventorySha256,projectionPolicySha256,...marker,variants};
    const plan:OrdinaryShadowPlan={inventory,projectionPolicySha256,...marker,maxResources:maximumResources,
      maxResourceBytes:maximumBytes,maxResourceTotalBytes:maximumTotal};
    const members=[...resources.keys()].sort().map(sha256=>({sha256,data:resources.get(sha256)!}));
    const joined=await bindStaticShadowBake(inventory,projectionPolicySha256,candidate,
      members.map(({sha256,data})=>({sha256,bytes:data.byteLength})),recipe.projectionMath);
    if(!current()||joined.status!=='complete')return;
    const observation:OrdinaryShadowObservation={source:inventory.source,manifestSha256:baseManifestSha256,
      status:'complete',candidate,resources:members};
    transferred=true;
    return {plan,observation,close};
  }finally{if(!transferred)close();}
}
