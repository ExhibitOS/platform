import {QUIET_OAK_FLOOR_MARKER,QUIET_OAK_FLOOR_DIRECTORY,QUIET_OAK_FLOOR_MIGRATION,QUIET_OAK_FLOOR_MIGRATION_SHA256,quietOakFloorCapability} from './native-oex-normal-catalog.mjs';
import {BENCH_AFTER_TERMINAL_CAPABILITY,BENCH_AFTER_TERMINAL_DIRECTORY,BENCH_AFTER_TERMINAL_MARKER,BENCH_AFTER_TERMINAL_MIGRATION,BENCH_AFTER_TERMINAL_SHA256} from './native-oex-normal-catalog.mjs';
import {BENCH_BASECOLOR_MIGRATION,CURRENT_WORKSPACE_RAIL_MIGRATION} from './native-oex-normal-catalog.mjs';
import {CURRENT_IMAGE_THUMBNAIL_MIGRATION,CURRENT_IMAGE_THUMBNAIL_SHA256,CURRENT_IMAGE_THUMBNAIL_MARKER,CURRENT_IMAGE_THUMBNAIL_CAPABILITY} from './native-oex-normal-catalog.mjs';
import {HAYES_PREOPEN_TERMINAL_CAPABILITY,HAYES_PREOPEN_TERMINAL_DIRECTORY,HAYES_PREOPEN_TERMINAL_MARKER,HAYES_PREOPEN_TERMINAL_MIGRATION,HAYES_PREOPEN_TERMINAL_SHA256} from './native-oex-normal-catalog.mjs';
// SPDX-License-Identifier: AGPL-3.0-or-later
// Local macOS validation payload producer; never installs, launches or publishes.
import {spawn} from 'node:child_process';
import {createReadStream} from 'node:fs';
import {cp, mkdir, lstat, readFile, readdir, readlink, realpath, writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {DEFAULT_CATALOGUE_MIGRATION,DEFAULT_CATALOGUE_MIGRATION_SHA256,DEFAULT_CATALOGUE_MARKER,DEFAULT_CATALOGUE_MARKER_SHA256,DEFAULT_CATALOGUE_MARKER_BYTES} from './native-oex-normal-catalog.mjs';
import {isDeepStrictEqual} from 'node:util';
import installedArtworkFrames from '../apps/api/src/installed-artwork-frames.json' with {type:'json'};
import installedWorkspaceHosts from '../apps/api/src/installed-workspace-hosts.json' with {type:'json'};
import {dirname, join, resolve, relative, isAbsolute} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import {LARGE_MODEL_RECOVERY_CAPABILITY,LARGE_MODEL_CAPABILITY,LARGE_MODEL_MIGRATION,LARGE_MODEL_SHA256,FRESH_IMAGE_CAPABILITY,FRESH_IMAGE_MIGRATION,FRESH_IMAGE_SHA256,MODEL_PREPARATION_CAPABILITY,MODEL_PREPARATION_MIGRATION,MODEL_PREPARATION_SHA256,HAYES_RELEASE_CAPABILITY,HAYES_RELEASE_MIGRATION,HAYES_RELEASE_SHA256,HAYES_DISPOSITION_CAPABILITY,HAYES_DISPOSITION_MIGRATION,HAYES_DISPOSITION_SHA256,HAYES_ORIGINAL_CAPABILITY,HAYES_ORIGINAL_MIGRATION,HAYES_ORIGINAL_SHA256,WORKSPACE_PORTAL_FINISH_CAPABILITY,WORKSPACE_FRAME_PREPARATION_CAPABILITY,WORKSPACE_FRAME_PREPARATION_MIGRATION,WORKSPACE_FRAME_PREPARATION_SHA256,WORKSPACE_FURNISHING_ARTWORK_FRAME_MODELS_CAPABILITY,WORKSPACE_FURNISHING_ARTWORK_FRAME_CAPABILITY,WORKSPACE_FURNISHING_ROOM_VISUAL_CAPABILITY,WORKSPACE_FURNISHING_STOOL_CAPABILITY,WORKSPACE_FURNISHING_SELECTED_OEX_040_CAPABILITY,WORKSPACE_MATERIAL_MULTIMAP_CAPABILITY,WORKSPACE_MATERIAL_MULTIMAP_MIGRATION,WORKSPACE_MATERIAL_MULTIMAP_SHA256,WORKSPACE_FURNISHING_SELECTED_OEX_039_CAPABILITY,WORKSPACE_MATERIAL_PUBLICATION_CAPABILITY,WORKSPACE_MATERIAL_PUBLICATION_MIGRATION,WORKSPACE_MATERIAL_PUBLICATION_SHA256,WORKSPACE_FURNISHING_SELECTED_OEX_CAPABILITY,WORKSPACE_MATERIAL_CAPABILITY,WORKSPACE_MATERIAL_MIGRATION,WORKSPACE_MATERIAL_SHA256,WORKSPACE_MATERIAL_OEX_MIGRATION,WORKSPACE_MATERIAL_OEX_SHA256,WORKSPACE_IMPORT_CAPABILITY,WORKSPACE_IMPORT_STAGE_MIGRATION,WORKSPACE_IMPORT_STAGE_SHA256,WORKSPACE_IMPORT_PROOF_MIGRATION,WORKSPACE_IMPORT_PROOF_SHA256,WORKSPACE_WALL_IMPORT_CAPABILITY,WORKSPACE_WALL_IMPORT_MIGRATION,WORKSPACE_WALL_IMPORT_SHA256,WORKSPACE_FURNISHING_CAPABILITY,WORKSPACE_FURNISHING_MIGRATION,WORKSPACE_FURNISHING_SHA256,WORKSPACE_FURNISHING_WRITER_CAPABILITY,WORKSPACE_FURNISHING_WRITER_MIGRATION,WORKSPACE_FURNISHING_WRITER_SHA256,WORKSPACE_FURNISHING_PUBLICATION_CAPABILITY,WORKSPACE_FURNISHING_PUBLICATION_MIGRATION,WORKSPACE_FURNISHING_PUBLICATION_SHA256} from './native-oex-normal-catalog.mjs';
import {CATALOG045_PRE_READY_HAYES_MARKER,CATALOG045_PRE_READY_HAYES_CAPABILITY,CATALOG045_PRE_READY_MARKER,CATALOG045_PRE_READY_CAPABILITY,INFO_STAND_PREPARATION_CAPABILITY,INFO_STAND_PREPARATION_MIGRATION,INFO_STAND_PREPARATION_SHA256} from './native-oex-normal-catalog.mjs';
import {WORKSPACE_FURNISHING_THUMBNAIL_MIGRATION,WORKSPACE_FURNISHING_THUMBNAIL_SHA256,WORKSPACE_FURNISHING_THUMBNAIL_MARKER,WORKSPACE_FURNISHING_THUMBNAIL_CAPABILITY} from './native-oex-normal-catalog.mjs';
import {GPU_MODEL_PREPARATION_MIGRATION,GPU_MODEL_PREPARATION_SHA256,GPU_MODEL_PREPARATION_MARKER,GPU_MODEL_PREPARATION_CAPABILITY} from './native-oex-normal-catalog.mjs';
import {ADOPTION_CAPABILITY,ADOPTION_MARKER,ADOPTION_CARRIED_TARGET_CAPABILITY,ADOPTION_CARRIED_TARGET_MARKER} from './native-model-adoption-owner-channel.mjs';
import {NATIVE_DETAIL_CAPABILITY} from './native-detail-capability.mjs';
import {assertNativeJpegPayloadInventory} from './native-jpeg-payload-inventory.mjs';
import {assertNativeStaticResources} from './native-static-resource-closure.mjs';
import {ordinaryBakeMarker,ordinaryBakeMarkerBody,ordinaryBakeRolePaths,ordinaryBakeWorkerFiles} from './native-ordinary-bake-capability.mjs';

const source = fileURLToPath(new URL('../', import.meta.url));
const fail = code => { throw Error(code); };
async function hash(path) {
  const digest = createHash('sha256');
  for await (const chunk of createReadStream(path)) digest.update(chunk);
  return digest.digest('hex');
}
async function command(executable, args, options = {}) {
  return await new Promise((resolve, reject) => {
    const child = spawn(executable, args, {cwd: options.cwd, env: options.env ?? process.env, stdio: ['ignore', options.capture ? 'pipe' : 'inherit', 'inherit']});
    let output = '';
    child.stdout?.on('data', bytes => { output += bytes; if (output.length > 65536) child.kill('SIGTERM'); });
    child.once('error', () => reject(Error('NATIVE_PACKAGE_COMMAND_FAILED')));
    child.once('exit', code => code === 0 ? resolve(output.trim()) : reject(Error('NATIVE_PACKAGE_COMMAND_FAILED')));
  });
}
async function checkedSource(path, kind) {
  if (!isAbsolute(path)) fail('NATIVE_PACKAGE_INPUT_INVALID');
  const stat = await lstat(path);
  if (stat.isSymbolicLink() || (kind === 'file' ? !stat.isFile() : !stat.isDirectory())) fail('NATIVE_PACKAGE_INPUT_INVALID');
  return await realpath(path);
}
async function copy(from, to) {
  await mkdir(dirname(to), {recursive: true});
  await cp(from, to, {recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true});
}
async function copyTrackedTree(name, destination, excluded = new Set()) {
  const paths = (await command('/usr/bin/git', ['ls-files', '--', name], {cwd: source, capture: true})).split('\n').filter(Boolean);
  if (!paths.length) fail('NATIVE_PACKAGE_SOURCE_MISSING');
  for (const path of paths) {
    if (!path.startsWith(name + '/') || path.includes('..') || path.includes('\\')) fail('NATIVE_PACKAGE_SOURCE_INVALID');
    if (excluded.has(path)) continue;
    await copy(join(source, path), join(destination, path));
  }
  return new Set(paths.filter(path=>!excluded.has(path)));
}
const OEX_SPEC_PATH='vendor/exhibitos-spec-0.1.0-draft.35.tgz';
const OEX_SPEC_HASH='dc9b0f75ab735abe36c64fb34df3230f2564b295f744874943c735424114bc2b';
const CURRENT_OEX_SPEC_PATH='vendor/exhibitos-spec-0.1.0-draft.38.tgz';
const CURRENT_OEX_SPEC_HASH='df898ceec6053a9a6e12f512a86f85acc8d7bb15230cbf5510082263d0c49ddd';
const ROOM_INDIRECT_OEX_SPEC_PATH='vendor/exhibitos-spec-0.1.0-draft.40.tgz';
const ROOM_INDIRECT_OEX_SPEC_HASH='57792a5c91904ee325589ccda8bebcc91ab146bf46ea48c049dda657821f043c';
const OEX_MIGRATION_PATH='database/fresh-oex-test/026_oex_bounded.sql';
const OEX_MIGRATION_HASH='103b49144e2a13a6ead4c97826410ae79f7a4b0cf3da9b86222b5b2eb6b27c7f';
const NORMAL_OEX_MIGRATION_PATH='database/native-oex-normal/026_oex_file_profile.sql';
const NORMAL_OEX_MATERIAL_PATH='database/native-oex-normal/028_oex_material_catalogue.sql';
const NORMAL_OEX_MATERIAL_HASH='1f88a8ed07a3814954d11d58ebe9b627f399a39f918e8eb838d94a5df4f5b9af';
const NORMAL_OEX_FLOOR_PATH='database/native-oex-normal/029_oex_quiet_oak_floor.sql';
const NORMAL_OEX_FLOOR_HASH='d09e11450cdaa4e64f0b977cc17b1e468543314e6ce733571bc61b6b20deeb8a';
const NORMAL_OEX_CONCRETE_PATH='database/native-oex-normal/030_oex_concrete_surface.sql';
const NORMAL_OEX_CONCRETE_HASH='8c42cecb6a90c61eab4c72c4af81af42801db6bac60a567b61e69e7a31e22848';
const NORMAL_OEX_PROVENANCE_PATH='database/native-oex-normal/027_oex_exhibition_provenance.sql';
const NORMAL_OEX_PROVENANCE_HASH='09bd82b3195e2f54545f6af45173bbab569effac95553a50f573745dab96f2c7';
const NORMAL_OEX_MIGRATION_HASH='9e2a204ef9f24132f25ca2247415604c65f3f301c04e70a6a2a2facbc9122112';
// The candidate import schema is inert until a future, separately selected capability.
export function nativePackageExcludedFiles(freshOexValidation,normalOexSelected,hayesPreopenTerminalSelected=false,ordinaryInstalledFurnishingsSelected=false){
  const excludeUnselectedMigrations = hayesPreopenTerminalSelected || ordinaryInstalledFurnishingsSelected;
  return new Set([QUIET_OAK_FLOOR_DIRECTORY+'/'+QUIET_OAK_FLOOR_MIGRATION,'database/native-default-catalogue/'+DEFAULT_CATALOGUE_MIGRATION,BENCH_AFTER_TERMINAL_DIRECTORY+'/'+BENCH_AFTER_TERMINAL_MIGRATION,'scripts/'+BENCH_AFTER_TERMINAL_MARKER,HAYES_PREOPEN_TERMINAL_DIRECTORY+'/'+HAYES_PREOPEN_TERMINAL_MIGRATION,'scripts/'+HAYES_PREOPEN_TERMINAL_MARKER,
    ...(excludeUnselectedMigrations?['database/native-workspace-bench-basecolor-preparation/'+BENCH_BASECOLOR_MIGRATION,
      'database/native-oex-current-workspace-rail/'+CURRENT_WORKSPACE_RAIL_MIGRATION]:[]),'database/native-gpu-model-preparation/'+GPU_MODEL_PREPARATION_MIGRATION,'database/native-workspace-furnishing-thumbnail/050_workspace_furnishing_thumbnail.sql','database/native-current-image-thumbnail/051_current_image_thumbnail.sql','database/native-workspace-info-stand-preparation/'+INFO_STAND_PREPARATION_MIGRATION,'database/native-oex-normal/031_workspace_material.sql','database/native-oex-normal/032_oex_workspace_material.sql','database/native-oex-workspace-import/033_workspace_material_import_provenance.sql','database/native-oex-workspace-import/034_workspace_material_terminal_proof.sql','database/native-oex-workspace-import-wall/035_workspace_material_wall_import.sql','database/native-workspace-furnishing/036_workspace_furnishing.sql','database/native-workspace-furnishing-writer/037_workspace_furnishing_writer_generation.sql','database/native-workspace-furnishing-publication/038_workspace_furnishing_publication.sql','database/native-workspace-material-publication/039_workspace_material_publication.sql','database/native-workspace-material-multimap/040_workspace_material_multimap.sql','database/native-workspace-frame-preparation/041_workspace_frame_preparation.sql','database/native-hayes-original/042_hayes_original_attempt.sql','database/native-hayes-disposition/043_hayes_output_stage.sql','database/native-hayes-release/044_hayes_native_release.sql','database/native-model-preparation/045_required_model_preparation.sql','database/native-fresh-image-preparation/047_fresh_image_preparation.sql','database/native-large-model-preparation/046_large_model_preparation.sql',...(freshOexValidation?[]:[OEX_MIGRATION_PATH]),...(normalOexSelected?[]:[NORMAL_OEX_MIGRATION_PATH,NORMAL_OEX_PROVENANCE_PATH,NORMAL_OEX_MATERIAL_PATH,NORMAL_OEX_FLOOR_PATH,NORMAL_OEX_CONCRETE_PATH])]);
}
/** Copy a fixed checked input if Git did not already copy it. Source/destination
 * validation is point-in-time, not protection from a concurrent same-UID writer. */
async function copyCheckedValidationFile(sourceRoot,platformRoot,tracked,path,expected){
  const input = await checkedSource(join(sourceRoot,path),'file');
  if (input !== join(sourceRoot,path) || await hash(input) !== expected) fail('NATIVE_PACKAGE_SOURCE_INVALID');
  if (!tracked.get(path.split('/')[0]).has(path)) await copy(input,join(platformRoot,path));
  const output=await checkedSource(join(platformRoot,path),'file');
  if (output !== join(platformRoot,path) || await hash(output) !== expected) fail('NATIVE_PACKAGE_SOURCE_INVALID');
}
export async function copyDefaultCatalogueTrustRoot(sourceRoot, platformRoot) {
  const path = 'apps/api/trust/github-release-tuf-root.json';
  const expected = '98cba97be9075bc98b2322de3de85fbd1b70ec7392991dfd2f53d215bede1a8d';
  const input = join(sourceRoot, path), output = join(platformRoot, path);
  if (await checkedSource(input, 'file') !== input || await hash(input) !== expected) fail('NATIVE_PACKAGE_SOURCE_INVALID');
  await copy(input, output);
  if (await checkedSource(output, 'file') !== output || await hash(output) !== expected) fail('NATIVE_PACKAGE_SOURCE_INVALID');
}
async function copyDefaultCatalogueBaseline(sourceRoot, platformRoot, tracked, input) {
  const markerInput = join(sourceRoot, 'scripts/default-catalogue-update-marker.json');
  const markerOutput = join(platformRoot, 'scripts', DEFAULT_CATALOGUE_MARKER);
  if (await checkedSource(markerInput, 'file') !== markerInput) fail('NATIVE_PACKAGE_SOURCE_INVALID');
  const markerBytes = await readFile(markerInput);
  if (markerBytes.length !== DEFAULT_CATALOGUE_MARKER_BYTES ||
      createHash('sha256').update(markerBytes).digest('hex') !== DEFAULT_CATALOGUE_MARKER_SHA256)
    fail('NATIVE_PACKAGE_SOURCE_INVALID');
  const {baseline,managerVersion} = JSON.parse(markerBytes);
  const metadataPath = await checkedSource(input.path, 'file');
  const size = (await lstat(metadataPath)).size;
  if (metadataPath !== input.path || size < 1 || size > 1024 * 1024 || await hash(metadataPath) !== input.sha256)
    fail('NATIVE_PACKAGE_SOURCE_INVALID');
  const manifest = await readFile(join(platformRoot, 'assets/furnishings/default-manifest.json'));
  if (manifest.length !== baseline.manifest.bytes ||
      createHash('sha256').update(manifest).digest('hex') !== baseline.manifest.sha256)
    fail('NATIVE_PACKAGE_SOURCE_INVALID');
  const {admitDefaultCatalogueRelease} = await import('../apps/api/dist/default-catalogue-release-manifest.js');
  const metadata = await readFile(metadataPath);
  if (metadata.length !== size || createHash('sha256').update(metadata).digest('hex') !== input.sha256)
    fail('NATIVE_PACKAGE_SOURCE_INVALID');
  // The reviewed baseline rows are already checked by copyNativeFurnishings.
  const admitted = admitDefaultCatalogueRelease(metadata, manifest, 'v'+baseline.bundleVersion, baseline.sourceCommit, () => true);
  if (admitted.catalogue.minimumManagerVersion !== managerVersion) fail('NATIVE_PACKAGE_SOURCE_INVALID');
  for (const item of admitted.catalogue.items) {
    for (const file of item.files) {
      const body = join(platformRoot, file.path);
      if (await checkedSource(body, 'file') !== body || (await lstat(body)).size !== file.bytes ||
          await hash(body) !== file.sha256) fail('NATIVE_PACKAGE_SOURCE_INVALID');
    }
  }
  const metadataOutput = join(platformRoot, baseline.metadata.path.slice('platform/'.length));
  await mkdir(dirname(metadataOutput), {recursive: true});
  await writeFile(metadataOutput, metadata, {flag:'wx',mode:0o600});
  await mkdir(dirname(markerOutput), {recursive: true});
  await writeFile(markerOutput, markerBytes, {flag:'wx',mode:0o600});
  await copyDefaultCatalogueTrustRoot(sourceRoot, platformRoot);
  await copyCheckedValidationFile(sourceRoot, platformRoot, tracked,
    'database/native-default-catalogue/'+DEFAULT_CATALOGUE_MIGRATION, DEFAULT_CATALOGUE_MIGRATION_SHA256);
}

/** Explicit selected supplement; ordinary payloads retain their existing catalog.
 * This writes inventory, never native owner or transition authority. */
export async function copyModelPreparationSelectedFiles(sourceRoot,platformRoot,tracked,selected=false,hayesReleaseSelected=false){
  if(typeof selected!=='boolean'||typeof hayesReleaseSelected!=='boolean'||selected&&!hayesReleaseSelected)fail('NATIVE_PACKAGE_INPUT_INVALID');
  if(!selected)return;
  const parent=join(platformRoot,'scripts/native-hayes-release-capability-v1.json');
  if((await checkedSource(parent,'file'))!==parent||(await readFile(parent,'utf8'))!==HAYES_RELEASE_CAPABILITY)fail('NATIVE_PACKAGE_SOURCE_INVALID');
  await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,'database/native-model-preparation/'+MODEL_PREPARATION_MIGRATION,MODEL_PREPARATION_SHA256);
  await writeFile(join(platformRoot,'scripts/native-model-preparation-capability-v1.json'),MODEL_PREPARATION_CAPABILITY,{flag:'wx',mode:0o600});
}
/** Local validation only: lockfile dependency is included for every mode;
 * the supplemental isolated-test migration requires explicit opt-in. */
