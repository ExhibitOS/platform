// SPDX-License-Identifier: AGPL-3.0-or-later
import {createHash} from 'node:crypto';
import {request as httpRequest} from 'node:http';
import {mkdtemp, readFile, realpath, rm, unlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {FileBlobStore, transaction} from '@exhibitos/storage';
import {Pool, type PoolClient} from 'pg';
import type {Verifier} from '@sigstore/verify';
import {FLOOR_RESOURCE_PACKS} from '@exhibitos/spec/floor-resources';
import {floorPresetDefaults, floorTexturePack} from '@exhibitos/studio-contract';
import {describe, expect, test, vi} from 'vitest';
import {DefaultCatalogueUpdates, type AdmittedCatalogue} from './default-catalogue-update.ts';
import {DEFAULT_CATALOGUE_GITHUB_ISSUER} from './default-catalogue-github-attestation.ts';
import {githubQuietOakFloorSource} from './default-catalogue-github-source.ts';
import {defaultCatalogueBodyKey} from './default-catalogue-persistence.ts';
import {assertQuietOakFloorReady, runQuietOakFloorOwner} from './quiet-oak-floor-owner.ts';
import {Auth, type Session} from './auth.ts';
import {buildApp} from './app.ts';
import {createDefaultCatalogueRuntime} from './default-catalogue-runtime.ts';
import {WorkspaceFurnishingIntakes} from './workspace-furnishing-intakes.ts';
import {quietOakFloorUpdates} from './quiet-oak-floor-persistence.ts';
import {
  QUIET_OAK_FLOOR_CAPABILITY, QUIET_OAK_FLOOR_MANIFEST, QUIET_OAK_FLOOR_SCHEMA,
  planQuietOakFloorRelease, quietOakFloorBaseline, quietOakFloorReleaseSource, resolveActiveQuietOakFloor,
} from './quiet-oak-floor-release.ts';

// Test-only pack bytes and signing identity. Production reads the unmocked
// bundled Spec pack and leaves the floor issuer unspecified.
const fixture = vi.hoisted(() => {
  const id = 'quiet-oak-herringbone';
  return {id, bodies: {color: 'fixture-color', normal: 'fixture-normal',
    roughness: 'fixture-roughness', preview: 'fixture-preview', notice: 'fixture-notice'}};
});
const digest = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex');

// The HTTP fixture has no Manager channel. All route, SQL and Auth logic is real.
vi.mock('../../../scripts/native-workspace-furnishing-admission.mjs', async importOriginal => ({
  ...await importOriginal<object>(), assertIssuedFurnishingWriterLease: () => {},
}));

// Leave the real bundle/statement parser in place. The fixture does not
// supply a real TSA token or certificate, so only the cryptographic edge is mocked.
vi.mock('@sigstore/verify', async importOriginal => ({
  ...await importOriginal<typeof import('@sigstore/verify')>(),
  toSignedEntity: (bundle: unknown) => bundle,
}));
vi.mock('./default-catalogue-github-attestation.ts', async importOriginal => ({
  ...await importOriginal<typeof import('./default-catalogue-github-attestation.ts')>(),
  githubDefaultCatalogueVerifier: async () => ({verify: () => ({identity: {subjectAlternativeName: 'https://dotcom.releases.github.com'}})}),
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
    catalogue: {preset: 'wood', defaultRepeatMeters: [0.9, 0.9], displayName: {ko: '테스트 바닥재'},
      thumbnail: {...binary('preview', `material-catalogue-thumbnails/${fixture.id}/1/preview.png`, 'image/png'), width: 256, height: 256}},
    notice: binary('notice', `floor-texture-notices/${fixture.id}-1.txt`, 'text/plain; charset=utf-8'),
  }]};
});

const issuer = {repository: 'fixture-only/floors', ownerId: '1', repositoryId: '2'};
const binding = {immutable: true, releaseId: '3', tag: 'floor-v1.1.0', refSha: 'a'.repeat(40)};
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

