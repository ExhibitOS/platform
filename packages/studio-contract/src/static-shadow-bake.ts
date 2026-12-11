// SPDX-License-Identifier: AGPL-3.0-or-later
import {freezeCanonical} from './freeze.js';
import {STATIC_SPOT_PROJECTION_MATH, type StaticSpotProjectionMath} from './static-shadow-spot-projection.js';

export const STATIC_SHADOW_BAKE_VERSION = 1;

type Quality = 'detailed' | 'compact';
type Matrix4 = readonly [
  number, number, number, number, number, number, number, number,
  number, number, number, number, number, number, number, number,
];

export interface StaticShadowSource {
  publicationId: string;
  revisionSha256: string;
  indexSha256: string;
  bodySha256: string;
}

export interface StaticShadowResource {
  bytes: number;
  sha256: string;
}

type Side = 'front' | 'back' | 'double';
interface StaticShadowSidedness {
  renderSide: Side;
  shadowSide: Side;
}

export type StaticShadowMaterial =
  | ({mode: 'opaque'} & StaticShadowSidedness)
  // Pins the resolved image/pixels, channel, UV set and transform, sampler and
  // alpha test. Coverage code must establish that it can reproduce this input.
  | ({mode: 'alpha-test'; coverageSha256: string} & StaticShadowSidedness)
  | {mode: 'unsupported'; reason: 'transmission' | 'material'};

export interface StaticShadowDraw {
  key: string;
  geometrySha256: string;
  worldFromLocal: Matrix4;
  material: StaticShadowMaterial;
  casts: boolean;
  receives: boolean;
}

export type StaticShadowRole =
  | {key: string; outcome: 'drawn'; provenanceSha256: string; draws: readonly StaticShadowDraw[]}
  | {key: string; outcome: 'excluded'; reason: 'overlay' | 'nonblocking'; proofSha256: string}
  | {key: string; outcome: 'unresolved'};

export interface StaticShadowLight {
  key: string;
  // Pins effective kind, target/pose, fixture state and participation, independent of the GPU slot.
  realizationSha256: string;
  kind: 'spot' | 'directional' | 'unsupported';
  participates: boolean;
}

interface CoverageEdge {
  light: string;
  receiver: string;
  proofSha256: string;
}

type CoverageRequirement = CoverageEdge & (
  | {status: 'outside'}
  // Ordered by the independent coverage and filter-footprint plan.
  | {status: 'covered'; casters: readonly string[]; outsideCasters: readonly string[]; projections: readonly string[]}
);

export interface StaticShadowRealization {
  quality: Quality;
  expectedRoleKeys: readonly string[];
  roles: readonly StaticShadowRole[];
  expectedLightKeys: readonly string[];
  lights: readonly StaticShadowLight[];
  coverage: readonly CoverageRequirement[];
  projections: readonly ProjectionPlan[];
}

export interface StaticShadowInventory {
  source: StaticShadowSource;
  realizationPolicySha256: string;
  variants: readonly StaticShadowRealization[];
}

interface ProjectionPlan {
  key: string;
  light: string;
  kind: 'perspective' | 'orthographic';
  // Three column-major projection × view. The default WebGL clip range is
  // [-w, w] on all axes, converted to window depth after perspective division.
  clipFromWorld: Matrix4;
  near: number;
  far: number;
  casters: readonly string[];
}

interface Projection extends ProjectionPlan {
  resource: StaticShadowResource;
}

interface Coverage extends CoverageEdge {
  projections: readonly string[];
}

interface ProjectionVariant {
  quality: Quality;
  projections: readonly Projection[];
  coverage: readonly Coverage[];
}

export interface StaticShadowBakeCandidate {
  version: typeof STATIC_SHADOW_BAKE_VERSION;
  source: StaticShadowSource;
  inventorySha256: string;
  projectionPolicySha256: string;
  projectionMath?: StaticSpotProjectionMath;
  variants: readonly ProjectionVariant[];
}

// Only the binding produced by a successful match is usable. The owner verifies
// actual resource bytes, geometric coverage and currentness before using it.
export type StaticShadowBakeBinding =
  | {status: 'absent' | 'invalid'}
  | {status: 'complete'; inventorySha256: string; canonicalBake: string};

