import { afterEach, expect, it, vi } from 'vitest';
import { mkdtemp, mkdir, writeFile, rm, symlink, statfs, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { readiness } from './lifecycle.ts';
import { buildApp } from './app.ts';
import { fileURLToPath } from 'node:url';
vi.mock('node:fs/promises', async importOriginal => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return {...actual, statfs: vi.fn(actual.statfs)};
});
const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => rm(root, {recursive: true, force: true}))); });
async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'exhibitos-readiness-')); roots.push(root);
  const config = {migrationDirectory: join(root, 'migrations'), webRoot: join(root, 'web'), blobRoot: join(root, 'blobs')};
  await Promise.all(Object.values(config).map(path => mkdir(path)));
  await writeFile(join(config.migrationDirectory, '001.sql'), 'SELECT 1;');
  await writeFile(join(config.webRoot, 'index.html'), '<!doctype html>');
  const rows = [{name: '001.sql', sha256: createHash('sha256').update('SELECT 1;').digest('hex')}];
  const pool = {query: async () => ({rows})} as unknown as Pool;
  return {config, pool, rows};
}
it('reports component readiness only with matching migration bytes and existing runtime roots', async () => {
  const {config, pool} = await fixture();
  expect(await readiness(pool, config)).toEqual({schemaVersion: '1.0.0-draft.1', protocolVersion: '1', platformVersion: '0.1.0', ready: true,
    services: ['platform', 'api', 'database', 'web', 'storage'].map(name => ({name, status: 'ready'}))});
});
it('fails readiness for drifted or extra database migrations', async () => {
  const {config, pool, rows} = await fixture(); rows[0]!.sha256 = '0'.repeat(64);
  expect((await readiness(pool, config)).ready).toBe(false);
  rows.push({name: '002.sql', sha256: '0'.repeat(64)});
  expect((await readiness(pool, config)).services.find(service => service.name === 'database')?.status).toBe('unavailable');
});
it('checks an explicit selected supplemental migration without changing the default sequence',async()=>{
 const {config,pool,rows}=await fixture(),supplemental=join(config.migrationDirectory,'..','fresh-only');await mkdir(supplemental);await writeFile(join(supplemental,'026.sql'),'SELECT 2;');rows.push({name:'026.sql',sha256:createHash('sha256').update('SELECT 2;').digest('hex')});
 expect((await readiness(pool,config)).ready).toBe(false);expect((await readiness(pool,{...config,supplementalMigrationDirectory:supplemental})).ready).toBe(true);
 await writeFile(join(supplemental,'001.sql'),'SELECT 1;');expect((await readiness(pool,{...config,supplementalMigrationDirectory:supplemental})).ready).toBe(false);
});
it('does not expose errors, filesystem paths or secrets when the database is unavailable', async () => {
  const {config} = await fixture();
  const pool = {query: async () => { throw new Error('postgresql://secret@private-database'); }} as unknown as Pool;
  const result = await readiness(pool, config);
  expect(result.ready).toBe(false);
  expect(JSON.stringify(result)).not.toMatch(/secret|private-database|migrations|exhibitos-readiness/);
});
it('rejects a missing build and symlink storage roots', async () => {
  const {config, pool} = await fixture();
  await rm(join(config.webRoot, 'index.html'));
  await rm(config.blobRoot, {recursive: true}); await symlink(config.webRoot, config.blobRoot);
  const result = await readiness(pool, config);
  expect(result.services.filter(service => ['web', 'storage'].includes(service.name)).every(service => service.status === 'unavailable')).toBe(true);
});

