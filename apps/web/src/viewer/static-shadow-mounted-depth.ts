// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {StaticSpotGeometryPolicy} from '@exhibitos/studio-contract';
import type {PublicPublication} from '../publication-client';
import {verifiedStaticShadowPublication} from '../static-publication-source';
import {observeMountedShadowDraws,type ObservedRole} from './static-shadow-mounted-draws';
import {createStaticShadowSpotView} from './static-shadow-spot-view';
import {renderOwnedStaticShadowDepth} from './static-shadow-depth-pass';
import type {ObservedShadowLight,ObservedShadowOptics} from './static-shadow-optics';
import type {StaticShadowRealization} from './static-shadow-realization';

type View = NonNullable<ReturnType<typeof createStaticShadowSpotView>>;
type DepthInput = Parameters<typeof renderOwnedStaticShadowDepth>[3];
type Coverage = Pick<DepthInput['coverage'],'status'|'casters'|'outsideCasters'> &
  Pick<Parameters<View['clipFromWorld']>[0],'near'|'far'> & {
    receivers:readonly string[];outsideReceivers:readonly string[];
  };
type Source = Parameters<typeof verifiedStaticShadowPublication>[2];
export type MountedStaticShadowDepthRequest = Readonly<{
  signal:AbortSignal;
  current:()=>boolean;
  source:Source;
  quality:'detailed'|'compact';
  expected:DepthInput['expected'];
  optics:Readonly<{
    lights:readonly Omit<ObservedShadowLight,'light'>[];
    links:ObservedShadowOptics['links'];
  }>;
  sourceFor:Parameters<typeof observeMountedShadowDraws>[3];
  nonblocking?:ReadonlyMap<string,(roots:readonly Three.Mesh[])=>boolean>;
  spot:Parameters<typeof createStaticShadowSpotView>[2];
  basis:Parameters<typeof createStaticShadowSpotView>[3];
  projection:Parameters<View['clipFromWorld']>[0];
  coverage:Coverage & {clipFromWorld:readonly number[]};
  // The same independently approved guarded triangle classifier is used here and in planning.
  geometryPolicy:StaticSpotGeometryPolicy;
  limits:Pick<DepthInput,'width'|'height'|'maxDigestBytes'|'driverAllowanceBytes'> &
    {maxScalars:number;maxReferences:number};
  // Synchronous borrow. The consumer must copy into its own budget before return.
  consume:(value:Readonly<{width:number;height:number;pixels:Uint8Array}>)=>void;
  started?:()=>void;
  settled?:(outcome:'complete'|'declined'|'unconfirmed')=>void;
}>;

const sameArray = (left:ArrayLike<unknown>,right:ArrayLike<unknown>) =>
  left.length===right.length&&Array.prototype.every.call(left,(value:unknown,index:number)=>value===right[index]);

export function matchMountedStaticShadowOptics(
  actual:ObservedShadowOptics|undefined, expected:MountedStaticShadowDepthRequest['optics'],
){
  return !!actual&&actual.lights.length===expected.lights.length&&actual.links.length===expected.links.length&&
    actual.lights.every(({key,kind,support,participates},i)=>{
      const row=expected.lights[i]!;
      return key===row.key&&kind===row.kind&&support===row.support&&participates===row.participates;
    })&&actual.links.every(({openingIds,surfaceIds},i)=>sameArray(openingIds,expected.links[i]!.openingIds)&&
      sameArray(surfaceIds,expected.links[i]!.surfaceIds));
}

function sameDraws(left:readonly ObservedRole[],right:readonly ObservedRole[]) {
  return left.length===right.length&&left.every((role,index)=>{
    const next=right[index];
    return role.outcome==='observed'&&next?.outcome==='observed'&&role.key===next.key&&
      role.provenanceSha256===next.provenanceSha256&&role.draws.length===next.draws.length&&role.draws.every((draw,i)=>{
        const candidate=next.draws[i]!;
        return draw.key===candidate.key&&draw.reverseWinding===candidate.reverseWinding&&
          draw.material.renderSide===candidate.material.renderSide&&draw.material.shadowSide===candidate.material.shadowSide&&
          sameArray(draw.worldFromLocal,candidate.worldFromLocal)&&sameArray(draw.positions,candidate.positions)&&
          sameArray(draw.indices,candidate.indices);
      });
  });
}