const invalid = (): never => { throw new Error('STATIC_SHADOW_BAKE'); };
const finite = (value: number) => Number.isFinite(value) ? value || 0 : invalid();
const hash = (value: string) => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) ? value : invalid();
const key = (value: string) => typeof value === 'string' && value.length > 0 ? value : invalid();
const bytes = (value: number) => Number.isSafeInteger(value) && value > 0 ? value : invalid();

function dense<T, U>(values: readonly T[], convert: (value: T) => U): U[] {
  if (!Array.isArray(values)) invalid();
  return Array.from({length: values.length}, (_, i) => {
    if (!Object.hasOwn(values, i)) invalid();
    return convert(values[i]!);
  });
}

function keyed<T>(values: readonly T[], identify: (value: T) => string): Map<string, T> {
  const entries = new Map<string, T>();
  for (const value of dense(values, value => value)) {
    const id = key(identify(value));
    if (entries.has(id)) invalid();
    entries.set(id, value);
  }
  return entries;
}

function ordered<T>(entries: ReadonlyMap<string, T>): T[] {
  return [...entries.keys()].sort().map(id => entries.get(id)!);
}

const keys = (values: readonly string[]) => ordered(keyed(values, key));
const exactKeys = (expected: readonly string[], entries: ReadonlyMap<string, unknown>) =>
  expected.length === entries.size && expected.every(id => entries.has(id));
const matrix = (value: Matrix4) => value.length === 16 ? dense(value, finite) : invalid();
const pair = (value: {light: string; receiver: string}) => JSON.stringify([key(value.light), key(value.receiver)]);

function sourceIdentity({publicationId, revisionSha256, indexSha256, bodySha256}: StaticShadowSource) {
  return {publicationId: key(publicationId), revisionSha256: hash(revisionSha256),
    indexSha256: hash(indexSha256), bodySha256: hash(bodySha256)};
}

function worldTransform(value: Matrix4) {
  const elements = matrix(value);
  if (elements[3] !== 0 || elements[7] !== 0 || elements[11] !== 0 || elements[15] !== 1) invalid();
  return elements;
}

function projectionKeys(values: readonly string[]) {
  const ids = dense(values, key);
  if (!ids.length || new Set(ids).size !== ids.length) invalid();
  return ids;
}

function projectionPlan(projection: ProjectionPlan) {
  const {kind} = projection;
  if (kind !== 'perspective' && kind !== 'orthographic') invalid();
  const near = finite(projection.near), far = finite(projection.far);
  if (near < 0 || (kind === 'perspective' && near === 0) || far <= near) invalid();
  return {key: key(projection.key), light: key(projection.light), kind,
    clipFromWorld: matrix(projection.clipFromWorld), near, far, casters: keys(projection.casters)};
}

function material(value: StaticShadowMaterial) {
  if (value.mode === 'unsupported') {
    if (value.reason !== 'transmission' && value.reason !== 'material') invalid();
    return {mode: value.mode, reason: value.reason};
  }
  const {mode, renderSide, shadowSide} = value;
  const sides = ['front', 'back', 'double'];
  if (!sides.includes(renderSide) || !sides.includes(shadowSide)) invalid();
  if (mode === 'alpha-test') return {mode, renderSide, shadowSide, coverageSha256: hash(value.coverageSha256)};
  if (mode === 'opaque') return {mode, renderSide, shadowSide};
  return invalid();
}