it('rejects zero available local blocks and recovers without creating storage objects', async () => {
  const {config, pool} = await fixture();
  const capacity = await statfs(config.blobRoot, {bigint: true});
  vi.mocked(statfs).mockResolvedValueOnce({...capacity, bavail: 0n});
  const full = await readiness(pool, config);
  expect(full.ready).toBe(false);
  expect(full.services.find(service => service.name === 'storage')?.status).toBe('unavailable');
  expect(await readdir(config.blobRoot)).toEqual([]);
  const recovered = await readiness(pool, config);
  expect(recovered.ready).toBe(true);
  expect(recovered.services.find(service => service.name === 'storage')?.status).toBe('ready');
  expect(await readdir(config.blobRoot)).toEqual([]);
});

it('checks only the applied supplemental catalog while rejecting drift and unexpected database rows',async()=>{
 const {config,pool,rows}=await fixture(),supplemental=join(config.migrationDirectory,'..','selected');await mkdir(supplemental);
 const a='SELECT 26;',b='SELECT 27;',digest=(v:string)=>createHash('sha256').update(v).digest('hex');
 await writeFile(join(supplemental,'026.sql'),a);await writeFile(join(supplemental,'027.sql'),b);rows.push({name:'026.sql',sha256:digest(a)});
 const options={...config,supplementalMigrationDirectory:supplemental,supplementalMigrationNames:['026.sql']};
 expect((await readiness(pool,options)).ready).toBe(true);
 rows.push({name:'027.sql',sha256:digest(b)});expect((await readiness(pool,options)).ready).toBe(false);
 const both={...options,supplementalMigrationNames:['026.sql','027.sql']};expect((await readiness(pool,both)).ready).toBe(true);
 rows[2]!.sha256='0'.repeat(64);expect((await readiness(pool,both)).ready).toBe(false);rows.pop();expect((await readiness(pool,both)).ready).toBe(false);
 expect((await readiness(pool,{...options,supplementalMigrationNames:['026.sql','026.sql']})).ready).toBe(false);
});
it('requires the exact separate workspace import schema pair and full matching ledger',async()=>{
 const {config,pool,rows}=await fixture(),supplemental=join(config.migrationDirectory,'..','selected-v6'),imports=join(config.migrationDirectory,'..','imports-v6'),digest=(v:string)=>createHash('sha256').update(v).digest('hex');await mkdir(supplemental);await mkdir(imports);
 const a='SELECT 26;',b='SELECT 33;',c='SELECT 34;';await writeFile(join(supplemental,'026.sql'),a);await writeFile(join(imports,'033_workspace_material_import_provenance.sql'),b);await writeFile(join(imports,'034_workspace_material_terminal_proof.sql'),c);rows.push({name:'026.sql',sha256:digest(a)},{name:'033_workspace_material_import_provenance.sql',sha256:digest(b)},{name:'034_workspace_material_terminal_proof.sql',sha256:digest(c)});
 const options={...config,supplementalMigrationDirectory:supplemental,supplementalMigrationNames:['026.sql'],workspaceImportMigrationDirectory:imports};expect((await readiness(pool,options)).ready).toBe(true);await rm(join(imports,'034_workspace_material_terminal_proof.sql'));expect((await readiness(pool,options)).ready).toBe(false);await writeFile(join(imports,'034_workspace_material_terminal_proof.sql'),c);await writeFile(join(imports,'035_unexpected.sql'),'SELECT 35;');expect((await readiness(pool,options)).ready).toBe(false);
});
it('requires the exact separate workspace furnishing schema and matching ledger',async()=>{
 const {config,pool,rows}=await fixture(),furnishings=join(config.migrationDirectory,'..','furnishings'),name='036_workspace_furnishing.sql',sql='SELECT 36;';await mkdir(furnishings);await writeFile(join(furnishings,name),sql);rows.push({name,sha256:createHash('sha256').update(sql).digest('hex')});
 const options={...config,workspaceFurnishingMigrationDirectory:furnishings};expect((await readiness(pool,options)).ready).toBe(true);expect((await readiness(pool,config)).ready).toBe(false);await writeFile(join(furnishings,name),'changed');expect((await readiness(pool,options)).ready).toBe(false);await writeFile(join(furnishings,name),sql);await writeFile(join(furnishings,'037_unexpected.sql'),'SELECT 37;');expect((await readiness(pool,options)).ready).toBe(false);
});
it('requires the exact separate writer-generation schema and matching ledger',async()=>{
 const {config,pool,rows}=await fixture(),writers=join(config.migrationDirectory,'..','furnishing-writers'),name='037_workspace_furnishing_writer_generation.sql',sql='SELECT 37;';await mkdir(writers);await writeFile(join(writers,name),sql);rows.push({name,sha256:createHash('sha256').update(sql).digest('hex')});const options={...config,workspaceFurnishingWriterMigrationDirectory:writers};expect((await readiness(pool,options)).ready).toBe(true);expect((await readiness(pool,config)).ready).toBe(false);await writeFile(join(writers,name),'changed');expect((await readiness(pool,options)).ready).toBe(false);await writeFile(join(writers,name),sql);await writeFile(join(writers,'038_unexpected.sql'),'SELECT 38;');expect((await readiness(pool,options)).ready).toBe(false);
});

