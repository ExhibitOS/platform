// SPDX-License-Identifier: AGPL-3.0-or-later
import {createHash} from 'node:crypto';
import {beforeEach,expect,test,vi} from 'vitest';
import {BENCH_NAMESPACE,freezeCanonical,PRESENTATION_NAMESPACE,WORKSPACE_FURNISHING_NAMESPACE} from '@exhibitos/studio-contract';
import type {PublicPublication} from '../publication-client';
import {verifiedStaticShadowPublication} from '../static-publication-source';
import {planStaticShadowWorkspacePlacements} from './static-shadow-workspace-plan';

vi.mock('../static-publication-source',()=>({verifiedStaticShadowPublication:vi.fn()}));

const id=(n:number)=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const source={publicationId:id(9),revisionSha256:'a'.repeat(64),indexSha256:'b'.repeat(64),bodySha256:'c'.repeat(64)};
const makeOwner=()=>({signal:new AbortController().signal,current:()=>true,maxAssetBytes:8192,maxAnalysisBytes:16384,
  maxDrawScalars:256,maxDigestBytes:4096});
const positions=[0,0,0,0,0,1,1,0,0];

function triangleGlb(material:{doubleSided?:boolean;alphaMode?:string;alphaCutoff?:number}) {
  const bin=Buffer.alloc(80);
  [...positions,0,1,0,0,1,0,0,1,0].forEach((value,index)=>bin.writeFloatLE(value,index*4));
  [0,1,2].forEach((value,index)=>bin.writeUInt16LE(value,72+index*2));
  const json=JSON.stringify({asset:{version:'2.0'},scene:0,scenes:[{nodes:[0]}],
    nodes:[{mesh:0,translation:[.25,.125,.5]}],meshes:[{primitives:[{attributes:{POSITION:0,NORMAL:1},indices:2,material:0}]}],
    materials:[material],buffers:[{byteLength:bin.length}],
    bufferViews:[{buffer:0,byteOffset:0,byteLength:36},{buffer:0,byteOffset:36,byteLength:36},{buffer:0,byteOffset:72,byteLength:6}],
    accessors:[{bufferView:0,componentType:5126,count:3,type:'VEC3',min:[0,0,0],max:[1,0,1]},
      {bufferView:1,componentType:5126,count:3,type:'VEC3'},{bufferView:2,componentType:5123,count:3,type:'SCALAR'}],
  });
  const jsonSize=Math.ceil(Buffer.byteLength(json)/4)*4;
  const bytes=Buffer.alloc(28+jsonSize+bin.length,0x20);
  [0x46546c67,2,bytes.length,jsonSize,0x4e4f534a].forEach((value,index)=>bytes.writeUInt32LE(value,index*4));
  bytes.write(json,20);
  bytes.writeUInt32LE(bin.length,20+jsonSize);
  bytes.writeUInt32LE(0x004e4942,24+jsonSize);
  bin.copy(bytes,28+jsonSize);
  return bytes;
}

