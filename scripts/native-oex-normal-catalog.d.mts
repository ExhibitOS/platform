// SPDX-License-Identifier: AGPL-3.0-or-later
import type {PoolClient} from 'pg';

export function assertExactBenchBaseColorCatalog(client: PoolClient): Promise<void>;

export const BENCH_BASECOLOR_MIGRATION: '052_workspace_bench_basecolor_preparation.sql';
export const BENCH_BASECOLOR_SHA256: string;

export const CURRENT_WORKSPACE_RAIL_MIGRATION:string;
export const CURRENT_WORKSPACE_RAIL_SHA256:string;
export const CURRENT_WORKSPACE_RAIL_PARENT_SHA256:string;
export const HAYES_PREOPEN_TERMINAL_MIGRATION:string;
export const HAYES_PREOPEN_TERMINAL_SHA256:string;
export function assertExactCurrentWorkspaceRailCatalog(client:Pick<PoolClient,'query'>):Promise<void>;

export const BENCH_AFTER_TERMINAL_MIGRATION:string;
export const BENCH_AFTER_TERMINAL_SHA256:string;
export function assertExactBenchAfterTerminalCatalog(client:Pick<PoolClient,'query'>):Promise<void>;
export const QUIET_OAK_FLOOR_MIGRATION: string;
export const QUIET_OAK_FLOOR_MIGRATION_SHA256: string;
export function verifyQuietOakFloorMigration(directory: string): Promise<string>;
