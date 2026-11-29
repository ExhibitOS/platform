// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import {expect,test} from 'vitest';
import type {Exhibition} from '@exhibitos/spec';
import {ARCHITECTURAL_FINISH_NAMESPACE} from '@exhibitos/studio-contract';
import {planStaticShadowArchitecture} from './static-shadow-architecture-plan';

const pose=(position:readonly number[])=>({position,rotation:[0,0,0,1],scale:[1,1,1]});
const source={publicationId:'test',revisionSha256:'a'.repeat(64),indexSha256:'b'.repeat(64),bodySha256:'c'.repeat(64)};
const owner={current:()=>true,maxDrawScalars:500,maxDigestBytes:5000};
const saved={
  rooms:[{id:'room',dimensions:{width:6,height:3,depth:4},transform:pose([3,0,0])}],
  surfaces:[{id:'wall',roomId:'room',type:'wall',dimensions:{width:6,height:3},transform:pose([.25,2,0])}],
  openings:[{id:'door',surfaceId:'wall',offset:[0,-.5],dimensions:{width:2,height:2}}],
  extensions:{},
} as unknown as Exhibition;

test('reconstructs exact opaque wall panels around the authored opening from the saved body',async()=>{
  const result=await planStaticShadowArchitecture(three,saved,source,owner);
  expect(result?.roles).toEqual([{key:'surface/wall',branch:'surface-panels'}]);
  const role=result?.expected[0];
  expect(role?.provenanceSha256).toMatch(/^[a-f0-9]{64}$/);
  expect(role?.draws.map(draw=>[draw.key,draw.worldFromLocal.slice(12,15),draw.casts,draw.receives,draw.material])).toEqual([
    ['surface/wall/0/0',[1.25,2,0],true,true,{mode:'opaque',renderSide:'double',shadowSide:'double'}],
    ['surface/wall/1/0',[3.25,3,0],true,true,{mode:'opaque',renderSide:'double',shadowSide:'double'}],
    ['surface/wall/2/0',[5.25,2,0],true,true,{mode:'opaque',renderSide:'double',shadowSide:'double'}],
  ]);
  expect(role?.draws[0]?.geometrySha256).toBe(role?.draws[2]?.geometrySha256);
  expect(role?.draws[1]?.geometrySha256).not.toBe(role?.draws[0]?.geometrySha256);
  expect(result?.receiverNormals.map(row=>row.key)).toEqual(role?.draws.map(draw=>draw.key));
  expect(result?.receiverNormals.every(row=>/^[a-f0-9]{64}$/.test(row.normalSha256))).toBe(true);
});

test('does not emit a partial expectation for styled, retired or over-budget architecture',async()=>{
  const styled={...saved,extensions:{[ARCHITECTURAL_FINISH_NAMESPACE]:{version:1,walls:[{surfaceId:'wall'}]}}} as unknown as Exhibition;
  expect(await planStaticShadowArchitecture(three,styled,source,owner)).toBeUndefined();
  expect(await planStaticShadowArchitecture(three,saved,source,{...owner,maxDrawScalars:56})).toBeUndefined();
  expect(await planStaticShadowArchitecture(three,saved,source,{...owner,current:()=>false})).toBeUndefined();
});
