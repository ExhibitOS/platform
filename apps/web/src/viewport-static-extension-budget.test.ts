// SPDX-License-Identifier: AGPL-3.0-or-later
import {createHash,randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {fixtureURL,readOex,validateLifecycle as validateSpecLifecycle} from '@exhibitos/spec';
import {freezeCanonical,INSTALLATION_NAMESPACE} from '@exhibitos/studio-contract';
import {afterEach,expect,it,vi} from 'vitest';
import {newDraft} from './drafts/example';
import {validateLifecycle} from './drafts/exhibition-validation.mjs';
import {checkedFrame} from './native-viewport-protocol';
import {loadStaticPublication} from './static-publication-source';

const digest=(value:Uint8Array|string)=>createHash('sha256').update(value).digest('hex');
afterEach(()=>vi.unstubAllGlobals());

function envelope(rows:string,count:number,bytes:number,version=1) {
  const values=Array.from({length:count},()=>({padding:[] as string[]}));
  const value={version,[rows]:values};
  for(let remaining=bytes-Buffer.byteLength(JSON.stringify(value));remaining>3;) {
    const padding='x'.repeat(Math.min(4096,remaining-(values[0]!.padding.length?3:2)));
    values[0]!.padding.push(padding);
    remaining=bytes-Buffer.byteLength(JSON.stringify(value));
  }
  values[0]!.padding[0]+='x'.repeat(bytes-Buffer.byteLength(JSON.stringify(value)));
  expect(Buffer.byteLength(JSON.stringify(value))).toBe(bytes);
  return value;
}

it.each([
  ['org.exhibitos.studio/light-details','lights',160,96*1024],
  ['org.exhibitos.studio/light-attachments','lights',160,48*1024],
  [INSTALLATION_NAMESPACE,'placements',128,64*1024],
] as const)('matches pinned Spec extension admission for %s', (namespace,rows,maxRows,maxBytes)=>{
  const draft=newDraft();
  for(const [value,valid] of [
    [envelope(rows,maxRows,maxBytes),true],
    [envelope(rows,maxRows,maxBytes+1),false],
    [envelope(rows,maxRows+1,16385),false],
    [envelope(rows,1,16385,2),false],
    [{...envelope(rows,1,16385),extra:true},false],
  ] as const) {
    draft.candidate.extensions={[namespace]:value};
    expect(validateSpecLifecycle(draft).valid).toBe(valid);
    expect(validateLifecycle(draft).valid).toBe(valid);
  }
  draft.candidate.extensions={'example.org/opaque':envelope(rows,1,16385)};
  expect(validateLifecycle(draft).errors).toContainEqual(expect.objectContaining({code:'EXTENSION_LIMIT'}));
});

it('accepts a typed 100-frame scene in native editing and in an indexed static publication',async()=>{
  const sample=await readOex(await readFile(fixtureURL('oex/v1/examples/synthetic-media.oex')));
  const draft=newDraft();
  const image=sample.exhibition.artworks.find(artwork=>artwork.artworkType==='image')!;
  const source=sample.exhibition.placements.find(placement=>placement.artworkRevisionId===image.revisionId)!;
  const exhibition=draft.candidate;
  exhibition.artworks=[image];
  exhibition.placements=Array.from({length:100},()=>({
    ...structuredClone(source),id:randomUUID(),roomId:exhibition.rooms[0]!.id,
    transform:{position:[0,1,-2],rotation:[0,0,0,1],scale:[1,1,1]},
  }));
  exhibition.accessibility.artworkDescriptions=exhibition.placements.map(({id})=>({placementId:id,text:'Synthetic image'}));
  const bindings=exhibition.placements.map(({id})=>({placementId:id,frame:{
    kind:'flat',borderWidth:.04,thickness:.02,depth:.015,gap:0,matWidth:.04,matColor:'#EEEEEE',
    material:{preset:'paint',color:'#FFFFFF',roughness:.7,metalness:0},
  }}));
  exhibition.extensions={[INSTALLATION_NAMESPACE]:{version:1,placements:bindings}};
  expect(Buffer.byteLength(JSON.stringify(exhibition.extensions[INSTALLATION_NAMESPACE]))).toBeGreaterThan(16384);
  const frame={version:1,epoch:randomUUID(),sequence:1,tenantId:randomUUID(),principalId:randomUUID(),draft,
    selection:null,mode:'translate',view:'isometric',cameraSequence:0,transparent:true,disabled:false};
  expect(checkedFrame(frame).draft.candidate.extensions).toEqual(exhibition.extensions);

  const publicationId=randomUUID(),revisionSha256=digest(freezeCanonical(exhibition));
  const assets=image.assets.map(asset=>({
    assetId:asset.id,mime:asset.mime,path:`data/${asset.sha256}.bin`,bytes:asset.bytes,sha256:asset.sha256,
  }));
  const body=Buffer.from(JSON.stringify({
    publication:{id:publicationId,status:'published',revisionSha256},exhibition,
    assets:assets.map(({assetId,mime})=>({assetId,mime,url:`/api/v1/publications/${publicationId}/assets/${assetId}`})),
  }));
  const sha256=digest(body),path=`data/${sha256}.json`;
  const index=Buffer.from(JSON.stringify({version:1,publication:{path,bytes:body.length,sha256,mime:'application/json'},assets}));
  vi.stubGlobal('document',{querySelector:()=>({content:digest(index)})});
  vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>{
    if(String(input)==='/static-publication-index.json')return new Response(new Uint8Array(index));
    if(String(input)==='/'+path)return new Response(new Uint8Array(body));
    return new Response(null,{status:404});
  }));
  expect((await loadStaticPublication()).exhibition.extensions).toEqual(exhibition.extensions);

  bindings[0]!.placementId=randomUUID();
  expect(()=>checkedFrame(frame)).toThrow('VIEWPORT_FRAME_INVALID');
});
