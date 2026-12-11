// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {ObservedShadowOptics} from './static-shadow-optics';
import type {StaticShadowArtworkDemand, StaticShadowArtworkDemandResult} from './static-shadow-artwork-demand';
import type {MountedStaticShadowDepthRequest} from './static-shadow-mounted-depth';
import type {StaticShadowCaptureDeclineStage} from './static-shadow-capture-failure';
import type {PlaybackArtworkWait,PlaybackRealizationWait,PlaybackRosterGap} from './static-shadow-playback-refusal';
import type {StaticShadowArtworkDeclineDetail} from './static-shadow-artwork-diagnostic';

type Role = Readonly<{key: string; branch: string}>;
type DrawRoots = readonly Three.Mesh[];
type SettledRole = Readonly<Role & {roots: DrawRoots}>;
export type StaticShadowRoleStatus = 'verified' | 'failed' | 'deferred';
type PlaybackRosterState = {
  ready:boolean;failed?:boolean;wait?:PlaybackRealizationWait;allowInterim?:boolean;
  rosterGaps?:readonly PlaybackRosterGap[];
};
export type StaticShadowCaptureProgress = 'artwork-pending' | 'artwork-complete' |
  'workspace-pending' | 'workspace-complete' | 'material-pending' | 'material-complete' |
  'optics-pending' | 'optics-complete';
export type RegisterStaticShadowRole = (role: Role, read: () => DrawRoots | undefined,
  status?: () => StaticShadowRoleStatus, artworkWait?: () => PlaybackArtworkWait) => void;

