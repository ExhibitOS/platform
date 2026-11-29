// SPDX-License-Identifier: AGPL-3.0-or-later
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import type {ShadowCapturePlan} from './headless-static-shadow';

const capture=vi.hoisted(()=>vi.fn());
vi.mock('./headless-static-shadow',()=>({captureOwnedExportShadow:capture}));

const generation='10000000-0000-4000-8000-000000000001';
const other='10000000-0000-4000-8000-000000000002';
const source={publicationId:'synthetic',revisionSha256:'a'.repeat(64),indexSha256:'b'.repeat(64),bodySha256:'c'.repeat(64)};
const manifestSha256='d'.repeat(64);
const input={generation,browserLimit:8*1024*1024,plan:{
  baseManifestSha256:manifestSha256,
  depth:{source,limits:{width:128,height:100},quality:'compact',spot:{key:'light/synthetic'}},
} as unknown as ShadowCapturePlan};

beforeEach(()=>{
  vi.resetModules();
  capture.mockReset();
  vi.stubGlobal('isSecureContext',true);
  vi.stubGlobal('location',new URL('http://127.0.0.1:41117/'));
  vi.stubGlobal('window',{setTimeout});
});
afterEach(()=>vi.unstubAllGlobals());

it('loans ordered 49,152-byte chunks once and acknowledges zeroization',async()=>{
  const api=await import('./headless-static-shadow-webkit');
  const bytes=51200,pixels=Uint8Array.from({length:bytes},(_,i)=>i%251);
  const expectedHash=Buffer.from(await crypto.subtle.digest('SHA-256',pixels)).toString('hex');
  const close=vi.fn(()=>pixels.fill(0));
  capture.mockResolvedValue({source,manifestSha256,quality:'compact',light:'light/synthetic',width:128,height:100,pixels,close});
  const result=await api.startOwnedStaticShadowWebKitCapture(input);
  expect(result).toEqual({status:'captured',generation,source,manifestSha256,quality:'compact',
    light:'light/synthetic',width:128,height:100,bytes,sha256:expectedHash});
  expect(()=>api.readOwnedStaticShadowWebKitChunk(other,0)).toThrow('WK_GENERATION');
  expect(()=>api.readOwnedStaticShadowWebKitChunk(generation,1)).toThrow('WK_CHUNK');
  const first=api.readOwnedStaticShadowWebKitChunk(generation,0);
  expect(first.bytes).toBe(49152);
  expect(first.base64.length).toBe(65536);
  expect(Buffer.from(first.base64,'base64')).toEqual(Buffer.from(pixels.subarray(0,49152)));
  expect(()=>api.readOwnedStaticShadowWebKitChunk(generation,0)).toThrow('WK_CHUNK');
  const tail=api.readOwnedStaticShadowWebKitChunk(generation,49152);
  expect(tail.bytes).toBe(2048);
  expect(Buffer.from(tail.base64,'base64')).toEqual(Buffer.from(pixels.subarray(49152)));
  expect(()=>api.readOwnedStaticShadowWebKitChunk(generation,bytes)).toThrow('WK_CHUNK');
  await expect(api.closeOwnedStaticShadowWebKitCapture(generation)).resolves.toEqual({status:'retired',generation});
  expect(close).toHaveBeenCalledOnce();
  expect(pixels.every(value=>value===0)).toBe(true);
  expect(()=>api.readOwnedStaticShadowWebKitChunk(generation,bytes)).toThrow('WK_CHUNK');
  await expect(api.startOwnedStaticShadowWebKitCapture({...input,generation:other})).rejects.toThrow('WK_OWNER');
});

it('invalidates the job before waiting for a returning capture',async()=>{
  const api=await import('./headless-static-shadow-webkit');
  let finish!:()=>void;
  const pending=new Promise<void>(resolve=>{finish=resolve;});
  const close=vi.fn();
  let retired=false;
  capture.mockImplementation(async(_plan,owner)=>{
    await pending;
    expect(owner.current()).toBe(false);
    expect(owner.signal.aborted).toBe(true);
    return {pixels:new Uint8Array(4),close};
  });
  const starting=expect(api.startOwnedStaticShadowWebKitCapture(input)).rejects.toThrow('WK_RETIRED');
  await Promise.resolve();
  const closing=api.closeOwnedStaticShadowWebKitCapture(generation).then(result=>{retired=true;return result;});
  expect(()=>api.readOwnedStaticShadowWebKitChunk(generation,0)).toThrow('WK_CHUNK');
  expect(retired).toBe(false);
  finish();
  await starting;
  await expect(closing).resolves.toEqual({status:'retired',generation});
  expect(close).toHaveBeenCalledOnce();
});

it('allows only the exact session origin and separately reports verified absence',async()=>{
  const api=await import('./headless-static-shadow-webkit');
  vi.stubGlobal('location',new URL('https://example.invalid/'));
  await expect(api.startOwnedStaticShadowWebKitCapture(input)).rejects.toThrow('WK_OWNER');
  expect(capture).not.toHaveBeenCalled();
  vi.stubGlobal('location',new URL('http://127.0.0.1:41117/'));
  capture.mockResolvedValue(undefined);
  await expect(api.startOwnedStaticShadowWebKitCapture(input)).resolves.toEqual({status:'absent',generation,source,manifestSha256});
  expect(()=>api.readOwnedStaticShadowWebKitChunk(generation,0)).toThrow('WK_CHUNK');
  await expect(api.closeOwnedStaticShadowWebKitCapture(generation)).resolves.toEqual({status:'retired',generation});
});


it('withholds the retire acknowledgement if the browser loan cannot be returned',async()=>{
  const api=await import('./headless-static-shadow-webkit');
  capture.mockImplementation(async(_plan,owner)=>{
    expect(owner.reserve(4)).toBeTypeOf('function');
    return undefined;
  });
  await expect(api.startOwnedStaticShadowWebKitCapture(input)).resolves.toMatchObject({status:'absent'});
  await expect(api.closeOwnedStaticShadowWebKitCapture(generation)).rejects.toThrow('WK_RELEASE_UNCONFIRMED');
  expect(()=>api.readOwnedStaticShadowWebKitChunk(generation,0)).toThrow('WK_CHUNK');
});
