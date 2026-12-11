// SPDX-License-Identifier: AGPL-3.0-or-later
import {afterEach,beforeEach,expect,it,vi} from 'vitest';
import type {ShadowCapturePlan} from './headless-static-shadow';

const capture=vi.hoisted(()=>vi.fn());
vi.mock('./headless-static-shadow',()=>({captureOwnedExportShadow:capture}));

const generation='10000000-0000-4000-8000-000000000001';
const other='10000000-0000-4000-8000-000000000002';
const source={publicationId:'synthetic',revisionSha256:'a'.repeat(64),indexSha256:'b'.repeat(64),bodySha256:'c'.repeat(64)};
const manifestSha256='d'.repeat(64);
const slotLimit=64*1024*1024;
const input={generation,browserLimit:slotLimit,plan:{
  baseManifestSha256:manifestSha256,
  artwork:[{key:'fixture',artworkRevisionId:'art',primaryAssetId:'primary',assetId:'selected',bytes:1,sha256:'a'.repeat(64)}],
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
    expect(owner.reserve(1)).toBeUndefined();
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
  capture.mockImplementation(async(_plan,owner)=>{
    owner.declined?.('mounted-witness');
    return undefined;
  });
  await expect(api.startOwnedStaticShadowWebKitCapture(input)).resolves.toEqual(
    {status:'absent',generation,source,manifestSha256,reason:'mounted-witness'});
  expect(()=>api.readOwnedStaticShadowWebKitChunk(generation,0)).toThrow('WK_CHUNK');
  await expect(api.closeOwnedStaticShadowWebKitCapture(generation)).resolves.toEqual({status:'retired',generation});
});

it.each([{stage:'roster'},{stage:'decode-cap',ordinal:1},{stage:'decode-reservation',ordinal:1}])(
  'loans only the bounded private artwork detail and preserves the exact close ACK (%j)',async detail=>{
    const api=await import('./headless-static-shadow-webkit');
    capture.mockImplementation(async(_plan,owner)=>{
      owner.declined?.('mount-artwork',detail);
      return undefined;
    });
    await expect(api.startOwnedStaticShadowWebKitCapture({...input,artworkDeclineDiagnostics:true})).resolves.toEqual(
      {status:'absent',generation,source,manifestSha256,reason:'mount-artwork',artworkDecline:detail});
    expect(()=>api.readOwnedStaticShadowWebKitChunk(generation,0)).toThrow('WK_CHUNK');
    await expect(api.closeOwnedStaticShadowWebKitCapture(generation)).resolves.toEqual({status:'retired',generation});
  },
);

it('preserves the exact production absence and retirement keys without explicit diagnostic opt-in',async()=>{
  const api=await import('./headless-static-shadow-webkit');
  capture.mockImplementation(async(_plan,owner)=>{
    expect(owner.artworkDeclineDiagnostics).toBeUndefined();
    owner.declined?.('mount-artwork',{stage:'decode-cap',ordinal:1});
  });
  await expect(api.startOwnedStaticShadowWebKitCapture(input)).resolves.toEqual(
    {status:'absent',generation,source,manifestSha256,reason:'mount-artwork'});
  await expect(api.closeOwnedStaticShadowWebKitCapture(generation)).resolves.toEqual({status:'retired',generation});
});

it.each([undefined,false,'true',1])('refuses a supplied non-true diagnostic flag (%j)',async flag=>{
  const api=await import('./headless-static-shadow-webkit');
  const malformed={...input,artworkDeclineDiagnostics:flag} as unknown as Parameters<typeof api.startOwnedStaticShadowWebKitCapture>[0];
  await expect(api.startOwnedStaticShadowWebKitCapture(malformed)).rejects.toThrow('STATIC_SHADOW_WK_INPUT');
  expect(capture).not.toHaveBeenCalled();
});

it.each([
  ['depth-unclaimed',{stage:'decode-cap',ordinal:1}],
  ['mount-artwork',{stage:'decode-reservation',ordinal:2}],
  ['mount-artwork',{stage:'roster',ordinal:1}],
  ['mount-artwork',{stage:'resident',ordinal:1,assetId:'fixture'}],
] as const)('rejects wrong reason or malformed private detail (%s, %j)',async(reason,detail)=>{
  const api=await import('./headless-static-shadow-webkit');
  capture.mockImplementation(async(_plan,owner)=>{owner.declined?.(reason,detail);});
  await expect(api.startOwnedStaticShadowWebKitCapture({...input,artworkDeclineDiagnostics:true})).rejects.toThrow('STATIC_SHADOW_CAPTURE_FATAL_INPUT');
  await expect(api.closeOwnedStaticShadowWebKitCapture(generation)).rejects.toThrow('STATIC_SHADOW_CAPTURE_FATAL_INPUT');
});

