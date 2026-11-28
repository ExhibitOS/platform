// SPDX-License-Identifier: AGPL-3.0-or-later
import {expect, test} from 'vitest';
import {
  prepareOrdinaryStaticShadowOutput,
  type OrdinaryShadowObservation,
  type OrdinaryShadowPlan,
} from './ordinary-static-shadow-producer.js';
import {
  staticShadowInventorySha256,
  type StaticShadowBakeCandidate,
  type StaticShadowInventory,
} from './static-shadow-bake.js';

const hash = (digit: string) => digit.repeat(64);
const source = {publicationId: 'generated-publication', revisionSha256: hash('1'), indexSha256: hash('2'), bodySha256: hash('3')};
const manifestSha256 = hash('4');
const transform = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1] as const;

function authority() {
  const events: string[] = [];
  const control = new AbortController();
  const base = {
    source, manifestSha256,
    async revalidate() { events.push('base'); },
  };
  const owner = {
    signal: control.signal,
    current: () => true,
    async verifyFinalOrdinarySource(expected: {source: typeof source; manifestSha256: string}) {
      expect(expected).toEqual({source, manifestSha256});
      events.push('rights');
      return true;
    },
  };
  return {base, owner, control, events};
}

async function complete() {
  const data = Uint8Array.of(17, 48, 123);
  const sha256 = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', data)),
    byte => byte.toString(16).padStart(2, '0')).join('');
  const edge = {light: 'spot', receiver: 'wall', proofSha256: hash('5'), projections: ['spot-depth']};
  const projection = {key: 'spot-depth', light: 'spot', kind: 'perspective' as const,
    clipFromWorld: transform, near: 0.2, far: 8, casters: ['wall']};
  const inventory: StaticShadowInventory = {
    source, realizationPolicySha256: hash('6'),
    variants: (['detailed', 'compact'] as const).map(quality => ({
      quality, expectedRoleKeys: ['surface'], expectedLightKeys: ['spot'],
      roles: [{
        key: 'surface', outcome: 'drawn', provenanceSha256: hash('7'),
        draws: [{key: 'wall', geometrySha256: hash('8'), worldFromLocal: transform, casts: true, receives: true,
          material: {mode: 'opaque', renderSide: 'double', shadowSide: 'double'}}],
      }],
      lights: [{key: 'spot', kind: 'spot', participates: true, realizationSha256: hash('9')}],
      coverage: [{...edge, status: 'covered', casters: ['wall'], outsideCasters: []}],
      projections: [projection],
    })),
  };
  const inventorySha256 = await staticShadowInventorySha256(inventory);
  if (!inventorySha256) throw Error('Expected valid generated inventory');
  const candidate: StaticShadowBakeCandidate = {
    version: 1, source, inventorySha256, projectionPolicySha256: hash('a'),
    variants: inventory.variants.map(({quality}) => ({
      quality, coverage: [edge], projections: [{...projection, resource: {sha256, bytes: data.byteLength}}],
    })),
  };
  const plan: OrdinaryShadowPlan = {inventory, projectionPolicySha256: hash('a'),
    maxResources: 1, maxResourceBytes: 8, maxResourceTotalBytes: 8};
  const observation = {source, manifestSha256, status: 'complete', candidate, resources: [{sha256, data}]} as const;
  return {plan, observation, data};
}

const absent = {source, manifestSha256, status: 'absent', resources: []} as const;

test('complete output releases only verified owned bytes after unchanged stage and final rights', async () => {
  const {base, owner, events} = authority();
  const {plan, observation, data} = await complete();
  const pending = prepareOrdinaryStaticShadowOutput(base, observation, owner, plan);
  data.fill(99);
  const prepared = await pending;
  expect(events).toEqual(['base', 'rights']);
  expect(prepared.status).toBe('ready');
  if (prepared.status !== 'ready') throw Error('Expected qualified output');
  const result = prepared.take();
  expect(result?.status).toBe('complete');
  if (result?.status !== 'complete') throw Error('Expected complete output');
  expect(result.resources[0]?.data).toEqual(Uint8Array.of(17, 48, 123));
  expect(JSON.parse(result.canonicalBake).source).toEqual(source);
  expect(prepared.take()).toBeUndefined();
});

test('clean decline releases absence, while a candidate or carried resource refuses', async () => {
  const {base, owner, events} = authority();
  const prepared = await prepareOrdinaryStaticShadowOutput(base, absent, owner);
  expect(events).toEqual(['base', 'rights']);
  expect(prepared.status === 'ready' && prepared.take()).toEqual({status: 'absent'});
  const {observation} = await complete();
  for (const contaminated of [{...absent, resources: observation.resources}, {...absent, candidate: observation.candidate}]) {
    expect(await prepareOrdinaryStaticShadowOutput(base, contaminated as OrdinaryShadowObservation, owner))
      .toEqual({status: 'invalid'});
  }
});

test('changed source or projection bytes cannot reach the ordinary release gates', async () => {
  const {base, owner, events} = authority();
  const {plan, observation, data} = await complete();
  expect(await prepareOrdinaryStaticShadowOutput(base, {...absent, manifestSha256: hash('b')}, owner))
    .toEqual({status: 'invalid'});
  data[0] = 99;
  expect(await prepareOrdinaryStaticShadowOutput(base, observation, owner, plan)).toEqual({status: 'invalid'});
  expect(events).toEqual([]);
});

test('unverified base or denied current rights do not release even clean absence', async () => {
  const {base, owner, events} = authority();
  expect(await prepareOrdinaryStaticShadowOutput({...base, async revalidate() { throw Error('changed'); }}, absent, owner))
    .toEqual({status: 'invalid'});
  expect(events).toEqual([]);
  expect(await prepareOrdinaryStaticShadowOutput(base, absent, {...owner, async verifyFinalOrdinarySource() { return false; }}))
    .toEqual({status: 'retired'});
});

test('abort at final verification and owner retirement after preparation revoke release', async () => {
  const {base, owner, control} = authority();
  expect(await prepareOrdinaryStaticShadowOutput(base, absent, {...owner, async verifyFinalOrdinarySource() {
    control.abort();
    return true;
  }})).toEqual({status: 'retired'});

  const next = authority();
  const prepared = await prepareOrdinaryStaticShadowOutput(next.base, absent, next.owner);
  if (prepared.status !== 'ready') throw Error('Expected qualified absence');
  next.control.abort();
  expect(prepared.take()).toBeUndefined();
});
