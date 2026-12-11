// SPDX-License-Identifier: AGPL-3.0-or-later
import type {StaticShadowCaptureProgress} from './static-shadow-realization';

export type StaticShadowCaptureDeclineStage =
  'mount-artwork'|'mount-workspace'|'mount-prerequisites'|'depth-unclaimed'|'depth-not-started'|
  'depth-quality'|'depth-optics'|'depth-projection'|'depth-snapshot-budget'|'depth-budget'|
  'depth-role'|'depth-draw'|'depth-coverage'|'depth-renderer'|'depth-handoff';

export type StaticShadowCaptureFailureStage='INPUT'|'SOURCE'|'MOUNTED_PLAN'|'MOUNT_RUNTIME'|
  'DEPTH_READBACK'|'RENDERER_DISPOSAL'|'ZERO_RESERVE'|'DEADLINE';

/** Private WebKit errors expose only the failed checked phase. Retaining the
 * original phase must not hide a separate unconfirmed cleanup from close. */
export class StaticShadowCaptureFailure extends Error {
  disposalUnconfirmed=false;

  constructor(stage:StaticShadowCaptureFailureStage, readonly deadlineAt?:Readonly<{
    phase:Exclude<StaticShadowCaptureFailureStage,'DEADLINE'>;
    lastProgress?:StaticShadowCaptureProgress;
  }>) {
    super(`STATIC_SHADOW_CAPTURE_FATAL_${stage}`);
  }
}
