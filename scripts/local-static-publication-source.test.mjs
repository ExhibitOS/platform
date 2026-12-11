// SPDX-License-Identifier: AGPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {lstat,mkdtemp,mkdir,writeFile,symlink,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {promisify} from 'node:util';
import {localStaticPublicationSource,assertSamePublicationContent,retainedPrivateEditor,EDITOR_CATALOGUE_PATHS} from './local-static-publication-source.mjs';
const hash=b=>createHash('sha256').update(b).digest('hex');
async function fixture(){const root=await mkdtemp(join(tmpdir(),'exhibitos-refresh-test-')),index=Buffer.from('{"version":1}'),asset=Buffer.from('fixture');await mkdir(join(root,'data'));const p=`data/${hash(asset)}.bin`;await writeFile(join(root,'static-publication-index.json'),index);await writeFile(join(root,p),asset);const publicationId='625618bf-8b63-448c-abd6-08f1bb7dd68e',revisionSha256='a'.repeat(64),indexSha256=hash(index);const manifest=Buffer.from(JSON.stringify({format:'exhibitos-static-publication-v1',publicationId,revisionSha256,indexSha256,files:[{path:'static-publication-index.json',bytes:index.length,sha256:indexSha256},{path:p,bytes:asset.length,sha256:hash(asset)}]}));await writeFile(join(root,'static-export-manifest.json'),manifest);return {root,p,asset,request:{sourceDir:root,sourceManifestSha256:hash(manifest),indexSha256,publicationId,revisionSha256}};}
test('accepts only exact verified source paths and detects subsequent changes',async()=>{const f=await fixture();try{const source=await localStaticPublicationSource(f.request);assert.deepEqual(Buffer.from(await (await source.fetch(source.origin+'/'+f.p)).arrayBuffer()),f.asset);await assert.rejects(source.fetch('https://elsewhere.invalid/'+f.p));await writeFile(join(f.root,f.p),'changed');await assert.rejects(source.fetch(source.origin+'/'+f.p));await assert.rejects(localStaticPublicationSource(f.request));}finally{await rm(f.root,{recursive:true,force:true});}});
test('rejects unexpected files, missing files and symbolic links',async()=>{const f=await fixture();try{await writeFile(join(f.root,'extra'),'x');await assert.rejects(localStaticPublicationSource(f.request));await rm(join(f.root,'extra'));await mkdir(join(f.root,'unexpected-empty'));await assert.rejects(localStaticPublicationSource(f.request));await rm(join(f.root,'unexpected-empty'),{recursive:true});await rm(join(f.root,f.p));await assert.rejects(localStaticPublicationSource(f.request));await symlink(join(f.root,'static-publication-index.json'),join(f.root,f.p));await assert.rejects(localStaticPublicationSource(f.request));}finally{await rm(f.root,{recursive:true,force:true});}});
test('checked reads reject an inherited file replaced after admission',async()=>{
 const f=await fixture();
 try{
  const source=await localStaticPublicationSource(f.request);
  assert.deepEqual(await source.read(f.p),f.asset);
  await assert.rejects(source.read('not-in-manifest.txt'),/REFRESH_SOURCE_INVALID/);
  await writeFile(join(f.root,f.p),'changed');
  await assert.rejects(source.read(f.p),/REFRESH_SOURCE_INVALID/);
  await rm(join(f.root,f.p));
  await symlink(join(f.root,'static-publication-index.json'),join(f.root,f.p));
  await assert.rejects(source.read(f.p));
 }finally{await rm(f.root,{recursive:true,force:true});}
});
test('cancellation stops source admission',async()=>{const f=await fixture();try{await assert.rejects(localStaticPublicationSource(f.request,{cancelled:()=>true}),/REFRESH_CANCELLED/);}finally{await rm(f.root,{recursive:true,force:true});}});

