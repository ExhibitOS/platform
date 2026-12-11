// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import {frameImageFootprintForArtwork,type StaticShadowSource} from '@exhibitos/studio-contract';
import type {PublicPublication} from '../publication-client';
import {verifiedStaticShadowPublication} from '../static-publication-source';
import {checkImageDecode,DEVICE_BUDGETS,fetchVerifiedAsset} from './loading';
import {artifactMetricModel,centerMetricModel} from './metric-model';
import {selectStaticShadowArtworkAsset,staticShadowArtworkProvenance,
  type StaticShadowArtworkQuality,type StaticShadowArtworkRole} from './static-shadow-artwork-demand';
import {ordinaryPrimaryPngShadowFootprint} from './static-shadow-image-footprint';
import {planDetachedStaticShadowDraws,staticShadowDetachedRooms,
  type DetachedShadowRole,type ShadowDrawPlanOwner} from './static-shadow-expected-draws';
import {observeStaticShadowSubtree} from './static-shadow-realization';
import {loadBudgetGeometry} from './viewer-budget-glb';

type Owner = ShadowDrawPlanOwner & Readonly<{
  signal:AbortSignal;maxAssetBytes:number;maxAnalysisBytes:number;
}>;

/** Independent ordinary artwork expectation for one quality. The same renderer's
 * geometry loader and metric transforms run in a detached CPU-only scene.
 * No mesh, textures or result from the later mounted depth pass is borrowed.
 */
export async function planStaticShadowPrimaryArtwork(
  publication:PublicPublication, source:StaticShadowSource, owner:Owner, quality:StaticShadowArtworkQuality,
) {
  const {exhibition:document,local}=publication;
  const {signal,maxAssetBytes,maxAnalysisBytes}=owner;
  const proof=verifiedStaticShadowPublication(publication,document,source);
  if(!proof||!local||signal.aborted||!owner.current()||
    !Number.isSafeInteger(maxAssetBytes)||maxAssetBytes<1||
    !Number.isSafeInteger(maxAnalysisBytes)||maxAnalysisBytes<1)return;
  const contentCurrent=await proof.pinContent();
  const current=()=>!signal.aborted&&owner.current()&&contentCurrent?.()===true;
  if(!current())return;
  const detached=staticShadowDetachedRooms(three,document);
  if(!detached)return;
  const prototypes=new Map<string,three.Object3D>();
  const disposals:(()=>void)[]=[];
  const roles:DetachedShadowRole[]=[];
  const artworkDemand:StaticShadowArtworkRole[]=[];
  let remaining=maxAnalysisBytes;
  try {
    await local.check();
    for(const placement of document.placements){
      if(!current())return;
      const art=document.artworks.find(row=>row.revisionId===placement.artworkRevisionId);
      if(!art||placement.assetId!==art.primaryAssetId)return;
      const selected=selectStaticShadowArtworkAsset(art,quality);
      if(!selected)return;
      const {asset:input,branch}=selected;
      const asset=publication.assets.find(row=>row.assetId===input.id);
      const room=detached.rooms.get(placement.roomId.toLowerCase());
      if(!asset||!room)return;
      let object=prototypes.get(art.revisionId);
      if(!object){
        const bytes=await fetchVerifiedAsset({
          publicationId:source.publicationId,revisionSha256:source.revisionSha256,
          asset,inventory:input,signal,fetcher:local.fetcher,check:local.check,
          maxBytes:Math.min(maxAssetBytes,remaining),
        });
        if(!current())return;
        if(selected.branch==='ordinary-primary-png-plane'){
          const footprint=ordinaryPrimaryPngShadowFootprint(bytes,art.dimensions,frameImageFootprintForArtwork(document,art));
          if(!footprint)return;
          const header=new DataView(bytes);
          if(Math.max(header.getUint32(16),header.getUint32(20))>selected.maximumPngEdge)return;
          // Keep Detailed's normal full-image header guard, including the
          // declared pair's format and encoded/decoded size admission.
          try{checkImageDecode(bytes,art,input,DEVICE_BUDGETS[quality==='compact'?'compact':'desktop']);}
          catch{return;}
          const geometry=new three.PlaneGeometry(footprint.width,footprint.height);
          const material=new three.MeshStandardMaterial({side:three.DoubleSide,roughness:1,metalness:0});
          disposals.push(()=>{geometry.dispose();material.dispose();});
          object=new three.Mesh(geometry,material);
        }else{
          // The geometry loader matches the staged digest again and refuses
          // external, animated or morphed inputs before constructing buffers.
          const loaded=await loadBudgetGeometry(new Uint8Array(bytes),input,remaining);
          disposals.push(loaded.dispose);
          remaining-=loaded.geometryBytes;
          if(remaining<=0||!current())return;
          object=centerMetricModel(three,loaded.model).object;
        }
        object=artifactMetricModel(three,object,art.transform).object;
        prototypes.set(art.revisionId,object);
      }
      const parent=new three.Group(), clone=object.clone(true);
      parent.position.fromArray(placement.transform.position);
      parent.quaternion.fromArray(placement.transform.rotation);
      parent.scale.fromArray(placement.transform.scale);
      room.add(parent);
      parent.add(clone);
      const roots=observeStaticShadowSubtree(three,clone)?.();
      if(!roots?.length)return;
      const key=`placement/${placement.id.toLowerCase()}/artwork`;
      const identity={key,artworkRevisionId:art.revisionId,primaryAssetId:art.primaryAssetId,
        assetId:input.id,bytes:input.bytes,sha256:input.sha256};
      artworkDemand.push(identity);
      roles.push({key,branch,roots,provenance:staticShadowArtworkProvenance(source,quality,branch,identity)});
    }
    const expected=await planDetachedStaticShadowDraws(three,roles,{...owner,current});
    await local.check();
    if(expected&&current())return {...expected,artworkDemand};
  }finally{
    for(const dispose of disposals)dispose();
  }
}
