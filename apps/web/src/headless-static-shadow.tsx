// SPDX-License-Identifier: AGPL-3.0-or-later
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import * as three from 'three';
import {type StaticShadowRole} from '@exhibitos/studio-contract';
import {GeometryPreview} from './GeometryPreview';
import {loadOwnedStaticShadowCapturePublication,verifiedStaticShadowPublication} from './static-publication-source';
import {selectedExhibitionViewerBudget} from './viewer/exhibition-budget';
import {createStaticShadowRealization,type StaticShadowCaptureProgress} from './viewer/static-shadow-realization';
import {planMountedStaticShadowWitnesses} from './viewer/static-shadow-capture-witnesses';
import {ownedStaticShadowStageFetch} from './viewer/static-shadow-stage-fetch';
import type {StaticShadowArtworkRole} from './viewer/static-shadow-artwork-demand';
import type {MountedStaticShadowDepthRequest} from './viewer/static-shadow-mounted-depth';
import {openPrivateStaticShadowCompanions} from './viewer/private-static-shadow-companions';
import {StaticShadowCaptureFailure,type StaticShadowCaptureFailureStage,type StaticShadowCaptureDeclineStage} from './viewer/static-shadow-capture-failure';
import {parseStaticShadowArtworkDeclineDetail,type StaticShadowArtworkDeclineDetail} from './viewer/static-shadow-artwork-diagnostic';

type Document=Parameters<typeof verifiedStaticShadowPublication>[1];
type Realization=Parameters<typeof createStaticShadowRealization<Document>>;
type DepthPlan=Omit<MountedStaticShadowDepthRequest,'signal'|'current'|'consume'|'started'|'settled'|'sourceFor'|'fitted'|'nonblocking'|'declined'|'reserve'>;

export type ShadowCapturePlan=Readonly<{
  baseManifestSha256:string;
  roles:Realization[1];
  artwork:readonly StaticShadowArtworkRole[];
  nonblocking?:readonly Extract<StaticShadowRole,{outcome:'excluded'}>[];
  depth:DepthPlan;
}>;

export type ShadowCaptureDecline='admission'|'allocation'|'mounted-witness'|'quality-tier'|'depth-declined'|
  StaticShadowCaptureDeclineStage;

type ShadowCaptureOwner=Readonly<{
  signal:AbortSignal;
  current:()=>boolean;
  artworkDeclineDiagnostics?:true;
  declined?:(reason:ShadowCaptureDecline,detail?:StaticShadowArtworkDeclineDetail)=>void;
  reserve:MountedStaticShadowDepthRequest['reserve'];
  read:Parameters<typeof openPrivateStaticShadowCompanions>[3]['read'];
}>;


let mounting=false;

/** The export owner transports only the independently computed plan data.
 * Mounted roots and the fixed classifier are bound inside the browser. */
