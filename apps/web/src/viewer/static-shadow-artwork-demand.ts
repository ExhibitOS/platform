// SPDX-License-Identifier: AGPL-3.0-or-later
import {AssetReleaseUnconfirmedError} from './loading';

export type StaticShadowArtworkRole = Readonly<{
  key: string;
  artworkRevisionId: string;
  assetId: string;
  bytes: number;
  sha256: string;
}>;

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
    if (!role) return;
    const expectedRole = expected.get(role.key);
    const identity = expectedRole?.identity;
    if (!identity || seen.has(role.key) || identity.artworkRevisionId !== role.artworkRevisionId ||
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
  attach: (source: T) => Promise<void>,
  attached: (key: string) => boolean,
): Promise<StaticShadowArtworkDemandResult> {
  if (!jobs || !isCurrent()) return 'declined';
  try {
    for (const job of jobs) {
      if (!isCurrent()) return 'declined';
      await attach(job.source);
      if (!isCurrent() || !job.roles.every(key => attached(key))) return 'declined';
    }
    return 'complete';
  } catch (error) {
    return error instanceof AssetReleaseUnconfirmedError ? 'unconfirmed' : 'declined';
  }
}