function realization(value: StaticShadowRealization) {
  const expectedRoleKeys = keys(value.expectedRoleKeys);
  const expectedLightKeys = keys(value.expectedLightKeys);
  const draws = new Map<string, StaticShadowDraw>();
  const roles = ordered(keyed(value.roles, role => role.key)).map(role => {
    if (role.outcome === 'excluded') {
      if (role.reason !== 'overlay' && role.reason !== 'nonblocking') invalid();
      return {key: role.key, outcome: role.outcome, reason: role.reason, proofSha256: hash(role.proofSha256)};
    }
    if (role.outcome !== 'drawn') return invalid();
    const rendered = ordered(keyed(role.draws, draw => draw.key)).map(draw => {
      if (draws.has(draw.key) || typeof draw.casts !== 'boolean' || typeof draw.receives !== 'boolean') invalid();
      const surface = material(draw.material);
      if ((!draw.casts && !draw.receives) || surface.mode === 'unsupported') invalid();
      draws.set(draw.key, draw);
      return {key: draw.key, geometrySha256: hash(draw.geometrySha256), worldFromLocal: worldTransform(draw.worldFromLocal),
        material: surface, casts: draw.casts, receives: draw.receives};
    });
    if (!rendered.length) invalid();
    return {key: role.key, outcome: role.outcome, provenanceSha256: hash(role.provenanceSha256), draws: rendered};
  });
  if (!exactKeys(expectedRoleKeys, keyed(roles, role => role.key))) invalid();
  const lights = keyed(dense(value.lights, light => {
    if (typeof light.participates !== 'boolean' ||
        !['spot', 'directional', 'unsupported'].includes(light.kind) ||
        (light.participates && light.kind === 'unsupported')) invalid();
    return {key: light.key, kind: light.kind, participates: light.participates,
      realizationSha256: hash(light.realizationSha256)};
  }), light => light.key);
  if (!exactKeys(expectedLightKeys, lights)) invalid();
  const allCasters = keyed([...draws.values()].filter(draw => draw.casts), draw => draw.key);
  const projections = keyed(dense(value.projections, input => {
    const projection = projectionPlan(input);
    const light = lights.get(projection.light);
    if (!light?.participates || projection.kind !== (light.kind === 'spot' ? 'perspective' : 'orthographic') ||
        projection.casters.some(caster => !draws.get(caster)?.casts)) invalid();
    return projection;
  }), projection => projection.key);
  const coveredProjections = new Set<string>();
  const coverage = ordered(keyed(value.coverage, pair)).map(edge => {
    const proofSha256 = hash(edge.proofSha256);
    if (!lights.get(edge.light)?.participates || !draws.get(edge.receiver)?.receives) invalid();
    if (edge.status === 'outside') return {light: edge.light, receiver: edge.receiver, status: edge.status, proofSha256};
    if (edge.status !== 'covered') return invalid();
    const casters = keys(edge.casters);
    const outsideCasters = keys(edge.outsideCasters);
    if (!exactKeys(keys([...casters, ...outsideCasters]), allCasters)) invalid();
    const ids = projectionKeys(edge.projections);
    const projectedCasters = new Set<string>();
    for (const id of ids) {
      const projection = projections.get(id);
      if (!projection || projection.light !== edge.light) return invalid();
      coveredProjections.add(id);
      for (const caster of projection.casters) projectedCasters.add(caster);
    }
    if (casters.some(caster => !projectedCasters.has(caster))) invalid();
    return {light: edge.light, receiver: edge.receiver, status: edge.status, proofSha256, casters, outsideCasters, projections: ids};
  });
  const lightCount = [...lights.values()].filter(light => light.participates).length;
  const receiverCount = [...draws.values()].filter(draw => draw.receives).length;
  // Every unique eligible pair is classified, including proved outside pairs.
  if (!projections.size || coveredProjections.size !== projections.size || coverage.length !== lightCount * receiverCount) invalid();
  return {quality: value.quality, roles, lights: ordered(lights), coverage, projections: ordered(projections)};
}

function byQuality<T extends {quality: Quality}>(variants: readonly T[]) {
  const byMode = keyed(variants, variant => variant.quality);
  if (!exactKeys(['detailed', 'compact'], byMode)) invalid();
  return ordered(byMode);
}

async function digest(value: string) {
  const result = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(result), byte => byte.toString(16).padStart(2, '0')).join('');
}

function normalizeInventory(inventory: StaticShadowInventory) {
  return {
    version: STATIC_SHADOW_BAKE_VERSION,
    source: sourceIdentity(inventory.source),
    realizationPolicySha256: hash(inventory.realizationPolicySha256),
    variants: byQuality(inventory.variants).map(realization),
  };
}