function fixture(modelForward:'positive-z'|'negative-z'|undefined,material:Parameters<typeof triangleGlb>[0]) {
  const bytes=triangleGlb(material),roomId=id(1),mime='model/gltf-binary';
  const descriptor={id:id(2),version:1,kind:'bench',name:'Synthetic',provenance:'Generated for this test',
    rights:{permissions:{display:true,export:true}},model:{mime,bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex')}};
  const placement={id:id(3),roomId,furnishingId:descriptor.id,furnishingVersion:1,position:[1,0,2],yaw:Math.PI/2,scale:1};
  const asset={assetId:descriptor.id,mime,url:`/api/v1/publications/${source.publicationId}/assets/${descriptor.id}`};
  const response=(data=bytes)=>new Response(new Uint8Array(data),{headers:{'content-type':mime,'x-exhibitos-publication-revision':source.revisionSha256}});
  const fetcher=vi.fn(async()=>response()),check=vi.fn(async()=>{});
  const publication={assets:[asset],local:{fetcher,check},exhibition:{
    rooms:[{id:roomId,dimensions:{width:10,height:3,depth:10},
      transform:{position:[4,0,-3],rotation:[0,Math.SQRT1_2,0,Math.SQRT1_2],scale:[1,1,1]}}],
    extensions:{
      [WORKSPACE_FURNISHING_NAMESPACE]:{version:1,furnishings:[descriptor],placements:[placement]},
      [BENCH_NAMESPACE]:{version:1,benches:[{id:id(4),roomId,name:'Seat',position:placement.position,yaw:placement.yaw,
        kind:modelForward?'backed':'slab',dimensions:{width:1.5,depth:.7,height:.45},material:{preset:'wood',color:'#755741',roughness:.7,metalness:0},
        viewpointId:id(5),workspaceVisual:{placementId:placement.id,modelSha256:descriptor.model.sha256,...(modelForward?{modelForward}:{})}}]},
      [PRESENTATION_NAMESPACE]:{viewpoints:[{id:id(5),roomId,position:[1,1.2,2],target:[0,1.2,2]}]},
    },
  }} as unknown as PublicPublication;
  return {bytes,response,publication,descriptor,asset,fetcher,check,key:`workspace-furnishing/${placement.id}`};
}

beforeEach(()=>{
  vi.mocked(verifiedStaticShadowPublication).mockReturnValue({pinContent:async()=>()=>true} as NonNullable<ReturnType<typeof verifiedStaticShadowPublication>>);
});

test.each([
  ['positive-z',true,[6.25,.125,-3.5],'double','double'],
  ['negative-z',false,[5.75,.125,-4.5],'front','back'],
  [undefined,false,[5.75,.125,-4.5],'front','back'],
] as const)('binds the placed GLB, opaque face directions and receiver normals for %s',async(modelForward,doubleSided,translation,renderSide,shadowSide)=>{
  const {publication,descriptor,key,asset,fetcher}=fixture(modelForward,{doubleSided});
  const result=await planStaticShadowWorkspacePlacements(publication,source,makeOwner());
  expect(fetcher).toHaveBeenCalledExactlyOnceWith(asset.url,expect.objectContaining({credentials:'omit'}));
  expect(result?.roles).toEqual([{key,branch:'workspace-placement'}]);
  const role=result?.expected[0],draw=role?.draws[0];
  expect(role?.provenanceSha256).toBe(createHash('sha256').update(freezeCanonical([
    'ordinary-static-shadow-workspace',source,key,'workspace-placement',descriptor.id,1,
    descriptor.model.mime,descriptor.model.bytes,descriptor.model.sha256,
  ])).digest('hex'));
  expect(draw).toMatchObject({key:`${key}/0/0`,material:{mode:'opaque',renderSide,shadowSide},casts:true,receives:true});
  const expectedMatrix=[modelForward==='positive-z'?1:-1,0,0,0, 0,1,0,0, 0,0,modelForward==='positive-z'?1:-1,0, ...translation,1];
  expect(draw?.worldFromLocal).toHaveLength(16);
  expectedMatrix.forEach((value,index)=>expect(draw?.worldFromLocal[index]).toBeCloseTo(value,12));
  expect(result?.receiverNormals).toEqual([{key:draw?.key,normalSha256:expect.stringMatching(/^[a-f0-9]{64}$/)}]);
  expect(result?.boundsDraws[0]).toMatchObject({positions:new Float32Array(positions),indices:new Uint32Array([0,1,2]),
    worldFromLocal:draw?.worldFromLocal,receives:true});
});

test.each([{alphaMode:'MASK',alphaCutoff:0},{alphaMode:'BLEND'}])('does not issue opaque evidence for $alphaMode',async material=>{
  const {publication}=fixture(undefined,material);
  await expect(planStaticShadowWorkspacePlacements(publication,source,makeOwner())).resolves.toBeUndefined();
});

test('rejects changed staged bytes and refuses revoked rights before fetching',async()=>{
  const {bytes,response,publication,descriptor,fetcher}=fixture(undefined,{});
  const changed=Buffer.from(bytes);
  changed[changed.length-1]=1;
  fetcher.mockResolvedValueOnce(response(changed));
  await expect(planStaticShadowWorkspacePlacements(publication,source,makeOwner())).rejects.toThrow('ASSET_INTEGRITY');
  fetcher.mockClear();
  descriptor.rights.permissions.export=false;
  await expect(planStaticShadowWorkspacePlacements(publication,source,makeOwner())).resolves.toBeUndefined();
  expect(fetcher).not.toHaveBeenCalled();
});

test('returns a closed empty roster for a verified publication without workspace placements',async()=>{
  const {publication,fetcher}=fixture(undefined,{});
  publication.exhibition.extensions={};
  await expect(planStaticShadowWorkspacePlacements(publication,source,makeOwner())).resolves.toEqual({
    roles:[],expected:[],receiverNormals:[],boundsDraws:[],
  });
  expect(fetcher).not.toHaveBeenCalled();
});
