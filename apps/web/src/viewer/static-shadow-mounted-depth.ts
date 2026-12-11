// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {StaticSpotGeometryPolicy} from '@exhibitos/studio-contract';
import type {PublicPublication} from '../publication-client';
import {verifiedStaticShadowPublication} from '../static-publication-source';
import type {FittedShadowSource} from './ordinary-static-shadow-plan';
import {observeMountedShadowDraws,type FittedShadowDrawBinding,type ObservedRole} from './static-shadow-mounted-draws';
import {createStaticShadowSpotView} from './static-shadow-spot-view';
import {renderOwnedStaticShadowDepth} from './static-shadow-depth-pass';
import type {ObservedShadowLight,ObservedShadowOptics} from './static-shadow-optics';
import type {StaticShadowRealization} from './static-shadow-realization';
import {StaticShadowCaptureFailure,type StaticShadowCaptureDeclineStage} from './static-shadow-capture-failure';

type View = NonNullable<ReturnType<typeof createStaticShadowSpotView>>;
type DepthInput = Parameters<typeof renderOwnedStaticShadowDepth>[3];
type Coverage = Pick<DepthInput['coverage'],'status'|'casters'|'outsideCasters'> &
  Pick<Parameters<View['clipFromWorld']>[0],'near'|'far'> & {
    receivers:readonly string[];outsideReceivers:readonly string[];
  };
type Source = Parameters<typeof verifiedStaticShadowPublication>[2];
export type ShadowCaptureLease = Readonly<{shrink:(bytes:number)=>boolean;release:()=>void}>;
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
  reserve:(bytes:number)=>ShadowCaptureLease|undefined;
  fitted?:FittedShadowSource;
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
  declined?:(stage:StaticShadowCaptureDeclineStage)=>void;
  settled?:(outcome:'complete'|'declined'|'unconfirmed'|'mount-failed'|'readback-failed')=>void;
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

