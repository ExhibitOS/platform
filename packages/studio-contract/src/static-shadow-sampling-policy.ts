// SPDX-License-Identifier: AGPL-3.0-or-later
import {freezeCanonical} from './freeze.js';
import type {StaticShadowInventory} from './static-shadow-bake.js';
import {staticSpotGuardedAperture, type StaticSpotGeometryPolicy} from './static-shadow-spot-coverage.js';
import {STATIC_SPOT_PROJECTION_MATH, type StaticSpotProjectionMath} from './static-shadow-spot-projection.js';

export interface StaticSpotSamplingRow {
  quality: 'detailed' | 'compact';
  projection: string;
  light: string;
  width: number;
  height: number;
  normalBias: number;
  bias: number;
  radius: number;
  intensity: number;
  geometry: StaticSpotGeometryPolicy;
}

/** A sealed bake descriptor must select one recipe for all its sampling rows. */
export function staticSpotSamplingProjectionRecipe(
  rows: readonly StaticSpotSamplingRow[],
): Readonly<{projectionMath: StaticSpotProjectionMath | undefined}> | undefined {
  const projectionMath = rows[0]?.geometry?.projectionMath;
  if (!rows.length || projectionMath !== undefined && projectionMath !== STATIC_SPOT_PROJECTION_MATH ||
      rows.some(row => !row?.geometry || row.geometry.projectionMath !== projectionMath)) return;
  return {projectionMath};
}

const halfAngle = (value: number) => Number.isFinite(value) && value > 0 && value < Math.PI / 2;
const dimension = (value: number) => Number.isSafeInteger(value) && value > 0;

/** Encode the independently chosen sampling and geometric guards for every
 * planned perspective projection. The producing and consuming renderers
 * must separately establish current geometry, normal and light authority. */
export function canonicalStaticSpotSamplingPolicy(
  inventory: Pick<StaticShadowInventory, 'variants'>,
  rows: readonly StaticSpotSamplingRow[],
): string | undefined {
  const key = (quality: string, projection: string) => JSON.stringify([quality, projection]);
  const projected = new Map<string, string>();
  for (const variant of inventory.variants) {
    for (const projection of variant.projections) {
      const id = key(variant.quality, projection.key);
      if (projection.kind !== 'perspective' || projected.has(id)) return;
      projected.set(id, projection.light);
    }
  }
  if (!projected.size || rows.length !== projected.size) return;
  const policy = new Map<string, StaticSpotSamplingRow>();
  for (const row of rows) {
    if (!row?.geometry) return;
    const {quality, projection, light, width, height, normalBias, bias, radius, intensity} = row;
    const {beamHalfAngle, projectionHalfAngle, projectionAspect, projectionMath, spatialGuard, filterInset, minimumNear} = row.geometry;
    const id = key(quality, projection);
    if (!projected.has(id) || projected.get(id) !== light || policy.has(id) ||
        !dimension(width) || width !== height || 4 * width * height > 25 * 1024 * 1024 ||
        ![normalBias, bias, radius, intensity].every(value => Number.isFinite(value) && Number.isFinite(Math.fround(value))) ||
        normalBias < 0 || radius < 0 || intensity < 0 || intensity > 1 ||
        !halfAngle(beamHalfAngle) || !halfAngle(projectionHalfAngle) || projectionAspect !== 1 ||
        !Number.isFinite(spatialGuard) || spatialGuard <= Math.max(normalBias, Math.fround(normalBias)) ||
        !Number.isFinite(minimumNear) || minimumNear <= 0 ||
        !Number.isFinite(filterInset) || filterInset >= 1 ||
        filterInset <= 2 * (Math.max(radius, Math.fround(radius)) + 1) / width ||
        'status' in staticSpotGuardedAperture(row.geometry)) return;
    policy.set(id, {quality, projection, light, width, height, normalBias, bias, radius, intensity,
      geometry: {beamHalfAngle, projectionHalfAngle, projectionAspect, spatialGuard, filterInset, minimumNear,
        ...(projectionMath === undefined ? {} : {projectionMath})}});
  }
  return freezeCanonical({
    format: 'ordinary-static-spot-sampling-v1',
    threeRevision: '186',
    depth: 'rgba8-rgba-depth-packing-webgl-lower-left',
    filter: 'golden-angle-five-taps-bilinear-depth-compare',
    projections: [...policy.keys()].sort().map(id => policy.get(id)!),
  });
}

export async function staticSpotSamplingPolicySha256(
  inventory: Pick<StaticShadowInventory, 'variants'>,
  rows: readonly StaticSpotSamplingRow[],
): Promise<string | undefined> {
  const canonical = canonicalStaticSpotSamplingPolicy(inventory, rows);
  if (canonical === undefined) return;
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
}
