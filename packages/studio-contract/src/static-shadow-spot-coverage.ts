// SPDX-License-Identifier: AGPL-3.0-or-later
import {staticSpotProjectionSlope, type StaticSpotProjectionMath} from './static-shadow-spot-projection.js';

type Point = readonly [x: number, y: number, depth: number];

export interface StaticSpotDrawBounds {
  key: string;
  // Closed bounds of every effective vertex in the exact settled spot view.
  // x/y follow the camera axes and positive depth points away from the emitter.
  min: Point;
  max: Point;
  receives: boolean;
}

export interface StaticSpotGeometryPolicy {
  // Angular values are half angles, in radians. Projection aspect is the
  // effective camera aspect, including the eventual sampling layout.
  beamHalfAngle: number;
  projectionHalfAngle: number;
  projectionAspect: number;
  projectionMath?: StaticSpotProjectionMath;
  // Independently established allowance on each light-space axis, including
  // numeric error and receiver normal bias. The filter inset is a fraction
  // of each projection half-width, from that axis's edge toward the center.
  spatialGuard: number;
  filterInset: number;
  minimumNear: number;
}

type StaticSpotCoverage =
  | {status: 'unresolved'; reason: 'inventory' | 'projection' | 'near-plane' | 'sampling-footprint'}
  | {status: 'outside'; outsideReceivers: readonly string[]}
  | {
    status: 'covered';
    near: number;
    far: number;
    receivers: readonly string[];
    outsideReceivers: readonly string[];
    casters: readonly string[];
    outsideCasters: readonly string[];
  };

const positive = (value: number) => Number.isFinite(value) && value > 0;
const halfAngle = (value: number) => positive(value) && value < Math.PI / 2;
const stableKey = (value: string) => typeof value === 'string' && value.length > 0;
const point = (value: Point) => Array.isArray(value) && value.length === 3 &&
  Number.isFinite(value[0]) && Number.isFinite(value[1]) && Number.isFinite(value[2]);

function closerToAxis(min: number, max: number) {
  return Math.max(0, min, -max);
}

function outsideEnvelope(min: Point, max: Point, xSlope: number, ySlope: number) {
  const deepest = max[2];
  return deepest < 0 ||
    closerToAxis(min[0], max[0]) > xSlope * deepest ||
    closerToAxis(min[1], max[1]) > ySlope * deepest;
}

/** Shared angular and filter-footprint admission for both bounds paths. */
type GuardedAperture={beamSlope:number;horizontalSlope:number;verticalSlope:number;usableSlope:number};
export function staticSpotGuardedAperture(policy:StaticSpotGeometryPolicy):
  GuardedAperture|Extract<StaticSpotCoverage,{status:'unresolved'}>{
  const {beamHalfAngle, projectionHalfAngle, projectionAspect, spatialGuard, filterInset, minimumNear} = policy;
  if (!halfAngle(beamHalfAngle) || !halfAngle(projectionHalfAngle) || !positive(projectionAspect) ||
      !positive(spatialGuard) || !positive(minimumNear) || !Number.isFinite(filterInset) ||
      filterInset < 0 || filterInset >= 1) return {status: 'unresolved', reason: 'projection'} as const;

  const beamSlope = staticSpotProjectionSlope(beamHalfAngle, policy.projectionMath);
  const verticalSlope = staticSpotProjectionSlope(projectionHalfAngle, policy.projectionMath);
  const horizontalSlope = verticalSlope * projectionAspect;
  const usableSlope = Math.min(horizontalSlope, verticalSlope) * (1 - filterInset);
  if (!positive(beamSlope) || !positive(horizontalSlope) || !positive(verticalSlope) || usableSlope <= beamSlope) {
    return {status: 'unresolved', reason: 'sampling-footprint'} as const;
  }

  return {beamSlope,horizontalSlope,verticalSlope,usableSlope};
}

/**
 * Classify one settled spot across a whole opaque physical draw inventory.
 * The caller supplies conservative bounds from independently verified geometry
 * in that spot's pinned Three view, together with its approved numeric policy.
 * Every admitted physical draw is a potential caster. Do not traverse portals,
 * rank by visibility or exclude a fixture by role. A proved outside draw can be
 * skipped; ambiguous and near-emitter draws are never silently removed.
 *
 * This is the geometric part of a projection plan. It does not authenticate the
 * draw inventory, select a texture layout or prove the claimed sampling guard.
 */
