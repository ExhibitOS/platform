// SPDX-License-Identifier: AGPL-3.0-or-later
import {randomUUID} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {FastifyInstance,FastifyRequest} from 'fastify';
import {parseStaticJson} from '../../web/src/static-json.mjs';
import {ApiError,type Auth} from './auth.ts';
import {isIssuedNativeLocalExport,type NativeLocalExportContext} from './native-oex-provenance.ts';
import {matchesOrdinaryBakeProof,ordinaryBakeSha,ordinaryBakeUuid,type OrdinaryBakeJob,type OrdinaryBakeSettlement} from './native-ordinary-bake-proof.ts';
import type {Publications} from './publication.ts';
import {etag,requiredMatch,type Studio} from './studio.ts';

const maxLifetimeMs=15*60*1000;
const phaseLimitMs=10_000;
const bodyLimit=4096;
const unavailable=()=>new ApiError(409,'NATIVE_ORDINARY_BAKE_UNAVAILABLE');
const invalid=()=>new ApiError(400,'INVALID_INPUT');

export interface NativeOrdinaryBakeContext {
 readonly owner:NativeLocalExportContext;
 readonly runtimeGeneration:string;
 readonly runtimeManifestSha256:string;
 readonly signal:AbortSignal;
 assertLive(signal:AbortSignal):Promise<void>;
}
const keys=new WeakMap<NativeOrdinaryBakeContext,Buffer>();

/** Issued at the verified Native bootstrap. The secret never travels in HTTP. */
export function bindNativeOrdinaryBakeContext(context:NativeOrdinaryBakeContext,secret:Uint8Array):NativeOrdinaryBakeContext{
 if(!isIssuedNativeLocalExport(context.owner)||!ordinaryBakeUuid.test(context.runtimeGeneration)||
    !ordinaryBakeSha.test(context.runtimeManifestSha256)||!(context.signal instanceof AbortSignal)||
    context.signal.aborted||typeof context.assertLive!=='function'||!(secret instanceof Uint8Array)||secret.byteLength!==32)throw unavailable();
 const issued=Object.freeze({...context});
 const key=Buffer.from(secret);
 keys.set(issued,key);
 context.signal.addEventListener('abort',()=>{key.fill(0);keys.delete(issued);},{once:true});
 return issued;
}

export function isIssuedNativeOrdinaryBakeContext(context:NativeOrdinaryBakeContext){return keys.has(context);}

function exact(value:unknown,fields:string[]):value is Record<string,unknown>{
 return !!value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).length===fields.length&&fields.every(key=>Object.hasOwn(value,key));
}

function parseRequest(request:FastifyRequest){
 const {tenantId,id:exhibitionId}=request.params as {tenantId:string;id:string};
 const uuid=(value:unknown):value is string=>typeof value==='string'&&ordinaryBakeUuid.test(value);
 const sha=(value:unknown):value is string=>typeof value==='string'&&ordinaryBakeSha.test(value);
 const integer=(value:unknown,min:number):value is number=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=min;
 if(!uuid(tenantId)||!uuid(exhibitionId))throw invalid();
 const body=request.body as Record<string,unknown>|null;
 const phase=body?.phase;
 const fields=['version','phase','jobId','requestId','publicationId','revisionSha256','savedDraftId','savedRevision','savedEditVersion','expiresAtMs','proof'];
 if(phase==='settle')fields.push('reservationId','indexSha256','bodySha256','manifestSha256','settlement');
 if((phase!=='prepare'&&phase!=='settle')||!exact(body,fields)||body.version!==1||
    !uuid(body.jobId)||!uuid(body.requestId)||!uuid(body.publicationId)||!uuid(body.savedDraftId)||
    !sha(body.revisionSha256)||!sha(body.proof)||!integer(body.savedRevision,1)||
    !integer(body.savedEditVersion,0)||!integer(body.expiresAtMs,1))throw invalid();
 const ifMatch=requiredMatch(request.headers['if-match']);
 if(ifMatch.length>90)throw invalid();
 const job:OrdinaryBakeJob={exhibitionId,jobId:body.jobId,requestId:body.requestId,publicationId:body.publicationId,
  revisionSha256:body.revisionSha256,ifMatch,savedDraftId:body.savedDraftId,
  savedRevision:body.savedRevision,savedEditVersion:body.savedEditVersion,expiresAtMs:body.expiresAtMs};
 let final:OrdinaryBakeSettlement|undefined;
 if(phase==='settle'){
  const {reservationId,indexSha256,bodySha256,manifestSha256,settlement}=body;
  if(!uuid(reservationId)||!sha(indexSha256)||!sha(bodySha256)||!sha(manifestSha256)||settlement!=='complete')throw invalid();
  final={reservationId,indexSha256,bodySha256,manifestSha256,settlement};
 }
 return {tenantId,job,final,proof:body.proof};
}

type Dependencies={auth:Auth;context:NativeOrdinaryBakeContext;studio:Studio;publications:Publications;
 guard:(request:FastifyRequest,mutate:boolean)=>void;token:(request:FastifyRequest)=>string|undefined};
type Reservation={id:string;sessionId:string;job:OrdinaryBakeJob;used:boolean};

/** Private current-head check before capture and after the parent's staging ACK.
 * Native owns ACK, filesystem verification, final receipt, and promotion. */
