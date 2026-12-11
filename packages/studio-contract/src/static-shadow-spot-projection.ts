// SPDX-License-Identifier: AGPL-3.0-or-later

/** The marker is included in the sampling identity and the capture geometry. */
export const STATIC_SPOT_PROJECTION_MATH = 'binary64-v1' as const;
export type StaticSpotProjectionMath = typeof STATIC_SPOT_PROJECTION_MATH;

const HALF_PI = Math.PI / 2;
const QUARTER_PI = Math.PI / 4;
// Low part of mathematical pi/2, used only with the reduced complement.
const HALF_PI_TAIL = 6.123233995736766e-17;
const TAN_EIGHTH_PI = 0.41421356237309503;

/** Nonnegative inputs only. All steps are separately rounded binary64
 * operations in the written order. Fixed reductions and term counts are
 * part of the numeric recipe, independent of the host's transcendentals. */
function deterministicTan(angle: number): number {
  const reciprocal = angle > QUARTER_PI;
  const x = reciprocal ? (HALF_PI - angle) + HALF_PI_TAIL : angle;
  const square = x * x;
  let sine = x;
  let cosine = 1;
  let sineTerm = x;
  let cosineTerm = 1;
  // Taylor series on [0, pi/4]. No range-dependent iteration or fused steps.
  for (let i = 1; i <= 11; i++) {
    sineTerm = (-sineTerm * square) / ((2 * i) * (2 * i + 1));
    cosineTerm = (-cosineTerm * square) / ((2 * i - 1) * (2 * i));
    sine += sineTerm;
    cosine += cosineTerm;
  }
  return reciprocal ? cosine / sine : sine / cosine;
}

function deterministicAtan(slope: number): number {
  const reciprocal = slope > 1;
  const unit = reciprocal ? 1 / slope : slope;
  const translated = unit > TAN_EIGHTH_PI;
  const x = translated ? (unit - 1) / (unit + 1) : unit;
  const square = x * x;
  // Taylor series in Horner order on [-tan(pi/8), tan(pi/8)].
  let series = 0;
  for (let i = 23; i >= 0; i--) {
    series = (i % 2 === 0 ? 1 : -1) / (2 * i + 1) + square * series;
  }
  const angle = x * series;
  const reduced = translated ? QUARTER_PI + angle : angle;
  return reciprocal ? HALF_PI - reduced : reduced;
}

/** Unmarked captures retain their original numerical interpretation. */
export function staticSpotProjectionSlope(angle: number, math?: StaticSpotProjectionMath): number {
  if (!Number.isFinite(angle) || angle <= 0 || angle >= HALF_PI) return NaN;
  if (math === undefined) return Math.tan(angle);
  return math === STATIC_SPOT_PROJECTION_MATH ? deterministicTan(angle) : NaN;
}

export function expandStaticSpotHalfAngle(
  beamHalfAngle: number, expansion: number, filterInset: number,
): number {
  if (!Number.isFinite(expansion) || expansion <= 1 ||
      !Number.isFinite(filterInset) || filterInset < 0 || filterInset >= 1) return NaN;
  const slope = staticSpotProjectionSlope(beamHalfAngle, STATIC_SPOT_PROJECTION_MATH) *
    expansion / (1 - filterInset);
  if (!Number.isFinite(slope) || slope <= 0) return NaN;
  const angle = deterministicAtan(slope);
  return angle > 0 && angle < HALF_PI ? angle : NaN;
}

/** The symmetric WebGL frustum consumes the very slope used by coverage.
 * Angle-to-degrees-to-angle conversion is intentionally absent in v1. */
export function staticSpotFrustumEdges(angle: number, aspect: number, near: number) {
  const slope = staticSpotProjectionSlope(angle, STATIC_SPOT_PROJECTION_MATH);
  const top = near * slope;
  const height = 2 * top;
  const width = aspect * height;
  const left = -0.5 * width;
  if (![near, top, height, width].every(value => Number.isFinite(value) && value > 0)) return;
  return {left, right: left + width, top, bottom: top - height};
}
