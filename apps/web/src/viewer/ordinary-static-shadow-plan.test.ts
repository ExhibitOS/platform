// SPDX-License-Identifier: AGPL-3.0-or-later
import {expect,test,vi} from 'vitest';
import {setLightDetails,type StaticShadowSource} from '@exhibitos/studio-contract';
import {newDraft} from '../drafts/example';
import {newLight} from '../placement/model';
import type {PublicPublication} from '../publication-client';
import {planOwnedOrdinaryStaticShadows} from './ordinary-static-shadow-plan';

vi.mock('../static-publication-source',()=>({
  verifiedStaticShadowPublication:()=>({pinContent:async()=>()=>true}),
}));
const source:StaticShadowSource={publicationId:'aaaaaaaa-0000-4000-8000-000000000001',
  revisionSha256:'a'.repeat(64),indexSha256:'b'.repeat(64),bodySha256:'c'.repeat(64)};
const pose=(p:[number,number,number])=>({position:p,rotation:[0,0,0,1] as [number,number,number,number],
  scale:[1,1,1] as [number,number,number]});

function fixture(){
  const draft=newDraft().candidate, room=draft.rooms[0]!;
  draft.surfaces=[{id:crypto.randomUUID(),roomId:room.id,type:'wall',dimensions:{width:4,height:4},
    transform:pose([0,2,-3])}];
  const light=newLight(room.id,'spot');
  light.transform.position=[0,2,2];
  light.beamAngle=.9;light.castsShadow=true;
  draft.lights=[light];
  const {id,...item}=light;
  const exhibition=setLightDetails(draft,id,item,{fixture:'spot-can',aim:{kind:'rotation'}});
  return {exhibition,assets:[],local:{check:async()=>{}}} as unknown as PublicPublication;
}

test('plans every light/receiver edge with independent geometry and a distinct capture authority',async()=>{
  const publication=fixture(),signal=new AbortController().signal,owner={current:()=>true,signal};
  const plan=await planOwnedOrdinaryStaticShadows(publication,source,'d'.repeat(64),owner);
  expect(plan?.sampling.map(row=>[row.quality,row.width,row.height])).toEqual([['compact',256,256],['detailed',512,512]]);
  expect(plan?.receiverNormals).toHaveLength(1);
  expect(plan?.captures.every(row=>row.nonblocking?.length===1&&row.depth.coverage.receivers.length===1)).toBe(true);
  expect(plan?.inventory.variants.every(row=>row.coverage.length===1&&row.coverage[0]?.status==='covered')).toBe(true);
  const reopened=await planOwnedOrdinaryStaticShadows(publication,source,'e'.repeat(64),owner);
  expect(reopened?.baseManifestSha256).not.toEqual(plan?.baseManifestSha256);
  expect(reopened?.inventorySha256).toEqual(plan?.inventorySha256);
  expect(reopened?.projectionPolicySha256).toEqual(plan?.projectionPolicySha256);
});

test('declines a wall through the guarded emitter plane without silently removing that draw',async()=>{
  const publication=fixture(),signal=new AbortController().signal;
  publication.exhibition.surfaces[0]!.transform.position[2]=2;
  expect(await planOwnedOrdinaryStaticShadows(publication,source,'d'.repeat(64),{current:()=>true,signal})).toBeUndefined();
});
