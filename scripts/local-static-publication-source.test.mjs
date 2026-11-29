// SPDX-License-Identifier: AGPL-3.0-or-later
import test from 'node:test';
import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,writeFile,symlink,rm,stat} from 'node:fs/promises';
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

test('content equality rejects changed and unclassified paths while allowing shell changes',()=>{const entries=new Map([['static-publication-index.json',{bytes:1,sha256:'a'}],['data/x.bin',{bytes:2,sha256:'b'}],['index.html',{bytes:1,sha256:'old'}]]);const generated=[{path:'static-publication-index.json',bytes:1,sha256:'a'},{path:'data/x.bin',bytes:2,sha256:'b'},{path:'index.html',bytes:10,sha256:'new'}];assert.doesNotThrow(()=>assertSamePublicationContent(entries,generated));assert.throws(()=>assertSamePublicationContent(entries,generated.map(x=>x.path==='data/x.bin'?{...x,sha256:'c'}:x)),/REFRESH_CONTENT_CHANGED/);assert.throws(()=>assertSamePublicationContent(entries,[...generated,{path:'unknown/artwork.bin',bytes:1,sha256:'x'}]),/REFRESH_CONTENT_UNCLASSIFIED/);});

test('ordinary base stage stays bound to its cwd and excludes the reserved shadow namespace',async()=>{
 const parent=await mkdtemp(join(tmpdir(),'exhibitos-base-stage-test-'));
 const root=join(parent,'stage'),moved=join(parent,'held');
 try{
  await mkdir(root,{mode:0o700});
  await mkdir(join(root,'data'));
  const publicationId='625618bf-8b63-448c-abd6-08f1bb7dd68e',revisionSha256='a'.repeat(64);
  const body=Buffer.from(JSON.stringify({publication:{id:publicationId,revisionSha256,status:'published'}}));
  const row={path:'data/'+hash(body)+'.json',bytes:body.length,sha256:hash(body)};
  const index=Buffer.from(JSON.stringify({version:1,publication:{...row,mime:'application/json'},assets:[]}));
  const html='ordinary entry for '+hash(index);
  const files=new Map([[row.path,body],['static-publication-index.json',index],['index.html',Buffer.from(html)]]);
  for(const [path,data] of files)await writeFile(join(root,path),data);
  const manifest=Buffer.from(JSON.stringify({format:'exhibitos-static-publication-v1',publicationId,revisionSha256,indexSha256:hash(index),
   files:[...files].map(([path,data])=>({path,bytes:data.length,sha256:hash(data)}))}));
  await writeFile(join(root,'static-export-manifest.json'),manifest);
  const identity=await stat(root,{bigint:true});
  const request={rootIdentity:{device:BigInt.asUintN(64,identity.dev).toString(),inode:BigInt.asUintN(64,identity.ino).toString()},
   sourceManifestSha256:hash(manifest),indexSha256:hash(index),publicationId,revisionSha256};
  const sourceURL=new URL('./local-static-publication-source.mjs',import.meta.url).href;
  const child=async()=>{
   const assert=(await import('node:assert/strict')).default;
   const {mkdir,rename,readFile,writeFile,symlink,rm}=await import('node:fs/promises');
   const {join,dirname}=await import('node:path');
   const {createHash}=await import('node:crypto');
   const {sourceURL,request,root,moved,row,html}=JSON.parse(process.argv[1]);
   const {finalizeOrdinaryStaticShadowStage,localStaticPublicationSource,planOrdinaryStaticShadowCompanions,verifiedOrdinaryBaseStage,verifiedPrivateStaticShadowPublicationSource}=await import(sourceURL);
   const invalid=/REFRESH_SOURCE_INVALID/;
   await assert.rejects(verifiedOrdinaryBaseStage({...request,sourceDir:root}),invalid);
   await assert.rejects(verifiedOrdinaryBaseStage({...request,rootIdentity:{...request.rootIdentity,inode:(BigInt(request.rootIdentity.inode)+1n).toString()}}),invalid);
   await assert.rejects(verifiedOrdinaryBaseStage({...request,revisionSha256:'b'.repeat(64)}),invalid);
   let cancelled=false;
   const verified=await verifiedOrdinaryBaseStage(request,{cancelled:()=>cancelled});
   assert.equal(verified.bodySha256,row.sha256);
   await rename(root,moved);
   await mkdir(root);
   await writeFile(join(root,'index.html'),'decoy');
   assert.equal((await verified.read('index.html')).toString(),html);
   assert.equal((await (await verifiedOrdinaryBaseStage(request)).read('index.html')).toString(),html);
   const manifestName='static-export-manifest.json';
   const stock=await readFile(manifestName);
   const {openNativeOrdinaryShadowObserver}=await import(new URL('./native-ordinary-shadow-observer.mjs',sourceURL));
   const observerModule=Buffer.from('export const heldSourceTest=true;');
   const observer=await openNativeOrdinaryShadowObserver(verified,{
    bytes:observerModule,sha256:createHash('sha256').update(observerModule).digest('hex'),
   },new AbortController().signal);
   const observerUrl=observer.origin+'/'+manifestName;
   const options={headers:{cookie:'exhibitos_shadow_observer='+observer.cookie}};
   try{
    const response=await fetch(observerUrl,options);
    assert.equal(response.status,200);
    assert.equal(createHash('sha256').update(Buffer.from(await response.arrayBuffer())).digest('hex'),request.sourceManifestSha256);
   }finally{await observer.retire();}
   await assert.rejects(fetch(observerUrl,options));
   const borrowed=await verified.readManifest();
   assert.deepEqual(borrowed,stock);
   borrowed.fill(0);
   assert.deepEqual(await verified.readManifest(),stock);
   const originalBody=await readFile(row.path);
   const original=JSON.parse(stock);
   const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
   for(const [path,reserved] of [
    ['local-static-shadow',true],['LoCaL-StAtIc-ShAdOw/depth.bin',true],['local-static-shadowed/data.bin',false],
   ]){
    const bytes=Buffer.from('generated');
    await mkdir(dirname(path),{recursive:true});
    await writeFile(path,bytes);
    const candidate=Buffer.from(JSON.stringify({...original,files:[...original.files,{path,bytes:bytes.length,sha256:sha(bytes)}]}));
    await writeFile(manifestName,candidate);
    const pins={...request,sourceManifestSha256:sha(candidate)};
    const ordinary=await localStaticPublicationSource({...pins,sourceDir:moved});
    assert.deepEqual(await ordinary.read(path),bytes);
    await assert.rejects(verified.revalidate(),invalid);
    await assert.rejects(verified.readManifest(),invalid);
    if(reserved)await assert.rejects(verifiedOrdinaryBaseStage(pins),invalid);
    else assert.deepEqual(await (await verifiedOrdinaryBaseStage(pins)).read(path),bytes);
    await rm(path.split('/')[0],{recursive:true});
   }
   await writeFile(manifestName,stock);
   await verified.revalidate();
   const bindRelease=(release,pins=verified)=>{
    const preparation={status:'ready',base:{source:pins.source,manifestSha256:pins.manifestSha256},
     retire(){release=undefined;},
     take(){const value=release;this.retire();return value;}};
    return preparation;
   };
   assert.deepEqual(planOrdinaryStaticShadowCompanions(verified,bindRelease({status:'absent'})),{status:'absent'});
   const resource=Buffer.from('opaque fake projection bytes');
   const sha256=sha(resource);
   const descriptor=JSON.stringify({version:1,source:verified.source,inventorySha256:'c'.repeat(64),projectionPolicySha256:'d'.repeat(64),variants:['compact','detailed'].map(quality=>({
    quality,projections:[{resource:{sha256,bytes:resource.length}}],
   }))});
   const candidate={status:'complete',canonicalBake:descriptor,resources:[{sha256,data:resource}]};
   const preparation=bindRelease(candidate);
   const plan=planOrdinaryStaticShadowCompanions(verified,preparation);
   assert.equal(plan.status,'complete');
   assert.equal(plan.baseManifestSha256,verified.manifestSha256);
   assert.deepEqual(plan.companions.map(entry=>entry.path),[
    'local-static-shadow/'+sha(Buffer.from(descriptor))+'.json','local-static-shadow/'+sha256+'.bin',
   ]);
   assert.equal(plan.companions[0].data.toString(),descriptor);
   assert.deepEqual(plan.companions[1].data,resource);
   assert.ok(plan.manifest.subarray(0,stock.length-2).equals(stock.subarray(0,-2)));
   assert.deepEqual(JSON.parse(plan.manifest).files.slice(0,original.files.length),original.files);
   assert.equal(plan.manifestSha256,sha(plan.manifest));
   assert.deepEqual(await readFile(manifestName),stock);
   assert.deepEqual(await readFile(row.path),await verified.read(row.path));
   assert.equal((await verified.read('index.html')).toString(),html);
   await assert.rejects(readFile('local-static-shadow/'+sha256+'.bin'),{code:'ENOENT'});
   assert.throws(()=>planOrdinaryStaticShadowCompanions(verified,preparation),invalid);
   assert.throws(()=>planOrdinaryStaticShadowCompanions({...verified},bindRelease(candidate)),invalid);
   assert.throws(()=>planOrdinaryStaticShadowCompanions(verified,bindRelease(candidate,{...verified,manifestSha256:'b'.repeat(64)})),invalid);
   assert.throws(()=>planOrdinaryStaticShadowCompanions(verified,bindRelease({...candidate,resources:[{sha256,data:Buffer.alloc(resource.length)}]})),invalid);
   const declined=await verifiedOrdinaryBaseStage(request);
   assert.deepEqual(await finalizeOrdinaryStaticShadowStage(declined,bindRelease({status:'absent'}),()=>true),{
    status:'absent',baseManifestSha256:sha(stock),manifestSha256:sha(stock),
    files:original.files.length+1,bytes:original.files.reduce((total,file)=>total+file.bytes,stock.length),
   });
   assert.deepEqual(await readFile(manifestName),stock);
   await assert.rejects(finalizeOrdinaryStaticShadowStage(declined,bindRelease(candidate),()=>true),invalid);
   const retired=await verifiedOrdinaryBaseStage(request);
   await assert.rejects(finalizeOrdinaryStaticShadowStage(retired,bindRelease(candidate),()=>false),/REFRESH_CANCELLED/);
   const drifted=await verifiedOrdinaryBaseStage(request);
   await writeFile(row.path,'changed source');
   await assert.rejects(finalizeOrdinaryStaticShadowStage(drifted,bindRelease(candidate),()=>true),invalid);
   await assert.rejects(readFile(plan.companions[0].path),{code:'ENOENT'});
   assert.deepEqual(await readFile(manifestName),stock);
   await writeFile(row.path,originalBody);
   verified.entries.set('extra',{bytes:0});
   await assert.rejects(verified.read('extra'),invalid);
   await rm(row.path);
   await symlink('../index.html',row.path);
   await assert.rejects(verified.read(row.path));
   cancelled=true;
   await assert.rejects(verified.read('index.html'),/REFRESH_CANCELLED/);
   await assert.rejects(verified.readManifest(),/REFRESH_CANCELLED/);
   await rm(row.path);
   await writeFile(row.path,originalBody);
   const ready=await verifiedOrdinaryBaseStage(request);
   const finalized=await finalizeOrdinaryStaticShadowStage(ready,bindRelease(candidate),()=>true);
   const finalFiles=JSON.parse(plan.manifest).files;
   assert.deepEqual(finalized,{status:'complete',baseManifestSha256:sha(stock),manifestSha256:sha(plan.manifest),
    files:finalFiles.length+1,bytes:finalFiles.reduce((total,file)=>total+file.bytes,plan.manifest.length)});
   assert.deepEqual(await readFile(manifestName),plan.manifest);
   for(const entry of plan.companions)assert.deepEqual(await readFile(entry.path),entry.data);
   assert.equal((await readFile('index.html')).toString(),html);
   assert.equal(await readFile(join(root,'index.html'),'utf8'),'decoy');
   await assert.rejects(verifiedOrdinaryBaseStage({...request,sourceManifestSha256:finalized.manifestSha256}),invalid);
   const openPrivate=sourceManifestSha256=>verifiedPrivateStaticShadowPublicationSource({...request,sourceDir:moved,sourceManifestSha256});
   await assert.rejects(openPrivate(request.sourceManifestSha256),invalid);
   const source=await openPrivate(finalized.manifestSha256);
   assert.deepEqual(source.shadow.source,ready.source);
   assert.deepEqual(source.shadow.memberPaths,plan.companions.map(entry=>entry.path));
   assert.deepEqual(await source.shadow.readManifest(),plan.manifest);
   assert.deepEqual(await source.shadow.readMember(plan.companions[1].path),resource);
   assert.deepEqual([...source.entries.keys()],original.files.map(file=>file.path));
   await assert.rejects(source.read(manifestName),invalid);
   await assert.rejects(source.read(plan.companions[0].path),invalid);
   await assert.rejects(source.shadow.readMember('index.html'),invalid);
   const extraBytes=Buffer.from('unreferenced projection');
   const extraSha=sha(extraBytes),extraPath='local-static-shadow/'+extraSha+'.bin';
   await writeFile(extraPath,extraBytes);
   const extraManifest=Buffer.from(JSON.stringify({...original,files:[...finalFiles,{path:extraPath,bytes:extraBytes.length,sha256:extraSha}]}));
   await writeFile(manifestName,extraManifest);
   await assert.rejects(openPrivate(sha(extraManifest)),invalid);
   await assert.rejects(source.shadow.readManifest(),invalid);
   await rename(moved,moved+'-original');
   await mkdir(moved,{mode:0o700});
   await assert.rejects(source.shadow.readMember(plan.companions[1].path),invalid);
  };
  await promisify(execFile)(process.execPath,['--input-type=module','-e','await ('+child.toString()+')()',
   JSON.stringify({sourceURL,request,root,moved,row,html})],{cwd:root,timeout:10000});
 }finally{await rm(parent,{recursive:true,force:true});}
});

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
