// SPDX-License-Identifier: AGPL-3.0-or-later
import {beforeEach,expect,it,vi} from 'vitest';
import type {PublicPublication} from '../publication-client';
import {ordinaryShadowPreparationRefusal,ordinaryShadowUnregisteredRefusal} from './static-shadow-playback-refusal';
import {prepareOrdinaryStaticShadowPlayback} from './static-shadow-ordinary-entry';

const {companions,plan,register}=vi.hoisted(()=>({companions:vi.fn(),plan:vi.fn(),register:vi.fn()}));
vi.mock('./ordinary-static-shadow-plan',()=>({planOwnedOrdinaryStaticShadows:plan}));
vi.mock('./private-static-shadow-companions',()=>({privateStaticShadowCompanions:companions}));
vi.mock('./static-shadow-playback-witness',()=>({bindOrdinaryShadowMountedPlayback:vi.fn()}));
vi.mock('./static-shadow-private-playback',()=>({attachOrdinaryStaticShadowPlaybackPlan:register}));

let publication:PublicPublication;
const source={publicationId:'synthetic'},manifestSha256='1'.repeat(64);
const inventorySha256='2'.repeat(64),projectionPolicySha256='3'.repeat(64);
const fixture=()=>{
  const owner=new AbortController();
  const candidate={inventorySha256,projectionPolicySha256};
  companions.mockReturnValue({candidate,source,manifestSha256,current:()=>true});
  const roles=[{key:'surface/sample',branch:'surface-panels'}],coverage=[{receiver:'receiver'}];
  const inventory={variants:[{quality:'compact',coverage},{quality:'detailed',coverage}]};
  const sampling=[] as const;
  const receiverNormals=[
    {quality:'compact',key:'receiver',normalSha256:'4'.repeat(64)},
    {quality:'detailed',key:'receiver',normalSha256:'5'.repeat(64)},
  ];
  const logical={key:'placement/test/artwork',artworkRevisionId:'artwork',primaryAssetId:'primary'};
  const artwork={
    compact:[{...logical,assetId:'coarse',bytes:16,sha256:'6'.repeat(64)}],
    detailed:[{...logical,assetId:'primary',bytes:64,sha256:'7'.repeat(64)}],
  };
  const captures=[
    {roles,depth:{quality:'compact'},artwork:artwork.compact},
    {roles,depth:{quality:'detailed'},artwork:artwork.detailed},
  ];
  const nonReceiver={quality:'detailed',key:'caster-only',normalSha256:'8'.repeat(64)};
  plan.mockResolvedValue({inventory,sampling,captures,receiverNormals:[...receiverNormals,nonReceiver],inventorySha256,projectionPolicySha256});
  return {owner,candidate,roles,inventory,sampling,artwork,receiverNormals,captures};
};

beforeEach(()=>{
  vi.resetAllMocks();
  publication={exhibition:{}} as PublicPublication;
});

it('supplies the actual ordinary entry owner only after the independently recomputed proof matches',async()=>{
  const x=fixture();
  await prepareOrdinaryStaticShadowPlayback(publication,x.owner.signal);
  expect(plan).toHaveBeenCalledWith(publication,source,manifestSha256,expect.anything());
  expect(register).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    publication,roles:x.roles,inventory:x.inventory,sampling:x.sampling,signal:x.owner.signal,
    artwork:x.artwork,receiverNormals:x.receiverNormals,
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
  expect(ordinaryShadowUnregisteredRefusal(publication)).toBe(mode==='mismatched'?'inventory':undefined);
});

it('does not install a plan with conflicting artwork for two lights of the same quality',async()=>{
  const x=fixture();
  x.captures.push({...x.captures[0]!,artwork:x.artwork.detailed});
  await prepareOrdinaryStaticShadowPlayback(publication,x.owner.signal);
  expect(register).not.toHaveBeenCalled();
});

it.each(['declined','unclassified','threw'] as const)('records only an observed planning refusal for %s',async mode=>{
  const x=fixture();
  plan.mockImplementation(async (_publication,_source,_manifest,owner)=>{
    if(mode==='declined')owner.declined('coverage');
    if(mode==='threw')throw Error('synthetic planner error');
  });
  const preparation=prepareOrdinaryStaticShadowPlayback(publication,x.owner.signal);
  if(mode==='threw')await expect(preparation).rejects.toThrow('synthetic planner error');
  else await preparation;
  expect(register).not.toHaveBeenCalled();
  expect(ordinaryShadowUnregisteredRefusal(publication)).toBe(mode==='declined'?'planning':undefined);
  expect(ordinaryShadowPreparationRefusal(publication)).toBe(
    mode==='declined'?'planning':mode==='threw'?'preparation-error':undefined);
});

it.each(['deadline','owner'] as const)('reports a finite preparation timeout only for the current publication (%s)',async mode=>{
  const x=fixture(),deadline=new AbortController();
  const timeout=vi.spyOn(AbortSignal,'timeout').mockReturnValue(deadline.signal);
  try{
    plan.mockImplementation(async ()=>{
      if(mode==='owner')x.owner.abort();
      deadline.abort();
      throw Error('private error');
    });
    await expect(prepareOrdinaryStaticShadowPlayback(publication,x.owner.signal)).rejects.toThrow('private error');
    expect(register).not.toHaveBeenCalled();
    expect(ordinaryShadowPreparationRefusal(publication)).toBe(mode==='deadline'?'preparation-timeout':undefined);
    expect(ordinaryShadowUnregisteredRefusal(publication)).toBeUndefined();
  }finally{timeout.mockRestore();}
});
