// SPDX-License-Identifier: AGPL-3.0-or-later
import {createHash} from 'node:crypto';
import {lstat,realpath} from 'node:fs/promises';
import {isBuiltin} from 'node:module';
import {resolve,dirname} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {build,version} from 'esbuild';

const root=fileURLToPath(new URL('../',import.meta.url));
const entry='scripts/ordinary-static-shadow-pregrant-plan.mjs';
const stage='scripts/local-static-publication-source.mjs';
const exporter='scripts/export-static-publication.mjs';
const stageExternal='./local-static-publication-source.mjs';
export const nativeStockPrimaryShadowPlanPath='scripts/native-stock-primary-shadow-plan.mjs';
const namedExport='planVerifiedOrdinaryBaseShadowStage';
const maxBytes=25*1024*1024;

async function canonicalStageSibling(){
 const repository=await realpath(root);
 for(const member of [entry,stage,exporter]){
  const expected=resolve(repository,member);
  if(await realpath(expected)!==expected||!(await lstat(expected)).isFile())
   throw Error('NATIVE_STOCK_PLANNER_SOURCE_SIBLING');
 }
 const expectedURL=pathToFileURL(resolve(repository,stage)).href;
 for(const member of [exporter,nativeStockPrimaryShadowPlanPath]){
  const url=pathToFileURL(resolve(repository,member));
  if(new URL(stageExternal,url).href!==expectedURL)throw Error('NATIVE_STOCK_PLANNER_STAGE_URL');
 }
 return repository;
}

/** Emit only the private product planner in memory. The original exporter
 * retains its stage. The generated planner must remain beside both the
 * exporter and the one authenticated stage module in the installed Runtime. */
export async function buildNativeStockPrimaryShadowPlan(){
 if(process.versions.node!=='24.21.0'||version!=='0.28.1')throw Error('NATIVE_STOCK_PLANNER_BUILD_TOOL');
 const repository=await canonicalStageSibling();
 const adapter=resolve(repository,entry);
 let externalizations=0;
 const shareStage={
  name:'native-stock-primary-shared-stage',
  setup(builder){
   builder.onResolve({filter:/^\.\/local-static-publication-source\.mjs$/,namespace:'file'},args=>{
    if(args.importer!==adapter||args.resolveDir!==dirname(adapter)||args.kind!=='import-statement')
     throw Error('NATIVE_STOCK_PLANNER_STAGE_IMPORTER');
    externalizations++;
    return {path:stageExternal,external:true};
   });
  },
 };
 const result=await build({absWorkingDir:repository,entryPoints:[entry],
  outfile:nativeStockPrimaryShadowPlanPath,bundle:true,write:false,metafile:true,
  platform:'node',target:'node24',format:'esm',logLevel:'silent',plugins:[shareStage]});
 const [file]=result.outputFiles;
 const output=result.metafile.outputs[nativeStockPrimaryShadowPlanPath];
 const inputs=result.metafile.inputs;
 if(result.warnings.length||result.outputFiles.length!==1||Object.keys(result.metafile.outputs).length!==1||
    !output||output.entryPoint!==entry||output.exports.length!==1||output.exports[0]!==namedExport||
    !file.contents.length||file.contents.length>maxBytes)
  throw Error('NATIVE_STOCK_PLANNER_BUILD_OUTPUT');
 if(externalizations!==1||!inputs[entry]||Object.keys(inputs).some(path=>
    path.endsWith('/local-static-publication-source.mjs')||path===exporter||
    path.endsWith('/ordinary-static-shadow-pregrant-plan-fixture-entry.mjs'))||
    inputs[entry].imports.filter(row=>row.path===stageExternal&&row.kind==='import-statement'&&row.external===true).length!==1)
  throw Error('NATIVE_STOCK_PLANNER_STAGE_IDENTITY');
 const externalModules=output.imports.map(row=>row.path).sort();
 if(output.imports.some(row=>row.kind!=='import-statement'||row.external!==true||
    row.path!==stageExternal&&(!row.path.startsWith('node:')||!isBuiltin(row.path)))||new Set(externalModules).size!==externalModules.length||
    externalModules.filter(path=>path===stageExternal).length!==1)
  throw Error('NATIVE_STOCK_PLANNER_EXTERNALS');
 const bytes=Buffer.from(file.contents);
 return {path:nativeStockPrimaryShadowPlanPath,bytes,sha256:createHash('sha256').update(bytes).digest('hex'),
  exports:[namedExport],externalModules,metafile:result.metafile};
}
