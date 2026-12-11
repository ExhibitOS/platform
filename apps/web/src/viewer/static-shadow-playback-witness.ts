// SPDX-License-Identifier: AGPL-3.0-or-later
import {freezeCanonical} from '@exhibitos/studio-contract';
import type {PublicPublication} from '../publication-client';
import type {ShadowCapturePlan} from '../headless-static-shadow';
import {planMountedStaticShadowWitnesses} from './static-shadow-capture-witnesses';
import {joinCanonicalStaticShadowDraws} from './static-shadow-canonical-draws';
import {bindStaticShadowReceiverNormals} from './static-shadow-receiver-normals';
import {observeMountedShadowDraws,staticShadowInstanceKey,type FittedReceiverShaderOwner,type FittedShadowDrawBinding,type MountedStaticShadowDraw,type ObservedRole,type ShadowDrawPhase} from './static-shadow-mounted-draws';
import {fittedDrawIdentities,matchMountedStaticShadowOptics,sameMountedStaticShadowDraws} from './static-shadow-mounted-depth';
import {ownsStaticShadowReceiverShader} from './static-shadow-receiver-pass';
import {createStaticShadowSpotView} from './static-shadow-spot-view';
import type {OrdinaryShadowMountedScope,OrdinaryShadowMountedWitness} from './static-shadow-private-playback';
import type {PlaybackMountedFailure} from './static-shadow-playback-refusal';

const same=(a:ArrayLike<unknown>|undefined,b:ArrayLike<unknown>)=>
  a!==undefined&&a.length===b.length&&Array.prototype.every.call(a,(value:unknown,i:number)=>value===b[i]);

/** Join independently planned draws to the actual registered role roots.
 * Only the admitted stock visual surrogates are excluded. WebGL program
 * selection still requires the independent receiver normal proofs. */
