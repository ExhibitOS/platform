// SPDX-License-Identifier: AGPL-3.0-or-later
import {createRoot} from 'react-dom/client';
import {GeometryPreview} from './GeometryPreview';
import {loadStaticPublication,verifiedStaticShadowPublication} from './static-publication-source';
import {selectedExhibitionViewerBudget} from './viewer/exhibition-budget';
import {createStaticShadowRealization} from './viewer/static-shadow-realization';
import type {StaticShadowArtworkRole} from './viewer/static-shadow-artwork-demand';
import type {MountedStaticShadowDepthRequest} from './viewer/static-shadow-mounted-depth';
import {openPrivateStaticShadowCompanions} from './viewer/private-static-shadow-companions';

type Document=Parameters<typeof verifiedStaticShadowPublication>[1];
type Realization=Parameters<typeof createStaticShadowRealization<Document>>;
type ReadMountedRoles=ReturnType<typeof createStaticShadowRealization<Document>>['read'];
type DepthPlan=Omit<MountedStaticShadowDepthRequest,'signal'|'current'|'consume'|'started'|'settled'|'sourceFor'>&{
  sourceFor:(key:string,readMountedRoles:ReadMountedRoles)=>ReturnType<MountedStaticShadowDepthRequest['sourceFor']>;
};

type ShadowCapturePlan=Readonly<{
  baseManifestSha256:string;
  roles:Realization[1];
  artwork:readonly StaticShadowArtworkRole[];
  depth:DepthPlan;
}>;

type ShadowCaptureOwner=Readonly<{
  signal:AbortSignal;
  current:()=>boolean;
  reserve:(bytes:number)=>(()=>void)|undefined;
  read:Parameters<typeof openPrivateStaticShadowCompanions>[3]['read'];
}>;

let mounting=false;

/** Internal renderer entry. The held export owner provides its independent
 * plan, source reader and budget; the ordinary page exposes no capture hook. */
export async function captureOwnedExportShadow(plan:ShadowCapturePlan,owner:ShadowCaptureOwner) {
  if(mounting||!owner.current()||owner.signal.aborted||!/^[a-f0-9]{64}$/.test(plan.baseManifestSha256))return;
  const {width,height}=plan.depth.limits;
  const bytes=4*width*height;
  if(!Number.isSafeInteger(width)||width<1||!Number.isSafeInteger(height)||height<1||
    !Number.isSafeInteger(bytes)||bytes>25*1024*1024)return;
  const release=owner.reserve(bytes);
  if(!release)return;
  mounting=true;
  const lifetime=new AbortController();
  const signal=AbortSignal.any([owner.signal,lifetime.signal,AbortSignal.timeout(30000)]);
  const current=()=>!signal.aborted&&owner.current();
  let pixels:Uint8Array|undefined;
  let transferred=false;
  let cleanup:(()=>void)|undefined;
  const close=()=>{
    if(!pixels)return;
    pixels.fill(0);
    pixels=undefined;
    release();
  };
  try{
    const publication=await loadStaticPublication();
    const source=Object.freeze({...plan.depth.source});
    if(!current())return;
    const base=await openPrivateStaticShadowCompanions(publication,source,plan.baseManifestSha256,
      {signal,current,read:owner.read});
    if(base?.status!=='absent'||!current())return;
    const local=publication.local!;
    const {budget}=selectedExhibitionViewerBudget(publication.exhibition,plan.depth.quality==='compact'?'compact':'desktop',{
      deviceMemory:(navigator as Navigator & {deviceMemory?:number}).deviceMemory,
      pixelRatio:devicePixelRatio,coarsePointer:matchMedia('(pointer: coarse)').matches,
      finePointer:matchMedia('(pointer: fine)').matches,
    });
    if((budget.maxTextureSize<=512)!==(plan.depth.quality==='compact'))return;
    type Outcome='complete'|'declined'|'unconfirmed';
    let finish:((outcome:Outcome)=>void)|undefined;
    const settled=new Promise<Outcome>(resolve=>{finish=resolve;});
    let captureStarted=false;
    const request:MountedStaticShadowDepthRequest={
      ...plan.depth,source,signal,current,
      started:()=>{captureStarted=true;},settled:outcome=>finish?.(outcome),
      sourceFor:key=>plan.depth.sourceFor(key,()=>realization.read()),
      consume(value){
        if(!current()||pixels||value.width!==width||value.height!==height||value.pixels.length!==bytes)
          throw Error('STATIC_SHADOW_CAPTURE_BINDING');
        pixels=new Uint8Array(value.pixels);
      },
    };
    const realization=createStaticShadowRealization(publication.exhibition,plan.roles,current,{signal,roles:plan.artwork},request);
    const host=document.createElement('main');
    host.style.cssText='width:960px;height:600px';
    document.body.append(host);
    cleanup=()=>host.remove();
    const root=createRoot(host);
    const abort=()=>{if(!captureStarted)finish?.('declined');};
    cleanup=()=>{
      signal.removeEventListener('abort',abort);
      try{root.unmount();}finally{host.remove();}
    };
    signal.addEventListener('abort',abort,{once:true});
    if(signal.aborted)abort();
    root.render(<GeometryPreview document={publication.exhibition} selection={null} session={null}
      appearance={()=>({baseColor:[.8,.8,.8],roughness:1,metalness:0})}
      publicSource={{publicationId:source.publicationId,revisionSha256:source.revisionSha256,
        assets:publication.assets,resources:publication.resources,materialMapBatch:publication.materialMapBatch,
        ...local,detailPublication:publication}}
      viewerBudget={budget}
      staticShadowRealization={realization}/>);
    const outcome=await settled;
    if(outcome==='unconfirmed')throw Error('STATIC_SHADOW_CAPTURE_RELEASE_UNCONFIRMED');
    if(outcome!=='complete'||!current()||!pixels)return;
    transferred=true;
    return {source,manifestSha256:plan.baseManifestSha256,quality:request.quality,
      light:request.spot.key,width,height,pixels,close};
  }finally{
    lifetime.abort();
    try{cleanup?.();}
    catch(error){transferred=false;throw error;}
    finally{
      mounting=false;
      if(!transferred){
        if(pixels)close();
        else release();
      }
    }
  }
}