it('rejects an opted-in absence with a retained charge at start and keeps the close-only charge fatal',async()=>{
  const api=await import('./headless-static-shadow-webkit');
  capture.mockImplementation(async(_plan,owner)=>{
    expect(owner.reserve(4)?.release).toBeTypeOf('function');
    owner.declined?.('mount-artwork',{stage:'decode-cap',ordinal:1});
  });
  await expect(api.startOwnedStaticShadowWebKitCapture({...input,artworkDeclineDiagnostics:true}))
    .rejects.toThrow('STATIC_SHADOW_CAPTURE_FATAL_RENDERER_DISPOSAL');
  expect(()=>api.readOwnedStaticShadowWebKitChunk(generation,0)).toThrow('WK_CHUNK');
  await expect(api.closeOwnedStaticShadowWebKitCapture(generation))
    .rejects.toThrow('STATIC_SHADOW_CAPTURE_FATAL_ZERO_RESERVE');
});


it('withholds the retire acknowledgement if the browser loan cannot be returned',async()=>{
  const api=await import('./headless-static-shadow-webkit');
  capture.mockImplementation(async(_plan,owner)=>{
    expect(owner.reserve(4)?.release).toBeTypeOf('function');
    return undefined;
  });
  await expect(api.startOwnedStaticShadowWebKitCapture(input)).resolves.toMatchObject({status:'absent'});
  await expect(api.closeOwnedStaticShadowWebKitCapture(generation)).rejects.toThrow('STATIC_SHADOW_CAPTURE_FATAL_ZERO_RESERVE');
  expect(()=>api.readOwnedStaticShadowWebKitChunk(generation,0)).toThrow('WK_CHUNK');
});


it('preserves a fatal start phase and independently refuses an unconfirmed cleanup at close',async()=>{
  const api=await import('./headless-static-shadow-webkit');
  const {StaticShadowCaptureFailure}=await import('./viewer/static-shadow-capture-failure');
  capture.mockImplementation(async()=>{
    const error=new StaticShadowCaptureFailure('MOUNT_RUNTIME');
    error.disposalUnconfirmed=true;
    throw error;
  });
  await expect(api.startOwnedStaticShadowWebKitCapture(input))
    .rejects.toThrow('STATIC_SHADOW_CAPTURE_FATAL_MOUNT_RUNTIME');
  await expect(api.closeOwnedStaticShadowWebKitCapture(generation))
    .rejects.toThrow('STATIC_SHADOW_CAPTURE_FATAL_RENDERER_DISPOSAL');
  expect(()=>api.readOwnedStaticShadowWebKitChunk(generation,0)).toThrow('WK_CHUNK');
});

it('checks outstanding charges even when capture work already rejected',async()=>{
  const api=await import('./headless-static-shadow-webkit');
  const {StaticShadowCaptureFailure}=await import('./viewer/static-shadow-capture-failure');
  capture.mockImplementation(async(_plan,owner)=>{
    expect(owner.reserve(4)?.release).toBeTypeOf('function');
    throw new StaticShadowCaptureFailure('SOURCE');
  });
  await expect(api.startOwnedStaticShadowWebKitCapture(input))
    .rejects.toThrow('STATIC_SHADOW_CAPTURE_FATAL_SOURCE');
  await expect(api.closeOwnedStaticShadowWebKitCapture(generation))
    .rejects.toThrow('STATIC_SHADOW_CAPTURE_FATAL_ZERO_RESERVE');
  expect(()=>api.readOwnedStaticShadowWebKitChunk(generation,0)).toThrow('WK_CHUNK');
});

