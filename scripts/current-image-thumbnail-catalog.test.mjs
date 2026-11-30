// SPDX-License-Identifier: AGPL-3.0-or-later
import test from 'node:test';import assert from 'node:assert/strict';
import {readFile,readdir,mkdtemp,rm,writeFile} from 'node:fs/promises';import {constants,openSync,closeSync,fstatSync,realpathSync} from 'node:fs';
import {join} from 'node:path';import {tmpdir} from 'node:os';import {fileURLToPath} from 'node:url';import {createHash} from 'node:crypto';
import {recognizeNormalOexCatalog,assertExactCombinedThumbnailCatalog,assertExactCurrentImageThumbnailCatalog,CURRENT_IMAGE_THUMBNAIL_MIGRATION as migration,CURRENT_IMAGE_THUMBNAIL_SHA256 as digest} from './native-oex-normal-catalog.mjs';
import {assertFurnishingBeforeCommit,upgradeCombinedThumbnailCatalog,upgradeCurrentImageThumbnailCatalog,prepareWorkspaceFurnishingCatalog} from './native-workspace-furnishing-bootstrap.mjs';
import {acceptFurnishingWriterLease,acceptFurnishingOrdinaryAdmission} from './native-workspace-furnishing-admission.mjs';
import {encodeFurnishingLeaseFrame} from './native-workspace-furnishing-lease.mjs';import {encodeFurnishingOrdinaryAssertion} from './native-workspace-furnishing-ordinary-assertion.mjs';
import {QUIET_OAK_FLOOR_MARKER,QUIET_OAK_FLOOR_DIRECTORY,QUIET_OAK_FLOOR_MIGRATION,QUIET_OAK_FLOOR_MIGRATION_SHA256,
 quietOakFloorCapability,readQuietOakFloorCapability} from './native-oex-normal-catalog.mjs';