export function registerNativeOrdinaryBakeHttp(app:FastifyInstance,{auth,context,studio,publications,guard,token}:Dependencies){
 const key=keys.get(context);
 if(!key)throw unavailable();
 const {owner,signal,runtimeGeneration,runtimeManifestSha256}=context;
 const scope={workspaceId:owner.workspaceId,tenantId:owner.tenantId,principalId:owner.principalId,runtimeGeneration,runtimeManifestSha256};
 const reservations=new Map<string,Reservation>();
 let closing=false;
 const close=()=>{closing=true;reservations.clear();key.fill(0);keys.delete(context);};
 signal.addEventListener('abort',close,{once:true});
 app.addHook('preClose',async()=>close());
 app.addHook('onClose',async()=>signal.removeEventListener('abort',close));

 app.register(async scoped=>{
  scoped.removeContentTypeParser('application/json');
  scoped.addContentTypeParser('application/json',{parseAs:'buffer',bodyLimit},(_request,body,done)=>{
   try{done(null,parseStaticJson(body as Buffer,bodyLimit));}catch{done(invalid());}
  });
  scoped.post('/api/v1/tenants/:tenantId/studio/exhibitions/:id/native-ordinary-bake',{bodyLimit},async(request,reply)=>{
   guard(request,true);
   reply.header('cache-control','no-store');
   const {tenantId,job,final,proof}=parseRequest(request);
   const deadlineMs=Math.min(job.expiresAtMs,Date.now()+phaseLimitMs);
   const disconnected=new AbortController();
   const phase=AbortSignal.any([signal,disconnected.signal,AbortSignal.timeout(Math.max(0,deadlineMs-Date.now()))]);
   const current=()=>{
    const now=Date.now();
    if(closing||phase.aborted||request.raw.aborted||reply.raw.destroyed||deadlineMs<=now||job.expiresAtMs>now+maxLifetimeMs)throw unavailable();
    return now;
   };
   current();
   if(tenantId!==scope.tenantId||!matchesOrdinaryBakeProof(key,scope,job,proof,final))throw new ApiError(403,'FORBIDDEN');
   const csrf=request.headers['x-csrf-token'];
   let created:Reservation|undefined;
   let sessionExpiry=0;
   const disconnect=()=>disconnected.abort();
   const closed=()=>{if(!reply.raw.writableFinished)disconnect();};
   request.raw.once('aborted',disconnect);
   reply.raw.once('close',closed);
   let stop=()=>{};
   const stopped=new Promise<never>((_resolve,reject)=>{
    stop=()=>reject(unavailable());
    phase.addEventListener('abort',stop,{once:true});
   });
   stopped.catch(()=>{});
   const checkLive=()=>Promise.race([stopped,context.assertLive(phase)]);
   try{
    const result=await auth.requestForNativeOrdinaryBake(token(request),tenantId,typeof csrf==='string'?csrf:undefined,{signal:phase,deadlineMs},async(c,s)=>{
     sessionExpiry=Date.parse(s.expiresAt);
     const assertCurrent=()=>{
      const now=current();
      if(s.tenantId!==scope.tenantId||s.userId!==scope.principalId||!Number.isFinite(sessionExpiry)||sessionExpiry<=now)throw unavailable();
      return now;
     };
     assertCurrent();
     await checkLive();
     await owner.assertDatabase(c);
     const saved=await studio.access(c,s,job.exhibitionId);
     if(saved.studio_owner_user_id!==s.userId||saved.revision!==job.savedRevision||saved.metadata.id!==job.savedDraftId||
        saved.metadata.editVersion!==job.savedEditVersion||etag(saved.revision,saved.metadata)!==job.ifMatch)throw new ApiError(412,'REMOTE_CONFLICT');
     const publication=await publications.existingRequest(c,s,job.exhibitionId,job.requestId,job.ifMatch);
     if(publication?.status!=='published'||publication.publicationId!==job.publicationId||publication.revisionSha256!==job.revisionSha256)throw unavailable();
     await checkLive();
     const now=assertCurrent();
     for(const [id,reservation] of reservations)if(reservation.job.expiresAtMs<=now)reservations.delete(id);
     const found=reservations.get(job.jobId);
     if(final){
      if(!found||found.used||found.id!==final.reservationId||found.sessionId!==s.id||!isDeepStrictEqual(found.job,job))throw unavailable();
      found.used=true;
      return {version:1,state:'settled',jobId:job.jobId,runtimeGeneration,publicationId:job.publicationId,revisionSha256:job.revisionSha256,...final};
     }
     if(found||reservations.size>=64)throw unavailable();
     created={id:randomUUID(),sessionId:s.id,job,used:false};
     reservations.set(job.jobId,created);
     return {version:1,state:'prepared',jobId:job.jobId,runtimeGeneration,publicationId:job.publicationId,revisionSha256:job.revisionSha256,reservationId:created.id,expiresAtMs:job.expiresAtMs};
    });
    if(current()>=sessionExpiry)throw unavailable();
    await checkLive();
    if(current()>=sessionExpiry)throw unavailable();
    const body=JSON.stringify(result);
    return reply.type('application/json; charset=utf-8').header('content-length',Buffer.byteLength(body)).send(body);
   }catch(error){
    if(created&&reservations.get(job.jobId)===created)reservations.delete(job.jobId);
    throw error;
   }finally{
    request.raw.off('aborted',disconnect);
    reply.raw.off('close',closed);
    phase.removeEventListener('abort',stop);
   }
  });
 });
}
