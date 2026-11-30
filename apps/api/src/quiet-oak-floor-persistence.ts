// SPDX-License-Identifier: AGPL-3.0-or-later
import {isDeepStrictEqual} from 'node:util';
import type {PoolClient} from 'pg';
import type {FileBlobStore} from '@exhibitos/storage';
import {ApiError} from './api-error.ts';
import {defaultCatalogueBodyKey, type DefaultCatalogueWorkspace} from './default-catalogue-persistence.ts';
import {compareVersions, matchesDefaultCatalogueFile, type DefaultCatalogueFile} from './default-catalogue-update-plan.ts';
import {
  DefaultCatalogueUpdates, type AdmittedCatalogue, type DefaultCatalogueActivation, type DefaultCataloguePersistence, type DefaultCatalogueSource,
} from './default-catalogue-update.ts';
import {QUIET_OAK_FLOOR_CAPABILITY, QUIET_OAK_FLOOR_SCHEMA, quietOakFloorBaseline, resolveActiveQuietOakFloor} from './quiet-oak-floor-release.ts';

export type QuietOakFloorRestore = {activeManifestSha256: string; previousManifestSha256: string};
type FloorOwner = {workspace: DefaultCatalogueWorkspace; assertLive(): Promise<void>; signal?: AbortSignal};
const sha256 = /^[a-f0-9]{64}$/;
const integrity = () => new ApiError(409, 'FLOOR_RELEASE_INTEGRITY');
const stale = () => new ApiError(409, 'FLOOR_RELEASE_STALE');

/** Internal only. The caller owns one authenticated workspace DB transaction
 * spanning the operation and its final fence. Any thrown error must roll
 * back SQL in that transaction; durable verified cache bodies may remain. */