export async function bindOrdinaryShadowMountedPlayback(
  scope:OrdinaryShadowMountedScope,exhibition:PublicPublication['exhibition'],
  captures:readonly ShadowCapturePlan[],fittedPublication?:PublicPublication,
):Promise<OrdinaryShadowMountedWitness|undefined> {
  const {three,renderer,scene,camera,quality,signal,realization,current:eligible}=scope;
  const ownerCurrent=()=>scope.three===three&&scope.renderer===renderer&&scope.scene===scene&&scope.camera===camera&&
    scope.quality===quality&&scope.signal===signal&&scope.realization===realization&&scope.current===eligible&&
    !signal.aborted&&eligible();
  const fail=(reason:PlaybackMountedFailure)=>{if(ownerCurrent())scope.mountedFailure?.(reason);};
  const selected=captures.filter(row=>row.depth.quality===quality);
  const first=selected[0];
  if(!first||!ownerCurrent())return;
  const expected=freezeCanonical([first.roles,first.artwork,first.nonblocking??[],first.depth.expected,first.depth.optics,first.depth.source]);
  if(selected.some(row=>freezeCanonical([row.roles,row.artwork,row.nonblocking??[],row.depth.expected,row.depth.optics,row.depth.source])!==expected))return;
  const witness=await planMountedStaticShadowWitnesses(three,first,exhibition,ownerCurrent,
    fittedPublication&&{publication:fittedPublication,signal:scope.signal});
  const roles=realization.read();
  if(!witness){fail('witness');return;}
  if(!roles||roles.length!==first.roles.length||!ownerCurrent()){fail('topology');return;}
  const physical=roles.filter(role=>!witness.nonblocking.has(role.key));
  if(physical.length!==first.depth.expected.length){fail('topology');return;}
  const fitted=witness.fitted;
  const fittedRoles=fitted?new Set([...fitted.wallIds.map(id=>`surface/${id}`),`opening/${fitted.openingId}/visual`]):undefined;
  const fittedMount=fitted&&await scope.prepareFitted?.(fitted.openingId,scope.signal);
  if(fitted&&(!fittedMount||fittedMount.scene!==scene||!fittedMount.current()))return;
  const owned=new Set(roles.flatMap(role=>role.roots));

  let closed=false,holding=false;
  const collect:MountedStaticShadowDraw[]=[];
  let fittedSnapshot:Readonly<{
    observed:readonly ObservedRole[];
    identities:NonNullable<ReturnType<typeof fittedDrawIdentities>>;
  }>|undefined;
  const normals=new Map<OrdinaryShadowMountedWitness['receivers'][number]['mesh'],
    NonNullable<Awaited<ReturnType<typeof bindStaticShadowReceiverNormals>>>>();
  const releases:(()=>void)[]=[];
  const charge=(bytes:number)=>{
    const release=scope.reserve(bytes);
    if(!release)return false;
    releases.push(release);
    return true;
  };
  const close=()=>{
    if(closed)return;
    closed=true;
    collect.length=0;
    fittedSnapshot=undefined;
    normals.clear();
    for(const release of releases.splice(0))release();
  };
  const optics=()=>{
    const actual=realization.readOptics();
    if(actual&&matchMountedStaticShadowOptics(actual,first.depth.optics))return actual;
  };
  const topologyCurrent=()=>{
    const actual=realization.read();
    return !closed&&ownerCurrent()&&(!fitted||fitted.current())&&!!actual&&actual.length===roles.length&&
      actual.every((row,i)=>{
        const pinned=roles[i]!;
        return row.key===pinned.key&&row.branch===pinned.branch&&same(row.roots,pinned.roots)&&
          (witness.nonblocking.get(row.key)?.(row.roots)??true);
      });
  };
  try{
    if(!topologyCurrent()){fail('topology');return;}
    const sourceFor=(key:string)=>{
      const binding=witness.witnesses.get(key);
      const role=physical.find(row=>row.key===key);
      if(role&&binding?.branch===role.branch)return {sha256:binding.sha256,roots:role.roots};
    };
    const fittedBindings:FittedShadowDrawBinding[]=[];
    const observed=observeMountedShadowDraws(three,{read:()=>physical},renderer,sourceFor,first.depth.limits.maxScalars,
      {draw:row=>collect.push(row),ownsShader:material=>ownsStaticShadowReceiverShader(material)||!!scope.receiverLighting?.(material),
        chargeBytes:charge,readLiveShadowHooks:scope.readLiveShadowHooks},
      undefined,fittedRoles&&{roleKeys:fittedRoles,draw:binding=>fittedBindings.push(binding)});
    if(!observed||observed.length!==physical.length){fail('draw');return;}
    const unresolved=observed.find(row=>row.outcome==='unresolved');
    if(unresolved){fail(`draw-${unresolved.reason}`);return;}
    if(!topologyCurrent()){fail('topology');return;}
    const ordered=observed.flatMap(role=>role.outcome==='observed'?role.draws:[]);
    const digestBytes=ordered.reduce((max,draw)=>Math.max(max,128+draw.positions.byteLength+draw.indices.byteLength),0);
    const releaseDigest=scope.reserve(2*digestBytes);
    if(!releaseDigest){fail('resource');return;}
    let canonical;
    try{canonical=await joinCanonicalStaticShadowDraws(observed,first.depth.expected,topologyCurrent,first.depth.limits.maxDigestBytes);}
    finally{releaseDigest();}
    if(!canonical||canonical.some(role=>role.outcome!=='drawn')){fail('canonical');return;}
    if(!topologyCurrent()){fail('topology');return;}
    const declared=new Map(first.depth.expected.flatMap(role=>role.draws.map(draw=>[draw.key,draw] as const)));
    if(declared.size!==collect.length+fittedBindings.length||!collect.every(row=>declared.has(row.draw.key)&&row.current())){fail('canonical');return;}
    const pinned=fitted&&fittedDrawIdentities(three,scene,fittedBindings,fitted.materialRows,owned);
    if(fitted&&!pinned)return;
    if(pinned)fittedSnapshot={observed:observed.filter(row=>fittedRoles?.has(row.key)),identities:pinned};
    const draws=ordered.map(draw=>({...draw,receives:declared.get(draw.key)!.receives}));
    const lights:OrdinaryShadowMountedWitness['lights'][number][]=[];
    const projections:(()=>boolean)[]=[];
    const spotKeys=new Set<string>();
    for(const {depth} of selected){
      const {spot,basis,projection,coverage,geometryPolicy,limits}=depth;
      const actual=optics()?.lights.find(row=>row.key===spot.key);
      if(!actual||!(actual.light instanceof three.SpotLight)||spotKeys.has(spot.key)){fail('lighting');return;}
      spotKeys.add(spot.key);
      const light=actual.light;
      const view=createStaticShadowSpotView(three,()=>optics()?.lights.find(row=>row.key===spot.key),spot,basis);
      const proven=view?.coverage(witness.drawKeys,draws,geometryPolicy,limits.maxReferences);
      if(proven?.status!=='covered'||coverage.status!=='covered'||proven.near!==coverage.near||proven.far!==coverage.far||
        !same(proven.casters,coverage.casters)||!same(proven.outsideCasters,coverage.outsideCasters)||
        !same(proven.receivers,coverage.receivers)||!same(proven.outsideReceivers,coverage.outsideReceivers)){fail('coverage');return;}
      const stable=()=>same(view?.clipFromWorld(projection,geometryPolicy.projectionMath),coverage.clipFromWorld);
      if(!stable()){fail('projection');return;}
      projections.push(stable);
      lights.push({sourceId:spot.key,kind:'spot',light});
    }
    const verifyFitted=(ownsShader?:FittedReceiverShaderOwner)=>{
      const snapshot=fittedSnapshot;
      if(!fitted||!fittedRoles||!snapshot)return !fitted;
      if(fittedMount?.current(ownsShader)!==true)return false;
      const release=scope.reserve(4*first.depth.limits.maxScalars);
      if(!release)return false;
      try{
        const bindings:FittedShadowDrawBinding[]=[];
        const roles=physical.filter(row=>fittedRoles.has(row.key));
        const latest=observeMountedShadowDraws(three,{read:()=>roles},renderer,sourceFor,first.depth.limits.maxScalars,
          undefined,undefined,{roleKeys:fittedRoles,draw:binding=>bindings.push(binding),ownsShader});
        return !!latest&&sameMountedStaticShadowDraws(snapshot.observed,latest)&&
          !!fittedDrawIdentities(three,scene,bindings,fitted.materialRows,owned,snapshot.identities);
      }finally{release();}
    };
    const current=(phase:ShadowDrawPhase='live',ownsShader?:FittedReceiverShaderOwner)=>{
      if(closed)return false;
      const ready=topologyCurrent()&&!renderer.localClippingEnabled&&!renderer.clippingPlanes.length&&
        collect.every(row=>row.current(phase))&&projections.every(check=>check())&&(!fitted||verifyFitted(ownsShader)&&[...normals.values()].every(row=>row.current()));
      if(fitted&&!ready)close();
      return ready;
    };
    if(!current()){fail('topology');return;}
    const receivers:OrdinaryShadowMountedWitness['receivers'][number][]=[];
    for(const {draw,mesh,group,material} of collect){
      if(!declared.get(draw.key)?.receives)continue;
      if(!(material instanceof three.MeshStandardMaterial)){fail('receiver');return;}
      receivers.push({key:draw.key,mesh,group,material,current:()=>!closed&&ownerCurrent()});
    }
    if(fitted){
      const groups=new Map<typeof fittedBindings[number]['mesh'],Map<number|null,{
        group:number|null;material:typeof fittedBindings[number]['material'];keys:string[];
      }>>();
      for(const row of fittedBindings){
        if(!declared.get(row.key)?.receives)return;
        const index=row.group===null?null:row.mesh.geometry.groups.indexOf(row.group);
        if(index!==null&&index<0)return;
        const byIndex=groups.get(row.mesh)??new Map();
        const group=byIndex.get(index)??{group:index,material:row.material,keys:[]};
        if(group.material!==row.material)return;
        group.keys.push(row.key);
        byIndex.set(index,group);groups.set(row.mesh,byIndex);
      }
      for(const [mesh,byIndex] of groups)for(const {group,material,keys} of byIndex.values()){
        if(!(material instanceof three.MeshStandardMaterial))return;
        if(mesh instanceof three.InstancedMesh){
          const groupKey=keys[0]?.split('/instance/')[0];
          if(!groupKey||keys.length!==mesh.count||keys.some((key,ordinal)=>key!==staticShadowInstanceKey(groupKey,ordinal)))return;
        }else if(keys.length!==1)return;
        const kind=mesh.userData.architecturalFinish?.kind;
        const fittedWall=kind==='structure'||kind==='finish'?kind:undefined;
        receivers.push({key:keys[0]!,logicalKeys:Object.freeze(keys),mesh,group,material,fittedWall,current:()=>!closed&&ownerCurrent()});
      }
      for(const [index,row] of receivers.entries()){
        const {mesh}=row;
        const normal=normals.get(mesh)??await bindStaticShadowReceiverNormals(three,mesh,topologyCurrent,charge,
          mesh instanceof three.InstancedMesh?'architectural-instances':undefined);
        if(!normal?.current())return;
        normals.set(mesh,normal);
        receivers[index]={...row,observedNormalSha256:normal.sha256,current:()=>!closed&&row.current()&&normals.get(mesh)?.current()===true};
      }
      if(!current())return;
    }
    holding=true;
    return {lights,receivers,current,close};
  }finally{if(!holding)close();}
}
