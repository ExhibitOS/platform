// SPDX-License-Identifier: AGPL-3.0-or-later
import {beforeEach,expect,it,vi} from 'vitest';
import type {PublicPublication} from '../publication-client';
import {prepareOrdinaryStaticShadowPlayback} from './static-shadow-ordinary-entry';

const {companions,plan,register}=vi.hoisted(()=>({companions:vi.fn(),plan:vi.fn(),register:vi.fn()}));
vi.mock('./ordinary-static-shadow-plan',()=>({planOwnedOrdinaryStaticShadows:plan}));
vi.mock('./private-static-shadow-companions',()=>({privateStaticShadowCompanions:companions}));
vi.mock('./static-shadow-playback-witness',()=>({bindOrdinaryShadowMountedPlayback:vi.fn()}));
vi.mock('./static-shadow-private-playback',()=>({attachOrdinaryStaticShadowPlaybackPlan:register}));

const publication={exhibition:{}} as PublicPublication;
const source={publicationId:'synthetic'},manifestSha256='1'.repeat(64);
const inventorySha256='2'.repeat(64),projectionPolicySha256='3'.repeat(64);
const fixture=()=>{
  const owner=new AbortController();
  const candidate={inventorySha256,projectionPolicySha256};
  companions.mockReturnValue({candidate,source,manifestSha256,current:()=>true});
  const roles=[{key:'surface/sample',branch:'surface-panels'}],coverage=[{receiver:'receiver'}];
  const inventory={variants:[{quality:'compact',coverage},{quality:'detailed',coverage}]};
  const sampling=[] as const,receiverNormals=[{key:'receiver',normalSha256:'4'.repeat(64)}];
  plan.mockResolvedValue({inventory,sampling,captures:[{roles}],receiverNormals,inventorySha256,projectionPolicySha256});
  return {owner,candidate,roles,inventory,sampling,receiverNormals};
};

beforeEach(()=>vi.resetAllMocks());

it('supplies the actual ordinary entry owner only after the independently recomputed proof matches',async()=>{
  const x=fixture();
  await prepareOrdinaryStaticShadowPlayback(publication,x.owner.signal);
  expect(plan).toHaveBeenCalledWith(publication,source,manifestSha256,expect.anything());
  expect(register).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    publication,roles:x.roles,inventory:x.inventory,sampling:x.sampling,signal:x.owner.signal,
    receiverNormals:[{...x.receiverNormals[0],quality:'compact'},{...x.receiverNormals[0],quality:'detailed'}],
  }));
});

it.each(['missing','mismatched','retired'] as const)('leaves the ordinary entry on live for %s authority',async mode=>{
  const x=fixture();
  if(mode==='missing')companions.mockReturnValue(undefined);
  if(mode==='mismatched')x.candidate.inventorySha256='9'.repeat(64);
  if(mode==='retired')x.owner.abort();
  await prepareOrdinaryStaticShadowPlayback(publication,x.owner.signal);
  expect(register).not.toHaveBeenCalled();
  if(mode!=='mismatched')expect(plan).not.toHaveBeenCalled();
});