export function quietOakFloorUpdates(
  client: PoolClient, owner: FloorOwner, blobs: FileBlobStore, managerVersion: string,
  source: DefaultCatalogueSource | undefined,
  readPackaged: (file: DefaultCatalogueFile) => Promise<Uint8Array | undefined>,
) {
  const {workspaceId, tenantId} = owner.workspace;
  const baseline = quietOakFloorBaseline();
  const bodyKey = (file: DefaultCatalogueFile) => defaultCatalogueBodyKey(tenantId, file.sha256);
  const receiver = {managerVersion, supportedSchemas: new Set([QUIET_OAK_FLOOR_SCHEMA]),
    capabilities: new Set([QUIET_OAK_FLOOR_CAPABILITY])};

  async function fence() {
    owner.signal?.throwIfAborted();
    await owner.assertLive();
    owner.signal?.throwIfAborted();
  }

  function checkRelease(release: AdmittedCatalogue) {
    if (!sha256.test(release.manifestSha256) ||
        (!resolveActiveQuietOakFloor(release) && !isDeepStrictEqual(release, baseline))) throw integrity();
    return release;
  }

  async function readActive() {
    const {rows: [row]} = await client.query<{
      active_sha256: string; previous_sha256: string; catalogue: AdmittedCatalogue['catalogue'];
    }>(
      `SELECT a.active_sha256, a.previous_sha256, r.catalogue FROM workspace_quiet_oak_floor_active a
       JOIN workspace_quiet_oak_floor_releases r ON r.workspace_id=a.workspace_id AND r.manifest_sha256=a.active_sha256
       WHERE a.workspace_id=$1`, [workspaceId],
    );
    return row ? {active: checkRelease({manifestSha256: row.active_sha256, catalogue: row.catalogue}),
      previousSha256: row.previous_sha256} : {active: baseline, previousSha256: undefined};
  }

  async function retain(release: AdmittedCatalogue) {
    checkRelease(release);
    await client.query(
      `INSERT INTO workspace_quiet_oak_floor_releases (workspace_id,manifest_sha256,catalogue) VALUES ($1,$2,$3)
       ON CONFLICT (workspace_id,manifest_sha256) DO NOTHING`, [workspaceId, release.manifestSha256, release.catalogue],
    );
    const stored = await readRetained(release.manifestSha256);
    if (!isDeepStrictEqual(stored, release)) throw integrity();
  }

  async function readRetained(manifestSha256: string) {
    const {rows: [row]} = await client.query<{catalogue: AdmittedCatalogue['catalogue']}>(
      'SELECT catalogue FROM workspace_quiet_oak_floor_releases WHERE workspace_id=$1 AND manifest_sha256=$2',
      [workspaceId, manifestSha256],
    );
    if (!row) throw integrity();
    return checkRelease({manifestSha256, catalogue: row.catalogue});
  }

  async function readDurable(file: DefaultCatalogueFile) {
    try {
      const bytes = await blobs.getBounded(bodyKey(file), file.bytes, owner.signal);
      if (!matchesDefaultCatalogueFile(file, bytes)) throw integrity();
      return bytes;
    } catch (error) {
      owner.signal?.throwIfAborted();
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw integrity();
    }
  }

  const persistence = {
    async active() { return (await readActive()).active; },
    async readBody(file) { return await readDurable(file) ?? await readPackaged(file); },
    async putBody(file, bytes) {
      owner.signal?.throwIfAborted();
      if (!matchesDefaultCatalogueFile(file, bytes)) throw integrity();
      await blobs.putDurable(bodyKey(file), bytes);
    },
    async activate(previous, next) {
      await fence();
      await retain(previous);
      await retain(next);
      await fence();
      const result = await client.query(
        `INSERT INTO workspace_quiet_oak_floor_active(workspace_id,active_sha256,previous_sha256)
         SELECT $1,$2,$3 WHERE $3=$4 OR EXISTS (
           SELECT 1 FROM workspace_quiet_oak_floor_active WHERE workspace_id=$1 AND active_sha256=$3
         )
         ON CONFLICT (workspace_id) DO UPDATE SET active_sha256=EXCLUDED.active_sha256,previous_sha256=EXCLUDED.previous_sha256
         WHERE workspace_quiet_oak_floor_active.active_sha256=EXCLUDED.previous_sha256`,
        [workspaceId, next.manifestSha256, previous.manifestSha256, baseline.manifestSha256],
      );
      await fence();
      return result.rowCount === 1;
    },
  } satisfies DefaultCataloguePersistence;

  const updates = source && new DefaultCatalogueUpdates(receiver, source, persistence, async candidate => {
    if (!resolveActiveQuietOakFloor(checkRelease(candidate))) throw integrity();
    await fence();
  });

  return {
    async read() {
      await fence();
      const state = await readActive();
      await fence();
      return state;
    },
    async check() {
      await fence();
      if (!updates) throw new ApiError(503, 'FLOOR_RELEASE_UNAVAILABLE');
      const plan = await updates.check();
      await fence();
      return plan;
    },
    async install(expected: DefaultCatalogueActivation) {
      await fence();
      if (!updates) throw new ApiError(503, 'FLOOR_RELEASE_UNAVAILABLE');
      const result = await updates.install(expected);
      await fence();
      return result;
    },
    async restore(expected: QuietOakFloorRestore) {
      await fence();
      const {active, previousSha256} = await readActive();
      if (active.manifestSha256 !== expected.activeManifestSha256 ||
          previousSha256 === undefined || previousSha256 !== expected.previousManifestSha256) throw stale();
      const previous = await readRetained(previousSha256);
      if (compareVersions(managerVersion, previous.catalogue.minimumManagerVersion) < 0) {
        throw new ApiError(409, 'DEFAULT_CATALOGUE_INCOMPATIBLE');
      }
      for (const file of previous.catalogue.items.flatMap(item => item.files)) {
        if (!await readDurable(file)) throw integrity();
      }
      await fence();
      const result = await client.query(
        `UPDATE workspace_quiet_oak_floor_active SET active_sha256=previous_sha256,previous_sha256=active_sha256
         WHERE workspace_id=$1 AND active_sha256=$2 AND previous_sha256=$3`,
        [workspaceId, expected.activeManifestSha256, expected.previousManifestSha256],
      );
      if (result.rowCount !== 1) throw stale();
      await fence();
      return {activeManifestSha256: previous.manifestSha256, previousManifestSha256: active.manifestSha256};
    },
  };
}