it('readiness includes the separately selected exact 038 furnishing publication migration',async()=>{
 const {config,pool,rows}=await fixture(),publication=join(config.migrationDirectory,'..','furnishing-publication'),name='038_workspace_furnishing_publication.sql',sql='SELECT 38;';await mkdir(publication);await writeFile(join(publication,name),sql);rows.push({name,sha256:createHash('sha256').update(sql).digest('hex')});const options={...config,workspaceFurnishingPublicationMigrationDirectory:publication};expect((await readiness(pool,options)).ready).toBe(true);expect((await readiness(pool,config)).ready).toBe(false);await writeFile(join(publication,name),'changed');expect((await readiness(pool,options)).ready).toBe(false);
});

it('requires the pinned 048 migration and matching ledger only when enabled', async () => {
  const {config, pool, rows} = await fixture();
  const name = '048_workspace_info_stand_preparation.sql';
  const migrations = join(config.migrationDirectory, '..', 'info-stand');
  const path = join(migrations, name);
  const sql = await readFile(new URL(`../../../database/native-workspace-info-stand-preparation/${name}`, import.meta.url));
  const options = {...config, infoStandPreparationMigrationDirectory: migrations};
  await mkdir(migrations);
  await writeFile(path, sql);
  expect((await readiness(pool, config)).ready).toBe(true);
  expect((await readiness(pool, options)).ready).toBe(false);
  rows.push({name, sha256: createHash('sha256').update(sql).digest('hex')});
  expect((await readiness(pool, options)).ready).toBe(true);
  expect((await readiness(pool, config)).ready).toBe(false);

  await writeFile(path, 'SELECT 48;');
  rows[1]!.sha256 = createHash('sha256').update('SELECT 48;').digest('hex');
  expect((await readiness(pool, options)).ready).toBe(false);
  await rm(path);
  expect((await readiness(pool, options)).ready).toBe(false);
});

it('includes only the explicitly selected exact050 migration in the current readiness catalog and rejects filename/hash drift',async()=>{
 const {config,pool,rows}=await fixture(),migrations=join(config.migrationDirectory,'..','furnishing-thumbnail');await mkdir(migrations);
 const name='050_workspace_furnishing_thumbnail.sql',sql=await readFile(new URL('../../../database/native-workspace-furnishing-thumbnail/'+name,import.meta.url));
 await writeFile(join(migrations,name),sql);rows.push({name,sha256:createHash('sha256').update(sql).digest('hex')});
 expect((await readiness(pool,config)).ready).toBe(false);const selected={...config,workspaceFurnishingThumbnailMigrationDirectory:migrations};expect((await readiness(pool,selected)).ready).toBe(true);
 rows[1]!.sha256='0'.repeat(64);expect((await readiness(pool,selected)).ready).toBe(false);rows[1]!.sha256=createHash('sha256').update(sql).digest('hex');
 await writeFile(join(migrations,'051_unselected.sql'),'SELECT 1;');expect((await readiness(pool,selected)).ready).toBe(false);await rm(join(migrations,'051_unselected.sql'));
 await writeFile(join(migrations,name),'changed');expect((await readiness(pool,selected)).ready).toBe(false);await rm(join(migrations,name));await symlink(new URL('../../../database/native-workspace-furnishing-thumbnail/'+name,import.meta.url),join(migrations,name));expect((await readiness(pool,selected)).ready).toBe(false);
});

