// SPDX-License-Identifier: AGPL-3.0-or-later
import {freezeCanonical} from '@exhibitos/studio-contract';
import type {PublicPublication} from '../publication-client';
import type {ShadowCapturePlan} from '../headless-static-shadow';
import {planMountedStaticShadowWitnesses} from './static-shadow-capture-witnesses';
import {joinCanonicalStaticShadowDraws} from './static-shadow-canonical-draws';
import {observeMountedShadowDraws,type MountedStaticShadowDraw} from './static-shadow-mounted-draws';
import {matchMountedStaticShadowOptics} from './static-shadow-mounted-depth';
import {ownsStaticShadowReceiverShader} from './static-shadow-receiver-pass';
import {createStaticShadowSpotView} from './static-shadow-spot-view';
import type {OrdinaryShadowMountedScope,OrdinaryShadowMountedWitness} from './static-shadow-private-playback';

const same=(a:ArrayLike<unknown>|undefined,b:ArrayLike<unknown>)=>
  a!==undefined&&a.length===b.length&&Array.prototype.every.call(a,(value:unknown,i:number)=>value===b[i]);

/** Join independently planned draws to the actual registered role roots.
 * Only the admitted stock visual surrogates are excluded. WebGL program
 * selection still requires the independent receiver normal proofs. */
export async function bindOrdinaryShadowMountedPlayback(
  scope:OrdinaryShadowMountedScope,exhibition:PublicPublication['exhibition'],
  captures:readonly ShadowCapturePlan[],
):Promise<OrdinaryShadowMountedWitness|undefined> {
  const {three,renderer,realization}=scope;
  const selected=captures.filter(row=>row.depth.quality===scope.quality);
  const first=selected[0];
  if(!first||!scope.current())return;
  const expected=freezeCanonical([first.roles,first.artwork,first.nonblocking??[],first.depth.expected,first.depth.optics,first.depth.source]);
  if(selected.some(row=>freezeCanonical([row.roles,row.artwork,row.nonblocking??[],row.depth.expected,row.depth.optics,row.depth.source])!==expected))return;
  const witness=await planMountedStaticShadowWitnesses(three,first,exhibition,scope.current);
  const roles=realization.read();
  if(!witness||!roles||roles.length!==first.roles.length||!scope.current())return;
  const physical=roles.filter(role=>!witness.nonblocking.has(role.key));
  if(physical.length!==first.depth.expected.length)return;

  let closed=false,holding=false;
  const collect:MountedStaticShadowDraw[]=[];
  const releases:(()=>void)[]=[];
  const charge=(bytes:number)=>{
    const release=scope.reserve(bytes);
    if(!release)return false;
    releases.push(release);
    return true;
  };
  const close=()=>{
    closed=true;
    collect.length=0;
    for(const release of releases.splice(0))release();
  };
  const optics=()=>{
    const actual=realization.readOptics();
    if(actual&&matchMountedStaticShadowOptics(actual,first.depth.optics))return actual;
  };
  const topologyCurrent=()=>{
    const actual=realization.read();
    return !closed&&!scope.signal.aborted&&scope.current()&&!!actual&&actual.length===roles.length&&
      actual.every((row,i)=>{
        const pinned=roles[i]!;
        return row.key===pinned.key&&row.branch===pinned.branch&&same(row.roots,pinned.roots)&&
          (witness.nonblocking.get(row.key)?.(row.roots)??true);
      });
  };
  try{
    if(!topologyCurrent())return;
    const observed=observeMountedShadowDraws(three,{read:()=>physical},renderer,key=>{
      const binding=witness.witnesses.get(key);
      const role=physical.find(row=>row.key===key);
      if(role&&binding?.branch===role.branch)return {sha256:binding.sha256,roots:role.roots};
    },first.depth.limits.maxScalars,{draw:row=>collect.push(row),ownsShader:ownsStaticShadowReceiverShader,chargeBytes:charge});
    if(!observed||observed.length!==physical.length||observed.some(row=>row.outcome!=='observed')||
      !topologyCurrent())return;
    const digestBytes=collect.reduce((max,row)=>Math.max(max,128+row.draw.positions.byteLength+row.draw.indices.byteLength),0);
    const releaseDigest=scope.reserve(2*digestBytes);
    if(!releaseDigest)return;
    let canonical;
    try{canonical=await joinCanonicalStaticShadowDraws(observed,first.depth.expected,topologyCurrent,first.depth.limits.maxDigestBytes);}
    finally{releaseDigest();}
    if(!canonical||canonical.some(role=>role.outcome!=='drawn')||!topologyCurrent())return;
    const declared=new Map(first.depth.expected.flatMap(role=>role.draws.map(draw=>[draw.key,draw] as const)));
    if(declared.size!==collect.length||!collect.every(row=>declared.has(row.draw.key)&&row.current()))return;
    const draws=collect.map(row=>({...row.draw,receives:declared.get(row.draw.key)!.receives}));
    const lights:OrdinaryShadowMountedWitness['lights'][number][]=[];
    const projections:(()=>boolean)[]=[];
    const spotKeys=new Set<string>();
    for(const {depth} of selected){
      const {spot,basis,projection,coverage,geometryPolicy,limits}=depth;
      const actual=optics()?.lights.find(row=>row.key===spot.key);
      if(!actual||!(actual.light instanceof three.SpotLight)||spotKeys.has(spot.key))return;
      spotKeys.add(spot.key);
      const light=actual.light;
      const view=createStaticShadowSpotView(three,()=>optics()?.lights.find(row=>row.key===spot.key),spot,basis);
      const proven=view?.coverage(witness.drawKeys,draws,geometryPolicy,limits.maxReferences);
      if(proven?.status!=='covered'||coverage.status!=='covered'||proven.near!==coverage.near||proven.far!==coverage.far||
        !same(proven.casters,coverage.casters)||!same(proven.outsideCasters,coverage.outsideCasters)||
        !same(proven.receivers,coverage.receivers)||!same(proven.outsideReceivers,coverage.outsideReceivers))return;
      const stable=()=>same(view?.clipFromWorld(projection),coverage.clipFromWorld);
      if(!stable())return;
      projections.push(stable);
      lights.push({sourceId:spot.key,kind:'spot',light});
    }
    const current=()=>topologyCurrent()&&!renderer.localClippingEnabled&&!renderer.clippingPlanes.length&&
      collect.every(row=>row.current())&&projections.every(check=>check());
    if(!current())return;
    const receivers:OrdinaryShadowMountedWitness['receivers'][number][]=[];
    for(const {draw,mesh,group,material} of collect){
      if(!declared.get(draw.key)?.receives)continue;
      if(!(material instanceof three.MeshStandardMaterial))return;
      receivers.push({key:draw.key,mesh,group,material,current:()=>!closed&&scope.current()});
    }
    holding=true;
    return {lights,receivers,current,close};
  }finally{if(!holding)close();}
}
