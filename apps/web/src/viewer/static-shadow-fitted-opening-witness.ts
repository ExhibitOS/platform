// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import type {Exhibition} from '@exhibitos/spec';
import {qualifiedModularPortalTarget,workspaceFitGeometry} from '@exhibitos/spec/workspace-fit-models';
import {
  assertReciprocalDoorApertures,freezeCanonical,reciprocalDoorPair,surfaceTextureFor,validateWorkspaceFurnishings,wallFinishesFor,
  WORKSPACE_FURNISHING_NAMESPACE,type StaticShadowSource,type SurfaceTextureBinding,type WorkspaceFurnishings,
} from '@exhibitos/studio-contract';
import {installArchitecturalFinishes} from '../architectural-finishes-renderer';
import {biasPairedPortalWalls,fitModularPortal,workspacePortalHostMatrix} from '../workspace-furnishing/portal-pose';
import type {PublicPublication} from '../publication-client';
import {publicWorkspaceFurnishingRights} from '../workspace-furnishing/public-rights.mjs';
import {workspaceFloorPlan} from '../workspace-floor-renderer';
import {DEVICE_BUDGETS,fetchVerifiedAsset,workspaceFurnishingModelPreflight} from './loading';
import {prepareStockPairedWallComparison} from './static-shadow-architectural-finish-witness';
import {planDetachedStaticShadowDraws,staticShadowDetachedRooms,type DetachedShadowRole,type ShadowDrawPlanOwner} from './static-shadow-expected-draws';
import {observeMountedShadowDraws,type FittedReceiverShaderOwner} from './static-shadow-mounted-draws';
import {hasOpaqueTriangleMaterials} from './static-shadow-workspace-plan';
import {loadBudgetGeometry} from './viewer-budget-glb';

type Scope=Readonly<{source:StaticShadowSource;document:Exhibition;generation:object;current:()=>boolean}>;
type Asset=Readonly<{id:string;mime:string;bytes:number;sha256:string}>;
type Mounted=Readonly<{
  scope:Scope;asset:Asset;key:string;branch:'workspace-opening';visual:three.Object3D;
  walls:ReadonlyMap<string,three.Group>;
}>;
type Binding=Pick<SurfaceTextureBinding,'repeatMeters'|'rotation'>;
type Target=NonNullable<ReturnType<typeof qualifiedModularPortalTarget>>;
const sha256=/^[a-f0-9]{64}$/;
const maxAssetBytes=1024*1024,maxAnalysisBytes=16*1024*1024,maxDrawScalars=128*1024;
const bounded=(value:number)=>Number.isFinite(value)&&Math.abs(value)<=10_000;
const positive=(m:three.Matrix4)=>m.elements.every(bounded)&&m.elements[3]===0&&m.elements[7]===0&&
  m.elements[11]===0&&m.elements[15]===1&&Number.isFinite(m.determinantAffine())&&m.determinantAffine()>0;
const boundedBox=(box:three.Box3)=>!box.isEmpty()&&[...box.min.toArray(),...box.max.toArray()].every(bounded);

function resolveOpening(document:Exhibition,id:string){
  if(!validateWorkspaceFurnishings(document).valid)return;
  const workspace=document.extensions?.[WORKSPACE_FURNISHING_NAMESPACE] as WorkspaceFurnishings|undefined;
  const attachments=workspace?.openingAttachments;
  if(attachments?.length!==1||attachments[0]!.openingId.toLowerCase()!==id)return;
  const attachment=attachments[0]!;
  const descriptor=workspace!.furnishings.find(row=>row.id===attachment.furnishingId&&row.version===attachment.furnishingVersion);
  if(!descriptor||descriptor.kind!=='portal-finish'||attachment.modelSha256!==descriptor.model.sha256)return;
  const fit=workspaceFitGeometry(descriptor);
  if(fit?.profile!=='modular-portal-v1'||Object.keys(fit.parts).length!==9)return;
  const pair=reciprocalDoorPair(document,id);
  assertReciprocalDoorApertures(document,pair);
  const host=pair.find(row=>row.id.toLowerCase()===id);
  if(!host)return;
  const walls=pair.map(row=>document.surfaces.find(surface=>surface.id.toLowerCase()===row.surfaceId.toLowerCase()));
  if(!walls[0]||!walls[1])return;
  const hostWall=walls.find(wall=>wall?.id.toLowerCase()===host.surfaceId.toLowerCase());
  const target=qualifiedModularPortalTarget(fit,document,host.id,descriptor);
  if(!target||!hostWall)return;
  const keys=walls.map(wall=>wall!.id.toLowerCase());
  const asset={id:descriptor.id,...descriptor.model};
  return {host,hostWall,keys,target,fit,asset,
    pin:freezeCanonical([attachment,descriptor,host,hostWall,pair,walls,target,wallFinishesFor(document)])};
}

