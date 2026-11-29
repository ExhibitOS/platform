// SPDX-License-Identifier: AGPL-3.0-or-later
import {createHash} from 'node:crypto';
import {chromium} from '@playwright/test';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {it} from 'node:test';
import {captureOrdinaryStaticShadowBrowser} from './ordinary-static-shadow-browser-capture.ts';

const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
const budget=16*1024*1024;

function fixture(t){
  const index=Buffer.from('{"kind":"synthetic index"}'), manifest=Buffer.from('{"kind":"synthetic manifest"}');
  const source={publicationId:'synthetic',indexSha256:hash(index),revisionSha256:'a'.repeat(64),bodySha256:'b'.repeat(64)};
  const stage={
    source,manifestSha256:hash(manifest),
    entries:new Map([['static-publication-index.json',{bytes:index.length,sha256:hash(index)}],
      ['unrelated/receipt.json',{bytes:11,sha256:'c'.repeat(64)}]]),
    read:t.mock.fn(async()=>Buffer.from(index)),readManifest:t.mock.fn(async()=>Buffer.from(manifest)),
    revalidate:t.mock.fn(async()=>{}),
  };
  const plan={baseManifestSha256:stage.manifestSha256,roles:[],artwork:[],depth:{
    source,spot:{key:'light/synthetic'},quality:'compact',limits:{width:1,height:1},
  }};
  let held=0;
  const parent=new AbortController();
  const owner={signal:parent.signal,current:()=>!parent.signal.aborted,reserve:t.mock.fn(bytes=>{
    held+=bytes;
    return ()=>{held-=bytes;};
  })};
  const module=Buffer.from(`
    export async function captureOwnedExportShadow(plan,owner){
      if(typeof plan.depth.sourceFor==='function')throw Error('caller callback');
      if(!owner.current())throw Error('owner');
      const bytes=await owner.read('static-export-manifest.json',4096,owner.signal);
      if(JSON.parse(new TextDecoder().decode(bytes)).kind!=='synthetic manifest')throw Error('manifest');
      if(!(await fetch('/static-publication-index.json')).ok)throw Error('index');
      if((await fetch('/unrelated/receipt.json')).status!==404)throw Error('unrelated');
      const release=owner.reserve(4);
      if(!release)throw Error('pixel budget');
      const pixels=new Uint8Array([21,42,63,84]);
      return {source:plan.depth.source,manifestSha256:plan.baseManifestSha256,quality:'compact',
        light:'light/synthetic',width:1,height:1,pixels,close(){pixels.fill(0);release();}};
    }
  `);
  return {stage,plan,parent,owner,bundle:{bytes:module,sha256:hash(module)},held:()=>held};
}

it('loans only scoped bytes and returns one pixel buffer after real headless Chromium closes',{timeout:20000},async t=>{
  const x=fixture(t),launch=chromium.launch.bind(chromium);
  let browser;
  t.mock.method(chromium,'launch',async options=>(browser=await launch(options)));
  x.stage.revalidate.mock.mockImplementationOnce(async()=>{assert.equal(browser?.isConnected(),false);},1);
  const capture=await captureOrdinaryStaticShadowBrowser(x.stage,x.plan,x.bundle,x.owner,budget);
  assert.equal(capture?.status,'captured');
  assert.deepEqual(capture.pixels,Buffer.from([21,42,63,84]));
  assert.equal(x.stage.readManifest.mock.callCount(),1);
  assert.deepEqual(x.stage.read.mock.calls.map(call=>call.arguments),[['static-publication-index.json']]);
  assert.equal(x.stage.revalidate.mock.callCount(),2);
  assert.equal(x.held(),4);
  capture.close();capture.close();
  assert.deepEqual(capture.pixels,Buffer.alloc(4));
  assert.equal(x.held(),0);
});

it('discards a capture if the stage changed while Chromium was active',{timeout:20000},async t=>{
  const x=fixture(t);
  x.stage.revalidate.mock.mockImplementationOnce(async()=>{throw Error('synthetic stage drift');},1);
  await assert.rejects(captureOrdinaryStaticShadowBrowser(x.stage,x.plan,x.bundle,x.owner,budget),/synthetic stage drift/);
  assert.equal(x.held(),0);
});

