// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {once} from 'node:events';
import {Agent,get,ServerResponse} from 'node:http';
import {test} from 'node:test';
import {openNativeOrdinaryShadowObserver,privateStaticShadowModulePath} from './native-ordinary-shadow-observer.mjs';

const indexPath='/static-publication-index.json';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');

async function openObserver(read){
 const index=Buffer.from('{}');
 const bytes=Buffer.from('export {};');
 return openNativeOrdinaryShadowObserver({manifestSha256:sha(index),source:{indexSha256:sha(index)},
  entries:new Map([[indexPath.slice(1),{bytes:index.length,sha256:sha(index)}]]),
  read:read??(async()=>Buffer.from(index))},{bytes,sha256:sha(bytes)},new AbortController().signal);
}

function request(observer,path,listener,agent=false){
 return get(observer.origin+path,{agent,headers:{cookie:`exhibitos_shadow_observer=${observer.cookie}`}},listener);
}

test('completed shell, module and member responses permit retirement with an idle socket',async()=>{
 const observer=await openObserver();
 const agent=new Agent({keepAlive:true});
 try{
  for(const path of ['/',privateStaticShadowModulePath,indexPath]){
   await new Promise((resolve,reject)=>{
    request(observer,path,response=>{
     assert.equal(response.statusCode,200);
     response.once('end',resolve).once('error',reject).resume();
    },agent).once('error',reject);
   });
  }
  await observer.retire();
 }finally{agent.destroy();await observer.retire();}
});

for(const path of ['/',privateStaticShadowModulePath,indexPath]){
 test(`premature close invalidates the admitted ${path} response`,async t=>{
  const observer=await openObserver();
  // Inject the same premature socket close before any final response bytes.
  t.mock.method(ServerResponse.prototype,'end',function(){this.destroy();return this;});
  try{
   const outcome=await requestClosed(observer,path);
   assert.equal(outcome,'closed');
  }finally{await assert.rejects(observer.retire(),/NATIVE_STATIC_SHADOW_OBSERVER/);}
 });
}

function requestClosed(observer,path){
 return new Promise(resolve=>request(observer,path,response=>{
  response.once('end',()=>resolve('finished')).once('error',()=>resolve('closed')).resume();
 }).once('error',()=>resolve('closed')));
}

test('retirement cannot interrupt an admitted member read and report success',async()=>{
 const admitted=new AbortController();
 const response=Promise.withResolvers();
 const observer=await openObserver(()=>{admitted.abort();return response.promise;});
 const active=requestClosed(observer,indexPath);
 if(!admitted.signal.aborted)await once(admitted.signal,'abort');
 const retirement=observer.retire();
 response.resolve(Buffer.from('{}'));
 await assert.rejects(retirement,/NATIVE_STATIC_SHADOW_OBSERVER/);
 assert.equal(await active,'closed');
});
