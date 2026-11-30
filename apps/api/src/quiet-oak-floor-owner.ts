// SPDX-License-Identifier: AGPL-3.0-or-later
import type {PoolClient} from 'pg';
import type {Auth, Session} from './auth.ts';
import {ApiError} from './api-error.ts';
import type {DefaultCatalogueActivation} from './default-catalogue-update.ts';
import {QUIET_OAK_FLOOR_TAG, QUIET_OAK_FLOOR_VERSION} from './quiet-oak-floor-release.ts';
import type {QuietOakFloorRestore} from './quiet-oak-floor-persistence.ts';

const migration = '058_quiet_oak_floor.sql';
const checksum = '67fe3357a774869b82620aa36c5a16f639ca3995c1684f9fdb0967da5878da0b';
const digest = /^[a-f0-9]{64}$/;
const unavailable = () => new ApiError(503, 'FLOOR_RELEASE_UNAVAILABLE');

export type QuietOakFloorCommand =
  | {action: 'read'}
  | {action: 'check'; tag: string}
  | {action: 'install'; tag: string; expected: DefaultCatalogueActivation}
  | {action: 'restore'; expected: QuietOakFloorRestore};

type Request = {token: string | undefined; tenantId: string; csrf: string | undefined; signal?: AbortSignal};
type Owner = {authorize(client: PoolClient, session: Session): Promise<void>; assertWriterLive(): Promise<void>};

export function validateQuietOakFloorCommand(command: QuietOakFloorCommand) {
  if (('tag' in command && !QUIET_OAK_FLOOR_TAG.test(command.tag)) ||
      ('expected' in command && Object.values(command.expected).some(value => !digest.test(value)))) {
    throw new ApiError(400, 'INVALID_INPUT');
  }
}

export async function assertQuietOakFloorReady(client: PoolClient, managerVersion: string) {
  if (!QUIET_OAK_FLOOR_VERSION.test(managerVersion)) throw unavailable();
  const {rows: [relations]} = await client.query<{ledger: boolean; generations: boolean; active: boolean}>(`
    SELECT to_regclass('public.schema_migrations') IS NOT NULL AS ledger,
           to_regclass('public.workspace_quiet_oak_floor_releases') IS NOT NULL AS generations,
           to_regclass('public.workspace_quiet_oak_floor_active') IS NOT NULL AS active
  `);
  if (!relations?.ledger || !relations.generations || !relations.active) throw unavailable();
  const {rows} = await client.query<{sha256: string}>(
    'SELECT sha256 FROM public.schema_migrations WHERE name=$1 FOR SHARE', [migration],
  );
  if (rows.length !== 1 || rows[0]?.sha256 !== checksum) throw unavailable();
  await client.query('LOCK TABLE public.workspace_quiet_oak_floor_releases, public.workspace_quiet_oak_floor_active IN ACCESS SHARE MODE');
}

/** The existing authenticated write transaction owns the auth and maintenance
 * advisory locks through COMMIT. The Manager writer must stay live while it
 * drains admitted requests. Loss across COMMIT requires readback of both SHAs. */
export async function runQuietOakFloorOwner<T>(
  auth: Pick<Auth, 'requestForNativeWorkspaceMutation'>, request: Request, owner: Owner, mutates: boolean,
  work: (client: PoolClient, assertLive: () => Promise<void>) => Promise<T>,
) {
  let commitPending = false;
  let expiresAt = 0;
  try {
    request.signal?.throwIfAborted();
    const result = await auth.requestForNativeWorkspaceMutation(request.token, request.tenantId, request.csrf, async (client, session) => {
      expiresAt = Date.parse(session.expiresAt);
      const assertLive = async () => {
        request.signal?.throwIfAborted();
        await owner.authorize(client, session);
        request.signal?.throwIfAborted();
        if (!(Date.now() < expiresAt)) throw new ApiError(401, 'AUTH_REQUIRED');
      };
      await assertLive();
      const result = await work(client, assertLive);
      await assertLive();
      commitPending = mutates;
      return result;
    });
    await owner.assertWriterLive();
    request.signal?.throwIfAborted();
    if (!(Date.now() < expiresAt)) throw new ApiError(401, 'AUTH_REQUIRED');
    return result;
  } catch (error) {
    if (commitPending) throw new ApiError(409, 'FLOOR_RELEASE_OUTCOME_UNCONFIRMED');
    throw error;
  }
}
