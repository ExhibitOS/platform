// SPDX-License-Identifier: AGPL-3.0-or-later
import type {StaticSpotProjectionMath} from './static-shadow-spot-projection.js';
import {
  bindStaticShadowBake,
  type StaticShadowBakeCandidate,
  type StaticShadowInventory,
  type StaticShadowSource,
} from './static-shadow-bake.js';

interface BaseIdentity {
  readonly source: StaticShadowSource;
  readonly manifestSha256: string;
}

export interface OrdinaryShadowBase extends BaseIdentity {
  revalidate(): Promise<void>;
}

export interface OrdinaryShadowProducerOwner {
  readonly signal: AbortSignal;
  // The same owned export generation, with the observation/encoder returned
  // and no mutation of the stage until the ordinary finalizer claims it.
  current(): boolean;
  verifyFinalOrdinarySource(base: BaseIdentity): Promise<boolean>;
}

interface ProjectionBytes {
  readonly sha256: string;
  readonly data: Uint8Array;
}

export type OrdinaryShadowObservation = BaseIdentity & (
  | {readonly status: 'absent'; readonly resources: readonly []}
  | {readonly status: 'complete'; readonly candidate: StaticShadowBakeCandidate; readonly resources: readonly ProjectionBytes[]}
);

export interface OrdinaryShadowPlan {
  // Produced and verified independently of the encoder's observation.
  readonly inventory: StaticShadowInventory;
  readonly projectionPolicySha256: string;
  readonly projectionMath?: StaticSpotProjectionMath;
  readonly maxResources: number;
  readonly maxResourceBytes: number;
  readonly maxResourceTotalBytes: number;
}

type Release =
  | {status: 'absent'}
  | {status: 'complete'; canonicalBake: string; resources: readonly ProjectionBytes[]};

export type OrdinaryShadowPreparation =
  | {status: 'invalid' | 'retired'}
  | {status: 'ready'; readonly base: BaseIdentity; take(): Release | undefined; retire(): void};

const sha256 = (value: string) => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
const positiveInteger = (value: number) => Number.isSafeInteger(value) && value > 0;

function sameSource(a: StaticShadowSource, b: StaticShadowSource) {
  return a.publicationId === b.publicationId && a.revisionSha256 === b.revisionSha256 &&
    a.indexSha256 === b.indexSha256 && a.bodySha256 === b.bodySha256;
}

function copyResources(resources: readonly ProjectionBytes[], plan: OrdinaryShadowPlan) {
  const {maxResources, maxResourceBytes, maxResourceTotalBytes} = plan;
  if (!positiveInteger(maxResources) || !positiveInteger(maxResourceBytes) ||
      !positiveInteger(maxResourceTotalBytes) || !resources.length || resources.length > maxResources) return;
  const seen = new Set<string>();
  let remaining = maxResourceTotalBytes;
  for (const resource of resources) {
    if (!resource || !sha256(resource.sha256) || seen.has(resource.sha256) ||
        !(resource.data instanceof Uint8Array) || !(resource.data.buffer instanceof ArrayBuffer)) return;
    const length = resource.data.byteLength;
    if (!length || length > maxResourceBytes || length > remaining) return;
    seen.add(resource.sha256);
    remaining -= length;
  }
  // Keep copies owned by the producer until the ordinary writer takes them.
  return resources.map(({sha256, data}) => ({sha256, data: new Uint8Array(data)}));
}

async function verifyBytes(resource: {sha256: string; data: Uint8Array<ArrayBuffer>}) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', resource.data));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('') === resource.sha256;
}

/**
 * The private controller supplies a base from the owned verified-cwd verifier
 * and an observation from the same retired read-only realization session.
 * This unit releases an optional result to the same ordinary stage writer.
 * It neither opens the stage nor authorizes the final output rename.
 */
export async function prepareOrdinaryStaticShadowOutput(
  base: OrdinaryShadowBase,
  observation: OrdinaryShadowObservation,
  owner: OrdinaryShadowProducerOwner,
  plan?: OrdinaryShadowPlan,
): Promise<OrdinaryShadowPreparation> {
  const signal = owner.signal;
  const current = () => {
    try { return !signal.aborted && owner.current() && !signal.aborted; }
    catch { return false; }
  };
  if (!current()) return {status: 'retired'};

  try {
    const source = Object.freeze({...base.source});
    const manifestSha256 = base.manifestSha256;
    if (typeof source.publicationId !== 'string' || !source.publicationId ||
        ![source.revisionSha256, source.indexSha256, source.bodySha256, manifestSha256].every(sha256) ||
        manifestSha256 !== observation.manifestSha256 || !sameSource(source, observation.source)) return {status: 'invalid'};

    let release: Release | undefined;
    if (observation.status === 'absent' && observation.resources.length === 0 && !('candidate' in observation)) {
      release = {status: 'absent'};
    } else if (observation.status === 'complete' && plan && sameSource(source, plan.inventory.source)) {
      const resources = copyResources(observation.resources, plan);
      if (!resources) return {status: 'invalid'};

      // bindStaticShadowBake normalizes the independent plan and candidate
      // before its first await. A match is provisional until these copies hash.
      const binding = await bindStaticShadowBake(plan.inventory, plan.projectionPolicySha256, observation.candidate,
        resources.map(({sha256, data}) => ({sha256, bytes: data.byteLength})), plan.projectionMath);
      if (!current()) return {status: 'retired'};
      if (binding.status !== 'complete') return {status: 'invalid'};
      for (const resource of resources) {
        const verified = await verifyBytes(resource);
        if (!current()) return {status: 'retired'};
        if (!verified) return {status: 'invalid'};
      }
      release = {status: 'complete', canonicalBake: binding.canonicalBake, resources};
    } else {
      return {status: 'invalid'};
    }

    if (!current()) return {status: 'retired'};
    await base.revalidate();
    if (!current()) return {status: 'retired'};
    const pins = Object.freeze({source, manifestSha256});
    const verified = await owner.verifyFinalOrdinarySource(pins);
    if (!current() || !verified) return {status: 'retired'};

    const retire = () => {
      release = undefined;
      signal.removeEventListener('abort', retire);
    };
    signal.addEventListener('abort', retire, {once: true});
    return Object.freeze({status: 'ready' as const, base: pins, retire, take() {
      const result = release;
      retire();
      return current() ? result : undefined;
    }});
  } catch {
    return {status: current() ? 'invalid' : 'retired'};
  }
}
