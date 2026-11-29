// SPDX-License-Identifier: AGPL-3.0-or-later
import {describe, expect, it} from 'vitest';
import type {StaticShadowInventory} from './static-shadow-bake.js';
import {canonicalStaticSpotSamplingPolicy, staticSpotSamplingPolicySha256, type StaticSpotSamplingRow} from './static-shadow-sampling-policy.js';

const qualities = ['detailed', 'compact'] as const;
const projection = {
  key: 'light-1/perspective', light: 'light-1', kind: 'perspective', near: 0.1, far: 2, casters: ['draw'],
  clipFromWorld: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, -1, 0, 0, -1, 0],
} as const;
const inventory: Pick<StaticShadowInventory, 'variants'> = {
  variants: qualities.map(quality => ({
    quality, expectedRoleKeys: [], roles: [], expectedLightKeys: [], lights: [], coverage: [],
    projections: [projection],
  })),
};
const rows: StaticSpotSamplingRow[] = qualities.map(quality => ({
  quality, projection: projection.key, light: projection.light,
  width: quality === 'detailed' ? 512 : 256, height: quality === 'detailed' ? 512 : 256,
  normalBias: 0.01, bias: -0.0001, radius: 1, intensity: 1,
  geometry: {beamHalfAngle: 0.45, projectionHalfAngle: 0.6, projectionAspect: 1,
    spatialGuard: 0.03, filterInset: 0.025, minimumNear: 0.01},
}));

describe('ordinary static spot sampling policy', () => {
  it('binds both layouts to exact projection ids with canonical order and digest', async () => {
    const canonical = canonicalStaticSpotSamplingPolicy(inventory, rows);
    expect(canonical).toContain('rgba8-rgba-depth-packing-webgl-lower-left');
    expect(canonical).toContain('golden-angle-five-taps-bilinear-depth-compare');
    const digest = await staticSpotSamplingPolicySha256(inventory, rows);
    expect(digest).toMatch(/^[a-f0-9]{64}$/);
    expect(await staticSpotSamplingPolicySha256(inventory, [...rows].reverse())).toBe(digest);
    for (const change of [{bias: 0}, {normalBias: 0.012}, {radius: 1.2}, {intensity: 0.8}, {width: 500, height: 500}]) {
      expect(await staticSpotSamplingPolicySha256(inventory, [{...rows[0]!, ...change}, rows[1]!])).not.toBe(digest);
    }
  });

  it('declines missing, duplicate and foreign projections, incompatible layouts and insufficient guards', () => {
    const [first, second] = [rows[0]!, rows[1]!];
    for (const bad of [
      [first],
      [first, first],
      [first, {...second, light: 'another-light'}],
      [first, {...second, width: 512}],
      [first, {...second, geometry: {...second.geometry, filterInset: 4 / second.width}}],
      [first, {...second, geometry: {...second.geometry, spatialGuard: second.normalBias}}],
      [first, {...second, geometry: {...second.geometry, projectionHalfAngle: second.geometry.beamHalfAngle}}],
    ]) {
      expect(canonicalStaticSpotSamplingPolicy(inventory, bad)).toBeUndefined();
    }
  });
});