export function sameMountedStaticShadowDraws(left:readonly ObservedRole[],right:readonly ObservedRole[]) {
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

type MountedFittedOpening = Readonly<{scene:Three.Scene;current():boolean}>;
type FittedIdentity = FittedShadowDrawBinding & Readonly<{
  parent:Three.Object3D;geometry:Three.BufferGeometry;position:unknown;normal:unknown;index:unknown;
  instanceMatrix:Three.InstancedBufferAttribute|undefined;
}>;

export function fittedDrawIdentities(three:typeof Three,scene:Three.Scene,bindings:readonly FittedShadowDrawBinding[],
  expected:readonly (readonly string[])[],owned:ReadonlySet<Three.Mesh>,pinned?:readonly FittedIdentity[],
){
  const uses=new Map<Three.Material,{keys:string[];meshes:Set<Three.Mesh>}>();
  const identities:FittedIdentity[]=[];
  for(const [i,row] of bindings.entries()){
    const {mesh,material}=row,{geometry,parent}=mesh;
    let node:Three.Object3D|null=mesh;
    while(node&&node!==scene&&node.visible)node=node.parent;
    if(node!==scene||!scene.visible||!parent)return;
    const identity={...row,parent,geometry,position:geometry.getAttribute('position'),normal:geometry.getAttribute('normal'),
      index:geometry.getIndex(),instanceMatrix:mesh instanceof three.InstancedMesh?mesh.instanceMatrix:undefined};
    const before=pinned?.[i];
    if(pinned&&(!before||Object.keys(identity).some(key=>identity[key as keyof FittedIdentity]!==before[key as keyof FittedIdentity])))return;
    identities.push(identity);
    const use=uses.get(material)??{keys:[],meshes:new Set<Three.Mesh>()};
    use.keys.push(row.key);
    use.meshes.add(mesh);
    uses.set(material,use);
  }
  if(pinned&&pinned.length!==identities.length||uses.size!==expected.length)return;
  if([...uses.values()].some(({keys},i)=>!sameArray(keys,expected[i]!)))return;
  let foreign=false;
  scene.traverse(node=>{
    if(node instanceof three.Mesh&&(node.castShadow||node.receiveShadow)&&!owned.has(node))foreign=true;
    const assigned=(node as {material?:Three.Material|Three.Material[]}).material;
    for(const material of Array.isArray(assigned)?assigned:assigned?[assigned]:[]){
      const use=uses.get(material);
      if(use&&!use.meshes.has(node as Three.Mesh))foreign=true;
    }
  });
  if(!foreign)return identities;
}

export async function captureMountedStaticShadowDepth<T extends PublicPublication['exhibition']>(
  three:typeof Three,renderer:Three.WebGLRenderer,realization:StaticShadowRealization<T>,
  owner:Pick<Parameters<typeof renderOwnedStaticShadowDepth>[2],'signal'|'current'> & {
    authorize:(signal:AbortSignal)=>Promise<void>;
    prepareFitted?:(openingId:string,signal:AbortSignal)=>Promise<MountedFittedOpening|undefined>;
  },
  publication:PublicPublication|undefined,document:T,quality:MountedStaticShadowDepthRequest['quality'],
  request:MountedStaticShadowDepthRequest,
) {
  const {signal:requestSignal,current:requestCurrent,consume,sourceFor,nonblocking,declined,fitted}=request;
  let declineReported=false;
  const decline=(stage:StaticShadowCaptureDeclineStage):undefined=>{
    if(declineReported)return;
    declineReported=true;
    declined?.(stage);
  };
  const {source,quality:requestedQuality,optics,expected,spot,basis,projection,coverage,limits,geometryPolicy}=structuredClone({
    source:request.source,quality:request.quality,optics:request.optics,expected:request.expected,spot:request.spot,
    basis:request.basis,projection:request.projection,coverage:request.coverage,limits:request.limits,geometryPolicy:request.geometryPolicy,
  });
  const proof=verifiedStaticShadowPublication(publication,document,source);
  if(!proof)throw new StaticShadowCaptureFailure('SOURCE');
  const signal=AbortSignal.any([requestSignal,owner.signal]);
  const requireOwnership=()=>{
    signal.throwIfAborted();
    if(!owner.current()||!requestCurrent()||!proof.current()||fitted&&!fitted.current())throw new StaticShadowCaptureFailure('SOURCE');
  };
  const readOptics=()=>{
    const actual=realization.readOptics();
    if(matchMountedStaticShadowOptics(actual,optics))return actual;
  };
  let fittedDrift=false;
  const current=()=>!fittedDrift&&!signal.aborted&&owner.current()&&requestCurrent()&&proof.current()&&!!readOptics()&&(!fitted||fitted.current());
  requireOwnership();
  if(requestedQuality!==quality)return decline('depth-quality');
  if(!readOptics())return decline('depth-optics');
  await owner.authorize(signal);
  const contentCurrent=await proof.pinContent();
  const requireContent=()=>{
    requireOwnership();
    if(!contentCurrent?.())throw new StaticShadowCaptureFailure('SOURCE');
  };
  requireContent();
  if(!readOptics())return decline('depth-optics');
  const {width,height,maxScalars,maxReferences,maxDigestBytes,driverAllowanceBytes}=limits;
  if(!Number.isSafeInteger(maxScalars)||maxScalars<1||
    !Number.isSafeInteger(8*maxScalars)||width/height!==projection.projectionAspect||
    geometryPolicy.projectionAspect!==projection.projectionAspect||
    geometryPolicy.projectionHalfAngle!==projection.projectionHalfAngle||
    geometryPolicy.beamHalfAngle!==spot.angle)return decline('depth-projection');
  const view=createStaticShadowSpotView(three,()=>readOptics()?.lights.find(row=>row.key===spot.key),spot,basis);
  if(!view)return decline('depth-projection');
  const fittedKeys=fitted&&new Set([
    ...fitted.wallIds.map(id=>`surface/${id}`),`opening/${fitted.openingId}/visual`,
  ]);
  const mountedFitted=fitted&&await owner.prepareFitted?.(fitted.openingId,signal);
  if(fitted){
    requireContent();
    if(!current()||mountedFitted?.current()!==true)return decline('depth-role');
  }
  // At most two sets of exact CPU draw copies coexist around the async digest/fence.
  const lease=request.reserve(8*maxScalars);
  if(!lease)return decline('depth-snapshot-budget');
  try{
    let fittedIdentities:readonly FittedIdentity[]|undefined;
    const snapshot=(max:number,report?:typeof decline,reportScalars?:(scalars:number)=>void)=>{
      const roles=realization.read();
      if(!roles)return report?.('depth-role');
      const physical:typeof roles[number][]=[];
      let exclusions=0;
      for(const role of roles){
        const match=nonblocking?.get(role.key);
        if(match){
          if(!match(role.roots))return report?.('depth-role');
          exclusions++;
        }else physical.push(role);
      }
      if(exclusions!==(nonblocking?.size??0))return report?.('depth-role');
      const bindings:FittedShadowDrawBinding[]=[];
      const scoped=mountedFitted&&fitted&&fittedKeys;
      if(physical.some(role=>(role.branch==='architectural-finish'||role.branch==='workspace-opening')&&!scoped?.has(role.key))||
        scoped&&(!current()||mountedFitted.current()!==true||
          physical.filter(role=>scoped.has(role.key)).length!==scoped.size))return report?.('depth-role');
      const observed=observeMountedShadowDraws(three,{read:()=>physical},renderer,sourceFor,max,undefined,reportScalars,
        scoped?{roleKeys:scoped,draw:binding=>bindings.push(binding)}:undefined);
      if(scoped){
        const owned=new Set(roles.flatMap(role=>role.roots));
        const identities=fittedDrawIdentities(three,mountedFitted!.scene,bindings,fitted!.materialRows,owned,fittedIdentities);
        if(!identities||!current()){
          fittedDrift=true;
          return report?.('depth-draw');
        }
        fittedIdentities??=identities;
      }
      return observed;
    };
    let chargedScalars=0;
    const observed=snapshot(maxScalars,decline,scalars=>{chargedScalars=scalars;});
    if(!observed||observed.length!==expected.length)return decline('depth-draw');
    const draws=[];
    for(const [i,role] of observed.entries()){
      const proof=expected[i]!;
      if(role.outcome!=='observed'||role.key!==proof.key||role.provenanceSha256!==proof.provenanceSha256||
        role.draws.length!==proof.draws.length)return decline('depth-draw');
      for(const [j,draw] of role.draws.entries()){
        const binding=proof.draws[j]!;
        if(draw.key!==binding.key)return decline('depth-draw');
        draws.push({...draw,receives:binding.receives});
      }
    }
    const keys=draws.map(draw=>draw.key);
    const planned=view.coverage(keys,draws,geometryPolicy,maxReferences);
    if(planned?.status!=='covered'||coverage.status!=='covered'||planned.near!==coverage.near||
      planned.far!==coverage.far||planned.near!==projection.near||planned.far!==projection.far||
      !sameArray(planned.casters,coverage.casters)||!sameArray(planned.outsideCasters,coverage.outsideCasters)||
      !sameArray(planned.receivers,coverage.receivers)||!sameArray(planned.outsideReceivers,coverage.outsideReceivers))return decline('depth-coverage');
    requireContent();
    // Keep the first observation and one equally bounded re-observation.
    // Charge shared positions once, exactly as the observer does before copying.
    if(!lease.shrink(8*chargedScalars))return decline('depth-snapshot-budget');
    const clipFromWorld=()=>{
      requireContent();
      if(!readOptics())return decline('depth-optics');
      const actual=snapshot(chargedScalars);
      if(!actual||!sameMountedStaticShadowDraws(observed,actual)){
        if(fitted)fittedDrift=true;
        return decline('depth-draw');
      }
      const matrix=view.clipFromWorld(projection,geometryPolicy.projectionMath);
      if(matrix&&sameArray(matrix,coverage.clipFromWorld)&&current())return matrix;
      return decline('depth-coverage');
    };
    const depthOwner={signal,current,reserve:(bytes:number)=>request.reserve(bytes)?.release,declined:decline};
    const result=await renderOwnedStaticShadowDepth(three,renderer,depthOwner,{
      observed,expected,coverage,clipFromWorld,width,height,maxDigestBytes,driverAllowanceBytes,
    });
    if(!result){
      requireContent();
      return decline(readOptics()?'depth-renderer':'depth-optics');
    }
    try{
      await owner.authorize(signal);
      if(!clipFromWorld())return;
      const pixels=result.read();
      if(pixels&&current()){
        try{consume({width:result.width,height:result.height,pixels});}
        finally{pixels.fill(0);}
        return true;
      }
      requireContent();
      return decline('depth-handoff');
    }finally{
      result.close();
    }
  }finally{
    lease.release();
  }
}
