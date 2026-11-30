// SPDX-License-Identifier: AGPL-3.0-or-later
import {ApiError} from './api-error.ts';
import {matchesDefaultCatalogueFile, type DefaultCatalogueFile} from './default-catalogue-update-plan.ts';
import type {AdmittedCatalogue, DefaultCatalogueSource} from './default-catalogue-update.ts';
import {DEFAULT_CATALOGUE_GITHUB_ISSUER, DEFAULT_CATALOGUE_REPOSITORY, githubDefaultCatalogueVerifier, signedDefaultCatalogueAssets, type GitHubReleaseBinding} from './default-catalogue-github-attestation.ts';

import {QUIET_OAK_FLOOR_MANIFEST, QUIET_OAK_FLOOR_TAG, quietOakFloorFiles, quietOakFloorReleaseSource} from './quiet-oak-floor-release.ts';

const api = `https://api.github.com/repos/${DEFAULT_CATALOGUE_REPOSITORY}`;
const releaseHost = `https://github.com/${DEFAULT_CATALOGUE_REPOSITORY}/releases/download/`;
const allowedRedirectHosts = new Set(['release-assets.githubusercontent.com', 'objects.githubusercontent.com']);
const metadataName = 'catalogue-release-v1.json';
const manifestName = 'default-furnishings-manifest.json';
const fileName = (sha256: string) => 'catalogue-body-' + sha256;
const catalogueTag = /^v(?:0|[1-9][0-9]{0,7})\.(?:0|[1-9][0-9]{0,7})\.(?:0|[1-9][0-9]{0,7})$/;
const untrusted = () => new ApiError(403, 'DEFAULT_CATALOGUE_UNTRUSTED');

type JSONObject = Record<string, unknown>;
function object(value: unknown): JSONObject {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw untrusted();
  return value as JSONObject;
}