it('withholds owner-cancel acknowledgement for a late unconfirmed producer with a retained charge',async()=>{
  const api=await import('./headless-static-shadow-webkit');
  const {StaticShadowCaptureFailure}=await import('./viewer/static-shadow-capture-failure');
  let markEntered!:()=>void;
  const entered=new Promise<void>(resolve=>{markEntered=resolve;});
  capture.mockImplementation(async(_plan,owner)=>{
    expect(owner.reserve(4)?.release).toBeTypeOf('function');
    const abort=new Promise<void>(resolve=>owner.signal.addEventListener('abort',()=>resolve(),{once:true}));
    markEntered();
    await abort;
    const error=new StaticShadowCaptureFailure('RENDERER_DISPOSAL');
    error.disposalUnconfirmed=true;
    throw error;
  });
  const started=expect(api.startOwnedStaticShadowWebKitCapture(input)).rejects
    .toThrow('STATIC_SHADOW_CAPTURE_FATAL_RENDERER_DISPOSAL');
  await entered;
  await expect(api.closeOwnedStaticShadowWebKitCapture(generation)).rejects
    .toThrow('STATIC_SHADOW_CAPTURE_FATAL_ZERO_RESERVE');
  await started;
  expect(()=>api.readOwnedStaticShadowWebKitChunk(generation,0)).toThrow('WK_CHUNK');
});

it.each([slotLimit-1,slotLimit+1,100*1024*1024])('requires the fixed per-slot wire value (%i)',async browserLimit=>{
  const api=await import('./headless-static-shadow-webkit');
  await expect(api.startOwnedStaticShadowWebKitCapture({...input,browserLimit})).rejects.toThrow('WK_INPUT');
  expect(capture).not.toHaveBeenCalled();
});

it('charges concurrent output, snapshot and depth leases to one fixed slot and shrinks only its own hold',async()=>{
  const api=await import('./headless-static-shadow-webkit');
  capture.mockImplementation(async(_plan,owner)=>{
    const output=owner.reserve(51200)!;
    const snapshot=owner.reserve(8*1024*1024)!;
    const depth=owner.reserve(slotLimit-51200-8*1024*1024)!;
    expect(depth.release).toBeTypeOf('function');
    expect(owner.reserve(1)).toBeUndefined();
    expect(snapshot.shrink(1024)).toBe(true);
    expect(snapshot.shrink(1025)).toBe(false);
    const reclaimed=owner.reserve(8*1024*1024-1024)!;
    expect(reclaimed.release).toBeTypeOf('function');
    expect(owner.reserve(1)).toBeUndefined();
    reclaimed.release();depth.release();snapshot.release();snapshot.release();
    expect(snapshot.shrink(1)).toBe(false);
    const pixels=new Uint8Array(51200);
    return {source,manifestSha256,quality:'compact',light:'light/synthetic',width:128,height:100,pixels,close(){
      pixels.fill(0);output.release();
    }};
  });
  await expect(api.startOwnedStaticShadowWebKitCapture(input)).resolves.toMatchObject({status:'captured'});
  await expect(api.closeOwnedStaticShadowWebKitCapture(generation)).resolves.toEqual({status:'retired',generation});
});

it.each([false,true])('checks overlapping SHA and bounded encoding before transfer (SHA short=%s)',async short=>{
  const api=await import('./headless-static-shadow-webkit');
  let releaseScratch!:()=>void;
  const mockedPixels=new Uint8Array(51200).fill(127);
  capture.mockImplementation(async(_plan,owner)=>{
    const output=owner.reserve(mockedPixels.byteLength)!;
    const scratch=owner.reserve(slotLimit-2*mockedPixels.byteLength+Number(short))!;
    releaseScratch=scratch.release;
    return {source,manifestSha256,quality:'compact',light:'light/synthetic',width:128,height:100,pixels:mockedPixels,close(){
      mockedPixels.fill(0);output.release();scratch.release();
    }};
  });
  if(short){
    await expect(api.startOwnedStaticShadowWebKitCapture(input)).rejects.toThrow('WK_BUDGET');
    await expect(api.closeOwnedStaticShadowWebKitCapture(generation)).rejects.toThrow('WK_BUDGET');
    expect(mockedPixels.every(value=>value===0)).toBe(true);
  }else{
    await expect(api.startOwnedStaticShadowWebKitCapture(input)).resolves.toMatchObject({status:'captured'});
    expect(()=>api.readOwnedStaticShadowWebKitChunk(generation,0)).toThrow('WK_BUDGET');
    releaseScratch();
    expect(api.readOwnedStaticShadowWebKitChunk(generation,0)).toMatchObject({offset:0,bytes:49152});
    await expect(api.closeOwnedStaticShadowWebKitCapture(generation)).resolves.toEqual({status:'retired',generation});
  }
});
