// SPDX-License-Identifier: AGPL-3.0-or-later
import {expect,test,vi} from 'vitest';
import {AssetReleaseUnconfirmedError} from './loading';
import {planStaticShadowArtworkDemand,runStaticShadowArtworkDemand} from './static-shadow-artwork-demand';

const first={key:'first',artworkRevisionId:'artwork',assetId:'asset',bytes:10,sha256:'a'.repeat(64)};
const second={...first,key:'second'};
const third={...first,key:'third',artworkRevisionId:'other',assetId:'other-asset'};
const roles=[first,second,third];
const expected=new Map(roles.map(identity=>[identity.key,{identity,source:identity.assetId}]));

test('owned artwork demand checks the full declared pins and groups identical requests',()=>{
 expect(planStaticShadowArtworkDemand(roles,expected)).toEqual([
  {assetId:'asset',source:'asset',roles:['first','second']},
  {assetId:'other-asset',source:'other-asset',roles:['third']},
 ]);
 expect(planStaticShadowArtworkDemand([first,second,{...third,bytes:11}],expected)).toBeUndefined();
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
 expect(attach).toHaveBeenCalledExactlyOnceWith('asset');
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
