// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import test from 'node:test';
import {openNativeOrdinaryShadowObserver,privateStaticShadowModulePath} from './native-ordinary-shadow-observer.mjs';

const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');

function fixture(){
 const index=Buffer.from('{}'), manifest=Buffer.from('{"files":[]}'), bundle=Buffer.from('export const smoke = true;');
 const body=Buffer.from('{"id":"smoke"}'), member='data/'+sha256(body)+'.json';
 const files=new Map([['static-publication-index.json',index],[member,body],['private.json',Buffer.from('private')]]);
 const stage={source:{indexSha256:sha256(index)},manifestSha256:sha256(manifest),
  entries:new Map([...files].map(([path,bytes])=>[path,{sha256:sha256(bytes),bytes:bytes.length}])),
  async read(path){return Buffer.from(files.get(path));},
  async readManifest(){return Buffer.from(manifest);},
 };
 return {stage,member,index,manifest,body,bundle,module:{bytes:bundle,sha256:sha256(bundle)}};
}

test('offers only exact authenticated stage and module bytes, then closes the loopback',async()=>{
 const f=fixture(), observer=await openNativeOrdinaryShadowObserver(f.stage,f.module,new AbortController().signal);
 const headers={cookie:'exhibitos_shadow_observer='+observer.cookie};
 const get=(path,options={headers})=>fetch(observer.origin+path,options);
 try{
  assert.match(observer.origin,/^http:\/\/127\.0\.0\.1:[1-9][0-9]+$/);
  assert.match(observer.cookie,/^[A-Za-z0-9_-]{43}$/);
  assert.equal((await get('/',{})).status,404);
  assert.equal((await get('/',{headers:{cookie:headers.cookie+'; '+headers.cookie}})).status,404);
  assert.equal((await get('/',{method:'HEAD',headers})).status,404);
  for(const path of ['/private.json','/studio.html','/static-export-manifest.json?test','/api/v1/health'])
   assert.equal((await get(path)).status,404);
  const shell=await get('/');
  assert.equal(shell.headers.get('cache-control'),'no-store');
  assert.match(await shell.text(),new RegExp('exhibitos-static-index.*'+f.stage.source.indexSha256));
  for(const [path,expected] of [[privateStaticShadowModulePath,f.bundle],['/static-export-manifest.json',f.manifest],
   ['/static-publication-index.json',f.index],['/'+f.member,f.body]]){
   const response=await get(path);
   assert.equal(response.status,200);
   assert.deepEqual(Buffer.from(await response.arrayBuffer()),expected);
  }
 }finally{await observer.retire();}
 await assert.rejects(get('/'));
});

test('revokes immediately and waits for the exact in-flight stage reader, clearing its buffer',async()=>{
 const f=fixture(),entered=Promise.withResolvers(),release=Promise.withResolvers();
 let read;
 f.stage.read=async()=>{
  entered.resolve();
  await release.promise;
  read=Buffer.from(f.body);
  return read;
 };
 const observer=await openNativeOrdinaryShadowObserver(f.stage,f.module,new AbortController().signal);
 const get=()=>fetch(observer.origin+'/'+f.member,{headers:{cookie:'exhibitos_shadow_observer='+observer.cookie}});
 const active=get();active.catch(()=>{});
 await entered.promise;
 let retired=false;
 const retiring=observer.retire().then(()=>{retired=true;});
 try{
  await assert.rejects(active);
  await assert.rejects(get());
  assert.equal(retired,false);
 }finally{release.resolve();await retiring;}
 assert.deepEqual(read,Buffer.alloc(f.body.length));
});

test('refuses a module digest mismatch and cannot positively retire after a stale member read',async()=>{
 const f=fixture(),signal=new AbortController().signal;
 await assert.rejects(openNativeOrdinaryShadowObserver(f.stage,{...f.module,sha256:'a'.repeat(64)},signal),
  /NATIVE_STATIC_SHADOW_OBSERVER/);
 f.stage.read=async()=>Buffer.alloc(f.body.length,1);
 const observer=await openNativeOrdinaryShadowObserver(f.stage,f.module,signal);
 try{
  await assert.rejects(fetch(observer.origin+'/'+f.member,{headers:{cookie:'exhibitos_shadow_observer='+observer.cookie}}));
 }finally{await assert.rejects(observer.retire(),/NATIVE_STATIC_SHADOW_OBSERVER/);}
});
