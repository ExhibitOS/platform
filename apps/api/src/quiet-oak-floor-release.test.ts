// SPDX-License-Identifier: AGPL-3.0-or-later
import {createHash} from 'node:crypto';
import type {Verifier} from '@sigstore/verify';
import {FLOOR_RESOURCE_PACKS} from '@exhibitos/spec/floor-resources';
import {floorPresetDefaults, floorTexturePack} from '@exhibitos/studio-contract';
import {describe, expect, test, vi} from 'vitest';
import {DefaultCatalogueUpdates, type AdmittedCatalogue} from './default-catalogue-update.ts';
import {
  QUIET_OAK_FLOOR_CAPABILITY, QUIET_OAK_FLOOR_MANIFEST, QUIET_OAK_FLOOR_SCHEMA,
  quietOakFloorReleaseSource, resolveActiveQuietOakFloor,
} from './quiet-oak-floor-release.ts';

// Test-only pack bytes and signing identity. Production reads the unmocked
// bundled Spec pack and leaves the floor issuer unspecified.
const fixture = vi.hoisted(() => {
  const id = 'quiet-oak-herringbone';
  return {id, bodies: {color: 'fixture-color', normal: 'fixture-normal',
    roughness: 'fixture-roughness', preview: 'fixture-preview', notice: 'fixture-notice'}};
});
const digest = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex');

// Leave the real bundle/statement parser in place. The fixture does not
// supply a real TSA token or certificate, so only the cryptographic edge is mocked.
vi.mock('@sigstore/verify', async importOriginal => ({
  ...await importOriginal<typeof import('@sigstore/verify')>(),
  toSignedEntity: (bundle: unknown) => bundle,
}));

vi.mock('@exhibitos/spec/floor-resources', async () => {
  const {createHash} = await import('node:crypto');
  const binary = (role: keyof typeof fixture.bodies, path: string, mime: string) => {
    const body = fixture.bodies[role];
    return {path, mime, bytes: Buffer.byteLength(body), sha256: createHash('sha256').update(body).digest('hex')};
  };
  const map = (role: 'color' | 'normal' | 'roughness', colorSpace: string) => ({
    ...binary(role, `floor-textures/${fixture.id}/1/${role}.png`, 'image/png'),
    width: 2048, height: 2048, channels: 3, bitDepth: 8, colorSpace,
  });
  return {floorResourceNotice: () => fixture.bodies.notice, FLOOR_RESOURCE_PACKS: [{
    id: fixture.id, version: 1, credit: 'Fixture', source: 'Synthetic material',
    license: 'CC0-1.0', licenseSource: 'Synthetic licence fixture', changes: 'None',
    maps: {color: map('color', 'srgb'), normal: map('normal', 'linear'), roughness: map('roughness', 'linear')},
    catalogue: {preset: 'wood', defaultRepeatMeters: [0.9, 0.9],
      thumbnail: {...binary('preview', `material-catalogue-thumbnails/${fixture.id}/1/preview.png`, 'image/png'), width: 256, height: 256}},
    notice: binary('notice', `floor-texture-notices/${fixture.id}-1.txt`, 'text/plain; charset=utf-8'),
  }]};
});

const issuer = {repository: 'fixture-only/floors', ownerId: '1', repositoryId: '2'};
const binding = {immutable: true, releaseId: '3', tag: 'v1.1.0', refSha: 'a'.repeat(40)};
const managerVersion = '1.0.0';
const pack = FLOOR_RESOURCE_PACKS[0]!;
const asset = <T extends {path: string}>(file: T): T => ({...file, path: 'assets/' + file.path});
const manifestDto = () => ({
  schema: QUIET_OAK_FLOOR_SCHEMA, bundleVersion: '1.1.0', sourceCommit: binding.refSha, minimumManagerVersion: managerVersion,
  floor: {id: fixture.id, version: 1, preset: 'wood', repeatMeters: [0.9, 0.9],
    credit: 'Fixture', source: 'Synthetic material', license: 'CC0-1.0', licenseSource: 'Synthetic licence fixture', changes: 'None',
    files: {color: asset(pack.maps.color), normal: asset(pack.maps.normal!), roughness: asset(pack.maps.roughness!),
      preview: asset(pack.catalogue!.thumbnail), notice: asset(pack.notice)}},
});
const name = (path: string) => path.split('/').at(-1)!;

function release(dto = manifestDto(), repository = issuer.repository) {
  const manifest = Buffer.from(JSON.stringify(dto));
  const purl = `pkg:github/${repository}@${binding.tag}`;
  const statement = {
    _type: 'https://in-toto.io/Statement/v1',
    predicateType: 'https://in-toto.io/attestation/release/v0.2',
    predicate: {tag: binding.tag, repository, purl, databaseId: binding.releaseId,
      ownerId: issuer.ownerId, repositoryId: issuer.repositoryId, packageId: issuer.repositoryId},
    subject: [{uri: purl, digest: {sha1: binding.refSha}},
      {name: QUIET_OAK_FLOOR_MANIFEST, digest: {sha256: digest(manifest)}},
      ...Object.values(dto.floor.files).map(file => ({name: name(file.path), digest: {sha256: file.sha256}}))],
  };
  return {binding, manifest, attestations: [{
    initiator: 'github',
    bundle: {mediaType: 'application/vnd.dev.sigstore.bundle.v0.3+json',
      verificationMaterial: {publicKey: {hint: 'fixture'}, timestampVerificationData: {rfc3161Timestamps: [{signedTimestamp: 'AA=='}]}},
      dsseEnvelope: {payload: Buffer.from(JSON.stringify(statement)).toString('base64'), payloadType: 'application/vnd.in-toto+json', signatures: [{sig: 'AA=='}]}},
  }]};
}