test('ordinary bake stage requires a held root and exact view-only source',async t=>{
 const root=await mkdtemp(join(tmpdir(),'exhibitos-ordinary-stage-'));
 t.after(()=>rm(root,{recursive:true,force:true}));
 const publicationId='625618bf-8b63-448c-abd6-08f1bb7dd68e',revisionSha256='a'.repeat(64);
 const member=(path,body)=>({path,body,bytes:body.length,sha256:hash(body)});
 const body=Buffer.from(JSON.stringify({publication:{id:publicationId,revisionSha256,status:'published'}}));
 const document=member(`data/${hash(body)}.json`,body);
 const index=member('static-publication-index.json',Buffer.from(JSON.stringify({
  version:4,publication:{path:document.path,bytes:document.bytes,sha256:document.sha256,mime:'application/json'},
 })));
 const html=member('index.html',Buffer.from('<!doctype html>'));
 const files=[html,index,document];
 await mkdir(join(root,'data'));
 for(const {path,body} of files)await writeFile(join(root,path),body);
 const {dev,ino}=await lstat(root,{bigint:true});
 const request={rootIdentity:{device:dev.toString(),inode:ino.toString()},publicationId,revisionSha256,indexSha256:index.sha256};
 const moduleUrl=new URL('./local-static-publication-source.mjs',import.meta.url).href;
 const manifest={format:'exhibitos-static-publication-v1',publicationId,revisionSha256,indexSha256:index.sha256,
  files:files.map(({path,bytes,sha256})=>({path,bytes,sha256}))};
 const writeManifest=async value=>{
  const raw=Buffer.from(JSON.stringify(value));
  await writeFile(join(root,'static-export-manifest.json'),raw);
  return {...request,sourceManifestSha256:hash(raw)};
 };
 // The production helper borrows a private cwd. Run that exact entry point in a child
 // so testing it cannot change the working directory of other tests.
 const run=async (pins,checks)=>promisify(execFile)(process.execPath,[
  '--input-type=module','--eval',`
   import assert from 'node:assert/strict';
   import {readdir,readFile,writeFile} from 'node:fs/promises';
   import {verifiedOrdinaryBaseStage,ordinaryBaseShadowPlanSource,finalizeOrdinaryStaticShadowStage,
    verifiedPrivateStaticShadowPublicationSource,verifiedPrivateStaticShadowAbsenceSource} from ${JSON.stringify(moduleUrl)};
   const pins=JSON.parse(process.argv[1]);
   ${checks}
  `,JSON.stringify(pins),
 ],{cwd:root});
 const pins=await writeManifest(manifest);
 await run(pins,`
  const stage=await verifiedOrdinaryBaseStage(pins);
  const capability=ordinaryBaseShadowPlanSource(stage);
  assert.equal(capability.source.publicationId,pins.publicationId);
  assert.equal(capability.source.revisionSha256,pins.revisionSha256);
  assert.equal(capability.source.bodySha256,${JSON.stringify(document.sha256)});
  assert.throws(()=>ordinaryBaseShadowPlanSource({...stage}),/REFRESH_SOURCE_INVALID/);
  await assert.rejects(verifiedOrdinaryBaseStage({...pins,rootIdentity:{...pins.rootIdentity,inode:'1'}}),/REFRESH_SOURCE_INVALID/);
  await writeFile('index.html','changed');
  await assert.rejects(stage.revalidate(),/REFRESH_SOURCE_INVALID/);
 `);
 await writeFile(join(root,html.path),html.body);
 await run(pins,`
  const stage=await verifiedOrdinaryBaseStage(pins);
  const readScope=ordinaryBaseShadowPlanSource(stage);
  const before=await readFile('static-export-manifest.json');
  let taken=false;
  let retired=false;
  const prepared={status:'ready',base:{source:stage.source,manifestSha256:stage.manifestSha256},
   take(){assert.equal(taken,false);taken=true;return {status:'absent'};},
   retire(){retired=true;},
  };
  const result=await finalizeOrdinaryStaticShadowStage(stage,prepared,()=>true);
  assert.equal(result.status,'absent');
  assert.equal(result.manifestSha256,pins.sourceManifestSha256);
  assert.equal(readScope.current(),false);
  assert.deepEqual(await readFile('static-export-manifest.json'),before);
  assert.equal((await readdir('.')).includes('local-static-shadow'),false);
  assert.equal(taken&&retired,true);
  await assert.rejects(finalizeOrdinaryStaticShadowStage(stage,prepared,()=>true),/REFRESH_SOURCE_INVALID/);
  const completed={...pins,sourceDir:process.cwd()};
  await assert.rejects(verifiedPrivateStaticShadowPublicationSource(completed),/REFRESH_SOURCE_INVALID/);
  const absence=await verifiedPrivateStaticShadowAbsenceSource(completed);
  assert.deepEqual(await absence.shadow.readManifest(),before);
 `);
 await run(pins,`
  const stage=await verifiedOrdinaryBaseStage(pins);
  const data=Buffer.from('raster');
  const resource={sha256:${JSON.stringify(hash(Buffer.from('raster')))},bytes:data.length};
  const descriptor={version:1,source:stage.source,inventorySha256:'c'.repeat(64),projectionPolicySha256:'d'.repeat(64),
   variants:['compact','detailed'].map(quality=>({quality,projections:[{resource}]}))};
  const preparation={status:'ready',base:{source:stage.source,manifestSha256:stage.manifestSha256},retire(){},
   take(){return {status:'complete',canonicalBake:JSON.stringify(descriptor),resources:[{sha256:resource.sha256,data}]};}};
  const result=await finalizeOrdinaryStaticShadowStage(stage,preparation,()=>true);
  assert.equal(result.status,'complete');
  const completed={...pins,sourceDir:process.cwd(),sourceManifestSha256:result.manifestSha256};
  const output=await verifiedPrivateStaticShadowPublicationSource(completed);
  const [descriptorPath,resourcePath]=output.shadow.memberPaths;
  assert.equal(JSON.parse(await output.shadow.readMember(descriptorPath)).source.bodySha256,stage.bodySha256);
  assert.deepEqual(await output.shadow.readMember(resourcePath),data);
  await assert.rejects(output.read(descriptorPath),/REFRESH_SOURCE_INVALID/);
  await assert.rejects(output.shadow.readMember('index.html'),/REFRESH_SOURCE_INVALID/);
  await assert.rejects(verifiedPrivateStaticShadowAbsenceSource(completed),/REFRESH_SOURCE_INVALID/);
  await assert.rejects(verifiedPrivateStaticShadowPublicationSource({...completed,revisionSha256:'e'.repeat(64)}),/REFRESH_SOURCE_INVALID/);
  await writeFile(resourcePath,'broken');
  await assert.rejects(output.shadow.readMember(resourcePath),/REFRESH_SOURCE_INVALID/);
 `);
 await rm(join(root,'local-static-shadow'),{recursive:true});
 await writeManifest(manifest);
 const reserved=member('Local-Static-Shadow/old.json',Buffer.from('{}'));
 await mkdir(join(root,'Local-Static-Shadow'));
 await writeFile(join(root,reserved.path),reserved.body);
 const wrong=await writeManifest({...manifest,files:[...manifest.files,
  {path:reserved.path,bytes:reserved.bytes,sha256:reserved.sha256}]});
 await run(wrong,'await assert.rejects(verifiedOrdinaryBaseStage(pins),/REFRESH_SOURCE_INVALID/);');
 await rm(join(root,'Local-Static-Shadow'),{recursive:true});
 for(const path of ['Studio.html','studio.html/entry.js']){
  if(path.includes('/'))await mkdir(join(root,'studio.html'));
  const {body,...row}=member(path,Buffer.from('editor'));
  await writeFile(join(root,path),body);
  const editor=await writeManifest({...manifest,files:[...manifest.files,row]});
  await run(editor,'await assert.rejects(verifiedOrdinaryBaseStage(pins),/REFRESH_SOURCE_INVALID/);');
  await rm(join(root,path.split('/')[0]),{recursive:true,force:true});
 }
});

