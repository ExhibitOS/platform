// SPDX-License-Identifier: AGPL-3.0-or-later
import {ordinaryBaseShadowPlanSource} from './local-static-publication-source.mjs';
import {loadVerifiedHeldShadowPublication} from '../apps/web/src/static-publication-source.ts';
import {openPrivateStaticShadowCompanions} from '../apps/web/src/viewer/private-static-shadow-companions.ts';
import {planOwnedOrdinaryStaticShadows} from '../apps/web/src/viewer/ordinary-static-shadow-plan.ts';

const maxPlanBytes=2*1024*1024;
const member=/^\/(?:static-publication-index\.json|data\/[a-f0-9]{64}\.(?:json|bin))$/;

/** For the existing private Worker owner, before granting mounted capture.
 * No externally supplied plan or publication object enters the computation. */
export async function planVerifiedOrdinaryBaseShadowStage(stage,owner){
 const base=ordinaryBaseShadowPlanSource(stage);
 const signal=owner.signal;
 let active=true;
 const current=()=>{
  if(active&&(signal.aborted||!base.current()||owner.current()!==true))active=false;
  return active;
 };
 const check=()=>{
  if(!current())throw Error('STATIC_SHADOW_STAGE_OWNER');
 };
 const readMember=async(path,init)=>{
  const requestSignal=init?.signal;
  check();
  requestSignal?.throwIfAborted();
  if(typeof path!=='string'||!member.test(path)||init?.method!==undefined&&init.method!=='GET')
   throw Error('STATIC_SHADOW_STAGE_MEMBER');
  const bytes=await base.read(path.slice(1));
  requestSignal?.throwIfAborted();
  check();
  return new Response(new Uint8Array(bytes));
 };
 const readManifest=async(path,limit,requestSignal)=>{
  check();
  requestSignal.throwIfAborted();
  if(path!=='static-export-manifest.json'||!Number.isSafeInteger(limit)||limit<1||limit>2*1024*1024)
   throw Error('STATIC_SHADOW_STAGE_MEMBER');
  const bytes=await base.readManifest();
  requestSignal.throwIfAborted();
  check();
  if(bytes.length>limit)throw Error('STATIC_SHADOW_STAGE_MEMBER');
  return bytes;
 };
 try{
  check();
  await base.checkRoot();
  check();
  const publication=await loadVerifiedHeldShadowPublication(readMember,{source:base.source,current});
  const requireAbsent=async()=>{
   const state=await openPrivateStaticShadowCompanions(publication,base.source,base.manifestSha256,
    {signal,current,read:readManifest});
   if(state?.status!=='absent'||!state.current()||!current())throw Error('STATIC_SHADOW_STAGE_OWNER');
  };
  await requireAbsent();
  let reason;
  const plan=await planOwnedOrdinaryStaticShadows(publication,base.source,base.manifestSha256,
   {signal,current,declined:value=>{reason=value;}});
  check();
  await base.revalidate();
  await requireAbsent();
  if(!plan)return {status:'absent',...(reason?{reason}:{})};
  // Match the existing installed planner's full, bounded JSON projection.
  const planJson=JSON.stringify(plan);
  if(new TextEncoder().encode(planJson).byteLength>maxPlanBytes)throw Error('STATIC_SHADOW_STAGE_PLAN_LIMIT');
  check();
  return {status:'planned',planJson};
 }finally{active=false;}
}
