// SPDX-License-Identifier: AGPL-3.0-or-later
import {createHash} from 'node:crypto';
import {isDeepStrictEqual} from 'node:util';
import type {Verifier} from '@sigstore/verify';
import {FLOOR_RESOURCE_PACKS} from '@exhibitos/spec/floor-resources';
import {ApiError} from './api-error.ts';
import {signedGitHubCatalogueAssets, type GitHubCatalogueIssuer, type GitHubReleaseBinding} from './default-catalogue-github-attestation.ts';
import {planDefaultCatalogueUpdate, type DefaultCatalogueFile, type DefaultCatalogueItem} from './default-catalogue-update-plan.ts';
import type {AdmittedCatalogue, DefaultCatalogueSource} from './default-catalogue-update.ts';

export const QUIET_OAK_FLOOR_SCHEMA = 'org.exhibitos.quiet-oak-floor/v1';
export const QUIET_OAK_FLOOR_CAPABILITY = 'quiet-oak-floor-release-v1';
export const QUIET_OAK_FLOOR_MANIFEST = 'quiet-oak-floor-release-v1.json';

const invalid = () => new ApiError(422, 'FLOOR_RELEASE_INVALID');
const untrusted = () => new ApiError(403, 'FLOOR_RELEASE_UNTRUSTED');
const digest = (body: Uint8Array | string) => createHash('sha256').update(body).digest('hex');
export const QUIET_OAK_FLOOR_VERSION = /^(?:0|[1-9][0-9]{0,7})\.(?:0|[1-9][0-9]{0,7})\.(?:0|[1-9][0-9]{0,7})$/;
export const QUIET_OAK_FLOOR_TAG = new RegExp('^floor-v' + QUIET_OAK_FLOOR_VERSION.source.slice(1));

function builtInFloor() {
  const pack = FLOOR_RESOURCE_PACKS.find(item => item.id === 'quiet-oak-herringbone' && item.version === 1);
  const presentation = pack?.catalogue;
  const color = pack?.maps.color, normal = pack?.maps.normal, roughness = pack?.maps.roughness;
  if (!pack || !presentation || !color || !normal || !roughness) throw invalid();
  const map = ({path, mime, bytes, sha256, width, height, channels, bitDepth, colorSpace}: typeof color) =>
    ({path: 'assets/' + path, mime, bytes, sha256, width, height, channels, bitDepth, colorSpace});
  const {path, mime, bytes, sha256, width, height} = presentation.thumbnail;
  return {
    id: pack.id, version: pack.version, preset: presentation.preset,
    repeatMeters: presentation.defaultRepeatMeters, credit: pack.credit, source: pack.source,
    license: pack.license, licenseSource: pack.licenseSource, changes: pack.changes,
    files: {
      color: map(color), normal: map(normal), roughness: map(roughness),
      preview: {path: 'assets/' + path, mime, bytes, sha256, width, height},
      notice: {...pack.notice, path: 'assets/' + pack.notice.path},
    },
  };
}

function catalogueItem(floor: ReturnType<typeof builtInFloor>): DefaultCatalogueItem {
  return {
    id: floor.id, version: floor.version, descriptorSha256: digest(JSON.stringify(floor)),
    files: Object.values(floor.files).map(({path, bytes, sha256}) => ({path, bytes, sha256})),
  };
}

export function quietOakFloorFiles() {
  return catalogueItem(builtInFloor()).files;
}

export function quietOakFloorBaseline(): AdmittedCatalogue {
  const catalogue = {bundleSchema: QUIET_OAK_FLOOR_SCHEMA, bundleVersion: '0.0.0',
    minimumManagerVersion: '0.0.0', requiredCapabilities: [], items: []};
  return {catalogue, manifestSha256: digest(JSON.stringify(catalogue))};
}

export async function planQuietOakFloorRelease(
  tag: string, managerVersion: string, source: DefaultCatalogueSource,
  readPackaged: (file: DefaultCatalogueFile) => Promise<Uint8Array | undefined>,
) {
  const candidate = await source.latest();
  if (!candidate || 'floor-v' + candidate.catalogue.bundleVersion !== tag ||
      !resolveActiveQuietOakFloor(candidate)) throw untrusted();
  const baseline = quietOakFloorBaseline().catalogue;
  const {added, changed, download, downloadBytes} = await planDefaultCatalogueUpdate(baseline, candidate.catalogue, {
    managerVersion, supportedSchemas: new Set([QUIET_OAK_FLOOR_SCHEMA]), capabilities: new Set([QUIET_OAK_FLOOR_CAPABILITY]),
  }, readPackaged);
  await source.recheck(candidate);
  return {profile: QUIET_OAK_FLOOR_CAPABILITY, tag, bundleVersion: candidate.catalogue.bundleVersion,
    minimumManagerVersion: candidate.catalogue.minimumManagerVersion, manifestSha256: candidate.manifestSha256,
    added, changed, download, downloadBytes};
}