function release(dto = manifestDto(), repository = issuer.repository, raw = JSON.stringify(dto) + '\n', signingIds = issuer) {
  const manifest = Buffer.from(raw);
  const purl = `pkg:github/${repository}@${binding.tag}`;
  const statement = {
    _type: 'https://in-toto.io/Statement/v1',
    predicateType: 'https://in-toto.io/attestation/release/v0.2',
    predicate: {tag: binding.tag, repository, purl, databaseId: binding.releaseId,
      ownerId: signingIds.ownerId, repositoryId: signingIds.repositoryId, packageId: signingIds.repositoryId},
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
  return {updates, original, activate, fetch, verify, cache, source, active: () => active,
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
    const dto = manifestDto();
    h.offer(release(dto, issuer.repository, '{"bundleVersion":"1.1.0",' + JSON.stringify(dto).slice(1) + '\n'));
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

  test('the real GitHub transport plans a delta by exact floor tag and requires boolean immutability', async () => {
    const dto = manifestDto();
    const signed = release(dto, DEFAULT_CATALOGUE_GITHUB_ISSUER.repository, JSON.stringify(dto) + '\n', DEFAULT_CATALOGUE_GITHUB_ISSUER);
    const assetRows = [
      {name: QUIET_OAK_FLOOR_MANIFEST, size: signed.manifest.length, digest: 'sha256:' + digest(signed.manifest), state: 'uploaded'},
      ...Object.values(dto.floor.files).map(file => ({name: name(file.path), size: file.bytes, digest: 'sha256:' + file.sha256, state: 'uploaded'})),
    ];
    let immutable: unknown = 'true';
    const fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(String(input));
      const root = '/repos/' + DEFAULT_CATALOGUE_GITHUB_ISSUER.repository;
      if (url.pathname === root + '/releases/tags/' + binding.tag)
        return Response.json({tag_name: binding.tag, immutable, draft: false, prerelease: false, id: Number(binding.releaseId)});
      if (url.pathname === root + '/git/ref/tags/' + binding.tag) return Response.json({object: {sha: binding.refSha, type: 'commit'}});
      if (url.pathname === root + '/attestations/sha1:' + binding.refSha) return Response.json({attestations: signed.attestations});
      if (url.pathname === root + '/releases/' + binding.releaseId + '/assets') return Response.json(assetRows);
      if (url.pathname === '/' + DEFAULT_CATALOGUE_GITHUB_ISSUER.repository + '/releases/download/' + binding.tag + '/' + QUIET_OAK_FLOOR_MANIFEST)
        return new Response(new Uint8Array(signed.manifest));
      throw Error('Unexpected GitHub request: ' + url);
    });
    vi.stubGlobal('fetch', fetch);
    try {
      const source = githubQuietOakFloorSource('/unused-test-cache', binding.tag);
      await expect(source.latest()).rejects.toMatchObject({code: 'DEFAULT_CATALOGUE_UNTRUSTED'});
      expect(fetch).toHaveBeenCalledTimes(1);
      immutable = true;
      const h = harness();
      const plan = await planQuietOakFloorRelease(binding.tag, managerVersion, source, async file => h.cache.get(file.sha256));
      expect(plan).toMatchObject({tag: binding.tag, bundleVersion: '1.1.0', manifestSha256: digest(signed.manifest),
        download: [{path: dto.floor.files.roughness.path}], downloadBytes: dto.floor.files.roughness.bytes});
      expect(fetch.mock.calls.some(([url]) => String(url).includes('/releases/latest'))).toBe(false);
      expect(fetch.mock.calls.some(([url]) => String(url).endsWith('/roughness.png'))).toBe(false);
      await expect(planQuietOakFloorRelease(binding.tag, '0.0.1', source, async () => undefined))
        .rejects.toMatchObject({code: 'DEFAULT_CATALOGUE_INCOMPATIBLE'});
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

const workspace = {workspaceId: '10000000-0000-4000-8000-000000000001', tenantId: '10000000-0000-4000-8000-000000000002'};
type InTransaction = <T>(work: (client: PoolClient) => Promise<T>) => Promise<T>;

async function verifyStoredFloorTransitions(inTransaction: InTransaction, refuseNextCas?: () => void) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'exhibitos-floor-cas-fixture-')));
  const blobs = new FileBlobStore(root), h = harness(), baseline = quietOakFloorBaseline();
  const missing = manifestDto().floor.files.roughness;
  const missingKey = defaultCatalogueBodyKey(workspace.tenantId, missing.sha256);
  const invoke = <T>(action: (store: ReturnType<typeof quietOakFloorUpdates>) => Promise<T>, signal?: AbortSignal, assertLive: (client: PoolClient) => Promise<void> = async () => {}, version = managerVersion) =>
    inTransaction(client => action(quietOakFloorUpdates(client, {workspace, signal, assertLive: () => assertLive(client)}, blobs, version, h.source,
      async file => h.cache.get(file.sha256))));

  try {
    expect(await invoke(store => store.read())).toEqual({active: baseline, previousSha256: undefined});
    const plan = await invoke(store => store.check());
    const next = plan.update!;
    const request = {activeManifestSha256: plan.active.manifestSha256, candidateManifestSha256: next.manifestSha256, planSha256: next.planSha256};
    await expect(invoke(store => store.install({...request, candidateManifestSha256: '4'.repeat(64)})))
      .rejects.toMatchObject({code: 'DEFAULT_CATALOGUE_STALE'});

    const cancelled = new AbortController();
    h.fetch.mockImplementationOnce(async () => {
      cancelled.abort();
      return Buffer.from(fixture.bodies.roughness);
    });
    await expect(invoke(store => store.install(request), cancelled.signal)).rejects.toMatchObject({name: 'AbortError'});
    h.fetch.mockResolvedValueOnce(Buffer.from('wrong-body'));
    await expect(invoke(store => store.install(request))).rejects.toMatchObject({code: 'DEFAULT_CATALOGUE_INTEGRITY'});
    expect((await invoke(store => store.read())).active).toEqual(baseline);

    if (refuseNextCas) {
      refuseNextCas();
      await expect(invoke(store => store.install(request))).rejects.toMatchObject({code: 'DEFAULT_CATALOGUE_STALE'});
      expect((await invoke(store => store.read())).active).toEqual(baseline);
    }
    // A refused activation may have cached validated bodies, changing the delta.
    const refreshed = (await invoke(store => store.check())).update!;
    const install = {...request, planSha256: refreshed.planSha256};
    const revoked = Error('fixture owner revoked after pointer write');
    let sawUncommittedPointer = false;
    await expect(invoke(store => store.install(install), undefined, async client => {
      const result = await client.query('SELECT active_sha256 FROM workspace_quiet_oak_floor_active WHERE workspace_id=$1', [workspace.workspaceId]);
      if (result.rows[0]?.active_sha256 === next.manifestSha256) {
        sawUncommittedPointer = true;
        throw revoked;
      }
    })).rejects.toBe(revoked);
    expect(sawUncommittedPointer).toBe(true);
    expect(await invoke(store => store.read())).toEqual({active: baseline, previousSha256: undefined});
    const retry = (await invoke(store => store.check())).update!;
    const installed = await invoke(store => store.install({...install, planSha256: retry.planSha256}));
    expect(installed.active.manifestSha256).toBe(next.manifestSha256);
    expect(resolveActiveQuietOakFloor((await invoke(store => store.read())).active)?.texturePack).toEqual({id: fixture.id, version: 1});
    await expect(invoke(store => store.install(request))).rejects.toMatchObject({code: 'DEFAULT_CATALOGUE_STALE'});
    await expect(invoke(store => store.restore({activeManifestSha256: next.manifestSha256, previousManifestSha256: '5'.repeat(64)})))
      .rejects.toMatchObject({code: 'FLOOR_RELEASE_STALE'});
    const restore = {activeManifestSha256: next.manifestSha256, previousManifestSha256: baseline.manifestSha256};
    await expect(invoke(store => store.restore(restore))).resolves.toEqual({
      activeManifestSha256: baseline.manifestSha256, previousManifestSha256: next.manifestSha256,
    });
    const returnToRetained = {activeManifestSha256: baseline.manifestSha256, previousManifestSha256: next.manifestSha256};
    await expect(invoke(store => store.restore(returnToRetained), undefined, undefined, '0.9.0'))
      .rejects.toMatchObject({code: 'DEFAULT_CATALOGUE_INCOMPATIBLE'});
    expect((await invoke(store => store.read())).active).toEqual(baseline);
    await unlink(join(root, missingKey));
    await expect(invoke(store => store.restore(returnToRetained))).rejects.toMatchObject({code: 'FLOOR_RELEASE_INTEGRITY'});
    expect((await invoke(store => store.read())).active).toEqual(baseline);
    await blobs.putDurable(missingKey, Buffer.from(fixture.bodies.roughness));
    await expect(invoke(store => store.restore(returnToRetained))).resolves.toEqual({
      activeManifestSha256: next.manifestSha256, previousManifestSha256: baseline.manifestSha256,
    });
  } finally {
    await rm(root, {recursive: true, force: true});
  }
}

