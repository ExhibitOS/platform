// SPDX-License-Identifier: AGPL-3.0-or-later
import {createHash,randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {Artwork,Exhibition} from '@exhibitos/spec';
import {Cms} from './cms.ts';
import type {ChildProcess} from 'node:child_process';
import type {Pool,PoolClient} from 'pg';
import {sha256,type BlobStore} from '@exhibitos/storage';
import {BENCH_BASECOLOR_PREPARATION_POLICY,INFO_STAND_PREPARATION_POLICY,isDeclaredFurnishingPreparationOwner,artworkFrameModel,isWorkspaceFitReceipt,portalFinishModel,type WorkspaceFitReceipt,validWorkspaceFurnishingDeclaration,type WorkspaceFurnishingDeclaration,type WorkspaceFurnishingDescriptor,type WorkspaceInfoStandPreparationReceipt} from '@exhibitos/studio-contract';
import {ApiError,uuid,type Auth,type Session} from './auth.ts';
import {allowedRights,validRights} from './rights.ts';
import {validateWorkspaceFurnishingGlb} from './workspace-furnishing-glb.ts';
import {FRAME_PREPARATION_POLICY,framePreparationPair} from './frame-preparation.ts';
import {prepareBenchBaseColorInWorker,prepareFrameInWorker,prepareInfoStandInWorker} from './frame-preparation-process.ts';
import {MAX_INFO_STAND_SOURCE_BYTES} from './info-stand-preparation.ts';
import {MAX_BENCH_PREPARATION_SOURCE_BYTES} from './bench-basecolor-preparation.ts';
import {installedFrameDescriptor,installedFrameDescriptorFor,installedFrameThumbnail,readInstalledFrameThumbnail} from './installed-artwork-frame.ts';
import {WorkspaceFurnishingReferenceError} from './api-error.ts';
import {installedFurnishingCatalogueFile,installedFurnishingDescriptors,installedFurnishingDescriptorFor,installedWorkspaceBenchSeat,readInstalledFurnishingModel} from './installed-workspace-furnishing.ts';
import {defaultCatalogueBodyKey,defaultCatalogueBodyPrefix} from './default-catalogue-persistence.ts';
import type {createDefaultCatalogueRuntime} from './default-catalogue-runtime.ts';
import {runQuietOakFloorOwner, type QuietOakFloorCommand} from './quiet-oak-floor-owner.ts';
import {FRAME_IMAGE_FIT_LIMITS,lightDetailsFor,WORKSPACE_FURNISHING_NAMESPACE,type FrameImageFit,type WorkspaceFurnishings} from '@exhibitos/studio-contract';
import {decodePngPixels} from './png-pixels.ts';
import {PRODUCT_IMAGE_LIMITS} from './product-image-preparation.ts';
import {WorkspaceFrameLineage} from './workspace-frame-lineage.ts';
import {WorkspaceFurnishingThumbnails} from './workspace-furnishing-thumbnails.ts';
import {assertIssuedFurnishingWriterLease} from '../../../scripts/native-workspace-furnishing-admission.mjs';

type Owner={workspaceId:string;tenantId:string;principalId:string;workspaceFurnishingStool?:true;workspaceFurnishingRoomVisual?:true;workspaceFurnishingArtworkFrame?:true;workspaceFurnishingArtworkFrameModels?:true;workspaceArtworkFramePreparation?:true;workspaceInfoStandPreparation?:true;workspaceBenchBaseColorPreparation?:true;workspacePortalFinish?:true;assertDatabase:(client:PoolClient)=>Promise<void>};
type DefaultCatalogueRuntime=ReturnType<typeof createDefaultCatalogueRuntime>;
type Writer={writerFd:number;identity:Readonly<{workspaceId:string;tenantId:string;principalId:string;runtimeGeneration:string;payloadManifestSHA256?:string;rootDevice:string;rootInode:string;lockDevice:string;lockInode:string}>;assertLive:()=>Promise<void>};
type Receipt={bytes:number;sha256:string;key:string};
type Row={id:string;request_id:string;request_sha256:string;declaration:WorkspaceFurnishingDeclaration;phase:string;received:Receipt|null;error:unknown;retryable:boolean;furnishing_id:string;furnishing_version:number;worker_token?:string|null;worker_generation?:string|null;worker_root_device?:string|null;worker_root_inode?:string|null;worker_lock_device?:string|null;worker_lock_inode?:string|null};
const hashString=(value:unknown):value is string=>typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
const canonical=(v:unknown):string=>JSON.stringify(v,(_key,value)=>value&&typeof value==='object'&&!Array.isArray(value)?Object.fromEntries(Object.entries(value).sort(([a],[b])=>a.localeCompare(b))):value);
function verifiedPreparationPair(model:WorkspaceFurnishingDeclaration['model']){
 const pair=framePreparationPair(model);if(!pair)return undefined;
 const original=artworkFrameModel(pair.source.sha256,pair.source.bytes),derived=artworkFrameModel(pair.renderable.sha256,pair.renderable.bytes),binding=derived?.derivedFrom;
 if(!original||original.version!==1||original.id!==pair.id||!derived||derived.version!==2||derived.id!==pair.id||!binding||binding.version!==1||binding.sha256!==pair.source.sha256||binding.bytes!==pair.source.bytes||binding.recipe!==FRAME_PREPARATION_POLICY)return undefined;
 return pair;
}


/** Owner-scoped foundation. A caller must separately qualify schema, runtime,
 * preview/placement and export before exposing any route or capability. */
export class WorkspaceFurnishingIntakes {
 private readonly blobs:BlobStore;private readonly owner:Owner;private readonly writer:Writer|undefined;
 private readonly defaultCatalogue:DefaultCatalogueRuntime|undefined;
 private readonly portableImportReceipts=new WeakMap<object,WorkspaceFurnishingDescriptor>();
 constructor(blobs:BlobStore,owner:Owner,writer?:Writer,defaultCatalogue?:DefaultCatalogueRuntime){if(writer){assertIssuedFurnishingWriterLease(writer);if(writer.identity.workspaceId!==owner.workspaceId||writer.identity.tenantId!==owner.tenantId||writer.identity.principalId!==owner.principalId)throw Error('FURNISHING_LEASE_INVALID');}this.blobs=blobs;this.owner=owner;this.writer=writer;this.defaultCatalogue=defaultCatalogue;if(defaultCatalogue&&(!writer||!this.supportsArtworkFrameModels()||!defaultCatalogue.matchesBinding(owner,blobs)))throw Error('DEFAULT_CATALOGUE_CONFIGURATION');}
 private checkClaim(row:Row,token:string){const writer=this.writer;if(writer&&(row.worker_token!==token||row.worker_generation!==writer.identity.runtimeGeneration||row.worker_root_device!==writer.identity.rootDevice||row.worker_root_inode!==writer.identity.rootInode||row.worker_lock_device!==writer.identity.lockDevice||row.worker_lock_inode!==writer.identity.lockInode))throw Error('FURNISHING_WORKER_OWNERSHIP');}
 private async checkOwner(c:PoolClient,s:Session){if(!['admin','artist','curator'].includes(s.role)||s.tenantId!==this.owner.tenantId||s.userId!==this.owner.principalId)throw new ApiError(403,'FORBIDDEN');await this.writer?.assertLive();await this.owner.assertDatabase(c);await this.writer?.assertLive();}
 matchesBinding(owner:unknown,store:unknown){return this.owner===owner&&this.blobs===store;}
 hasWriterLease(){return this.writer!==undefined;}
 hasDefaultCatalogueUpdates(){return this.defaultCatalogue!==undefined;}
 hasQuietOakFloorPlan(){return this.defaultCatalogue?.floorPlan!==undefined;}
 hasQuietOakFloorUpdate(){return this.defaultCatalogue?.floorOwnerOperation!==undefined;}
 quietOakFloorPlan(tag:string){
  if(!this.defaultCatalogue?.floorPlan)throw new ApiError(404,'DEFAULT_CATALOGUE_UNAVAILABLE');
  return this.defaultCatalogue.floorPlan(tag);
 }
 async quietOakFloorReady(c:PoolClient,s:Session){
  if(!this.defaultCatalogue?.floorReady||!this.writer)throw new ApiError(503,'FLOOR_RELEASE_UNAVAILABLE');
  await this.checkOwner(c,s);
  await this.defaultCatalogue.floorReady(c);
  await this.writer.assertLive();
 }
 async quietOakFloorOwnerOperation(auth:Auth,request:Parameters<typeof runQuietOakFloorOwner>[1],command:QuietOakFloorCommand,
  assertRuntime:()=>void){
  const operation=this.defaultCatalogue?.floorOwnerOperation,writer=this.writer;
  if(!operation||!writer)throw new ApiError(503,'FLOOR_RELEASE_UNAVAILABLE');
  const scopedAuth = command.action === 'read' ? {
   requestForNativeWorkspaceMutation: <T>(token:string|undefined,tenantId:string,_csrf:string|undefined,
    work:(client:PoolClient,session:Session)=>Promise<T>)=>auth.request(token,tenantId,undefined,false,work),
  } : auth;
  return runQuietOakFloorOwner(scopedAuth,request,{
   authorize:async(client,session)=>{assertRuntime();await this.checkOwner(client,session);assertRuntime();},
   assertWriterLive:async()=>{await writer.assertLive();assertRuntime();},
  },command.action==='install'||command.action==='restore',async(client,assertLive)=>{
   try{return await operation(client,command,assertLive,request.signal);}
   catch(error){
    // Hosts with only the earlier floor planner keep its existing check reply.
    if(command.action==='check'&&error instanceof ApiError&&error.code==='FLOOR_RELEASE_UNAVAILABLE')
     return this.quietOakFloorPlan(command.tag);
    throw error;
   }
  });
 }
 async quietOakFloorSelection(c:PoolClient,s:Session){
  const selection=this.defaultCatalogue?.floorSelection;
  if(!selection||!this.writer||s.tenantId!==this.owner.tenantId||s.userId!==this.owner.principalId)return;
  await this.checkOwner(c,s);
  try{return await selection(c,()=>this.checkOwner(c,s));}
  catch(error){
   if(error instanceof ApiError&&error.code==='FLOOR_RELEASE_UNAVAILABLE')return;
   throw error;
  }
 }
 defaultCatalogueUpdates(c:PoolClient){
  if(!this.defaultCatalogue)throw new ApiError(404,'DEFAULT_CATALOGUE_UNAVAILABLE');
  return this.defaultCatalogue.updates(c,{
   ceilingRail:this.supportsCeilingRail(),
   modularPortal:this.supportsPortalFinish()&&this.supportsReusableFit(),
   writerFd:this.writer?.writerFd,
  });
 }
 supportsStool(){return this.owner.workspaceFurnishingStool===true;}
 supportsRoomVisual(){return this.owner.workspaceFurnishingRoomVisual===true&&this.supportsStool();}
 supportsArtworkFrame(){return this.owner.workspaceFurnishingArtworkFrame===true&&this.supportsRoomVisual();}
 supportsArtworkFrameModels(){return this.owner.workspaceFurnishingArtworkFrameModels===true&&this.supportsArtworkFrame();}
 supportsFramePreparation(){return this.owner.workspaceArtworkFramePreparation===true&&this.supportsArtworkFrameModels();}
 supportsInfoStandPreparation(){return this.owner.workspaceInfoStandPreparation===true&&this.supportsRoomVisual()&&hashString(this.writer?.identity.payloadManifestSHA256);}
 supportsBenchBaseColorPreparation(){return this.owner.workspaceBenchBaseColorPreparation===true&&hashString(this.writer?.identity.payloadManifestSHA256);}
 frameLineage(){return this.supportsFramePreparation()&&this.writer?new WorkspaceFrameLineage(this.blobs,this.owner,this.writer):undefined;}
 thumbnailReceipts(){return this.writer?new WorkspaceFurnishingThumbnails(this.blobs,this.owner,this.writer,this):undefined;}
 supportsCeilingRail(){return this.supportsRoomVisual()&&this.supportsReusableFit();}
 supportsReusableFit(){return !!this.writer&&this.supportsArtworkFrameModels();}
 supportsPortalFinish(){return this.owner.workspacePortalFinish===true&&this.supportsArtworkFrameModels();}
 private fitProfileFor(value:WorkspaceFurnishingDeclaration){return value.kind==='ceiling-rail'?'passive-ceiling-rail-v1' as const:value.fitProfile;}
 private admittedDeclaration(value:unknown):value is WorkspaceFurnishingDeclaration{
  return validWorkspaceFurnishingDeclaration(value,{allowStool:this.supportsStool(),allowRoomVisual:this.supportsRoomVisual(),allowCeilingRail:this.supportsCeilingRail(),allowArtworkFrame:this.supportsArtworkFrame(),allowFramePreparation:this.supportsFramePreparation(),allowInfoStandPreparation:this.supportsInfoStandPreparation(),allowBenchBaseColorPreparation:this.supportsBenchBaseColorPreparation(),allowPortalFinish:this.supportsPortalFinish(),allowReusableFit:this.supportsReusableFit()})&&validRights(value.rights)&&
   (!!value.fitProfile||value.kind!=='portal-finish'||!!portalFinishModel(value.model.sha256,value.model.bytes))&&
   (!!value.fitProfile||value.kind!=='artwork-frame'||(value.model.bytes===7892&&value.model.sha256==='4b14e45ccf14ed38eea90c50553733a0b97b1671b9ec377d900e5a947545f8b4'||this.supportsArtworkFrameModels()&&!!artworkFrameModel(value.model.sha256,value.model.bytes)));
 }
 async authorize(c:PoolClient,s:Session){await this.checkOwner(c,s);}
 /** Portable archive descriptors earn a new registry entry only after the owner
  * worker validates their exact model, including any claimed fit receipt. */
 async validatePortableImport(c:PoolClient,s:Session,descriptor:WorkspaceFurnishingDescriptor,bytes:Buffer,onSpawn?:(child:ChildProcess)=>void){
  await this.checkOwner(c,s);
  const {id,version,fit,...fields}=descriptor,profile=fit?.geometry.profile;
  if(!this.writer||!this.supportsReusableFit()||version!==1||!this.admittedDeclaration({...fields,requestId:id,...(profile?{fitProfile:profile}:{})}))throw new ApiError(422,'WORKSPACE_FURNISHING_OUTPUT_UNSUPPORTED');
  if(!allowedRights(descriptor.rights,'display')||!allowedRights(descriptor.rights,'export'))throw new ApiError(403,'RIGHTS_DENIED');
  const hooks={writerFd:this.writer.writerFd,...(onSpawn?{onSpawn}:{})};
  if(profile){
   const geometry=await validateWorkspaceFurnishingGlb(descriptor.model,bytes,hooks,profile);
   if(!isDeepStrictEqual(geometry,fit?.geometry))throw new ApiError(422,'FURNISHING_FIT_UNSUPPORTED');
  }else await validateWorkspaceFurnishingGlb(descriptor.model,bytes,hooks);
  await this.checkOwner(c,s);
  const receipt=Object.freeze({});
  this.portableImportReceipts.set(receipt,structuredClone(descriptor));
  return receipt;
 }
 async registerPortableImport(c:PoolClient,s:Session,receipt:object,id:string,key:string){
  await this.checkOwner(c,s);
  uuid(id);
  const verified=this.portableImportReceipts.get(receipt);
  if(!verified||!this.supportsReusableFit()||!this.portableImportKey(s.tenantId,key))throw new ApiError(422,'WORKSPACE_FURNISHING_OUTPUT_UNSUPPORTED');
  if(!allowedRights(verified.rights,'display')||!allowedRights(verified.rights,'export'))throw new ApiError(403,'RIGHTS_DENIED');
  let bytes:Buffer;
  try{bytes=Buffer.from(await (this.blobs.getBounded?this.blobs.getBounded(key,verified.model.bytes):this.blobs.get(key)));}catch{throw new ApiError(409,'ASSET_INTEGRITY');}
  if(bytes.length!==verified.model.bytes||sha256(bytes)!==verified.model.sha256)throw new ApiError(409,'ASSET_INTEGRITY');
  await this.checkOwner(c,s);
  if(!allowedRights(verified.rights,'display')||!allowedRights(verified.rights,'export'))throw new ApiError(403,'RIGHTS_DENIED');
  const descriptor={...verified,id};
  await c.query('INSERT INTO workspace_furnishing_versions(workspace_id,tenant_id,user_id,id,version,descriptor,object_key) VALUES($1,$2,$3,$4,$5,$6,$7)',[this.owner.workspaceId,s.tenantId,s.userId,id,descriptor.version,descriptor,key]);
 }
 private portableImportKey(tenantId:string,key:string){
  const parts=key.split('/');
  return parts.length===5&&parts[0]===tenantId&&parts[1]==='oex-import'&&parts.slice(2).every(part=>/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(part));
 }
 private async access(c:PoolClient,s:Session,id:string){uuid(id);await this.checkOwner(c,s);const result=await c.query('SELECT * FROM workspace_furnishing_intakes WHERE workspace_id=$1 AND tenant_id=$2 AND user_id=$3 AND id=$4 FOR UPDATE',[this.owner.workspaceId,s.tenantId,s.userId,id]);if(result.rowCount!==1)throw new ApiError(403,'FORBIDDEN');return result.rows[0] as Row;}
 private receipt(row:Row):Receipt{
  const receipt=row.received,model=row.declaration.model,key=`${this.owner.tenantId}/workspace-furnishing-intake/${this.owner.workspaceId}/${row.id}/${model.sha256}`;
  if(!receipt||receipt.key!==key||receipt.bytes!==model.bytes||receipt.sha256!==model.sha256)throw new ApiError(409,'UPLOAD_INCOMPLETE');return receipt;
 }
 private preparedModel(row:Row,stage:Record<string,unknown>|undefined){
  if(row.declaration.preparationPolicy===FRAME_PREPARATION_POLICY)return verifiedPreparationPair(row.declaration.model)?.renderable;
  const source=row.declaration.model,bytes=Number(stage?.renderable_bytes),digest=stage?.renderable_sha256;
  const limit = row.declaration.preparationPolicy===INFO_STAND_PREPARATION_POLICY && row.declaration.kind==='info-stand'
   ? MAX_INFO_STAND_SOURCE_BYTES : row.declaration.preparationPolicy===BENCH_BASECOLOR_PREPARATION_POLICY && row.declaration.kind==='bench'
     ? MAX_BENCH_PREPARATION_SOURCE_BYTES : 0;
  if(source.bytes>limit||!hashString(stage?.producing_manifest_sha256)||!hashString(digest)||digest===source.sha256||
     !Number.isSafeInteger(bytes)||bytes<28||bytes>=source.bytes)return undefined;
  return {mime:'model/gltf-binary' as const,bytes,sha256:digest};
 }
 private async view(c:PoolClient,row:Row){
  const {requestId:_requestId,preparationPolicy,fitProfile,...fields}=row.declaration;void _requestId;
  let preparation:undefined|WorkspaceInfoStandPreparationReceipt|(Omit<WorkspaceInfoStandPreparationReceipt,'recipe'>&{recipe:typeof BENCH_BASECOLOR_PREPARATION_POLICY})|{sourceModel:typeof fields.model;recipe:typeof FRAME_PREPARATION_POLICY;renderableModel:typeof fields.model};
  if(preparationPolicy&&row.phase==='registered'){
   const result=await c.query("SELECT p.*,v.descriptor AS stored_descriptor,v.object_key AS stored_key FROM workspace_frame_preparations p LEFT JOIN workspace_furnishing_versions v ON v.workspace_id=p.workspace_id AND v.tenant_id=p.tenant_id AND v.user_id=p.user_id AND v.id=p.furnishing_id AND v.version=p.furnishing_version WHERE p.workspace_id=$1 AND p.intake_id=$2 AND p.state='registered'",[this.owner.workspaceId,row.id]);
   if(result.rowCount===0&&preparationPolicy===INFO_STAND_PREPARATION_POLICY){
    const registered=await c.query('SELECT descriptor,object_key FROM workspace_furnishing_versions WHERE workspace_id=$1 AND tenant_id=$2 AND user_id=$3 AND id=$4 AND version=$5 FOR SHARE',[this.owner.workspaceId,this.owner.tenantId,this.owner.principalId,row.furnishing_id,row.furnishing_version]);
    const original=registered.rows[0];
    if(registered.rowCount!==1||original.object_key!==this.receipt(row).key||
       !isDeepStrictEqual(original.descriptor,{id:row.furnishing_id,version:row.furnishing_version,...fields}))throw new ApiError(409,'ASSET_INTEGRITY');
   }else{
    const p=result.rows[0],renderableModel=this.preparedModel(row,p);
    if(!renderableModel||result.rowCount!==1||p.tenant_id!==this.owner.tenantId||p.user_id!==this.owner.principalId||p.furnishing_id!==row.furnishing_id||p.furnishing_version!==row.furnishing_version||p.recipe!==preparationPolicy||p.source_key!==this.receipt(row).key||p.source_sha256!==fields.model.sha256||Number(p.source_bytes)!==fields.model.bytes||p.renderable_sha256!==renderableModel.sha256||Number(p.renderable_bytes)!==renderableModel.bytes||p.renderable_key!==`${this.owner.tenantId}/workspace-furnishing-intake/${this.owner.workspaceId}/${row.id}/${renderableModel.sha256}`)throw new ApiError(409,'ASSET_INTEGRITY');
    if(p.stored_key!==p.renderable_key||!isDeepStrictEqual(p.stored_descriptor,{id:row.furnishing_id,version:row.furnishing_version,...fields,model:renderableModel}))throw new ApiError(409,'ASSET_INTEGRITY');
    const models={sourceModel:fields.model,renderableModel};
    preparation=preparationPolicy!==FRAME_PREPARATION_POLICY
     ?{...models,recipe:preparationPolicy,runtimeManifestSHA256:p.producing_manifest_sha256}
     :{...models,recipe:preparationPolicy};
   }
  }
  let fit:WorkspaceFitReceipt|undefined;
  const expectedFitProfile=this.fitProfileFor(row.declaration);
  if(expectedFitProfile&&row.phase==='registered'){
   const registered=await c.query('SELECT descriptor,object_key FROM workspace_furnishing_versions WHERE workspace_id=$1 AND tenant_id=$2 AND user_id=$3 AND id=$4 AND version=$5 FOR SHARE',[this.owner.workspaceId,this.owner.tenantId,this.owner.principalId,row.furnishing_id,row.furnishing_version]);
   const stored=registered.rows[0];
   if(registered.rowCount!==1||stored.object_key!==this.receipt(row).key||!isWorkspaceFitReceipt(stored.descriptor?.fit,fields.model,expectedFitProfile))throw new ApiError(409,'ASSET_INTEGRITY');
   fit=stored.descriptor.fit;
   if(!isDeepStrictEqual(stored.descriptor,{id:row.furnishing_id,version:row.furnishing_version,...fields,fit}))throw new ApiError(409,'ASSET_INTEGRITY');
  }
  return {intakeId:row.id,requestId:row.request_id,phase:row.phase,declaration:fields,received:row.received?{bytes:row.received.bytes,sha256:row.received.sha256}:null,retryable:row.retryable,error:row.error,...(preparationPolicy?{preparationPolicy}:{}),...(fitProfile?{fitProfile}:{}),...(preparation?{preparation}:{}),furnishing:row.phase==='registered'?{id:row.furnishing_id,version:row.furnishing_version,...fields,model:preparation?.renderableModel??fields.model,...(fit?{fit}:{})}:null};
 }
 async create(c:PoolClient,s:Session,value:unknown){
  await this.checkOwner(c,s);if(!validWorkspaceFurnishingDeclaration(value,{allowStool:this.supportsStool(),allowRoomVisual:this.supportsRoomVisual(),allowCeilingRail:this.supportsCeilingRail(),allowArtworkFrame:this.supportsArtworkFrame(),allowFramePreparation:this.supportsFramePreparation(),allowInfoStandPreparation:this.supportsInfoStandPreparation(),allowBenchBaseColorPreparation:this.supportsBenchBaseColorPreparation(),allowPortalFinish:this.supportsPortalFinish(),allowReusableFit:this.supportsReusableFit()})||!validRights(value.rights))throw new ApiError(400,'FURNISHING_DECLARATION');
  if(value.preparationPolicy){
   if(value.preparationPolicy===FRAME_PREPARATION_POLICY&&!verifiedPreparationPair(value.model))throw new ApiError(422,'FRAME_PREPARATION_SOURCE_UNSUPPORTED');
   if(value.preparationPolicy===INFO_STAND_PREPARATION_POLICY){
    if(!isDeclaredFurnishingPreparationOwner(value.rights))throw new ApiError(403,'INFO_STAND_PREPARATION_RIGHTS_DENIED');
   }else if(value.preparationPolicy===BENCH_BASECOLOR_PREPARATION_POLICY){
    if(!isDeclaredFurnishingPreparationOwner(value.rights)||!allowedRights(value.rights,'display'))throw new ApiError(403,'BENCH_BASECOLOR_PREPARATION_RIGHTS_DENIED');
    if(value.model.bytes>MAX_BENCH_PREPARATION_SOURCE_BYTES)throw new ApiError(422,'BENCH_BASECOLOR_PREPARATION_UNSAFE');
   }else{
    const r=value.rights as {holder?:unknown;ownership?:unknown;licenseId?:unknown};
    if(r.holder!=='ExhibitOS'||r.ownership!=='owner'||r.licenseId!=='CC0-1.0')throw new ApiError(403,'FRAME_PREPARATION_RIGHTS_DENIED');
   }
  }
  if(value.kind==='portal-finish'&&!value.fitProfile&&!portalFinishModel(value.model.sha256,value.model.bytes))throw new ApiError(422,'PORTAL_ASSET_UNSUPPORTED');
  if(!this.admittedDeclaration(value))throw new ApiError(400,'FURNISHING_DECLARATION');
  const declaration=structuredClone(value),requestHash=createHash('sha256').update(canonical(declaration)).digest('hex');await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`${this.owner.workspaceId}:${declaration.requestId}`]);
  const previous=await c.query('SELECT * FROM workspace_furnishing_intakes WHERE workspace_id=$1 AND tenant_id=$2 AND user_id=$3 AND request_id=$4 FOR UPDATE',[this.owner.workspaceId,s.tenantId,s.userId,declaration.requestId]);
  if(previous.rowCount){const row=previous.rows[0] as Row;if(row.request_sha256!==requestHash)throw new ApiError(409,'IDEMPOTENCY_CONFLICT');return this.view(c,row);}
  await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`furnishing-cap:${this.owner.workspaceId}`]);const count=await c.query("SELECT count(*)::int AS n FROM workspace_furnishing_intakes WHERE workspace_id=$1 AND phase IN ('uploading','validating','cancelling','failed')",[this.owner.workspaceId]);if(count.rows[0].n>=16)throw new ApiError(409,'FURNISHING_INTAKE_LIMIT');
  const result=await c.query("INSERT INTO workspace_furnishing_intakes(workspace_id,tenant_id,user_id,id,request_id,request_sha256,declaration,phase,furnishing_id,furnishing_version) VALUES($1,$2,$3,$4,$5,$6,$7,'uploading',$8,1) RETURNING *",[this.owner.workspaceId,s.tenantId,s.userId,randomUUID(),declaration.requestId,requestHash,declaration,randomUUID()]);return this.view(c,result.rows[0] as Row);
 }
 async read(c:PoolClient,s:Session,id:string){return this.view(c,await this.access(c,s,id));}
 async upload(c:PoolClient,s:Session,id:string,bytes:Buffer){
  const row=await this.access(c,s,id);if(!Buffer.isBuffer(bytes))throw new ApiError(400,'INVALID_INPUT');const digest=sha256(bytes),expected=row.declaration.model;
  if(row.received){if(bytes.length!==row.received.bytes||digest!==row.received.sha256)throw new ApiError(409,'MODEL_CONFLICT');return this.view(c,row);}
  if(row.phase!=='uploading')throw new ApiError(409,'JOB_STATE');if(bytes.length!==expected.bytes||digest!==expected.sha256)throw new ApiError(422,'UPLOAD_INTEGRITY');
  const key=`${s.tenantId}/workspace-furnishing-intake/${this.owner.workspaceId}/${row.id}/${digest}`;await this.writer?.assertLive();if(row.declaration.preparationPolicy){if(!this.blobs.putDurable)throw new ApiError(503,'FURNISHING_VALIDATION_UNAVAILABLE');await this.blobs.putDurable(key,bytes);}else await this.blobs.put(key,bytes);const result=await c.query('UPDATE workspace_furnishing_intakes SET received=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2 RETURNING *',[this.owner.workspaceId,row.id,{bytes:bytes.length,sha256:digest,key}]);return this.view(c,result.rows[0] as Row);
 }
 async complete(c:PoolClient,s:Session,id:string){const row=await this.access(c,s,id);if(['validating','registered'].includes(row.phase))return this.view(c,row);if(row.phase!=='uploading')throw new ApiError(409,'JOB_STATE');const receipt=this.receipt(row);let bytes:Uint8Array;try{bytes=await this.blobs.get(receipt.key);}catch{throw new ApiError(409,'UPLOAD_INCOMPLETE');}if(bytes.length!==row.declaration.model.bytes||sha256(bytes)!==row.declaration.model.sha256)throw new ApiError(422,'UPLOAD_INTEGRITY');const result=await c.query("UPDATE workspace_furnishing_intakes SET phase='validating',error=NULL,retryable=false,updated_at=now() WHERE workspace_id=$1 AND id=$2 RETURNING *",[this.owner.workspaceId,row.id]);return this.view(c,result.rows[0] as Row);}
 async cancel(c:PoolClient,s:Session,id:string){const row=await this.access(c,s,id);if(['cancelling','cancelled'].includes(row.phase))return this.view(c,row);if(row.phase==='registered')throw new ApiError(409,'JOB_STATE');const result=await c.query("UPDATE workspace_furnishing_intakes SET phase='cancelling',retryable=false,updated_at=now() WHERE workspace_id=$1 AND id=$2 RETURNING *",[this.owner.workspaceId,row.id]);return this.view(c,result.rows[0] as Row);}
 async retry(c:PoolClient,s:Session,id:string){const row=await this.access(c,s,id);if(row.phase!=='failed'||!row.retryable)throw new ApiError(409,'JOB_STATE');const result=await c.query("UPDATE workspace_furnishing_intakes SET phase='validating',retryable=false,error=NULL,updated_at=now() WHERE workspace_id=$1 AND id=$2 AND worker_token IS NULL RETURNING *",[this.owner.workspaceId,row.id]);if(result.rowCount!==1)throw new ApiError(409,'WORKER_DRAIN_UNCONFIRMED');return this.view(c,result.rows[0] as Row);}
 async listIntakes(c:PoolClient,s:Session,cursor?:string){await this.checkOwner(c,s);let after='00000000-0000-0000-0000-000000000000';if(cursor!==undefined){if(typeof cursor!=='string'||cursor.length>128||!/^[A-Za-z0-9_-]+$/.test(cursor))throw new ApiError(400,'INVALID_CURSOR');const decoded=Buffer.from(cursor,'base64url').toString('utf8');if(Buffer.from(decoded).toString('base64url')!==cursor)throw new ApiError(400,'INVALID_CURSOR');uuid(decoded);after=decoded;}const result=await c.query('SELECT * FROM workspace_furnishing_intakes WHERE workspace_id=$1 AND tenant_id=$2 AND user_id=$3 AND id>$4::uuid ORDER BY id LIMIT 51',[this.owner.workspaceId,s.tenantId,s.userId,after]);const rows=result.rows.slice(0,50) as Row[],last=rows.at(-1);return {items:await Promise.all(rows.map(row=>this.view(c,row))),nextCursor:result.rows.length>50&&last?Buffer.from(last.id).toString('base64url'):null};}
 async list(c:PoolClient,s:Session,cursor?:string){
  await this.checkOwner(c,s);
  let after='00000000-0000-0000-0000-000000000000';
  if(cursor!==undefined){
   if(typeof cursor!=='string'||cursor.length>128||!/^[A-Za-z0-9_-]+$/.test(cursor))throw new ApiError(400,'INVALID_CURSOR');
   const decoded=Buffer.from(cursor,'base64url').toString('utf8');
   if(Buffer.from(decoded).toString('base64url')!==cursor)throw new ApiError(400,'INVALID_CURSOR');
   uuid(decoded);
   after=decoded;
  }
  const result=await c.query<{id:string;version:number;descriptor:WorkspaceFurnishingDescriptor}>(
   'SELECT id,version,descriptor FROM workspace_furnishing_versions WHERE workspace_id=$1 AND tenant_id=$2 AND user_id=$3 AND id>$4::uuid AND NOT starts_with(object_key,$5) ORDER BY id,version LIMIT 51',
   [this.owner.workspaceId,s.tenantId,s.userId,after,defaultCatalogueBodyPrefix(s.tenantId)],
  );
  const candidates:(typeof result.rows[number]&{installedCatalog?:true})[]=[...result.rows];
  const passiveRails=this.supportsCeilingRail()?await this.defaultCatalogue?.passiveRailDescriptors(c)??[]:[];
  for(const descriptor of [...installedFurnishingDescriptors(),...passiveRails])if(descriptor.id>after.toLowerCase()&&this.supportsInstalled(descriptor)&&await this.installedBytes(c,descriptor,true)){
   candidates.push({id:descriptor.id,version:1,descriptor,installedCatalog:true});
   candidates.sort((a,b)=>a.id<b.id?-1:a.id>b.id?1:a.version-b.version);
  }
  const rows=candidates.slice(0,50),last=rows.at(-1);
  return {
   items:rows.map(({id,version,descriptor,installedCatalog})=>{
    const installedThumbnail=installedCatalog?installedFrameThumbnail(id):undefined;
    return {id,version,kind:descriptor.kind,name:descriptor.name,
     rightsAvailability:{display:allowedRights(descriptor.rights,'display'),download:allowedRights(descriptor.rights,'download'),export:allowedRights(descriptor.rights,'export')},
     ...(installedCatalog?{installedCatalog}:{}),
     ...(installedThumbnail?{installedThumbnailProfile:installedThumbnail.profile}:{}),
    };
   }),
   nextCursor:candidates.length>50&&last?Buffer.from(last.id).toString('base64url'):null,
  };
 }
 private supportsInstalled(descriptor:WorkspaceFurnishingDescriptor){
  switch(descriptor.kind){
   case 'bench':return !!this.defaultCatalogue&&this.supportsRoomVisual();
   case 'artwork-frame':return this.supportsArtworkFrameModels();
   case 'ceiling-rail':return this.supportsCeilingRail();
   case 'info-stand':return this.supportsRoomVisual();
   case 'portal-finish':return this.supportsPortalFinish()&&this.supportsReusableFit();
   default:return false;
  }
 }
 private async installedBytes(c:PoolClient,descriptor:WorkspaceFurnishingDescriptor,discover=false,signal?:AbortSignal){
  signal?.throwIfAborted();
  if(descriptor.kind==='bench'){
   const bytes=await this.defaultCatalogue?.installedBenchModel(c,descriptor,discover);
   signal?.throwIfAborted();
   return bytes&&{bytes,mime:descriptor.model.mime,sha256:descriptor.model.sha256};
  }
  if(this.defaultCatalogue){
   const binding=installedFurnishingCatalogueFile(descriptor);
   if(!binding&&descriptor.kind==='ceiling-rail'){
    const bytes=await this.defaultCatalogue.passiveRailModel(c,descriptor,discover);
    signal?.throwIfAborted();
    return bytes&&{bytes,mime:descriptor.model.mime,sha256:descriptor.model.sha256};
   }
   const bytes=binding&&await this.defaultCatalogue.installedModel(c,binding.catalogId,binding.catalogVersion,binding.file,discover);
   signal?.throwIfAborted();
   if(bytes===null)return;
   if(bytes)return {bytes,mime:descriptor.model.mime,sha256:descriptor.model.sha256};
  }
  return readInstalledFurnishingModel(descriptor.id,signal);
 }
 private async installedModel(c:PoolClient,s:Session,version:number,descriptor:WorkspaceFurnishingDescriptor,purpose?:'display'|'export',discover=false){
  await this.checkOwner(c,s);
  if(version!==descriptor.version)throw new ApiError(400,'INVALID_INPUT');
  if(purpose&&!allowedRights(descriptor.rights,purpose))throw new ApiError(403,'RIGHTS_DENIED');
  if(!this.supportsInstalled(descriptor))throw new WorkspaceFurnishingReferenceError(404,'FURNISHING_NOT_FOUND',descriptor.id,version,'This installed version is unavailable in the workspace.');
  const model=await this.installedBytes(c,descriptor,discover).catch(error=>{
   if(error instanceof ApiError&&['FURNISHING_INTEGRITY','DEFAULT_CATALOGUE_INTEGRITY'].includes(error.code))
    throw new WorkspaceFurnishingReferenceError(error.status,error.code,descriptor.id,version,'The installed model or its license notice failed verification.');
   throw error;
  });
  if(!model)throw new WorkspaceFurnishingReferenceError(404,'FURNISHING_NOT_FOUND',descriptor.id,version,'The installed model or its license notice is missing.');
  await this.writer?.assertLive();
  if(purpose&&!allowedRights(descriptor.rights,purpose))throw new ApiError(403,'RIGHTS_DENIED');
  return model;
 }
 async installedStockBenchSeat(c:PoolClient,s:Session,descriptor:WorkspaceFurnishingDescriptor){
  const seat=installedWorkspaceBenchSeat(descriptor);
  if(!seat||!this.supportsInstalled(descriptor))return;
  await this.checkOwner(c,s);
  if(!allowedRights(descriptor.rights,'display'))return;
  if(await this.installedBytes(c,descriptor,true))return seat;
 }

 private async installedDescriptor(c:PoolClient,id:string,s?:Session){
  if(typeof id!=='string')return;
  const compiled=installedFurnishingDescriptorFor(id);
  if(compiled||!this.defaultCatalogue)return compiled;
  if(s)await this.checkOwner(c,s);
  return (await this.defaultCatalogue.passiveRail(c,id))?.descriptor;
 }
 /** An admitted stock visual and measured bounds do not certify head contact. */
 async checkPassiveStockMounts(c:PoolClient,candidate:Pick<Exhibition,'extensions'>){
  if(!this.defaultCatalogue)return;
  const stock=candidate.extensions?.[WORKSPACE_FURNISHING_NAMESPACE] as unknown as WorkspaceFurnishings|undefined;
  if(!stock)return;
  for(const light of lightDetailsFor(candidate)){
   const railId=light.trackAim?.mount.railPlacementId.toLowerCase();
   const id=railId&&stock.placements.find(placement=>placement.id.toLowerCase()===railId)?.furnishingId;
   if(id&&await this.defaultCatalogue.passiveRail(c,id))throw new ApiError(422,'FURNISHING_FIT_UNSUPPORTED');
  }
 }
 async checkNewPassiveStockPlacements(c:PoolClient,s:Session,candidate:Pick<Exhibition,'extensions'>,before?:Pick<Exhibition,'extensions'>){
  if(!this.defaultCatalogue)return;
  const next=candidate.extensions?.[WORKSPACE_FURNISHING_NAMESPACE] as unknown as WorkspaceFurnishings|undefined;
  const previous=before?.extensions?.[WORKSPACE_FURNISHING_NAMESPACE] as unknown as WorkspaceFurnishings|undefined;
  if(!next)return;
  for(const furnishing of next.furnishings){
   if(furnishing.kind!=='ceiling-rail'||!next.placements.some(placement=>placement.furnishingId===furnishing.id&&
     !previous?.placements.some(old=>old.id===placement.id&&old.furnishingId===placement.furnishingId)))continue;
   if(await this.defaultCatalogue.passiveRail(c,furnishing.id))await this.checkActiveStockCeilingRail(c,s,furnishing);
  }
 }
 /** Newly placed stock may only use a model the current catalogue offers. */
 async checkActiveStockCeilingRail(c:PoolClient,s:Session,descriptor:WorkspaceFurnishingDescriptor){
  if(!this.defaultCatalogue||!this.supportsCeilingRail())throw new ApiError(403,'FORBIDDEN');
  const stock=installedFurnishingDescriptorFor(descriptor.id)??(await this.defaultCatalogue.passiveRail(c,descriptor.id,true))?.descriptor;
  if(stock?.kind!=='ceiling-rail'||!isDeepStrictEqual(stock,descriptor))throw new ApiError(409,'FURNISHING_VERSION_MISMATCH');
  await this.installedModel(c,s,descriptor.version,stock,'display',true);
 }
 async installedThumbnail(c:PoolClient,s:Session,id:string,version:number){
  const descriptor=installedFrameDescriptorFor(id);
  if(!descriptor){await this.checkOwner(c,s);throw new ApiError(404,'FURNISHING_NOT_FOUND');}
  await this.installedModel(c,s,version,descriptor,'display');uuid(id);
  const result=await readInstalledFrameThumbnail(id);if(!result)throw new ApiError(404,'FURNISHING_NOT_FOUND');
  await this.checkOwner(c,s);return result;
 }
 private async version(c:PoolClient,s:Session,id:string,version:number){await this.checkOwner(c,s);uuid(id);if(!Number.isSafeInteger(version)||version!==1)throw new ApiError(400,'INVALID_INPUT');const result=await c.query('SELECT descriptor,object_key FROM workspace_furnishing_versions WHERE workspace_id=$1 AND tenant_id=$2 AND user_id=$3 AND id=$4 AND version=$5 FOR SHARE',[this.owner.workspaceId,s.tenantId,s.userId,id,version]);if(result.rowCount!==1)throw new WorkspaceFurnishingReferenceError(404,'FURNISHING_NOT_FOUND',id,version,'This version is not installed or registered in the workspace.');return result.rows[0] as {descriptor:WorkspaceFurnishingDescriptor;object_key:string};}
 async readVersion(c:PoolClient,s:Session,id:string,version:number){
  const installed=await this.installedDescriptor(c,id,s);
  if(installed){await this.installedModel(c,s,version,installed);return installed;}
  return (await this.version(c,s,id,version)).descriptor;}
 /** Revalidate the registered owner, current display grant and original bytes.
  * A descriptor alone is not a display grant, even for an owner preview. */
 async checkDisplay(c:PoolClient,s:Session,id:string,version:number){
  const before=await this.readVersion(c,s,id,version),model=await this.model(c,s,id,version,'display'),after=await this.readVersion(c,s,id,version);
  if(canonical(before)!==canonical(after)||model.sha256!==after.model.sha256||model.bytes.length!==after.model.bytes||model.mime!==after.model.mime||!allowedRights(after.rights,'display'))throw new ApiError(409,'ASSET_INTEGRITY');
  return after;
 }
 /** A draft's self-declared image metadata is not an artwork approval. */
 async checkArtwork(c:PoolClient,s:Session,artwork:Artwork){
  await this.checkOwner(c,s);
  const approved=(await new Cms(this.blobs).studioArtwork(c,s,artwork.id)).artwork;
  if(!isDeepStrictEqual(approved,artwork))throw new ApiError(409,'ARTWORK_SNAPSHOT_CHANGED');
 }
 /** Approved PRIMARY only: this never treats a decoded LOD or original-detail
  * report as a placement authority, and never rewrites pixels or dimensions. */
 async frameImageFit(c:PoolClient,s:Session,artwork:Artwork):Promise<FrameImageFit>{
  await this.checkOwner(c,s);await this.checkArtwork(c,s,artwork);
  const primary=artwork.assets.find(asset=>asset.id===artwork.primaryAssetId);
  if(artwork.artworkType!=='image'||primary?.mime!=='image/png'||primary.bytes<1||primary.bytes>PRODUCT_IMAGE_LIMITS.sourceBytes)throw new ApiError(422,'FRAME_IMAGE_FIT_UNSUPPORTED');
  const bytes=await new Cms(this.blobs).approvedVariantOriginal(c,s,artwork.id,primary.id,artwork.revision);
  let pixels:ReturnType<typeof decodePngPixels>;
  try{pixels=decodePngPixels(bytes,FRAME_IMAGE_FIT_LIMITS.pixels,FRAME_IMAGE_FIT_LIMITS.edge,256,false,true);}catch{throw new ApiError(422,'FRAME_IMAGE_FIT_UNSUPPORTED');}
  const record:FrameImageFit={version:1,profile:'contain-contact-v1',sourceSha256:primary.sha256,pixelWidth:pixels.width,pixelHeight:pixels.height};
  await this.checkArtwork(c,s,artwork);await this.writer?.assertLive();return record;
 }
 async modelSource(c:PoolClient,s:Session,id:string,version:number,purpose:'display'|'export'){
  const installed=await this.installedDescriptor(c,id,s);
  if(installed){const model=await this.installedModel(c,s,version,installed,purpose);return {sha256:model.sha256,mime:model.mime,bytes:model.bytes.length,read:async()=>model.bytes};}
  const row=await this.version(c,s,id,version),denied=purpose==='display'?'DISPLAY_PERMISSION_REQUIRED':'RIGHTS_DENIED';if(!allowedRights(row.descriptor.rights,purpose))throw new ApiError(403,denied);const prefix=`${s.tenantId}/workspace-furnishing-intake/${this.owner.workspaceId}/`,suffix=row.object_key.startsWith(prefix)?row.object_key.slice(prefix.length).split('/'):[];if(!this.portableImportKey(s.tenantId,row.object_key)&&(suffix.length!==2||!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(suffix[0]!)||suffix[1]!==row.descriptor.model.sha256))throw new ApiError(409,'ASSET_INTEGRITY');const blobs=this.blobs;
  return {sha256:row.descriptor.model.sha256,mime:row.descriptor.model.mime,bytes:row.descriptor.model.bytes,read:async()=>{
   if(!allowedRights(row.descriptor.rights,purpose))throw new ApiError(403,denied);
   let bytes:Buffer;try{bytes=Buffer.from(await blobs.get(row.object_key));}catch{throw new ApiError(409,'ASSET_INTEGRITY');}
   if(bytes.length!==row.descriptor.model.bytes||sha256(bytes)!==row.descriptor.model.sha256)throw new ApiError(409,'ASSET_INTEGRITY');
   if(!allowedRights(row.descriptor.rights,purpose))throw new ApiError(403,denied);return bytes;
  }};
 }
 async model(c:PoolClient,s:Session,id:string,version:number,purpose:'display'|'export'){
  const installed=typeof id==='string'?installedFurnishingDescriptorFor(id):undefined;
  if(installed)return this.installedModel(c,s,version,installed,purpose);
  const source=await this.modelSource(c,s,id,version,purpose);return {bytes:await source.read(),mime:source.mime,sha256:source.sha256};
 }

 /** Fence the complete publication after I/O so one model cannot expire
  * while another model is being read. The caller holds the policy locks. */
 async publicationFence(c:PoolClient,descriptors:readonly WorkspaceFurnishingDescriptor[]){
  if(!this.writer)throw new ApiError(404,'PUBLICATION_UNAVAILABLE');
  await this.writer.assertLive();await this.owner.assertDatabase(c);await this.writer.assertLive();
  const now=Date.now();if(descriptors.some(item=>!allowedRights(item.rights,'display',now)||!allowedRights(item.rights,'export',now)))throw new ApiError(404,'PUBLICATION_UNAVAILABLE');
 }
 /** Bind retained stock to the existing publication FK without reimporting
  * bytes. The release still authorizes the model and notice on every read. */
 async bindStockPublicationVersion(c:PoolClient,s:Session,descriptor:WorkspaceFurnishingDescriptor){
  if(!this.defaultCatalogue||descriptor.kind!=='ceiling-rail')return;
  await this.checkOwner(c,s);
  const rail=await this.defaultCatalogue.passiveRail(c,descriptor.id);
  if(!rail)return; // A conventional intake already has its own version row.
  const {workspaceId}=this.owner;
  await this.publicationModel(c,{workspaceId,tenantId:s.tenantId,userId:s.userId,descriptor});
  const key=defaultCatalogueBodyKey(s.tenantId,rail.model.sha256);
  const tuple=[workspaceId,s.tenantId,s.userId,descriptor.id,descriptor.version] as const;
  await c.query(`INSERT INTO workspace_furnishing_versions
    (workspace_id,tenant_id,user_id,id,version,descriptor,object_key) VALUES($1,$2,$3,$4,$5,$6,$7)
    ON CONFLICT(workspace_id,id,version) DO NOTHING`,[...tuple,descriptor,key]);
  const {rows}=await c.query<{descriptor:unknown;object_key:string}>(`
    SELECT descriptor,object_key FROM workspace_furnishing_versions
    WHERE workspace_id=$1 AND tenant_id=$2 AND user_id=$3 AND id=$4 AND version=$5 FOR SHARE
  `,[...tuple]);
  if(rows.length!==1||rows[0]!.object_key!==key||!isDeepStrictEqual(rows[0]!.descriptor,descriptor))
   throw new ApiError(409,'FURNISHING_VERSION_MISMATCH');
  await this.checkOwner(c,s);
 }
 /** Read a publication-bound source without manufacturing an authenticated
  * session. Only the configured live workspace owner and the exact immutable
  * registered descriptor can authorize these bytes. */
 async installedPublicationModel(c:PoolClient,tenantId:string,userId:string,signal?:AbortSignal,descriptor=installedFrameDescriptor()){
  return this.publicationModel(c,{workspaceId:this.owner.workspaceId,tenantId,userId,descriptor},signal);
 }
 async publicationModel(c:PoolClient,binding:{workspaceId:string;tenantId:string;userId:string;descriptor:WorkspaceFurnishingDescriptor},signal?:AbortSignal){
  signal?.throwIfAborted();
  const {workspaceId,tenantId,userId,descriptor}=binding;
  if(!this.writer||workspaceId!==this.owner.workspaceId||tenantId!==this.owner.tenantId||userId!==this.owner.principalId||!descriptor)throw new ApiError(404,'PUBLICATION_UNAVAILABLE');
  await this.writer?.assertLive();await this.owner.assertDatabase(c);await this.writer?.assertLive();
  uuid(descriptor.id);if(descriptor.version!==1)throw new ApiError(404,'PUBLICATION_UNAVAILABLE');
  const installed=await this.installedDescriptor(c,descriptor.id);
  if(installed){
   if(!this.supportsInstalled(installed)||!isDeepStrictEqual(descriptor,installed)||
      !allowedRights(installed.rights,'display')||!allowedRights(installed.rights,'export'))throw new ApiError(404,'PUBLICATION_UNAVAILABLE');
   const model=await this.installedBytes(c,installed,false,signal);
   if(!model)throw new ApiError(404,'PUBLICATION_UNAVAILABLE');
   await this.writer.assertLive();
   await this.owner.assertDatabase(c);
   await this.writer.assertLive();
   return model;
  }
  const result=await c.query('SELECT descriptor,object_key FROM workspace_furnishing_versions WHERE workspace_id=$1 AND tenant_id=$2 AND user_id=$3 AND id=$4 AND version=$5 FOR SHARE',[workspaceId,tenantId,userId,descriptor.id,descriptor.version]);
  const row=result.rows[0] as {descriptor:WorkspaceFurnishingDescriptor;object_key:string}|undefined;
  if(result.rowCount!==1||!row||!isDeepStrictEqual(row.descriptor,descriptor)||!allowedRights(descriptor.rights,'display')||!allowedRights(descriptor.rights,'export'))throw new ApiError(404,'PUBLICATION_UNAVAILABLE');
  const prefix=`${tenantId}/workspace-furnishing-intake/${workspaceId}/`,suffix=row.object_key.startsWith(prefix)?row.object_key.slice(prefix.length).split('/'):[];
  if(!this.portableImportKey(tenantId,row.object_key)&&(suffix.length!==2||!/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(suffix[0]!)||suffix[1]!==descriptor.model.sha256))throw new ApiError(404,'PUBLICATION_UNAVAILABLE');
  signal?.throwIfAborted();let bytes:Buffer;try{if(signal&&!this.blobs.getBounded)throw Error('BOUNDED_READ_UNAVAILABLE');bytes=Buffer.from(await (this.blobs.getBounded?this.blobs.getBounded(row.object_key,descriptor.model.bytes,signal):this.blobs.get(row.object_key,signal)));}catch{throw new ApiError(404,'PUBLICATION_UNAVAILABLE');}signal?.throwIfAborted();
  if(bytes.length!==descriptor.model.bytes||sha256(bytes)!==descriptor.model.sha256||!allowedRights(descriptor.rights,'display')||!allowedRights(descriptor.rights,'export'))throw new ApiError(404,'PUBLICATION_UNAVAILABLE');
  await this.writer?.assertLive();await this.owner.assertDatabase(c);await this.writer?.assertLive();
  if(!allowedRights(descriptor.rights,'display')||!allowedRights(descriptor.rights,'export'))throw new ApiError(404,'PUBLICATION_UNAVAILABLE');
  return {bytes,mime:descriptor.model.mime,sha256:descriptor.model.sha256};
 }
 async work(pool:Pool,hooks?:{afterClaim?:()=>void|Promise<void>;onSpawn?:(child:ChildProcess)=>void;writerFd?:number}){
  await this.writer?.assertLive();const fence=await pool.connect();let locked=false,broken=false;try{await fence.query('SELECT pg_advisory_lock_shared(82002)');locked=true;await this.writer?.assertLive();return await this.workLocked(fence,hooks);}catch(error){broken=true;throw error;}finally{if(locked)try{const result=await fence.query('SELECT pg_advisory_unlock_shared(82002) AS unlocked');if(result.rows[0]?.unlocked!==true)broken=true;}catch{broken=true;}fence.release(broken);}
 }
 private async workLocked(c:PoolClient,hooks?:{afterClaim?:()=>void|Promise<void>;onSpawn?:(child:ChildProcess)=>void;writerFd?:number}){
  const transact=async<T>(fn:()=>Promise<T>)=>{await c.query('BEGIN');try{const value=await fn();await this.writer?.assertLive();await c.query('COMMIT');return value;}catch(error){await c.query('ROLLBACK');throw error;}};const token=randomUUID(),writer=this.writer,clearWriter=writer?',worker_generation=NULL,worker_root_device=NULL,worker_root_inode=NULL,worker_lock_device=NULL,worker_lock_inode=NULL':'';
  const row=await transact(async()=>{await this.owner.assertDatabase(c);const result=await c.query("SELECT * FROM workspace_furnishing_intakes WHERE workspace_id=$1 AND tenant_id=$2 AND user_id=$3 AND phase IN ('validating','cancelling') AND worker_token IS NULL ORDER BY created_at FOR UPDATE SKIP LOCKED LIMIT 1",[this.owner.workspaceId,this.owner.tenantId,this.owner.principalId]);if(!result.rowCount)return undefined;const value=result.rows[0] as Row;if(writer){const w=writer.identity;await c.query('UPDATE workspace_furnishing_intakes SET worker_token=$3,worker_generation=$4,worker_root_device=$5,worker_root_inode=$6,worker_lock_device=$7,worker_lock_inode=$8,updated_at=now() WHERE workspace_id=$1 AND id=$2',[this.owner.workspaceId,value.id,token,w.runtimeGeneration,w.rootDevice,w.rootInode,w.lockDevice,w.lockInode]);}else await c.query('UPDATE workspace_furnishing_intakes SET worker_token=$3,updated_at=now() WHERE workspace_id=$1 AND id=$2',[this.owner.workspaceId,value.id,token]);return value;});if(!row)return false;await hooks?.afterClaim?.();
  let fit:WorkspaceFitReceipt|undefined;
  let retainedOriginal=false,error:unknown,cleanup=row.phase==='cancelling',prepared:{key:string;model:typeof row.declaration.model}|undefined;
  if(!cleanup)try{
   const receipt=this.receipt(row),bytes=Buffer.from(await this.blobs.get(receipt.key));await this.writer?.assertLive();
   const infoStand=row.declaration.preparationPolicy===INFO_STAND_PREPARATION_POLICY;
   const bench=row.declaration.preparationPolicy===BENCH_BASECOLOR_PREPARATION_POLICY;
   const dynamicPreparation=infoStand||bench;
   const workerHooks={...hooks,...(writer?{writerFd:writer.writerFd}:{})},source=row.declaration.model;
   if(infoStand){
    if(!this.supportsInfoStandPreparation()||!this.admittedDeclaration(row.declaration))throw new ApiError(422,'INFO_STAND_PREPARATION_UNSAFE');
    if(bytes.length!==source.bytes||sha256(bytes)!==source.sha256)throw new ApiError(422,'UPLOAD_INTEGRITY');
    const staged=await transact(async()=>{
     await this.owner.assertDatabase(c);
     const existing=await c.query('SELECT recipe,producing_manifest_sha256 FROM workspace_frame_preparations WHERE workspace_id=$1 AND intake_id=$2 FOR UPDATE',[this.owner.workspaceId,row.id]);
     if(existing.rowCount===0)return false;
     if(existing.rowCount!==1||existing.rows[0].recipe!==INFO_STAND_PREPARATION_POLICY||
        existing.rows[0].producing_manifest_sha256!==writer?.identity.payloadManifestSHA256)throw new ApiError(409,'INFO_STAND_PREPARATION_PRODUCER_MISMATCH');
     return true;
    });
    try{
     await validateWorkspaceFurnishingGlb(source,bytes,workerHooks);
     if(staged)throw new ApiError(409,'INFO_STAND_PREPARATION_PRODUCER_MISMATCH');
     retainedOriginal=true;
    }catch(e){if(!(e instanceof ApiError)||e.code!=='FORMAT_REJECTED')throw e;}
   }
   if(row.declaration.preparationPolicy&&!retainedOriginal){
    const recipe=row.declaration.preparationPolicy;
    const unsafeCode=bench?'BENCH_BASECOLOR_PREPARATION_UNSAFE':infoStand?'INFO_STAND_PREPARATION_UNSAFE':'FRAME_PREPARATION_UNSAFE';
    let result:Buffer,renderable:typeof source;
    if(bench){
     if(!this.supportsBenchBaseColorPreparation()||!this.admittedDeclaration(row.declaration))throw new ApiError(422,unsafeCode);
     if(!isDeclaredFurnishingPreparationOwner(row.declaration.rights)||!allowedRights(row.declaration.rights,'display'))throw new ApiError(403,'BENCH_BASECOLOR_PREPARATION_RIGHTS_DENIED');
     let legacySource=false;
     try{await validateWorkspaceFurnishingGlb(source,bytes,workerHooks);}
     catch(e){if(!(e instanceof ApiError)||e.code!=='FORMAT_REJECTED')throw e;legacySource=true;}
     result=await prepareBenchBaseColorInWorker(bytes,workerHooks,legacySource);
     renderable={mime:source.mime,bytes:result.length,sha256:sha256(result)};
    }else if(infoStand){
     if(!isDeclaredFurnishingPreparationOwner(row.declaration.rights)||!allowedRights(row.declaration.rights,'display'))throw new ApiError(403,'INFO_STAND_PREPARATION_RIGHTS_DENIED');
     result=await prepareInfoStandInWorker(bytes,workerHooks);
     renderable={mime:source.mime,bytes:result.length,sha256:sha256(result)};
    }else{
     const pair=verifiedPreparationPair(source);
     if(!pair||!this.supportsFramePreparation())throw new ApiError(422,unsafeCode);
     result=await prepareFrameInWorker(bytes,workerHooks);renderable=pair.renderable;
    }
    try{await validateWorkspaceFurnishingGlb(renderable,result,workerHooks);}catch(e){if(e instanceof ApiError&&e.code==='FORMAT_REJECTED')throw new ApiError(422,unsafeCode);throw e;}
    const key=`${this.owner.tenantId}/workspace-furnishing-intake/${this.owner.workspaceId}/${row.id}/${renderable.sha256}`;
    await transact(async()=>{
     await this.owner.assertDatabase(c);const current=await c.query('SELECT * FROM workspace_furnishing_intakes WHERE workspace_id=$1 AND id=$2 AND worker_token=$3 FOR UPDATE',[this.owner.workspaceId,row.id,token]);
     if(current.rowCount!==1)throw Error('FURNISHING_WORKER_OWNERSHIP');this.checkClaim(current.rows[0] as Row,token);
     if(current.rows[0].phase!=='validating'||canonical(current.rows[0].declaration)!==canonical(row.declaration)||canonical(this.receipt(current.rows[0] as Row))!==canonical(receipt))throw Error('FURNISHING_WORKER_OWNERSHIP');
     await c.query(`INSERT INTO workspace_frame_preparations(workspace_id,tenant_id,user_id,intake_id,furnishing_id,furnishing_version,source_key,source_bytes,source_sha256,renderable_key,renderable_bytes,renderable_sha256,recipe,state${dynamicPreparation?',producing_manifest_sha256':''})
      VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'staged'${dynamicPreparation?',$14':''}) ON CONFLICT(workspace_id,intake_id) DO NOTHING`,[this.owner.workspaceId,this.owner.tenantId,this.owner.principalId,row.id,row.furnishing_id,row.furnishing_version,receipt.key,source.bytes,source.sha256,key,renderable.bytes,renderable.sha256,recipe,...(dynamicPreparation?[writer!.identity.payloadManifestSHA256]:[])]);
     const existing=await c.query('SELECT * FROM workspace_frame_preparations WHERE workspace_id=$1 AND intake_id=$2 FOR UPDATE',[this.owner.workspaceId,row.id]);const stage=existing.rows[0];
     if(existing.rowCount!==1||stage.state!=='staged'||stage.tenant_id!==this.owner.tenantId||stage.user_id!==this.owner.principalId||stage.furnishing_id!==row.furnishing_id||stage.furnishing_version!==row.furnishing_version||stage.source_key!==receipt.key||stage.source_sha256!==source.sha256||Number(stage.source_bytes)!==source.bytes||stage.renderable_key!==key||stage.renderable_sha256!==renderable.sha256||Number(stage.renderable_bytes)!==renderable.bytes||stage.recipe!==recipe||(dynamicPreparation&&stage.producing_manifest_sha256!==writer?.identity.payloadManifestSHA256))throw Error('FURNISHING_WORKER_OWNERSHIP');
    });
    await this.writer?.assertLive();if(!this.blobs.putDurable)throw new ApiError(503,'FURNISHING_VALIDATION_UNAVAILABLE');await this.blobs.putDurable(key,result);
    const stored=Buffer.from(await this.blobs.get(key));if(stored.length!==renderable.bytes||sha256(stored)!==renderable.sha256)throw new ApiError(422,unsafeCode);
    prepared={key,model:renderable};
   }else if(!retainedOriginal){
    const model=row.declaration.model;
    const railProfile=this.fitProfileFor(row.declaration);
    if(railProfile){
     if(!this.admittedDeclaration(row.declaration))throw new ApiError(422,'FURNISHING_FIT_UNSUPPORTED');
     const geometry=await validateWorkspaceFurnishingGlb(model,bytes,workerHooks,railProfile);
     fit={version:1,sourceSha256:model.sha256,sourceBytes:model.bytes,geometry};
    }else await validateWorkspaceFurnishingGlb(model,bytes,workerHooks);
   }
   const state=await transact(async()=>{await this.owner.assertDatabase(c);return c.query(writer?'SELECT * FROM workspace_furnishing_intakes WHERE workspace_id=$1 AND id=$2 AND worker_token=$3':'SELECT phase FROM workspace_furnishing_intakes WHERE workspace_id=$1 AND id=$2 AND worker_token=$3',[this.owner.workspaceId,row.id,token]);});
   if(state.rowCount!==1)throw Error('FURNISHING_WORKER_OWNERSHIP');this.checkClaim(state.rows[0] as Row,token);if(state.rows[0].phase==='cancelling')cleanup=true;
  }catch(e){error=e;}
  if(!cleanup){await transact(async()=>{
   await this.owner.assertDatabase(c);const result=await c.query('SELECT * FROM workspace_furnishing_intakes WHERE workspace_id=$1 AND id=$2 AND worker_token=$3 FOR UPDATE',[this.owner.workspaceId,row.id,token]);
   if(result.rowCount!==1)throw Error('FURNISHING_WORKER_OWNERSHIP');const current=result.rows[0] as Row;this.checkClaim(current,token);if(current.phase==='cancelling'){cleanup=true;return;}if(current.phase!=='validating')throw Error('FURNISHING_WORKER_OWNERSHIP');
   if(!error&&prepared&&current.declaration.preparationPolicy===INFO_STAND_PREPARATION_POLICY&&!allowedRights(current.declaration.rights,'display'))error=new ApiError(403,'INFO_STAND_PREPARATION_RIGHTS_DENIED');
   if(!error&&prepared&&current.declaration.preparationPolicy===BENCH_BASECOLOR_PREPARATION_POLICY&&
      !allowedRights(current.declaration.rights,'display'))error=new ApiError(403,'BENCH_BASECOLOR_PREPARATION_RIGHTS_DENIED');
   if(error){const code=error instanceof ApiError?error.code:'FURNISHING_VALIDATION_UNAVAILABLE',retryable=!(error instanceof ApiError)||error.code==='FURNISHING_VALIDATION_UNAVAILABLE';await c.query(`UPDATE workspace_furnishing_intakes SET phase='failed',error=$4,retryable=$5,worker_token=NULL${clearWriter},updated_at=now() WHERE workspace_id=$1 AND id=$2 AND worker_token=$3`,[this.owner.workspaceId,row.id,token,{code},retryable]);return;}
   if(!this.admittedDeclaration(current.declaration)||canonical(current.declaration)!==canonical(row.declaration)||current.furnishing_id!==row.furnishing_id||current.furnishing_version!==row.furnishing_version||canonical(this.receipt(current))!==canonical(this.receipt(row))|| (!!current.declaration.preparationPolicy&&!retainedOriginal)!==!!prepared||this.fitProfileFor(current.declaration)!==fit?.geometry.profile)throw Error('FURNISHING_WORKER_OWNERSHIP');
   const {requestId:_requestId,preparationPolicy:_policy,fitProfile:_fitProfile,...fields}=current.declaration;void _requestId;void _policy;void _fitProfile;
   const descriptor={id:current.furnishing_id,version:current.furnishing_version,...fields,model:prepared?.model??fields.model,...(fit?{fit}:{})};
   await c.query('INSERT INTO workspace_furnishing_versions(workspace_id,tenant_id,user_id,id,version,descriptor,object_key) VALUES($1,$2,$3,$4,$5,$6,$7)',[this.owner.workspaceId,this.owner.tenantId,this.owner.principalId,current.furnishing_id,current.furnishing_version,descriptor,prepared?.key??this.receipt(current).key]);
   if(prepared){const linked=await c.query("UPDATE workspace_frame_preparations SET state='registered' WHERE workspace_id=$1 AND intake_id=$2 AND state='staged' AND renderable_key=$3 RETURNING intake_id",[this.owner.workspaceId,row.id,prepared.key]);if(linked.rowCount!==1)throw Error('FURNISHING_WORKER_OWNERSHIP');}
   await c.query(`UPDATE workspace_furnishing_intakes SET phase='registered',worker_token=NULL${clearWriter},updated_at=now() WHERE workspace_id=$1 AND id=$2 AND worker_token=$3`,[this.owner.workspaceId,row.id,token]);
  });}
  if(cleanup){
   const stage=await transact(async()=>{
    await this.owner.assertDatabase(c);const current=await c.query("SELECT * FROM workspace_furnishing_intakes WHERE workspace_id=$1 AND id=$2 AND worker_token=$3 AND phase='cancelling' FOR UPDATE",[this.owner.workspaceId,row.id,token]);
    if(current.rowCount!==1)throw Error('FURNISHING_WORKER_OWNERSHIP');this.checkClaim(current.rows[0] as Row,token);
    if(!row.declaration.preparationPolicy)return undefined;
    const staged=await c.query('SELECT * FROM workspace_frame_preparations WHERE workspace_id=$1 AND intake_id=$2 FOR UPDATE',[this.owner.workspaceId,row.id]);
    if(staged.rowCount===0)return undefined;
    const p=staged.rows[0],renderable=this.preparedModel(row,p),source=row.declaration.model;
    if(staged.rowCount!==1||!renderable||p.state!=='staged'||p.tenant_id!==this.owner.tenantId||p.user_id!==this.owner.principalId||p.recipe!==row.declaration.preparationPolicy||p.furnishing_id!==row.furnishing_id||p.furnishing_version!==row.furnishing_version||p.source_key!==this.receipt(row).key||p.source_sha256!==source.sha256||Number(p.source_bytes)!==source.bytes||p.renderable_key!==`${this.owner.tenantId}/workspace-furnishing-intake/${this.owner.workspaceId}/${row.id}/${renderable.sha256}`)throw Error('FURNISHING_WORKER_OWNERSHIP');return p;
   });
   let failed=false;const key=`${this.owner.tenantId}/workspace-furnishing-intake/${this.owner.workspaceId}/${row.id}/${row.declaration.model.sha256}`;
   for(const target of [stage?.renderable_key,key].filter((value):value is string=>typeof value==='string')){
    await writer?.assertLive();try{if(row.declaration.preparationPolicy){if(!this.blobs.removeDurable)throw Error('FURNISHING_VALIDATION_UNAVAILABLE');await this.blobs.removeDurable(target);}else await this.blobs.remove(target);}catch(e){if(row.declaration.preparationPolicy||!(e&&typeof e==='object'&&'code'in e&&e.code==='ENOENT'))failed=true;}
   }
   await transact(async()=>{
    await this.owner.assertDatabase(c);const current=await c.query("SELECT * FROM workspace_furnishing_intakes WHERE workspace_id=$1 AND id=$2 AND worker_token=$3 AND phase='cancelling' FOR UPDATE",[this.owner.workspaceId,row.id,token]);
    if(current.rowCount!==1)throw Error('FURNISHING_WORKER_OWNERSHIP');this.checkClaim(current.rows[0] as Row,token);
    if(!failed&&stage){const deleted=await c.query("DELETE FROM workspace_frame_preparations WHERE workspace_id=$1 AND intake_id=$2 AND state='staged' RETURNING intake_id",[this.owner.workspaceId,row.id]);if(deleted.rowCount!==1)throw Error('FURNISHING_WORKER_OWNERSHIP');}
    const result=await c.query(`UPDATE workspace_furnishing_intakes SET phase=CASE WHEN $4 THEN 'cancelling' ELSE 'cancelled' END,worker_token=NULL${clearWriter},updated_at=now() WHERE workspace_id=$1 AND id=$2 AND worker_token=$3 AND phase='cancelling' RETURNING id`,[this.owner.workspaceId,row.id,token,failed]);if(result.rowCount!==1)throw Error('FURNISHING_WORKER_OWNERSHIP');
   });
  }
  return true;
 }
}
