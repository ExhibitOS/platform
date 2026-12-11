// SPDX-License-Identifier: AGPL-3.0-or-later
import {expect,test,vi} from 'vitest';
import {Mesh} from 'three';
import {AssetPeakBudget,AssetReleaseUnconfirmedError,DEVICE_BUDGETS} from './loading';
import {mountedStaticShadowArtworkIdentity,planStaticShadowArtworkDemand,runStaticShadowArtworkDemand} from './static-shadow-artwork-demand';
import {createStaticShadowRealization} from './static-shadow-realization';

const first={key:'first',artworkRevisionId:'artwork',primaryAssetId:'primary',assetId:'asset',bytes:10,sha256:'a'.repeat(64)};
const second={...first,key:'second'};
const third={...first,key:'third',artworkRevisionId:'other',primaryAssetId:'other-primary',assetId:'other-asset'};
const roles=[first,second,third];
const expected=new Map(roles.map(identity=>[identity.key,{identity,source:identity.assetId}]));

test('owned artwork demand checks the full declared pins and groups identical requests',()=>{
 expect(planStaticShadowArtworkDemand(roles,expected)).toEqual([
  {assetId:'asset',source:'asset',roles:['first','second']},
  {assetId:'other-asset',source:'other-asset',roles:['third']},
 ]);
 expect(planStaticShadowArtworkDemand([first,second,{...third,bytes:11}],expected)).toBeUndefined();
 expect(planStaticShadowArtworkDemand([first,second,{...third,primaryAssetId:'different-primary'}],expected)).toBeUndefined();
 expect(planStaticShadowArtworkDemand([first,second,second],expected)).toBeUndefined();
 const conflict={...second,assetId:'other-asset'};
 const mismatched=new Map(expected).set(second.key,{identity:conflict,source:conflict.assetId});
 expect(planStaticShadowArtworkDemand([first,conflict,third],mismatched)).toBeUndefined();
});

test('owned artwork demand waits for mounted outcome before proceeding and stops at failure',async()=>{
 const jobs=planStaticShadowArtworkDemand(roles,expected);
 let settle!:()=>void;
 const attach=vi.fn(async()=>new Promise<void>(resolve=>{settle=resolve;}));
 const mounted=vi.fn((key:string)=>key==='first');
 const result=runStaticShadowArtworkDemand(jobs,()=>true,attach,mounted);
 expect(attach).toHaveBeenCalledExactlyOnceWith('asset','first');
 expect(mounted).not.toHaveBeenCalled();
 settle();
 expect(await result).toBe('declined');
 expect(attach).toHaveBeenCalledTimes(1);
 expect(mounted.mock.calls).toEqual([['first'],['second']]);

 const order:string[]=[];
 expect(await runStaticShadowArtworkDemand(jobs,()=>true,async asset=>{order.push(asset);},()=>true)).toBe('complete');
 expect(order).toEqual(['asset','other-asset']);
 expect(await runStaticShadowArtworkDemand(jobs,()=>true,async()=>{throw new AssetReleaseUnconfirmedError();},()=>true)).toBe('unconfirmed');
});

test('owned artwork demand declines if authority changes before acceptance',async()=>{
 let current=true;
 const mounted=vi.fn(()=>true);
 const attach=vi.fn(async()=>{current=false;});
 expect(await runStaticShadowArtworkDemand(planStaticShadowArtworkDemand(roles,expected),()=>current,attach,mounted)).toBe('declined');
 expect(attach).toHaveBeenCalledTimes(1);
 expect(mounted).not.toHaveBeenCalled();
});


