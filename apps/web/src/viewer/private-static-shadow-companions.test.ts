// SPDX-License-Identifier: AGPL-3.0-or-later
import {freezeCanonical,STATIC_SPOT_PROJECTION_MATH} from '@exhibitos/studio-contract';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {PublicPublication} from '../publication-client';
import {attachNativeStaticShadowCompanions,openPrivateStaticShadowCompanions,privateStaticShadowCompanions} from './private-static-shadow-companions';

const proof=vi.hoisted(()=>vi.fn());
vi.mock('../static-publication-source',()=>({verifiedStaticShadowPublication:proof}));

const sha=async(bytes:Uint8Array<ArrayBuffer>)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
  byte=>byte.toString(16).padStart(2,'0')).join('');
const encode=(text:string)=>new TextEncoder().encode(text);

async function fixture(options:Readonly<{extra?:'alias'|'unused';ordinary?:boolean;projectionMath?:string|null}>={}){
  const source={publicationId:'publication',revisionSha256:'a'.repeat(64),indexSha256:'b'.repeat(64),bodySha256:'c'.repeat(64)};
  const check=vi.fn(async()=>{});
  const publication={exhibition:{},local:{check}} as unknown as PublicPublication;
  const binary=encode('synthetic RGBA bytes');
  const digest=await sha(binary);
  const resource={sha256:digest,bytes:binary.byteLength};
  const candidate={source,version:1,inventorySha256:'d'.repeat(64),projectionPolicySha256:'e'.repeat(64),
    ...(options.projectionMath===undefined?{}:{projectionMath:options.projectionMath}),
    variants:['detailed','compact'].map(quality=>({quality,coverage:[],projections:[{resource}]}))};
  const descriptor=encode(freezeCanonical(candidate));
  const descriptorSha=await sha(descriptor);
  const descriptorPath='local-static-shadow/'+descriptorSha+'.json';
  const binaryPath='local-static-shadow/'+digest+'.bin';
  const files=[{path:'static-publication-index.json',bytes:3,sha256:source.indexSha256},
    {path:'data/'+source.bodySha256+'.json',bytes:3,sha256:source.bodySha256}];
  if(!options.ordinary)files.push({path:options.extra==='alias'?descriptorPath.toUpperCase():descriptorPath,bytes:descriptor.length,sha256:descriptorSha},
    {path:binaryPath,...resource});
  if(options.extra==='unused')files.push({path:'local-static-shadow/'+'f'.repeat(64)+'.bin',bytes:1,sha256:'f'.repeat(64)});
  const manifest=encode(JSON.stringify({format:'exhibitos-static-publication-v1',...source,files}));
  const manifestSha=await sha(manifest);
  const bodies=new Map([['static-export-manifest.json',manifest],[descriptorPath,descriptor],[binaryPath,binary]]);
  let isCurrent=true;
  const read=vi.fn(async(path:string)=>bodies.get(path)!);
  const owner={signal:new AbortController().signal,current:()=>isCurrent,read};
  return {publication,source,owner,manifestSha,descriptorSha,candidate,digest,binary,bodies,binaryPath,read,check,
    retire:()=>{isCurrent=false;}};
}

