// SPDX-License-Identifier: AGPL-3.0-or-later
import type {PublicPublication} from '../publication-client';

export type PlaybackAttachStage='binding'|'mounted'|'resource'|'receiver';
export type PlaybackStartupCheckpoint=PlaybackAttachStage|'before-worker'|'materials-optics'|
  'realization-poll'|'png-wait';
export type PlaybackRealizationWait='registration-incomplete'|'invalid-witness'|'registered-artwork-deferred';
export type PlaybackArtworkWait='pending'|'other-variant'|'requested-idle'|'no-current-request';
export type PlaybackRosterGap='missing-registration'|'invalid-root'|'incomplete-scan'|
  'unread-other-witness'|'unread-artwork-status-unknown'|'multiple-deferred-artworks'|
  `${'png'|'glb'}-${PlaybackArtworkWait}`;
export type PlaybackRefusal=PlaybackAttachStage|'planning'|'inventory'|'startup'|'realization'|
  'warm-up'|'before-frame'|'after-lighting'|'currentness';
export type PlaybackMountedFailure='witness'|'topology'|'draw'|'canonical'|'lighting'|'coverage'|'projection'|
  'receiver'|'resource'|`draw-${'source'|'geometry'|'material'|'budget'}`;

type PlaybackPreparationRefusal='planning'|'inventory'|'preparation-timeout'|'preparation-error'|'registration';

// Scope observed pre-registration refusals to the exact publication object.
const planRefusals=new WeakMap<PublicPublication,PlaybackPreparationRefusal>();

export function recordOrdinaryShadowPlanRefusal(publication:PublicPublication,reason:PlaybackPreparationRefusal) {
  if(!planRefusals.has(publication))planRefusals.set(publication,reason);
}

export function ordinaryShadowPreparationRefusal(publication:PublicPublication|undefined) {
  return publication&&planRefusals.get(publication);
}

export function ordinaryShadowUnregisteredRefusal(publication:PublicPublication|undefined) {
  const refusal=ordinaryShadowPreparationRefusal(publication);
  return refusal==='planning'||refusal==='inventory'?refusal:undefined;
}

export type PlaybackFrameFailure=Readonly<{
  phase:'live-transfer'|'warm-up'|'warm-up-pin'|'warm-up-compile'|'prepare'|'after-lighting';
  reason:'controller'|'mounted'|'shadow-flags'|'resident-map'|'resident-map-pass'|'owner'|'lighting'|
    'renderer'|'slots'|'receivers'|'material-use'|'shader-hook'|'cache-program'|'uniform-identity'|'link'|'location'|'exception';
}>;
export type PlaybackFrameFailureObserver=(failure:PlaybackFrameFailure)=>void;

export function reportPlaybackFrameFailure(observer:PlaybackFrameFailureObserver|undefined,
  phase:PlaybackFrameFailure['phase'],reason:PlaybackFrameFailure['reason']){
  try{observer?.({phase,reason});}catch{/* Diagnostics cannot affect playback ownership. */}
}