test('floor storage preserves active state across cancellation, stale pins and missing bodies', async () => {
  const releases = new Map<string, AdmittedCatalogue['catalogue']>();
  let pointer: {active_sha256: string; previous_sha256: string} | undefined;
  let refuseCas = false;
  const inTransaction: InTransaction = async work => {
    const pending = new Map(releases);
    let next = pointer;
    const query = async (sql: string, values: unknown[]) => {
      expect(values[0]).toBe(workspace.workspaceId);
      const [, a, b] = values;
      if (sql.startsWith('SELECT active_sha256')) return {rows: next ? [next] : []};
      if (sql.startsWith('SELECT a.active_sha256')) return {rows: next ? [{...next, catalogue: pending.get(next.active_sha256)}] : []};
      if (sql.startsWith('SELECT catalogue')) return {rows: pending.has(String(a)) ? [{catalogue: pending.get(String(a))}] : []};
      if (sql.startsWith('INSERT INTO workspace_quiet_oak_floor_releases')) {
        if (!pending.has(String(a))) pending.set(String(a), b as AdmittedCatalogue['catalogue']);
        return {rowCount: 1};
      }
      if (sql.startsWith('INSERT INTO workspace_quiet_oak_floor_active')) {
        if (refuseCas) { refuseCas = false; return {rowCount: 0}; }
        if (next ? next.active_sha256 !== b : b !== values[3]) return {rowCount: 0};
        next = {active_sha256: String(a), previous_sha256: String(b)};
        return {rowCount: 1};
      }
      if (sql.startsWith('UPDATE workspace_quiet_oak_floor_active')) {
        if (!next || next.active_sha256 !== a || next.previous_sha256 !== b) return {rowCount: 0};
        next = {active_sha256: String(b), previous_sha256: String(a)};
        return {rowCount: 1};
      }
      throw Error('Unexpected floor storage SQL');
    };
    const result = await work({query} as unknown as PoolClient);
    for (const [sha, catalogue] of pending) releases.set(sha, catalogue);
    pointer = next;
    return result;
  };
  await verifyStoredFloorTransitions(inTransaction, () => { refuseCas = true; });
});

