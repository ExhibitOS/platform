// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import {expect,it,vi} from 'vitest';
import {staticShadowInventorySha256,staticSpotSamplingPolicySha256,type StaticShadowInventory} from '@exhibitos/studio-contract';
import type {PublicPublication} from '../publication-client';
import {attachOrdinaryStaticShadowPlayback,type OrdinaryStaticShadowPlaybackPlan} from './static-shadow-private-playback';
import {createStaticShadowRealization} from './static-shadow-realization';

const {companions,install}=vi.hoisted(()=>({companions:vi.fn(),install:vi.fn()}));
vi.mock('./private-static-shadow-companions',()=>({privateStaticShadowCompanions:companions}));
vi.mock('./static-shadow-receiver-pass',()=>({installOwnedStaticShadowReceiverFrames:install}));

async function fixture(){
  const pin=(digit:string)=>digit.repeat(64);
  const source={publicationId:'synthetic',revisionSha256:pin('1'),indexSha256:pin('2'),bodySha256:pin('3')};
  const roles=[{key:'surface/test',branch:'surface-panels'}];
  const publication={exhibition:{}} as PublicPublication;
  const matrix=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1] as const,quality=['detailed','compact'] as const;
  const edge={light:'spot',receiver:'surface/test/0/0',proofSha256:pin('4'),projections:['projection']};
  const projection={key:'projection',light:'spot',kind:'perspective' as const,
    clipFromWorld:matrix,near:.2,far:8,casters:[edge.receiver]};
  const inventory:StaticShadowInventory={source,realizationPolicySha256:pin('5'),variants:quality.map(quality=>({
    quality,expectedRoleKeys:[roles[0]!.key],expectedLightKeys:['spot'],
    roles:[{key:roles[0]!.key,outcome:'drawn',provenanceSha256:pin('6'),draws:[{
      key:edge.receiver,geometrySha256:pin('7'),worldFromLocal:matrix,casts:true,receives:true,
      material:{mode:'opaque',renderSide:'double',shadowSide:'double'},
    }]}],
    lights:[{key:'spot',kind:'spot',participates:true,realizationSha256:pin('8')}],
    coverage:[{...edge,status:'covered',casters:[edge.receiver],outsideCasters:[]}],projections:[projection],
  }))};
  const sampling=quality.map(quality=>({quality,projection:'projection',light:'spot',width:32,height:32,
    normalBias:.01,bias:-.0001,radius:1,intensity:1,
    geometry:{beamHalfAngle:.2,projectionHalfAngle:.4,projectionAspect:1,spatialGuard:.1,filterInset:.2,minimumNear:.01},
  }));
  const raw=new Uint8Array(32*32*4).fill(77);
  const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',raw));
  const resource={bytes:raw.length,sha256:Array.from(digest,value=>value.toString(16).padStart(2,'0')).join('')};
  const candidate={version:1,source,inventorySha256:await staticShadowInventorySha256(inventory),
    projectionPolicySha256:await staticSpotSamplingPolicySha256(inventory,sampling),
    variants:quality.map(quality=>({quality,coverage:[edge],projections:[{...projection,resource}]})),
  };
  const readResource=vi.fn(async()=>raw);
  const available={candidate,resources:[resource],readResource,current:()=>true};
  companions.mockReset();
  companions.mockReturnValue(available);
  install.mockReset();
  const scene=new three.Scene(),camera=new three.PerspectiveCamera(),light=new three.SpotLight(),
    mesh=new three.Mesh(new three.PlaneGeometry(1,1),new three.MeshStandardMaterial());
  const signal=new AbortController().signal,realization=createStaticShadowRealization(publication.exhibition,roles,()=>true);
  realization.attach(publication.exhibition,()=>true)?.(roles[0]!,()=>[mesh]);
  realization.observeOptics(()=>({lights:[{key:'spot',light,kind:'spot',participates:true,support:'generated-sun'}],links:[]}));
  const mounted=vi.fn(async()=>({lights:[{sourceId:'spot',kind:'spot' as const,light}],
    receivers:[{key:edge.receiver,mesh,material:mesh.material,group:null,current:()=>true}],
    current:()=>true,close:vi.fn(),
  }));
  const plan:OrdinaryStaticShadowPlaybackPlan={publication,roles,inventory,sampling,
    receiverNormals:quality.map(quality=>({quality,key:edge.receiver,normalSha256:pin('9')})),signal,mounted};
  let loan=0;
  const reserve=(bytes:number)=>{loan+=bytes;return ()=>{loan-=bytes;};};
  const scope={three,scene,camera,renderer:{} as three.WebGLRenderer,quality:'compact' as const,
    signal,realization,current:()=>true};
  const attach=()=>attachOrdinaryStaticShadowPlayback(scope,plan,reserve,{setSuspended:vi.fn()},vi.fn(),100_000);
  return {available,attach,readResource,mounted,raw,mesh,loan:()=>loan};
}

it('binds the independent policy and covered normal before loaning exact resources',async()=>{
  const x=await fixture();
  const attached={beforeFrame:vi.fn(()=>true),dispose:vi.fn(async()=>{})};
  install.mockImplementation(async(...args:unknown[])=>{
    expect(args[5]).toMatchObject({quality:'compact',receivers:[{normalSha256:'9'.repeat(64)}],
      variants:expect.arrayContaining([expect.objectContaining({quality:'compact',
        edges:[{receiver:'surface/test/0/0',sourceId:'spot',status:'covered'}]})])});
    expect(x.raw[0]).toBe(77);
    return attached;
  });
  const frame=await x.attach();
  expect(frame?.beforeFrame()).toBe(true);
  await frame?.dispose();
  expect(x.readResource).toHaveBeenCalledOnce();
  expect(x.raw.every(value=>value===0)).toBe(true);
  expect(x.loan()).toBe(0);
  x.mesh.geometry.dispose();x.mesh.material.dispose();
});

it.each(['missing','mismatched','retired'] as const)('leaves live untouched for %s companions',async mode=>{
  const x=await fixture();
  if(mode==='missing')companions.mockReturnValue(undefined);
  if(mode==='mismatched')x.available.candidate.projectionPolicySha256='f'.repeat(64);
  if(mode==='retired')x.available.current=()=>false;
  expect(await x.attach()).toBeUndefined();
  expect(x.mounted).not.toHaveBeenCalled();
  expect(x.readResource).not.toHaveBeenCalled();
  expect(install).not.toHaveBeenCalled();
  x.mesh.geometry.dispose();x.mesh.material.dispose();
});