function railRows(root:three.Object3D,key:string,digest:string,target:Target,ownsShader?:FittedReceiverShaderOwner){
  const rails=root.children;
  if(!root.visible||root.matrixAutoUpdate||!root.parent||rails.length!==9||
    rails.some(rail=>rail.children.length||!rail.visible||rail.parent!==root||
      !(rail instanceof three.Mesh)||rail.constructor!==three.Mesh||rail.raycast!==three.Mesh.prototype.raycast))return;
  // The stock fit writes a fixed local matrix. Three r186 only propagates
  // that matrix in a detached CPU tree when the world update is forced.
  root.updateWorldMatrix(true,true,true);
  if(!positive(root.matrix)||!positive(root.matrixWorld))return;
  const meshes=rails as three.Mesh[];
  const roles=[{key,branch:'workspace-opening',roots:meshes}];
  const row=observeMountedShadowDraws(three,{read:()=>roles},{localClippingEnabled:false,clippingPlanes:[]},
    ()=>({sha256:digest,roots:meshes}),maxDrawScalars,undefined,undefined,
    ownsShader&&{roleKeys:new Set([key]),draw:()=>{},ownsShader})?.[0];
  if(row?.outcome!=='observed'||row.draws.length!==9)return;
  const result=[];
  let copied=0;
  for(const [i,draw] of row.draws.entries()){
    const mesh=meshes[i]!,material=mesh.material,normal=mesh.geometry.getAttribute('normal');
    const vertices=mesh.geometry.getAttribute('position');
    if(!(material instanceof three.MeshStandardMaterial)||material.vertexColors||material.flatShading||
      Object.values(material).some(value=>value?.isTexture===true)||
      !(vertices instanceof three.BufferAttribute)||!(normal instanceof three.BufferAttribute)||
      normal.itemSize!==3||normal.normalized||normal.gpuType!==three.FloatType||
      !(normal.array instanceof Float32Array)||normal.array.length!==normal.count*3||normal.count!==vertices.count||
      !positive(mesh.matrix)||!positive(mesh.matrixWorld))return;
    copied+=draw.positions.length+draw.indices.length+normal.array.length;
    if(copied>maxDrawScalars||!normal.array.every(bounded))return;
    const bounds=new three.Box3().setFromBufferAttribute(vertices).applyMatrix4(mesh.matrixWorld);
    const pbr=[...material.color.toArray(),material.roughness,material.metalness,...material.emissive.toArray(),
      material.emissiveIntensity,material.envMapIntensity,Number(material.toneMapped)];
    if(!boundedBox(bounds)||!pbr.every(bounded))return;
    result.push([draw.key,mesh.matrix.toArray(),draw.worldFromLocal,draw.material,pbr,[...draw.positions],[...draw.indices],[...normal.array]]);
  }
  // A local geometric discriminator, not proof of navigation clearance.
  // Test the clear center and the middle of each stock 25 mm reveal rail.
  const dir=new three.Vector3(0,0,-1).transformDirection(root.matrixWorld);
  const hit=(x:number)=>{
    const origin=new three.Vector3(x,target.height/2,target.maxZ+.25).applyMatrix4(root.matrixWorld);
    const far=origin.distanceTo(new three.Vector3(x,target.height/2,target.minZ-.25).applyMatrix4(root.matrixWorld));
    return new three.Raycaster(origin,dir,0,far).intersectObjects(meshes,false).length>0;
  };
  const jamb=target.width/2+.0125;
  if(hit(0)||!hit(-jamb)||!hit(jamb))return;
  return freezeCanonical([root.matrix.toArray(),root.matrixWorld.toArray(),result]);
}

function wallRoster(walls:ReadonlyMap<string,three.Group>,keys:readonly string[]){
  const rows=new Map<string,{group:three.Group;meshes:readonly three.Mesh[]}>();
  for(const key of keys){
    const group=walls.get(key),meshes=group?.children;
    if(!group||!meshes?.every(mesh=>mesh instanceof three.Mesh))return;
    rows.set(key,{group,meshes});
  }
  return rows;
}

/** Input is already authorized by the caller's verified publication
 * resolver. Independently validate bytes and fit detached geometry. The mounted
 * read must come from the current settled workspace opening role. */