test('floor owner checks before commit and reports uncertainty if the writer is lost during commit', async () => {
  const client = {} as PoolClient;
  const session = {expiresAt: new Date(Date.now() + 60_000).toISOString()} as Session;
  const request = {token: 'fixture-token', tenantId: workspace.tenantId, csrf: 'fixture-csrf'};
  const revoked = Error('fixture writer revoked');
  let live = true;
  let commit = false;
  const assertWriterLive = async () => { if (!live) throw revoked; };
  const owner = {authorize: assertWriterLive, assertWriterLive};
  const auth: Pick<Auth, 'requestForNativeWorkspaceMutation'> = {
    async requestForNativeWorkspaceMutation(token, tenant, csrf, work) {
      expect([token, tenant, csrf]).toEqual([request.token, request.tenantId, request.csrf]);
      const result = await work(client, session);
      commit = true;
      live = false;
      return result;
    },
  };
  await expect(runQuietOakFloorOwner(auth, request, owner, true, async () => { live = false; }))
    .rejects.toBe(revoked);
  expect(commit).toBe(false);
  live = true;
  await expect(runQuietOakFloorOwner(auth, request, owner, true, async () => 'result'))
    .rejects.toMatchObject({code: 'FLOOR_RELEASE_OUTCOME_UNCONFIRMED'});
  expect(commit).toBe(true);
});