export async function captureMountedStaticShadowDepth<T extends PublicPublication['exhibition']>(
  three:typeof Three,renderer:Three.WebGLRenderer,realization:StaticShadowRealization<T>,
  owner:Parameters<typeof renderOwnedStaticShadowDepth>[2] & {authorize:(signal:AbortSignal)=>Promise<void>},
  publication:PublicPublication|undefined,document:T,quality:MountedStaticShadowDepthRequest['quality'],
  request:MountedStaticShadowDepthRequest,
) {
  const {signal:requestSignal,current:requestCurrent,consume,sourceFor,nonblocking}=request;
  const {source,quality:requestedQuality,optics,expected,spot,basis,projection,coverage,limits,geometryPolicy}=structuredClone({
    source:request.source,quality:request.quality,optics:request.optics,expected:request.expected,spot:request.spot,
    basis:request.basis,projection:request.projection,coverage:request.coverage,limits:request.limits,geometryPolicy:request.geometryPolicy,
  });
  const proof=verifiedStaticShadowPublication(publication,document,source);
  if(!proof||requestedQuality!==quality)return;
  const signal=AbortSignal.any([requestSignal,owner.signal]);
  const readOptics=()=>{
    const actual=realization.readOptics();
    if(matchMountedStaticShadowOptics(actual,optics))return actual;
  };
  const current=()=>!signal.aborted&&owner.current()&&requestCurrent()&&proof.current()&&!!readOptics();
  if(!current())return;
  await owner.authorize(signal);
  const contentCurrent=await proof.pinContent();
  const {width,height,maxScalars,maxReferences,maxDigestBytes,driverAllowanceBytes}=limits;
  if(!contentCurrent?.()||!current()||!Number.isSafeInteger(maxScalars)||maxScalars<1||
    !Number.isSafeInteger(8*maxScalars)||width/height!==projection.projectionAspect||
    geometryPolicy.projectionAspect!==projection.projectionAspect||
    geometryPolicy.projectionHalfAngle!==projection.projectionHalfAngle||
    geometryPolicy.beamHalfAngle!==spot.angle)return;
  const view=createStaticShadowSpotView(three,()=>readOptics()?.lights.find(row=>row.key===spot.key),spot,basis);
  if(!view)return;
  // At most two sets of exact CPU draw copies coexist around the async digest/fence.
  const release=owner.reserve(8*maxScalars);
  if(!release)return;
  try{
    const snapshot=()=>{
      const roles=realization.read();
      if(!roles)return;
      const physical:typeof roles[number][]=[];
      let exclusions=0;
      for(const role of roles){
        const match=nonblocking?.get(role.key);
        if(match){
          if(!match(role.roots))return;
          exclusions++;
        }else physical.push(role);
      }
      if(exclusions!==(nonblocking?.size??0))return;
      return observeMountedShadowDraws(three,{read:()=>physical},renderer,sourceFor,maxScalars);
    };
    const observed=snapshot();
    if(!observed||observed.length!==expected.length)return;
    const draws=[];
    for(const [i,role] of observed.entries()){
      const proof=expected[i]!;
      if(role.outcome!=='observed'||role.key!==proof.key||role.draws.length!==proof.draws.length)return;
      for(const [j,draw] of role.draws.entries()){
        const binding=proof.draws[j]!;
        if(draw.key!==binding.key)return;
        draws.push({...draw,receives:binding.receives});
      }
    }
    const keys=draws.map(draw=>draw.key);
    const planned=view.coverage(keys,draws,geometryPolicy,maxReferences);
    if(planned?.status!=='covered'||coverage.status!=='covered'||planned.near!==coverage.near||
      planned.far!==coverage.far||planned.near!==projection.near||planned.far!==projection.far||
      !sameArray(planned.casters,coverage.casters)||!sameArray(planned.outsideCasters,coverage.outsideCasters)||
      !sameArray(planned.receivers,coverage.receivers)||!sameArray(planned.outsideReceivers,coverage.outsideReceivers))return;
    const clipFromWorld=()=>{
      if(!current()||!contentCurrent())return;
      const actual=snapshot();
      if(actual&&sameDraws(observed,actual)){
        const matrix=view.clipFromWorld(projection);
        if(matrix&&sameArray(matrix,coverage.clipFromWorld)&&current())return matrix;
      }
    };
    const result=await renderOwnedStaticShadowDepth(three,renderer,{signal,current,reserve:owner.reserve},{
      observed,expected,coverage,clipFromWorld,width,height,maxDigestBytes,driverAllowanceBytes,
    });
    if(!result)return;
    try{
      await owner.authorize(signal);
      if(!clipFromWorld())return;
      const pixels=result.read();
      if(pixels&&current()){
        try{consume({width:result.width,height:result.height,pixels});}
        finally{pixels.fill(0);}
        return true;
      }
    }finally{
      result.close();
    }
  }finally{
    release();
  }
}