/** An export-only owner supplies the independently declared role/branch set. */
export function createStaticShadowRealization<T extends object>(
  source: T,
  expectedRoles: readonly Role[],
  isCurrent: () => boolean,
  artworkDemand?: StaticShadowArtworkDemand,
  depthRequest?: MountedStaticShadowDepthRequest,
  captureOwner?: Readonly<{
    mountFailed: (outcome: 'mount-failed' | 'source-failed') => void;
    progress: (stage: StaticShadowCaptureProgress) => void;
    decline?: (stage: StaticShadowCaptureDeclineStage, detail?: StaticShadowArtworkDeclineDetail) => void;
  }>,
) {
  const expected = new Map<string, string>();
  let refused = expectedRoles.length === 0;
  for (const {key, branch} of expectedRoles) {
    if (!key || !branch || expected.has(key)) refused = true;
    expected.set(key, branch);
  }
  const outcomes = new Map<string, () => DrawRoots | undefined>();
  const statuses = new Map<string, () => StaticShadowRoleStatus>();
  const artworkWaits = new Map<string, () => PlaybackArtworkWait>();
  let leaseCurrent: (() => boolean) | undefined;
  let opticalObservation: (() => ObservedShadowOptics | undefined) | undefined;
  const demand = artworkDemand && {signal:artworkDemand.signal,roles:artworkDemand.roles.map(role=>({...role}))};
  let demandResult: StaticShadowArtworkDemandResult | undefined;
  let projectionTaken = false;
  let beforeDepthSettled = false;
  let rendererRetirement:Promise<void>|undefined;
  const current = () => !refused && isCurrent() && leaseCurrent?.() === true;
  const reportMountFailure = (outcome: 'mount-failed' | 'source-failed') => {
    if (!depthRequest || beforeDepthSettled || projectionTaken || !isCurrent()) return;
    beforeDepthSettled = true;
    captureOwner?.mountFailed(outcome);
  };
  const readStatuses = () => {
    if (!current()) return;
    const result = [...statuses].map(([key, read]) => ({key, status: read()}));
    if (current()) return result;
  };
  type RosterGaps = {missing:boolean;invalid:boolean;interrupted?:true;unread:{key:string;branch:string}[]};
  // This closes the role roster only. The encoder separately verifies draw/material coverage.
  const readRoster = (gaps?: RosterGaps): readonly SettledRole[] | undefined => {
    if (!current() || demand && (demand.signal.aborted || demandResult!=='complete')) return;
    const missing = outcomes.size !== expected.size;
    if (missing && !gaps) return;
    if (gaps) gaps.missing = missing;
    const roles: SettledRole[] = [];
    const seen = new Set<Three.Mesh>();
    for (const [key, branch] of expected) {
      const read = outcomes.get(key);
      if (!read) continue;
      let roots: DrawRoots | undefined;
      try {roots = read();}
      catch (error) {
        // Additional witnesses after a blocked stock read cannot establish a reason.
        if (!gaps || !gaps.missing && !gaps.invalid && !gaps.unread.length) throw error;
        gaps.interrupted = true;
        return;
      }
      if (!roots?.length) {
        if (!gaps) return;
        if (roots === undefined) gaps.unread.push({key,branch});
        else gaps.invalid = true;
        continue;
      }
      for (const root of roots) {
        if (!root || seen.has(root)) {
          if (!gaps) return;
          gaps.invalid = true;
        } else seen.add(root);
      }
      roles.push({key, branch, roots: [...roots]});
    }
    if (current() && !demand?.signal.aborted) return roles;
  };
  return {
    reportCaptureMountFailure:()=>reportMountFailure('mount-failed'),
    reportCaptureSourceFailure:()=>reportMountFailure('source-failed'),
    settleCaptureBeforeDepth(outcome: 'declined' | 'unconfirmed') {
      if (!depthRequest || beforeDepthSettled || projectionTaken) return;
      // The artwork demand handed to this mounted owner may finish its drain
      // after cancellation. Its latched uncertainty remains teardown evidence.
      const ownedTeardownUnconfirmed = outcome === 'unconfirmed' && demandResult === 'unconfirmed';
      if (!isCurrent() && !ownedTeardownUnconfirmed) return;
      beforeDepthSettled = true;
      depthRequest.settled?.(outcome);
    },
    reportCaptureProgress(stage: StaticShadowCaptureProgress) {
      if (depthRequest && !beforeDepthSettled && isCurrent()) captureOwner?.progress(stage);
    },
    reportCaptureDecline(stage: StaticShadowCaptureDeclineStage, detail?: StaticShadowArtworkDeclineDetail) {
      if (!depthRequest || beforeDepthSettled || !isCurrent()) return;
      if (detail!==undefined) {
        if(stage==='mount-artwork'&&!projectionTaken&&demandResult==='declined'&&current()&&!demand?.signal.aborted)
          captureOwner?.decline?.(stage,detail);
      } else captureOwner?.decline?.(stage);
    },
    captureDepthWasClaimed:()=>projectionTaken,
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
      return ({key, branch}, read, status, artworkWait) => {
        if (expected.get(key) !== branch || outcomes.has(key)) refused = true;
        else {
          outcomes.set(key, read);
          if (status) statuses.set(key, status);
          if (artworkWait) artworkWaits.set(key, artworkWait);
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
    // Read the attached capture recipe before construction without claiming the depth request.
    stockFixtureProjectionMath(actualSource:T) {
      if(actualSource===source&&depthRequest&&!beforeDepthSettled&&!projectionTaken&&
        current()&&depthRequest.current()&&!depthRequest.signal.aborted)
        return depthRequest.geometryPolicy.projectionMath;
    },
    takeDepthRequest() {
      if (!depthRequest || beforeDepthSettled || projectionTaken || !current() || depthRequest.signal.aborted) return;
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
    readStatuses,
    roleLeaseCurrent: current,
    canRegisterRole: ({key,branch}:Role)=>current()&&expected.get(key)===branch&&!outcomes.has(key),
    read: () => readRoster(),
    readPlaybackRoster(allowDeferred?: (key: string) => boolean, diagnose=false): PlaybackRosterState {
      if (demand) return {ready: !!readRoster()};
      const gaps: RosterGaps = {missing:false,invalid:false,unread:[]};
      const roles = readRoster(gaps);
      if (roles && !gaps.missing && !gaps.invalid && !gaps.unread.length) return {ready:true};
      const reported = readStatuses();
      if (reported?.some(row=>row.status==='failed')) return {ready:false,failed:true};
      const blocked = (result:PlaybackRosterState):PlaybackRosterState => {
        if (!diagnose || !reported || !current()) return result;
        const codes = new Set<PlaybackRosterGap>();
        if (gaps.missing) codes.add('missing-registration');
        if (gaps.invalid) codes.add('invalid-root');
        if (gaps.interrupted) codes.add('incomplete-scan');
        const byKey = new Map(reported.map(row=>[row.key,row.status]));
        let deferredArtworks = 0;
        for (const {key,branch} of gaps.unread) {
          const kind = branch==='ordinary-primary-png-plane'?'png':branch==='ordinary-primary-glb'?'glb':undefined;
          if (!kind) {codes.add('unread-other-witness');continue;}
          if (byKey.get(key)!=='deferred') {codes.add('unread-artwork-status-unknown');continue;}
          deferredArtworks++;
          let state:PlaybackArtworkWait|undefined;
          try {state=artworkWaits.get(key)?.();} catch {/* Supplemental observation is optional. */}
          if (state==='pending'||state==='other-variant'||state==='requested-idle'||state==='no-current-request')
            codes.add(`${kind}-${state}`);
          else codes.add('unread-artwork-status-unknown');
        }
        if (deferredArtworks>1) codes.add('multiple-deferred-artworks');
        return codes.size&&current()?{...result,rosterGaps:[...codes].sort()}:result;
      };
      if (!roles || !reported || !current()) return blocked({ready:false});
      if (!gaps.unread.length && gaps.missing !== gaps.invalid)
        return blocked({ready:false,wait:gaps.missing?'registration-incomplete':'invalid-witness'});
      const [unread] = gaps.unread;
      if (gaps.missing || gaps.invalid || gaps.unread.length!==1 || !unread ||
          unread.branch !== 'ordinary-primary-png-plane' && unread.branch !== 'ordinary-primary-glb' ||
          !reported.some(row=>row.key===unread.key&&row.status==='deferred')) return blocked({ready:false});
      const allowInterim=allowDeferred?.(unread.key)===true;
      if (!current()) return {ready:false};
      // Interim permission never makes a missing root ready for baked playback.
      return blocked({ready:false,wait:'registered-artwork-deferred',allowInterim});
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
