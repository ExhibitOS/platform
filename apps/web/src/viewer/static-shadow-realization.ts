// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {ObservedShadowOptics} from './static-shadow-optics';
import type {StaticShadowArtworkDemand, StaticShadowArtworkDemandResult} from './static-shadow-artwork-demand';
import type {MountedStaticShadowDepthRequest} from './static-shadow-mounted-depth';

type Role = Readonly<{key: string; branch: string}>;
type DrawRoots = readonly Three.Mesh[];
type SettledRole = Readonly<Role & {roots: DrawRoots}>;
export type StaticShadowRoleStatus = 'verified' | 'failed' | 'deferred';
export type RegisterStaticShadowRole = (role: Role, read: () => DrawRoots | undefined,
  status?: () => StaticShadowRoleStatus) => void;

/** An export-only owner supplies the independently declared role/branch set. */
export function createStaticShadowRealization<T extends object>(
  source: T,
  expectedRoles: readonly Role[],
  isCurrent: () => boolean,
  artworkDemand?: StaticShadowArtworkDemand,
  depthRequest?: MountedStaticShadowDepthRequest,
) {
  const expected = new Map<string, string>();
  let refused = expectedRoles.length === 0;
  for (const {key, branch} of expectedRoles) {
    if (!key || !branch || expected.has(key)) refused = true;
    expected.set(key, branch);
  }
  const outcomes = new Map<string, () => DrawRoots | undefined>();
  const statuses = new Map<string, () => StaticShadowRoleStatus>();
  let leaseCurrent: (() => boolean) | undefined;
  let opticalObservation: (() => ObservedShadowOptics | undefined) | undefined;
  const demand = artworkDemand && {signal:artworkDemand.signal,roles:artworkDemand.roles.map(role=>({...role}))};
  let demandResult: StaticShadowArtworkDemandResult | undefined;
  let projectionTaken = false;
  let rendererRetirement:Promise<void>|undefined;
  const current = () => !refused && isCurrent() && leaseCurrent?.() === true;
  return {
    observeRendererRetirement(retirement:Promise<void>){
      rendererRetirement=retirement;
    },
    waitForRendererRetirement(){
      if(!rendererRetirement)throw Error('STATIC_SHADOW_CAPTURE_RELEASE_UNCONFIRMED');
      return rendererRetirement;
    },
    attach(actualSource: T, mounted: () => boolean): RegisterStaticShadowRole | undefined {
      if (refused || leaseCurrent || actualSource !== source || !isCurrent() || !mounted()) {
        refused = true;
        return;
      }
      leaseCurrent = mounted;
      return ({key, branch}, read, status) => {
        if (expected.get(key) !== branch || outcomes.has(key)) refused = true;
        else {
          outcomes.set(key, read);
          if (status) statuses.set(key, status);
        }
      };
    },
    artworkDemand() {
      if (!demand || !current()) return;
      return {
        signal:demand.signal,
        roles:demand.roles,
        current:()=>current()&&!demand.signal.aborted,
        finish(result: StaticShadowArtworkDemandResult) {
          if (demandResult === undefined) demandResult = result;
        },
      };
    },
    readArtworkDemandResult:()=>current()&&!demand?.signal.aborted ? demandResult : undefined,
    takeDepthRequest() {
      if (!depthRequest || projectionTaken || !current() || depthRequest.signal.aborted) return;
      projectionTaken = true;
      return depthRequest;
    },
    observeOptics(read: () => ObservedShadowOptics | undefined) {
      if (refused || opticalObservation || !isCurrent() || !leaseCurrent?.()) refused = true;
      else opticalObservation = read;
    },
    readOptics(): ObservedShadowOptics | undefined {
      if (refused || !isCurrent() || !leaseCurrent?.()) return;
      const result = opticalObservation?.();
      if (!refused && isCurrent() && leaseCurrent()) return result;
    },
    readStatuses() {
      if (refused || !isCurrent() || !leaseCurrent?.()) return;
      const result = [...statuses].map(([key, read]) => ({key, status: read()}));
      if (!refused && isCurrent() && leaseCurrent()) return result;
    },
    // This closes the role roster only. Draw/material coverage is verified by
    // the subsequent encoder against these exact live producer references.
    read(): readonly SettledRole[] | undefined {
      if (!current() || demand && (demand.signal.aborted || demandResult!=='complete') || outcomes.size !== expected.size) return;
      const roles: SettledRole[] = [];
      const seen = new Set<Three.Mesh>();
      for (const [key, branch] of expected) {
        const roots = outcomes.get(key)?.();
        if (!roots?.length) return;
        for (const root of roots) {
          if (!root || seen.has(root)) return;
          seen.add(root);
        }
        roles.push({key, branch, roots: [...roots]});
      }
      if (current() && !demand?.signal.aborted) return roles;
    },
  };
}

export type StaticShadowRealization<T extends object> = ReturnType<typeof createStaticShadowRealization<T>>;

/** Report the same settled producer roots, or refuse a missing/replaced/extra draw. */
export function observeStaticShadowRoots(
  three: typeof Three,
  parent: Three.Object3D,
  currentChildren: () => readonly Three.Object3D[],
) {
  const roots = [...currentChildren()];
  return (): DrawRoots | undefined => {
    const now = currentChildren();
    if (now.length !== roots.length) return;
    const meshes: Three.Mesh[] = [];
    for (const [index, root] of roots.entries()) {
      if (now[index] !== root || root.parent !== parent || !root.visible || root.children.length ||
        !(root instanceof three.Mesh) || Array.isArray(root.material) && !root.material.length) return;
      meshes.push(root);
    }
    return meshes;
  };
}

export function observeStaticShadowSubtree(three: typeof Three, model: Three.Object3D) {
  const topology = new Map<Three.Object3D, readonly Three.Object3D[]>();
  const meshes: Three.Mesh[] = [];
  for (const node of model.getObjectsByProperty('visible', true)) {
    if (node instanceof three.Mesh) meshes.push(node);
    else if (!(node instanceof three.Group) && node.constructor !== three.Object3D) return;
    topology.set(node, [...node.children]);
  }
  if (!meshes.length || [...topology.values()].some(children => children.some(child => !topology.has(child)))) return;
  return () => {
    for (const [node, children] of topology) {
      if (!node.visible || node.children.length !== children.length ||
        children.some((child, index) => child.parent !== node || node.children[index] !== child)) return;
    }
    return meshes;
  };
}
