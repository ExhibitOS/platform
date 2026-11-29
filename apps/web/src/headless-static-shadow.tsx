// SPDX-License-Identifier: AGPL-3.0-or-later
import {createRoot} from 'react-dom/client';
import {flushSync} from 'react-dom';
import * as three from 'three';
import {classifyStaticSpotCoverage,freezeCanonical,type StaticSpotGeometryPolicy,type StaticShadowRole} from '@exhibitos/studio-contract';
import {GeometryPreview} from './GeometryPreview';
import {loadOwnedStaticShadowCapturePublication,verifiedStaticShadowPublication} from './static-publication-source';
import {selectedExhibitionViewerBudget} from './viewer/exhibition-budget';
import {createStaticShadowRealization} from './viewer/static-shadow-realization';
import {staticShadowMountedRoleIdentity} from './viewer/static-shadow-mounted-role-identity';
import {ownedStaticShadowStageFetch} from './viewer/static-shadow-stage-fetch';
import {planStaticShadowStockFixtures} from './viewer/static-shadow-stock-fixture';
import type {StaticShadowArtworkRole} from './viewer/static-shadow-artwork-demand';
import type {MountedStaticShadowDepthRequest} from './viewer/static-shadow-mounted-depth';
import {openPrivateStaticShadowCompanions} from './viewer/private-static-shadow-companions';

type Document=Parameters<typeof verifiedStaticShadowPublication>[1];
type Realization=Parameters<typeof createStaticShadowRealization<Document>>;
type DepthPlan=Omit<MountedStaticShadowDepthRequest,'signal'|'current'|'consume'|'started'|'settled'|'sourceFor'|'classify'|'nonblocking'>&{
  geometryPolicy:StaticSpotGeometryPolicy;
};

export type ShadowCapturePlan=Readonly<{
  baseManifestSha256:string;
  roles:Realization[1];
  artwork:readonly StaticShadowArtworkRole[];
  nonblocking?:readonly Extract<StaticShadowRole,{outcome:'excluded'}>[];
  depth:DepthPlan;
}>;

type ShadowCaptureOwner=Readonly<{
  signal:AbortSignal;
  current:()=>boolean;
  reserve:(bytes:number)=>(()=>void)|undefined;
  read:Parameters<typeof openPrivateStaticShadowCompanions>[3]['read'];
}>;

async function captureWitnesses(plan:ShadowCapturePlan,document:Document,current:()=>boolean) {
  const excluded=plan.nonblocking??[];
  if(!plan.roles.length||plan.roles.length>512||plan.depth.expected.length+excluded.length!==plan.roles.length||
    plan.artwork.length>plan.roles.length)return;
  const stock=await planStaticShadowStockFixtures(three,document,plan.depth.source,current);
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
    if(!role?.key||artwork.has(role.key)||!role.artworkRevisionId||!role.assetId||
      !Number.isSafeInteger(role.bytes)||role.bytes<1||!/^[a-f0-9]{64}$/.test(role.sha256))return;
    artwork.set(role.key,role);
  }
  const witnesses=new Map<string,{branch:string;sha256:string}>();
  const drawKeys=new Set<string>();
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
    let identity:readonly unknown[];
    if((branch==='implicit-floor'&&/^room\/[^/]+\/implicit-floor$/.test(key)||
      branch==='surface-panels'&&/^surface\/[^/]+$/.test(key))&&!asset){
      identity=['ordinary-static-shadow-architecture',plan.depth.source,key,branch];
    }else if((branch==='ordinary-primary-glb'||branch==='ordinary-primary-png-plane')&&
      /^placement\/[^/]+\/artwork$/.test(key)&&asset){
      identity=['ordinary-static-shadow-artwork',plan.depth.source,key,branch,
        asset.artworkRevisionId,asset.assetId,asset.bytes,asset.sha256];
      artwork.delete(key);
    }else{
      const authored=asset===undefined?staticShadowMountedRoleIdentity(document,plan.depth.source,role):undefined;
      if(!authored)return;
      identity=authored;
    }
    for(const draw of expected.draws){
      if(!draw?.key||drawKeys.has(draw.key)||draw.casts!==true||drawKeys.size>=8192)return;
      drawKeys.add(draw.key);
    }
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(freezeCanonical(identity))));
    const sha256=Array.from(digest,byte=>byte.toString(16).padStart(2,'0')).join('');
    if(!current()||sha256!==expected.provenanceSha256)return;
    witnesses.set(key,{branch,sha256});
  }
  if(!artwork.size&&drawnIndex===plan.depth.expected.length&&current())return {witnesses,nonblocking,drawKeys:[...drawKeys]};
}