function assetName(path: string) {
  return path.slice(path.lastIndexOf('/') + 1);
}

/** Only the active listing is dynamic. Existing authored references continue
 * through the bundled per-version floor resolver. The supported release can
 * introduce the same v1 reference only if all five immutable roles agree. */
export function resolveActiveQuietOakFloor(active: AdmittedCatalogue) {
  if (active.catalogue.bundleSchema !== QUIET_OAK_FLOOR_SCHEMA) throw invalid();
  if (active.catalogue.items.length === 0) return;
  const floor = builtInFloor();
  if (!isDeepStrictEqual(active.catalogue.items, [catalogueItem(floor)])) throw invalid();
  return {
    preset: floor.preset, texturePack: {id: floor.id, version: floor.version},
    repeatMeters: [...floor.repeatMeters] as [number, number], rotation: 0, normalScale: 1,
  };
}

type ReleaseInput = {
  binding: GitHubReleaseBinding;
  attestations: unknown;
  manifest: Buffer;
};

type FloorReleaseTransport = {
  latest(): Promise<ReleaseInput | undefined>;
  fetch(binding: GitHubReleaseBinding, asset: string): Promise<Uint8Array>;
};

/** Issuer identity and transport must come from reviewed host configuration.
 * This source slice intentionally supplies neither and registers no route. */
export function quietOakFloorReleaseSource(
  transport: FloorReleaseTransport, issuer: GitHubCatalogueIssuer, verifier: Pick<Verifier, 'verify'>,
): DefaultCatalogueSource {
  const pinnedIssuer = {...issuer};
  const admitted = new WeakMap<AdmittedCatalogue, {
    binding: GitHubReleaseBinding; manifestSha256: string; files: readonly DefaultCatalogueFile[];
  }>();

  async function latest() {
    const input = await transport.latest();
    if (!input) return;
    const binding = {...input.binding};
    const manifest = input.manifest;
    if (!Buffer.isBuffer(manifest) || manifest.length === 0 || manifest.length > 32_768) throw invalid();
    if (binding.immutable !== true || !QUIET_OAK_FLOOR_TAG.test(binding.tag)) throw untrusted();
    const proof = signedGitHubCatalogueAssets(input.attestations, binding, verifier, pinnedIssuer, 'floor');
    const manifestSha256 = digest(manifest);
    if (proof.get(QUIET_OAK_FLOOR_MANIFEST) !== manifestSha256) throw untrusted();

    let candidate: unknown;
    try { candidate = JSON.parse(manifest.toString('utf8')); }
    catch { throw invalid(); }
    // The signed manifest is compact UTF-8 JSON with a final LF. An exact
    // readback rejects duplicate keys, alternate encodings and extra text.
    if (!manifest.equals(Buffer.from(JSON.stringify(candidate) + '\n'))) throw invalid();
    const floor = builtInFloor();
    const bundleVersion = binding.tag.slice('floor-v'.length);
    const minimumManagerVersion = (candidate as {minimumManagerVersion?: unknown} | null)?.minimumManagerVersion;
    if (!QUIET_OAK_FLOOR_VERSION.test(bundleVersion) || typeof minimumManagerVersion !== 'string' || !QUIET_OAK_FLOOR_VERSION.test(minimumManagerVersion) ||
        !isDeepStrictEqual(candidate, {
          schema: QUIET_OAK_FLOOR_SCHEMA, bundleVersion, sourceCommit: binding.refSha, minimumManagerVersion, floor,
        })) throw invalid();
    const item = catalogueItem(floor);
    if (proof.size !== item.files.length + 1 ||
        item.files.some(file => proof.get(assetName(file.path)) !== file.sha256)) throw untrusted();
    const release: AdmittedCatalogue = {
      manifestSha256,
      catalogue: {bundleVersion, bundleSchema: QUIET_OAK_FLOOR_SCHEMA,
        minimumManagerVersion, requiredCapabilities: [QUIET_OAK_FLOOR_CAPABILITY], items: [item]},
    };
    admitted.set(release, {binding, manifestSha256, files: item.files.map(file => ({...file}))});
    return release;
  }

  return {
    latest,
    async fetch(release, file) {
      const entry = admitted.get(release);
      if (!entry || release.manifestSha256 !== entry.manifestSha256 ||
          !entry.files.some(expected => isDeepStrictEqual(expected, file))) throw untrusted();
      return transport.fetch({...entry.binding}, assetName(file.path));
    },
    async recheck(release) {
      const entry = admitted.get(release);
      if (!entry || release.manifestSha256 !== entry.manifestSha256) throw untrusted();
      const current = await latest();
      if (!current || !isDeepStrictEqual(entry.binding, admitted.get(current)?.binding) ||
          current.manifestSha256 !== entry.manifestSha256) throw untrusted();
    },
  };
}