async function verifyFloorHttp(pool: Pool, request: {token: string; tenantId: string; csrf: string}, principalId: string) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'exhibitos-floor-http-fixture-')));
  const blobs = new FileBlobStore(root), h = harness(), baselineFloor = quietOakFloorBaseline();
  const bundleSchema = 'org.exhibitos.default-furnishings/v1', bundleVersion = '1.0.0';
  const manifest = Buffer.from(JSON.stringify({schema: bundleSchema, bundleVersion, assets: []}));
  const commit = 'a'.repeat(40);
  const metadata = Buffer.from(JSON.stringify({schema: 'org.exhibitos.default-catalogue-release/v1', bundleSchema,
    bundleVersion, minimumManagerVersion: managerVersion, requiredCapabilities: ['fixture'], sourceCommit: commit,
    manifest: {bytes: manifest.length, sha256: digest(manifest)}, items: []}));
  const makeRuntime = (selected: boolean) => createDefaultCatalogueRuntime(workspace, blobs, {manifest, metadata, tag: 'v1.0.0', commit},
    managerVersion, async () => undefined, () => {throw Error('unexpected furniture update');}, {
      ...(selected ? {managerVersion} : {}),
      source(tag) {expect(tag).toBe(binding.tag); return h.source;},
      async readPackaged(file) {return h.cache.get(file.sha256);},
    });
  let onDatabaseFence: (client: PoolClient) => Promise<void> = async () => {};
  const owner = {...workspace, principalId, workspaceFurnishingStool: true, workspaceFurnishingRoomVisual: true,
    workspaceFurnishingArtworkFrame: true, workspaceFurnishingArtworkFrameModels: true,
    assertDatabase: (client: PoolClient) => onDatabaseFence(client)} as const;
  const writer = {writerFd: -1, identity: {...workspace, principalId, runtimeGeneration: 'fixture', rootDevice: '1',
    rootInode: '2', lockDevice: '1', lockInode: '3'}, assertLive: async () => {}};
  let live = true;
  const origin = 'http://127.0.0.1:13200';
  function fixtureApp(selected: boolean) {
    const service = new WorkspaceFurnishingIntakes(blobs, owner, writer, makeRuntime(selected));
    vi.spyOn(service, 'work').mockResolvedValue(false);
    const app = buildApp({pool, blobs, auth: {mode: 'local', origin, bindHost: '127.0.0.1'}, nativeExportWorkspace: owner,
      workspaceFurnishing: service, runtimeAvailable: () => live});
    return {app, service};
  }
  const {app, service} = fixtureApp(true);
  let onResponseClosed: (() => void) | undefined;
  app.addHook('onRequest', async (req, reply) => {
    if (onResponseClosed && req.method === 'POST' && req.url.endsWith('/floor/install')) {
      reply.raw.once('close', onResponseClosed);
    }
  });
  const headers = {host: '127.0.0.1:13200', origin, cookie: 'exhibitos_local_session=' + request.token};
  const floor = '/api/v1/tenants/' + request.tenantId + '/workspace/default-catalogue/floor';
  const post = (path: string, payload: object, csrf = request.csrf) => app.inject({
    method: 'POST', url: floor + path, headers: {...headers, 'x-csrf-token': csrf}, payload,
  });
  const active = (path = '/active') => app.inject({method: 'GET', url: floor + path, headers});
  const session = () => app.inject({method: 'GET', url: '/api/v1/auth/session', headers});
  const materialPath = '/api/v1/tenants/' + request.tenantId + '/studio/materials/private-floor';
  const materials = () => app.inject({method: 'GET', url: materialPath, headers});
  try {
    const profile = QUIET_OAK_FLOOR_CAPABILITY;
    const {app: stock} = fixtureApp(false);
    let bundled: unknown;
    try {
      const materialList = await stock.inject({method: 'GET', url: materialPath, headers});
      expect(materialList.statusCode, materialList.body).toBe(200);
      bundled = materialList.json();
      expect(bundled).toHaveProperty('floor.defaults.texturePack', {id: fixture.id, version: 1});
      expect(bundled).not.toHaveProperty('activeRelease');
      expect((await stock.inject({method: 'GET', url: floor + '/active', headers})).statusCode).toBe(404);
      const stockSession = (await stock.inject({method: 'GET', url: '/api/v1/auth/session', headers})).json();
      expect(stockSession.quietOakFloorReleaseProfile).toBe(profile);
      expect(stockSession.quietOakFloorUpdateProfile).toBeUndefined();
      const stockCheck = await stock.inject({method: 'POST', url: floor + '/check',
        headers: {...headers, 'x-csrf-token': request.csrf}, payload: {tag: binding.tag}});
      expect(stockCheck.statusCode, stockCheck.body).toBe(200);
      expect(stockCheck.json().update).toBeUndefined();
    } finally {await stock.close();}
    const activeResponse = await active();
    expect(activeResponse.statusCode, activeResponse.body).toBe(200);
    expect(activeResponse.headers['cache-control']).toBe('no-store');
    const installed = activeResponse.json();
    expect(installed.previousManifestSha256).toBe(baselineFloor.manifestSha256);
    const installedList = await materials();
    expect(installedList.statusCode, installedList.body).toBe(200);
    const {activeRelease, ...retainedDescriptor} = installedList.json();
    expect(retainedDescriptor).toEqual(bundled);
    expect(activeRelease).toEqual({tag: binding.tag, bundleVersion: '1.1.0',
      manifestSha256: installed.activeManifestSha256, texturePack: {id: fixture.id, version: 1}});
    expect(h.fetch).not.toHaveBeenCalled();
    const restore = await post('/restore', {activeManifestSha256: installed.activeManifestSha256,
      previousManifestSha256: installed.previousManifestSha256});
    expect(restore.statusCode, restore.body).toBe(200);
    expect(restore.json()).toEqual({profile, activeManifestSha256: baselineFloor.manifestSha256,
      previousManifestSha256: installed.activeManifestSha256});
    expect((await materials()).json()).toEqual(bundled);

    const schemaPin = await pool.query('SELECT sha256 FROM schema_migrations WHERE name=$1', ['058_quiet_oak_floor.sql']);
    await pool.query('UPDATE schema_migrations SET sha256=$1', ['0'.repeat(64)]);
    expect((await session()).json()).toMatchObject({quietOakFloorReleaseProfile: profile});
    expect((await session()).json().quietOakFloorUpdateProfile).toBeUndefined();
    expect((await active()).statusCode).toBe(503);
    const legacy = await post('/check', {tag: binding.tag});
    expect(legacy.statusCode, legacy.body).toBe(200);
    expect(legacy.json()).toMatchObject({profile, tag: binding.tag, manifestSha256: installed.activeManifestSha256});
    expect(legacy.json().update).toBeUndefined();
    await pool.query('UPDATE schema_migrations SET sha256=$1', [schemaPin.rows[0].sha256]);
    expect((await session()).json()).toMatchObject({quietOakFloorUpdateProfile: profile});
    expect((await active('/active?extra=x')).statusCode).toBe(400);
    expect((await post('/check', {tag: binding.tag, extra: true})).statusCode).toBe(400);
    expect((await post('/check', {tag: 'v1.1.0'})).statusCode).toBe(400);
    expect((await post('/check', {tag: binding.tag}, 'invalid')).statusCode).toBe(403);

    const planResult = await post('/check', {tag: binding.tag});
    expect(planResult.statusCode, planResult.body).toBe(200);
    const plan = planResult.json();
    expect(plan).toEqual({profile, tag: binding.tag,
      active: {bundleVersion: '0.0.0', manifestSha256: baselineFloor.manifestSha256},
      update: {bundleVersion: '1.1.0', manifestSha256: installed.activeManifestSha256,
        planSha256: expect.stringMatching(/^[a-f0-9]{64}$/), added: [{id: fixture.id, version: 1}],
        changed: [], downloadBytes: Buffer.byteLength(fixture.bodies.roughness)}});
    const expected = {tag: binding.tag, activeManifestSha256: plan.active.manifestSha256,
      candidateManifestSha256: plan.update.manifestSha256, planSha256: plan.update.planSha256};
    const malformed = await post('/install', {...expected, planSha256: 42});
    expect(malformed.statusCode).toBe(400);
    expect((await post('/restore', {activeManifestSha256: plan.active.manifestSha256})).statusCode).toBe(400);
    const stale = await post('/install', {...expected, planSha256: '0'.repeat(64)});
    expect(stale.statusCode).toBe(409);
    expect(stale.json().code).toBe('DEFAULT_CATALOGUE_STALE');
    expect((await active()).json()).toEqual(restore.json());
    const install = await post('/install', expected);
    expect(install.statusCode, install.body).toBe(200);
    expect(install.json()).toEqual({profile, tag: binding.tag, active: {bundleVersion: '1.1.0',
      manifestSha256: expected.candidateManifestSha256}, previous: plan.active, downloadedBytes: plan.update.downloadBytes});
    expect((await active()).json()).toEqual(installed);
    expect((await materials()).json()).toEqual(installedList.json());
    const wrongRestore = await post('/restore', {activeManifestSha256: expected.candidateManifestSha256, previousManifestSha256: '9'.repeat(64)});
    expect(wrongRestore.statusCode).toBe(409);
    expect(wrongRestore.json().code).toBe('FLOOR_RELEASE_STALE');
    const previous = {activeManifestSha256: installed.activeManifestSha256,
      previousManifestSha256: installed.previousManifestSha256};
    expect((await post('/restore', previous)).json()).toEqual(restore.json());
    const next = (await post('/check', {tag: binding.tag})).json().update;
    function deferredSignal() {
      let resolve!: () => void;
      const promise = new Promise<void>(done => {resolve = done;});
      return {promise, resolve};
    }
    const {promise: pointerWritten, resolve: signalPointer} = deferredSignal();
    const {promise: socketClosed, resolve: signalClose} = deferredSignal();
    const {promise: resumeOwner, resolve: resume} = deferredSignal();
    const originalOperation = service.quietOakFloorOwnerOperation.bind(service);
    let canceledInstall: ReturnType<typeof originalOperation> | undefined;
    const operation = vi.spyOn(service, 'quietOakFloorOwnerOperation').mockImplementation((...args) => {
      const result = originalOperation(...args);
      if (args[2].action === 'install') {
        canceledInstall = result;
        void result.catch(() => {});
      }
      return result;
    });
    onResponseClosed = signalClose;
    onDatabaseFence = async client => {
      const row = (await client.query('SELECT active_sha256 FROM workspace_quiet_oak_floor_active WHERE workspace_id=$1',
        [workspace.workspaceId])).rows[0];
      if (row?.active_sha256 === previous.activeManifestSha256) {
        signalPointer();
        await resumeOwner;
      }
    };
    const address = await app.listen({host: '127.0.0.1', port: 0});
    const bytes = JSON.stringify({...expected, planSha256: next.planSha256});
    const disconnected = httpRequest(new URL(floor + '/install', address), {method: 'POST',
      headers: {...headers, 'x-csrf-token': request.csrf, 'content-type': 'application/json',
        'content-length': Buffer.byteLength(bytes)}});
    disconnected.on('error', () => {});
    disconnected.end(bytes);
    let timeout: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        (async () => {
          await pointerWritten;
          disconnected.destroy();
          await socketClosed;
        })(),
        new Promise<never>((_, reject) => {timeout = setTimeout(() => reject(Error('fixture socket close timed out')), 2_000);}),
      ]);
    } finally {
      clearTimeout(timeout);
      disconnected.destroy();
      resume();
    }
    expect(canceledInstall).toBeDefined();
    await expect(canceledInstall).rejects.toMatchObject({code: 'FLOOR_RELEASE_CANCELLED'});
    operation.mockRestore();
    expect((await active()).json()).toEqual(restore.json());
    onDatabaseFence = async () => {};
    live = false;
    expect((await active()).statusCode).toBe(503);
    expect((await session()).json().quietOakFloorUpdateProfile).toBeUndefined();
    expect((await materials()).json()).toEqual(bundled);
  } finally {
    await app.close();
    await rm(root, {recursive: true, force: true});
  }
}

