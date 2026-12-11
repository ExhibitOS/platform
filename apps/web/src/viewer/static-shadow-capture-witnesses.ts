// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {Exhibition} from '@exhibitos/spec';
import {freezeCanonical,STATIC_SPOT_PROJECTION_MATH,WORKSPACE_FURNISHING_NAMESPACE,type WorkspaceFurnishings} from '@exhibitos/studio-contract';
import type {PublicPublication} from '../publication-client';
import {planOwnedOrdinaryStaticShadows,type FittedShadowSource} from './ordinary-static-shadow-plan';
import type {ShadowCapturePlan} from '../headless-static-shadow';
import {selectStaticShadowArtworkAsset,staticShadowArtworkProvenance,
  type StaticShadowArtworkRole} from './static-shadow-artwork-demand';
import {staticShadowMountedRoleIdentity} from './static-shadow-mounted-role-identity';
import {planStaticShadowStockFixtures} from './static-shadow-stock-fixture';

export async function planMountedStaticShadowWitnesses(three:typeof Three,plan:ShadowCapturePlan,document:Exhibition,current:()=>boolean,
  authority?:Readonly<{publication:PublicPublication;signal:AbortSignal}>,
) {
  const excluded=plan.nonblocking??[];
  const {quality,geometryPolicy}=plan.depth;
  if(!plan.roles.length||plan.roles.length>512||plan.depth.expected.length+excluded.length!==plan.roles.length||
    !geometryPolicy||plan.artwork.length>plan.roles.length||plan.artwork.length!==document.placements.length||
    quality!=='compact'&&quality!=='detailed')return;
  if(geometryPolicy.projectionMath!==undefined&&geometryPolicy.projectionMath!==STATIC_SPOT_PROJECTION_MATH)return;
  const workspace=document.extensions?.[WORKSPACE_FURNISHING_NAMESPACE] as WorkspaceFurnishings|undefined;
  const fittedRoles=plan.roles.filter(role=>role?.branch==='architectural-finish'||role?.branch==='workspace-opening');
  let fitted:FittedShadowSource|undefined;
  if(fittedRoles.length||workspace?.openingAttachments?.length){
    if(!authority||authority.publication.exhibition!==document||!current())return;
    const verified=await planOwnedOrdinaryStaticShadows(authority.publication,plan.depth.source,plan.baseManifestSha256,{
      signal:authority.signal,current,pinFittedSource:proof=>{fitted=proof;},
      replan:{projectionMath:geometryPolicy.projectionMath},
    });
    const requested=verified?.captures.find(row=>row.depth.quality===quality&&row.depth.spot.key===plan.depth.spot.key);
    if(!requested||!fitted?.current()||freezeCanonical(requested)!==freezeCanonical(plan))return;
  }
  const fittedByKey=new Map(fittedRoles.map(role=>[role.key,role.branch]));
  const stock=await planStaticShadowStockFixtures(three,document,plan.depth.source,current,geometryPolicy.projectionMath);
  if(!stock||stock.length!==excluded.length)return;
  const pending=new Map(stock.map(row=>[row.role.key,row]));
  const nonblocking=new Map<string,(typeof stock)[number]['matches']>();
  for(const required of excluded){
    if(!required||required.outcome!=='excluded'||required.reason!=='nonblocking'||nonblocking.has(required.key))return;
    const known=pending.get(required.key);
    if(!known||known.excluded.proofSha256!==required.proofSha256)return;
    nonblocking.set(required.key,known.matches);
  }
  const roleKeys=new Set<string>();
  let drawnIndex=0;
  const artwork=new Map<string,StaticShadowArtworkRole>();
  for(const role of plan.artwork){
    if(!role?.key||artwork.has(role.key)||!role.artworkRevisionId||!role.primaryAssetId||!role.assetId||
      !Number.isSafeInteger(role.bytes)||role.bytes<1||!/^[a-f0-9]{64}$/.test(role.sha256))return;
    artwork.set(role.key,role);
  }
  const witnesses=new Map<string,{branch:string;sha256:string}>();
  const drawKeys=new Set<string>();
  const placements=new Map(document.placements.map(row=>[`placement/${row.id.toLowerCase()}/artwork`,row]));
  const artworks=new Map(document.artworks.map(row=>[row.revisionId,row]));
  for(const role of plan.roles){
    if(!current()||!role?.key||roleKeys.has(role.key))return;
    const {key,branch}=role;
    roleKeys.add(key);
    if(nonblocking.has(key)){
      if(branch!==pending.get(key)?.role.branch||artwork.has(key))return;
      continue;
    }
    const expected=plan.depth.expected[drawnIndex++];
    if(expected?.key!==key||!Array.isArray(expected.draws)||!expected.draws.length)return;
    const asset=artwork.get(key);
    for(const draw of expected.draws){
      if(!draw?.key||drawKeys.has(draw.key)||draw.casts!==true||drawKeys.size>=8192)return;
      drawKeys.add(draw.key);
    }
    if(fitted&&fittedByKey.get(key)===branch){
      // These rows, including draw order and provenance, matched the full
      // independent both-quality plan before any mounted source was accepted.
      if(asset)return;
      witnesses.set(key,{branch,sha256:expected.provenanceSha256});
      continue;
    }
    let identity:readonly unknown[];
    if((branch==='implicit-floor'&&/^room\/[^/]+\/implicit-floor$/.test(key)||
      branch==='surface-panels'&&/^surface\/[^/]+$/.test(key))&&!asset){
      identity=['ordinary-static-shadow-architecture',plan.depth.source,key,branch];
    }else if((branch==='ordinary-primary-glb'||branch==='ordinary-primary-png-plane')&&
      /^placement\/[^/]+\/artwork$/.test(key)&&asset){
      const placement=placements.get(key);
      const authored=artworks.get(asset.artworkRevisionId);
      if(!placement||!authored||placement.artworkRevisionId!==authored.revisionId||
        placement.assetId!==authored.primaryAssetId||asset.primaryAssetId!==authored.primaryAssetId)return;
      const selected=selectStaticShadowArtworkAsset(authored,quality);
      if(!selected||selected.branch!==branch||selected.asset.id!==asset.assetId||
        selected.asset.bytes!==asset.bytes||selected.asset.sha256!==asset.sha256)return;
      identity=staticShadowArtworkProvenance(plan.depth.source,quality,branch,asset);
      artwork.delete(key);
    }else{
      const authored=asset===undefined?staticShadowMountedRoleIdentity(document,plan.depth.source,role):undefined;
      if(!authored)return;
      identity=authored;
    }
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(freezeCanonical(identity))));
    const sha256=Array.from(digest,byte=>byte.toString(16).padStart(2,'0')).join('');
    if(!current()||sha256!==expected.provenanceSha256)return;
    witnesses.set(key,{branch,sha256});
  }
  if(!artwork.size&&drawnIndex===plan.depth.expected.length&&current()&&(!fitted||fitted.current()))
    return {witnesses,nonblocking,drawKeys:[...drawKeys],fitted};
}