it('includes only the explicitly selected exact049 migration in the current readiness catalog and rejects filename/hash drift',async()=>{
 const {config,pool,rows}=await fixture(),migrations=join(config.migrationDirectory,'..','gpu-model');await mkdir(migrations);
 const name='049_gpu_model_preparation.sql',sql=await readFile(new URL('../../../database/native-gpu-model-preparation/'+name,import.meta.url));
 await writeFile(join(migrations,name),sql);rows.push({name,sha256:createHash('sha256').update(sql).digest('hex')});
 expect((await readiness(pool,config)).ready).toBe(false);const selected={...config,gpuModelPreparationMigrationDirectory:migrations};expect((await readiness(pool,selected)).ready).toBe(true);
 rows[1]!.sha256='0'.repeat(64);expect((await readiness(pool,selected)).ready).toBe(false);rows[1]!.sha256=createHash('sha256').update(sql).digest('hex');
 await writeFile(join(migrations,'051_unselected.sql'),'SELECT 1;');expect((await readiness(pool,selected)).ready).toBe(false);await rm(join(migrations,'051_unselected.sql'));
 await writeFile(join(migrations,name),'changed');expect((await readiness(pool,selected)).ready).toBe(false);await rm(join(migrations,name));await symlink(new URL('../../../database/native-gpu-model-preparation/'+name,import.meta.url),join(migrations,name));expect((await readiness(pool,selected)).ready).toBe(false);
});

it('requires exact 054 and 055 files and matching selected ledger rows for bench readiness', async () => {
  const {config, pool, rows} = await fixture();
  const parent = join(config.migrationDirectory, '..', 'terminal');
  const bench = join(config.migrationDirectory, '..', 'bench');
  await Promise.all([mkdir(parent), mkdir(bench)]);
  for (const [folder, directoryName, filename] of [
    [parent, 'native-hayes-preopen-terminal', '054_hayes_preopen_terminal.sql'],
    [bench, 'native-workspace-bench-after-terminal', '055_workspace_bench_after_terminal.sql'],
  ]) {
    const sql = await readFile(new URL(`../../../database/${directoryName}/${filename}`, import.meta.url));
    await writeFile(join(folder!, filename!), sql);
    rows.push({name: filename!, sha256: createHash('sha256').update(sql).digest('hex')});
  }
  const selected = {...config, hayesPreopenTerminalMigrationDirectory: parent, benchAfterTerminalMigrationDirectory: bench};
  expect((await readiness(pool, {...selected, hayesPreopenTerminalMigrationDirectory: undefined})).ready).toBe(false);
  expect((await readiness(pool, {...selected, benchAfterTerminalMigrationDirectory: undefined})).ready).toBe(false);
  expect((await readiness(pool, selected)).ready).toBe(true);
  await writeFile(join(bench, 'untracked.txt'), '');
  expect((await readiness(pool, selected)).ready).toBe(false);
  await rm(join(bench, 'untracked.txt'));
  await writeFile(join(bench, '055_workspace_bench_after_terminal.sql'), 'SELECT 1;');
  rows[2]!.sha256 = createHash('sha256').update('SELECT 1;').digest('hex');
  expect((await readiness(pool, selected)).ready).toBe(false);
});