function harness() {
  const manifest = manifestDto();
  const bodiesByAsset = new Map(Object.entries(manifest.floor.files).map(([role, file]) =>
    [name(file.path), Buffer.from(fixture.bodies[role as keyof typeof fixture.bodies])]));
  const cache = new Map(Object.entries(fixture.bodies).filter(([role]) => role !== 'roughness').map(([, body]) => [digest(body), Buffer.from(body)]));
  const original: AdmittedCatalogue = {manifestSha256: '8'.repeat(64), catalogue: {bundleSchema: QUIET_OAK_FLOOR_SCHEMA,
    bundleVersion: '1.0.0', minimumManagerVersion: managerVersion, requiredCapabilities: [QUIET_OAK_FLOOR_CAPABILITY], items: []}};
  let active = original;
  let offered = release();
  const verify = vi.fn(() => ({identity: {subjectAlternativeName: 'https://dotcom.releases.github.com'}}));
  const fetch = vi.fn(async (_binding: unknown, assetName: string) => bodiesByAsset.get(assetName)!);
  const source = quietOakFloorReleaseSource({latest: async () => offered, fetch}, issuer, {verify} as unknown as Pick<Verifier, 'verify'>);
  const activate = vi.fn(async (previous: AdmittedCatalogue, next: AdmittedCatalogue) => {
    if (active !== previous) return false;
    active = next;
    return true;
  });
  const updates = new DefaultCatalogueUpdates({managerVersion, supportedSchemas: new Set([QUIET_OAK_FLOOR_SCHEMA]),
    capabilities: new Set([QUIET_OAK_FLOOR_CAPABILITY])}, source, {
    active: async () => active, readBody: async file => cache.get(file.sha256),
    putBody: async (file, body) => {cache.set(file.sha256, Buffer.from(body));}, activate,
  });
  return {updates, original, activate, fetch, verify, cache, active: () => active,
    offer(value: ReturnType<typeof release>) {offered = value;}};
}

describe('Quiet Oak independent authenticated release', () => {
  test('adds the unchanged v1 in a newer bundle, reusing four verified roles and fetching one', async () => {
    const h = harness();
    const priorAuthored = {id: 'quiet-oak-herringbone', version: 1} as const;
    const floorBinding = {...floorPresetDefaults('wood'), texturePack: priorAuthored,
      target: {kind: 'room-base', roomId: '10000000-0000-4000-8000-000000000001'} as const};
    const existingResolution = floorTexturePack(floorBinding);
    expect(existingResolution?.id).toBe(priorAuthored.id);
    expect(resolveActiveQuietOakFloor(h.original)).toBeUndefined();
    const plan = await h.updates.check();
    expect(plan.update).toMatchObject({added: [priorAuthored], changed: [], downloadBytes: Buffer.byteLength(fixture.bodies.roughness)});
    expect(h.fetch).not.toHaveBeenCalled();
    const next = plan.update!;
    await h.updates.install({activeManifestSha256: plan.active.manifestSha256, candidateManifestSha256: next.manifestSha256, planSha256: next.planSha256});
    expect(h.fetch.mock.calls).toEqual([[binding, 'roughness.png']]);
    expect(h.cache.size).toBe(5);
    expect(h.activate).toHaveBeenCalledTimes(1);
    expect(h.verify).toHaveBeenCalledTimes(3);
    const selected = resolveActiveQuietOakFloor(h.active())!;
    expect(selected).toEqual({preset: 'wood', texturePack: priorAuthored, repeatMeters: [0.9, 0.9], rotation: 0, normalScale: 1});
    expect(floorTexturePack({...floorBinding, ...selected})).toEqual(existingResolution);
    expect(floorTexturePack(floorBinding)).toEqual(existingResolution);
  });

  test('rejects a stale plan, malformed signed contents, and wrong issuer while preserving active A', async () => {
    const h = harness();
    const plan = await h.updates.check();
    await expect(h.updates.install({activeManifestSha256: plan.active.manifestSha256,
      candidateManifestSha256: plan.update!.manifestSha256, planSha256: '9'.repeat(64)})).rejects.toMatchObject({code: 'DEFAULT_CATALOGUE_STALE'});
    const wrong = manifestDto();
    wrong.floor.files.normal = {...wrong.floor.files.normal, width: wrong.floor.files.normal.width + 1};
    h.offer(release(wrong));
    await expect(h.updates.check()).rejects.toMatchObject({code: 'FLOOR_RELEASE_INVALID'});
    h.offer(release(manifestDto(), 'fixture-only/wrong-issuer'));
    await expect(h.updates.check()).rejects.toMatchObject({code: 'DEFAULT_CATALOGUE_UNTRUSTED'});
    expect(h.active()).toBe(h.original);
    expect(h.fetch).not.toHaveBeenCalled();
    expect(h.activate).not.toHaveBeenCalled();
  });

  test('a downloaded body mismatch prevents activation', async () => {
    const h = harness();
    h.fetch.mockResolvedValueOnce(Buffer.from('corrupt'));
    const plan = await h.updates.check();
    await expect(h.updates.install({activeManifestSha256: plan.active.manifestSha256,
      candidateManifestSha256: plan.update!.manifestSha256, planSha256: plan.update!.planSha256})).rejects.toMatchObject({code: 'DEFAULT_CATALOGUE_INTEGRITY'});
    expect(h.active()).toBe(h.original);
    expect(h.activate).not.toHaveBeenCalled();
  });
});