export function classifyStaticSpotCoverage(
  expectedDrawKeys: readonly string[],
  bounds: readonly StaticSpotDrawBounds[],
  policy: StaticSpotGeometryPolicy,
): StaticSpotCoverage {
  const aperture=staticSpotGuardedAperture(policy);
  if('status' in aperture)return aperture;
  const {beamSlope,horizontalSlope,verticalSlope}=aperture;
  const {spatialGuard}=policy;

  const pending = new Set<string>();
  for (const key of expectedDrawKeys) {
    if (!stableKey(key) || pending.has(key)) return {status: 'unresolved', reason: 'inventory'};
    pending.add(key);
  }
  if (!pending.size || pending.size !== bounds.length) return {status: 'unresolved', reason: 'inventory'};

  const receivers: string[] = [], outsideReceivers: string[] = [];
  const casters: string[] = [], outsideCasters: string[] = [];
  let nearest = Infinity, farthest = -Infinity, nearestReceiver = Infinity;
  for (const draw of bounds) {
    if (!draw || !pending.delete(draw.key) || !point(draw.min) || !point(draw.max) ||
        typeof draw.receives !== 'boolean' || draw.min.some((value, axis) => value > draw.max[axis]!)) {
      return {status: 'unresolved', reason: 'inventory'};
    }
    const [xMin, yMin, dMin] = draw.min, [xMax, yMax, dMax] = draw.max;
    const min: Point = [xMin - spatialGuard, yMin - spatialGuard, dMin - spatialGuard];
    const max: Point = [xMax + spatialGuard, yMax + spatialGuard, dMax + spatialGuard];
    if (!point(min) || !point(max) || draw.min.some((value, axis) => min[axis]! >= value) ||
        draw.max.some((value, axis) => max[axis]! <= value)) {
      return {status: 'unresolved', reason: 'projection'};
    }

    const caster = !outsideEnvelope(min, max, horizontalSlope, verticalSlope);
    const receiver = draw.receives && !outsideEnvelope(min, max, beamSlope, beamSlope);
    (caster ? casters : outsideCasters).push(draw.key);
    if (draw.receives) (receiver ? receivers : outsideReceivers).push(draw.key);
    if (receiver) nearestReceiver = Math.min(nearestReceiver, min[2]);
    if (caster || receiver) {
      nearest = Math.min(nearest, min[2]);
      farthest = Math.max(farthest, max[2]);
    }
  }
  return finishCoverage(aperture,policy,{receivers,outsideReceivers,casters,outsideCasters,
    nearest,farthest,nearestReceiver});
}

type CoverageDepths={
  receivers:string[];outsideReceivers:string[];casters:string[];outsideCasters:string[];
  nearest:number;farthest:number;nearestReceiver:number;
};

function finishCoverage(
  aperture:GuardedAperture, policy:StaticSpotGeometryPolicy,
  depths:CoverageDepths,
):StaticSpotCoverage{
  const {beamSlope,usableSlope}=aperture, {minimumNear,spatialGuard}=policy;
  const {receivers,outsideReceivers,casters,outsideCasters,nearest,farthest,nearestReceiver}=depths;
  if (!receivers.length) return {status: 'outside', outsideReceivers: outsideReceivers.sort()};

  // Keep a strict extra separation from all guarded caster/receiver bounds.
  // Range cutoffs and Viewer live near/far budgets do not establish that gap.
  const near = Math.max(minimumNear, nearest - spatialGuard);
  const far = farthest + spatialGuard;
  if (!(near < nearest)) return {status: 'unresolved', reason: 'near-plane'};
  if (!Number.isFinite(far) || !(far > farthest)) return {status: 'unresolved', reason: 'projection'};

  // At the beam edge, |x| <= depth * tan(angle). A bounded offset
  // increases the projected slope by at most guard * (1 + slope) / depth.
  // The same bound applies on y. Require room for the actual filter inset too.
  const guardedSlope = beamSlope + spatialGuard * (1 + beamSlope) / nearestReceiver;
  if (!(usableSlope > guardedSlope)) return {status: 'unresolved', reason: 'sampling-footprint'};

  return {status: 'covered', near, far, receivers: receivers.sort(), outsideReceivers: outsideReceivers.sort(),
    casters: casters.sort(), outsideCasters: outsideCasters.sort()};
}


export interface StaticSpotApertureDraw {
  key:string;
  receives:boolean;
  casterDepths?:readonly [number,number];
  receiverDepths?:readonly [number,number];
}

/** Close the exact draw roster after independently clipping its indexed
 * triangles to the guarded caster and receiver apertures in light space. */
export function classifyStaticSpotApertureCoverage(
  expectedDrawKeys:readonly string[], draws:readonly StaticSpotApertureDraw[], policy:StaticSpotGeometryPolicy,
):StaticSpotCoverage{
  const aperture=staticSpotGuardedAperture(policy);
  if('status' in aperture)return aperture;
  const keys=new Set(expectedDrawKeys);
  if(!keys.size||keys.size!==expectedDrawKeys.length||keys.size!==draws.length)return {status:'unresolved',reason:'inventory'};
  const depths:CoverageDepths={receivers:[],outsideReceivers:[],casters:[],outsideCasters:[],
    nearest:Infinity,farthest:-Infinity,nearestReceiver:Infinity};
  const range=(values:readonly [number,number])=>values.length===2&&values.every(Number.isFinite)&&values[0]<=values[1];
  const add=(values:readonly [number,number])=>{
    const near=values[0]-policy.spatialGuard, far=values[1]+policy.spatialGuard;
    if(!Number.isFinite(near)||!Number.isFinite(far)||near>=values[0]||far<=values[1])return;
    depths.nearest=Math.min(depths.nearest,near);
    depths.farthest=Math.max(depths.farthest,far);
    return near;
  };
  for(const draw of draws){
    if(!draw||!stableKey(draw.key)||!keys.delete(draw.key)||typeof draw.receives!=='boolean'||
       draw.casterDepths&&!range(draw.casterDepths)||
       draw.receiverDepths&&(!draw.receives||!draw.casterDepths||!range(draw.receiverDepths)))
      return {status:'unresolved',reason:'inventory'};
    (draw.casterDepths?depths.casters:depths.outsideCasters).push(draw.key);
    if(draw.receives)(draw.receiverDepths?depths.receivers:depths.outsideReceivers).push(draw.key);
    if(draw.casterDepths&&add(draw.casterDepths)===undefined)return {status:'unresolved',reason:'projection'};
    if(draw.receiverDepths){
      const near=add(draw.receiverDepths);
      if(near===undefined)return {status:'unresolved',reason:'projection'};
      depths.nearestReceiver=Math.min(depths.nearestReceiver,near);
    }
  }
  return finishCoverage(aperture,policy,depths);
}
