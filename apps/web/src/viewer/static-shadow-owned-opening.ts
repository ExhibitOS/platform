// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import {
  reciprocalDoorPair,WORKSPACE_FURNISHING_NAMESPACE,
  type StaticShadowSource,type WorkspaceFurnishings,
} from '@exhibitos/studio-contract';
import type {PublicPublication} from '../publication-client';
import {verifiedStaticShadowPublication} from '../static-publication-source';
import {publicWorkspaceFurnishingRights} from '../workspace-furnishing/public-rights.mjs';
import type {FittedReceiverShaderOwner} from './static-shadow-mounted-draws';
import {fetchVerifiedAsset} from './loading';
import {prepareDetachedFittedOpeningWitness} from './static-shadow-fitted-opening-witness';
import type {StaticShadowRealization} from './static-shadow-realization';

type Proof=Parameters<typeof prepareDetachedFittedOpeningWitness>;
type Owner=Readonly<{
  signal:AbortSignal;current:()=>boolean;generation:object;
  renderer:three.WebGLRenderer;scene:three.Scene;camera:three.Camera;
  realization:Pick<StaticShadowRealization<object>,'read'>;
  settledPublicOpening:(openingId:string)=>three.Object3D|undefined;
  surfaces:ReadonlyMap<string,three.Group>;
}>;
const maxAssetBytes=1024*1024;
const sameRoots=(need:readonly three.Object3D[],actual:readonly three.Object3D[])=>
  need.length===actual.length&&need.every((mesh,index)=>mesh===actual[index]);

/** Source seam only. It returns current geometry evidence, never a depth
 * descriptor or a receiver/program admission. Both product guards stay closed. */
export async function prepareOwnedStaticShadowOpening(
  publication:PublicPublication,source:StaticShadowSource,owner:Owner,openingId:string,
  baseMaterials:Proof[4],workspaceBindings:Proof[5],
){
  const {exhibition,local}=publication;
  const {signal,renderer,scene,camera,generation,realization,surfaces,settledPublicOpening}=owner;
  const pinnedSource=Object.freeze({
    publicationId:source.publicationId,revisionSha256:source.revisionSha256,
    indexSha256:source.indexSha256,bodySha256:source.bodySha256,
  });
  const sameSource=()=>source.publicationId===pinnedSource.publicationId&&source.revisionSha256===pinnedSource.revisionSha256&&
    source.indexSha256===pinnedSource.indexSha256&&source.bodySha256===pinnedSource.bodySha256;
  const proof=verifiedStaticShadowPublication(publication,exhibition,pinnedSource);
  if(!proof||!local||signal.aborted)return;
  try{
    const gl=renderer.getContext(),shadowMap=renderer.shadowMap,contentCurrent=await proof.pinContent();
    const workspace=exhibition.extensions?.[WORKSPACE_FURNISHING_NAMESPACE] as WorkspaceFurnishings|undefined;
    const current=()=>!signal.aborted&&sameSource()&&owner.current()&&owner.generation===generation&&owner.renderer===renderer&&
      owner.scene===scene&&owner.camera===camera&&owner.signal===signal&&owner.realization===realization&&
      owner.surfaces===surfaces&&owner.settledPublicOpening===settledPublicOpening&&
      publication.exhibition===exhibition&&publication.local===local&&
      contentCurrent?.()===true&&publicWorkspaceFurnishingRights(workspace)&&
      renderer.getContext()===gl&&!gl.isContextLost()&&renderer.shadowMap===shadowMap&&shadowMap.type===three.PCFShadowMap&&
      !renderer.xr.isPresenting&&!renderer.localClippingEnabled&&!renderer.clippingPlanes.length&&
      !renderer.capabilities.logarithmicDepthBuffer&&!renderer.capabilities.reversedDepthBuffer&&
      camera.coordinateSystem===three.WebGLCoordinateSystem&&!camera.reversedDepth&&sameSource()&&!signal.aborted;
    if(!current()||!workspace||workspace.openingAttachments?.length!==1)return;
    const id=openingId.toLowerCase(),attachment=workspace.openingAttachments[0]!;
    if(attachment.openingId.toLowerCase()!==id)return;
    const descriptor=workspace.furnishings.find(row=>row.id===attachment.furnishingId&&row.version===attachment.furnishingVersion);
    if(!descriptor||descriptor.kind!=='portal-finish'||attachment.modelSha256!==descriptor.model.sha256)return;
    const inventory=publication.assets;
    const entries=inventory.filter(row=>row.assetId===descriptor.id);
    const entry=entries[0];
    if(entries.length!==1||!entry||entry.mime!==descriptor.model.mime)return;
    const {assetId,mime,url}=entry;
    const assetCurrent=()=>publication.assets===inventory&&entry.assetId===assetId&&entry.mime===mime&&entry.url===url&&
      inventory.includes(entry)&&inventory.filter(row=>row.assetId===assetId).length===1;
    const asset={id:descriptor.id,...descriptor.model};
    if(asset.bytes>maxAssetBytes)return;
    const keys=reciprocalDoorPair(exhibition,id).map(opening=>opening.surfaceId.toLowerCase());
    const scope={source:pinnedSource,document:exhibition,generation,current};
    const key=`opening/${id}/visual`,branch='workspace-opening' as const;
    const read=()=>{
      if(!current()||!assetCurrent())return;
      const visual=settledPublicOpening(id),roles=realization.read();
      if(!visual||!roles)return;
      const opening=roles.filter(row=>row.key===key);
      if(opening.length!==1||opening[0]!.branch!==branch||!sameRoots(opening[0]!.roots,visual.children))return;
      const walls=new Map<string,three.Group>();
      for(const id of keys){
        const group=surfaces.get(id),rows=roles.filter(row=>row.key===`surface/${id}`);
        if(!group||rows.length!==1||rows[0]!.branch!=='architectural-finish'||!sameRoots(rows[0]!.roots,group.children))return;
        let ancestor:three.Object3D|null=group;
        while(ancestor&&ancestor!==scene&&ancestor.visible)ancestor=ancestor.parent;
        if(ancestor!==scene||!scene.visible)return;
        walls.set(id,group);
      }
      if(current())return {scope,asset,key,branch,visual,walls};
    };
    const pinned=read();
    if(!pinned)return;
    const visualRoots=[...pinned.visual.children],walls=[...pinned.walls].map(([id,group])=>({id,group,roots:[...group.children]}));
    const readOwned=()=>{
      const row=read();
      if(row?.visual!==pinned.visual||!sameRoots(visualRoots,row.visual.children)||
        walls.some(({id,group,roots})=>row.walls.get(id)!==group||!sameRoots(roots,group.children)))return;
      return row;
    };
    const bytes=await fetchVerifiedAsset({publicationId:pinnedSource.publicationId,revisionSha256:pinnedSource.revisionSha256,
      asset:{assetId,mime,url},inventory:asset,signal,fetcher:local.fetcher,check:local.check,maxBytes:maxAssetBytes});
    if(!readOwned())return;
    const detached=await prepareDetachedFittedOpeningWitness(scope,id,asset,new Uint8Array(bytes),baseMaterials,workspaceBindings);
    const check=(ownsShader?:FittedReceiverShaderOwner)=>{try{return detached?.verify(readOwned,ownsShader)===true&&current();}catch{return false;}};
    if(check())return Object.freeze({status:'geometry-only' as const,current:check});
  }catch{return;}
}