async function lockedOexSpec(sourceRoot) {
  const lock=JSON.parse(await readFile(join(sourceRoot,'package-lock.json'),'utf8'));
  return lock?.packages?.['']?.dependencies?.['@exhibitos/spec'];
}

function assertReviewedCurrentOexSpec40(spec, freshOexValidation, currentFurnishings) {
  if (freshOexValidation || !currentFurnishings || spec !== `file:${ROOM_INDIRECT_OEX_SPEC_PATH}`)
    fail('NATIVE_PACKAGE_SOURCE_INVALID');
}

export async function copyFreshOexValidationFiles(sourceRoot, platformRoot, tracked, freshOexValidation, requireOexSpec = freshOexValidation, currentFurnishings = false, pinCurrentSpec40 = false) {
  const spec=await lockedOexSpec(sourceRoot);
  if (pinCurrentSpec40) {
    assertReviewedCurrentOexSpec40(spec, freshOexValidation, currentFurnishings);
    await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,ROOM_INDIRECT_OEX_SPEC_PATH,ROOM_INDIRECT_OEX_SPEC_HASH);
  } else if (currentFurnishings) {
    if(spec!==`file:${CURRENT_OEX_SPEC_PATH}`)fail('NATIVE_PACKAGE_SOURCE_INVALID');
    await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,CURRENT_OEX_SPEC_PATH,CURRENT_OEX_SPEC_HASH);
  } else if (spec === `file:${OEX_SPEC_PATH}`) await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,OEX_SPEC_PATH,OEX_SPEC_HASH);
  else if (requireOexSpec) fail('NATIVE_PACKAGE_SOURCE_INVALID');
  if (freshOexValidation) await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,OEX_MIGRATION_PATH,OEX_MIGRATION_HASH);
}
export async function copyNormalOexSelectedFile(sourceRoot,platformRoot,tracked,normalOexSelected,workspaceMaterialSelected=false,workspaceImportSelected=false,workspaceWallImportSelected=false,workspaceFurnishingSelected=false,workspaceFurnishingWriterSelected=false,workspaceFurnishingPublicationSelected=false,workspaceMaterialPublicationSelected=false,workspaceMaterialMultimapSelected=false,workspaceFramePreparationSelected=false,hayesOriginalSelected=false,hayesDispositionSelected=false,hayesReleaseSelected=false){
  if(hayesReleaseSelected&&!hayesDispositionSelected||hayesDispositionSelected&&!hayesOriginalSelected||hayesOriginalSelected&&!workspaceFramePreparationSelected||workspaceFramePreparationSelected&&!workspaceMaterialMultimapSelected||workspaceMaterialMultimapSelected&&!workspaceMaterialPublicationSelected||workspaceMaterialPublicationSelected&&!workspaceFurnishingPublicationSelected||workspaceFurnishingPublicationSelected&&!workspaceFurnishingWriterSelected||workspaceFurnishingWriterSelected&&!workspaceFurnishingSelected||workspaceFurnishingSelected&&!workspaceWallImportSelected||workspaceWallImportSelected&&!workspaceImportSelected||workspaceImportSelected&&!workspaceMaterialSelected||workspaceMaterialSelected&&!normalOexSelected)fail('NATIVE_PACKAGE_INPUT_INVALID');
  if (normalOexSelected) {await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,NORMAL_OEX_MIGRATION_PATH,NORMAL_OEX_MIGRATION_HASH);await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,NORMAL_OEX_PROVENANCE_PATH,NORMAL_OEX_PROVENANCE_HASH);await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,NORMAL_OEX_MATERIAL_PATH,NORMAL_OEX_MATERIAL_HASH);await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,NORMAL_OEX_FLOOR_PATH,NORMAL_OEX_FLOOR_HASH);await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,NORMAL_OEX_CONCRETE_PATH,NORMAL_OEX_CONCRETE_HASH);}
  if(workspaceMaterialSelected){if(!normalOexSelected)fail('NATIVE_PACKAGE_INPUT_INVALID');for(const [name,digest] of [[WORKSPACE_MATERIAL_MIGRATION,WORKSPACE_MATERIAL_SHA256],[WORKSPACE_MATERIAL_OEX_MIGRATION,WORKSPACE_MATERIAL_OEX_SHA256]])await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,'database/native-oex-normal/'+name,digest);}
  if(workspaceImportSelected){if(!workspaceMaterialSelected||!normalOexSelected)fail('NATIVE_PACKAGE_INPUT_INVALID');for(const [name,digest] of [[WORKSPACE_IMPORT_STAGE_MIGRATION,WORKSPACE_IMPORT_STAGE_SHA256],[WORKSPACE_IMPORT_PROOF_MIGRATION,WORKSPACE_IMPORT_PROOF_SHA256]])await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,'database/native-oex-workspace-import/'+name,digest);}
  if(workspaceWallImportSelected)await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,'database/native-oex-workspace-import-wall/'+WORKSPACE_WALL_IMPORT_MIGRATION,WORKSPACE_WALL_IMPORT_SHA256);
  if(workspaceFurnishingSelected)await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,'database/native-workspace-furnishing/'+WORKSPACE_FURNISHING_MIGRATION,WORKSPACE_FURNISHING_SHA256);
  if(workspaceFurnishingWriterSelected)await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,'database/native-workspace-furnishing-writer/'+WORKSPACE_FURNISHING_WRITER_MIGRATION,WORKSPACE_FURNISHING_WRITER_SHA256);
  if(workspaceFurnishingPublicationSelected)await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,'database/native-workspace-furnishing-publication/'+WORKSPACE_FURNISHING_PUBLICATION_MIGRATION,WORKSPACE_FURNISHING_PUBLICATION_SHA256);
  if(workspaceMaterialPublicationSelected)await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,'database/native-workspace-material-publication/'+WORKSPACE_MATERIAL_PUBLICATION_MIGRATION,WORKSPACE_MATERIAL_PUBLICATION_SHA256);
  if(workspaceMaterialMultimapSelected)await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,'database/native-workspace-material-multimap/'+WORKSPACE_MATERIAL_MULTIMAP_MIGRATION,WORKSPACE_MATERIAL_MULTIMAP_SHA256);
  if(workspaceFramePreparationSelected)await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,'database/native-workspace-frame-preparation/'+WORKSPACE_FRAME_PREPARATION_MIGRATION,WORKSPACE_FRAME_PREPARATION_SHA256);
  if(hayesOriginalSelected)await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,'database/native-hayes-original/'+HAYES_ORIGINAL_MIGRATION,HAYES_ORIGINAL_SHA256);
  if(hayesDispositionSelected)await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,'database/native-hayes-disposition/'+HAYES_DISPOSITION_MIGRATION,HAYES_DISPOSITION_SHA256);
  if(hayesReleaseSelected)await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,'database/native-hayes-release/'+HAYES_RELEASE_MIGRATION,HAYES_RELEASE_SHA256);
}
// A sealed-inventory declaration, never authority to select or run an operation.
// oneShot means one selected operation in a newly provisioned empty workspace/session.
export async function writeNormalOexCapability(platformRoot, normalOexSelected, workspaceMaterialSelected=false, workspaceImportSelected=false, workspaceWallImportSelected=false,workspaceFurnishingSelected=false,workspaceFurnishingWriterSelected=false,workspaceFurnishingPublicationSelected=false,workspaceMaterialPublicationSelected=false,workspaceMaterialMultimapSelected=false) {
  if(workspaceMaterialMultimapSelected&&!workspaceMaterialPublicationSelected||workspaceMaterialPublicationSelected&&!workspaceFurnishingPublicationSelected||workspaceFurnishingPublicationSelected&&!workspaceFurnishingWriterSelected||workspaceFurnishingWriterSelected&&!workspaceFurnishingSelected||workspaceFurnishingSelected&&!workspaceWallImportSelected||workspaceWallImportSelected&&!workspaceImportSelected||workspaceMaterialSelected&&!normalOexSelected||workspaceImportSelected&&!workspaceMaterialSelected)fail('NATIVE_PACKAGE_INPUT_INVALID');
  if (!normalOexSelected) return;
  const bytes = '{"format":1,"kind":"exhibitos-native-normal-oex","protocol":"normal-oex-v1","ownerChannelVersion":2,"schemaPath":"platform/database/native-oex-normal/026_oex_file_profile.sql","schemaSHA256":"9e2a204ef9f24132f25ca2247415604c65f3f301c04e70a6a2a2facbc9122112","archiveFormat":"1.0.0-draft.9","maxArchiveBytes":536870912,"oneShot":true}';
  await writeFile(join(platformRoot,'scripts/native-normal-oex-capability-v1.json'),bytes,{flag:'wx',mode:0o600});
  const v3='{"format":1,"kind":"exhibitos-native-normal-oex-027","protocol":"normal-oex-027-v3","ownerChannelVersion":3,"baseSchemaPath":"platform/database/native-oex-normal/026_oex_file_profile.sql","baseSchemaSHA256":"9e2a204ef9f24132f25ca2247415604c65f3f301c04e70a6a2a2facbc9122112","schemaPath":"platform/database/native-oex-normal/027_oex_exhibition_provenance.sql","schemaSHA256":"09bd82b3195e2f54545f6af45173bbab569effac95553a50f573745dab96f2c7","archiveFormat":"1.0.0-draft.9","maxArchiveBytes":536870912,"oneShot":true}';
  await writeFile(join(platformRoot,'scripts/native-normal-oex-027-capability-v3.json'),v3,{flag:'wx',mode:0o600});
  const v4="{\"format\":1,\"kind\":\"exhibitos-native-normal-oex-028\",\"protocol\":\"normal-oex-028-v4\",\"ownerChannelVersion\":3,\"baseSchemaPath\":\"platform/database/native-oex-normal/026_oex_file_profile.sql\",\"baseSchemaSHA256\":\"9e2a204ef9f24132f25ca2247415604c65f3f301c04e70a6a2a2facbc9122112\",\"provenanceSchemaPath\":\"platform/database/native-oex-normal/027_oex_exhibition_provenance.sql\",\"provenanceSchemaSHA256\":\"09bd82b3195e2f54545f6af45173bbab569effac95553a50f573745dab96f2c7\",\"schemaPath\":\"platform/database/native-oex-normal/028_oex_material_catalogue.sql\",\"schemaSHA256\":\"1f88a8ed07a3814954d11d58ebe9b627f399a39f918e8eb838d94a5df4f5b9af\",\"archiveFormats\":[\"1.0.0-draft.9\",\"1.0.0-draft.10\"],\"formatHintScript\":\"platform/apps/api/dist/oex-selected-format.js\",\"maxArchiveBytes\":536870912,\"oneShot\":true}";
  await writeFile(join(platformRoot,'scripts/native-normal-oex-028-capability-v4.json'),v4,{flag:'wx',mode:0o600});
  // Additional sealed inventory identity; existing v4 capability bytes stay historical.
  const floor=JSON.stringify({format:1,kind:'exhibitos-native-normal-oex-floor-supplement',protocol:'normal-oex-028-v4',ownerChannelVersion:3,parentCapabilityPath:'platform/scripts/native-normal-oex-028-capability-v4.json',parentCapabilitySHA256:'9ffbff5c770be6c70e5bbffd4183006003ed73dabb807e18f496a19af94a58b4',schemaPath:'platform/'+NORMAL_OEX_FLOOR_PATH,schemaSHA256:NORMAL_OEX_FLOOR_HASH,packId:'quiet-oak-herringbone',packVersion:1,freshOnly:true});
  await writeFile(join(platformRoot,'scripts/native-normal-oex-029-floor-capability-v4.json'),floor,{flag:'wx',mode:0o600});
  const concrete=JSON.stringify({format:1,kind:'exhibitos-native-normal-oex-concrete-supplement',protocol:'normal-oex-028-v4',ownerChannelVersion:3,parentCapabilityPath:'platform/scripts/native-normal-oex-028-capability-v4.json',parentCapabilitySHA256:'9ffbff5c770be6c70e5bbffd4183006003ed73dabb807e18f496a19af94a58b4',schemaPath:'platform/'+NORMAL_OEX_CONCRETE_PATH,schemaSHA256:NORMAL_OEX_CONCRETE_HASH,packId:'fine-gallery-concrete',packVersion:1,roles:['notice','color','roughness','normal'],freshOnly:true});
  await writeFile(join(platformRoot,'scripts/native-normal-oex-030-concrete-capability-v4.json'),concrete,{flag:'wx',mode:0o600});
  if(workspaceMaterialSelected)await writeFile(join(platformRoot,'scripts/native-workspace-material-capability-v5.json'),WORKSPACE_MATERIAL_CAPABILITY,{flag:'wx',mode:0o600});
  if(workspaceImportSelected)await writeFile(join(platformRoot,'scripts/native-workspace-oex-import-capability-v6.json'),WORKSPACE_IMPORT_CAPABILITY,{flag:'wx',mode:0o600});
  if(workspaceWallImportSelected)await writeFile(join(platformRoot,'scripts/native-workspace-oex-import-capability-v7.json'),WORKSPACE_WALL_IMPORT_CAPABILITY,{flag:'wx',mode:0o600});
  if(workspaceFurnishingSelected)await writeFile(join(platformRoot,'scripts/native-workspace-furnishing-capability-v1.json'),WORKSPACE_FURNISHING_CAPABILITY,{flag:'wx',mode:0o600});
  if(workspaceFurnishingWriterSelected)await writeFile(join(platformRoot,'scripts/native-workspace-furnishing-writer-capability-v1.json'),WORKSPACE_FURNISHING_WRITER_CAPABILITY,{flag:'wx',mode:0o600});
  if(workspaceFurnishingPublicationSelected)await writeFile(join(platformRoot,'scripts/native-workspace-furnishing-publication-capability-v1.json'),WORKSPACE_FURNISHING_PUBLICATION_CAPABILITY,{flag:'wx',mode:0o600});
  if(workspaceMaterialPublicationSelected)await writeFile(join(platformRoot,'scripts/native-workspace-material-publication-capability-v1.json'),WORKSPACE_MATERIAL_PUBLICATION_CAPABILITY,{flag:'wx',mode:0o600});
  if(workspaceMaterialMultimapSelected)await writeFile(join(platformRoot,'scripts/native-workspace-material-multimap-capability-v1.json'),WORKSPACE_MATERIAL_MULTIMAP_CAPABILITY,{flag:'wx',mode:0o600});
}
// Verify the selected release's exact models and notices before and after
// copying. Workspace originals are installation sources for ordinary intake.
const DEFAULT_FURNISHINGS_RELEASES={
  '1.22.0':{commit:'56ff5369299fadaa47d6cf5cdc1146eceb9de8f6',manifestSHA256:'ffb8d9451070c934c60a1d3f721c31b9f63b7bbc7f6d8fd0f9545c892dad8b24',bytes:37209},
 '1.21.0':{commit:'00816efa898cf78bbf47ac3a4d29d3904bb8a34f',manifestSHA256:'f248b227b60ec97c8c951c56fc56a998aa1b0eb485106a04a0d7ccd6f31d517b',bytes:36360},
 '1.20.0':{commit:'addb2f3312209303f426d4ea687af183ccc279ce',manifestSHA256:'4bcb9616719bedaa2f3436630f9c499c2e2dad7538150b862fc7de84b43db147',bytes:29400},
  '1.19.0':{commit:'1c81844b8c7f545387fff4ade6823aee4b72eff7',manifestSHA256:'138b8307dba70f382f886c5c37b6396f1327b0b7311a202ec5d6932185743b08',bytes:27317},
  '1.18.0':{commit:'e9fc45d3bca70690922a9e92849e4ecd1c587a33',manifestSHA256:'83d9d1913850c310e63a1d5a77297ca8944da1fc9720cf017e3a9dad361b7e5a',bytes:25957},
  '1.17.0':{commit:'cc477089d9a0792a26563f9b618ecf6e962d2caf',manifestSHA256:'4751b398f8a1d6edd362004449655932fabfdd78de3500b74b29453b05d5475a',bytes:25051},
  '1.16.0':{commit:'bb580b1e5be6e8a6f9c93cce2be586c791d86285',manifestSHA256:'9302a6472a603b2ad21a693f848fd4670c41d04b51e563bbeae088dade825e81',bytes:23170},
  '1.15.0':{commit:'6955a2fe25cce9ee42863881374fb14f998c66ef',manifestSHA256:'0cab62aed2f85534e29ee5b6eb824d7f3eaae8036cc2d5dced47fd4f5a4dd17d',bytes:22280},
  '1.14.0':{commit:'2c62f964018fe2d8447f656f808b0cc108962d32',manifestSHA256:'9cae93c4ec7a0051e9ac0d6ffb3a877dc02c9652399ee3f31bb72680b638690d',bytes:21376},
  '1.13.0':{commit:'d6ba786808ab5bd159f565298c6a4b381d036ff1',manifestSHA256:'3b7f67ab30b5537b7d2355fa76518569859d986e834f3f8c1b05cb8b5354ef9f',bytes:20463},
  '1.12.0':{commit:'7b2f8334a379bfcac80da4ad656fdb2e1db60f0a',manifestSHA256:'b265727004a7be3255b424c0d77dd649e601bd3409eb72fca522116c491c05ab',bytes:19618},
  '1.11.0':{commit:'6d338e8af0b7bed681c1cb7c6515241cb6c2ee57',manifestSHA256:'827048c2722f7ed6ecf4c77ec7a3d13f944e9987c2cdc0b36ae01b9d2175c9bd',bytes:16322},
  '1.10.0':{commit:'6625b27c5ebfdac09d0e97c0747740a6ebd4039c',manifestSHA256:'de68b06af7edd6ab36d60ba44400059ec00f52f57d0dc4a46cb5245d55951096',bytes:15460},
  '1.9.0':{commit:'8dee4eebb0d36d74d3d8cd955c9faf2c6bd2904a',manifestSHA256:'957af345c80951c287ce5492e0078769b800b3f889c19c24365b31b5e1c591ad',bytes:14567},
  '1.0.0':{commit:'4ac7d23c1b557d8e303ad04d78379bcefab50b40',manifestSHA256:'f11ba6f4407e31531230cdb94921d7d7baef3caca49b1859f8696fa1a39c4530',bytes:3562},
  '1.1.0':{commit:'90fb64d44b9c9fd91bb5c09045f92077484d1030',manifestSHA256:'b0173c3e8c5e0b85b66ca2e4a1f569fc1f5ca811d501b35cccd70739e5c6588f',bytes:4460},
  '1.2.0':{commit:'830dee95df738ab7805cae6a0ff80d1f2639a001',manifestSHA256:'db9427c19ecaaceb3029c49bd4700955fa9a0b2cb568b422d5238f589e44f4e1',bytes:7079},
  '1.3.0':{commit:'5f9e0290c8730034eff06f8d5763c977bd41c843',manifestSHA256:'f168169e9de18b79c78007de7e2a78d9ba2ec1b8d6bb492d5a69ba1ffef0dcd3',bytes:8787},
  '1.4.0':{commit:'84882f581d7e1d568aea27d7409c8c5c31b44a13',manifestSHA256:'7073f8f6dfd7a1c44e8e2b7206b503a35fa1a59eb992d08191dde5f6c6e86e6e',bytes:9246},
  '1.5.0':{commit:'9209dca9cf60088508eafbf51c113ff8d307212f',manifestSHA256:'c62c8e910e7f2920e989b2d1d76d37ab959d04c2c443dc5631d4478ed5056b0f',bytes:10119},
  '1.6.0':{commit:'1a82192232f56b442ddf7443a7b67f8095f00701',manifestSHA256:'3c9dc8c1a32d9f2a59d7e62ed8da62a700cfcd6c87ab473987a1980ab1e75864',bytes:11855},
  '1.8.0':{commit:'0522167c8ffecf6e3b109a2c293c1a337f5264ae',manifestSHA256:'4a37d140dd33144da38536fb49d3142f2f1d0b54c9fe265d55095c809baf19ee',bytes:13631},
  '1.7.0':{commit:'5a542ec9312624967681018e6a37e213711580df',manifestSHA256:'eeffc547ee6ffa4d7d6db5656c09703b8dadda00699da6d89b483d5cc7ebecb6',bytes:12743},
};
const DEFAULT_FURNISHINGS_HOSTS={'backless-oak-bench':'bench','museum-track-spot':'light','gallery-open-portal':'opening','rectangular-plinth':'pedestal'};
const DEFAULT_WORKSPACE_ORIGINALS={'freestanding-info-stand':'info-stand','gallery-stool':'stool','upholstered-gallery-bench':'bench'};
const DEFAULT_EXIT_ORIGINALS={'closed-exit-door':'barrier','exit-pictogram-sign':'info-stand'};
const DEFAULT_EXIT_RELEASES=['1.3.0','1.4.0','1.5.0','1.6.0','1.7.0','1.8.0','1.9.0','1.10.0','1.11.0','1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'];
const DEFAULT_PORTAL_ORIGINALS={'portal-pale-mineral':'opening','portal-warm-oak':'opening'};
const DEFAULT_COMPACT_STAND_ID='compact-caption-stand';
const DEFAULT_SCULPTURE_BENCH_ID='sculpture-gallery-bench';
const DEFAULT_REFINED_SCULPTURE_BENCH_ID='sculpture-bench-refined';
const DEFAULT_CLEAR_HOOD_ID='hayes-clear-protective-hood';
const DEFAULT_DARK_TRACK_ID='dark-track-network';
const DEFAULT_RECTANGLE_TRACK_ID='painting-rectangular-dark-track';
const DEFAULT_FIXED64_SPOT_ID='museum-track-spot-fixed-64p1';
const DEFAULT_ARTICULATED_SPOT_ID='museum-track-spot-articulated';
// Distribution source only; ordinary registered worker fit remains separate.
const DEFAULT_RECTANGLE_TRACK_ENTRY={"catalogId":"painting-rectangular-dark-track","catalogVersion":1,"name":"Painting Room Closed Rectangular Dark Track","hostKind":"ceiling-rail","model":{"path":"assets/furnishings/exhibitos-authored-20261115/painting-rectangular-dark-track/model.glb","mime":"model/gltf-binary","bytes":268820,"sha256":"aca126489bf21adcc637e9a3c3bb805bb57f93111c3333a8fdefab9d371d1c42"},"rights":{"licenseId":"CC0-1.0","notice":{"path":"assets/furnishings/exhibitos-authored-20261115/painting-rectangular-dark-track/LICENSE-NOTICE.txt","bytes":678,"sha256":"45b428e505df8eef13d0f6db84004fe0f87cc00571d69bc6a55e2089ea7b4bf0"}},"provenance":{"sourceSha256":"aca126489bf21adcc637e9a3c3bb805bb57f93111c3333a8fdefab9d371d1c42","recipe":"original-v1"}};
const DEFAULT_BENCH_V6_ID='sculpture-bench-refined-v6';
const DEFAULT_OAK_BENCH_ID='sculpture-room-oak-bench';
const DEFAULT_OAK_BENCH_ROOT='assets/furnishings/exhibitos-authored-20261117/'+DEFAULT_OAK_BENCH_ID;
const DEFAULT_OAK_BENCH_SOURCE={
  path:DEFAULT_OAK_BENCH_ROOT+'/source.glb',bytes:877872,
  sha256:'97c9486decc3e646adc76d40856084fd869e618bea72db5b423e415ec72f72ff',
};
const DEFAULT_OAK_BENCH_ENTRY={
  catalogId:DEFAULT_OAK_BENCH_ID,catalogVersion:1,name:'Sculpture Room Oak Bench',hostKind:'bench',
  model:{path:DEFAULT_OAK_BENCH_ROOT+'/model.glb',mime:'model/gltf-binary',bytes:482752,sha256:'f6d9ed8840801843f19f64b19cb8aa1fd03520c70ff7ab07bf4d7972f20c7c39'},
  rights:{licenseId:'CC0-1.0',notice:{path:DEFAULT_OAK_BENCH_ROOT+'/LICENSE-NOTICE.txt',bytes:669,sha256:'ddfbbb9f3a7316dacb85bca6e6f917c535d6e22a795e487e6ed632eb1fa5357a'}},
  provenance:{sourceSha256:DEFAULT_OAK_BENCH_SOURCE.sha256,recipe:'bench-basecolor-512-v1',source:DEFAULT_OAK_BENCH_SOURCE,
    runtimeManifestSHA256:'927367b6d36432b9c82eeb1f45b058b00d61a34f3ede8244f16f2a8d007ec132',
    registeredReceiptSHA256:'3bd188caeef7847d7def4f43c65731df609f3bfe90326e127e26d8885dcc47f4'},
};
const DEFAULT_WHEAT_FRAME_ID='wheat-matte-oak-frame';
const defaultFurnishingDirectory=id=>id===DEFAULT_OAK_BENCH_ID?'exhibitos-authored-20261117':[DEFAULT_DARK_TRACK_ID,DEFAULT_RECTANGLE_TRACK_ID,DEFAULT_FIXED64_SPOT_ID,DEFAULT_ARTICULATED_SPOT_ID].includes(id)?'exhibitos-authored-20261115':(id===DEFAULT_CLEAR_HOOD_ID||id===DEFAULT_BENCH_V6_ID)?'exhibitos-authored-20261114':id===DEFAULT_REFINED_SCULPTURE_BENCH_ID?'exhibitos-authored-20261112':id===DEFAULT_COMPACT_STAND_ID||(id==='museum-wallwasher'||id==='museum-wallwasher-rear-relief')?'exhibitos-authored-20261111':(id===DEFAULT_WHEAT_FRAME_ID||Object.hasOwn(DEFAULT_PORTAL_ORIGINALS,id))?'exhibitos-authored-20261109':id===DEFAULT_SCULPTURE_BENCH_ID?'generated-20261110':
  Object.hasOwn(DEFAULT_EXIT_ORIGINALS,id)?'generated-20261109':'user-authored-20261027';