export async function prepareDetachedFittedOpeningWitness(scope:Scope,openingId:string,asset:Asset,encoded:Uint8Array,
  baseMaterials:ReadonlyMap<string,three.MeshStandardMaterial>,workspaceBindings:ReadonlyMap<string,Binding>,
  drawPlan?:ShadowDrawPlanOwner){
  const {source,document,generation,current}=scope,id=openingId.toLowerCase();
  const sourcePin=freezeCanonical(source);
  const matches=()=>scope.source===source&&scope.document===document&&scope.generation===generation&&scope.current===current&&
    freezeCanonical(source)===sourcePin;
  const eligible=()=>matches()&&current()===true&&matches();
  try{
    if(!eligible()||![source.revisionSha256,source.indexSha256,source.bodySha256].every(pin=>sha256.test(pin))||
      document.rooms.length>128||document.surfaces.length>512||document.openings.length>128||
      encoded.byteLength>maxAssetBytes||encoded.byteLength!==asset.bytes||!sha256.test(asset.sha256))return;
    const input=resolveOpening(document,id);
    if(!input||freezeCanonical(asset)!==freezeCanonical(input.asset))return;
    const buffer=new Uint8Array(encoded).buffer;
    const preflight=workspaceFurnishingModelPreflight(buffer,asset.bytes,DEVICE_BUDGETS.desktop);
    if(preflight.draws!==9||!hasOpaqueTriangleMaterials(buffer))return;
    const loaded=await loadBudgetGeometry(new Uint8Array(buffer),input.asset,maxAnalysisBytes);
    try{
      const check=()=>eligible()&&resolveOpening(document,id)?.pin===input.pin;
      if(loaded.hasTextures||!check())return;
      const detached=staticShadowDetachedRooms(three,document);
      const room=detached?.rooms.get(input.hostWall.roomId.toLowerCase());
      if(!detached||!room)return;
      // Include all styled parents in the detached stock installer so peer
      // coverage and shared finish materials remain exactly as authored.
      const parents=new Map<string,three.Group>();
      const styled=new Set(wallFinishesFor(document).map(row=>row.surfaceId.toLowerCase()));
      if(styled.size>64)return;
      for(const wall of document.surfaces){
        if(!styled.has(wall.id.toLowerCase()))continue;
        const parent=detached.rooms.get(wall.roomId.toLowerCase());
        if(!parent)return;
        const group=new three.Group();
        group.position.fromArray(wall.transform.position);group.quaternion.fromArray(wall.transform.rotation);
        group.scale.fromArray(wall.transform.scale);
        parent.add(group);parents.set(wall.id.toLowerCase(),group);
      }
      const shell=installArchitecturalFinishes(three,document,parents,baseMaterials,workspaceBindings);
      const releaseBias=biasPairedPortalWalls(three,room,new Set(input.keys));
      let compareWalls:ReturnType<typeof prepareStockPairedWallComparison>,expectedRails:string|undefined;
      const key=`opening/${id}/visual`;
      let inventory:Awaited<ReturnType<typeof planDetachedStaticShadowDraws>>;
      const materialRows=new Map<three.Material,string[]>();
      try{
        fitModularPortal(three,loaded.model,input.fit,input.target);
        loaded.model.matrix.copy(workspacePortalHostMatrix(three,input.hostWall,input.host,input.target.height));
        loaded.model.matrixAutoUpdate=false;room.add(loaded.model);
        expectedRails=railRows(loaded.model,key,input.asset.sha256,input.target);
        const expectedWalls=wallRoster(parents,input.keys);
        if(expectedWalls)compareWalls=prepareStockPairedWallComparison(three,input.keys,expectedWalls,maxDrawScalars);
        if(drawPlan&&expectedRails&&compareWalls&&expectedWalls){
          const roles:DetachedShadowRole[]=[
            ...[...expectedWalls].map(([wall,{meshes}])=>({
              key:`surface/${wall}`,branch:'architectural-finish',roots:meshes,
              provenance:['ordinary-static-shadow-fitted-wall-v1',source,wall,input.pin],
            })),
            {key,branch:'workspace-opening',roots:loaded.model.children as three.Mesh[],
              provenance:['ordinary-static-shadow-fitted-opening-v1',source,key,input.pin]},
          ];
          inventory=await planDetachedStaticShadowDraws(three,roles,{...drawPlan,current:check},'ordered-stock-instances');
          if(!inventory?.expected.some(role=>role.draws.some(draw=>draw.key.includes('/instance/'))))return;
          const owned=new Set(roles.flatMap(role=>role.roots));
          if(owned.size!==roles.reduce((count,role)=>count+role.roots.length,0))return;
          let foreign=false;
          detached.model.traverse(node=>{if(node instanceof three.Mesh&&!owned.has(node))foreign=true;});
          if(foreign)return;
          for(const [index,role] of roles.entries()){
            for(const {key} of inventory.expected[index]!.draws){
              const [rootIndex,groupIndex]=key.slice(role.key.length+1).split('/').map(Number);
              const mesh=role.roots[rootIndex!]!;
              const material=Array.isArray(mesh.material)?mesh.material[mesh.geometry.groups[groupIndex!]?.materialIndex??-1]:mesh.material;
              if(!material)return;
              const rows=materialRows.get(material)??[];
              rows.push(key);
              materialRows.set(material,rows);
            }
          }
        }
      }finally{releaseBias();shell.dispose();}
      if(!expectedRails||!compareWalls||!check())return;
      const checkWalls=compareWalls;
      const detachedRoot=loaded.model;
      return {
        ...(inventory&&{inventory:{...inventory,materialRows:[...materialRows.values()]}}),
        verify(read:()=>Mounted|undefined,ownsShader?:FittedReceiverShaderOwner){
          try{
            if(!check())return false;
            const row=read();
            if(!row||row.scope!==scope||row.visual===detachedRoot||row.key!==key||row.branch!=='workspace-opening'||
              freezeCanonical(row.asset)!==freezeCanonical(input.asset)||row.walls.size!==input.keys.length||!row.visual.parent?.visible||
              row.visual.parent!==row.walls.get(input.hostWall.id.toLowerCase())?.parent)return false;
            const visualParent=row.visual.parent,rails=[...row.visual.children],walls=new Map(row.walls);
            const now=read();
            const sameRoster=now?.visual===row.visual&&now.visual.parent===visualParent&&now.scope===scope&&now.key===key&&now.branch===row.branch&&
              freezeCanonical(now.asset)===freezeCanonical(input.asset)&&now.walls.size===walls.size&&
              [...walls].every(([id,group])=>now.walls.get(id)===group)&&
              rails.length===now.visual.children.length&&rails.every((rail,i)=>now.visual.children[i]===rail);
            const actualWalls=wallRoster(walls,input.keys);
            return sameRoster&&!!actualWalls&&railRows(row.visual,key,input.asset.sha256,input.target,ownsShader)===expectedRails&&
              checkWalls(actualWalls,ownsShader)&&check();
          }catch{return false;}
        },
      };
    }finally{loaded.dispose();}
  }catch{return;}
}