it('requires the selected exact 052 bench migration and matching ledger', async () => {
  const {config, pool, rows} = await fixture();
  const name = '052_workspace_bench_basecolor_preparation.sql';
  const migrations = join(config.migrationDirectory, '..', 'bench-basecolor');
  const path = join(migrations, name);
  const source = new URL('../../../database/native-workspace-bench-basecolor-preparation/' + name, import.meta.url);
  const sql = await readFile(source);
  const hash = (body: Buffer | string) => createHash('sha256').update(body).digest('hex');
  const row = {name, sha256: hash(sql)};
  const selected = {...config, benchBaseColorMigrationDirectory: migrations};
  await mkdir(migrations);
  await writeFile(path, sql);
  expect((await readiness(pool, config)).ready).toBe(true);
  expect((await readiness(pool, selected)).ready).toBe(false);

  rows.push(row);
  expect((await readiness(pool, selected)).ready).toBe(true);
  expect((await readiness(pool, config)).ready).toBe(false);
  rows[1] = {...row, sha256: '0'.repeat(64)};
  expect((await readiness(pool, selected)).ready).toBe(false);
  rows[1] = row;

  const extra = join(migrations, '053_unexpected.sql');
  await writeFile(extra, 'SELECT 53;');
  expect((await readiness(pool, selected)).ready).toBe(false);
  await rm(extra);
  await writeFile(path, 'SELECT 52;');
  rows[1] = {...row, sha256: hash('SELECT 52;')};
  expect((await readiness(pool, selected)).ready).toBe(false);
  await rm(path);
  rows[1] = row;
  expect((await readiness(pool, selected)).ready).toBe(false);
  await symlink(source, path);
  expect((await readiness(pool, selected)).ready).toBe(false);
});

it('reports the selected Quiet Oak ledger ready only with the exact 057 parent and 058 row', async () => {
  const {config, pool, rows} = await fixture();
  const catalogue = join(config.migrationDirectory, '..', 'default-catalogue');
  const floor = join(config.migrationDirectory, '..', 'quiet-oak-floor');
  await Promise.all([mkdir(catalogue), mkdir(floor)]);
  const catalogueName = '057_default_catalogue.sql', floorName = '058_quiet_oak_floor.sql';
  const catalogueSql = await readFile(new URL('../../../database/native-default-catalogue/' + catalogueName, import.meta.url));
  const floorSql = await readFile(new URL('../../../database/native-quiet-oak-floor/' + floorName, import.meta.url));
  const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
  await writeFile(join(catalogue, catalogueName), catalogueSql);
  await writeFile(join(floor, floorName), floorSql);
  const parent = {...config, defaultCatalogueMigrationDirectory: catalogue};
  const selected = {...parent, quietOakFloorMigrationDirectory: floor};
  rows.push({name: catalogueName, sha256: hash(catalogueSql)});

  expect((await readiness(pool, parent)).ready).toBe(true);
  expect((await readiness(pool, selected)).ready).toBe(false);
  const floorRow = {name: floorName, sha256: hash(floorSql)};
  rows.push(floorRow);
  expect((await readiness(pool, parent)).ready).toBe(false);
  expect((await readiness(pool, selected)).ready).toBe(true);

  rows.splice(1, 1);
  expect((await readiness(pool, {...config, quietOakFloorMigrationDirectory: floor})).ready).toBe(false);
  rows.splice(1, 0, {name: catalogueName, sha256: hash(catalogueSql)});
  rows[2] = {...floorRow, sha256: '0'.repeat(64)};
  expect((await readiness(pool, selected)).ready).toBe(false);
  await writeFile(join(floor, floorName), 'SELECT 58;');
  rows[2] = {...floorRow, sha256: hash('SELECT 58;')};
  expect((await readiness(pool, selected)).ready).toBe(false);
  await writeFile(join(floor, floorName), floorSql);
  rows[2] = floorRow;
  await writeFile(join(floor, 'unexpected.txt'), '');
  expect((await readiness(pool, selected)).ready).toBe(false);
});