describe('private static shadow companions',()=>{
  beforeEach(()=>proof.mockReturnValue({current:()=>true,pinContent:async()=>()=>true}));
  afterEach(()=>vi.unstubAllGlobals());

  it('admits only same-origin local output while the original load is current',async()=>{
    const x=await fixture();
    const endpoint='/__exhibitos/local-static-shadow/v1';
    const origin='http://127.0.0.1:1234';
    const load=new AbortController();
    let foreign=false;
    const fetch=vi.fn(async(path:string)=>{
      const body=x.bodies.get(path.slice(1));
      const response=path===endpoint?Response.json({version:1,manifestSha256:x.manifestSha,source:x.source}):
        body?new Response(body):new Response(null,{status:404});
      Object.defineProperty(response,'url',{value:(foreign?'http://127.0.0.1:1235':origin)+path});
      return response;
    });
    vi.stubGlobal('fetch',fetch);
    vi.stubGlobal('location',{origin:'https://viewer.example'});
    await attachNativeStaticShadowCompanions(x.publication,x.source,load.signal,x.owner.current);
    expect(fetch).not.toHaveBeenCalled();
    vi.stubGlobal('location',{origin});
    foreign=true;
    await attachNativeStaticShadowCompanions(x.publication,x.source,load.signal,x.owner.current);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(privateStaticShadowCompanions(x.publication,x.publication.exhibition)).toBeUndefined();
    foreign=false;
    await attachNativeStaticShadowCompanions(x.publication,x.source,load.signal,x.owner.current);
    expect(fetch).toHaveBeenNthCalledWith(2,endpoint,expect.objectContaining({
      cache:'no-store',credentials:'same-origin',redirect:'error',
    }));
    expect(fetch).toHaveBeenNthCalledWith(3,'/static-export-manifest.json',expect.anything());
    const receipt=privateStaticShadowCompanions(x.publication,x.publication.exhibition);
    expect(receipt?.descriptorSha256).toBe(x.descriptorSha);
    load.abort();
    expect(receipt?.current()).toBe(false);
    expect(privateStaticShadowCompanions(x.publication,x.publication.exhibition)).toBeUndefined();
  });

  it('admits a closed inventory and verifies each exact resource before returning it',async()=>{
    const x=await fixture();
    const result=await openPrivateStaticShadowCompanions(x.publication,x.source,x.manifestSha,x.owner);
    expect(result?.status).toBe('complete');
    if(result?.status!=='complete')throw Error('companion unavailable');
    expect(result.candidate).toEqual(x.candidate);
    expect(result.descriptorSha256).toBe(x.descriptorSha);
    expect(x.read).toHaveBeenCalledTimes(2);
    expect(await result.readResource(x.digest)).toEqual(x.binary);
    await expect(result.readResource('f'.repeat(64))).rejects.toThrow('STATIC_SHADOW_RESOURCE');
    x.bodies.set(x.binaryPath,new Uint8Array(x.binary.length));
    await expect(result.readResource(x.digest)).rejects.toThrow('STATIC_SHADOW_MEMBER');
    x.retire();
    await expect(result.readResource(x.digest)).rejects.toThrow('STATIC_SHADOW_SOURCE_CHANGED');
  });

  it.each([undefined,STATIC_SPOT_PROJECTION_MATH,null,'unknown'])(
    'checks the recipe in authenticated descriptor bytes (%s)',async projectionMath=>{
      const x=await fixture(projectionMath===undefined?{}:{projectionMath});
      const result=await openPrivateStaticShadowCompanions(x.publication,x.source,x.manifestSha,x.owner);
      if(projectionMath!==undefined&&projectionMath!==STATIC_SPOT_PROJECTION_MATH){
        expect(result).toBeUndefined();
        return;
      }
      expect(result?.status).toBe('complete');
      if(result?.status==='complete')expect(result.candidate).toStrictEqual(x.candidate);
    },
  );

  it('keeps the baseline available on absent, aliased, extra or mismatched output',async()=>{
    const ordinary=await fixture({ordinary:true});
    expect(await openPrivateStaticShadowCompanions(ordinary.publication,ordinary.source,ordinary.manifestSha,ordinary.owner))
      .toMatchObject({status:'absent',current:expect.any(Function)});
    for(const extra of ['alias','unused'] as const){
      const x=await fixture({extra});
      expect(await openPrivateStaticShadowCompanions(x.publication,x.source,x.manifestSha,x.owner)).toBeUndefined();
      expect(x.read).not.toHaveBeenCalledWith(x.binaryPath,expect.anything(),expect.anything());
    }
    const x=await fixture();
    expect(await openPrivateStaticShadowCompanions(x.publication,x.source,'f'.repeat(64),x.owner)).toBeUndefined();
    expect(x.read).toHaveBeenCalledTimes(1);
  });
});