const hasPreparedExitSign=version=>version==='1.4.0'||version==='1.5.0'||version==='1.6.0'||version==='1.7.0'||version==='1.8.0'||version==='1.9.0'||version==='1.10.0'||version==='1.11.0'||version==='1.12.0'||['1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'].includes(version);
const DEFAULT_WORKSPACE_RELEASES=['1.2.0',...DEFAULT_EXIT_RELEASES];
const DEFAULT_EXIT_SIGN_SOURCE={
  path:'assets/furnishings/generated-20261109/exit-pictogram-sign/source.glb',
  bytes:10676,sha256:'9f30718f94b0f0626878731513a0d398907ba87ab0b565445880edecbeda6ed9',
};
const isDefaultRelease=(release,versions)=>versions.some(version=>release?.manifestSHA256===DEFAULT_FURNISHINGS_RELEASES[version].manifestSHA256);
const DEFAULT_FRAME_ID='black-aluminum-frame';
const wheatFrame=installedArtworkFrames.find(frame=>frame.catalogId===DEFAULT_WHEAT_FRAME_ID);
const additionalInstalledFrames=installedArtworkFrames.filter(frame=>frame.notice&&frame.catalogId!==DEFAULT_WHEAT_FRAME_ID);
// Versioned updater entries are admitted by their signed catalogue, not copied as baseline hosts.
const packagedWorkspaceHosts=installedWorkspaceHosts.filter(item=>item.catalogVersion===undefined);
const installedHostEntries=new Map(packagedWorkspaceHosts.map(item=>[item.catalogId,item]));
const catalogue122Bench=installedWorkspaceHosts.find(item=>item.catalogId===DEFAULT_BENCH_V6_ID&&item.catalogVersion===2);
const articulatedReleases=['1.18.0','1.19.0','1.20.0','1.21.0','1.22.0'];
const oakBenchReleases=['1.19.0','1.20.0','1.21.0','1.22.0'];
const wheatReleases=['1.20.0','1.21.0','1.22.0'];
const installedFrameEntry=frame=>({version:frame.descriptor.version,path:frame.path,mime:frame.descriptor.model.mime,bytes:frame.descriptor.model.bytes,sha256:frame.descriptor.model.sha256,rights:{licenseId:frame.descriptor.rights.licenseId,noticePath:frame.notice.path,noticeBytes:frame.notice.bytes,noticeSha256:frame.notice.sha256},preparation:{files:[...(frame.custodyFiles??[]),...(frame.thumbnail?[{path:frame.thumbnail.path,bytes:frame.thumbnail.png.bytes,sha256:frame.thumbnail.png.sha256}]:[])]},provenance:{sourceSha256:frame.descriptor.model.sha256,recipe:'original-v1'}});
const DEFAULT_FRAME_ROOT='assets/furnishings/user-authored-20261027/black-aluminum-frame';
const DEFAULT_FRAME_ENTRY={
  version:1,path:DEFAULT_FRAME_ROOT+'/model.glb',mime:'model/gltf-binary',bytes:101720,
  sha256:'2fb941a9f6ed030638512e917e348a0a3000e29c1133fe3f9670268ff1c4169c',
  rights:{licenseId:'CC0-1.0',noticePath:DEFAULT_FRAME_ROOT+'/LICENSE-NOTICE.txt',noticeBytes:1073,noticeSha256:'4420382c9c355d1b175b76020d96d59ba8e95b44c8a4444c15f20ce8555b20b9'},
  provenance:{sourceSha256:'17c571accc4ed2554731d4ce89f3cad4faa66cf2bca83321ecd92ad2537093d9',recipe:'omit-unused-invalid-tangent-r1'},
};
/** Validate the immutable public release against the already-qualified runtime catalogue. */
async function readDefaultFurnishingsManifest(root){
  const {furnishingCatalogueEntry} = await import('@exhibitos/studio-contract');
  const {USER_ASSET_CATALOGUE} = await import('../packages/studio-contract/dist/user-asset-catalogue.js');
  const manifestPath=join(root,'manifest.json');
  if(await checkedSource(manifestPath,'file')!==manifestPath)fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
  const manifestSize=(await lstat(manifestPath)).size;
  if(!Object.values(DEFAULT_FURNISHINGS_RELEASES).some(release=>release.bytes===manifestSize))fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
  const bytes=await readFile(manifestPath),digest=createHash('sha256').update(bytes).digest('hex');
  const match=Object.entries(DEFAULT_FURNISHINGS_RELEASES).find(([,release])=>release.manifestSHA256===digest&&release.bytes===bytes.length);
  if(!match)fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
  const [bundleVersion,release]=match;
  const articulatedBundle=articulatedReleases.includes(bundleVersion);
  const version=articulatedBundle?'1.17.0':bundleVersion;
  const manifest=JSON.parse(bytes.toString('utf8'));
  const hosts={...DEFAULT_FURNISHINGS_HOSTS,
    ...(wheatReleases.includes(bundleVersion)?{[DEFAULT_WHEAT_FRAME_ID]:'artwork-frame'}:{}),
    ...(['1.21.0','1.22.0'].includes(bundleVersion)?Object.fromEntries(packagedWorkspaceHosts.map(item=>[item.catalogId,item.hostKind])):{}),
    ...(oakBenchReleases.includes(bundleVersion)?{[DEFAULT_OAK_BENCH_ID]:'bench'}:{}),...(articulatedBundle?{[DEFAULT_ARTICULATED_SPOT_ID]:'light'}:{}),...(['1.16.0','1.17.0'].includes(version)?{[DEFAULT_DARK_TRACK_ID]:'ceiling-rail'}:{}),...(version==='1.17.0'?{[DEFAULT_RECTANGLE_TRACK_ID]:'ceiling-rail',[DEFAULT_FIXED64_SPOT_ID]:'light'}:{}),...(['1.15.0','1.16.0','1.17.0'].includes(version)?{[DEFAULT_BENCH_V6_ID]:'bench'}:{}),...(['1.14.0','1.15.0','1.16.0','1.17.0'].includes(version)?{[DEFAULT_CLEAR_HOOD_ID]:'display-case'}:{}),...(['1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'].includes(version)?{'linear-track':'ceiling-rail'}:{}),
    ...(['1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'].includes(version)?Object.fromEntries(additionalInstalledFrames.map(frame=>[frame.catalogId,'artwork-frame'])):{}),
    ...(['1.11.0','1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'].includes(version)?{'recessed-downlight':'light'}:{}),
    ...(version!=='1.0.0'?{[DEFAULT_FRAME_ID]:'artwork-frame'}:{}),
    ...(DEFAULT_WORKSPACE_RELEASES.includes(version)?DEFAULT_WORKSPACE_ORIGINALS:{}),
    ...(DEFAULT_EXIT_RELEASES.includes(version)?DEFAULT_EXIT_ORIGINALS:{}),
    ...(['1.5.0','1.6.0','1.7.0','1.8.0','1.9.0','1.10.0','1.11.0','1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'].includes(version)?{[DEFAULT_SCULPTURE_BENCH_ID]:'bench'}:{}),
    ...(['1.6.0','1.7.0','1.8.0','1.9.0','1.10.0','1.11.0','1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'].includes(version)?DEFAULT_PORTAL_ORIGINALS:{}),
    ...(['1.7.0','1.8.0','1.9.0','1.10.0','1.11.0','1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'].includes(version)?{[DEFAULT_COMPACT_STAND_ID]:'info-stand'}:{}),
    ...(['1.8.0','1.9.0','1.10.0','1.11.0','1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'].includes(version)?{'museum-wallwasher':'light'}:{}),
    ...(['1.9.0','1.10.0','1.11.0','1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'].includes(version)?{'museum-wallwasher-rear-relief':'light'}:{}),
    ...(['1.10.0','1.11.0','1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'].includes(version)?{[DEFAULT_REFINED_SCULPTURE_BENCH_ID]:'bench'}:{}),
  };
  if(manifest.schema!=='org.exhibitos.default-furnishings/v1'||manifest.bundleVersion!==bundleVersion||!Array.isArray(manifest.assets)||manifest.assets.length!==Object.keys(hosts).length)fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
  const seen=new Set();
  for(const item of manifest.assets){
    const id=item.catalogId;
    if(!Object.hasOwn(hosts,id)||seen.has(id))fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
    seen.add(id);
    const installedDefault=id===DEFAULT_WHEAT_FRAME_ID?wheatFrame:
      bundleVersion==='1.22.0'&&id===DEFAULT_BENCH_V6_ID?catalogue122Bench:installedHostEntries.get(id);
    if(installedDefault){
      const {descriptor,path,notice}=installedDefault;
      const expected={catalogId:id,catalogVersion:installedDefault.catalogVersion??descriptor.version,name:descriptor.name,hostKind:hosts[id],
        model:{path,...descriptor.model},rights:{licenseId:descriptor.rights.licenseId,notice},
        provenance:{sourceSha256:descriptor.model.sha256,recipe:'original-v1'},workspaceFurnishing:descriptor};
      if(!isDeepStrictEqual(item,expected))fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
      continue;
    }
    if(id===DEFAULT_OAK_BENCH_ID){if(!isDeepStrictEqual(item,DEFAULT_OAK_BENCH_ENTRY))fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');continue;}
    if(id===DEFAULT_RECTANGLE_TRACK_ID){if(!isDeepStrictEqual(item,DEFAULT_RECTANGLE_TRACK_ENTRY))fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');continue;}
    if(Object.hasOwn(DEFAULT_EXIT_ORIGINALS,id)||id===DEFAULT_SCULPTURE_BENCH_ID||id===DEFAULT_REFINED_SCULPTURE_BENCH_ID||id===DEFAULT_CLEAR_HOOD_ID||id===DEFAULT_BENCH_V6_ID){
      const path='assets/furnishings/'+defaultFurnishingDirectory(id)+'/'+id;
      const preparedSign=hasPreparedExitSign(version)&&id==='exit-pictogram-sign';
      const provenance=item.provenance;
      if(item.catalogVersion!==(preparedSign?2:1)||item.hostKind!==hosts[id]||
        item.model?.path!==path+'/model.glb'||item.model.mime!=='model/gltf-binary'||
        item.rights?.licenseId!=='CC0-1.0'||item.rights.notice?.path!==path+'/LICENSE-NOTICE.txt')
        fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
      if(preparedSign){
        const source=provenance?.source;
        if(provenance?.recipe!=='normalize-legacy-sign-texture-r1'||
          provenance.sourceSha256!==DEFAULT_EXIT_SIGN_SOURCE.sha256||
          source?.path!==DEFAULT_EXIT_SIGN_SOURCE.path||source.bytes!==DEFAULT_EXIT_SIGN_SOURCE.bytes||source.sha256!==DEFAULT_EXIT_SIGN_SOURCE.sha256||
          item.model.sha256===source.sha256)
          fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
      }else if(provenance?.sourceSha256!==item.model.sha256||provenance?.recipe!=='original-v1'){
        fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
      }
      continue;
    }
    const addedFrame=['1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'].includes(version)?additionalInstalledFrames.find(frame=>frame.catalogId===id):undefined;
    if(addedFrame&&(!isDeepStrictEqual(item.workspaceFurnishing,addedFrame.descriptor)||!isDeepStrictEqual(item.provenance?.sourceNotice,addedFrame.custodyFiles[0])||!isDeepStrictEqual(item.thumbnail,addedFrame.thumbnail)))fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
    const workspaceOriginal=['1.16.0','1.17.0'].includes(version)&&id===DEFAULT_DARK_TRACK_ID||['1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'].includes(version)&&id==='linear-track'||Object.hasOwn(DEFAULT_WORKSPACE_ORIGINALS,id)||Object.hasOwn(DEFAULT_PORTAL_ORIGINALS,id)||id===DEFAULT_COMPACT_STAND_ID;
    const entry=addedFrame?installedFrameEntry(addedFrame):workspaceOriginal?USER_ASSET_CATALOGUE.find(asset=>asset.id===id):id===DEFAULT_FRAME_ID?DEFAULT_FRAME_ENTRY:furnishingCatalogueEntry(id);
    const model=item.model,notice=item.rights?.notice;
    // The pinned release carries its own distribution notices for these originals.
    if(!entry||item.catalogVersion!==entry.version||item.hostKind!==hosts[id]||model?.path!==entry.path||model.mime!==entry.mime||model.bytes!==entry.bytes||model.sha256!==entry.sha256||item.rights?.licenseId!==entry.rights.licenseId||notice?.path!==entry.rights.noticePath||(!workspaceOriginal&&(notice.bytes!==entry.rights.noticeBytes||notice.sha256!==entry.rights.noticeSha256))||item.provenance?.sourceSha256!==entry.provenance.sourceSha256||item.provenance?.recipe!==entry.provenance.recipe)fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
  }
  return {release,manifest,bytes};
}
export async function verifyDefaultFurnishingsManifest(root){
  const {release}=await readDefaultFurnishingsManifest(root);
  return {commit:release.commit,manifestSHA256:release.manifestSHA256};
}
export async function checkedDefaultFurnishingsRoot(root){
  if(typeof root!=='string'||!isAbsolute(root)||resolve(root)!==root)fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
  const canonical=await checkedSource(root,'directory');if(canonical!==root)fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('GIT_')));
  let top,commit;try{top=await command('/usr/bin/git',['--no-replace-objects','rev-parse','--show-toplevel'],{cwd:root,capture:true,env});commit=await command('/usr/bin/git',['--no-replace-objects','rev-parse','HEAD^{commit}'],{cwd:root,capture:true,env});}catch{fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');}
  const release=await verifyDefaultFurnishingsManifest(root);
  if(top!==root||commit!==release.commit)fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
  return {root:canonical,...release};
}
/** A new runtime must select the matched 1.21 release before any
 * build. Older release verification/copy remains available for immutable audits. */
export async function requireCurrentFurnishingsRelease(root){
  return requirePinnedFurnishingsRelease(root,DEFAULT_FURNISHINGS_RELEASES['1.21.0']);
}
export async function requireGpuModelPreparationFurnishingsRelease(root){
  return requirePinnedFurnishingsRelease(root,DEFAULT_FURNISHINGS_RELEASES['1.7.0']);
}
async function requirePinnedFurnishingsRelease(root,expected){
  if(typeof root!=='string'||!isAbsolute(root)||resolve(root)!==root)fail('NATIVE_PACKAGE_FURNISHING_UNSUPPORTED');
  if(await checkedSource(root,'directory')!==root)fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
  const path=join(root,'manifest.json');if(await checkedSource(path,'file')!==path||(await lstat(path)).size!==expected.bytes||await hash(path)!==expected.manifestSHA256)fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
  const env=Object.fromEntries(Object.entries(process.env).filter(([key])=>!key.startsWith('GIT_')));
  const top=await command('/usr/bin/git',['--no-replace-objects','rev-parse','--show-toplevel'],{cwd:root,capture:true,env}),commit=await command('/usr/bin/git',['--no-replace-objects','rev-parse','HEAD^{commit}'],{cwd:root,capture:true,env});
  if(top!==root||commit!==expected.commit)fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
}
function furnishingCopyFiles(id, model, rights, custody) {
  const host = installedHostEntries.get(id);
  const directory = host ? dirname(host.path) : `assets/furnishings/${defaultFurnishingDirectory(id)}/${id}`;
  if (rights.licenseId !== 'CC0-1.0' || model.path !== directory + '/model.glb' ||
      rights.notice.path !== directory + '/LICENSE-NOTICE.txt' ||
      custody.some(file => dirname(file.path) !== directory)) fail('NATIVE_PACKAGE_FURNISHING_INVALID');
  return [model, rights.notice, ...custody].map(({path, bytes, sha256}) => ({path, bytes, sha256}));
}

function reviewedFurnishingCopyPlan(items, supported, catalogueEntry) {
  return items.map(item => {
    const {catalogId: id, model, rights, provenance} = item;
    const installedFrame = additionalInstalledFrames.find(frame => frame.catalogId === id);
    const custody = [...(installedFrame ? installedFrameEntry(installedFrame).preparation.files :
      Object.hasOwn(supported, id) ? catalogueEntry(id).preparation?.files ?? [] : [])];
    // These acquired originals are sealed separately from the installed render models.
    if (id === DEFAULT_FRAME_ID) custody.push({path: DEFAULT_FRAME_ROOT + '/source.glb', bytes: 101768, sha256: provenance.sourceSha256});
    if (id === DEFAULT_OAK_BENCH_ID) custody.push(DEFAULT_OAK_BENCH_SOURCE);
    if (id === 'exit-pictogram-sign' && provenance.recipe === 'normalize-legacy-sign-texture-r1') custody.push(DEFAULT_EXIT_SIGN_SOURCE);
    return {id, version:item.catalogVersion, descriptorSha256:createHash('sha256').update(JSON.stringify(item)).digest('hex'),
      files:furnishingCopyFiles(id, model, rights, custody)};
  });
}

export async function reviewedDefaultCatalogueReleasePlan(root) {
  const {SUPPORTED_FURNISHINGS, furnishingCatalogueEntry} = await import('@exhibitos/studio-contract');
  const git = await checkedDefaultFurnishingsRoot(root);
  const {release, manifest, bytes} = await readDefaultFurnishingsManifest(root);
  if (git.commit !== release.commit || git.manifestSHA256 !== release.manifestSHA256) fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
  return {release, manifest, bytes, items:reviewedFurnishingCopyPlan(manifest.assets, SUPPORTED_FURNISHINGS, furnishingCatalogueEntry)};
}

export async function copyNativeFurnishings(sourceRoot, platformRoot, release) {
  const {SUPPORTED_FURNISHINGS, furnishingCatalogueEntry} = await import('@exhibitos/studio-contract');
  const functionalIds = ['backless-oak-bench', 'museum-track-spot', 'gallery-open-portal', 'rectangular-plinth','museum-wallwasher','museum-wallwasher-rear-relief','sculpture-bench-refined','recessed-downlight',DEFAULT_FIXED64_SPOT_ID,DEFAULT_ARTICULATED_SPOT_ID];
  if (Object.keys(SUPPORTED_FURNISHINGS).length !== functionalIds.length || functionalIds.some(id => !Object.hasOwn(SUPPORTED_FURNISHINGS, id))) fail('NATIVE_PACKAGE_FURNISHING_UNSUPPORTED');
  const articulatedRelease=isDefaultRelease(release,articulatedReleases);
  const inheritedRelease=articulatedRelease?DEFAULT_FURNISHINGS_RELEASES['1.17.0']:release;
  const ids=functionalIds.filter(id=>!release||(id===DEFAULT_ARTICULATED_SPOT_ID?articulatedRelease:id===DEFAULT_FIXED64_SPOT_ID?isDefaultRelease(inheritedRelease,['1.17.0']):id==='recessed-downlight'?isDefaultRelease(inheritedRelease,['1.11.0','1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0']):id==='sculpture-bench-refined'?isDefaultRelease(inheritedRelease,['1.10.0','1.11.0','1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0']):id==='museum-wallwasher-rear-relief'?isDefaultRelease(inheritedRelease,['1.9.0','1.10.0','1.11.0','1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0']):id==='museum-wallwasher'?isDefaultRelease(inheritedRelease,['1.8.0','1.9.0','1.10.0','1.11.0','1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0']):true));
  const includesExitOriginals=isDefaultRelease(inheritedRelease,DEFAULT_EXIT_RELEASES);
  const includesWorkspaceOriginals=isDefaultRelease(inheritedRelease,DEFAULT_WORKSPACE_RELEASES);
  const bundled=includesWorkspaceOriginals?await readDefaultFurnishingsManifest(sourceRoot):undefined;
  const inheritedVersion=articulatedRelease?'1.17.0':bundled?.manifest.bundleVersion;
  if(bundled&&bundled.release.manifestSHA256!==release.manifestSHA256)fail('NATIVE_PACKAGE_FURNISHING_RELEASE_INVALID');
  if(includesWorkspaceOriginals||release?.manifestSHA256===DEFAULT_FURNISHINGS_RELEASES['1.1.0'].manifestSHA256)ids.push(DEFAULT_FRAME_ID);
  if(bundled)ids.push(...Object.keys(DEFAULT_WORKSPACE_ORIGINALS));
  if(oakBenchReleases.includes(bundled?.manifest.bundleVersion))ids.push(DEFAULT_OAK_BENCH_ID);
  if(wheatReleases.includes(bundled?.manifest.bundleVersion))ids.push(DEFAULT_WHEAT_FRAME_ID);
  if(['1.21.0','1.22.0'].includes(bundled?.manifest.bundleVersion))ids.push(...installedHostEntries.keys());
  if(['1.15.0','1.16.0','1.17.0'].includes(inheritedVersion))ids.push(DEFAULT_BENCH_V6_ID);
  if(['1.16.0','1.17.0'].includes(inheritedVersion))ids.push(DEFAULT_DARK_TRACK_ID);
  if(inheritedVersion==='1.17.0')ids.push(DEFAULT_RECTANGLE_TRACK_ID);
  if(['1.14.0','1.15.0','1.16.0','1.17.0'].includes(inheritedVersion))ids.push(DEFAULT_CLEAR_HOOD_ID);
  if(['1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'].includes(inheritedVersion))ids.push('linear-track');
  if(['1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'].includes(inheritedVersion))ids.push(...additionalInstalledFrames.map(frame=>frame.catalogId));
  if(includesExitOriginals)ids.push(...Object.keys(DEFAULT_EXIT_ORIGINALS));
  if(['1.5.0','1.6.0','1.7.0','1.8.0','1.9.0','1.10.0','1.11.0','1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'].includes(inheritedVersion))ids.push(DEFAULT_SCULPTURE_BENCH_ID);
  if(['1.6.0','1.7.0','1.8.0','1.9.0','1.10.0','1.11.0','1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'].includes(inheritedVersion))ids.push(...Object.keys(DEFAULT_PORTAL_ORIGINALS));
  if(['1.7.0','1.8.0','1.9.0','1.10.0','1.11.0','1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'].includes(inheritedVersion))ids.push(DEFAULT_COMPACT_STAND_ID);
  const seen = new Set();
  for (const id of ids) {
    const exitOriginal=includesExitOriginals&&Object.hasOwn(DEFAULT_EXIT_ORIGINALS,id);
    const workspaceOriginal=bundled&&(id===DEFAULT_OAK_BENCH_ID||id===DEFAULT_RECTANGLE_TRACK_ID||id===DEFAULT_DARK_TRACK_ID||id===DEFAULT_BENCH_V6_ID||id===DEFAULT_CLEAR_HOOD_ID||id==='linear-track'||exitOriginal||Object.hasOwn(DEFAULT_WORKSPACE_ORIGINALS,id)||Object.hasOwn(DEFAULT_PORTAL_ORIGINALS,id)||id===DEFAULT_SCULPTURE_BENCH_ID||id===DEFAULT_REFINED_SCULPTURE_BENCH_ID||id===DEFAULT_COMPACT_STAND_ID)?bundled.manifest.assets.find(item=>item.catalogId===id):undefined;
    const installedHost=installedHostEntries.get(id);
    const installedDefault=id===DEFAULT_WHEAT_FRAME_ID?wheatFrame:installedHost;
    const legacyFrame=['1.12.0','1.13.0','1.14.0','1.15.0','1.16.0','1.17.0'].includes(inheritedVersion)?additionalInstalledFrames.find(frame=>frame.catalogId===id):undefined;
    const packagedFurnishing=installedDefault??legacyFrame;
    const entry = packagedFurnishing?installedFrameEntry(packagedFurnishing):workspaceOriginal?{...workspaceOriginal.model,rights:{
      licenseId:workspaceOriginal.rights.licenseId,
      noticePath:workspaceOriginal.rights.notice.path,noticeBytes:workspaceOriginal.rights.notice.bytes,noticeSha256:workspaceOriginal.rights.notice.sha256,
    }}:id===DEFAULT_FRAME_ID?DEFAULT_FRAME_ENTRY:furnishingCatalogueEntry(id);
    if (entry.rights.licenseId !== 'CC0-1.0') fail('NATIVE_PACKAGE_FURNISHING_INVALID');
    const custody=id===DEFAULT_OAK_BENCH_ID?[DEFAULT_OAK_BENCH_SOURCE]:(entry.preparation?.files??[]),extraPaths=new Set(custody.map(file=>file.path));
    const files = [[entry.path, entry.bytes, entry.sha256], [entry.rights.noticePath, entry.rights.noticeBytes, entry.rights.noticeSha256],...custody.map(file=>[file.path,file.bytes,file.sha256])];
    // Seal the acquired source separately. The frame API resolves model.glb only.
    const preparedSign=id==='exit-pictogram-sign'&&hasPreparedExitSign(inheritedVersion);
    if(id===DEFAULT_FRAME_ID)files.push([DEFAULT_FRAME_ROOT+'/source.glb',101768,entry.provenance.sourceSha256]);
    if(preparedSign)files.push([DEFAULT_EXIT_SIGN_SOURCE.path,DEFAULT_EXIT_SIGN_SOURCE.bytes,DEFAULT_EXIT_SIGN_SOURCE.sha256]);
    const assetDirectory=installedHost?dirname(installedHost.path)+ '/':`assets/furnishings/${defaultFurnishingDirectory(id)}/${id}/`;
    for (const [path, bytes, sha256] of files) {
      if (typeof path !== 'string' || !path.startsWith(assetDirectory)
          || (!['model.glb','LICENSE-NOTICE.txt'].includes(path.split('/').at(-1))&&path!==DEFAULT_FRAME_ROOT+'/source.glb'&&!(preparedSign&&path===DEFAULT_EXIT_SIGN_SOURCE.path)&&!extraPaths.has(path)) || path.includes('..') || path.includes('\\')
          || seen.has(path) || !Number.isSafeInteger(bytes) || bytes <= 0 || !/^[a-f0-9]{64}$/.test(sha256)) fail('NATIVE_PACKAGE_FURNISHING_INVALID');
      seen.add(path);
      const input = join(sourceRoot, path), canonical = await checkedSource(input, 'file');
      const stat = await lstat(input);
      if (canonical !== input || stat.size !== bytes || await hash(input) !== sha256) fail('NATIVE_PACKAGE_FURNISHING_INVALID');
      const output = join(platformRoot, path);
      await copy(input, output);
      const copied = await lstat(output);
      if (!copied.isFile() || copied.isSymbolicLink() || copied.size !== bytes || await hash(output) !== sha256) fail('NATIVE_PACKAGE_FURNISHING_INVALID');
    }
  }
  if(bundled)await writeFile(join(platformRoot,'assets/furnishings/default-manifest.json'),bundled.bytes,{flag:'wx',mode:0o600});
}
async function inventory(root, path = root) {
  const entries = [];
  for (const name of (await readdir(path)).sort()) {
    const full = join(path, name), stat = await lstat(full), key = relative(root, full);
    if (stat.isSymbolicLink()) {
      // npm workspace aliases and vendor dylib aliases must remain internal.
      const target = await realpath(full);
      if (target !== root && !target.startsWith(root + '/')) fail('NATIVE_PACKAGE_EXTERNAL_LINK');
      entries.push({path: key, link: relative(dirname(full), target)});
    } else if (stat.isDirectory()) entries.push(...await inventory(root, full));
    else if (stat.isFile()) entries.push({path: key, bytes: stat.size, sha256: await hash(full), executable: Boolean(stat.mode & 0o111)});
    else fail('NATIVE_PACKAGE_FILE_INVALID');
  }
  return entries;
}

// The managed app uses UTF-8 PostgreSQL, PL/pgSQL and built-in text search.
// Keep the supplier tree intact. Selection affects only a NEW package, and is
// explicit so older full validation copies retain their original behavior.
export function postgresRuntimeSelection(profile = 'validation-full') {
  if (profile === 'validation-full') return {profile, files: [], trees: [], supportedExtensions: null};
  if (profile !== 'managed-core-v1') fail('NATIVE_PACKAGE_POSTGRES_PROFILE_INVALID');
  const libraries = [
    'libpq.5.dylib', 'libpq.dylib', 'libcrypto.3.dylib', 'libcrypto.dylib',
    'libssl.3.dylib', 'libssl.dylib',
    ...['icudata', 'icui18n', 'icuuc'].flatMap(name => [`lib${name}.77.1.dylib`, `lib${name}.77.dylib`, `lib${name}.dylib`]),
    'liblz4.1.10.0.dylib', 'liblz4.1.dylib', 'liblz4.dylib',
    'libzstd.1.5.7.dylib', 'libzstd.1.dylib', 'libzstd.dylib',
    'libxml2.16.dylib', 'libxml2.dylib'
  ];
  const data = ['errcodes.txt', 'information_schema.sql', 'pg_hba.conf.sample',
    'pg_ident.conf.sample', 'pg_service.conf.sample', 'postgres.bki',
    'postgresql.conf.sample', 'psqlrc.sample', 'snowball_create.sql',
    'sql_features.txt', 'system_constraints.sql', 'system_functions.sql', 'system_views.sql'];
  return {profile, supportedExtensions: ['plpgsql'], files: [
    ...['postgres', 'initdb', 'pg_isready', 'psql', 'createdb', 'pg_dump', 'pg_restore'].map(name => `bin/${name}`),
    ...libraries.map(name => `lib/${name}`),
    'lib/postgresql/plpgsql.dylib', 'lib/postgresql/dict_snowball.dylib',
    ...data.map(name => `share/postgresql/${name}`),
    'share/postgresql/extension/plpgsql.control', 'share/postgresql/extension/plpgsql--1.0.sql',
    'share/doc/postgresql/html/legalnotice.html', 'share/icu/77.1/LICENSE',
    'include/lz4.h', 'include/unicode/uvernum.h'
  ], trees: ['share/postgresql/tsearch_data', 'share/postgresql/timezone', 'share/postgresql/timezonesets']};
}
async function copyPostgres(postgresRoot, root, selection) {
  if (selection.profile === 'validation-full') return copy(postgresRoot, join(root, 'postgres'));
  const selected = new Set(selection.files);
  for (const path of selection.files) {
    const from = join(postgresRoot, path), stat = await lstat(from), target = await realpath(from);
    if ((!stat.isFile() && !stat.isSymbolicLink()) || !target.startsWith(postgresRoot + '/')) fail('NATIVE_PACKAGE_POSTGRES_PROFILE_INVALID');
    if (stat.isSymbolicLink() && !selected.has(relative(postgresRoot, target))) fail('NATIVE_PACKAGE_POSTGRES_PROFILE_INVALID');
    await copy(from, join(root, 'postgres', path));
  }
  for (const path of selection.trees) {
    await checkedSource(join(postgresRoot, path), 'directory');
    await copy(join(postgresRoot, path), join(root, 'postgres', path));
  }
}

export async function copyNativeOwnerSupport(sourceRoot,platformRoot){
 for(const name of ['native-owner-channel.mjs','native-hayes-owner-channel.mjs','native-owner-frames.mjs','native-model-adoption-owner-channel.mjs'])await copy(join(sourceRoot,'scripts',name),join(platformRoot,'scripts',name));
}
export async function copyNativeFurnishingSupport(sourceRoot,platformRoot){
 for(const name of ['native-workspace-furnishing-lease.mjs','native-workspace-furnishing-fd.mjs','native-workspace-furnishing-admission.mjs','native-workspace-furnishing-ordinary-assertion.mjs','native-workspace-furnishing-recovery.mjs'])await copy(join(sourceRoot,'scripts',name),join(platformRoot,'scripts',name));
}
export async function copyWorkspaceFurnishingThumbnailSelectedFiles(sourceRoot,platformRoot,tracked,selected){
 if(typeof selected!=='boolean')fail('NATIVE_PACKAGE_INPUT_INVALID');if(!selected)return;
 await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,'database/native-workspace-furnishing-thumbnail/'+WORKSPACE_FURNISHING_THUMBNAIL_MIGRATION,WORKSPACE_FURNISHING_THUMBNAIL_SHA256);
 await writeFile(join(platformRoot,'scripts',WORKSPACE_FURNISHING_THUMBNAIL_MARKER),WORKSPACE_FURNISHING_THUMBNAIL_CAPABILITY,{flag:'wx',mode:0o600});
}
export async function copyCurrentImageThumbnailSelectedFiles(sourceRoot,platformRoot,tracked,selected){
 if(typeof selected!=='boolean')fail('NATIVE_PACKAGE_INPUT_INVALID');if(!selected)return;
 await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,'database/native-current-image-thumbnail/'+CURRENT_IMAGE_THUMBNAIL_MIGRATION,CURRENT_IMAGE_THUMBNAIL_SHA256);
 await writeFile(join(platformRoot,'scripts',CURRENT_IMAGE_THUMBNAIL_MARKER),CURRENT_IMAGE_THUMBNAIL_CAPABILITY,{flag:'wx',mode:0o600});
}
// Fixed signed source build, independent of the historical vendor recipe.
export const GPU_MODEL_ENCODER_PACKAGE=Object.freeze({
 runtimePrefix:'tools/ktx-4.4.2-noetc',
 executable:Object.freeze({path:'bin/toktx',bytes:993520,sha256:'4ec0c7fa5f123e91f8e2adb21c1b94e7119a0f396f11cc8fd747459b2a51620c',mode:0o755}),
 library:Object.freeze({path:'lib/libktx.4.4.2.dylib',bytes:2454960,sha256:'e2f8115a77cf2c1e375210d3687f487a4e54f0cde803060cb1c4085427f3d393',mode:0o755}),
 components:Object.freeze({path:'licenses/COMPONENTS.json',bytes:5829,sha256:'184d18446feb6774ebc8e94f632290a3355079164e2d1102accd1f2561a307e3',mode:0o644}),
 links:Object.freeze({'lib/libktx.4.dylib':'libktx.4.4.2.dylib','lib/libktx.dylib':'libktx.4.dylib'}),
});
const GPU_REQUIRED_PARENT_FLAGS=['normalOexSelected','privateStaticEditor','workspaceMaterialSelected','workspaceImportSelected','workspaceWallImportSelected','workspaceFurnishingSelected','workspaceFurnishingWriterSelected','workspaceFurnishingPublicationSelected','workspaceMaterialPublicationSelected','workspaceMaterialMultimapSelected','workspaceFurnishingStoolSelected','workspaceFurnishingRoomVisualSelected','workspaceFurnishingArtworkFrameSelected','workspaceFurnishingArtworkFrameModelsSelected','workspaceArtworkFramePreparationSelected','workspacePortalFinishSelected','hayesOriginalSelected','hayesDispositionSelected','hayesReleaseSelected','modelPreparationSelected'];
const GPU_FORBIDDEN_FLAGS=['freshOexValidation','workspaceFurnishingSelectedImport','workspaceMaterialSelectedImport','workspaceMaterialMultimapSelectedImport','modelAdoptionSelected','modelAdoptionCarriedTargetSelected','catalog045PreReadyPreservation','catalog045PreReadyHayesPreservation','freshImageSelected','largeModelSelected','largeModelRecoverySelected','infoStandPreparationSelected','workspaceFurnishingThumbnailsSelected','hayesReleaseProbeSelected','hayesDispositionProbeSelected','hayesSessionProbeSelected'];
/** One explicit 45+049 family. It never widens the default/050 producer. */
export function assertGpuModelPreparationPackageOptions(options){
 const {gpuModelPreparationSelected=false,gpuModelEncoderRoot}=options;
 if(typeof gpuModelPreparationSelected!=='boolean'||!gpuModelPreparationSelected&&gpuModelEncoderRoot!==undefined)fail('NATIVE_PACKAGE_INPUT_INVALID');
 if(!gpuModelPreparationSelected)return;
 if(GPU_REQUIRED_PARENT_FLAGS.some(key=>options[key]!==true)||GPU_FORBIDDEN_FLAGS.some(key=>options[key]!==undefined&&options[key]!==false)||options.postgresProfile!=='validation-full'||options.privateWheatQualification!=='2152f40102fc904b971a66fbedacaf6a157706c507ae59cb04c4ff6a886a6082'||typeof gpuModelEncoderRoot!=='string'||!isAbsolute(gpuModelEncoderRoot)||resolve(gpuModelEncoderRoot)!==gpuModelEncoderRoot)fail('NATIVE_PACKAGE_INPUT_INVALID');
}
/** No execution or signing: read exact already-signed binaries and notices. */
export async function verifyGpuModelEncoderPackageRoot(root){
 try{
  if(typeof root!=='string'||!isAbsolute(root)||resolve(root)!==root||await checkedSource(root,'directory')!==root)fail('NATIVE_PACKAGE_GPU_ENCODER_INVALID');
  const checked=async record=>{
   const path=join(root,record.path),stat=await lstat(path);
   if(await checkedSource(path,'file')!==path||stat.uid!==process.getuid?.()||stat.nlink!==1||(stat.mode&0o7777)!==record.mode||stat.size!==record.bytes||await hash(path)!==record.sha256)fail('NATIVE_PACKAGE_GPU_ENCODER_INVALID');
  };
  for(const record of [GPU_MODEL_ENCODER_PACKAGE.executable,GPU_MODEL_ENCODER_PACKAGE.library,GPU_MODEL_ENCODER_PACKAGE.components])await checked(record);
  const components=JSON.parse(await readFile(join(root,GPU_MODEL_ENCODER_PACKAGE.components.path),'utf8'));
  if(components.sourceCommit!=='4d6fc70eaf62ad0558e63e8d97eb9766118327a6'||!Array.isArray(components.noticeFiles)||components.noticeFiles.length!==21)fail('NATIVE_PACKAGE_GPU_ENCODER_INVALID');
  const files=[GPU_MODEL_ENCODER_PACKAGE.executable,GPU_MODEL_ENCODER_PACKAGE.library,GPU_MODEL_ENCODER_PACKAGE.components],seen=new Set(files.map(record=>record.path));
  for(const record of components.noticeFiles){
   if(typeof record.path!=='string'||!/^licenses\/[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(record.path)||record.path.split('/').some(part=>part==='.'||part==='..')||seen.has(record.path)||!Number.isSafeInteger(record.bytes)||record.bytes<1||record.bytes>65536||!/^[a-f0-9]{64}$/.test(record.sha256))fail('NATIVE_PACKAGE_GPU_ENCODER_INVALID');
   seen.add(record.path);const file={path:record.path,bytes:record.bytes,sha256:record.sha256,mode:0o644};await checked(file);files.push(file);
  }
  for(const [path,target]of Object.entries(GPU_MODEL_ENCODER_PACKAGE.links)){
   const full=join(root,path),stat=await lstat(full);
   if(!stat.isSymbolicLink()||stat.uid!==process.getuid?.()||await readlink(full)!==target||await realpath(full)!==join(root,GPU_MODEL_ENCODER_PACKAGE.library.path))fail('NATIVE_PACKAGE_GPU_ENCODER_INVALID');seen.add(path);
  }
  const directories=new Set([...seen].flatMap(path=>path.split('/').slice(0,-1).map((_,i)=>path.split('/').slice(0,i+1).join('/'))));
  async function walk(path,prefix=''){
   const stat=await lstat(path);if(await checkedSource(path,'directory')!==path||stat.uid!==process.getuid?.()||(stat.mode&0o7022)!==0)fail('NATIVE_PACKAGE_GPU_ENCODER_INVALID');
   for(const name of await readdir(path)){const rel=prefix+name;if(directories.has(rel))await walk(join(path,name),rel+'/');else if(!seen.delete(rel))fail('NATIVE_PACKAGE_GPU_ENCODER_INVALID');}
  }
  await walk(root);if(seen.size)fail('NATIVE_PACKAGE_GPU_ENCODER_INVALID');return {files,links:GPU_MODEL_ENCODER_PACKAGE.links};
 }catch{fail('NATIVE_PACKAGE_GPU_ENCODER_INVALID');}
}
export async function copyGpuModelPreparationSelectedFiles(sourceRoot,platformRoot,tracked,selected=false,encoderRoot){
 if(typeof selected!=='boolean'||!selected&&encoderRoot!==undefined)fail('NATIVE_PACKAGE_INPUT_INVALID');if(!selected)return;
 const parent=join(platformRoot,'scripts/native-model-preparation-capability-v1.json');
 if(await checkedSource(parent,'file')!==parent||await readFile(parent,'utf8')!==MODEL_PREPARATION_CAPABILITY)fail('NATIVE_PACKAGE_SOURCE_INVALID');
 const encoder=await verifyGpuModelEncoderPackageRoot(encoderRoot);
 await copyCheckedValidationFile(sourceRoot,platformRoot,tracked,'database/native-gpu-model-preparation/'+GPU_MODEL_PREPARATION_MIGRATION,GPU_MODEL_PREPARATION_SHA256);
 for(const name of ['native-gpu-model-preparation-bootstrap.mjs','native-gpu-model-runtime.mjs']){
  const path=join(sourceRoot,'scripts',name),input=await checkedSource(path,'file');if(input!==path)fail('NATIVE_PACKAGE_SOURCE_INVALID');const digest=await hash(input);await copy(input,join(platformRoot,'scripts',name));if(await hash(join(platformRoot,'scripts',name))!==digest)fail('NATIVE_PACKAGE_SOURCE_INVALID');
 }
 const target=join(platformRoot,GPU_MODEL_ENCODER_PACKAGE.runtimePrefix);await mkdir(target,{recursive:true,mode:0o700});
 for(const record of encoder.files)await copy(join(encoderRoot,record.path),join(target,record.path));
 for(const path of Object.keys(encoder.links))await copy(join(encoderRoot,path),join(target,path));
 await verifyGpuModelEncoderPackageRoot(target);
 await writeFile(join(platformRoot,'scripts',GPU_MODEL_PREPARATION_MARKER),GPU_MODEL_PREPARATION_CAPABILITY,{flag:'wx',mode:0o600});
}
const incumbentStudioInventorySha256 = '3d05b6939b4c1cc1b85c79c5eaa056aade06b68a3813db2bc75a60b6d1f3c104';
// The selected 058 successor preserves the exact accepted 057 contract bytes.
const quietOakFloorStudioInventorySha256 = '77cbbd39aef339276c71b6205d28241df8b636dc89911af85bc8372d68e40139';
// The paired inputs are reviewed independently. Config supplies their locations, not their trust digests.
const roomIndirectInputs = {
  sourceCommit: '5d12a28b346f19ee62266da27b25b6797a9c7a51',
  sourceTree: '2688713fe76b0c507734dcd2af64c7f2691df7df',
  studioSha256: '7c52c7684c6958b463fc8a15709edad4943eec2d3b983df9143493ac6b282818',
  viewerReceiptSha256: '46fbec6ddc2cbfd19f33da7407529eb5928b9b5c39ad06bea0023be76acff9c0',
  specSha256: ROOM_INDIRECT_OEX_SPEC_HASH,
  recipeSha256: '44691f360c33b934fc70952469d281c043b52b6ce3f2c6978feed442f72d6208',
};

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const roomIndirectRecipeFiles = ['prepare-room-indirect.mjs','room-indirect-irradiance.mjs'];
const studioInputError = 'NATIVE_PACKAGE_STUDIO_CONTRACT_INVALID';
const indirectInputError = 'NATIVE_PACKAGE_ROOM_INDIRECT_INPUT_INVALID';

async function readPinnedInventory(manifestPath, expectedSha256, code) {
  const manifest = await checkedSource(manifestPath, 'file');
  const bytes = await readFile(manifest);
  if (digest(bytes) !== expectedSha256) fail(code);
  return JSON.parse(bytes.toString('utf8'));
}

async function verifyFileInventory(root, expected, code) {
  const actual = await inventory(root);
  const normalized = actual.map(({executable, ...entry}) => {
    if (executable !== false || !entry.sha256) fail(code);
    return entry;
  }).sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  if (!isDeepStrictEqual(normalized, expected)) fail(code);
}

const ordinaryBakeInputError='NATIVE_PACKAGE_ORDINARY_BAKE_INPUT_INVALID';
const ordinaryBakeBuildRoots={
 api:'apps/api/dist',normal:'apps/web/dist',viewer:'apps/web/dist-static',studio:'packages/studio-contract/dist',
};

async function verifyOrdinaryBakeInputs(reference){
 if(!reference||Object.keys(reference).length!==2||typeof reference.path!=='string'||
    typeof reference.sha256!=='string'||!/^[a-f0-9]{64}$/.test(reference.sha256))fail(ordinaryBakeInputError);
 const path=await checkedSource(reference.path,'file');
 const stat=await lstat(path);
 if(stat.size<1||stat.size>2*1024*1024)fail(ordinaryBakeInputError);
 const receipt=await readPinnedInventory(path,reference.sha256,ordinaryBakeInputError);
 const git={cwd:source,capture:true};
 if(!receipt||Object.keys(receipt).length!==4||receipt.format!=='exhibitos-native-ordinary-bake-build-input-v1'||
    receipt.sourceCommit!==await command('/usr/bin/git',['rev-parse','HEAD'],git)||
    receipt.sourceTree!==await command('/usr/bin/git',['rev-parse','HEAD^{tree}'],git)||
    await command('/usr/bin/git',['status','--porcelain','--untracked-files=normal'],git)||!receipt.builds||
    Object.keys(receipt.builds).length!==Object.keys(ordinaryBakeBuildRoots).length)fail(ordinaryBakeInputError);
 for(const [role,relative] of Object.entries(ordinaryBakeBuildRoots)){
  const rows=receipt.builds[role];
  if(!Array.isArray(rows)||!rows.length)fail(ordinaryBakeInputError);
  await verifyFileInventory(join(source,relative),rows,ordinaryBakeInputError);
 }
 if(!receipt.builds.viewer.some(row=>row.path==='static.html')||
    !ordinaryBakeRolePaths.filter(path=>path.startsWith(ordinaryBakeBuildRoots.api+'/'))
     .every(path=>receipt.builds.api.some(row=>`${ordinaryBakeBuildRoots.api}/${row.path}`===path)))fail(ordinaryBakeInputError);
 return receipt;
}

async function installOrdinaryBakeRoles(root,expected){
 for(const [role,relative] of Object.entries(ordinaryBakeBuildRoots))
  await verifyFileInventory(join(root,relative),expected[role],ordinaryBakeInputError);
 const [{buildPrivateStaticShadowRenderer},{buildNativeStockPrimaryShadowPlan}]=await Promise.all([
  import('./build-private-static-shadow-renderer.mjs'),import('./build-native-stock-primary-shadow-plan.mjs'),
 ]);
 const renderer=await buildPrivateStaticShadowRenderer();
 const planner=await buildNativeStockPrimaryShadowPlan();
 for(const {path,bytes,sha256} of [renderer,planner]){
  const output=join(root,path);
  await mkdir(dirname(output),{recursive:true});
  await writeFile(output,bytes,{flag:'wx',mode:0o600});
  if(await hash(output)!==sha256)fail(ordinaryBakeInputError);
 }
 for(const name of ordinaryBakeWorkerFiles)await copy(join(source,'scripts',name),join(root,'scripts',name));
 await writeFile(join(root,ordinaryBakeMarker),ordinaryBakeMarkerBody,{flag:'wx',mode:0o600});
 return [renderer,planner].map(({path,bytes,sha256})=>({path,bytes:bytes.length,sha256}));
}

function verifyPackagedOrdinaryBakeRoles(files,expected,generated){
 for(const path of ordinaryBakeRolePaths){
  const entries=files.filter(entry=>entry.path===`platform/${path}`);
  const entry=entries[0];
  if(entries.length!==1||entry.executable!==false||entry.link!==undefined||!Number.isSafeInteger(entry.bytes)||entry.bytes<1||
     typeof entry.sha256!=='string'||!/^[a-f0-9]{64}$/.test(entry.sha256))fail(ordinaryBakeInputError);
 }
 for(const [role,relative] of Object.entries(ordinaryBakeBuildRoots)){
  const prefix=`platform/${relative}/`;
  const actual=files.filter(entry=>entry.path.startsWith(prefix)).map(({path,executable,...entry})=>{
   if(executable!==false||!entry.sha256)fail(ordinaryBakeInputError);
   return {path:path.slice(prefix.length),...entry};
  }).sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0);
  if(!isDeepStrictEqual(actual,expected[role]))fail(ordinaryBakeInputError);
 }
 for(const role of generated){
  const row=files.find(entry=>entry.path===`platform/${role.path}`);
  if(!row||row.bytes!==role.bytes||row.sha256!==role.sha256)fail(ordinaryBakeInputError);
 }
}