test('content equality rejects changed and unclassified paths while allowing shell changes',()=>{const entries=new Map([['static-publication-index.json',{bytes:1,sha256:'a'}],['data/x.bin',{bytes:2,sha256:'b'}],['index.html',{bytes:1,sha256:'old'}]]);const generated=[{path:'static-publication-index.json',bytes:1,sha256:'a'},{path:'data/x.bin',bytes:2,sha256:'b'},{path:'index.html',bytes:10,sha256:'new'}];assert.doesNotThrow(()=>assertSamePublicationContent(entries,generated));assert.throws(()=>assertSamePublicationContent(entries,generated.map(x=>x.path==='data/x.bin'?{...x,sha256:'c'}:x)),/REFRESH_CONTENT_CHANGED/);assert.throws(()=>assertSamePublicationContent(entries,[...generated,{path:'unknown/artwork.bin',bytes:1,sha256:'x'}]),/REFRESH_CONTENT_UNCLASSIFIED/);});

test('retained editor catalogue is complete, immutable content rather than shell',()=>{
 const entry={bytes:1,sha256:'a'},catalog=new Map(EDITOR_CATALOGUE_PATHS.map(path=>[path,entry]));
 assert.equal(retainedPrivateEditor(new Map()),false);
 assert.throws(()=>retainedPrivateEditor(new Map([[EDITOR_CATALOGUE_PATHS[0],entry]])),/REFRESH_CONTENT_UNCLASSIFIED/);
 assert.throws(()=>retainedPrivateEditor(catalog),/REFRESH_CONTENT_UNCLASSIFIED/);
 catalog.set('studio.html',entry);assert.equal(retainedPrivateEditor(catalog),true);
 const generated=[...catalog].map(([path,value])=>({path,...value}));
 assert.doesNotThrow(()=>assertSamePublicationContent(catalog,generated));
 assert.throws(()=>assertSamePublicationContent(catalog,generated.filter(x=>x.path!==EDITOR_CATALOGUE_PATHS[0])),/REFRESH_CONTENT_CHANGED/);
 assert.throws(()=>assertSamePublicationContent(catalog,generated.map(x=>x.path===EDITOR_CATALOGUE_PATHS[0]?{...x,sha256:'b'}:x)),/REFRESH_CONTENT_CHANGED/);
 assert.throws(()=>assertSamePublicationContent(catalog,[...generated,{path:'furnish-catalog/other/1/model.glb',...entry}]),/REFRESH_CONTENT_UNCLASSIFIED/);
});
