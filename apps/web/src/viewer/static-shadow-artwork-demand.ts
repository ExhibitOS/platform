// SPDX-License-Identifier: AGPL-3.0-or-later
import type {Artwork} from '@exhibitos/spec';
import {freezeCanonical,lodVariantsFor,type StaticShadowSource} from '@exhibitos/studio-contract';
import {AssetReleaseUnconfirmedError,DEVICE_BUDGETS,selectAssetVariant} from './loading';

export type StaticShadowArtworkQuality = 'compact' | 'detailed';

export type StaticShadowArtworkRole = Readonly<{
  key: string;
  artworkRevisionId: string;
  primaryAssetId: string;
  assetId: string;
  bytes: number;
  sha256: string;
}>;

/** Resolve the same directly fitting PNG the ordinary entry or explicit full
 * request would select. The ordinary best-effort oversized fallback is not
 * evidence that this private capture can mount the exact decoded plane. */
export function selectStaticShadowArtworkAsset(artwork: Artwork, quality: StaticShadowArtworkQuality) {
  if (!artwork.rights.permissions.display || !artwork.rights.permissions.export) return;
  const primary=artwork.assets.find(asset=>asset.id===artwork.primaryAssetId);
  if (artwork.artworkType!=='image') {
    if (primary?.mime==='model/gltf-binary'&&primary.role==='model')
      return {asset:primary,branch:'ordinary-primary-glb'} as const;
    return;
  }
  if (primary?.mime!=='image/png'||primary.role!=='image') return;
  const budget=DEVICE_BUDGETS[quality==='compact'?'compact':'desktop'];
  try {
    const asset=selectAssetVariant(artwork,quality==='compact'?Infinity:0,budget);
    const declared=lodVariantsFor(artwork).find(row=>row.assetId.toLowerCase()===asset.id.toLowerCase());
    if (asset.mime!=='image/png'||asset.role!=='image'||!declared||
      quality==='detailed'&&asset!==primary||
      declared.textureSize!==undefined&&declared.textureSize>budget.maxTextureSize) return;
    return {asset,branch:'ordinary-primary-png-plane',
      maximumPngEdge:declared.textureSize??budget.maxTextureSize} as const;
  } catch {
    return;
  }
}

/** Missing roster evidence is distinct from two present, conflicting source pins. */
export function mountedStaticShadowArtworkIdentity(
  declared:StaticShadowArtworkRole|undefined,selected:StaticShadowArtworkRole,
):'missing'|'match'|'source-mismatch'{
  if(!declared)return 'missing';
  return freezeCanonical(declared)===freezeCanonical(selected)?'match':'source-mismatch';
}

export function staticShadowArtworkProvenance(
  source: StaticShadowSource, quality: StaticShadowArtworkQuality, branch: string, row: StaticShadowArtworkRole,
) {
  return ['ordinary-static-shadow-artwork-quality-v1',source,quality,row.key,branch,
    row.artworkRevisionId,row.primaryAssetId,row.assetId,row.bytes,row.sha256] as const;
}

export type StaticShadowArtworkDemand = Readonly<{
  signal: AbortSignal;
  roles: readonly StaticShadowArtworkRole[];
}>;
export type StaticShadowArtworkDemandResult = 'complete' | 'declined' | 'unconfirmed';

export function planStaticShadowArtworkDemand<T>(
  requested: readonly StaticShadowArtworkRole[],
  expected: ReadonlyMap<string, {identity: StaticShadowArtworkRole; source: T}>,
) {
  if (requested.length !== expected.size) return;
  const seen = new Set<string>();
  const jobs = new Map<string, {assetId: string; source: T; roles: string[]}>();
  for (const role of requested) {
    if (!role?.primaryAssetId) return;
    const expectedRole = expected.get(role.key);
    const identity = expectedRole?.identity;
    if (!identity || seen.has(role.key) || identity.artworkRevisionId !== role.artworkRevisionId ||
      identity.primaryAssetId !== role.primaryAssetId ||
      identity.assetId !== role.assetId || identity.bytes !== role.bytes || identity.sha256 !== role.sha256) return;
    seen.add(role.key);
    const current = jobs.get(role.artworkRevisionId);
    if (current) {
      if (current.assetId !== role.assetId) return;
      current.roles.push(role.key);
    } else {
      jobs.set(role.artworkRevisionId,{assetId:role.assetId,source:expectedRole.source,roles:[role.key]});
    }
  }
  return [...jobs.values()];
}

export async function runStaticShadowArtworkDemand<T>(
  jobs: readonly {source: T; roles: readonly string[]}[] | undefined,
  isCurrent: () => boolean,
  attach: (source: T, firstRole: string | undefined) => Promise<void>,
  attached: (key: string) => boolean,
  beforeFirstRequest?: () => Promise<void>,
): Promise<StaticShadowArtworkDemandResult> {
  if (!jobs || !isCurrent()) return 'declined';
  if (beforeFirstRequest) {
    try { await beforeFirstRequest(); }
    catch (error) {
      if (error instanceof AssetReleaseUnconfirmedError) return 'unconfirmed';
      throw error;
    }
    if (!isCurrent()) return 'declined';
  }
  try {
    for (const job of jobs) {
      if (!isCurrent()) return 'declined';
      await attach(job.source, job.roles[0]);
      if (!isCurrent() || !job.roles.every(key => attached(key))) return 'declined';
    }
    return 'complete';
  } catch (error) {
    return error instanceof AssetReleaseUnconfirmedError ? 'unconfirmed' : 'declined';
  }
}