async function verifyArticulatedStudioContract(source, manifestPath, expectedSha256 = incumbentStudioInventorySha256) {
  const files = await readPinnedInventory(manifestPath, expectedSha256, studioInputError);
  await verifyFileInventory(join(source, 'packages/studio-contract/dist'), files, studioInputError);
  return files;
}

export async function verifyRoomIndirectPackageInputs(source, studioManifestPath, viewerReceiptPath, qualification) {
  const studio = await verifyArticulatedStudioContract(source, studioManifestPath, qualification.studioSha256);
  const receipt = await readPinnedInventory(viewerReceiptPath, qualification.viewerReceiptSha256, indirectInputError);
  const {buildInput, buildId, files} = receipt;
  if (receipt.format !== 'exhibitos-215-private-dual-entry-web-input-v1' ||
      buildInput?.sourceCommit !== qualification.sourceCommit || buildInput?.sourceTree !== qualification.sourceTree ||
      buildInput.target !== 'viewer' || buildInput.privateEditor !== true || receipt.stagingDiagnostics !== false ||
      receipt.specArtifactSha256 !== qualification.specSha256 ||
      buildInput.privateIndirectRecipe !== qualification.recipeSha256 || digest(JSON.stringify(buildInput)) !== buildId ||
      !Array.isArray(files) || receipt.studioContract?.rawSha256 !== qualification.studioSha256 ||
      receipt.studioContract.fileCount !== studio.length || digest(JSON.stringify(files)) !== receipt.inventorySha256)
    fail(indirectInputError);
  await verifyRoomIndirectRecipe(source, qualification.recipeSha256);
  const viewer = [...files].sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
  const staticRoot = join(source, 'apps/web/dist-static');
  await verifyFileInventory(staticRoot, viewer, indirectInputError);
  const paths = new Set(viewer.map(file => file.path));
  for (const entry of ['static.html', 'static-studio.html']) {
    const closure = receipt.entryClosure?.[entry];
    if (!Array.isArray(closure) || !closure.includes(entry) || !closure.every(path => paths.has(path))) fail(indirectInputError);
    const html = await readFile(join(staticRoot, entry), 'utf8');
    if (html.match(/<meta name="exhibitos-viewer-build-id" content="[a-f0-9]{64}">/g)?.join('') !==
        `<meta name="exhibitos-viewer-build-id" content="${buildId}">`) fail(indirectInputError);
  }
  const scripts = receipt.entryClosure['static.html'].filter(path => path.endsWith('.js'));
  const embeddedRecipe = await Promise.all(scripts.map(async path =>
    (await readFile(join(staticRoot, path))).includes(qualification.recipeSha256)));
  if (!embeddedRecipe.some(Boolean)) fail(indirectInputError);
  return {studio, viewer};
}