export async function captureOwnedExportShadow(input:ShadowCapturePlan,owner:ShadowCaptureOwner) {
  const decline=(reason:ShadowCaptureDecline)=>{
    owner.declined?.(reason);
    return undefined;
  };
  if(mounting||!owner.current()||owner.signal.aborted)return decline('admission');
  let plan:ShadowCapturePlan;
  try{plan=structuredClone(input);}catch{return decline('admission');}
  if(!plan?.depth?.geometryPolicy||!plan.depth.projection||!plan.depth.spot||!plan.depth.limits||!plan.depth.source||
    !Array.isArray(plan.roles)||!Array.isArray(plan.artwork)||!Array.isArray(plan.depth.expected)||
    plan.nonblocking!==undefined&&!Array.isArray(plan.nonblocking)||
    !/^[a-f0-9]{64}$/.test(plan.baseManifestSha256))return decline('admission');
  const {geometryPolicy,projection,spot}=plan.depth;
  if(geometryPolicy.beamHalfAngle!==spot.angle||geometryPolicy.projectionAspect!==projection.projectionAspect||
    geometryPolicy.projectionHalfAngle!==projection.projectionHalfAngle)return decline('admission');
  const {width,height}=plan.depth.limits;
  const bytes=4*width*height;
  if(!Number.isSafeInteger(width)||width<1||!Number.isSafeInteger(height)||height<1||
    !Number.isSafeInteger(bytes)||bytes>25*1024*1024)return decline('allocation');
  const outputLease=owner.reserve(bytes);
  if(!outputLease)return decline('allocation');
  mounting=true;
  const lifetime=new AbortController();
  let deadline:AbortSignal|undefined, signal:AbortSignal|undefined;
  let phase:Exclude<StaticShadowCaptureFailureStage,'DEADLINE'>='INPUT';
  let lastProgress:StaticShadowCaptureProgress|undefined;
  let producerDisposalUnconfirmed=false;
  let depthDecline:ShadowCaptureDecline|undefined;
  let artworkDecline:StaticShadowArtworkDeclineDetail|undefined;
  let artworkDeclineCurrent:(()=>boolean)|undefined;
  let pixels:Uint8Array|undefined;
  let transferred=false;
  let fittedHandoffCurrent:(()=>boolean)|undefined;
  const externalSignal=owner.signal,externalCurrent=owner.current;
  let cleanup:(()=>void|Promise<void>)|undefined;
  const close=()=>{
    if(!pixels)return;
    pixels.fill(0);
    pixels=undefined;
    outputLease.release();
  };
  const execute=async()=>{
    deadline=AbortSignal.timeout(30000);
    const captureSignal=AbortSignal.any([owner.signal,lifetime.signal,deadline]);
    signal=captureSignal;
    const current=()=>!captureSignal.aborted&&owner.current();
    let stageReadFailed=false;
    phase='SOURCE';
    const stageFetch=ownedStaticShadowStageFetch(captureSignal,current,()=>{stageReadFailed=true;});
    const verifyStageRead=()=>{
      captureSignal.throwIfAborted();
      if(!current()||stageReadFailed)throw new StaticShadowCaptureFailure('SOURCE');
    };
    const publication=await loadOwnedStaticShadowCapturePublication(stageFetch);
    const source=Object.freeze({...plan.depth.source});
    verifyStageRead();
    const base=await openPrivateStaticShadowCompanions(publication,source,plan.baseManifestSha256,
      {signal:captureSignal,current,read:(path,maxBytes,readSignal)=>owner.read(path,maxBytes,readSignal)});
    verifyStageRead();
    if(base?.status!=='absent')throw new StaticShadowCaptureFailure('SOURCE');
    phase='MOUNTED_PLAN';
    const binding=await planMountedStaticShadowWitnesses(three,plan,publication.exhibition,current,{
      publication,signal:captureSignal,
    });
    verifyStageRead();
    if(!binding)return decline('mounted-witness');
    if(binding.fitted){
      const stillBase=await openPrivateStaticShadowCompanions(publication,source,plan.baseManifestSha256,
        {signal:captureSignal,current,read:(path,maxBytes,readSignal)=>owner.read(path,maxBytes,readSignal)});
      verifyStageRead();
      if(stillBase?.status!=='absent'||!binding.fitted.current())throw new StaticShadowCaptureFailure('SOURCE');
      fittedHandoffCurrent=binding.fitted.handoffCurrent;
    }
    phase='MOUNT_RUNTIME';
    const local=publication.local!;
    const {budget}=selectedExhibitionViewerBudget(publication.exhibition,plan.depth.quality==='compact'?'compact':'desktop',{
      deviceMemory:(navigator as Navigator & {deviceMemory?:number}).deviceMemory,
      pixelRatio:devicePixelRatio,coarsePointer:matchMedia('(pointer: coarse)').matches,
      finePointer:matchMedia('(pointer: fine)').matches,
    });
    if((budget.maxTextureSize<=512)!==(plan.depth.quality==='compact'))return decline('quality-tier');
    type Outcome=Parameters<NonNullable<MountedStaticShadowDepthRequest['settled']>>[0]|'aborted'|'source-failed';
    let finish:((outcome:Outcome)=>void)|undefined;
    const settled=new Promise<Outcome>(resolve=>{finish=resolve;});
    const settle=(outcome:Outcome)=>{
      const resolve=finish;
      finish=undefined;
      resolve?.(outcome);
    };
    let captureStarted=false;
    let firstDecline:StaticShadowCaptureDeclineStage|undefined;
    let firstArtworkDecline:StaticShadowArtworkDeclineDetail|undefined;
    const recordDecline=(stage:StaticShadowCaptureDeclineStage,detail?:StaticShadowArtworkDeclineDetail)=>{
      if(!finish||!current()||firstDecline!==undefined)return;
      if(owner.artworkDeclineDiagnostics&&stage==='mount-artwork'&&detail!==undefined) {
        firstArtworkDecline=parseStaticShadowArtworkDeclineDetail(detail,plan.artwork.length);
        if(!firstArtworkDecline)throw new StaticShadowCaptureFailure('INPUT');
      }
      firstDecline=stage;
    };
    const request:MountedStaticShadowDepthRequest={
      ...plan.depth,source,signal:captureSignal,current,reserve:owner.reserve,nonblocking:binding.nonblocking,fitted:binding.fitted,
      started:()=>{
        if(!finish||!current())return;
        captureStarted=true;
        phase='DEPTH_READBACK';
      },
      settled:outcome=>{
        if(outcome==='unconfirmed')producerDisposalUnconfirmed=true;
        settle(outcome);
      },
      declined:stage=>{if(captureStarted)recordDecline(stage);},
      sourceFor:key=>{
        const witness=binding.witnesses.get(key);
        const role=realization.read()?.find(row=>row.key===key);
        if(role&&witness?.branch===role.branch)return {sha256:witness.sha256,roots:role.roots};
      },
      consume(value){
        if(!current()||pixels||value.width!==width||value.height!==height||value.pixels.length!==bytes)
          throw new StaticShadowCaptureFailure('DEPTH_READBACK');
        pixels=new Uint8Array(value.pixels);
      },
    };
    const realization=createStaticShadowRealization(publication.exhibition,plan.roles,current,
      {signal:captureSignal,roles:plan.artwork},request,{
        mountFailed:settle,
        progress:stage=>{if(finish)lastProgress=stage;},
        decline:recordDecline,
      });
    const host=document.createElement('main');
    host.style.cssText='width:960px;height:600px';
    document.body.append(host);
    cleanup=()=>host.remove();
    const root=createRoot(host);
    // Before readback starts, unmount can cancel the pending producer work.
    // Cleanup still waits for the mounted producer to confirm retirement.
    const abort=()=>{if(!captureStarted)settle('aborted');};
    cleanup=async()=>{
      captureSignal.removeEventListener('abort',abort);
      try{root.unmount();}finally{host.remove();}
      await realization.waitForRendererRetirement();
    };
    captureSignal.addEventListener('abort',abort,{once:true});
    if(captureSignal.aborted)abort();
    flushSync(()=>root.render(<GeometryPreview document={publication.exhibition} selection={null} session={null}
      appearance={()=>({baseColor:[.8,.8,.8],roughness:1,metalness:0})}
      publicSource={{publicationId:source.publicationId,revisionSha256:source.revisionSha256,
        assets:publication.assets,resources:publication.resources,materialMapBatch:publication.materialMapBatch,
        ...local,floorFetcher:stageFetch,detailPublication:publication}}
      viewerBudget={budget}
      staticShadowRealization={realization}/>));
    const outcome=await settled;
    if(outcome==='unconfirmed')throw new StaticShadowCaptureFailure('RENDERER_DISPOSAL');
    verifyStageRead();
    if(outcome==='source-failed')throw new StaticShadowCaptureFailure('SOURCE');
    if(outcome==='mount-failed')throw new StaticShadowCaptureFailure('MOUNT_RUNTIME');
    if(outcome==='readback-failed')throw new StaticShadowCaptureFailure('DEPTH_READBACK');
    if(outcome==='declined'){
      depthDecline=firstDecline??(captureStarted?'depth-declined':
        realization.captureDepthWasClaimed()?'depth-not-started':'depth-unclaimed');
      if(firstArtworkDecline&&depthDecline==='mount-artwork'){
        // Keep a content check independent of the local lifetime, which is
        // deliberately aborted before the renderer retirement witness drains.
        const proof=verifiedStaticShadowPublication(publication,publication.exhibition,source);
        artworkDeclineCurrent=await proof?.pinContent();
        verifyStageRead();
        if(!base.current()||!artworkDeclineCurrent?.())throw new StaticShadowCaptureFailure('SOURCE');
        artworkDecline=firstArtworkDecline;
      }
      return;
    }
    if(outcome!=='complete'||!pixels)throw new StaticShadowCaptureFailure('DEPTH_READBACK');
    transferred=true;
    return {source,manifestSha256:plan.baseManifestSha256,quality:request.quality,
      light:request.spot.key,width,height,pixels,close};
  };
  let result:Awaited<ReturnType<typeof execute>>;
  let workFailure:{error:unknown}|undefined;
  try{result=await execute();}
  catch(error){
    const ownerAbort=owner.signal.aborted&&error instanceof DOMException&&error.name==='AbortError';
    const deadlineReached=deadline?.aborted&&signal?.reason===deadline.reason&&error===deadline.reason;
    workFailure={error:ownerAbort||error instanceof StaticShadowCaptureFailure?error:
      deadlineReached?new StaticShadowCaptureFailure('DEADLINE',{phase,lastProgress}):
        new StaticShadowCaptureFailure(phase)};
  }
  lifetime.abort();
  let disposalUnconfirmed=false;
  try{await cleanup?.();}
  catch{disposalUnconfirmed=true;}
  disposalUnconfirmed ||= producerDisposalUnconfirmed;
  mounting=false;
  if(!disposalUnconfirmed&&!workFailure&&transferred&&fittedHandoffCurrent){
    // The logical draws, material and renderer generation were rechecked
    // when the mounted owner sealed this copy. Teardown must close that
    // owner, but it does not extend external source authority.
    try{
      externalSignal.throwIfAborted();
      if(owner.signal!==externalSignal||owner.current!==externalCurrent||!owner.current()||
        !fittedHandoffCurrent()||!owner.current())throw new StaticShadowCaptureFailure('SOURCE');
      externalSignal.throwIfAborted();
    }catch(error){
      transferred=false;
      workFailure={error:error instanceof StaticShadowCaptureFailure||externalSignal.aborted
        ?error:new StaticShadowCaptureFailure('SOURCE')};
    }
  }
  if(producerDisposalUnconfirmed){
    // Discard any copied pixels but keep the generation charged until the
    // document is replaced. An unconfirmed producer cannot return its budget.
    pixels?.fill(0);
    pixels=undefined;
  }else if(disposalUnconfirmed||!transferred){
    try{
      if(pixels)close();
      else outputLease.release();
    }catch{disposalUnconfirmed=true;}
  }
  if(disposalUnconfirmed){
    const error=workFailure?.error instanceof StaticShadowCaptureFailure?
      workFailure.error:new StaticShadowCaptureFailure('RENDERER_DISPOSAL');
    error.disposalUnconfirmed=true;
    throw error;
  }
  if(workFailure)throw workFailure.error;
  if(depthDecline){
    owner.signal.throwIfAborted();
    if(!owner.current())throw new StaticShadowCaptureFailure('SOURCE');
    if(artworkDecline){
      if(!artworkDeclineCurrent?.())throw new StaticShadowCaptureFailure('SOURCE');
      owner.declined?.(depthDecline,artworkDecline);
    }else owner.declined?.(depthDecline);
  }
  return result;
}
