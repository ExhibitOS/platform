// SPDX-License-Identifier: AGPL-3.0-or-later
import type {PublicPublication} from '../publication-client';
import {planOwnedOrdinaryStaticShadows} from './ordinary-static-shadow-plan';
import {privateStaticShadowCompanions} from './private-static-shadow-companions';
import {bindOrdinaryShadowMountedPlayback} from './static-shadow-playback-witness';
import {attachOrdinaryStaticShadowPlaybackPlan} from './static-shadow-private-playback';

/** Called only by the actual verified static Viewer bootstrap. The final
 * manifest pin identifies the companion capability; it never substitutes for
 * the independent scene and projection proof. */
export async function prepareOrdinaryStaticShadowPlayback(publication:PublicPublication,owner:AbortSignal){
  const companions=privateStaticShadowCompanions(publication,publication.exhibition);
  if(!companions||owner.aborted)return;
  const signal=AbortSignal.any([owner,AbortSignal.timeout(30000)]);
  const current=()=>!signal.aborted&&companions.current();
  const plan=await planOwnedOrdinaryStaticShadows(publication,companions.source,companions.manifestSha256,{current,signal});
  if(!plan||!current()||plan.inventorySha256!==companions.candidate.inventorySha256||
    plan.projectionPolicySha256!==companions.candidate.projectionPolicySha256||!plan.captures.length)return;
  const roles=plan.captures[0]!.roles;
  const receiverNormals=plan.inventory.variants.flatMap(({quality,coverage})=>{
    const expected=new Set(coverage.map(row=>row.receiver));
    return plan.receiverNormals.filter(row=>expected.has(row.key)).map(row=>({...row,quality}));
  });
  attachOrdinaryStaticShadowPlaybackPlan({
    publication,roles,inventory:plan.inventory,sampling:plan.sampling,receiverNormals,
    signal:owner,mounted:scope=>bindOrdinaryShadowMountedPlayback(scope,publication.exhibition,plan.captures),
  });
}