it('answers the ordinary HTTP readiness probe for exact 48 and selected 49 row ledgers', async () => {
  const {config, pool, rows} = await fixture();
  const database = fileURLToPath(new URL('../../../database/', import.meta.url));
  const parent = {...config,
    migrationDirectory: join(database, 'migrations'),
    supplementalMigrationDirectory: join(database, 'native-oex-normal'),
    workspaceImportMigrationDirectory: join(database, 'native-oex-workspace-import'),
    workspaceWallImportMigrationDirectory: join(database, 'native-oex-workspace-import-wall'),
    workspaceFurnishingMigrationDirectory: join(database, 'native-workspace-furnishing'),
    workspaceFurnishingWriterMigrationDirectory: join(database, 'native-workspace-furnishing-writer'),
    workspaceFurnishingPublicationMigrationDirectory: join(database, 'native-workspace-furnishing-publication'),
    workspaceMaterialPublicationMigrationDirectory: join(database, 'native-workspace-material-publication'),
    workspaceMaterialMultimapMigrationDirectory: join(database, 'native-workspace-material-multimap'),
    workspaceFramePreparationMigrationDirectory: join(database, 'native-workspace-frame-preparation'),
    hayesOriginalMigrationDirectory: join(database, 'native-hayes-original'),
    hayesDispositionMigrationDirectory: join(database, 'native-hayes-disposition'),
    hayesReleaseMigrationDirectory: join(database, 'native-hayes-release'),
    modelPreparationMigrationDirectory: join(database, 'native-model-preparation'),
    workspaceFurnishingThumbnailMigrationDirectory: join(database, 'native-workspace-furnishing-thumbnail'),
    currentImageThumbnailMigrationDirectory: join(database, 'native-current-image-thumbnail'),
    defaultCatalogueMigrationDirectory: join(database, 'native-default-catalogue'),
  };
  const floor = join(database, 'native-quiet-oak-floor');
  const hash = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
  rows.length = 0;
  for (const [key, directory] of Object.entries(parent)) {
    if (!/migrationdirectory$/i.test(key)) continue;
    for (const name of await readdir(directory)) {
      if (/^\d+.*\.sql$/.test(name)) rows.push({name, sha256: hash(await readFile(join(directory, name)))});
    }
  }
  rows.sort((a, b) => a.name.localeCompare(b.name));
  expect(rows).toHaveLength(48);
  expect(hash(JSON.stringify(rows))).toBe('c804f9d5a158ad701fe35d43d390bdc81edc5302abf6a390df93f9e43b23e135');
  const auth = {mode: 'local' as const, origin: 'http://127.0.0.1:13200', bindHost: '127.0.0.1'};
  const stock = buildApp({pool, auth, lifecycle: parent});
  const successor = buildApp({pool, auth, lifecycle: {...parent, quietOakFloorMigrationDirectory: floor}});
  const probe = (app: typeof stock) => app.inject({method: 'GET', url: '/api/v1/readiness'});
  try {
    expect((await probe(stock)).statusCode).toBe(200);
    expect((await probe(successor)).statusCode).toBe(503);
    const name = '058_quiet_oak_floor.sql';
    rows.push({name, sha256: hash(await readFile(join(floor, name)))});
    expect(hash(JSON.stringify(rows))).toBe('e703083f7efcf84c996acc8c6d79a21e3bae2a8bb8d84fe1a70ba028b488d46e');
    const former = await probe(stock);
    expect(former.statusCode).toBe(503);
    expect(former.json().services).toContainEqual({name: 'database', status: 'unavailable'});
    const corrected = await probe(successor);
    expect(corrected.statusCode).toBe(200);
    expect(corrected.headers['cache-control']).toBe('no-store');
    expect(corrected.json()).toMatchObject({protocolVersion: '1', platformVersion: '0.1.0', ready: true});
  } finally {
    await Promise.all([stock.close(), successor.close()]);
  }
});