async function readResponse(response: Response, limit: number) {
  if (!response.ok || !response.body) throw untrusted();
  const chunks: Uint8Array[] = [];
  const reader = response.body.getReader();
  let length = 0;
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (done) return Buffer.concat(chunks, length);
      length += value.length;
      if (length > limit) throw untrusted();
      chunks.push(value);
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

const timeout = () => AbortSignal.timeout(15000);
async function getJsonValue(path: string): Promise<unknown> {
  const response = await fetch(api + path, {
    redirect: 'error', signal: timeout(), headers: {accept: 'application/vnd.github+json'},
  });
  return JSON.parse((await readResponse(response, 2 * 1024 * 1024)).toString('utf8'));
}

const getJson = async (path: string) => object(await getJsonValue(path));

type Asset = DefaultCatalogueFile & {name: string};
type VerifiedRelease = {
  tag: string;
  refSha: string;
  id: string;
  assets: Map<string, Asset>;
};

async function fetchAsset(release: VerifiedRelease, asset: Asset) {
  const signal = timeout();
  let response = await fetch(releaseHost + encodeURIComponent(release.tag) + '/' + encodeURIComponent(asset.name), {
    redirect: 'manual', signal,
  });
  if (response.status === 302 || response.status === 307) {
    const location = response.headers.get('location');
    if (!location) throw untrusted();
    const redirect = new URL(location);
    if (redirect.protocol !== 'https:' || !allowedRedirectHosts.has(redirect.hostname) ||
        redirect.username || redirect.password || redirect.port) throw untrusted();
    await response.body?.cancel();
    response = await fetch(redirect, {redirect: 'error', signal});
  }
  const data = await readResponse(response, asset.bytes);
  if (!matchesDefaultCatalogueFile(asset, data)) throw new ApiError(409, 'DEFAULT_CATALOGUE_INTEGRITY');
  return data;
}

async function captureRelease(tag: string, releaseId: string) {
  const ref = object((await getJson('/git/ref/tags/' + tag)).object);
  if (typeof ref.sha !== 'string' || !/^[a-f0-9]{40}$/.test(ref.sha) || ref.type !== 'commit') throw untrusted();
  const refSha = ref.sha;
  const {attestations} = await getJson('/attestations/sha1:' + refSha + '?predicate_type=release&initiator=github');
  return {binding: {tag, releaseId, refSha, immutable: true} satisfies GitHubReleaseBinding, attestations};
}

async function releaseAssets(id: string, count: number, proof?: ReadonlyMap<string, string>) {
  // GitHub paginates the release asset collection and caps it at 1000.
  if (count > 1000) throw untrusted();
  const rows: unknown[] = [];
  const pageSize = 100;
  for (let page = 1; page <= Math.floor(count / pageSize) + 1; page += 1) {
    const values = await getJsonValue(`/releases/${id}/assets?per_page=${pageSize}&page=${page}`);
    if (!Array.isArray(values) || values.length > pageSize) throw untrusted();
    rows.push(...values);
    if (values.length < pageSize) break;
  }
  if (rows.length !== count) throw untrusted();
  const assets = new Map<string, Asset>();
  for (const raw of rows) {
    const asset = object(raw);
    const name = asset.name, bytes = asset.size;
    const sha256 = typeof name === 'string' && (proof ? proof.get(name) :
      typeof asset.digest === 'string' && /^sha256:[a-f0-9]{64}$/.test(asset.digest) && asset.digest.slice(7));
    if (typeof name !== 'string' || !sha256 || asset.digest !== 'sha256:' + sha256 ||
        assets.has(name) || asset.state !== 'uploaded' || typeof bytes !== 'number' ||
        !Number.isSafeInteger(bytes) || bytes < 1 || bytes > 32 * 1024 * 1024) throw untrusted();
    assets.set(name, {name, path: name, bytes, sha256});
  }
  return assets;
}

/** The runtime's admission function binds the signed compatibility manifest
 * to independently supported model, host, rights and asset producer roles. */
export function githubDefaultCatalogueSource(
  cachePath: string,
  admit: (metadata: Buffer, manifest: Buffer, tag: string, sourceCommit: string) => AdmittedCatalogue,
): DefaultCatalogueSource {
  async function release(): Promise<VerifiedRelease | undefined> {
    const latest = await getJson('/releases/latest');
    const tag = latest.tag_name;
    if (latest.draft !== false || latest.prerelease !== false || latest.immutable !== true ||
        typeof tag !== 'string' || !catalogueTag.test(tag) ||
        typeof latest.id !== 'number' || !Number.isSafeInteger(latest.id) || latest.id < 1) throw untrusted();
    const {binding, attestations} = await captureRelease(tag, String(latest.id));
    const proof = signedDefaultCatalogueAssets(attestations, binding, await githubDefaultCatalogueVerifier(cachePath));
    const assets = await releaseAssets(binding.releaseId, proof.size, proof);
    if (!assets.size) return;
    if (!assets.has(metadataName) || !assets.has(manifestName)) throw untrusted();
    return {tag, refSha: binding.refSha, id: binding.releaseId, assets};
  }

  const verified = new WeakMap<AdmittedCatalogue, VerifiedRelease>();
  return {
    async latest() {
      const candidate = await release();
      if (!candidate) return;
      const metadata = candidate.assets.get(metadataName)!, manifest = candidate.assets.get(manifestName)!;
      if (metadata.bytes > 1024 * 1024 || manifest.bytes > 1024 * 1024) throw untrusted();
      const [metadataBytes, manifestBytes] = await Promise.all([fetchAsset(candidate, metadata), fetchAsset(candidate, manifest)]);
      const admitted = admit(metadataBytes, manifestBytes, candidate.tag, candidate.refSha);
      if (admitted.manifestSha256 !== manifest.sha256 ||
          'v' + admitted.catalogue.bundleVersion !== candidate.tag) throw untrusted();
      const expected = new Set([metadataName, manifestName]);
      for (const item of admitted.catalogue.items) {
        for (const file of item.files) {
          const name = fileName(file.sha256);
          const asset = candidate.assets.get(name);
          if (!asset || asset.bytes !== file.bytes || asset.sha256 !== file.sha256) throw untrusted();
          expected.add(name);
        }
      }
      if (expected.size !== candidate.assets.size) throw untrusted();
      verified.set(admitted, candidate);
      return admitted;
    },
    async fetch(admitted, file) {
      const candidate = verified.get(admitted);
      const asset = candidate?.assets.get(fileName(file.sha256));
      if (!candidate || !asset || asset.bytes !== file.bytes || asset.sha256 !== file.sha256) throw untrusted();
      return fetchAsset(candidate, asset);
    },
    async recheck(admitted) {
      const previous = verified.get(admitted);
      const current = await release();
      const same = previous && current && previous.id === current.id && previous.tag === current.tag &&
        previous.refSha === current.refSha && previous.assets.size === current.assets.size &&
        [...previous.assets].every(([key, old]) => {
          const next = current.assets.get(key);
          return next?.sha256 === old.sha256 && next.bytes === old.bytes;
        });
      if (!same) throw untrusted();
    },
  };
}

/** Resolve only the caller's exact floor tag at the approved constant issuer.
 * The furniture endpoint never uses this path or tag namespace. */
export function githubQuietOakFloorSource(cachePath: string, tag: string): DefaultCatalogueSource {
  if (!QUIET_OAK_FLOOR_TAG.test(tag)) throw untrusted();
  let current: VerifiedRelease | undefined;
  let loadedVerifier: Awaited<ReturnType<typeof githubDefaultCatalogueVerifier>> | undefined;
  const source = quietOakFloorReleaseSource({
    async latest() {
      current = undefined;
      const metadata = await getJson('/releases/tags/' + encodeURIComponent(tag));
      if (metadata.tag_name !== tag || metadata.immutable !== true || metadata.draft !== false ||
          metadata.prerelease !== false || typeof metadata.id !== 'number' ||
          !Number.isSafeInteger(metadata.id) || metadata.id < 1) throw untrusted();
      const {binding, attestations} = await captureRelease(tag, String(metadata.id));
      const files = quietOakFloorFiles();
      const assets = await releaseAssets(binding.releaseId, files.length + 1);
      const manifest = assets.get(QUIET_OAK_FLOOR_MANIFEST);
      if (!manifest || manifest.bytes > 32_768 || files.some(file => {
        const remote = assets.get(file.path.split('/').at(-1)!);
        return remote?.bytes !== file.bytes || remote.sha256 !== file.sha256;
      })) throw untrusted();
      const discovered = {tag, refSha: binding.refSha, id: binding.releaseId, assets};
      const content = await fetchAsset(discovered, manifest);
      loadedVerifier ??= await githubDefaultCatalogueVerifier(cachePath);
      current = discovered;
      return {binding, attestations, manifest: content};
    },
    async fetch(binding, name) {
      const release = current;
      const asset = release?.assets.get(name);
      if (!release || !asset || release.tag !== binding.tag || release.id !== binding.releaseId ||
          release.refSha !== binding.refSha) throw untrusted();
      return fetchAsset(release, asset);
    },
  }, DEFAULT_CATALOGUE_GITHUB_ISSUER, {
    verify(entity) {
      // latest() loads the verified, fixed GitHub TUF trust root before the
      // manifest can cross the synchronous attestation admission boundary.
      if (!loadedVerifier) throw untrusted();
      return loadedVerifier.verify(entity);
    },
  });
  return source;
}