async function verifyRoomIndirectRecipe(root, expectedSha256) {
  const hashes = await Promise.all(roomIndirectRecipeFiles.map(name => hash(join(root, 'scripts', name))));
  if (digest(JSON.stringify(hashes)) !== expectedSha256) fail(indirectInputError);
}

export function assertHayesPreopenTerminalPackageSelection({hayesPreopenTerminalSelected,hayesReleaseSelected,workspaceFurnishingThumbnailsSelected,currentImageThumbnailSelected,benchAfterTerminalSelected=false,workspaceArtworkFramePreparationSelected,workspaceFurnishingRoomVisualSelected}){
  if(typeof benchAfterTerminalSelected!=='boolean'||benchAfterTerminalSelected&&
    ![hayesPreopenTerminalSelected,workspaceArtworkFramePreparationSelected,workspaceFurnishingRoomVisualSelected].every(value=>value===true))
    fail('NATIVE_PACKAGE_INPUT_INVALID');
  if(typeof hayesPreopenTerminalSelected!=='boolean'||hayesPreopenTerminalSelected&&
    ![hayesReleaseSelected,workspaceFurnishingThumbnailsSelected,currentImageThumbnailSelected].every(value=>value===true))
    fail('NATIVE_PACKAGE_INPUT_INVALID');
}