/** Both the producer and the independently realized consumer derive this binding. */
export async function staticShadowInventorySha256(inventory: StaticShadowInventory): Promise<string | undefined> {
  try {
    return await digest(freezeCanonical(normalizeInventory(inventory)));
  } catch {
    return undefined;
  }
}

function projectionVariant(
  value: ProjectionVariant,
  expected: ReturnType<typeof realization>,
  resources: ReadonlyMap<string, StaticShadowResource>,
  usedResources: Set<string>,
) {
  const planned = keyed(expected.projections, projection => projection.key);
  const projections = keyed(dense(value.projections, projection => {
    const plan = projectionPlan(projection);
    const required = planned.get(plan.key);
    if (!required || freezeCanonical(plan) !== freezeCanonical(required)) invalid();
    const resource = {sha256: hash(projection.resource.sha256), bytes: bytes(projection.resource.bytes)};
    if (resources.get(resource.sha256)?.bytes !== resource.bytes) invalid();
    usedResources.add(resource.sha256);
    return {...plan, resource};
  }), projection => projection.key);
  const obligations = keyed(expected.coverage.filter(edge => edge.status === 'covered'), pair);
  const coverage = keyed(dense(value.coverage, edge => {
    const required = obligations.get(pair(edge));
    const ids = projectionKeys(edge.projections);
    if (required?.status !== 'covered' || hash(edge.proofSha256) !== required.proofSha256 ||
        ids.length !== required.projections.length || ids.some((id, i) => id !== required.projections[i])) invalid();
    return {light: edge.light, receiver: edge.receiver, proofSha256: edge.proofSha256, projections: ids};
  }), pair);
  if (!exactKeys([...obligations.keys()], coverage) || !exactKeys([...planned.keys()], projections)) invalid();
  return {quality: value.quality, projections: ordered(projections), coverage: ordered(coverage)};
}

/** The realization and coverage obligations come from the ordinary source and
 * independent planner. The proposed bake contributes only its projection output.
 * Match the exact resource inventory already verified by the ordinary stage/reader.
 */
export async function bindStaticShadowBake(
  inventory: StaticShadowInventory,
  expectedProjectionPolicySha256: string,
  candidate: StaticShadowBakeCandidate | undefined,
  verifiedResources: readonly StaticShadowResource[],
  projectionMath?: StaticSpotProjectionMath,
): Promise<StaticShadowBakeBinding> {
  try {
    const resources = keyed(dense(verifiedResources, resource => ({
      bytes: bytes(resource.bytes), sha256: hash(resource.sha256),
    })), resource => resource.sha256);
    if (candidate === undefined) return {status: resources.size === 0 ? 'absent' : 'invalid'};
    if (projectionMath !== undefined && projectionMath !== STATIC_SPOT_PROJECTION_MATH ||
        candidate.projectionMath !== projectionMath || candidate.version !== STATIC_SHADOW_BAKE_VERSION ||
        hash(expectedProjectionPolicySha256) !== candidate.projectionPolicySha256) invalid();
    const candidateInventorySha256 = hash(candidate.inventorySha256);
    const normalized = normalizeInventory(inventory);
    if (freezeCanonical(sourceIdentity(candidate.source)) !== freezeCanonical(normalized.source)) invalid();
    const used = new Set<string>();
    const variants = byQuality(candidate.variants)
      .map((variant, i) => projectionVariant(variant, normalized.variants[i]!, resources, used));
    if (used.size !== resources.size) invalid();
    const version = STATIC_SHADOW_BAKE_VERSION;
    const inventorySha256 = await digest(freezeCanonical(normalized));
    if (candidateInventorySha256 !== inventorySha256) invalid();
    const canonicalBake = freezeCanonical({version, source: normalized.source, inventorySha256,
      projectionPolicySha256: expectedProjectionPolicySha256,
      ...(projectionMath === undefined ? {} : {projectionMath}), variants});
    return {status: 'complete', inventorySha256, canonicalBake};
  } catch {
    return {status: 'invalid'};
  }
}