test.each(['settled-fit','still-over-cap','owner-revoked'] as const)(
 'admits the exact owned request only after the transient material hold settles (%s)',async outcome=>{
  const mib=1024*1024, resident=8*mib;
  const ledger=new AssetPeakBudget(DEVICE_BUDGETS.compact.maxCacheBytes,()=>resident);
  ledger.reserve('materials',12*mib);
  const charge=(outcome==='still-over-cap'?25:16)*mib;
  expect(()=>ledger.assertFits('artwork',charge)).toThrow('ASSET_TRANSITION_PEAK');
  let settleMaterials!:()=>void;
  const materials=new Promise<void>(resolve=>{settleMaterials=resolve;});
  let current=true;
  const attach=vi.fn(async(asset:string)=>{
   expect(asset).toBe(first.assetId);
   ledger.reserve('artwork',charge);
   ledger.release('artwork');
  });
  const mounted=vi.fn(()=>true);
  const run=runStaticShadowArtworkDemand(
   planStaticShadowArtworkDemand([first],new Map([[first.key,expected.get(first.key)!]])),
   ()=>current,attach,mounted,()=>materials,
  );
  expect(attach).not.toHaveBeenCalled();
  if(outcome==='owner-revoked')current=false;
  ledger.release('materials');
  settleMaterials();
  await expect(run).resolves.toBe(outcome==='settled-fit'?'complete':'declined');
  expect(attach).toHaveBeenCalledTimes(outcome==='owner-revoked'?0:1);
  expect(mounted).toHaveBeenCalledTimes(outcome==='settled-fit'?1:0);
  expect(ledger.total()).toBe(resident);
 });


test('retains ordered declared roles when one scheduler request mounts several placements',async()=>{
 const declared=[first,third,second];
 const ordinals=new Map(declared.map(({key},i)=>[key,i+1]));
 const requests:number[]=[];
 const witnessFailures:number[]=[];
 const result=await runStaticShadowArtworkDemand(planStaticShadowArtworkDemand(declared,expected),()=>true,
  async(_source,key)=>{requests.push(ordinals.get(key!)!);},key=>{
   if(key!==second.key)return true;
   witnessFailures.push(ordinals.get(key)!);
   return false;
  });
 expect(result).toBe('declined');
 expect(requests).toEqual([1]);
 expect(witnessFailures).toEqual([3]);
});


test('distinguishes contradictory mounted source pins from missing roster evidence',()=>{
 expect(mountedStaticShadowArtworkIdentity(undefined,first)).toBe('missing');
 expect(mountedStaticShadowArtworkIdentity({...first},first)).toBe('match');
 for(const changed of [{...first,primaryAssetId:'other-primary'},{...first,assetId:'other-physical'},
  {...first,artworkRevisionId:'different-revision'},{...first,bytes:11},{...first,sha256:'b'.repeat(64)}]){
  expect(mountedStaticShadowArtworkIdentity(first,changed)).toBe('source-mismatch');
 }
});

test.each(['mounted','over-budget','revoked'] as const)(
 'settles both exact playback artwork witnesses before allowing a baked frame (%s)',async outcome=>{
  const glb={...first,key:'placement/first-room/artwork'};
  const png={...third,key:'placement/second-room/artwork'};
  const declared=[glb,png];
  const roles=[
   {key:glb.key,branch:'ordinary-primary-glb'},
   {key:png.key,branch:'ordinary-primary-png-plane'},
  ];
  const source={};
  let current=true;
  const scope=createStaticShadowRealization(source,roles,()=>current);
  const register=scope.attach(source,()=>true)!;
  const mounted=new Map<string,Mesh>();
  const requested=new Set<string>();
  for(const role of roles)register(role,()=>{
   const mesh=mounted.get(role.key);
   return mesh?[mesh]:undefined;
  },()=>mounted.has(role.key)?'verified':'deferred',()=>requested.has(role.key)?'pending':'no-current-request');
  expect(scope.readPlaybackRoster(()=>true,true)).toEqual({
   ready:false,
   rosterGaps:['glb-no-current-request','multiple-deferred-artworks','png-no-current-request'],
  });
  const jobs=planStaticShadowArtworkDemand(declared,new Map(declared.map(identity=>[
   identity.key,{identity,source:identity},
  ])));
  const load=vi.fn(async(asset:typeof glb)=>{
   expect(scope.readPlaybackRoster().ready).toBe(false);
   requested.add(asset.key);
   if(outcome==='over-budget')throw Error('ASSET_TRANSITION_PEAK');
   await Promise.resolve();
   if(outcome==='revoked'){current=false;return;}
   mounted.set(asset.key,new Mesh());
  });
  await expect(runStaticShadowArtworkDemand(jobs,()=>current,load,key=>mounted.has(key)))
   .resolves.toBe(outcome==='mounted'?'complete':'declined');
  expect(load.mock.calls.map(([asset])=>asset)).toEqual(outcome==='mounted'?[glb,png]:[glb]);
  expect(scope.readPlaybackRoster().ready).toBe(outcome==='mounted');
 },
);