import {nativePackageExcludedFiles,packageNativeRuntime} from './package-native-runtime.mjs';
const db=fileURLToPath(new URL('../database/',import.meta.url)),base=join(db,'migrations'),normal=join(db,'native-oex-normal');
const options={workspaceImportDirectory:join(db,'native-oex-workspace-import'),workspaceWallImportDirectory:join(db,'native-oex-workspace-import-wall'),workspaceFurnishingDirectory:join(db,'native-workspace-furnishing'),workspaceFurnishingWriterDirectory:join(db,'native-workspace-furnishing-writer'),workspaceFurnishingPublicationDirectory:join(db,'native-workspace-furnishing-publication'),workspaceMaterialPublicationDirectory:join(db,'native-workspace-material-publication'),workspaceMaterialMultimapDirectory:join(db,'native-workspace-material-multimap'),workspaceFramePreparationDirectory:join(db,'native-workspace-frame-preparation'),hayesOriginalDirectory:join(db,'native-hayes-original'),hayesDispositionDirectory:join(db,'native-hayes-disposition'),hayesReleaseDirectory:join(db,'native-hayes-release'),modelPreparationDirectory:join(db,'native-model-preparation'),currentImageThumbnailDirectory:join(db,'native-current-image-thumbnail')};
async function ledger(selected=options){const rows=[];for(const directory of[base,normal,...Object.values(selected)])for(const name of(await readdir(directory)).filter(n=>/^\d+.*\.sql$/.test(n)).sort())rows.push({name,sha256:createHash('sha256').update(await readFile(join(directory,name))).digest('hex')});return rows.sort((a,b)=>a.name<b.name?-1:1);}
test('recognizes only exact parent45 plus051 with explicit thumbnail directory and no optional branch mixing',async()=>{
 const rows=await ledger();assert.equal(rows.length,46);const pool={query:async()=>({rows})};assert.equal(await recognizeNormalOexCatalog(pool,base,normal,options),normal);await assertExactCurrentImageThumbnailCatalog(pool);
 for(const edit of[r=>r.pop(),r=>r[45].sha256='0'.repeat(64),r=>r.push({name:'049_unknown.sql',sha256:'0'.repeat(64)}),r=>r[45].name='048_workspace_info_stand_preparation.sql']){const changed=structuredClone(rows);edit(changed);await assert.rejects(assertExactCurrentImageThumbnailCatalog({query:async()=>({rows:changed})}),/NATIVE_OEX_CATALOG/);}
 const absent={...options};delete absent.currentImageThumbnailDirectory;await assert.rejects(recognizeNormalOexCatalog(pool,base,normal,absent),/NATIVE_OEX_CATALOG/);
 for(const key of['infoStandPreparationDirectory','largeModelDirectory','freshImageDirectory'])await assert.rejects(recognizeNormalOexCatalog(pool,base,normal,{...options,[key]:'/unused'}),/NATIVE_OEX_CATALOG/);
});
const id=n=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`,secret=Buffer.alloc(32,7);
async function admission(mode){
 const root=realpathSync(await mkdtemp(join(tmpdir(),'thumbnail-catalog-'))),lock=join(root,'native-workspace-furnishing-writers.lock'),extra=[];let fd=openSync(lock,constants.O_CREAT|constants.O_EXCL|constants.O_RDWR,0o600);while(fd<10){extra.push(fd);fd=openSync(lock,constants.O_RDWR);}const rootFd=openSync(root,constants.O_RDONLY|constants.O_DIRECTORY),r=fstatSync(rootFd,{bigint:true}),w=fstatSync(fd,{bigint:true});closeSync(rootFd);
 const scope={workspaceId:id(1),tenantId:id(2),principalId:id(3),runtimeGeneration:id(4),mode},fields={...scope,payloadManifestSHA256:'a'.repeat(64),rootDevice:String(r.dev),rootInode:String(r.ino),lockDevice:String(w.dev),lockInode:String(w.ino)};
 const channel={isOpen:()=>true,receive:async()=>encodeFurnishingLeaseFrame('furnishing-writer-lease',fields,secret),send:async()=>{},close:async()=>{}},writer=await acceptFurnishingWriterLease({channel,secret,scope,payload:{digest:fields.payloadManifestSHA256,verify:async()=>{}},writerFd:String(fd),ownerFd:'1023',blobRoot:join(root,'blobs'),configRoot:join(root,'config')});
 channel.receive=async()=>encodeFurnishingOrdinaryAssertion('furnishing-ordinary-admission',{runtimeGeneration:scope.runtimeGeneration,leaseTranscriptSHA256:writer.leaseTranscriptSHA256,admissionKind:mode==='workspace-furnishing-051-to-050-051-upgrade-v1'?'catalog-upgrade-051-to-050-051':mode==='workspace-furnishing-045-to-051-upgrade-v1'?'catalog-upgrade-045-to-051':mode==='workspace-furnishing-036-initialize-v1'?'fresh-empty':'clean-reopen',activeBindingSHA256:'b'.repeat(64)},secret);
 const ordinaryAdmission=await acceptFurnishingOrdinaryAdmission({writer,channel,secret});return {root,writer,channel,ordinaryAdmission,cleanup:async()=>{closeSync(fd);for(const n of extra)closeSync(n);await rm(root,{recursive:true,force:true});}};
}
const bootstrapOptions={base,normal,imports:options.workspaceImportDirectory,wall:options.workspaceWallImportDirectory,furnishing:options.workspaceFurnishingDirectory,writerDirectory:options.workspaceFurnishingWriterDirectory,publicationDirectory:options.workspaceFurnishingPublicationDirectory,materialPublicationDirectory:options.workspaceMaterialPublicationDirectory,materialMultimapDirectory:options.workspaceMaterialMultimapDirectory,framePreparationDirectory:options.workspaceFramePreparationDirectory,hayesOriginalDirectory:options.hayesOriginalDirectory,hayesDispositionDirectory:options.hayesDispositionDirectory,hayesReleaseDirectory:options.hayesReleaseDirectory,modelPreparationDirectory:options.modelPreparationDirectory,currentImageThumbnailDirectory:options.currentImageThumbnailDirectory};
test('reopens only already exact46; parent45 refuses without applying051 or any owner write',async()=>{
 const f=await admission('workspace-furnishing-036-reopen-v1');try{for(const count of[45,46]){const rows=(await ledger()).slice(0,count),calls=[],client={query:async sql=>{calls.push(sql);return {rows:sql.startsWith('SELECT EXISTS')?[{occupied:true}]:sql.startsWith('SELECT to_regclass')?[{name:'schema_migrations'}]:rows};}};
 const run=()=>prepareWorkspaceFurnishingCatalog(client,{...bootstrapOptions,mode:'workspace-furnishing-036-reopen-v1',...f});if(count===45)await assert.rejects(run(),/NATIVE_OEX_CATALOG/);else assert.deepEqual(await run(),{requireExisting:true});assert.equal(calls.some(sql=>/^(CREATE|INSERT|UPDATE|DELETE)/.test(sql)),false);
 }}finally{await f.cleanup();}
});
test('only authenticated explicit fresh-empty initialization includes051 in the migration sequence',async()=>{
 const f=await admission('workspace-furnishing-036-initialize-v1');try{const expected=await ledger(),rows=[],calls=[],client={query:async(sql,args)=>{calls.push(sql);if(sql.startsWith('SELECT EXISTS'))return {rows:[{occupied:false}]};if(sql.startsWith('SELECT name,sha256 FROM schema_migrations'))return {rows};if(sql.startsWith('SELECT name,sha256 FROM public.schema_migrations'))return {rows};if(sql.startsWith('INSERT INTO schema_migrations')){rows.push({name:args[0],sha256:args[1]});rows.sort((a,b)=>a.name<b.name?-1:1);}return {rows:[]};}};
 await prepareWorkspaceFurnishingCatalog(client,{...bootstrapOptions,mode:'workspace-furnishing-036-initialize-v1',...f});assert.deepEqual(rows,expected);assert.equal(rows.at(-1).name,migration);assert.equal(rows.at(-1).sha256,digest);assert.equal(calls.filter(sql=>sql.includes('ADD CONSTRAINT import_current_image_thumbnail_shape')).length,1);
 }finally{await f.cleanup();}
});

const upgradeMode='workspace-furnishing-045-to-051-upgrade-v1';
function upgradeClient(initial,change){const rows=structuredClone(initial),calls=[];return {rows,calls,query:async(sql,args)=>{calls.push(sql);if(sql.startsWith('SELECT name,sha256 FROM public.schema_migrations'))return {rows};if(sql.startsWith('SELECT 1 FROM local_workspaces'))return {rowCount:change==='foreign-owner'?0:1,rows:[]};if(sql.startsWith('SELECT EXISTS (SELECT 1 FROM workspace_furnishing_intakes'))return {rows:[{pending:change==='pending'}]};if(sql.startsWith('INSERT INTO schema_migrations')){rows.push({name:args[0],sha256:args[1]});rows.sort((a,b)=>a.name<b.name?-1:1);}return {rows:[]};}};}
test('sealed upgrade applies only051, retries exact46 withoutDDL, and preserves owner/provenance/session data',async()=>{
 const f=await admission(upgradeMode);try{for(const count of[45,46]){const c=upgradeClient((await ledger()).slice(0,count));const result=await upgradeCurrentImageThumbnailCatalog(c,{mode:upgradeMode,ownerUid:process.getuid(),writer:f.writer,ordinaryAdmission:f.ordinaryAdmission,channel:f.channel,isStopped:()=>false,catalog:{base,normal,...options}});assert.equal(result.state,count===45?'applied':'already-applied');assert.equal(c.rows.length,46);assert.equal(c.rows.at(-1).name,migration);const writes=c.calls.filter(sql=>!/^(SELECT|SET)/.test(sql));assert.equal(writes.length,count===45?2:0);assert(writes.every(sql=>sql.startsWith('-- SPDX')&&sql.includes('ADD CONSTRAINT import_current_image_thumbnail_shape')||sql.startsWith('INSERT INTO schema_migrations')));assert(!c.calls.some(sql=>/^(INSERT|UPDATE|DELETE).*(local_workspaces|auth_sessions|native_oex_exhibition_provenance)/.test(sql)));assert.deepEqual(c.calls.filter(sql=>sql.startsWith('SELECT pg_advisory_xact_lock')),['SELECT pg_advisory_xact_lock(82003)','SELECT pg_advisory_xact_lock(82002)','SELECT pg_advisory_xact_lock(82001)']);}}finally{await f.cleanup();}
});
test('sealed upgrade refuses stale/unknown/mixed owner or claims beforeDDL and ordinary admission cannot invoke it',async()=>{
 const f=await admission(upgradeMode),ordinary=await admission('workspace-furnishing-036-reopen-v1');try{for(const kind of['short','hash','048','foreign-owner','pending','ordinary','stopped']){const initial=(await ledger()).slice(0,45);if(kind==='short')initial.pop();if(kind==='hash')initial[44].sha256='0'.repeat(64);if(kind==='048')initial.push({name:'048_workspace_info_stand_preparation.sql',sha256:'5f41eba8cff108ee545e7454ca5ef3757087335c7650c95660ef1022d6698ca6'});const c=upgradeClient(initial,kind),auth=kind==='ordinary'?ordinary:f;await assert.rejects(upgradeCurrentImageThumbnailCatalog(c,{mode:upgradeMode,ownerUid:process.getuid(),writer:auth.writer,ordinaryAdmission:auth.ordinaryAdmission,channel:auth.channel,isStopped:()=>kind==='stopped',catalog:{base,normal,...options}}));assert.equal(c.calls.some(sql=>sql.startsWith('-- SPDX')||/^(CREATE|INSERT|UPDATE|DELETE)/.test(sql)),false);}}finally{await f.cleanup();await ordinary.cleanup();}
});

test('final commit fence accepts exact051 on init/reopen and rejects parent45 or mixed capability',async()=>{
 const rows=await ledger();
 for(const mode of ['workspace-furnishing-036-initialize-v1','workspace-furnishing-036-reopen-v1']){
  const f=await admission(mode);try{
   const run=(catalog,extra={})=>assertFurnishingBeforeCommit({query:async()=>({rows:catalog})},{mode,...f,isStopped:()=>false,modelPreparation:true,currentImageThumbnail:true,...extra});
   await run(rows);
   await assert.rejects(run(rows.slice(0,45)),/NATIVE_OEX_CATALOG/);
   await assert.rejects(run(rows,{workspaceFurnishingThumbnail:true}),/NATIVE_OEX_CATALOG/);
   for(const change of [{modelPreparation:false},{gpuModelPreparation:true},{infoStandPreparation:true},{freshImage:true},{largeModel:true},{currentImageThumbnail:'true'}])await assert.rejects(run(rows,change),/FURNISHING_ADMISSION_INVALID/);
  }finally{await f.cleanup();}
 }
});

const combinedOptions={...options,workspaceFurnishingThumbnailDirectory:join(db,'native-workspace-furnishing-thumbnail')};
const combinedMode='workspace-furnishing-051-to-050-051-upgrade-v1';
test('admits only the exact050+051 pair and preserves old single-supplement assertions',async()=>{
 const rows=await ledger(combinedOptions),pool={query:async()=>({rows})};assert.equal(rows.length,47);
 assert.equal(await recognizeNormalOexCatalog(pool,base,normal,combinedOptions),normal);await assertExactCombinedThumbnailCatalog(pool);
 await assert.rejects(assertExactCurrentImageThumbnailCatalog(pool),/NATIVE_OEX_CATALOG/);
 for(const edit of [r=>r.pop(),r=>r[45].sha256='0'.repeat(64),r=>r[46].sha256='0'.repeat(64),r=>r[45].name='048_unknown.sql',r=>r.push({name:'052_unallocated.sql',sha256:'0'.repeat(64)})]){const altered=structuredClone(rows);edit(altered);await assert.rejects(assertExactCombinedThumbnailCatalog({query:async()=>({rows:altered})}),/NATIVE_OEX_CATALOG/);}
 await assert.rejects(recognizeNormalOexCatalog(pool,base,normal,options),/NATIVE_OEX_CATALOG/);
});
test('sealed051 to combined upgrade adds only050 and rechecks exact47 withoutDDL',async()=>{
 const f=await admission(combinedMode);try{for(const initial of [await ledger(),await ledger(combinedOptions)]){
  const c=upgradeClient(initial),before=structuredClone(initial),result=await upgradeCombinedThumbnailCatalog(c,{mode:combinedMode,ownerUid:process.getuid(),writer:f.writer,ordinaryAdmission:f.ordinaryAdmission,channel:f.channel,isStopped:()=>false,catalog:{base,normal,...combinedOptions}});
  assert.equal(result.state,initial.length===46?'applied':'already-applied');assert.deepEqual(c.rows,await ledger(combinedOptions));
  assert.deepEqual(c.rows.filter(row=>row.name!=='050_workspace_furnishing_thumbnail.sql'),before.filter(row=>row.name!=='050_workspace_furnishing_thumbnail.sql'));
  const writes=c.calls.filter(sql=>!/^(SELECT|SET)/.test(sql));assert.equal(writes.length,initial.length===46?2:0);
  assert(!writes.some(sql=>sql.includes('ADD CONSTRAINT import_current_image_thumbnail_shape')));assert(writes.every(sql=>sql.includes('CREATE TABLE workspace_furnishing_thumbnail_candidates')||sql.startsWith('INSERT INTO schema_migrations')));
 }}finally{await f.cleanup();}
});
test('combined upgrade rejects parent45, old050, altered051, foreignowner, pendingwork and ordinary mode beforeDDL',async()=>{
 const f=await admission(combinedMode),ordinary=await admission('workspace-furnishing-036-reopen-v1');try{
 for(const kind of ['parent45','old050','hash','foreign-owner','pending','ordinary','stopped']){
  const initial=await ledger();if(kind==='parent45')initial.pop();if(kind==='old050')initial[45]=(await ledger(combinedOptions))[45];if(kind==='hash')initial[45].sha256='0'.repeat(64);
  const c=upgradeClient(initial,kind),auth=kind==='ordinary'?ordinary:f;
  await assert.rejects(upgradeCombinedThumbnailCatalog(c,{mode:combinedMode,ownerUid:process.getuid(),writer:auth.writer,ordinaryAdmission:auth.ordinaryAdmission,channel:auth.channel,isStopped:()=>kind==='stopped',catalog:{base,normal,...combinedOptions}}));
  assert(!c.calls.some(sql=>sql.startsWith('-- SPDX')||/^(CREATE|INSERT|UPDATE|DELETE)/.test(sql)));
 }}finally{await f.cleanup();await ordinary.cleanup();}
});
test('combined ordinary final fence requires exact47; single051 payload cannot reopen combined ledger',async()=>{
 const f=await admission('workspace-furnishing-036-reopen-v1');try{
  const run=(rows,extra={})=>assertFurnishingBeforeCommit({query:async()=>({rows})},{mode:'workspace-furnishing-036-reopen-v1',...f,isStopped:()=>false,modelPreparation:true,currentImageThumbnail:true,workspaceFurnishingThumbnail:true,...extra});
  await run(await ledger(combinedOptions));await assert.rejects(run(await ledger()),/NATIVE_OEX_CATALOG/);
  await assert.rejects(run(await ledger(combinedOptions),{workspaceFurnishingThumbnail:false}),/NATIVE_OEX_CATALOG/);
 }finally{await f.cleanup();}
});

test('ordinary combined reopen requires exact47 and never applies050 or051',async()=>{
 const f=await admission('workspace-furnishing-036-reopen-v1');try{for(const combined of [false,true]){
  const rows=await ledger(combined?combinedOptions:options),calls=[],client={query:async sql=>{calls.push(sql);return {rows:sql.startsWith('SELECT EXISTS')?[{occupied:true}]:sql.startsWith('SELECT to_regclass')?[{name:'schema_migrations'}]:rows};}};
  const run=()=>prepareWorkspaceFurnishingCatalog(client,{...bootstrapOptions,workspaceFurnishingThumbnailDirectory:combinedOptions.workspaceFurnishingThumbnailDirectory,mode:'workspace-furnishing-036-reopen-v1',...f});
  if(combined)assert.deepEqual(await run(),{requireExisting:true});else await assert.rejects(run(),/NATIVE_OEX_CATALOG/);
  assert(!calls.some(sql=>/^(CREATE|INSERT|UPDATE|DELETE)/.test(sql)));
 }}finally{await f.cleanup();}
});

const floorCatalogueOptions = {...combinedOptions, defaultCatalogueDirectory: join(db,'native-default-catalogue'),
 quietOakFloorDirectory: join(db, 'native-quiet-oak-floor')};
const floorBootstrapOptions = {...bootstrapOptions, workspaceFurnishingThumbnailDirectory: combinedOptions.workspaceFurnishingThumbnailDirectory,
 defaultCatalogueDirectory: floorCatalogueOptions.defaultCatalogueDirectory, quietOakFloorDirectory: floorCatalogueOptions.quietOakFloorDirectory};

test('058 marker admits only a canonical Manager version and the exact isolated migration', async () => {
 const root = await mkdtemp(join(tmpdir(), 'native-floor-capability-'));
 try {
  const path = join(root, QUIET_OAK_FLOOR_MARKER);
  assert.equal(await readQuietOakFloorCapability(path), undefined);
  const bytes = quietOakFloorCapability('1.2.3');
  assert.throws(() => quietOakFloorCapability('1.2.3-dev'), /NATIVE_OEX_CATALOG/);
  await writeFile(path, bytes);
  const marker = await readQuietOakFloorCapability(path);
  assert.equal(marker.managerVersion, '1.2.3');
  assert.equal(marker.sha256, createHash('sha256').update(bytes).digest('hex'));
  assert.equal(marker.migration.sha256, QUIET_OAK_FLOOR_MIGRATION_SHA256);
  assert(nativePackageExcludedFiles(false, true).has(QUIET_OAK_FLOOR_DIRECTORY+'/'+QUIET_OAK_FLOOR_MIGRATION));
  await assert.rejects(packageNativeRuntime('/unused', {quietOakFloorManagerVersion:'1.2.3'}), /NATIVE_PACKAGE_INPUT_INVALID/);
  await writeFile(path, bytes.replace('"rows":49', '"rows":48'));
  await assert.rejects(readQuietOakFloorCapability(path), /NATIVE_OEX_CATALOG/);
 } finally {await rm(root,{recursive:true,force:true});}
});

test('058 clean reopen requires the exact 49-row successor and leaves the 057 predecessor unchanged', async () => {
 const exact = await ledger(floorCatalogueOptions);
 assert.equal(exact.length, 49);
 assert.equal(exact.at(-1).name, QUIET_OAK_FLOOR_MIGRATION);
 const parent = exact.slice(0, -1);
 const {quietOakFloorDirectory: removedDirectory, ...parentOptions} = floorCatalogueOptions;
 assert(removedDirectory);
 const dbReader = rows => ({query: async () => ({rows})});
 assert.equal(await recognizeNormalOexCatalog(dbReader(parent),base,normal,parentOptions), normal);
 await assert.rejects(recognizeNormalOexCatalog(dbReader(exact),base,normal,parentOptions), /NATIVE_OEX_CATALOG/);
 await assert.rejects(recognizeNormalOexCatalog(dbReader(parent),base,normal,floorCatalogueOptions), /NATIVE_OEX_CATALOG/);
 const altered = structuredClone(exact);
 altered[47].sha256 = '0'.repeat(64);
 await assert.rejects(recognizeNormalOexCatalog(dbReader(altered),base,normal,floorCatalogueOptions), /NATIVE_OEX_CATALOG/);

 const mode = 'workspace-furnishing-036-reopen-v1';
 const f = await admission(mode);
 try {
  for (const rows of [parent, exact]) {
   const calls = [];
   const client = {query: async sql => {
    calls.push(sql);
    if(sql.startsWith('SELECT EXISTS'))return {rows:[{occupied:true}]};
    if(sql.startsWith('SELECT to_regclass'))return {rows:[{name:'schema_migrations'}]};
    return {rows};
   }};
   const prepare = () => prepareWorkspaceFurnishingCatalog(client,{...floorBootstrapOptions,mode,...f});
   if(rows===exact){
    assert.deepEqual(await prepare(), {requireExisting:true});
    await assertFurnishingBeforeCommit(client,{...f,mode,isStopped:()=>false,modelPreparation:true,
     workspaceFurnishingThumbnail:true,currentImageThumbnail:true,defaultCatalogue:true,quietOakFloor:true});
   }else await assert.rejects(prepare(), /NATIVE_OEX_CATALOG/);
   assert(calls.every(sql => sql.startsWith('SELECT')));
  }
 } finally {await f.cleanup();}
});

test('058 first admission appends only its migration to the authenticated fresh ordinary catalog', async () => {
 const mode = 'workspace-furnishing-036-initialize-v1', f = await admission(mode);
 try {
  const expected = await ledger(floorCatalogueOptions), rows = [], ddl = [];
  const client = {query: async (sql, args) => {
   if(sql.startsWith('SELECT EXISTS'))return {rows:[{occupied:false}]};
   if(sql.startsWith('SELECT name,sha256 FROM '))return {rows};
   if(sql.startsWith('INSERT INTO schema_migrations')){
    rows.push({name:args[0],sha256:args[1]});
    rows.sort((a,b)=>a.name<b.name?-1:1);
   }
   if(sql.includes('CREATE TABLE workspace_quiet_oak_floor_releases'))ddl.push(sql);
   return {rows:[]};
  }};
  await prepareWorkspaceFurnishingCatalog(client,{...floorBootstrapOptions,mode,...f});
  assert.deepEqual(rows,expected);
  assert.equal(ddl.length,1);
  assert.equal(createHash('sha256').update(ddl[0]).digest('hex'),QUIET_OAK_FLOOR_MIGRATION_SHA256);
 } finally {await f.cleanup();}
});