let mounting=false;

/** The export owner transports only the independently computed plan data.
 * Mounted roots and the fixed classifier are bound inside the browser. */
export async function captureOwnedExportShadow(input:ShadowCapturePlan,owner:ShadowCaptureOwner) {
  if(mounting||!owner.current()||owner.signal.aborted)return;
  let plan:ShadowCapturePlan;
  try{plan=structuredClone(input);}catch{return;}
  if(!plan?.depth?.geometryPolicy||!plan.depth.projection||!plan.depth.spot||!plan.depth.limits||!plan.depth.source||
    !Array.isArray(plan.roles)||!Array.isArray(plan.artwork)||!Array.isArray(plan.depth.expected)||
    plan.nonblocking!==undefined&&!Array.isArray(plan.nonblocking)||
    !/^[a-f0-9]{64}$/.test(plan.baseManifestSha256))return;
  const {geometryPolicy,projection,spot}=plan.depth;
  if(geometryPolicy.beamHalfAngle!==spot.angle||geometryPolicy.projectionAspect!==projection.projectionAspect||
    geometryPolicy.projectionHalfAngle!==projection.projectionHalfAngle)return;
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
  let cleanup:(()=>void|Promise<void>)|undefined;
  const close=()=>{
    if(!pixels)return;
    pixels.fill(0);
    pixels=undefined;
    release();
  };
  try{
    let stageReadFailed=false;
    const stageFetch=ownedStaticShadowStageFetch(signal,current,()=>{stageReadFailed=true;});
    const verifyStageRead=()=>{
      signal.throwIfAborted();
      if(!current()||stageReadFailed)throw Error('STATIC_SHADOW_CAPTURE_SOURCE_UNAVAILABLE');
    };
    const publication=await loadOwnedStaticShadowCapturePublication(stageFetch);
    const source=Object.freeze({...plan.depth.source});
    verifyStageRead();
    const base=await openPrivateStaticShadowCompanions(publication,source,plan.baseManifestSha256,
      {signal,current,read:(path,maxBytes,readSignal)=>owner.read(path,maxBytes,readSignal)});
    verifyStageRead();
    if(base?.status!=='absent')throw Error('STATIC_SHADOW_CAPTURE_BASE_UNVERIFIED');
    const binding=await captureWitnesses(plan,publication.exhibition,current);
    verifyStageRead();
    if(!binding)return;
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
      ...plan.depth,source,signal,current,nonblocking:binding.nonblocking,
      started:()=>{captureStarted=true;},settled:outcome=>finish?.(outcome),
      sourceFor:key=>{
        const witness=binding.witnesses.get(key);
        const role=realization.read()?.find(row=>row.key===key);
        if(role&&witness?.branch===role.branch)return {sha256:witness.sha256,roots:role.roots};
      },
      classify:(keys,bounds)=>{
        if(keys.length!==binding.drawKeys.length||keys.some((key,index)=>key!==binding.drawKeys[index]))return;
        const result=classifyStaticSpotCoverage(binding.drawKeys,bounds,geometryPolicy);
        if(result.status==='covered')return result;
      },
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
    cleanup=async()=>{
      signal.removeEventListener('abort',abort);
      try{root.unmount();}finally{host.remove();}
      await realization.waitForRendererRetirement();
    };
    signal.addEventListener('abort',abort,{once:true});
    if(signal.aborted)abort();
    flushSync(()=>root.render(<GeometryPreview document={publication.exhibition} selection={null} session={null}
      appearance={()=>({baseColor:[.8,.8,.8],roughness:1,metalness:0})}
      publicSource={{publicationId:source.publicationId,revisionSha256:source.revisionSha256,
        assets:publication.assets,resources:publication.resources,materialMapBatch:publication.materialMapBatch,
        ...local,floorFetcher:stageFetch,detailPublication:publication}}
      viewerBudget={budget}
      staticShadowRealization={realization}/>));
    const outcome=await settled;
    if(outcome==='unconfirmed')throw Error('STATIC_SHADOW_CAPTURE_RELEASE_UNCONFIRMED');
    verifyStageRead();
    if(outcome!=='complete'||!pixels)return;
    transferred=true;
    return {source,manifestSha256:plan.baseManifestSha256,quality:request.quality,
      light:request.spot.key,width,height,pixels,close};
  }finally{
    lifetime.abort();
    let cleaned=false;
    try{await cleanup?.();cleaned=true;}
    finally{
      mounting=false;
      if(!cleaned||!transferred){
        if(pixels)close();
        else release();
      }
    }
  }
}
