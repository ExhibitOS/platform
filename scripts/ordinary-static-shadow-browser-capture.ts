// SPDX-License-Identifier: AGPL-3.0-or-later
import {createHash,randomUUID} from 'node:crypto';
import {chromium,type Browser,type BrowserContext,type Page,type Route} from '@playwright/test';
import type {ShadowCapturePlan} from '../apps/web/src/headless-static-shadow';

type Source=ShadowCapturePlan['depth']['source'];
type Stage=Readonly<{
  source:Source;
  manifestSha256:string;
  entries:ReadonlyMap<string,Readonly<{bytes:number;sha256:string}>>;
  // Both readers return fresh stage-owned buffers, consumed by this host.
  readManifest():Promise<Uint8Array>;
  read(path:string):Promise<Uint8Array>;
  revalidate():Promise<void>;
}>;
type Owner=Readonly<{
  signal:AbortSignal;
  current():boolean;
  reserve(bytes:number):(()=>void)|undefined;
}>;
type MountedCapture=typeof import('../apps/web/src/headless-static-shadow')['captureOwnedExportShadow'];
const sha=/^[a-f0-9]{64}$/;
const hash=(bytes:Uint8Array)=>createHash('sha256').update(bytes).digest('hex');
const sameSource=(a:Source,b:Source)=>a.publicationId===b.publicationId&&a.revisionSha256===b.revisionSha256&&
  a.indexSha256===b.indexSha256&&a.bodySha256===b.bodySha256;
const modulePath='/__exhibitos/owner-shadow-renderer.js';
const manifestPath='/static-export-manifest.json';
const indexPath='/static-publication-index.json';
const origin='http://127.0.0.1:41943';
const mib=1024*1024;
const stageMember=/^\/(?:data\/[a-f0-9]{64}\.(?:json|bin)|(?:floor-textures|surface-material-textures)\/(?:[A-Za-z0-9_-]+\/)+[A-Za-z0-9_-]+\.png|basis\/(?:basis_transcoder\.(?:js|wasm)|exhibitos-basis-worker\.js))$/;
const mime=(path:string)=>path.endsWith('.js')?'text/javascript':path.endsWith('.wasm')?'application/wasm':
  path.endsWith('.png')?'image/png':path.endsWith('.json')?'application/json':'application/octet-stream';

async function captureInsideOwnerPage({plan,entry,expectedBytes,browserLimit}:{
  plan:ShadowCapturePlan;entry:string;expectedBytes:number;browserLimit:number;
}) {
  const {captureOwnedExportShadow}=await import(/* @vite-ignore */ entry) as {captureOwnedExportShadow:MountedCapture};
  const signal=AbortSignal.timeout(35000);
  let reserved=0;
  const current=()=>!signal.aborted;
  const capture=await captureOwnedExportShadow(plan,{
    signal,current,
    reserve(bytes){
      if(!current()||!Number.isSafeInteger(bytes)||bytes<1||bytes>browserLimit-reserved)return;
      reserved+=bytes;
      let released=false;
      return ()=>{if(!released){released=true;reserved-=bytes;}};
    },
    async read(path,maximum,readSignal){
      if(path!=='static-export-manifest.json'||maximum<1||maximum>2*1024*1024)throw Error('SHADOW_HOST_MEMBER');
      const response=await fetch('/'+path,{signal:readSignal,cache:'no-store',redirect:'error'});
      const length=Number(response.headers.get('content-length'));
      if(!response.ok||!Number.isSafeInteger(length)||length<=0||length>maximum)throw Error('SHADOW_HOST_MEMBER');
      const buffer=new Uint8Array(await response.arrayBuffer());
      if(buffer.length!==length)throw Error('SHADOW_HOST_MEMBER');
      return buffer;
    },
  });
  try{
    if(!current()||!capture)return;
    const {pixels,source,manifestSha256,quality,light,width,height}=capture;
    if(!(pixels instanceof Uint8Array)||pixels.byteLength!==expectedBytes||
      width!==plan.depth.limits.width||height!==plan.depth.limits.height)throw Error('SHADOW_HOST_PIXELS');
    const toBase64=(pixels as Uint8Array & {toBase64?:()=>string}).toBase64;
    if(typeof toBase64!=='function')throw Error('SHADOW_HOST_TRANSFER_UNAVAILABLE');
    return {source,manifestSha256,quality,light,width,height,encoded:toBase64.call(pixels)};
  }finally{capture?.close();}
}

