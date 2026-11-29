// SPDX-License-Identifier: AGPL-3.0-or-later
import {freezeCanonical} from '@exhibitos/studio-contract';
import {afterEach,beforeEach,describe,expect,it,vi} from 'vitest';
import type {PublicPublication} from '../publication-client';
import {attachNativeStaticShadowCompanions,openPrivateStaticShadowCompanions,privateStaticShadowCompanions} from './private-static-shadow-companions';

const proof=vi.hoisted(()=>vi.fn());
vi.mock('../static-publication-source',()=>({verifiedStaticShadowPublication:proof}));

const sha=async(bytes:Uint8Array<ArrayBuffer>)=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),
  byte=>byte.toString(16).padStart(2,'0')).join('');
const encode=(text:string)=>new TextEncoder().encode(text);

async function fixture(options:Readonly<{extra?:'alias'|'unused';ordinary?:boolean}>={}){
  const source={publicationId:'publication',revisionSha256:'a'.repeat(64),indexSha256:'b'.repeat(64),bodySha256:'c'.repeat(64)};
  const check=vi.fn(async()=>{});
  const publication={exhibition:{},local:{check}} as unknown as PublicPublication;
  const binary=encode('synthetic RGBA bytes');
  const digest=await sha(binary);
  const resource={sha256:digest,bytes:binary.byteLength};
  const candidate={source,version:1,inventorySha256:'d'.repeat(64),projectionPolicySha256:'e'.repeat(64),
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

  it('uses only the authenticated Native receipt endpoint and its exact manifest pin',async()=>{
    const x=await fixture();
    const endpoint='/__exhibitos/local-static-shadow/v1';
    const fetch=vi.fn(async(path:string)=>{
      if(path===endpoint)return Response.json({version:1,manifestSha256:x.manifestSha,source:x.source});
      const body=x.bodies.get(path.slice(1));
      return body?new Response(body):new Response(null,{status:404});
    });
    vi.stubGlobal('fetch',fetch);
    vi.stubGlobal('location',{origin:'https://viewer.example'});
    await attachNativeStaticShadowCompanions(x.publication,x.source);
    expect(fetch).not.toHaveBeenCalled();
    vi.stubGlobal('location',{origin:'http://127.0.0.1:1234'});
    await attachNativeStaticShadowCompanions(x.publication,x.source);
    expect(fetch).toHaveBeenNthCalledWith(1,endpoint,expect.objectContaining({
      cache:'no-store',credentials:'same-origin',redirect:'error',
    }));
    expect(fetch).toHaveBeenNthCalledWith(2,'/static-export-manifest.json',expect.anything());
    expect(privateStaticShadowCompanions(x.publication,x.publication.exhibition)?.descriptorSha256).toBe(x.descriptorSha);
    vi.stubGlobal('location',{origin:'http://127.0.0.1:1235'});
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

  it('keeps the baseline available on absent, aliased, extra or mismatched output',async()=>{
    const ordinary=await fixture({ordinary:true});
    expect(await openPrivateStaticShadowCompanions(ordinary.publication,ordinary.source,ordinary.manifestSha,ordinary.owner))
      .toEqual({status:'absent'});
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