export async function packageNativeRuntime(destination, {defaultCatalogueBaseline, quietOakFloorManagerVersion, nodeBinary, nodeLicense, npmCLI, postgresRoot, postgresSourceReceipt, postgresProfile = 'validation-full', freshOexValidation = false, normalOexSelected = false, privateStaticEditor = false, workspaceMaterialSelected = false, workspaceImportSelected = false, workspaceWallImportSelected = false, workspaceFurnishingSelected = false, workspaceFurnishingWriterSelected = false, workspaceFurnishingPublicationSelected = false, workspaceFurnishingSelectedImport = false, workspaceMaterialPublicationSelected = false, workspaceMaterialSelectedImport = false, workspaceMaterialMultimapSelected = false, workspaceMaterialMultimapSelectedImport = false, workspaceFurnishingStoolSelected = false, workspaceFurnishingRoomVisualSelected = false, workspaceFurnishingArtworkFrameSelected = false, workspaceFurnishingArtworkFrameModelsSelected = false, workspaceArtworkFramePreparationSelected = false, workspacePortalFinishSelected = false, hayesOriginalSelected = false, hayesDispositionSelected = false, hayesReleaseSelected = false, hayesPreopenTerminalSelected = false, benchAfterTerminalSelected = false, modelPreparationSelected = false, modelAdoptionSelected = false, modelAdoptionCarriedTargetSelected = false, catalog045PreReadyPreservation = false, catalog045PreReadyHayesPreservation = false, freshImageSelected = false, largeModelSelected = false, largeModelRecoverySelected = false, infoStandPreparationSelected = false, workspaceFurnishingThumbnailsSelected = false, currentImageThumbnailSelected = false, gpuModelPreparationSelected = false, gpuModelEncoderRoot, hayesReleaseProbeSelected = false, hayesDispositionProbeSelected = false, hayesSessionProbeSelected = false, defaultFurnishingsRoot, qualifiedStudioContractManifest, qualifiedRoomIndirectViewerReceipt, privateWheatQualification, qualifiedOrdinaryBakeInputs}) {
  if(qualifiedOrdinaryBakeInputs!==undefined&&(qualifiedRoomIndirectViewerReceipt!==undefined||
     qualifiedStudioContractManifest!==undefined||!normalOexSelected||!workspaceFurnishingWriterSelected||
     freshOexValidation||workspaceFurnishingSelectedImport||workspaceMaterialSelectedImport||workspaceMaterialMultimapSelectedImport))
   fail(ordinaryBakeInputError);
  if (defaultCatalogueBaseline !== undefined &&
      (!defaultCatalogueBaseline || Object.keys(defaultCatalogueBaseline).length !== 2 ||
       typeof defaultCatalogueBaseline.path !== 'string' || !isAbsolute(defaultCatalogueBaseline.path) ||
       typeof defaultCatalogueBaseline.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(defaultCatalogueBaseline.sha256) ||
       !normalOexSelected || !workspaceFurnishingWriterSelected || !workspaceFurnishingRoomVisualSelected ||
       !workspaceFurnishingArtworkFrameModelsSelected || !workspacePortalFinishSelected ||
       !workspaceFurnishingThumbnailsSelected || !currentImageThumbnailSelected ||
       benchAfterTerminalSelected || hayesPreopenTerminalSelected || privateWheatQualification !== undefined))
    fail('NATIVE_PACKAGE_INPUT_INVALID');
  let floorMarker;
  if(quietOakFloorManagerVersion!==undefined){
    if(!defaultCatalogueBaseline||freshOexValidation||workspaceFurnishingSelectedImport||
       workspaceMaterialSelectedImport||workspaceMaterialMultimapSelectedImport)fail('NATIVE_PACKAGE_INPUT_INVALID');
    try{floorMarker=quietOakFloorCapability(quietOakFloorManagerVersion);}catch{fail('NATIVE_PACKAGE_INPUT_INVALID');}
  }
  assertHayesPreopenTerminalPackageSelection({hayesPreopenTerminalSelected,hayesReleaseSelected,
    workspaceFurnishingThumbnailsSelected,currentImageThumbnailSelected,benchAfterTerminalSelected,workspaceArtworkFramePreparationSelected,workspaceFurnishingRoomVisualSelected});
  if(typeof currentImageThumbnailSelected!=='boolean'||currentImageThumbnailSelected&&(!modelPreparationSelected||!workspaceFurnishingWriterSelected||gpuModelPreparationSelected||infoStandPreparationSelected||freshImageSelected||largeModelSelected||catalog045PreReadyPreservation||catalog045PreReadyHayesPreservation||modelAdoptionSelected||modelAdoptionCarriedTargetSelected))fail('NATIVE_PACKAGE_INPUT_INVALID');
  assertGpuModelPreparationPackageOptions({gpuModelPreparationSelected,gpuModelEncoderRoot,postgresProfile,privateWheatQualification,modelPreparationSelected,normalOexSelected,privateStaticEditor,workspaceMaterialSelected,workspaceImportSelected,workspaceWallImportSelected,workspaceFurnishingSelected,workspaceFurnishingWriterSelected,workspaceFurnishingPublicationSelected,workspaceMaterialPublicationSelected,workspaceMaterialMultimapSelected,workspaceFurnishingStoolSelected,workspaceFurnishingRoomVisualSelected,workspaceFurnishingArtworkFrameSelected,workspaceFurnishingArtworkFrameModelsSelected,workspaceArtworkFramePreparationSelected,workspacePortalFinishSelected,hayesOriginalSelected,hayesDispositionSelected,hayesReleaseSelected,freshOexValidation,workspaceFurnishingSelectedImport,workspaceMaterialSelectedImport,workspaceMaterialMultimapSelectedImport,modelAdoptionSelected,modelAdoptionCarriedTargetSelected,catalog045PreReadyPreservation,catalog045PreReadyHayesPreservation,freshImageSelected,largeModelSelected,largeModelRecoverySelected,infoStandPreparationSelected,workspaceFurnishingThumbnailsSelected,hayesReleaseProbeSelected,hayesDispositionProbeSelected,hayesSessionProbeSelected});
  if(typeof workspaceFurnishingThumbnailsSelected!=='boolean'||workspaceFurnishingThumbnailsSelected&&(!modelPreparationSelected||!workspaceFurnishingWriterSelected||infoStandPreparationSelected||freshImageSelected||largeModelSelected||catalog045PreReadyPreservation||catalog045PreReadyHayesPreservation||modelAdoptionSelected||modelAdoptionCarriedTargetSelected))fail('NATIVE_PACKAGE_INPUT_INVALID');
  if(typeof modelAdoptionCarriedTargetSelected!=='boolean'||modelAdoptionCarriedTargetSelected&&!modelAdoptionSelected)fail('NATIVE_PACKAGE_INPUT_INVALID');
  if(typeof modelAdoptionSelected!=='boolean'||modelAdoptionSelected&&
    (!modelPreparationSelected||catalog045PreReadyPreservation||catalog045PreReadyHayesPreservation||
      freshImageSelected||largeModelSelected||infoStandPreparationSelected))fail('NATIVE_PACKAGE_INPUT_INVALID');
  if(typeof catalog045PreReadyPreservation!=='boolean'||typeof catalog045PreReadyHayesPreservation!=='boolean'||
    catalog045PreReadyPreservation&&catalog045PreReadyHayesPreservation||
    (catalog045PreReadyPreservation||catalog045PreReadyHayesPreservation)&&(!modelPreparationSelected||freshImageSelected||largeModelSelected||infoStandPreparationSelected))fail('NATIVE_PACKAGE_INPUT_INVALID');
  if(typeof infoStandPreparationSelected!=='boolean'||infoStandPreparationSelected&&(!modelPreparationSelected||!workspaceFurnishingRoomVisualSelected||freshImageSelected||largeModelSelected))fail('NATIVE_PACKAGE_INPUT_INVALID');
  if(typeof largeModelRecoverySelected!=='boolean'||largeModelRecoverySelected&&!largeModelSelected)fail('NATIVE_PACKAGE_INPUT_INVALID');
  if(typeof freshImageSelected!=='boolean'||typeof largeModelSelected!=='boolean'||(freshImageSelected||largeModelSelected)&&(!modelPreparationSelected||freshImageSelected&&largeModelSelected))fail('NATIVE_PACKAGE_INPUT_INVALID');
  if(typeof modelPreparationSelected!=='boolean'||modelPreparationSelected&&(!hayesReleaseSelected||!privateStaticEditor||hayesReleaseProbeSelected||hayesDispositionProbeSelected||hayesSessionProbeSelected||workspaceFurnishingSelectedImport||workspaceMaterialSelectedImport||workspaceMaterialMultimapSelectedImport))fail('NATIVE_PACKAGE_INPUT_INVALID');
  if(privateWheatQualification!==undefined&&(privateWheatQualification!=='2152f40102fc904b971a66fbedacaf6a157706c507ae59cb04c4ff6a886a6082'||postgresProfile!=='validation-full'||!privateStaticEditor||!workspacePortalFinishSelected||!hayesReleaseSelected||hayesReleaseProbeSelected||hayesDispositionProbeSelected||hayesSessionProbeSelected))fail('NATIVE_PACKAGE_INPUT_INVALID');
  if (typeof hayesReleaseProbeSelected !== 'boolean' || hayesReleaseProbeSelected && (!hayesReleaseSelected || hayesDispositionProbeSelected || hayesSessionProbeSelected) || typeof hayesReleaseSelected !== 'boolean' || hayesReleaseSelected && !hayesDispositionSelected || typeof hayesDispositionProbeSelected !== 'boolean' || hayesDispositionProbeSelected && (!hayesDispositionSelected || hayesSessionProbeSelected) || typeof hayesDispositionSelected !== 'boolean' || hayesDispositionSelected && !hayesOriginalSelected || typeof hayesSessionProbeSelected !== 'boolean' || hayesSessionProbeSelected && !hayesOriginalSelected || typeof hayesOriginalSelected !== 'boolean' || hayesOriginalSelected && !workspaceArtworkFramePreparationSelected || typeof workspacePortalFinishSelected !== 'boolean' || workspacePortalFinishSelected && !workspaceFurnishingArtworkFrameModelsSelected || typeof workspaceArtworkFramePreparationSelected !== 'boolean' || workspaceArtworkFramePreparationSelected && (!workspaceFurnishingArtworkFrameModelsSelected || workspaceMaterialMultimapSelectedImport) || typeof workspaceFurnishingArtworkFrameModelsSelected !== 'boolean' || workspaceFurnishingArtworkFrameModelsSelected && !workspaceFurnishingArtworkFrameSelected || typeof workspaceFurnishingArtworkFrameSelected !== 'boolean' || workspaceFurnishingArtworkFrameSelected && !workspaceFurnishingRoomVisualSelected || typeof workspaceFurnishingRoomVisualSelected !== 'boolean' || workspaceFurnishingRoomVisualSelected && !workspaceFurnishingStoolSelected || typeof workspaceFurnishingStoolSelected !== 'boolean' || workspaceFurnishingStoolSelected && !workspaceMaterialMultimapSelected || typeof freshOexValidation !== 'boolean' || typeof normalOexSelected !== 'boolean' || typeof privateStaticEditor !== 'boolean' || typeof workspaceMaterialSelected !== 'boolean' || typeof workspaceImportSelected !== 'boolean' || typeof workspaceWallImportSelected !== 'boolean' || typeof workspaceFurnishingSelected !== 'boolean' || typeof workspaceFurnishingWriterSelected !== 'boolean' || typeof workspaceFurnishingPublicationSelected !== 'boolean' || typeof workspaceFurnishingSelectedImport !== 'boolean' || typeof workspaceMaterialPublicationSelected !== 'boolean' || typeof workspaceMaterialSelectedImport !== 'boolean' || typeof workspaceMaterialMultimapSelected !== 'boolean' || typeof workspaceMaterialMultimapSelectedImport !== 'boolean' || workspaceMaterialMultimapSelectedImport && (!workspaceMaterialMultimapSelected || workspaceMaterialSelectedImport || workspaceFurnishingSelectedImport) || workspaceMaterialMultimapSelected && (!workspaceMaterialPublicationSelected || workspaceMaterialSelectedImport || workspaceFurnishingSelectedImport) || workspaceMaterialSelectedImport && (!workspaceMaterialPublicationSelected || workspaceFurnishingSelectedImport) || workspaceMaterialPublicationSelected && !workspaceFurnishingPublicationSelected || workspaceFurnishingSelectedImport && !workspaceFurnishingPublicationSelected || workspaceFurnishingPublicationSelected && !workspaceFurnishingWriterSelected || workspaceFurnishingWriterSelected && !workspaceFurnishingSelected || workspaceFurnishingSelected && !workspaceWallImportSelected || workspaceWallImportSelected && !workspaceImportSelected || workspaceImportSelected && !workspaceMaterialSelected || workspaceMaterialSelected && !normalOexSelected || freshOexValidation && normalOexSelected) fail('NATIVE_PACKAGE_INPUT_INVALID');
  const selection = postgresRuntimeSelection(postgresProfile);
  if (process.platform !== 'darwin' || process.arch !== 'arm64' || process.version !== 'v24.21.0') fail('NATIVE_PACKAGE_TOOLCHAIN_INVALID');
  if (!isAbsolute(destination) || resolve(destination) !== destination) fail('NATIVE_PACKAGE_DESTINATION_INVALID');
  nodeBinary = await checkedSource(nodeBinary, 'file'); nodeLicense = await checkedSource(nodeLicense, 'file');
  npmCLI = await checkedSource(npmCLI, 'file'); postgresRoot = await checkedSource(postgresRoot, 'directory');
  const provenance = JSON.parse(await readFile(postgresSourceReceipt, 'utf8'));
  if (provenance.release !== 'v2.9.6' || provenance.assetID !== 512422981 || provenance.sha256 !== '9fc7d0dc08cf46dfd94bb32cbaaad81b41b37847a42d6dcb2f9fbd292813defb') fail('NATIVE_PACKAGE_POSTGRES_SOURCE_INVALID');
  const noticeRoot = join(source, 'notices/native-runtime');
  const noticeRecords = JSON.parse(await readFile(join(noticeRoot, 'provenance.json'), 'utf8'));
  if (!Array.isArray(noticeRecords.files) || noticeRecords.files.length > 64) fail('NATIVE_PACKAGE_NOTICE_INVALID');
  for (const record of noticeRecords.files) {
    if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(record.file) || !/^[a-f0-9]{64}$/.test(record.sha256)) fail('NATIVE_PACKAGE_NOTICE_INVALID');
    const path = await checkedSource(join(noticeRoot, record.file), 'file');
    if (await hash(path) !== record.sha256) fail('NATIVE_PACKAGE_NOTICE_INVALID');
  }
  if (await command(nodeBinary, ['--version'], {capture:true}) !== 'v24.21.0') fail('NATIVE_PACKAGE_NODE_INVALID');
  if (await command(nodeBinary, [npmCLI, '--version'], {capture:true}) !== '11.19.0') fail('NATIVE_PACKAGE_NPM_INVALID');
  if (!/^postgres \(PostgreSQL\) 18\.6 \(Postgres\.app\)$/.test(await command(join(postgresRoot, 'bin/postgres'), ['--version'], {capture:true,env:{PATH:'/usr/bin:/bin',LANG:'C'}}))) fail('NATIVE_PACKAGE_POSTGRES_INVALID');
  if(gpuModelPreparationSelected)await requireGpuModelPreparationFurnishingsRelease(defaultFurnishingsRoot);else await requireCurrentFurnishingsRelease(defaultFurnishingsRoot);
  let indirectInputs;
  if (qualifiedRoomIndirectViewerReceipt !== undefined) {
    if (typeof qualifiedRoomIndirectViewerReceipt !== 'string' || typeof qualifiedStudioContractManifest !== 'string' ||
        !normalOexSelected || !privateStaticEditor || freshOexValidation || gpuModelPreparationSelected ||
        defaultCatalogueBaseline !== undefined || privateWheatQualification !== undefined ||
        workspaceFurnishingSelectedImport || workspaceMaterialSelectedImport || workspaceMaterialMultimapSelectedImport)
      fail(indirectInputError);
    // The build uses the reviewed source before this packager-only successor changes the commit ID.
    const gitOptions = {cwd: source, capture:true};
    if (await command('/usr/bin/git',['status','--porcelain','--untracked-files=normal'],gitOptions) ||
        await command('/usr/bin/git',['diff','--name-only',roomIndirectInputs.sourceCommit,'HEAD','--','.',
          ':(exclude)scripts/package-native-runtime.mjs',':(exclude)scripts/native-static-resource-closure.test.mjs',
          ':(exclude)scripts/package-native-oex-inputs.test.mjs'],gitOptions))
      fail(indirectInputError);
    indirectInputs = await verifyRoomIndirectPackageInputs(
      source, qualifiedStudioContractManifest, qualifiedRoomIndirectViewerReceipt, roomIndirectInputs,
    );
  } else if (gpuModelPreparationSelected) {
    // This historical build retains its original contract producer.
    await command(nodeBinary, [npmCLI, 'run', 'build', '--workspace', '@exhibitos/studio-contract'], {
      cwd: source, env: {...process.env, PATH: dirname(nodeBinary) + ':' + (process.env.PATH ?? '')}
    });
  } else if(qualifiedOrdinaryBakeInputs===undefined){
    if (typeof qualifiedStudioContractManifest !== 'string') fail('NATIVE_PACKAGE_STUDIO_CONTRACT_INVALID');
    await verifyArticulatedStudioContract(source, qualifiedStudioContractManifest,
      floorMarker ? quietOakFloorStudioInventorySha256 : incumbentStudioInventorySha256);
  }
  const ordinaryBakeInputs=qualifiedOrdinaryBakeInputs===undefined?undefined:await verifyOrdinaryBakeInputs(qualifiedOrdinaryBakeInputs);
  await assertNativeStaticResources(join(source,'apps/web/dist-static'));
  const furnishingsRelease=defaultFurnishingsRoot===undefined?undefined:await checkedDefaultFurnishingsRoot(defaultFurnishingsRoot);
  const currentFurnishings = isDefaultRelease(furnishingsRelease,['1.21.0']);
  // The reviewed compositions pin the same Spec archive; their resource
  // qualification and owner capabilities are still independently checked.
  const pinCurrentSpec40 = Boolean(indirectInputs || floorMarker || ordinaryBakeInputs);
  if (pinCurrentSpec40) {
    assertReviewedCurrentOexSpec40(await lockedOexSpec(source), freshOexValidation, currentFurnishings);
    const specArchive = join(source, ROOM_INDIRECT_OEX_SPEC_PATH);
    if (await checkedSource(specArchive, 'file') !== specArchive || await hash(specArchive) !== ROOM_INDIRECT_OEX_SPEC_HASH)
      fail('NATIVE_PACKAGE_SOURCE_INVALID');
  }
  if(furnishingsRelease&&furnishingsRelease.manifestSHA256!==DEFAULT_FURNISHINGS_RELEASES['1.0.0'].manifestSHA256&&!workspaceFurnishingArtworkFrameModelsSelected)fail('NATIVE_PACKAGE_FURNISHING_UNSUPPORTED');
  if(isDefaultRelease(furnishingsRelease,DEFAULT_WORKSPACE_RELEASES)&&!workspaceFurnishingRoomVisualSelected)fail('NATIVE_PACKAGE_FURNISHING_UNSUPPORTED');
  // mkdir without recursive refuses an existing destination and preserves failures.
  await mkdir(destination, {mode:0o700});
  const root = await realpath(destination), platform = join(root, 'platform');
  await mkdir(platform, {mode:0o700});
  await copy(nodeBinary, join(root, 'bin/node'));
  await copy(nodeLicense, join(root, 'notices/Node-LICENSE'));
  await copy(join(source, 'LICENSE'), join(root, 'notices/Platform-LICENSE'));
  // Preserve the original upstream texts for the supplier's zstd/OpenSSL/libxml2
  // versions. This does not qualify the whole payload for redistribution.
  await copy(join(source, 'notices/native-runtime'), join(root, 'notices/native-runtime'));
  await copyPostgres(postgresRoot, root, selection);
  // This inventory-covered capability record lets native restore reject an
  // unsupported archive before pg_restore touches even the isolated candidate.
  await writeFile(join(root, 'notices/native-runtime/postgres-selection.json'), JSON.stringify({
    format: 'exhibitos-native-postgres-selection-v1', ...selection,
    supplierRelease: provenance.release, supplierAssetID: provenance.assetID,
    supplierArchiveSHA256: provenance.sha256, qualification: 'not-qualified'
  }, null, 2) + '\n', {flag: 'wx', mode: 0o600});
  for (const name of ['package.json','package-lock.json']) await copy(join(source,name),join(platform,name));
  for (const workspace of ['apps/api','apps/web','packages/storage','packages/studio-contract']) {
    await copy(join(source,workspace,'package.json'),join(platform,workspace,'package.json'));
    await copy(join(source,workspace,'dist'),join(platform,workspace,'dist'));
  }
  if (indirectInputs) await verifyFileInventory(join(platform,'packages/studio-contract/dist'), indirectInputs.studio, studioInputError);
  const tracked = new Map();
  // The ordinary rail and portal use the image-thumbnail parent catalog.
  // Bench base color preparation and archive OEX rail import have separate markers.
  const ordinaryInstalledFurnishingsSelected = currentFurnishings && normalOexSelected &&
    workspacePortalFinishSelected && currentImageThumbnailSelected && !hayesPreopenTerminalSelected;
  const excluded = nativePackageExcludedFiles(freshOexValidation,normalOexSelected,hayesPreopenTerminalSelected,ordinaryInstalledFurnishingsSelected);
  for (const name of ['database','contracts','vendor']) tracked.set(name,await copyTrackedTree(name,platform,excluded));
  await copyFreshOexValidationFiles(source,platform,tracked,freshOexValidation,freshOexValidation||normalOexSelected,currentFurnishings,pinCurrentSpec40);
  await copyNormalOexSelectedFile(source,platform,tracked,normalOexSelected,workspaceMaterialSelected,workspaceImportSelected,workspaceWallImportSelected,workspaceFurnishingSelected,workspaceFurnishingWriterSelected,workspaceFurnishingPublicationSelected,workspaceMaterialPublicationSelected,workspaceMaterialMultimapSelected,workspaceArtworkFramePreparationSelected,hayesOriginalSelected,hayesDispositionSelected,hayesReleaseSelected);
  await copyNativeFurnishings(furnishingsRelease?.root??source, platform, furnishingsRelease);
  if(defaultCatalogueBaseline)await copyDefaultCatalogueBaseline(source, platform, tracked, defaultCatalogueBaseline);
  if(floorMarker){
    await copyCheckedValidationFile(source,platform,tracked,QUIET_OAK_FLOOR_DIRECTORY+'/'+QUIET_OAK_FLOOR_MIGRATION,QUIET_OAK_FLOOR_MIGRATION_SHA256);
    await writeFile(join(platform,'scripts',QUIET_OAK_FLOOR_MARKER),floorMarker,{flag:'wx',mode:0o600});
  }
  await copy(join(source,'scripts/local-runtime.mjs'),join(platform,'scripts/local-runtime.mjs'));
  // The launcher imports this module before it checks for a trace request.
  await copy(join(source,'scripts/native-thumbnail-preview-trace.mjs'),join(platform,'scripts/native-thumbnail-preview-trace.mjs'));
  if(hayesSessionProbeSelected){const probe='scripts/native-hayes-session-probe.mjs';await command('/usr/bin/git',['ls-files','--error-unmatch','--',probe],{cwd:source,capture:true});const path=await checkedSource(join(source,probe),'file');await copy(path,join(platform,probe));if(await hash(path)!==await hash(join(platform,probe)))fail('NATIVE_PACKAGE_SOURCE_INVALID');}
  if(hayesDispositionProbeSelected){const probe='scripts/native-hayes-disposition-probe.mjs';await command('/usr/bin/git',['ls-files','--error-unmatch','--',probe],{cwd:source,capture:true});const path=await checkedSource(join(source,probe),'file');await copy(path,join(platform,probe));if(await hash(path)!==await hash(join(platform,probe)))fail('NATIVE_PACKAGE_SOURCE_INVALID');}
  if(hayesReleaseProbeSelected){const probe='scripts/native-hayes-release-probe.mjs';await command('/usr/bin/git',['ls-files','--error-unmatch','--',probe],{cwd:source,capture:true});const path=await checkedSource(join(source,probe),'file');await copy(path,join(platform,probe));if(await hash(path)!==await hash(join(platform,probe)))fail('NATIVE_PACKAGE_SOURCE_INVALID');}

  await copy(join(source,'scripts/native-workspace-channel.mjs'),join(platform,'scripts/native-workspace-channel.mjs'));
  await copyNativeOwnerSupport(source,platform);
  await copy(join(source,'scripts/native-workspace-furnishing-bootstrap.mjs'),join(platform,'scripts/native-workspace-furnishing-bootstrap.mjs'));
  await copyNativeFurnishingSupport(source,platform);
  await writeNormalOexCapability(platform,normalOexSelected,workspaceMaterialSelected,workspaceImportSelected,workspaceWallImportSelected,workspaceFurnishingSelected,workspaceFurnishingWriterSelected,workspaceFurnishingPublicationSelected,workspaceMaterialPublicationSelected,workspaceMaterialMultimapSelected);
  if(workspaceFurnishingSelectedImport)await writeFile(join(platform,'scripts/native-workspace-furnishing-selected-oex-v1.json'),WORKSPACE_FURNISHING_SELECTED_OEX_CAPABILITY,{flag:'wx',mode:0o600});
  if(workspaceMaterialSelectedImport)await writeFile(join(platform,'scripts/native-workspace-furnishing-selected-oex-039-v1.json'),WORKSPACE_FURNISHING_SELECTED_OEX_039_CAPABILITY,{flag:'wx',mode:0o600});
  if(workspaceFurnishingStoolSelected)await writeFile(join(platform,'scripts/native-workspace-furnishing-stool-capability-v1.json'),WORKSPACE_FURNISHING_STOOL_CAPABILITY,{flag:'wx',mode:0o600});
  if(workspaceFurnishingRoomVisualSelected)await writeFile(join(platform,'scripts/native-workspace-furnishing-room-visual-capability-v1.json'),WORKSPACE_FURNISHING_ROOM_VISUAL_CAPABILITY,{flag:'wx',mode:0o600});
  if(workspaceFurnishingArtworkFrameSelected)await writeFile(join(platform,'scripts/native-workspace-furnishing-artwork-frame-capability-v1.json'),WORKSPACE_FURNISHING_ARTWORK_FRAME_CAPABILITY,{flag:'wx',mode:0o600});
  if(workspaceFurnishingArtworkFrameModelsSelected)await writeFile(join(platform,'scripts/native-workspace-furnishing-artwork-frame-models-capability-v1.json'),WORKSPACE_FURNISHING_ARTWORK_FRAME_MODELS_CAPABILITY,{flag:'wx',mode:0o600});
  if(workspaceArtworkFramePreparationSelected)await writeFile(join(platform,'scripts/native-workspace-frame-preparation-capability-v1.json'),WORKSPACE_FRAME_PREPARATION_CAPABILITY,{flag:'wx',mode:0o600});
  if(hayesOriginalSelected)await writeFile(join(platform,'scripts/native-hayes-original-capability-v1.json'),HAYES_ORIGINAL_CAPABILITY,{flag:'wx',mode:0o600});
  if(hayesDispositionSelected)await writeFile(join(platform,'scripts/native-hayes-disposition-capability-v1.json'),HAYES_DISPOSITION_CAPABILITY,{flag:'wx',mode:0o600});
  if(hayesReleaseSelected)await writeFile(join(platform,'scripts/native-hayes-release-capability-v1.json'),HAYES_RELEASE_CAPABILITY,{flag:'wx',mode:0o600});
  await copyModelPreparationSelectedFiles(source,platform,tracked,modelPreparationSelected,hayesReleaseSelected);
  await copyGpuModelPreparationSelectedFiles(source,platform,tracked,gpuModelPreparationSelected,gpuModelEncoderRoot);
  if(modelAdoptionSelected)await writeFile(join(platform,'scripts',ADOPTION_MARKER),ADOPTION_CAPABILITY,{flag:'wx',mode:0o600});
  if(modelAdoptionCarriedTargetSelected)await writeFile(join(platform,'scripts',ADOPTION_CARRIED_TARGET_MARKER),ADOPTION_CARRIED_TARGET_CAPABILITY,{flag:'wx',mode:0o600});
  if(catalog045PreReadyPreservation)await writeFile(join(platform,'scripts',CATALOG045_PRE_READY_MARKER),CATALOG045_PRE_READY_CAPABILITY,{flag:'wx',mode:0o600});
  if(catalog045PreReadyHayesPreservation)await writeFile(join(platform,'scripts',CATALOG045_PRE_READY_HAYES_MARKER),CATALOG045_PRE_READY_HAYES_CAPABILITY,{flag:'wx',mode:0o600});
  await copyWorkspaceFurnishingThumbnailSelectedFiles(source,platform,tracked,workspaceFurnishingThumbnailsSelected);
  await copyCurrentImageThumbnailSelectedFiles(source,platform,tracked,currentImageThumbnailSelected);
  if(hayesPreopenTerminalSelected){
    await copyCheckedValidationFile(source,platform,tracked,HAYES_PREOPEN_TERMINAL_DIRECTORY+'/'+HAYES_PREOPEN_TERMINAL_MIGRATION,HAYES_PREOPEN_TERMINAL_SHA256);
    await writeFile(join(platform,'scripts',HAYES_PREOPEN_TERMINAL_MARKER),HAYES_PREOPEN_TERMINAL_CAPABILITY,{flag:'wx',mode:0o600});
  }
  if(benchAfterTerminalSelected){
    await copyCheckedValidationFile(source,platform,tracked,BENCH_AFTER_TERMINAL_DIRECTORY+'/'+BENCH_AFTER_TERMINAL_MIGRATION,BENCH_AFTER_TERMINAL_SHA256);
    await writeFile(join(platform,'scripts',BENCH_AFTER_TERMINAL_MARKER),BENCH_AFTER_TERMINAL_CAPABILITY,{flag:'wx',mode:0o600});
  }
  if(infoStandPreparationSelected){
    await copyCheckedValidationFile(source,platform,tracked,'database/native-workspace-info-stand-preparation/'+INFO_STAND_PREPARATION_MIGRATION,INFO_STAND_PREPARATION_SHA256);
    await writeFile(join(platform,'scripts/native-workspace-info-stand-preparation-capability-v1.json'),INFO_STAND_PREPARATION_CAPABILITY,{flag:'wx',mode:0o600});
  }
  if(largeModelSelected){
    await copyCheckedValidationFile(source,platform,tracked,'database/native-large-model-preparation/'+LARGE_MODEL_MIGRATION,LARGE_MODEL_SHA256);
    await writeFile(join(platform,'scripts/native-large-model-preparation-capability-v2.json'),LARGE_MODEL_CAPABILITY,{flag:'wx',mode:0o600});
  }
  if(largeModelRecoverySelected)await writeFile(join(platform,'scripts/native-large-model-recovery-capability-v1.json'),LARGE_MODEL_RECOVERY_CAPABILITY,{flag:'wx',mode:0o600});
  if(freshImageSelected){
    await copyCheckedValidationFile(source,platform,tracked,'database/native-fresh-image-preparation/'+FRESH_IMAGE_MIGRATION,FRESH_IMAGE_SHA256);
    await writeFile(join(platform,'scripts/native-fresh-image-preparation-capability-v1.json'),FRESH_IMAGE_CAPABILITY,{flag:'wx',mode:0o600});
  }
  if(workspacePortalFinishSelected)await writeFile(join(platform,'scripts/native-workspace-portal-finish-capability-v1.json'),WORKSPACE_PORTAL_FINISH_CAPABILITY,{flag:'wx',mode:0o600});
  if(workspaceMaterialMultimapSelectedImport)await writeFile(join(platform,'scripts/native-workspace-furnishing-selected-oex-040-v1.json'),WORKSPACE_FURNISHING_SELECTED_OEX_040_CAPABILITY,{flag:'wx',mode:0o600});
  await copy(join(source,'scripts/native-oex-normal-catalog.mjs'),join(platform,'scripts/native-oex-normal-catalog.mjs'));
  // Producer capability declaration only; Manager must still admit the exact
  // inventory and runtime source, not infer compatibility from this marker.
  await writeFile(join(platform,'scripts/native-owner-channel-v1.json'),'{"format":1,"kind":"exhibitos-native-owner-channel","version":1}',{flag:'wx',mode:0o600});
  await copy(join(source,'scripts/native-workspace-session.mjs'),join(platform,'scripts/native-workspace-session.mjs'));
  // Reuse the authenticated service-backup codec and PostgreSQL adapter. The
  // native controller supplies admitted pg_dump/pg_restore absolute paths;
  // maintenance must never depend on the user's PATH or a container engine.
  await copy(join(source,'scripts/service-backup.mjs'),join(platform,'scripts/service-backup.mjs'));
  await copy(join(source,'scripts/native-service-backup.mjs'),join(platform,'scripts/native-service-backup.mjs'));
  // The native publication worker uses the existing public-projection exporter
  // and static build. Neither npm nor a developer checkout is needed
  // on the user's Mac; these files join the exact runtime inventory below.
  const staticRoot = join(source,'apps/web/dist-static');
  const staticEntry = await lstat(join(staticRoot,'static.html'));
  if (!staticEntry.isFile() || staticEntry.isSymbolicLink()) fail('NATIVE_PACKAGE_STATIC_VIEWER_INVALID');
  const studioEntry = await lstat(join(staticRoot,'static-studio.html')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  });
  if (privateStaticEditor ? !studioEntry?.isFile() || studioEntry.isSymbolicLink() : studioEntry !== null) {
    fail('NATIVE_PACKAGE_STATIC_VIEWER_INVALID');
  }
  await copy(staticRoot,join(platform,'apps/web/dist-static'));
  if (indirectInputs) await verifyFileInventory(join(platform,'apps/web/dist-static'), indirectInputs.viewer, indirectInputError);
  await assertNativeStaticResources(join(platform,'apps/web/dist-static'));
  // Authored entrance themes use this trusted build-time companion, never code
  // from a caller-provided runtime directory or a public exhibition payload.
  await copy(join(source,'apps/web/dist-cover-shell'),join(platform,'apps/web/dist-cover-shell'));
  await copy(join(source,'apps/web/src/static-json.mjs'),join(platform,'apps/web/src/static-json.mjs'));
  await copy(join(source,'apps/web/src/cover-variant-descriptor.mjs'),join(platform,'apps/web/src/cover-variant-descriptor.mjs'));
  await mkdir(join(platform,'apps/web/src/workspace-furnishing'),{recursive:true});
  await copy(join(source,'apps/web/src/workspace-furnishing/public-rights.mjs'),join(platform,'apps/web/src/workspace-furnishing/public-rights.mjs'));
  await copy(join(source,'apps/web/src/workspace-material-public-rights.mjs'),join(platform,'apps/web/src/workspace-material-public-rights.mjs'));
  await copy(join(source,'apps/web/src/workspace-material-resources.mjs'),join(platform,'apps/web/src/workspace-material-resources.mjs'));
  await copy(join(source,'apps/web/src/workspace-material-batch.mjs'),join(platform,'apps/web/src/workspace-material-batch.mjs'));
  await copy(join(source,'scripts/export-static-publication.mjs'),join(platform,'scripts/export-static-publication.mjs'));
  for(const name of roomIndirectRecipeFiles)
    await copy(join(source,'scripts',name),join(platform,'scripts',name));
  if (indirectInputs) await verifyRoomIndirectRecipe(platform, roomIndirectInputs.recipeSha256);
  await copy(join(source,'scripts/native-detail-plan.mjs'),join(platform,'scripts/native-detail-plan.mjs'));
  for(const name of ['pages-publication-source.mjs','local-static-publication-source.mjs','refresh-static-publication.mjs']) await copy(join(source,'scripts',name),join(platform,'scripts',name));
  await copy(join(source,'scripts/native-static-export.mjs'),join(platform,'scripts/native-static-export.mjs'));
  await copy(join(source,'scripts/native-detail-capability.mjs'),join(platform,'scripts/native-detail-capability.mjs'));
  // Preserve only the previously qualified exact-owner Wheat capability.
  if(typeof modelPreparationSelected!=='boolean'||modelPreparationSelected&&(!hayesReleaseSelected||!privateStaticEditor||hayesReleaseProbeSelected||hayesDispositionProbeSelected||hayesSessionProbeSelected||workspaceFurnishingSelectedImport||workspaceMaterialSelectedImport||workspaceMaterialMultimapSelectedImport))fail('NATIVE_PACKAGE_INPUT_INVALID');
  if(privateWheatQualification!==undefined)await writeFile(join(platform,'scripts/native-detail-static-export-capability-v1.json'),NATIVE_DETAIL_CAPABILITY,{flag:'wx',mode:0o600});
  await copy(join(source,'scripts/native-detail-pipe.mjs'),join(platform,'scripts/native-detail-pipe.mjs'));
  await copy(join(source,'scripts/native-detail-control.mjs'),join(platform,'scripts/native-detail-control.mjs'));
  await copy(join(source,'scripts/native-detail-export-runner.mjs'),join(platform,'scripts/native-detail-export-runner.mjs'));
  const ordinaryBakeGenerated=ordinaryBakeInputs?await installOrdinaryBakeRoles(platform,ordinaryBakeInputs.builds):undefined;
  await copy(join(source,'LICENSE'),join(platform,'LICENSE'));
  // Install exact production dependencies into the NEW payload; never prune the
  // developer checkout. No npm/tsc/vite/Homebrew executable is shipped or needed.
  await command(nodeBinary,[npmCLI,'ci','--omit=dev','--ignore-scripts','--no-audit','--no-fund'],{cwd:platform});
  const files = await inventory(root);
  if(ordinaryBakeInputs)verifyPackagedOrdinaryBakeRoles(files,ordinaryBakeInputs.builds,ordinaryBakeGenerated);
  assertNativeJpegPayloadInventory(files);
  const sourceCommit = await command('/usr/bin/git',['rev-parse','HEAD'],{cwd:source,capture:true});
  const sourceModified = Boolean(await command('/usr/bin/git',['status','--porcelain','--untracked-files=normal'],{cwd:source,capture:true}));
  if(ordinaryBakeInputs&&(sourceModified||ordinaryBakeInputs.sourceCommit!==sourceCommit||
     ordinaryBakeInputs.sourceTree!==await command('/usr/bin/git',['rev-parse','HEAD^{tree}'],{cwd:source,capture:true})))fail(ordinaryBakeInputError);
  const manifest = {
    format:'exhibitos-native-runtime-v1',mode:'local-validation',platform:'darwin-arm64',
    nodeVersion:'24.21.0',postgresVersion:'18.6',platformVersion:'0.1.0',protocolVersion:'1',
    sourceCommit,producerSHA256:await hash(fileURLToPath(import.meta.url)),
    entry:{node:'bin/node',script:'platform/scripts/local-runtime.mjs',postgres:'postgres/bin/postgres',initdb:'postgres/bin/initdb'},
    files,redistributionQualified:false,officialSigned:false,
    remaining:(selection.profile === 'validation-full'
      ? 'Full PostgreSQL validation copy includes optional modules: release payload minimization/complete third-party notices and final application signing/distribution are not qualified.'
      : 'Managed PostgreSQL core candidate: actual selected-file/dependency/notice and supported-backup restore qualification plus final owning-app/helper signing remain required. Optional extension support is not implied.')
      + (sourceModified ? ' Source commit is the checkout baseline; uncommitted source changes are present and are not identified by that commit.' : '')
  };
  await writeFile(join(root,'manifest.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx',mode:0o600});
  return {directory:root,files:files.length,manifestSHA256:await hash(join(root,'manifest.json')),redistributionQualified:false,...(furnishingsRelease?{defaultFurnishings:{commit:furnishingsRelease.commit,manifestSHA256:furnishingsRelease.manifestSHA256}}:{})};
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const [destination, configPath, ...extra] = process.argv.slice(2);
    if (!destination || !configPath || extra.length) fail('NATIVE_PACKAGE_USAGE');
    const config = JSON.parse(await readFile(configPath,'utf8'));
    console.info(JSON.stringify(await packageNativeRuntime(destination,config)));
  } catch (error) {
    console.error(/^NATIVE_PACKAGE_[A-Z_]+$/.test(error.message) ? error.message : 'NATIVE_PACKAGE_FAILED');
    process.exitCode = 1;
  }
}
