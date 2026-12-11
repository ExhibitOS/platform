// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import {
  benchesFor,validateStudioBenches,validateWorkspaceFurnishings,WORKSPACE_FURNISHING_NAMESPACE,
  type StaticShadowSource,type WorkspaceFurnishings,
} from '@exhibitos/studio-contract';
import type {PublicPublication} from '../publication-client';
import {verifiedStaticShadowPublication} from '../static-publication-source';
import {publicWorkspaceFurnishingRights} from '../workspace-furnishing/public-rights.mjs';
import {DEVICE_BUDGETS,fetchVerifiedAsset,workspaceFurnishingModelPreflight} from './loading';
import {
  planDetachedStaticShadowDraws,staticShadowDetachedRooms,type DetachedShadowRole,type ShadowDrawPlanOwner,
} from './static-shadow-expected-draws';
import {staticShadowMountedRoleIdentity} from './static-shadow-mounted-role-identity';
import {observeStaticShadowSubtree} from './static-shadow-realization';
import {loadBudgetGeometry} from './viewer-budget-glb';

type Owner = ShadowDrawPlanOwner & Readonly<{
  signal:AbortSignal;maxAssetBytes:number;maxAnalysisBytes:number;
}>;

// The ordinary preflight checks the container and bounds the scene traversal.
// Read the source alpha mode because MASK with cutoff zero also decodes with
// alphaTest zero. The detached plan supports the opaque profile only.
export function hasOpaqueTriangleMaterials(bytes:ArrayBuffer) {
  const jsonSize=new DataView(bytes).getUint32(12,true);
  const doc=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(new Uint8Array(bytes,20,jsonSize))) as {
    scenes:[{nodes:number[]}];nodes:{children?:number[];mesh?:number}[];
    meshes?:{primitives:{mode?:number;material?:number}[]}[];
    materials?:{alphaMode?:string}[];
  };
  const pending=[...doc.scenes[0].nodes];
  while(pending.length){
    const node=doc.nodes[pending.pop()!]!;
    pending.push(...(node.children??[]));
    if(node.mesh===undefined)continue;
    for(const primitive of doc.meshes![node.mesh]!.primitives){
      if((primitive.mode??4)!==4)return false;
      const mode=primitive.material===undefined?undefined:doc.materials![primitive.material]!.alphaMode;
      if(mode!==undefined&&mode!=='OPAQUE')return false;
    }
  }
  return true;
}

/** Rebuild plain workspace placements from the verified ordinary stage on the
 * CPU. The mounted pass still has to prove that each visual actually settled.
 */
export async function planStaticShadowWorkspacePlacements(
  publication:PublicPublication,source:StaticShadowSource,owner:Owner,fittedOpeningId?:string,
) {
  const {exhibition:document,local}=publication;
  const {signal,maxAssetBytes,maxAnalysisBytes}=owner;
  const proof=verifiedStaticShadowPublication(publication,document,source);
  if(!proof||!local||signal.aborted||!owner.current()||
    !Number.isSafeInteger(maxAssetBytes)||maxAssetBytes<1||
    !Number.isSafeInteger(maxAnalysisBytes)||maxAnalysisBytes<1||
    !validateWorkspaceFurnishings(document).valid||!validateStudioBenches(document).valid)return;
  const workspace=document.extensions?.[WORKSPACE_FURNISHING_NAMESPACE] as unknown as WorkspaceFurnishings|undefined;
  if(workspace?.frameAttachments?.length||workspace?.ceilingAttachments?.length)return;
  const attachments=workspace?.openingAttachments??[];
  if(fittedOpeningId===undefined ? attachments.length!==0
    : attachments.length!==1||attachments[0]!.openingId.toLowerCase()!==fittedOpeningId)return;
  const contentCurrent=await proof.pinContent();
  const current=()=>!signal.aborted&&owner.current()&&contentCurrent?.()===true&&publicWorkspaceFurnishingRights(workspace);
  if(!current())return;
  await local.check();
  if(!current())return;
  if(!workspace?.placements.length)return {roles:[],expected:[],receiverNormals:[],boundsDraws:[]};

  const detached=staticShadowDetachedRooms(three,document);
  if(!detached)return;
  const {rooms}=detached;
  const benches=new Map(benchesFor(document).flatMap(bench=>bench.workspaceVisual
    ? [[bench.workspaceVisual.placementId.toLowerCase(),bench.workspaceVisual] as const] : []));
  const models=new Map<string,Awaited<ReturnType<typeof loadBudgetGeometry>>>();
  const roles:DetachedShadowRole[]=[];
  let remaining=maxAnalysisBytes;
  try{
    for(const placement of workspace.placements){
      if(!current())return;
      const id=placement.id.toLowerCase(),room=rooms.get(placement.roomId.toLowerCase());
      const key=`workspace-furnishing/${id}`,branch='workspace-placement';
      const provenance=staticShadowMountedRoleIdentity(document,source,{key,branch});
      const descriptor=workspace.furnishings.find(row=>row.id===placement.furnishingId&&row.version===placement.furnishingVersion);
      const assets=publication.assets.filter(asset=>asset.assetId===descriptor?.id);
      if(!provenance||!room||!descriptor||assets.length!==1)return;

      let loaded=models.get(descriptor.id);
      if(!loaded){
        const bytes=await fetchVerifiedAsset({
          publicationId:source.publicationId,revisionSha256:source.revisionSha256,
          asset:assets[0]!,inventory:{id:descriptor.id,...descriptor.model},signal,
          fetcher:local.fetcher,check:local.check,maxBytes:Math.min(maxAssetBytes,remaining),
        });
        if(!current())return;
        // Apply the ordinary format/draw guards. The detached CPU parse below
        // has its own byte budget, and the mounted quality checks settlement.
        const preflight=workspaceFurnishingModelPreflight(bytes,descriptor.model.bytes,{
          ...DEVICE_BUDGETS.desktop,maxTriangles:Number.MAX_SAFE_INTEGER,maxTextureSize:Number.MAX_SAFE_INTEGER,
          maxCacheBytes:Number.MAX_SAFE_INTEGER,maxTransitionBytes:Number.MAX_SAFE_INTEGER,
        });
        if(!hasOpaqueTriangleMaterials(bytes))return;
        loaded=await loadBudgetGeometry(new Uint8Array(bytes),descriptor.model,remaining);
        models.set(descriptor.id,loaded);
        remaining-=loaded.geometryBytes;
        const meshes=observeStaticShadowSubtree(three,loaded.model)?.();
        if(!current()||meshes?.length!==preflight.draws||meshes.some(mesh=>Array.isArray(mesh.material)&&mesh.material.length!==1))return;
      }

      // Match mountOwnerWorkspacePlacement: the basis encloses the untouched
      // GLTF scene. Apply the saved position, yaw and scale to the outer host.
      const model=loaded.model.clone(true);
      let visual=model;
      if(benches.get(id)?.modelForward==='positive-z'){
        const basis=new three.Group();
        basis.rotation.y=Math.PI;
        basis.add(model);
        visual=new three.Group();
        visual.add(basis);
      }
      visual.position.fromArray(placement.position);
      visual.rotation.set(0,placement.yaw,0);
      visual.scale.setScalar(placement.scale);
      room.add(visual);
      const roots=observeStaticShadowSubtree(three,visual)?.();
      if(!roots)return;
      roles.push({key,branch,roots,provenance});
    }
    const expected=await planDetachedStaticShadowDraws(three,roles,{...owner,current});
    await local.check();
    if(expected&&current())return expected;
  }finally{
    for(const loaded of models.values())loaded.dispose();
  }
}
