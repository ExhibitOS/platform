// SPDX-License-Identifier: AGPL-3.0-or-later
// Read-only recognition of the exact supplemental catalog of a newly selected
// native OEX workspace. Never migrates or grants authority to start an operation.
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,open,readdir} from 'node:fs/promises';
import {join} from 'node:path';
export const NORMAL_OEX_MIGRATION='026_oex_file_profile.sql';
export const NORMAL_OEX_SHA256='9e2a204ef9f24132f25ca2247415604c65f3f301c04e70a6a2a2facbc9122112';
export const NORMAL_OEX_PROVENANCE_MIGRATION='027_oex_exhibition_provenance.sql';
export const NORMAL_OEX_PROVENANCE_SHA256='09bd82b3195e2f54545f6af45173bbab569effac95553a50f573745dab96f2c7';
export const NORMAL_OEX_MATERIAL_MIGRATION='028_oex_material_catalogue.sql';
export const NORMAL_OEX_MATERIAL_SHA256='1f88a8ed07a3814954d11d58ebe9b627f399a39f918e8eb838d94a5df4f5b9af';
export const NORMAL_OEX_FLOOR_MIGRATION='029_oex_quiet_oak_floor.sql';
export const NORMAL_OEX_FLOOR_SHA256='d09e11450cdaa4e64f0b977cc17b1e468543314e6ce733571bc61b6b20deeb8a';
export const NORMAL_OEX_CONCRETE_MIGRATION='030_oex_concrete_surface.sql';
export const NORMAL_OEX_CONCRETE_SHA256='8c42cecb6a90c61eab4c72c4af81af42801db6bac60a567b61e69e7a31e22848';
export const WORKSPACE_MATERIAL_MIGRATION='031_workspace_material.sql';
export const WORKSPACE_MATERIAL_SHA256='2425f4d24859bf1627d1be9bb3d4b0ecc7829d074437a4aebd9e52d57bf45eb5';
export const WORKSPACE_MATERIAL_OEX_MIGRATION='032_oex_workspace_material.sql';
export const WORKSPACE_MATERIAL_OEX_SHA256='bc0017937498f37cfc98acf2851cd70752c76be353208e466aa6a2a5b1808efc';
export const WORKSPACE_MATERIAL_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-workspace-material',protocol:'normal-oex-workspace-v5',ownerChannelVersion:3,baseCapabilityPath:'platform/scripts/native-normal-oex-028-capability-v4.json',baseCapabilitySHA256:'9ffbff5c770be6c70e5bbffd4183006003ed73dabb807e18f496a19af94a58b4',intakeSchemaPath:'platform/database/native-oex-normal/031_workspace_material.sql',intakeSchemaSHA256:WORKSPACE_MATERIAL_SHA256,oexSchemaPath:'platform/database/native-oex-normal/032_oex_workspace_material.sql',oexSchemaSHA256:WORKSPACE_MATERIAL_OEX_SHA256,archiveFormats:['1.0.0-draft.9','1.0.0-draft.10'],freshOnly:true});
// Sealed inventory only. Runtime admission, owner recovery and authenticated
// results remain separate and must be qualified before this can be selected.
export const WORKSPACE_IMPORT_STAGE_MIGRATION='033_workspace_material_import_provenance.sql';
export const WORKSPACE_IMPORT_STAGE_SHA256='f69d3dc12d7b89f1a342daef1d7bca08787667efacdfca3d214d3101b051d1dd';
export const WORKSPACE_IMPORT_PROOF_MIGRATION='034_workspace_material_terminal_proof.sql';
export const WORKSPACE_IMPORT_PROOF_SHA256='ebf2300ef875b635617d82369f4c7cad4cbe6d8fa43677bdbd2e5e21dd74da21';
export const WORKSPACE_IMPORT_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-workspace-oex-import',protocol:'normal-oex-workspace-import-v6',ownerChannelVersion:3,parentCapabilityPath:'platform/scripts/native-workspace-material-capability-v5.json',parentCapabilitySHA256:'8c5f7f44fb7b0a898611977064f95d4988eeff4945093c0df351f7b6baaf217a',stageSchemaPath:'platform/database/native-oex-workspace-import/033_workspace_material_import_provenance.sql',stageSchemaSHA256:WORKSPACE_IMPORT_STAGE_SHA256,proofSchemaPath:'platform/database/native-oex-workspace-import/034_workspace_material_terminal_proof.sql',proofSchemaSHA256:WORKSPACE_IMPORT_PROOF_SHA256,archiveFormat:'1.0.0-draft.12',maxArchiveBytes:536870912,oneShot:true});
export const WORKSPACE_WALL_IMPORT_MIGRATION='035_workspace_material_wall_import.sql';
export const WORKSPACE_WALL_IMPORT_SHA256='c347183b3e58805c46d1dde7ae6e2defc37762af52f585846357181b9635a544';
// Provisional opt-in supplement. Its exact hash must be reviewed before release.
export const WORKSPACE_FURNISHING_MIGRATION='036_workspace_furnishing.sql';
export const WORKSPACE_FURNISHING_SHA256='132ecc276ba18aa173ab0bd1bf8c70167eef5d20783d8de4bc09408de962a3c7';
export const WORKSPACE_FURNISHING_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-workspace-furnishing',parentCapabilityPath:'platform/scripts/native-workspace-oex-import-capability-v7.json',parentCapabilitySHA256:'7229cba9fbf98301960f44d39927c8d528ed55c3eb5e5fbdf203341261f342d5',schemaPath:'platform/database/native-workspace-furnishing/036_workspace_furnishing.sql',schemaSHA256:WORKSPACE_FURNISHING_SHA256,ownerChannelVersion:3,initializeMode:'workspace-furnishing-036-initialize-v1',reopenMode:'workspace-furnishing-036-reopen-v1'});
// Provisional sealed inventory. It grants no runtime or migration authority.
export const WORKSPACE_FURNISHING_WRITER_MIGRATION='037_workspace_furnishing_writer_generation.sql';
export const WORKSPACE_FURNISHING_WRITER_SHA256='a8e861458fcce8336a50b7c94a398555bf6860fbeb20009ea3db6aaaaf068f48';
// Publication binding is separately selected; recognizing it never authorizes migration.
export const WORKSPACE_FURNISHING_PUBLICATION_MIGRATION='038_workspace_furnishing_publication.sql';
export const WORKSPACE_FURNISHING_PUBLICATION_SHA256='cbee8e1f2a7af5daa1aec498d014ad25934b116aa5d578966b23efef2e110a98';
export const WORKSPACE_MATERIAL_PUBLICATION_MIGRATION='039_workspace_material_publication.sql';
export const WORKSPACE_MATERIAL_PUBLICATION_SHA256='6e2984911b585f0ceba0c64273d3535a505272c310a2f2f550f29f2a8ff90b32';
export const WORKSPACE_MATERIAL_MULTIMAP_MIGRATION='040_workspace_material_multimap.sql';
export const WORKSPACE_MATERIAL_MULTIMAP_SHA256='db01d1910ba01a0a2e223829b92f9fbc0e4ce0240c21d3a8ae6b70963a84ef21';
export const WORKSPACE_MATERIAL_MULTIMAP_CAPABILITY=JSON.stringify({format:1,catalog:40,migration:WORKSPACE_MATERIAL_MULTIMAP_MIGRATION,migrationSHA256:WORKSPACE_MATERIAL_MULTIMAP_SHA256});
export const GPU_MODEL_PREPARATION_MIGRATION='049_gpu_model_preparation.sql';
export const GPU_MODEL_PREPARATION_SHA256='d525cb7f8d5040330aa7ccc3afd5d8a7878fd8612eae80a6613517510e546790';
export const GPU_MODEL_PREPARATION_BYTES=2103;
export const GPU_MODEL_PREPARATION_MARKER='native-gpu-model-preparation-capability-v1.json';
export const GPU_MODEL_PREPARATION_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-gpu-model-preparation',profile:'embedded-model-basecolor-uastc-512-mips-v1',parentCatalog:45,migration:GPU_MODEL_PREPARATION_MIGRATION,migrationSHA256:GPU_MODEL_PREPARATION_SHA256})+'\n';
export async function hasGpuModelPreparationCapability(path){
 try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(GPU_MODEL_PREPARATION_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}
 catch(error){if(error?.code==='ENOENT')return false;throw error;}
}
export async function verifyGpuModelPreparationMigration(path){
 const before=await directory(path),names=(await readdir(path)).filter(name=>/^\d+.*\.sql$/.test(name));
 if(names.length!==1||names[0]!==GPU_MODEL_PREPARATION_MIGRATION)throw Error('NATIVE_OEX_CATALOG');
 const bytes=await regular(join(path,names[0]));if(bytes.length!==GPU_MODEL_PREPARATION_BYTES||sha(bytes)!==GPU_MODEL_PREPARATION_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');
 return bytes.toString('utf8');
}
export const WORKSPACE_FURNISHING_THUMBNAIL_MIGRATION='050_workspace_furnishing_thumbnail.sql';
export const WORKSPACE_FURNISHING_THUMBNAIL_SHA256='8461cad231b80c109b1aaedcef6e1a4d599143313faf00f366f52e79780219fc';
export const WORKSPACE_FURNISHING_THUMBNAIL_BYTES=5974;
export const WORKSPACE_FURNISHING_THUMBNAIL_MARKER='native-workspace-furnishing-thumbnail-capability-v1.json';
export const WORKSPACE_FURNISHING_THUMBNAIL_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-workspace-furnishing-thumbnail',profile:'workspace-furnishing-thumbnail-v1',parentCatalog:45,migration:WORKSPACE_FURNISHING_THUMBNAIL_MIGRATION,migrationSHA256:WORKSPACE_FURNISHING_THUMBNAIL_SHA256})+'\n';
export async function hasWorkspaceFurnishingThumbnailCapability(path){
 try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(WORKSPACE_FURNISHING_THUMBNAIL_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}
 catch(error){if(error?.code==='ENOENT')return false;throw error;}
}
export async function verifyWorkspaceFurnishingThumbnailMigration(path){
 const before=await directory(path),names=(await readdir(path)).filter(name=>/^\d+.*\.sql$/.test(name));
 if(names.length!==1||names[0]!==WORKSPACE_FURNISHING_THUMBNAIL_MIGRATION)throw Error('NATIVE_OEX_CATALOG');
 const bytes=await regular(join(path,names[0]));if(bytes.length!==WORKSPACE_FURNISHING_THUMBNAIL_BYTES||sha(bytes)!==WORKSPACE_FURNISHING_THUMBNAIL_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');
 return bytes.toString('utf8');
}
export const CURRENT_IMAGE_THUMBNAIL_MIGRATION='051_current_image_thumbnail.sql';
export const CURRENT_IMAGE_THUMBNAIL_SHA256='02b57bd69518126bc74e03b8ae63b2219e87686e5ee4f63747f1362277fdd0ac';
export const CURRENT_IMAGE_THUMBNAIL_BYTES=5292;
export const CURRENT_IMAGE_THUMBNAIL_MARKER='native-current-image-thumbnail-capability-v1.json';
export const CURRENT_IMAGE_THUMBNAIL_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-current-image-thumbnail',profile:'current-approved-image-thumbnail-256-v1',parentCatalog:45,migration:CURRENT_IMAGE_THUMBNAIL_MIGRATION,migrationSHA256:CURRENT_IMAGE_THUMBNAIL_SHA256})+'\n';
export async function hasCurrentImageThumbnailCapability(path){
 try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(CURRENT_IMAGE_THUMBNAIL_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}
 catch(error){if(error?.code==='ENOENT')return false;throw error;}
}
export async function verifyCurrentImageThumbnailMigration(path){
 const before=await directory(path),names=(await readdir(path)).filter(name=>/^\d+.*\.sql$/.test(name));
 if(names.length!==1||names[0]!==CURRENT_IMAGE_THUMBNAIL_MIGRATION)throw Error('NATIVE_OEX_CATALOG');
 const bytes=await regular(join(path,names[0]));if(bytes.length!==CURRENT_IMAGE_THUMBNAIL_BYTES||sha(bytes)!==CURRENT_IMAGE_THUMBNAIL_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');
 return bytes.toString('utf8');
}
export const CURRENT_WORKSPACE_RAIL_MIGRATION='053_oex_current_workspace_rail.sql';
export const CURRENT_WORKSPACE_RAIL_SHA256='857547176c1149c25c04ad32003c2f148a907c6db7ed28ff1e7d7bb523086d16';
export const CURRENT_WORKSPACE_RAIL_PARENT_SHA256='4745457a32f053697cfa3f91dba752a35526ff8e7a4c04890c6364e39c964a6d';
export const CURRENT_WORKSPACE_RAIL_MARKER='native-oex-current-workspace-rail-capability-v1.json';
export const CURRENT_WORKSPACE_RAIL_CAPABILITY=JSON.stringify({
 format:1,kind:'exhibitos-native-oex-current-workspace-rail',protocol:'normal-oex-current-workspace-rail-v1',
 ownerChannelVersion:3,archiveFormat:'1.0.0-draft.23',parentCatalogRows:47,parentCatalogSHA256:CURRENT_WORKSPACE_RAIL_PARENT_SHA256,catalogRows:48,
 migration:CURRENT_WORKSPACE_RAIL_MIGRATION,migrationSHA256:CURRENT_WORKSPACE_RAIL_SHA256,
})+'\n';
export async function hasCurrentWorkspaceRailCapability(path){
 try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(CURRENT_WORKSPACE_RAIL_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}
 catch(error){if(error?.code==='ENOENT')return false;throw error;}
}
export async function verifyCurrentWorkspaceRailMigration(path){
 const before=await directory(path),names=(await readdir(path)).filter(name=>/^\d+.*\.sql$/.test(name));
 if(names.length!==1||names[0]!==CURRENT_WORKSPACE_RAIL_MIGRATION)throw Error('NATIVE_OEX_CATALOG');
 const bytes=await regular(join(path,names[0]));
 if(sha(bytes)!==CURRENT_WORKSPACE_RAIL_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');
 return bytes.toString('utf8');
}
export const DEFAULT_CATALOGUE_MIGRATION = '057_default_catalogue.sql';
export const DEFAULT_CATALOGUE_MIGRATION_SHA256 = 'c0868465d7b223f884c178e3b776affa27bcc5c2bc3d81063389e7b5660ab9c7';
export const DEFAULT_CATALOGUE_MARKER = 'native-default-catalogue-update-v1.json';
export const DEFAULT_CATALOGUE_MARKER_SHA256 = '15cd541803845ba42096e54107280eca6c5d82f0ca22eb71f52e31f3190bc676';
export const DEFAULT_CATALOGUE_MARKER_BYTES = 971;

export async function hasDefaultCatalogueCapability(path){
 try {
  const bytes=await regular(path);
  if(bytes.length!==DEFAULT_CATALOGUE_MARKER_BYTES||sha(bytes)!==DEFAULT_CATALOGUE_MARKER_SHA256)throw Error('NATIVE_OEX_CATALOG');
  return true;
 } catch(error){if(error?.code==='ENOENT')return false;throw error;}
}
export async function verifyDefaultCatalogueMigration(path){
 const before=await directory(path),names=await readdir(path);
 if(names.length!==1||names[0]!==DEFAULT_CATALOGUE_MIGRATION)throw Error('NATIVE_OEX_CATALOG');
 const bytes=await regular(join(path,names[0]));
 if(bytes.length!==1027||sha(bytes)!==DEFAULT_CATALOGUE_MIGRATION_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');
 return bytes.toString('utf8');
}
export function checkDefaultCatalogueLedger(rows){
 if(!Array.isArray(rows)||rows.length!==48||rows[47]?.name!==DEFAULT_CATALOGUE_MIGRATION||
    rows[47]?.sha256!==DEFAULT_CATALOGUE_MIGRATION_SHA256)throw Error('NATIVE_OEX_CATALOG');
 checkCombinedThumbnailParent(rows.slice(0,47));
 const normalized=rows.map(({name,sha256})=>({name,sha256}));
 if(sha(Buffer.from(JSON.stringify(normalized)))!=='c804f9d5a158ad701fe35d43d390bdc81edc5302abf6a390df93f9e43b23e135')throw Error('NATIVE_OEX_CATALOG');
}
export async function assertExactDefaultCatalogue(client){
 const {rows}=await client.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name');
 checkDefaultCatalogueLedger(rows);
}

export const QUIET_OAK_FLOOR_MARKER = 'native-quiet-oak-floor-update-v1.json';
export const QUIET_OAK_FLOOR_DIRECTORY = 'database/native-quiet-oak-floor';
export const QUIET_OAK_FLOOR_MIGRATION = '058_quiet_oak_floor.sql';
export const QUIET_OAK_FLOOR_MIGRATION_BYTES = 1034;
export const QUIET_OAK_FLOOR_MIGRATION_SHA256 = '67fe3357a774869b82620aa36c5a16f639ca3995c1684f9fdb0967da5878da0b';
const quietOakFloorVersion = /^(?:0|[1-9][0-9]{0,7})\.(?:0|[1-9][0-9]{0,7})\.(?:0|[1-9][0-9]{0,7})$/;
export function quietOakFloorCapability(managerVersion){
 if(typeof managerVersion!=='string'||!quietOakFloorVersion.test(managerVersion))throw Error('NATIVE_OEX_CATALOG');
 return JSON.stringify({profile:'quiet-oak-floor-release-v1',mode:'ordinary-owner',managerVersion,
  parent:{path:'platform/scripts/'+DEFAULT_CATALOGUE_MARKER,sha256:DEFAULT_CATALOGUE_MARKER_SHA256,rows:48,
   ledgerSha256:'c804f9d5a158ad701fe35d43d390bdc81edc5302abf6a390df93f9e43b23e135'},
  rows:49,migration:{path:'platform/'+QUIET_OAK_FLOOR_DIRECTORY+'/'+QUIET_OAK_FLOOR_MIGRATION,
   bytes:QUIET_OAK_FLOOR_MIGRATION_BYTES,sha256:QUIET_OAK_FLOOR_MIGRATION_SHA256}})+'\n';
}
export async function readQuietOakFloorCapability(path){
 try{
  const bytes=await regular(path);
  const {managerVersion,migration}=JSON.parse(bytes.toString('utf8'));
  if(!bytes.equals(Buffer.from(quietOakFloorCapability(managerVersion))))throw Error('NATIVE_OEX_CATALOG');
  return {managerVersion,migration,bytes:bytes.length,sha256:sha(bytes)};
 }catch(error){if(error?.code==='ENOENT')return undefined;throw error;}
}
export async function verifyQuietOakFloorMigration(path){
 const before=await directory(path),names=await readdir(path);
 if(names.length!==1||names[0]!==QUIET_OAK_FLOOR_MIGRATION)throw Error('NATIVE_OEX_CATALOG');
 const bytes=await regular(join(path,names[0]));
 if(bytes.length!==QUIET_OAK_FLOOR_MIGRATION_BYTES||sha(bytes)!==QUIET_OAK_FLOOR_MIGRATION_SHA256||
    !same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');
 return bytes.toString('utf8');
}
export function checkQuietOakFloorLedger(rows){
 if(!Array.isArray(rows)||rows.length!==49||rows[48]?.name!==QUIET_OAK_FLOOR_MIGRATION||
    rows[48]?.sha256!==QUIET_OAK_FLOOR_MIGRATION_SHA256)throw Error('NATIVE_OEX_CATALOG');
 checkDefaultCatalogueLedger(rows.slice(0,48));
}
export async function assertExactQuietOakFloorCatalogue(client){
 const {rows}=await client.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name');
 checkQuietOakFloorLedger(rows);
}

export const HAYES_PREOPEN_TERMINAL_SELECTION='hayes-preopen-retained-reopen-v1';
export const HAYES_PREOPEN_TERMINAL_DIRECTORY='database/native-hayes-preopen-terminal';
export const HAYES_PREOPEN_TERMINAL_MIGRATION='054_hayes_preopen_terminal.sql';
export const HAYES_PREOPEN_TERMINAL_SHA256='1adf273344e8382fa69cfa3eb76c1ba0555d91564351854a85fc1a2bc3520664';
export const HAYES_PREOPEN_TERMINAL_MARKER='native-hayes-preopen-terminal-capability-v1.json';
export const HAYES_PREOPEN_TERMINAL_CAPABILITY=JSON.stringify({
 format:1,kind:'exhibitos-native-hayes-preopen-terminal',parentCatalog:52,
 migration:HAYES_PREOPEN_TERMINAL_MIGRATION,migrationSHA256:HAYES_PREOPEN_TERMINAL_SHA256,
 admissionKind:HAYES_PREOPEN_TERMINAL_SELECTION,
})+'\n';
export async function hasHayesPreopenTerminalCapability(path){
 try{
  if(!(await regular(path)).equals(Buffer.from(HAYES_PREOPEN_TERMINAL_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');
  return true;
 }catch(error){if(error?.code==='ENOENT')return false;throw error;}
}
export async function verifyHayesPreopenTerminalMigration(path){
 const before=await directory(path),names=await readdir(path);
 if(names.length!==1||names[0]!==HAYES_PREOPEN_TERMINAL_MIGRATION)throw Error('NATIVE_OEX_CATALOG');
 const bytes=await regular(join(path,names[0]));
 if(sha(bytes)!==HAYES_PREOPEN_TERMINAL_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');
 return bytes.toString('utf8');
}
export function checkHayesPreopenTerminalLedger(rows){
 if(!Array.isArray(rows)||rows.length!==48||rows[47]?.name!==HAYES_PREOPEN_TERMINAL_MIGRATION||
    rows[47]?.sha256!==HAYES_PREOPEN_TERMINAL_SHA256)throw Error('NATIVE_OEX_CATALOG');
 checkCombinedThumbnailParent(rows.slice(0,47));
}

export const BENCH_AFTER_TERMINAL_DIRECTORY='database/native-workspace-bench-after-terminal';
export const BENCH_AFTER_TERMINAL_MIGRATION='055_workspace_bench_after_terminal.sql';
export const BENCH_AFTER_TERMINAL_SHA256='edcea85028a3411e519d8ea45d160ecdc7bd76afbe42a088484d18d41b23a5a4';
export const BENCH_AFTER_TERMINAL_MARKER='native-workspace-bench-after-terminal-capability-v1.json';
export const BENCH_AFTER_TERMINAL_CAPABILITY=JSON.stringify({
 format:1,kind:'exhibitos-native-workspace-bench-after-terminal',parentCatalog:54,
 migration:BENCH_AFTER_TERMINAL_MIGRATION,migrationSHA256:BENCH_AFTER_TERMINAL_SHA256,
 policy:'bench-basecolor-512-v1',
})+'\n';
export async function hasBenchAfterTerminalCapability(path){
 try{
  if(!(await regular(path)).equals(Buffer.from(BENCH_AFTER_TERMINAL_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');
  return true;
 }catch(error){if(error?.code==='ENOENT')return false;throw error;}
}
export async function verifyBenchAfterTerminalMigration(path){
 const before=await directory(path),names=await readdir(path);
 if(names.length!==1||names[0]!==BENCH_AFTER_TERMINAL_MIGRATION)throw Error('NATIVE_OEX_CATALOG');
 const bytes=await regular(join(path,names[0]));
 if(sha(bytes)!==BENCH_AFTER_TERMINAL_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');
 return bytes.toString('utf8');
}
export function checkBenchAfterTerminalLedger(rows){
 if(!Array.isArray(rows)||rows.length!==49||rows[48]?.name!==BENCH_AFTER_TERMINAL_MIGRATION||
    rows[48]?.sha256!==BENCH_AFTER_TERMINAL_SHA256)throw Error('NATIVE_OEX_CATALOG');
 checkHayesPreopenTerminalLedger(rows.slice(0,48));
}
export async function assertExactBenchAfterTerminalCatalog(client){
 const {rows}=await client.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name');
 checkBenchAfterTerminalLedger(rows);
}


export const INFO_STAND_PREPARATION_MIGRATION='048_workspace_info_stand_preparation.sql';
export const INFO_STAND_PREPARATION_SHA256='5f41eba8cff108ee545e7454ca5ef3757087335c7650c95660ef1022d6698ca6';
export const INFO_STAND_PREPARATION_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-workspace-info-stand-preparation',parentCatalog:45,migration:INFO_STAND_PREPARATION_MIGRATION,migrationSHA256:INFO_STAND_PREPARATION_SHA256})+'\n';
export async function verifyInfoStandPreparationMigration(path){
 const before=await directory(path),names=(await readdir(path)).filter(name=>/^\d+.*\.sql$/.test(name));
 if(names.length!==1||names[0]!==INFO_STAND_PREPARATION_MIGRATION)throw Error('NATIVE_OEX_CATALOG');
 const bytes=await regular(join(path,names[0]));if(sha(bytes)!==INFO_STAND_PREPARATION_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');
 return bytes.toString('utf8');
}
export async function hasInfoStandPreparationCapability(path){
 try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(INFO_STAND_PREPARATION_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}
 catch(error){if(error?.code==='ENOENT')return false;throw error;}
}
export const BENCH_BASECOLOR_MIGRATION='052_workspace_bench_basecolor_preparation.sql';
export const BENCH_BASECOLOR_SHA256='2084c189fb896da4cc5c84fb698cda9d85b9e82029f0e2aecd79cce6abebc870';
export const BENCH_BASECOLOR_BYTES=1962;
export const BENCH_BASECOLOR_MARKER='native-workspace-bench-basecolor-preparation-capability-v1.json';
export const BENCH_BASECOLOR_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-workspace-bench-basecolor-preparation',parentCatalog:52,migration:BENCH_BASECOLOR_MIGRATION,migrationSHA256:BENCH_BASECOLOR_SHA256,policy:'bench-basecolor-512-v1'})+'\n';
export async function verifyBenchBaseColorMigration(path){
 const before=await directory(path),names=(await readdir(path)).filter(name=>/^\d+.*\.sql$/.test(name));
 if(names.length!==1||names[0]!==BENCH_BASECOLOR_MIGRATION)throw Error('NATIVE_OEX_CATALOG');
 const bytes=await regular(join(path,names[0]));
 if(bytes.length!==BENCH_BASECOLOR_BYTES||sha(bytes)!==BENCH_BASECOLOR_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');
 return bytes.toString('utf8');
}
export async function hasBenchBaseColorCapability(path){
 try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(BENCH_BASECOLOR_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}
 catch(error){if(error?.code==='ENOENT')return false;throw error;}
}
export const WORKSPACE_FRAME_PREPARATION_MIGRATION='041_workspace_frame_preparation.sql';
export const WORKSPACE_FRAME_PREPARATION_SHA256='c5a030186557dc4774aa0d2a677be7f432c1010e2ee1c1a34345f69ac7e2723d';
export const WORKSPACE_FRAME_PREPARATION_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-workspace-frame-preparation',catalog:41,parentCapabilitySHA256:'f823a2ebc598e81c8a0fc996e3b9108546a31338f21173be575ee7fb0dc0c0a2',migration:WORKSPACE_FRAME_PREPARATION_MIGRATION,migrationSHA256:WORKSPACE_FRAME_PREPARATION_SHA256,policy:'omit-unused-invalid-tangent-r1'});
export const HAYES_ORIGINAL_MIGRATION='042_hayes_original_attempt.sql';
export const HAYES_ORIGINAL_SHA256='074de4171572039f2f400d49d07aff8a3ec83ec222c1684cbc5452c6cc8b3ece';
export const HAYES_ORIGINAL_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-hayes-original',catalog:42,parentCapabilitySHA256:'c1fe667c80a3b36ddb124fddb5ce427131bae3018c47ecfce7238be556955f92',migration:HAYES_ORIGINAL_MIGRATION,migrationSHA256:HAYES_ORIGINAL_SHA256});
export const HAYES_DISPOSITION_MIGRATION='043_hayes_output_stage.sql';
export const HAYES_DISPOSITION_SHA256='d526e19e77161534c21fbe0f3a09d23651b52d6375889bcd680cc6770fed9e39';
export const HAYES_DISPOSITION_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-hayes-disposition',catalog:43,parentCapabilitySHA256:'89bcf960b415e5601cdf345be7c763975744f3d6e45f6772a90d8d1a0f991762',migration:HAYES_DISPOSITION_MIGRATION,migrationSHA256:HAYES_DISPOSITION_SHA256});
export const HAYES_RELEASE_MIGRATION='044_hayes_native_release.sql';
export const HAYES_RELEASE_SHA256='83a4f49ea7e2a114494166c590a179eb40f19a7379b887871f81c307a0b038ca';
export const HAYES_RELEASE_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-hayes-release',catalog:44,parentCapabilitySHA256:'5815c26a4439aa868f1e7ff012a6aa3b79ecbf35e3824e35e6af7a525b69f098',migration:HAYES_RELEASE_MIGRATION,migrationSHA256:HAYES_RELEASE_SHA256});
export const LARGE_MODEL_MIGRATION='046_large_model_preparation.sql';
export const LARGE_MODEL_SHA256='88d2840c9f948be4573e1a8682aa67c4225c087643273afb3b74b9cac8b558b4';
export const LARGE_MODEL_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-large-model-preparation',catalog:46,parentCatalog:45,migration:LARGE_MODEL_MIGRATION,migrationSHA256:LARGE_MODEL_SHA256,profileId:'embedded-model-compact-large-20k-512-v2'});
export const CATALOG045_PRE_READY_MARKER='native-catalog-045-pre-ready-preservation-capability-v1.json';
export const CATALOG045_PRE_READY_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-catalog-045-pre-ready-preservation',catalog:45,admissionKind:'interrupted-reopen',wireVersion:3});
export const CATALOG045_PRE_READY_HAYES_MARKER='native-catalog-045-pre-ready-hayes-preservation-capability-v1.json';
export const CATALOG045_PRE_READY_HAYES_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-catalog-045-pre-ready-hayes-preservation',catalog:45,admissionKind:'interrupted-reopen',wireVersion:3});
export const LARGE_MODEL_RECOVERY_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-large-model-recovery',catalog:46,migrationSHA256:LARGE_MODEL_SHA256,admissionKind:'interrupted-reopen',protocol:3});
export const FRESH_IMAGE_MIGRATION='047_fresh_image_preparation.sql';
export const FRESH_IMAGE_SHA256='682a7bf2f07a3b43cb8c398758c37568723c85abc372be1f374a59a29f474bf7';
export const FRESH_IMAGE_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-fresh-image-preparation',catalog:47,parentCatalog:45,migration:FRESH_IMAGE_MIGRATION,migrationSHA256:FRESH_IMAGE_SHA256,profileId:'ordinary-image-preparation-v1'});
export const MODEL_PREPARATION_MIGRATION='045_required_model_preparation.sql';
export const MODEL_PREPARATION_SHA256='ebd546db086b5488374abae719f34f0c18de95c9a6eb74acd69e2cea6f6430d8';
export const MODEL_PREPARATION_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-required-model-preparation',catalog:45,parentCapabilitySHA256:'b21403370f5f9088207d0d9a5aa4a74c7b2eb33e8692d0d61b617e40f08947c0',migration:MODEL_PREPARATION_MIGRATION,migrationSHA256:MODEL_PREPARATION_SHA256,profileId:'embedded-model-compact-20k-512-v1'});
export const WORKSPACE_FURNISHING_ARTWORK_FRAME_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-workspace-artwork-frame',catalog:40,parentCapabilitySHA256:'c7aaa7eabadac0d7b99d7ff194402f53bf90a76f694b5a42a9f868651bdac32b',extensionVersion:4,exportFormat:'1.0.0-draft.16',specSHA256:'b25a30d4c724304e547152c835ca7f43940e9e74478413c0986c330792de9353'});
export const WORKSPACE_FURNISHING_ARTWORK_FRAME_MODELS_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-workspace-artwork-frame-models',catalog:40,parentCapabilitySHA256:'a3cacedee625c6111b4c92f766f07e1caf770afeb61f534550cbfe0f42d83e9b',extensionVersion:5,exportFormat:'1.0.0-draft.17',specSHA256:'9ea61a721a9919c6e0d0a15574e994fb820b7bb6db4fd9458b38bcda39bd8a10'});
export const WORKSPACE_PORTAL_FINISH_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-workspace-portal-finish',catalog:40,parentCapabilitySHA256:'f823a2ebc598e81c8a0fc996e3b9108546a31338f21173be575ee7fb0dc0c0a2',extensionVersion:6,exportFormat:'1.0.0-draft.18',specSHA256:'9ea61a721a9919c6e0d0a15574e994fb820b7bb6db4fd9458b38bcda39bd8a10'});
export const WORKSPACE_FURNISHING_ROOM_VISUAL_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-workspace-furnishing-room-visual',catalog:40,parentCapabilitySHA256:'9e4928cb47fc6e0c682e35e71d3fc2566de965d7e547f42300fe35e08b4bda2f',extensionVersion:3,exportFormat:'1.0.0-draft.15',specSHA256:'3013ccbc30af582698a21e14181fc3ee51880e4eb7aede690d235126ac16665b'});
export const WORKSPACE_FURNISHING_STOOL_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-workspace-furnishing-stool',catalog:40,parentCapabilitySHA256:'14203083f3e9e735bba46a5dcc436c3f797aea168e5c91f428f28c134c1b3f84',extensionVersion:2,exportFormat:'1.0.0-draft.14',specSHA256:'80b9bc637e89b6d2850a17e439af748ccde0c9b98344e3cc496eb0f793a292b5'});
export const WORKSPACE_MATERIAL_PUBLICATION_CAPABILITY=JSON.stringify({format:1,catalog:39,migration:WORKSPACE_MATERIAL_PUBLICATION_MIGRATION,migrationSHA256:WORKSPACE_MATERIAL_PUBLICATION_SHA256});
export const WORKSPACE_FURNISHING_SELECTED_OEX_039_CAPABILITY='{"format":1,"kind":"exhibitos-native-furnishing-selected-oex-import","mode":"workspace-furnishing-039-selected-import-v7","catalog":39,"ownerChannelVersion":3,"archiveFormat":"1.0.0-draft.12","freshOnly":true}';
export const WORKSPACE_FURNISHING_SELECTED_OEX_040_CAPABILITY='{"format":1,"kind":"exhibitos-native-furnishing-selected-oex-import","mode":"workspace-furnishing-040-selected-import-v7","catalog":40,"ownerChannelVersion":3,"archiveFormat":"1.0.0-draft.12","freshOnly":true}';
export const WORKSPACE_FURNISHING_SELECTED_OEX_CAPABILITY='{"format":1,"kind":"exhibitos-native-furnishing-selected-oex-import","mode":"workspace-furnishing-038-selected-import-v7","catalog":38,"ownerChannelVersion":3,"archiveFormat":"1.0.0-draft.12","freshOnly":true}';
export const WORKSPACE_FURNISHING_PUBLICATION_CAPABILITY=JSON.stringify({format:1,catalog:38,migration:WORKSPACE_FURNISHING_PUBLICATION_MIGRATION,migrationSHA256:WORKSPACE_FURNISHING_PUBLICATION_SHA256});
export const WORKSPACE_FURNISHING_WRITER_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-workspace-furnishing-writer',parentCapabilityPath:'platform/scripts/native-workspace-furnishing-capability-v1.json',parentCapabilitySHA256:'0f969e6186699ea6107c83c28efad2d8e598b7d316e452b451472f1d5f8c1c0b',schemaPath:'platform/database/native-workspace-furnishing-writer/037_workspace_furnishing_writer_generation.sql',schemaSHA256:WORKSPACE_FURNISHING_WRITER_SHA256,ownerChannelVersion:3,writerLeaseVersion:1,freshOnly:true});
export const WORKSPACE_WALL_IMPORT_CAPABILITY=JSON.stringify({format:1,kind:'exhibitos-native-workspace-wall-import',protocol:'normal-oex-workspace-import-v7',ownerChannelVersion:3,parentCapabilityPath:'platform/scripts/native-workspace-oex-import-capability-v6.json',parentCapabilitySHA256:'1d5177c8c4ddb9dec26ed7724178376ae4ca615e06e64573b132b7c7abfa25e8',wallSchemaPath:'platform/database/native-oex-workspace-import-wall/035_workspace_material_wall_import.sql',wallSchemaSHA256:WORKSPACE_WALL_IMPORT_SHA256,archiveFormat:'1.0.0-draft.12',oneShot:true});
export async function hasWorkspaceWallImportCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(WORKSPACE_WALL_IMPORT_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
export async function hasWorkspaceFurnishingCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(WORKSPACE_FURNISHING_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
export async function hasWorkspaceFurnishingWriterCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(WORKSPACE_FURNISHING_WRITER_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
export async function hasWorkspaceFurnishingPublicationCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(WORKSPACE_FURNISHING_PUBLICATION_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
export async function hasWorkspaceMaterialPublicationCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(WORKSPACE_MATERIAL_PUBLICATION_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
export async function hasWorkspaceFurnishingArtworkFrameCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(WORKSPACE_FURNISHING_ARTWORK_FRAME_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
export async function hasWorkspaceFurnishingArtworkFrameModelsCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(WORKSPACE_FURNISHING_ARTWORK_FRAME_MODELS_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
export async function hasWorkspacePortalFinishCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(WORKSPACE_PORTAL_FINISH_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
export async function hasWorkspaceFurnishingRoomVisualCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(WORKSPACE_FURNISHING_ROOM_VISUAL_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
export async function hasWorkspaceFurnishingStoolCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(WORKSPACE_FURNISHING_STOOL_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
export async function hasWorkspaceMaterialMultimapCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(WORKSPACE_MATERIAL_MULTIMAP_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
export async function verifyWorkspaceWallImportMigration(path){const before=await directory(path),names=(await readdir(path)).filter(n=>/^\d+.*\.sql$/.test(n)).sort();if(JSON.stringify(names)!==JSON.stringify([WORKSPACE_WALL_IMPORT_MIGRATION]))throw Error('NATIVE_OEX_CATALOG');const bytes=await regular(join(path,WORKSPACE_WALL_IMPORT_MIGRATION));if(sha(bytes)!==WORKSPACE_WALL_IMPORT_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');return bytes.toString('utf8');}
export async function verifyWorkspaceFurnishingMigration(path){const before=await directory(path),names=(await readdir(path)).filter(n=>/^\d+.*\.sql$/.test(n)).sort();if(JSON.stringify(names)!==JSON.stringify([WORKSPACE_FURNISHING_MIGRATION]))throw Error('NATIVE_OEX_CATALOG');const bytes=await regular(join(path,WORKSPACE_FURNISHING_MIGRATION));if(sha(bytes)!==WORKSPACE_FURNISHING_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');return bytes.toString('utf8');}
export async function verifyWorkspaceFurnishingWriterMigration(path){const before=await directory(path),names=(await readdir(path)).filter(n=>/^\d+.*\.sql$/.test(n)).sort();if(JSON.stringify(names)!==JSON.stringify([WORKSPACE_FURNISHING_WRITER_MIGRATION]))throw Error('NATIVE_OEX_CATALOG');const bytes=await regular(join(path,WORKSPACE_FURNISHING_WRITER_MIGRATION));if(sha(bytes)!==WORKSPACE_FURNISHING_WRITER_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');return bytes.toString('utf8');}
export async function verifyWorkspaceFurnishingPublicationMigration(path){const before=await directory(path),names=(await readdir(path)).filter(n=>/^\d+.*\.sql$/.test(n)).sort();if(JSON.stringify(names)!==JSON.stringify([WORKSPACE_FURNISHING_PUBLICATION_MIGRATION]))throw Error('NATIVE_OEX_CATALOG');const bytes=await regular(join(path,WORKSPACE_FURNISHING_PUBLICATION_MIGRATION));if(sha(bytes)!==WORKSPACE_FURNISHING_PUBLICATION_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');return bytes.toString('utf8');}
export async function verifyWorkspaceMaterialPublicationMigration(path){const before=await directory(path),names=(await readdir(path)).filter(n=>/^\d+.*\.sql$/.test(n)).sort();if(JSON.stringify(names)!==JSON.stringify([WORKSPACE_MATERIAL_PUBLICATION_MIGRATION]))throw Error('NATIVE_OEX_CATALOG');const bytes=await regular(join(path,WORKSPACE_MATERIAL_PUBLICATION_MIGRATION));if(sha(bytes)!==WORKSPACE_MATERIAL_PUBLICATION_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');return bytes.toString('utf8');}
export async function verifyWorkspaceMaterialMultimapMigration(path){const before=await directory(path),names=(await readdir(path)).filter(n=>/^\d+.*\.sql$/.test(n)).sort();if(JSON.stringify(names)!==JSON.stringify([WORKSPACE_MATERIAL_MULTIMAP_MIGRATION]))throw Error('NATIVE_OEX_CATALOG');const bytes=await regular(join(path,WORKSPACE_MATERIAL_MULTIMAP_MIGRATION));if(sha(bytes)!==WORKSPACE_MATERIAL_MULTIMAP_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');return bytes.toString('utf8');}
export async function verifyWorkspaceFramePreparationMigration(path){const before=await directory(path),names=(await readdir(path)).filter(n=>/^\d+.*\.sql$/.test(n)).sort();if(JSON.stringify(names)!==JSON.stringify([WORKSPACE_FRAME_PREPARATION_MIGRATION]))throw Error('NATIVE_OEX_CATALOG');const bytes=await regular(join(path,WORKSPACE_FRAME_PREPARATION_MIGRATION));if(sha(bytes)!==WORKSPACE_FRAME_PREPARATION_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');return bytes.toString('utf8');}
export async function hasWorkspaceFramePreparationCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(WORKSPACE_FRAME_PREPARATION_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
export async function verifyHayesOriginalMigration(path){const before=await directory(path),names=(await readdir(path)).filter(n=>/^\d+.*\.sql$/.test(n)).sort();if(JSON.stringify(names)!==JSON.stringify([HAYES_ORIGINAL_MIGRATION]))throw Error('NATIVE_OEX_CATALOG');const bytes=await regular(join(path,HAYES_ORIGINAL_MIGRATION));if(sha(bytes)!==HAYES_ORIGINAL_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');return bytes.toString('utf8');}
export async function verifyHayesDispositionMigration(path){const before=await directory(path),names=(await readdir(path)).filter(n=>/^\d+.*\.sql$/.test(n)).sort();if(JSON.stringify(names)!==JSON.stringify([HAYES_DISPOSITION_MIGRATION]))throw Error('NATIVE_OEX_CATALOG');const bytes=await regular(join(path,HAYES_DISPOSITION_MIGRATION));if(sha(bytes)!==HAYES_DISPOSITION_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');return bytes.toString('utf8');}
export async function verifyHayesReleaseMigration(path){const before=await directory(path),names=(await readdir(path)).filter(n=>/^\d+.*\.sql$/.test(n)).sort();if(JSON.stringify(names)!==JSON.stringify([HAYES_RELEASE_MIGRATION]))throw Error('NATIVE_OEX_CATALOG');const bytes=await regular(join(path,HAYES_RELEASE_MIGRATION));if(sha(bytes)!==HAYES_RELEASE_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');return bytes.toString('utf8');}
export async function hasHayesReleaseCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(HAYES_RELEASE_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
export async function verifyModelPreparationMigration(path){const before=await directory(path),names=(await readdir(path)).filter(n=>/^\d+.*\.sql$/.test(n)).sort();if(JSON.stringify(names)!==JSON.stringify([MODEL_PREPARATION_MIGRATION]))throw Error('NATIVE_OEX_CATALOG');const bytes=await regular(join(path,MODEL_PREPARATION_MIGRATION));if(sha(bytes)!==MODEL_PREPARATION_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');return bytes.toString('utf8');}
export async function hasModelPreparationCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(MODEL_PREPARATION_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
export async function verifyFreshImageMigration(path){const before=await directory(path),names=(await readdir(path)).filter(n=>/^\d+.*\.sql$/.test(n)).sort();if(JSON.stringify(names)!==JSON.stringify([FRESH_IMAGE_MIGRATION]))throw Error('NATIVE_OEX_CATALOG');const bytes=await regular(join(path,FRESH_IMAGE_MIGRATION));if(sha(bytes)!==FRESH_IMAGE_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');return bytes.toString('utf8');}
export async function hasFreshImageCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(FRESH_IMAGE_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
export async function verifyLargeModelMigration(path){const before=await directory(path),names=(await readdir(path)).filter(n=>/^\d+.*\.sql$/.test(n)).sort();if(JSON.stringify(names)!==JSON.stringify([LARGE_MODEL_MIGRATION]))throw Error('NATIVE_OEX_CATALOG');const bytes=await regular(join(path,LARGE_MODEL_MIGRATION));if(sha(bytes)!==LARGE_MODEL_SHA256||!same(before,await directory(path)))throw Error('NATIVE_OEX_CATALOG');return bytes.toString('utf8');}
export async function hasLargeModelCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(LARGE_MODEL_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
export async function hasCatalog045PreReadyCapability(path,{hayes=false}={}){
 try{
  const bytes=await regular(path);
  if(!bytes.equals(Buffer.from(hayes?CATALOG045_PRE_READY_HAYES_CAPABILITY:CATALOG045_PRE_READY_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');
  return true;
 }catch(error){if(error?.code==='ENOENT')return false;throw error;}
}
export async function hasLargeModelRecoveryCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(LARGE_MODEL_RECOVERY_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
export async function hasHayesDispositionCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(HAYES_DISPOSITION_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
export async function hasHayesOriginalCapability(path){try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(HAYES_ORIGINAL_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}catch(error){if(error?.code==='ENOENT')return false;throw error;}}
const supplementalCatalog=[[NORMAL_OEX_MIGRATION,NORMAL_OEX_SHA256],[NORMAL_OEX_PROVENANCE_MIGRATION,NORMAL_OEX_PROVENANCE_SHA256],[NORMAL_OEX_MATERIAL_MIGRATION,NORMAL_OEX_MATERIAL_SHA256],[NORMAL_OEX_FLOOR_MIGRATION,NORMAL_OEX_FLOOR_SHA256],[NORMAL_OEX_CONCRETE_MIGRATION,NORMAL_OEX_CONCRETE_SHA256],[WORKSPACE_MATERIAL_MIGRATION,WORKSPACE_MATERIAL_SHA256],[WORKSPACE_MATERIAL_OEX_MIGRATION,WORKSPACE_MATERIAL_OEX_SHA256]];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const same=(a,b)=>a.dev===b.dev&&a.ino===b.ino;
async function directory(path){const info=await lstat(path);if(!info.isDirectory()||info.isSymbolicLink())throw Error('NATIVE_OEX_CATALOG');return info;}
async function regular(path){
 const info=await lstat(path);if(!info.isFile()||info.isSymbolicLink()||info.size>1024*1024)throw Error('NATIVE_OEX_CATALOG');
 const file=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const bound=await file.stat();if(!bound.isFile()||!same(bound,info)||bound.size!==info.size)throw Error('NATIVE_OEX_CATALOG');
  const buffer=Buffer.alloc(bound.size+1);let used=0;while(used<buffer.length){const {bytesRead}=await file.read(buffer,used,buffer.length-used,null);if(!bytesRead)break;used+=bytesRead;}
  const after=await file.stat(),named=await lstat(path);if(used!==bound.size||!after.isFile()||!named.isFile()||named.isSymbolicLink()||!same(after,bound)||!same(named,bound)||after.size!==bound.size||named.size!==bound.size)throw Error('NATIVE_OEX_CATALOG');
  return buffer.subarray(0,used);
 }finally{await file.close();}
}
export async function verifyNormalOexMigration(supplementalDirectory){
 const info=await directory(supplementalDirectory);
 const extra=(await readdir(supplementalDirectory)).filter(n=>/^\d+.*\.sql$/.test(n)).sort();
 if(extra.length<1||extra.length>supplementalCatalog.length||extra.some((name,i)=>name!==supplementalCatalog[i][0]))throw Error('NATIVE_OEX_CATALOG');
 for(let i=1;i<extra.length;i++)if(sha(await regular(join(supplementalDirectory,extra[i])))!==supplementalCatalog[i][1])throw Error('NATIVE_OEX_CATALOG');
 const bytes=await regular(join(supplementalDirectory,NORMAL_OEX_MIGRATION));const after=await directory(supplementalDirectory);if(!same(info,after)||sha(bytes)!==NORMAL_OEX_SHA256)throw Error('NATIVE_OEX_CATALOG');return bytes.toString('utf8');
}
export async function verifyNormalOexProvenanceMigration(supplementalDirectory){
 const before=await directory(supplementalDirectory);await verifyNormalOexMigration(supplementalDirectory);
 const bytes=await regular(join(supplementalDirectory,NORMAL_OEX_PROVENANCE_MIGRATION));const after=await directory(supplementalDirectory);
 if(!same(before,after)||sha(bytes)!==NORMAL_OEX_PROVENANCE_SHA256)throw Error('NATIVE_OEX_CATALOG');return bytes.toString('utf8');
}
export async function verifyNormalOexMaterialMigration(supplementalDirectory){
 const before=await directory(supplementalDirectory);await verifyNormalOexProvenanceMigration(supplementalDirectory);
 const bytes=await regular(join(supplementalDirectory,NORMAL_OEX_MATERIAL_MIGRATION)),after=await directory(supplementalDirectory);
 if(!same(before,after)||sha(bytes)!==NORMAL_OEX_MATERIAL_SHA256)throw Error('NATIVE_OEX_CATALOG');return bytes.toString('utf8');
}
export async function verifyNormalOexFloorMigration(supplementalDirectory){
 const before=await directory(supplementalDirectory);await verifyNormalOexMaterialMigration(supplementalDirectory);
 const bytes=await regular(join(supplementalDirectory,NORMAL_OEX_FLOOR_MIGRATION)),after=await directory(supplementalDirectory);
 if(!same(before,after)||sha(bytes)!==NORMAL_OEX_FLOOR_SHA256)throw Error('NATIVE_OEX_CATALOG');return bytes.toString('utf8');
}

export async function verifyNormalOexConcreteMigration(supplementalDirectory){
 const before=await directory(supplementalDirectory);await verifyNormalOexFloorMigration(supplementalDirectory);
 const bytes=await regular(join(supplementalDirectory,NORMAL_OEX_CONCRETE_MIGRATION)),after=await directory(supplementalDirectory);
 if(!same(before,after)||sha(bytes)!==NORMAL_OEX_CONCRETE_SHA256)throw Error('NATIVE_OEX_CATALOG');return bytes.toString('utf8');
}

/** A payload marker declares installed bytes, not authorization. */
export async function hasWorkspaceMaterialCapability(path){
 try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(WORKSPACE_MATERIAL_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}
 catch(error){if(error?.code==='ENOENT')return false;throw error;}
}

/** Read only the pinned pair, after checking the complete supplemental catalog. */
export async function verifyWorkspaceMaterialMigrations(supplementalDirectory){
 const before=await directory(supplementalDirectory);await verifyNormalOexConcreteMigration(supplementalDirectory);
 const pair=[];for(const [name,hash] of supplementalCatalog.slice(5)){
  const bytes=await regular(join(supplementalDirectory,name));if(sha(bytes)!==hash)throw Error('NATIVE_OEX_CATALOG');pair.push(bytes.toString('utf8'));
 }
 if(!same(before,await directory(supplementalDirectory)))throw Error('NATIVE_OEX_CATALOG');return pair;
}

/** The V6 marker and pair identify packaged bytes; they do not grant an
 * owner session or permit a migration. */
export async function hasWorkspaceImportCapability(path){
 try{const bytes=await regular(path);if(!bytes.equals(Buffer.from(WORKSPACE_IMPORT_CAPABILITY)))throw Error('NATIVE_OEX_CATALOG');return true;}
 catch(error){if(error?.code==='ENOENT')return false;throw error;}
}
export async function verifyWorkspaceImportMigrations(importDirectory){
 const before=await directory(importDirectory),pair=[[WORKSPACE_IMPORT_STAGE_MIGRATION,WORKSPACE_IMPORT_STAGE_SHA256],[WORKSPACE_IMPORT_PROOF_MIGRATION,WORKSPACE_IMPORT_PROOF_SHA256]],names=(await readdir(importDirectory)).filter(n=>/^\d+.*\.sql$/.test(n)).sort();
 if(JSON.stringify(names)!==JSON.stringify(pair.map(([name])=>name)))throw Error('NATIVE_OEX_CATALOG');const result=[];
 for(const [name,hash] of pair){const bytes=await regular(join(importDirectory,name));if(sha(bytes)!==hash)throw Error('NATIVE_OEX_CATALOG');result.push(bytes.toString('utf8'));}
 if(!same(before,await directory(importDirectory)))throw Error('NATIVE_OEX_CATALOG');return result;
}

/** Selected owner mode must match the applied ledger; ordinary reopen has no
 * selected mode and is handled by exact catalog recognition. */
export function assertWorkspaceImportOwnerMode(mode,wallApplied){
 if(mode==='normal-oex-workspace-import-v7'&&!wallApplied||mode==='normal-oex-workspace-import-v6'&&wallApplied)throw Error('NATIVE_OEX_CATALOG');
}

/** Return the supplemental directory only for an exact full catalog. Missing,
 * unknown, drifted, or duplicate rows never cause a supplemental migration. */
export async function recognizeNormalOexCatalog(pool,migrationDirectory,supplementalDirectory,{workspaceImportDirectory,workspaceWallImportDirectory,workspaceFurnishingDirectory,workspaceFurnishingWriterDirectory,workspaceFurnishingPublicationDirectory,workspaceMaterialPublicationDirectory,workspaceMaterialMultimapDirectory,workspaceFramePreparationDirectory,hayesOriginalDirectory,hayesDispositionDirectory,hayesReleaseDirectory,modelPreparationDirectory,largeModelDirectory,freshImageDirectory,infoStandPreparationDirectory,workspaceFurnishingThumbnailDirectory,currentImageThumbnailDirectory,gpuModelPreparationDirectory,benchBaseColorDirectory,currentWorkspaceRailDirectory,hayesPreopenTerminalDirectory,benchAfterTerminalDirectory,defaultCatalogueDirectory,quietOakFloorDirectory}={}){
 if(gpuModelPreparationDirectory&&(!modelPreparationDirectory||infoStandPreparationDirectory||largeModelDirectory||freshImageDirectory||workspaceFurnishingThumbnailDirectory))throw Error('NATIVE_OEX_CATALOG');
 if(workspaceFurnishingThumbnailDirectory&&(!modelPreparationDirectory||infoStandPreparationDirectory||largeModelDirectory||freshImageDirectory||gpuModelPreparationDirectory))throw Error('NATIVE_OEX_CATALOG');
 if(currentImageThumbnailDirectory&&(!modelPreparationDirectory||gpuModelPreparationDirectory||infoStandPreparationDirectory||largeModelDirectory||freshImageDirectory))throw Error('NATIVE_OEX_CATALOG');
 const ledger=(await pool.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name')).rows;
 if(quietOakFloorDirectory){
  if(!defaultCatalogueDirectory)throw Error('NATIVE_OEX_CATALOG');
  checkQuietOakFloorLedger(ledger);
  await verifyQuietOakFloorMigration(quietOakFloorDirectory);
 }
 if(benchBaseColorDirectory){
  if(!workspaceFurnishingThumbnailDirectory||!currentImageThumbnailDirectory)throw Error('NATIVE_OEX_CATALOG');
  await assertBenchBaseColorLedger(ledger);
  await verifyBenchBaseColorMigration(benchBaseColorDirectory);
 }
 if(currentWorkspaceRailDirectory){
  checkCurrentWorkspaceRailLedger(ledger);
  await verifyCurrentWorkspaceRailMigration(currentWorkspaceRailDirectory);
 }
 if(benchAfterTerminalDirectory&&!hayesPreopenTerminalDirectory)throw Error('NATIVE_OEX_CATALOG');
 if(hayesPreopenTerminalDirectory){
  if(benchBaseColorDirectory||currentWorkspaceRailDirectory||!workspaceFurnishingThumbnailDirectory||!currentImageThumbnailDirectory||!hayesReleaseDirectory)throw Error('NATIVE_OEX_CATALOG');
  if(benchAfterTerminalDirectory){
   checkBenchAfterTerminalLedger(ledger);
   await verifyBenchAfterTerminalMigration(benchAfterTerminalDirectory);
  }else checkHayesPreopenTerminalLedger(ledger);
  await verifyHayesPreopenTerminalMigration(hayesPreopenTerminalDirectory);
 }
 if(defaultCatalogueDirectory){
  if(benchBaseColorDirectory||currentWorkspaceRailDirectory||hayesPreopenTerminalDirectory||benchAfterTerminalDirectory||
     !currentImageThumbnailDirectory||!workspaceFurnishingThumbnailDirectory)throw Error('NATIVE_OEX_CATALOG');
  if(!quietOakFloorDirectory)checkDefaultCatalogueLedger(ledger);
  await verifyDefaultCatalogueMigration(defaultCatalogueDirectory);
 }
 const rows=benchBaseColorDirectory||currentWorkspaceRailDirectory||hayesPreopenTerminalDirectory||defaultCatalogueDirectory?ledger.slice(0,47):ledger;
 if(!Array.isArray(rows)||!rows.some(row=>row?.name===NORMAL_OEX_MIGRATION))return undefined;
 const base=await directory(migrationDirectory);const names=(await readdir(migrationDirectory)).filter(n=>/^\d+.*\.sql$/.test(n)).sort();
 const bothThumbnails=rows.length===47&&rows[45]?.name===WORKSPACE_FURNISHING_THUMBNAIL_MIGRATION&&rows[46]?.name===CURRENT_IMAGE_THUMBNAIL_MIGRATION;
 const importing=rows.length>=34,wall=rows.length>=35,furnishing=rows.length>=36,writer=rows.length>=37,publication=rows.length>=38,materialPublication=rows.length>=39,multimap=rows.length>=40,framePreparation=rows.length>=41,hayesOriginal=rows.length>=42,hayesDisposition=rows.length>=43,hayesRelease=rows.length>=44,modelPreparation=rows.length>=45,largeModel=rows.length===46&&rows[45]?.name===LARGE_MODEL_MIGRATION,freshImage=rows.length===46&&rows[45]?.name===FRESH_IMAGE_MIGRATION,infoStand=rows.length===46&&rows[45]?.name===INFO_STAND_PREPARATION_MIGRATION,thumbnail=bothThumbnails||rows.length===46&&rows[45]?.name===WORKSPACE_FURNISHING_THUMBNAIL_MIGRATION,gpu=rows.length===46&&rows[45]?.name===GPU_MODEL_PREPARATION_MIGRATION,currentThumbnail=bothThumbnails||rows.length===46&&rows[45]?.name===CURRENT_IMAGE_THUMBNAIL_MIGRATION;if(names.length!==25||rows.length<26||rows.length>47||rows.length===47&&!bothThumbnails||rows.length===46&&!freshImage&&!largeModel&&!infoStand&&!thumbnail&&!gpu&&!currentThumbnail||currentThumbnail&&!currentImageThumbnailDirectory||gpu&&!gpuModelPreparationDirectory||thumbnail&&!workspaceFurnishingThumbnailDirectory||infoStand&&!infoStandPreparationDirectory||largeModel&&!largeModelDirectory||freshImage&&!freshImageDirectory||modelPreparation&&!modelPreparationDirectory||hayesRelease&&!hayesReleaseDirectory||hayesDisposition&&!hayesDispositionDirectory||hayesOriginal&&!hayesOriginalDirectory||framePreparation&&!workspaceFramePreparationDirectory||multimap&&!workspaceMaterialMultimapDirectory||materialPublication&&!workspaceMaterialPublicationDirectory||publication&&!workspaceFurnishingPublicationDirectory||writer&&!workspaceFurnishingWriterDirectory||furnishing&&!workspaceFurnishingDirectory||wall&&!workspaceWallImportDirectory||rows.length===31||rows.length===33||importing&&!workspaceImportDirectory||names.some((name,i)=>name!==rows[i]?.name)||supplementalCatalog.slice(0,Math.min(rows.length-25,7)).some(([name,hash],i)=>rows[25+i]?.name!==name||rows[25+i]?.sha256!==hash))throw Error('NATIVE_OEX_CATALOG');
 if(importing){const expected=[[WORKSPACE_IMPORT_STAGE_MIGRATION,WORKSPACE_IMPORT_STAGE_SHA256],[WORKSPACE_IMPORT_PROOF_MIGRATION,WORKSPACE_IMPORT_PROOF_SHA256]];if(expected.some(([name,hash],i)=>rows[32+i]?.name!==name||rows[32+i]?.sha256!==hash))throw Error('NATIVE_OEX_CATALOG');await verifyWorkspaceImportMigrations(workspaceImportDirectory);}
 if(wall){if(rows[34]?.name!==WORKSPACE_WALL_IMPORT_MIGRATION||rows[34]?.sha256!==WORKSPACE_WALL_IMPORT_SHA256)throw Error('NATIVE_OEX_CATALOG');await verifyWorkspaceWallImportMigration(workspaceWallImportDirectory);}
 if(furnishing){if(rows[35]?.name!==WORKSPACE_FURNISHING_MIGRATION||rows[35]?.sha256!==WORKSPACE_FURNISHING_SHA256)throw Error('NATIVE_OEX_CATALOG');await verifyWorkspaceFurnishingMigration(workspaceFurnishingDirectory);}
 if(writer){if(rows[36]?.name!==WORKSPACE_FURNISHING_WRITER_MIGRATION||rows[36]?.sha256!==WORKSPACE_FURNISHING_WRITER_SHA256)throw Error('NATIVE_OEX_CATALOG');await verifyWorkspaceFurnishingWriterMigration(workspaceFurnishingWriterDirectory);}
 if(publication){if(rows[37]?.name!==WORKSPACE_FURNISHING_PUBLICATION_MIGRATION||rows[37]?.sha256!==WORKSPACE_FURNISHING_PUBLICATION_SHA256)throw Error('NATIVE_OEX_CATALOG');await verifyWorkspaceFurnishingPublicationMigration(workspaceFurnishingPublicationDirectory);}
 if(materialPublication){if(rows[38]?.name!==WORKSPACE_MATERIAL_PUBLICATION_MIGRATION||rows[38]?.sha256!==WORKSPACE_MATERIAL_PUBLICATION_SHA256)throw Error('NATIVE_OEX_CATALOG');await verifyWorkspaceMaterialPublicationMigration(workspaceMaterialPublicationDirectory);}
 if(multimap){if(rows[39]?.name!==WORKSPACE_MATERIAL_MULTIMAP_MIGRATION||rows[39]?.sha256!==WORKSPACE_MATERIAL_MULTIMAP_SHA256)throw Error('NATIVE_OEX_CATALOG');await verifyWorkspaceMaterialMultimapMigration(workspaceMaterialMultimapDirectory);}
 if(framePreparation){if(rows[40]?.name!==WORKSPACE_FRAME_PREPARATION_MIGRATION||rows[40]?.sha256!==WORKSPACE_FRAME_PREPARATION_SHA256)throw Error('NATIVE_OEX_CATALOG');await verifyWorkspaceFramePreparationMigration(workspaceFramePreparationDirectory);}
 if(hayesOriginal){if(rows[41]?.name!==HAYES_ORIGINAL_MIGRATION||rows[41]?.sha256!==HAYES_ORIGINAL_SHA256)throw Error('NATIVE_OEX_CATALOG');await verifyHayesOriginalMigration(hayesOriginalDirectory);}
 if(hayesDisposition){if(rows[42]?.name!==HAYES_DISPOSITION_MIGRATION||rows[42]?.sha256!==HAYES_DISPOSITION_SHA256)throw Error('NATIVE_OEX_CATALOG');await verifyHayesDispositionMigration(hayesDispositionDirectory);}
 if(hayesRelease){if(rows[43]?.name!==HAYES_RELEASE_MIGRATION||rows[43]?.sha256!==HAYES_RELEASE_SHA256)throw Error('NATIVE_OEX_CATALOG');await verifyHayesReleaseMigration(hayesReleaseDirectory);}
 if(modelPreparation){if(rows[44]?.name!==MODEL_PREPARATION_MIGRATION||rows[44]?.sha256!==MODEL_PREPARATION_SHA256)throw Error('NATIVE_OEX_CATALOG');await verifyModelPreparationMigration(modelPreparationDirectory);}
 if(largeModel){if(rows[45]?.sha256!==LARGE_MODEL_SHA256)throw Error('NATIVE_OEX_CATALOG');await verifyLargeModelMigration(largeModelDirectory);}
 if(freshImage){if(rows[45]?.name!==FRESH_IMAGE_MIGRATION||rows[45]?.sha256!==FRESH_IMAGE_SHA256)throw Error('NATIVE_OEX_CATALOG');await verifyFreshImageMigration(freshImageDirectory);}
 if(infoStand){if(rows[45]?.sha256!==INFO_STAND_PREPARATION_SHA256)throw Error('NATIVE_OEX_CATALOG');await verifyInfoStandPreparationMigration(infoStandPreparationDirectory);}
 if(gpu){if(rows[45]?.sha256!==GPU_MODEL_PREPARATION_SHA256)throw Error('NATIVE_OEX_CATALOG');await verifyGpuModelPreparationMigration(gpuModelPreparationDirectory);}
 if(currentThumbnail){if(rows[bothThumbnails?46:45]?.sha256!==CURRENT_IMAGE_THUMBNAIL_SHA256)throw Error('NATIVE_OEX_CATALOG');await verifyCurrentImageThumbnailMigration(currentImageThumbnailDirectory);}
 if(thumbnail){if(rows[45]?.sha256!==WORKSPACE_FURNISHING_THUMBNAIL_SHA256)throw Error('NATIVE_OEX_CATALOG');await verifyWorkspaceFurnishingThumbnailMigration(workspaceFurnishingThumbnailDirectory);}
 await verifyNormalOexMigration(supplementalDirectory);
 for(const [name,hash] of supplementalCatalog.slice(0,Math.min(rows.length-25,7)))if(sha(await regular(join(supplementalDirectory,name)))!==hash)throw Error('NATIVE_OEX_CATALOG');
 for(let i=0;i<names.length;i++)if(sha(await regular(join(migrationDirectory,names[i])))!==rows[i]?.sha256)throw Error('NATIVE_OEX_CATALOG');
 const after=await directory(migrationDirectory),again=(await readdir(migrationDirectory)).filter(n=>/^\d+.*\.sql$/.test(n)).sort();if(!same(base,after)||JSON.stringify(again)!==JSON.stringify(names))throw Error('NATIVE_OEX_CATALOG');
 return supplementalDirectory;
}

export async function assertExactWorkspacePublicationCatalog(client){
 const rows=(await client.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name')).rows;
 if(!Array.isArray(rows)||rows.length!==38||rows[37]?.name!==WORKSPACE_FURNISHING_PUBLICATION_MIGRATION||rows[37]?.sha256!==WORKSPACE_FURNISHING_PUBLICATION_SHA256)throw Error('NATIVE_OEX_CATALOG');
}

export async function assertExactWorkspaceMaterialPublicationCatalog(client){
 const rows=(await client.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name')).rows;
 if(!Array.isArray(rows)||rows.length!==39||rows[38]?.name!==WORKSPACE_MATERIAL_PUBLICATION_MIGRATION||rows[38]?.sha256!==WORKSPACE_MATERIAL_PUBLICATION_SHA256)throw Error('NATIVE_OEX_CATALOG');
}
export async function assertExactWorkspaceFramePreparationCatalog(client){const rows=(await client.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name')).rows;if(!Array.isArray(rows)||rows.length!==41||rows[40]?.name!==WORKSPACE_FRAME_PREPARATION_MIGRATION||rows[40]?.sha256!==WORKSPACE_FRAME_PREPARATION_SHA256)throw Error('NATIVE_OEX_CATALOG');}
export async function assertExactHayesReleaseCatalog(client){const rows=(await client.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name')).rows;if(!Array.isArray(rows)||!(rows.length===44||rows.length===45&&rows[44]?.name===MODEL_PREPARATION_MIGRATION&&rows[44]?.sha256===MODEL_PREPARATION_SHA256)||rows[41]?.name!==HAYES_ORIGINAL_MIGRATION||rows[41]?.sha256!==HAYES_ORIGINAL_SHA256||rows[42]?.name!==HAYES_DISPOSITION_MIGRATION||rows[42]?.sha256!==HAYES_DISPOSITION_SHA256||rows[43]?.name!==HAYES_RELEASE_MIGRATION||rows[43]?.sha256!==HAYES_RELEASE_SHA256)throw Error('NATIVE_OEX_CATALOG');}
export async function assertExactModelPreparationCatalog(client){await assertExactHayesReleaseCatalog(client);const rows=(await client.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name')).rows;if(rows.length!==45||rows[44]?.name!==MODEL_PREPARATION_MIGRATION||rows[44]?.sha256!==MODEL_PREPARATION_SHA256)throw Error('NATIVE_OEX_CATALOG');}
export const assertExactGpuModelPreparationCatalog=client=>assertExactModelSupplement(client,GPU_MODEL_PREPARATION_MIGRATION,GPU_MODEL_PREPARATION_SHA256);
export const assertExactWorkspaceFurnishingThumbnailCatalog=client=>assertExactModelSupplement(client,WORKSPACE_FURNISHING_THUMBNAIL_MIGRATION,WORKSPACE_FURNISHING_THUMBNAIL_SHA256);
export const assertExactCurrentImageThumbnailCatalog=client=>assertExactModelSupplement(client,CURRENT_IMAGE_THUMBNAIL_MIGRATION,CURRENT_IMAGE_THUMBNAIL_SHA256);
/** Only the explicit pair is supported; unrelated supplemental catalogs stay closed. */
export async function assertExactCombinedThumbnailCatalog(client){
 const {rows}=await client.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name');
 if(!Array.isArray(rows)||rows.length!==47||rows[45]?.name!==WORKSPACE_FURNISHING_THUMBNAIL_MIGRATION||rows[45]?.sha256!==WORKSPACE_FURNISHING_THUMBNAIL_SHA256||rows[46]?.name!==CURRENT_IMAGE_THUMBNAIL_MIGRATION||rows[46]?.sha256!==CURRENT_IMAGE_THUMBNAIL_SHA256)throw Error('NATIVE_OEX_CATALOG');
 await assertExactModelPreparationCatalog({query:async()=>({rows:rows.slice(0,45)})});
}
async function assertBenchBaseColorLedger(rows){
 const last=rows?.[47];
 if(!Array.isArray(rows)||rows.length!==48||last?.name!==BENCH_BASECOLOR_MIGRATION||last?.sha256!==BENCH_BASECOLOR_SHA256)throw Error('NATIVE_OEX_CATALOG');
 await assertExactCombinedThumbnailCatalog({query:async()=>({rows:rows.slice(0,47)})});
}
export async function assertExactBenchBaseColorCatalog(client){
 const {rows}=await client.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name');
 await assertBenchBaseColorLedger(rows);
}

export async function assertExactCurrentWorkspaceRailCatalog(client){
 const {rows}=await client.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name');
 checkCurrentWorkspaceRailLedger(rows);
}
function checkCurrentWorkspaceRailLedger(rows){
 if(!Array.isArray(rows)||rows.length!==48||rows[47]?.name!==CURRENT_WORKSPACE_RAIL_MIGRATION||rows[47]?.sha256!==CURRENT_WORKSPACE_RAIL_SHA256)throw Error('NATIVE_OEX_CATALOG');
 checkCombinedThumbnailParent(rows.slice(0,47));
}
export const checkCurrentWorkspaceRailParent=checkCombinedThumbnailParent;
export function checkCombinedThumbnailParent(rows){
 if(!Array.isArray(rows)||rows.length!==47||
    sha(JSON.stringify(rows.map(({name,sha256})=>({name,sha256}))))!==CURRENT_WORKSPACE_RAIL_PARENT_SHA256)throw Error('NATIVE_OEX_CATALOG');
}
export const assertExactInfoStandPreparationCatalog=client=>assertExactModelSupplement(client,INFO_STAND_PREPARATION_MIGRATION,INFO_STAND_PREPARATION_SHA256);
export const assertExactFreshImageCatalog=client=>assertExactModelSupplement(client,FRESH_IMAGE_MIGRATION,FRESH_IMAGE_SHA256);
export const assertExactLargeModelCatalog=client=>assertExactModelSupplement(client,LARGE_MODEL_MIGRATION,LARGE_MODEL_SHA256);
async function assertExactModelSupplement(client,name,digest){
 const {rows}=await client.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name');
 if(!Array.isArray(rows)||rows.length!==46||rows[45]?.name!==name||rows[45]?.sha256!==digest)throw Error('NATIVE_OEX_CATALOG');
 await assertExactModelPreparationCatalog({query:async()=>({rows:rows.slice(0,45)})});
}

export async function assertExactHayesDispositionCatalog(client){const rows=(await client.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name')).rows;if(!Array.isArray(rows)||rows.length!==43||rows[40]?.name!==WORKSPACE_FRAME_PREPARATION_MIGRATION||rows[40]?.sha256!==WORKSPACE_FRAME_PREPARATION_SHA256||rows[41]?.name!==HAYES_ORIGINAL_MIGRATION||rows[41]?.sha256!==HAYES_ORIGINAL_SHA256||rows[42]?.name!==HAYES_DISPOSITION_MIGRATION||rows[42]?.sha256!==HAYES_DISPOSITION_SHA256)throw Error('NATIVE_OEX_CATALOG');}
export async function assertExactHayesOriginalCatalog(client){const rows=(await client.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name')).rows;if(!Array.isArray(rows)||rows.length!==42||rows[40]?.name!==WORKSPACE_FRAME_PREPARATION_MIGRATION||rows[40]?.sha256!==WORKSPACE_FRAME_PREPARATION_SHA256||rows[41]?.name!==HAYES_ORIGINAL_MIGRATION||rows[41]?.sha256!==HAYES_ORIGINAL_SHA256)throw Error('NATIVE_OEX_CATALOG');}
export async function assertExactWorkspaceMaterialMultimapCatalog(client){
 const rows=(await client.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name')).rows;
 if(!Array.isArray(rows)||rows.length!==40||rows[39]?.name!==WORKSPACE_MATERIAL_MULTIMAP_MIGRATION||rows[39]?.sha256!==WORKSPACE_MATERIAL_MULTIMAP_SHA256)throw Error('NATIVE_OEX_CATALOG');
}

/** Before ordinary native startup writes anything, reject unknown catalog rows.
 * Caller holds migration 82001 in the surrounding transaction. */
export async function preflightNormalOexCatalog(client,migrationDirectory,supplementalDirectory,{allowWorkspaceMaterial=false,workspaceImportDirectory,workspaceWallImportDirectory,workspaceFurnishingDirectory,workspaceFurnishingWriterDirectory,workspaceFurnishingPublicationDirectory,workspaceMaterialPublicationDirectory,workspaceMaterialMultimapDirectory,workspaceFramePreparationDirectory,hayesOriginalDirectory,hayesDispositionDirectory,hayesReleaseDirectory,modelPreparationDirectory,largeModelDirectory,freshImageDirectory,infoStandPreparationDirectory,workspaceFurnishingThumbnailDirectory,currentImageThumbnailDirectory,gpuModelPreparationDirectory,benchBaseColorDirectory,currentWorkspaceRailDirectory,hayesPreopenTerminalDirectory,benchAfterTerminalDirectory,defaultCatalogueDirectory,quietOakFloorDirectory}={}){
 const relation=(await client.query("SELECT to_regclass('public.schema_migrations') AS name")).rows[0]?.name;
 if(!relation){if(currentWorkspaceRailDirectory||hayesPreopenTerminalDirectory||benchAfterTerminalDirectory||defaultCatalogueDirectory)throw Error('NATIVE_OEX_CATALOG');return undefined;}
 const rows=(await client.query('SELECT name,sha256 FROM public.schema_migrations ORDER BY name')).rows;
 // Runtime activation is not wired yet. Never write or start against the new ledger.
 if(!allowWorkspaceMaterial&&rows.some(row=>row?.name===WORKSPACE_MATERIAL_MIGRATION||row?.name===WORKSPACE_MATERIAL_OEX_MIGRATION)||workspaceImportDirectory&&!allowWorkspaceMaterial)throw Error('NATIVE_OEX_CATALOG');
 const names=new Set((await readdir(migrationDirectory)).filter(n=>/^\d+.*\.sql$/.test(n)));
 if(!rows.some(row=>!names.has(row.name))){if(currentWorkspaceRailDirectory||hayesPreopenTerminalDirectory||benchAfterTerminalDirectory||defaultCatalogueDirectory)throw Error('NATIVE_OEX_CATALOG');return undefined;}
 const selected=await recognizeNormalOexCatalog(client,migrationDirectory,supplementalDirectory,{workspaceImportDirectory,workspaceWallImportDirectory,workspaceFurnishingDirectory,workspaceFurnishingWriterDirectory,workspaceFurnishingPublicationDirectory,workspaceMaterialPublicationDirectory,workspaceMaterialMultimapDirectory,workspaceFramePreparationDirectory,hayesOriginalDirectory,hayesDispositionDirectory,hayesReleaseDirectory,modelPreparationDirectory,largeModelDirectory,freshImageDirectory,infoStandPreparationDirectory,workspaceFurnishingThumbnailDirectory,currentImageThumbnailDirectory,gpuModelPreparationDirectory,benchBaseColorDirectory,currentWorkspaceRailDirectory,hayesPreopenTerminalDirectory,benchAfterTerminalDirectory,defaultCatalogueDirectory,quietOakFloorDirectory});
 if(!selected)throw Error('NATIVE_OEX_CATALOG');return selected;
}
