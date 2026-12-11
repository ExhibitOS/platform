// SPDX-License-Identifier: AGPL-3.0-or-later
import {createHash,randomBytes,timingSafeEqual} from 'node:crypto';
import {once} from 'node:events';
import {constants} from 'node:fs';
import {lstat,open} from 'node:fs/promises';
import {createServer} from 'node:http';

export const privateStaticShadowModulePath='/__exhibitos/owner-shadow-renderer.js';
const cookieName='exhibitos_shadow_observer';
const manifestPath='/static-export-manifest.json';
const indexPath='/static-publication-index.json';
const maxModuleBytes=25*1024*1024;
const maxActiveBytes=100*1024*1024;
const sha=/^[a-f0-9]{64}$/;
const stageMember=/^\/(?:data\/[a-f0-9]{64}\.(?:json|bin)|(?:floor-textures|surface-material-textures)\/(?:[A-Za-z0-9_-]+\/)+[A-Za-z0-9_-]+\.png|basis\/(?:basis_transcoder\.(?:js|wasm)|exhibitos-basis-worker\.js))$/;
const invalid=()=>Error('NATIVE_STATIC_SHADOW_OBSERVER');
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');

// The Native owner already admitted the Runtime inventory. Reopen only this
// installed module relative to the worker, never from its stage cwd or argv.
export async function readNativeStaticShadowModule(sha256,signal){
 if(!sha.test(sha256))throw invalid();
 signal.throwIfAborted();
 for(const part of ['../apps/','../apps/web/','../apps/web/dist-private-static-shadow/']){
  if(!(await lstat(new URL(part.slice(0,-1),import.meta.url))).isDirectory())throw invalid();
 }
 const url=new URL('../apps/web/dist-private-static-shadow/renderer.js',import.meta.url);
 const handle=await open(url,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 let bytes,valid=false;
 try{
  const before=await handle.stat({bigint:true});
  if(!before.isFile()||before.size<1n||before.size>BigInt(maxModuleBytes))throw invalid();
  bytes=Buffer.alloc(Number(before.size));
  let offset=0;
  while(offset<bytes.length){
   signal.throwIfAborted();
   const {bytesRead}=await handle.read(bytes,offset,bytes.length-offset,offset);
   if(!bytesRead)throw invalid();
   offset+=bytesRead;
  }
  signal.throwIfAborted();
  const after=await handle.stat({bigint:true});
  if(before.size!==after.size||before.mtimeNs!==after.mtimeNs||before.ctimeNs!==after.ctimeNs||
     digest(bytes)!==sha256)throw invalid();
  valid=true;
  return {bytes,sha256};
 }finally{
  if(!valid)bytes?.fill(0);
  await handle.close();
 }
}

function mime(path){
 if(path.endsWith('.json'))return 'application/json';
 if(path.endsWith('.js'))return 'text/javascript; charset=utf-8';
 if(path.endsWith('.wasm'))return 'application/wasm';
 if(path.endsWith('.png'))return 'image/png';
 return 'application/octet-stream';
}

function matchesCookie(value,token){
 if(typeof value!=='string'||!value.startsWith(cookieName+'='))return false;
 const candidate=value.slice(cookieName.length+1);
 if(!/^[A-Za-z0-9_-]{43}$/.test(candidate))return false;
 return timingSafeEqual(Buffer.from(candidate,'ascii'),token);
}

/** One job's verified, read-only cwd capability. No public or general static
 * hosting, and no cookies or other credentials from the ordinary profile. */
export async function openNativeOrdinaryShadowObserver(stage,module,signal){
 signal.throwIfAborted();
 if(!Buffer.isBuffer(module?.bytes)||!module.bytes.length||module.bytes.length>maxModuleBytes||
    !sha.test(module.sha256)||digest(module.bytes)!==module.sha256||
    !sha.test(stage.manifestSha256)||!sha.test(stage.source.indexSha256)||
    stage.entries.get(indexPath.slice(1))?.sha256!==stage.source.indexSha256)throw invalid();
 const token=Buffer.from(randomBytes(32).toString('base64url'),'ascii');
 const script=Buffer.from(module.bytes);
 const shell=Buffer.from('<!doctype html><meta charset="utf-8"><meta name="exhibitos-static-index" content="'+
    stage.source.indexSha256+'"><title>ExhibitOS</title>');
 const entries=new Map(stage.entries);
 const active=new Set();
 const admitted=new Set();
 let origin,revoked=false,failed=false,activeBytes=0,retirement;
 const headers={
  'Cache-Control':'no-store',
  'Content-Security-Policy':"default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; img-src 'self' blob: data:; style-src 'unsafe-inline'; worker-src 'self' blob:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  'Cross-Origin-Resource-Policy':'same-origin',
  'Referrer-Policy':'no-referrer',
  'X-Content-Type-Options':'nosniff',
 };
 async function serve(request,response){
  const deny=status=>{response.writeHead(status,headers);response.end();};
  if(revoked||signal.aborted)return deny(410);
  if(request.method!=='GET'||request.headers['transfer-encoding']||request.headers['content-length']||
     request.headers.host!==origin?.slice('http://'.length)||
     !matchesCookie(request.headers.cookie,token))return deny(404);
  const path=request.url;
  const generated=path==='/'?shell:path===privateStaticShadowModulePath?script:undefined;
  const member=path&&(path===indexPath||stageMember.test(path))?entries.get(path.slice(1)):undefined;
  const manifest=path===manifestPath;
  if(!generated&&!member&&!manifest)return deny(404);
  admitted.add(response);
  const incomplete=()=>{if(!response.writableFinished)failed=true;};
  response.once('close',incomplete);
  let reserved=0;
  let bytes;
  try{
   if(generated)bytes=generated;
   else{
    const allowance=manifest?2*1024*1024:member.bytes;
    if(!Number.isSafeInteger(allowance)||allowance<1||allowance>25*1024*1024||
       activeBytes+allowance>maxActiveBytes)throw invalid();
    reserved=allowance;
    activeBytes+=reserved;
    bytes=manifest?await stage.readManifest():await stage.read(path.slice(1));
    if(!Buffer.isBuffer(bytes)||!bytes.length||bytes.length>allowance||
       member&&bytes.length!==member.bytes||digest(bytes)!==(manifest?stage.manifestSha256:member.sha256))throw invalid();
   }
   if(revoked||signal.aborted||response.destroyed)throw invalid();
   response.writeHead(200,{...headers,'Content-Length':bytes.length,
    'Content-Type':path==='/'?'text/html; charset=utf-8':mime(path)});
   response.end(bytes);
   await endResponse(response);
  }finally{
   incomplete();
   response.off('close',incomplete);
   admitted.delete(response);
   if(!generated&&Buffer.isBuffer(bytes))bytes.fill(0);
   activeBytes-=reserved;
  }
 }
 const server=createServer({headersTimeout:5000,requestTimeout:10000,keepAliveTimeout:1000,maxHeaderSize:8192},
  (request,response)=>{
   const task=serve(request,response).catch(()=>{
    failed=true;
    response.destroy();
   }).finally(()=>active.delete(task));
   active.add(task);
  });
 server.maxConnections=12;
 server.maxHeadersCount=24;
 const retire=()=>retirement??=(async()=>{
  const interrupted=signal.aborted||[...admitted].some(response=>!response.writableFinished);
  revoked=true;
  signal.removeEventListener('abort',abort);
  try{
   const closed=new Promise((resolve,reject)=>server.close(error=>error?reject(error):resolve()));
   if(interrupted||failed)server.closeAllConnections();
   else server.closeIdleConnections();
   await Promise.all([closed,Promise.all(active)]);
   if(interrupted||failed||active.size||admitted.size||activeBytes!==0)throw invalid();
  }finally{
   script.fill(0);token.fill(0);
  }
 })();
 const abort=()=>{retire().catch(()=>{});};
 try{
  server.listen({host:'127.0.0.1',port:0,exclusive:true});
  await once(server,'listening');
 }catch(error){
  script.fill(0);token.fill(0);
  throw error;
 }
 const address=server.address();
 if(!address||typeof address==='string'||address.address!=='127.0.0.1'){
  await retire();
  throw invalid();
 }
 origin='http://127.0.0.1:'+address.port;
 signal.addEventListener('abort',abort,{once:true});
 if(signal.aborted){
  await retire();
  signal.throwIfAborted();
 }
 return {origin,cookie:token.toString('ascii'),retire};
}

function endResponse(response){
 if(response.writableFinished)return Promise.resolve();
 if(response.destroyed)return Promise.reject(invalid());
 return new Promise((resolve,reject)=>{
  const done=()=>{
   response.off('finish',done);
   response.off('close',done);
   if(response.writableFinished)resolve();
   else reject(invalid());
  };
  response.once('finish',done);
  response.once('close',done);
 });
}