const database = process.env.QUIET_OAK_FLOOR_TEST_PG;
test.skipIf(!database)('floor CAS uses real transactions in an initially empty disposable PostgreSQL database', async () => {
  const pool = new Pool({connectionString: database});
  try {
    const {rows} = await pool.query(`SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      WHERE n.nspname='public'`);
    expect(rows, 'Use an empty disposable database').toEqual([]);
    await pool.query(`CREATE TABLE local_workspaces (id uuid PRIMARY KEY);
      CREATE FUNCTION immutable_revision() RETURNS trigger LANGUAGE plpgsql AS
      $$BEGIN RAISE EXCEPTION 'immutable'; END;$$;`);
    await expect(transaction(pool, client => assertQuietOakFloorReady(client, managerVersion)))
      .rejects.toMatchObject({code: 'FLOOR_RELEASE_UNAVAILABLE'});
    const schema = await readFile(new URL('../../../database/native-quiet-oak-floor/058_quiet_oak_floor.sql', import.meta.url), 'utf8');
    await pool.query(`CREATE TABLE schema_migrations (name text PRIMARY KEY, sha256 text NOT NULL)`);
    await pool.query(schema);
    await pool.query('INSERT INTO schema_migrations VALUES ($1,$2)', ['058_quiet_oak_floor.sql', '0'.repeat(64)]);
    await expect(transaction(pool, client => assertQuietOakFloorReady(client, managerVersion)))
      .rejects.toMatchObject({code: 'FLOOR_RELEASE_UNAVAILABLE'});
    await pool.query('UPDATE schema_migrations SET sha256=$1', [digest(schema)]);
    await expect(transaction(pool, client => assertQuietOakFloorReady(client, '1.0.0-pre')))
      .rejects.toMatchObject({code: 'FLOOR_RELEASE_UNAVAILABLE'});
    await transaction(pool, client => assertQuietOakFloorReady(client, managerVersion));
    await pool.query('INSERT INTO local_workspaces(id) VALUES ($1)', [workspace.workspaceId]);
    const userId = '10000000-0000-4000-8000-000000000003';
    const id = '10000000-0000-4000-8000-000000000004';
    const request = {token: 'a'.repeat(43), tenantId: workspace.tenantId, csrf: 'fixture-floor-csrf'};
    await pool.query(`CREATE TABLE users (id uuid PRIMARY KEY, disabled boolean NOT NULL);
      CREATE TABLE tenants (id uuid PRIMARY KEY, deleted_at timestamptz);
      CREATE TABLE memberships (tenant_id uuid NOT NULL, user_id uuid NOT NULL, role text NOT NULL);
      CREATE TABLE auth_sessions (id uuid PRIMARY KEY, token_hash text NOT NULL, csrf_hash text NOT NULL,
        csrf_token text NOT NULL, tenant_id uuid NOT NULL, user_id uuid NOT NULL, expires_at timestamptz NOT NULL, revoked boolean NOT NULL);`);
    await pool.query('INSERT INTO users VALUES ($1,false)', [userId]);
    await pool.query('INSERT INTO tenants VALUES ($1,NULL)', [request.tenantId]);
    await pool.query("INSERT INTO memberships VALUES ($1,$2,'admin')", [request.tenantId,userId]);
    await pool.query("INSERT INTO auth_sessions VALUES ($1,$2,$3,$4,$5,$6,clock_timestamp()+interval '5 minutes',false)",
      [id,digest(request.token),digest(request.csrf),request.csrf,request.tenantId,userId]);
    const auth = new Auth(pool);
    const owner = {
      async authorize(client: PoolClient, session: Session) {
        expect(session).toMatchObject({userId, tenantId: request.tenantId, role: 'admin'});
        expect((await client.query('SELECT id FROM local_workspaces WHERE id=$1', [workspace.workspaceId])).rowCount).toBe(1);
      },
      async assertWriterLive() {},
    };
    await verifyStoredFloorTransitions(work => runQuietOakFloorOwner(auth, request, owner, true, async client => {
      await assertQuietOakFloorReady(client, managerVersion);
      return work(client);
    }));
    await pool.query('CREATE TABLE workspace_furnishing_intakes (id uuid PRIMARY KEY)');
    await verifyFloorHttp(pool, request, userId);
  } finally {
    await pool.end();
  }
});
