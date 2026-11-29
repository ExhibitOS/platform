// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import {frameImageFootprintForArtwork,type StaticShadowSource} from '@exhibitos/studio-contract';
import type {PublicPublication} from '../publication-client';
import {verifiedStaticShadowPublication} from '../static-publication-source';
import {fetchVerifiedAsset} from './loading';
import {artifactMetricModel,centerMetricModel} from './metric-model';
import type {StaticShadowArtworkRole} from './static-shadow-artwork-demand';
import {planDetachedStaticShadowDraws,type DetachedShadowRole,type ShadowDrawPlanOwner} from './static-shadow-expected-draws';
import {observeStaticShadowSubtree} from './static-shadow-realization';
import {loadBudgetGeometry} from './viewer-budget-glb';

type Owner = ShadowDrawPlanOwner & Readonly<{
  signal:AbortSignal;maxAssetBytes:number;maxAnalysisBytes:number;
}>;

/** Independent ordinary primary-artwork expectation. The same renderer's
 * geometry loader and metric transforms run in a detached CPU-only scene.
 * No mesh, textures or result from the later mounted depth pass is borrowed.
 */
export async function planStaticShadowPrimaryArtwork(
  publication:PublicPublication, source:StaticShadowSource, owner:Owner,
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
  const model=new three.Group(), rooms=new Map<string,three.Group>();
  const place=(group:three.Group,pose:ExhibitionTransform)=>{
    group.position.fromArray(pose.position);
    group.quaternion.fromArray(pose.rotation);
    group.scale.fromArray(pose.scale);
  };
  for(const room of document.rooms){
    const id=room.id.toLowerCase();
    if(rooms.has(id))return;
    const root=new three.Group();
    place(root,room.transform);
    rooms.set(id,root);
    model.add(root);
  }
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
      const input=art?.assets.find(row=>row.id===placement.assetId&&row.id===art.primaryAssetId);
      const asset=publication.assets.find(row=>row.assetId===input?.id);
      const room=rooms.get(placement.roomId.toLowerCase());
      const png=art?.artworkType==='image';
      if(!art||!input||!asset||!room||input.mime!==(png?'image/png':'model/gltf-binary'))return;
      const footprint=png?frameImageFootprintForArtwork(document,art):undefined;
      if(png&&!footprint)return;
      let object=prototypes.get(art.revisionId);
      if(!object){
        const bytes=await fetchVerifiedAsset({
          publicationId:source.publicationId,revisionSha256:source.revisionSha256,
          asset,inventory:input,signal,fetcher:local.fetcher,check:local.check,
          maxBytes:Math.min(maxAssetBytes,remaining),
        });
        if(!current())return;
        if(footprint){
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
      place(parent,placement.transform);
      room.add(parent);
      parent.add(clone);
      const roots=observeStaticShadowSubtree(three,clone)?.();
      if(!roots?.length)return;
      const key=`placement/${placement.id.toLowerCase()}/artwork`;
      const branch=png?'ordinary-primary-png-plane':'ordinary-primary-glb';
      const identity={key,artworkRevisionId:art.revisionId,assetId:input.id,bytes:input.bytes,sha256:input.sha256};
      artworkDemand.push(identity);
      roles.push({key,branch,roots,provenance:['ordinary-static-shadow-artwork',source,
        key,branch,identity.artworkRevisionId,identity.assetId,identity.bytes,identity.sha256]});
    }
    const expected=await planDetachedStaticShadowDraws(three,roles,{...owner,current});
    await local.check();
    if(expected&&current())return {...expected,artworkDemand};
  }finally{
    for(const dispose of disposals)dispose();
  }
}

type ExhibitionTransform = PublicPublication['exhibition']['rooms'][number]['transform'];