type FittedOwner=ShadowDrawPlanOwner & {signal:AbortSignal;maxAssetBytes:number};

/** Build the stock fitted source rows without borrowing from the mounted Viewer. */
export async function planOrdinaryFittedOpening(publication:PublicPublication,source:StaticShadowSource,id:string,owner:FittedOwner){
  const {exhibition:document,local}=publication;
  const workspace=document.extensions?.[WORKSPACE_FURNISHING_NAMESPACE] as WorkspaceFurnishings|undefined;
  const currentPublication=()=>publication.exhibition===document&&publication.local===local&&
    publicWorkspaceFurnishingRights(workspace);
  const current=()=>!owner.signal.aborted&&owner.current()&&currentPublication();
  try{
    if(!local||!current())return;
    const input=resolveOpening(document,id);
    const styled=wallFinishesFor(document).map(wall=>wall.surfaceId.toLowerCase());
    if(!input||styled.length!==2||new Set(styled).size!==2||input.keys.some(key=>!styled.includes(key)))return;
    const bindings=workspaceFloorPlan(document,512,0).targets;
    if(styled.some(key=>bindings.has(key)||surfaceTextureFor(document,key)))return;
    const assets=publication.assets;
    const projected=assets.filter(row=>row.assetId===input.asset.id);
    const entry=projected[0];
    if(projected.length!==1||!entry)return;
    const {assetId,mime,url}=entry;
    const handoffCurrent=()=>currentPublication()&&publication.assets===assets&&assets.includes(entry)&&
      assets.filter(row=>row.assetId===assetId).length===1&&entry.assetId===assetId&&entry.mime===mime&&entry.url===url;
    const currentInput=()=>current()&&handoffCurrent();
    const bytes=await fetchVerifiedAsset({publicationId:source.publicationId,revisionSha256:source.revisionSha256,
      asset:{assetId,mime,url},inventory:input.asset,signal:owner.signal,fetcher:local.fetcher,check:local.check,
      maxBytes:Math.min(owner.maxAssetBytes,maxAssetBytes)});
    if(!currentInput())return;
    const materials=new Map(styled.map(key=>[key,new three.MeshStandardMaterial({side:three.DoubleSide})]));
    try{
      const proof=await prepareDetachedFittedOpeningWitness({source,document,generation:{},current:currentInput},
        id,input.asset,new Uint8Array(bytes),materials,bindings,owner);
      if(proof?.inventory&&currentInput())return {openingId:id,wallIds:input.keys,...proof.inventory,current:currentInput,handoffCurrent};
    }finally{for(const material of materials.values())material.dispose();}
  }catch{return;}
}