it('rejects a rewritten browser module before launch',async t=>{
  const x=fixture(t),launch=t.mock.method(chromium,'launch');
  await assert.rejects(captureOrdinaryStaticShadowBrowser(x.stage,x.plan,{...x.bundle,sha256:'c'.repeat(64)},x.owner,budget),/SHADOW_HOST_RENDERER/);
  assert.equal(launch.mock.callCount(),0);
  assert.equal(x.held(),0);
});

it('withholds output and retains the host reservation on unconfirmed retirement',{timeout:20000},async t=>{
  const x=fixture(t),launch=chromium.launch.bind(chromium);
  t.mock.method(chromium,'launch',async options=>{
    const browser=await launch(options),close=browser.close.bind(browser);
    t.mock.method(browser,'close',async()=>{
      await close();
      throw Error('synthetic retirement uncertainty');
    });
    return browser;
  });
  await assert.rejects(captureOrdinaryStaticShadowBrowser(x.stage,x.plan,x.bundle,x.owner,budget),/SHADOW_HOST_RETIRE_UNCONFIRMED/);
  assert.equal(x.stage.revalidate.mock.callCount(),1);
  assert.ok(x.held()>=budget);
});

it('invokes the production-linked private browser entry against a synthetic rejected source',{timeout:25000},async t=>{
  const {build}=await import('esbuild');
  const root=new URL('..',import.meta.url);
  const {outputFiles}=await build({
    absWorkingDir:fileURLToPath(root),entryPoints:['apps/web/src/headless-scene-snapshot.tsx'],
    outfile:'dist-agent/renderer.js',bundle:true,write:false,platform:'browser',format:'esm',jsx:'automatic',
    define:{'process.env.NODE_ENV':'"production"'},loader:{'.png':'dataurl','.svg':'dataurl'},
  });
  const x=fixture(t),bytes=outputFiles[0].contents;
  Object.assign(x.plan.depth,{
    spot:{key:'light/synthetic',angle:.2},
    geometryPolicy:{beamHalfAngle:.2,projectionHalfAngle:.3,projectionAspect:1},
    projection:{projectionHalfAngle:.3,projectionAspect:1},
    expected:[],
  });
  await assert.rejects(captureOrdinaryStaticShadowBrowser(x.stage,x.plan,{bytes,sha256:hash(bytes)},x.owner,budget),
    /Error: STATIC_INDEX\b/);
  assert.deepEqual(x.stage.read.mock.calls.map(call=>call.arguments),[['static-publication-index.json']]);
  assert.equal(x.held(),0);
});

it('returns a verified absence separately from an aborted host',{timeout:20000},async t=>{
  const x=fixture(t),bytes=Buffer.from('export async function captureOwnedExportShadow(){return undefined;}');
  assert.deepEqual(await captureOrdinaryStaticShadowBrowser(x.stage,x.plan,{bytes,sha256:hash(bytes)},x.owner,budget),
    {status:'absent',source:x.stage.source,manifestSha256:x.stage.manifestSha256});
  assert.equal(x.stage.revalidate.mock.callCount(),2);
  assert.equal(x.held(),0);

  const aborted=fixture(t),launch=chromium.launch.bind(chromium);
  let browser;
  t.mock.method(chromium,'launch',async options=>(browser=await launch(options)));
  aborted.stage.readManifest.mock.mockImplementation(async()=>{
    aborted.parent.abort();
    return Buffer.from('{"kind":"synthetic manifest"}');
  });
  assert.equal(await captureOrdinaryStaticShadowBrowser(aborted.stage,aborted.plan,aborted.bundle,aborted.owner,budget),undefined);
  assert.equal(browser?.isConnected(),false);
  assert.equal(aborted.stage.revalidate.mock.callCount(),1);
  assert.equal(aborted.held(),0);
});