/** Own one stage-scoped Chromium generation and return one host pixel allocation
 * after the page, context, browser and their in-flight reads have returned.
 * The caller owns stage verification, the renderer bundle pin, and any later
 * encoding or output publication. A failed close never admits an observation.
 * An undefined return supplies no settled observation, including cancellation. */
export async function captureOrdinaryStaticShadowBrowser(
  stage:Stage, input:ShadowCapturePlan, bundle:Readonly<{bytes:Uint8Array;sha256:string}>,
  owner:Owner, browserLimit:number,
) {
  const signal=AbortSignal.any([owner.signal,AbortSignal.timeout(65000)]);
  const current=()=>!signal.aborted&&owner.current();
  let plan:ShadowCapturePlan;
  try{plan=structuredClone(input);}catch{return;}
  const planBytes=Buffer.byteLength(JSON.stringify(plan));
  if(planBytes>2*mib)return;
  const width=plan.depth.limits.width,height=plan.depth.limits.height;
  const pixelBytes=4*width*height,encodedLength=4*Math.ceil(pixelBytes/3);
  if(!current()||!sameSource(plan.depth.source,stage.source)||plan.baseManifestSha256!==stage.manifestSha256||
    !sha.test(stage.manifestSha256)||!sha.test(stage.source.indexSha256)||
    !Number.isSafeInteger(width)||width<1||!Number.isSafeInteger(height)||height<1||pixelBytes>25*mib||
    !Number.isSafeInteger(browserLimit)||browserLimit<pixelBytes||browserLimit>256*mib||
    !(bundle.bytes instanceof Uint8Array)||!bundle.bytes.length||bundle.bytes.length>16*mib||!sha.test(bundle.sha256))return;
  const releaseTransient=owner.reserve(browserLimit+4*(bundle.bytes.length+encodedLength+planBytes));
  if(!releaseTransient)return;
  let browser:Browser|undefined,context:BrowserContext|undefined,page:Page|undefined;
  let pixelRelease:(()=>void)|undefined,pixels:Buffer|undefined;
  let outcome:Awaited<ReturnType<typeof captureInsideOwnerPage>>;
  let closing:Promise<void>|undefined,pageFailed=false,retiring=false,retired=false;
  const reads=new Set<Promise<void>>();
  const stop=()=>closing??=(async()=>{
    retiring=true;
    const failures:unknown[]=[];
    for(const resource of [page,context,browser]){
      if(resource)try{await resource.close();}catch(error){failures.push(error);}
    }
    await Promise.allSettled([...reads]);
    if(failures.length||browser?.isConnected())throw Error('SHADOW_HOST_RETIRE_UNCONFIRMED',{cause:new AggregateError(failures)});
  })();
  const abort=()=>{if(browser)void stop().catch(()=>{});};
  signal.addEventListener('abort',abort,{once:true});
  try{
    try{
      const renderer=Buffer.from(bundle.bytes);
      if(hash(renderer)!==bundle.sha256)throw Error('SHADOW_HOST_RENDERER');
      const members=new Map(stage.entries);
      const index=members.get(indexPath.slice(1));
      if(index?.sha256!==stage.source.indexSha256)throw Error('SHADOW_HOST_STAGE');
      const entryPath='/__exhibitos/owner-shadow-'+randomUUID();
      const html='<!doctype html><meta charset="utf-8"><meta name="exhibitos-static-index" content="'+
        stage.source.indexSha256+'">';
      const responseHeaders={'cache-control':'no-store','x-content-type-options':'nosniff',
        'content-security-policy':"default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; img-src 'self' data: blob:; style-src 'unsafe-inline'; worker-src 'self' blob:"};
      const serve=async(route:Route)=>{
        if(retiring||!current())return route.abort();
        const request=route.request(),url=new URL(request.url());
        if(url.origin!==origin||url.search||url.hash||request.method()!=='GET')return route.abort();
        const path=url.pathname;
        if(path===entryPath&&request.isNavigationRequest())return route.fulfill({body:html,contentType:'text/html',headers:responseHeaders});
        if(path===modulePath)return route.fulfill({body:renderer,contentType:'text/javascript',headers:responseHeaders});
        const entry=path===indexPath||stageMember.test(path)?members.get(path.slice(1)):undefined;
        const limit=path===manifestPath?2*mib:entry?.bytes;
        if(limit===undefined||!Number.isSafeInteger(limit)||limit<1||limit>32*mib)return route.fulfill({status:404});
        const release=owner.reserve(4*limit);
        if(!release)throw Error('SHADOW_HOST_STAGE_BUDGET');
        let bytes:Uint8Array|undefined;
        try{
          bytes=path===manifestPath?await stage.readManifest():await stage.read(path.slice(1));
          if(!(bytes instanceof Uint8Array)||!bytes.length||bytes.length>limit||
            (entry!==undefined&&bytes.length!==limit)||hash(bytes)!==(entry?.sha256??stage.manifestSha256))throw Error('SHADOW_HOST_STAGE_MEMBER');
          if(retiring||!current())return route.abort();
          await route.fulfill({body:Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength),contentType:mime(path),
            headers:{...responseHeaders,'content-length':String(bytes.length)}});
        }finally{if(bytes instanceof Uint8Array)bytes.fill(0);release();}
      };

      await stage.revalidate();
      if(!current())return;
      browser=await chromium.launch({headless:true,timeout:15000});
      if(!current())return;
      context=await browser.newContext({viewport:{width:960,height:640},serviceWorkers:'block',acceptDownloads:false});
      if(!current())return;
      await context.route('**/*',route=>{
        const handling=serve(route).catch(async()=>{
          if(!retiring)pageFailed=true;
          await route.abort().catch(()=>{});
        });
        reads.add(handling);
        void handling.finally(()=>reads.delete(handling));
        return handling;
      });
      await context.routeWebSocket('**/*',socket=>{void socket.close();});
      if(!current())return;
      page=await context.newPage();
      page.on('pageerror',()=>{pageFailed=true;});
      await page.goto(origin+entryPath,{waitUntil:'domcontentloaded',timeout:10000});
      if(!current()||pageFailed)return;
      outcome=await page.evaluate(captureInsideOwnerPage,{plan,entry:origin+modulePath,expectedBytes:pixelBytes,browserLimit});
    }catch(error){
      if(current())throw error;
    }finally{
      try{await stop();retired=true;}
      finally{signal.removeEventListener('abort',abort);}
    }
    if(!current())return;
    if(pageFailed)throw Error('SHADOW_HOST_PAGE');
    await stage.revalidate();
    if(!current())return;
    if(!outcome)return {status:'absent' as const,source:stage.source,manifestSha256:stage.manifestSha256};
    const {encoded,...capture}=outcome;
    outcome=undefined;
    if(capture.manifestSha256!==stage.manifestSha256||!sameSource(capture.source,stage.source)||
      capture.quality!==plan.depth.quality||capture.light!==plan.depth.spot.key||capture.width!==width||capture.height!==height||
      encoded.length!==encodedLength||Buffer.byteLength(encoded,'base64')!==pixelBytes)throw Error('SHADOW_HOST_BINDING');
    pixelRelease=owner.reserve(pixelBytes);
    if(!pixelRelease)return;
    let transferred=false;
    const close=()=>{
      pixels?.fill(0);
      pixels=undefined;
      pixelRelease?.();
      pixelRelease=undefined;
    };
    try{
      pixels=Buffer.from(encoded,'base64');
      if(pixels.length!==pixelBytes)throw Error('SHADOW_HOST_PIXELS');
      if(!current())return;
      transferred=true;
      return {status:'captured' as const,...capture,pixels,close};
    }finally{if(!transferred)close();}
  }finally{if(retired)releaseTransient();}
}
