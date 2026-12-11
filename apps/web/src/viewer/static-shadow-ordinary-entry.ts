// SPDX-License-Identifier: AGPL-3.0-or-later
import {bindStaticShadowBake,freezeCanonical,type StaticShadowBakeCandidate} from '@exhibitos/studio-contract';
import type {PublicPublication} from '../publication-client';
import {planOwnedOrdinaryStaticShadows,type FittedShadowSource} from './ordinary-static-shadow-plan';
import {privateStaticShadowCompanions} from './private-static-shadow-companions';
import {bindOrdinaryShadowMountedPlayback} from './static-shadow-playback-witness';
import {recordOrdinaryShadowPlanRefusal} from './static-shadow-playback-refusal';
import {attachOrdinaryStaticShadowPlaybackPlan} from './static-shadow-private-playback';

/** Called only by the actual verified static Viewer bootstrap. The final
 * manifest pin identifies the companion capability; it never substitutes for
 * the independent scene and projection proof. */
export async function prepareOrdinaryStaticShadowPlayback(publication:PublicPublication,owner:AbortSignal){
  const companions=privateStaticShadowCompanions(publication,publication.exhibition);
  if(!companions||owner.aborted)return;
  const deadline=AbortSignal.timeout(30000);
  const signal=AbortSignal.any([owner,deadline]);
  const current=()=>!signal.aborted&&companions.current();
  try{
    return await prepareVerifiedPlayback(publication,owner,companions,current,signal);
  }catch(error){
    if(current())recordOrdinaryShadowPlanRefusal(publication,'preparation-error');
    throw error;
  }finally{
    if(deadline.aborted&&!owner.aborted&&companions.current())
      recordOrdinaryShadowPlanRefusal(publication,'preparation-timeout');
  }
}

async function prepareVerifiedPlayback(publication:PublicPublication,owner:AbortSignal,
  companions:NonNullable<ReturnType<typeof privateStaticShadowCompanions>>,current:()=>boolean,signal:AbortSignal){
  let planningDeclined=false;
  let fittedSource:FittedShadowSource|undefined;
  const {projectionMath}=companions.candidate;
  const plan=await planOwnedOrdinaryStaticShadows(publication,companions.source,companions.manifestSha256,{
    current,signal,replan:{projectionMath},
    declined:()=>{planningDeclined=true;},pinFittedSource:fitted=>{fittedSource=fitted;},
  });
  if(!current())return;
  if(!plan){
    if(planningDeclined)recordOrdinaryShadowPlanRefusal(publication,'planning');
    return;
  }
  if(plan.inventorySha256!==companions.candidate.inventorySha256||
    plan.projectionPolicySha256!==companions.candidate.projectionPolicySha256||!plan.captures.length){
    recordOrdinaryShadowPlanRefusal(publication,'inventory');
    return;
  }
  const compact=plan.captures.find(capture=>capture.depth.quality==='compact');
  const detailed=plan.captures.find(capture=>capture.depth.quality==='detailed');
  if(!compact||!detailed){
    recordOrdinaryShadowPlanRefusal(publication,'inventory');
    return;
  }
  const roles=compact.roles;
  const roleProof=freezeCanonical(roles);
  const artwork={compact:compact.artwork,detailed:detailed.artwork};
  const artworkProof={compact:freezeCanonical(artwork.compact),detailed:freezeCanonical(artwork.detailed)};
  if(plan.captures.some(capture=>freezeCanonical(capture.roles)!==roleProof||
    freezeCanonical(capture.artwork)!==artworkProof[capture.depth.quality])){
    recordOrdinaryShadowPlanRefusal(publication,'inventory');
    return;
  }
  if(roles.some(role=>role.branch==='workspace-opening'||role.branch==='architectural-finish')){
    // Authenticate the complete logical inventory before authorizing a
    // mounted group mapping. The fitted plan does not authorize transfer.
    const binding=await bindStaticShadowBake(plan.inventory,plan.projectionPolicySha256,
      companions.candidate as unknown as StaticShadowBakeCandidate,companions.resources,projectionMath);
    if(!current())return;
    if(!fittedSource||!fittedSource.current()){
      recordOrdinaryShadowPlanRefusal(publication,'registration');
      return;
    }
    if(binding.status!=='complete'){
      recordOrdinaryShadowPlanRefusal(publication,'inventory');
      return;
    }
    attachOrdinaryStaticShadowPlaybackPlan({
      publication,roles,artwork,inventory:plan.inventory,sampling:plan.sampling,receiverNormals:plan.receiverNormals,
      signal:owner,fitted:fittedSource,mounted:scope=>bindOrdinaryShadowMountedPlayback(scope,publication.exhibition,plan.captures,publication),
    });
    return {status:'verified-fitted-inventory' as const,inventorySha256:binding.inventorySha256};
  }
  const receiverNormals=plan.inventory.variants.flatMap(({quality,coverage})=>{
    const receivers=new Set(coverage.map(row=>row.receiver));
    return plan.receiverNormals.filter(row=>row.quality===quality&&receivers.has(row.key));
  });
  attachOrdinaryStaticShadowPlaybackPlan({
    publication,roles,artwork,inventory:plan.inventory,sampling:plan.sampling,receiverNormals,
    signal:owner,mounted:scope=>bindOrdinaryShadowMountedPlayback(scope,publication.exhibition,plan.captures),
  });
}
