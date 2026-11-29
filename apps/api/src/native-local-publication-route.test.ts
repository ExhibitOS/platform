// SPDX-License-Identifier: AGPL-3.0-or-later
import {afterEach,expect,it,vi} from 'vitest';
import {mkdtemp,mkdir,readFile,readdir,realpath,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {createServer} from 'node:net';
import type {Pool,PoolClient} from 'pg';
import {FileBlobStore} from '@exhibitos/storage';
import {fixtureURL,readOex,type Exhibition} from '@exhibitos/spec';
import {buildApp} from './app.ts';
import {Auth,type Session} from './auth.ts';
import {Cms} from './cms.ts';
import {Studio,etag} from './studio.ts';
import {Publications} from './publication.ts';
import {NativeLocalPublicationStage} from './native-local-publication-stage.ts';
import {SELECTED_NATIVE_RELEASE} from './native-selected-release.ts';
import * as viewerVariants from './viewer-variants.ts';
import type {NativeLocalExportContext} from './native-oex-provenance.ts';
import {newDraft} from '../../web/src/drafts/example.ts';
const roots:string[]=[];
afterEach(async()=>{vi.restoreAllMocks();for(const root of roots.splice(0))await rm(root,{recursive:true,force:true});});

it('qualifies 100 works through ordinary owner readiness and publish while retaining the legacy count', async () => {
 const root = await realpath(await mkdtemp(join(tmpdir(),'native-publication-artwork-count-')));
 roots.push(root);
 const storage = join(root,'blobs');
 await mkdir(storage,{mode:0o700});
 const blobs = new FileBlobStore(storage);
 const source = await readOex(await readFile(fixtureURL('oex/v1/examples/synthetic-media.oex')));
 const example = source.exhibition.artworks.find(artwork=>artwork.artworkType==='sculpture')!;
 const model = source.files.get(source.manifest.assets.find(asset=>asset.id===example.primaryAssetId)!.path)!;
 const session = {id:randomUUID(),tenantId:randomUUID(),userId:randomUUID(),role:'admin',expiresAt:'2099-01-01T00:00:00Z'} as Session;
 const artworks = Array.from({length:129},(_,index)=>{
  const artwork = structuredClone(example);
  artwork.id = randomUUID();
  artwork.revisionId = randomUUID();
  artwork.primaryAssetId = randomUUID();
  artwork.assets = [{...artwork.assets[0]!,id:artwork.primaryAssetId,path:`synthetic/${index}.glb`}];
  artwork.extensions = {...artwork.extensions,'org.exhibitos.studio/cms':{tenantId:session.tenantId,artworkId:artwork.id,revision:artwork.revision}};
  return artwork;
 });
 const draft = newDraft();
 const otherSession = {...session,userId:randomUUID()};
 let currentSession = session;
 const originals = new Map(artworks.map(artwork=>[artwork.id,artwork]));
 const publishedAssets: Array<Record<string,unknown>> = [];
 let published: Exhibition|undefined;
 const query = vi.fn(async(sql:string,args:unknown[] = [])=>{
  if(sql.startsWith('INSERT INTO studio_publications')) published = args[5] as Exhibition;
  if(sql.startsWith('INSERT INTO publication_assets')){
   const [, , id, artworkId, artworkRevision, sourceAssetId, sourceSha256, objectKey, sha256, bytes, mime] = args;
   const artwork = originals.get(String(artworkId))!;
   const primary = artwork.assets[0]!;
   publishedAssets.push({
    id,mime,artwork_id:artworkId,artwork_revision:artworkRevision,source_asset_id:sourceAssetId,
    source_sha256:sourceSha256,object_key:objectKey,sha256,bytes,asset_state:'approved',
    source_artwork_id:artworkId,current_source_sha256:primary.sha256,current_source_mime:primary.mime,
    current_source_bytes:primary.bytes,source_approval:{asset:primary},current_rights:artwork.rights,
    current_metadata:{title:'Synthetic',description:'',dimensions:{width:1,height:1,unit:'m'},rights:artwork.rights,
     provenance:{source:'synthetic',sourceUnits:'m',scaleApplied:true,notes:''}},
   });
  }
  if(sql.startsWith('SELECT pa.*')) return {rows:publishedAssets};
  return {rowCount:sql.startsWith('SELECT 1 FROM tenants')?1:0,rows:[]};
 });
 const client = {query} as unknown as PoolClient;
 const context = {workspaceId:randomUUID(),tenantId:session.tenantId,principalId:session.userId,
  assertDatabase:async()=>{}} as NativeLocalExportContext;
 vi.spyOn(Auth.prototype,'request').mockImplementation(async(_token,_tenant,_csrf,_mutate,work)=>work(client,currentSession));
 vi.spyOn(Studio.prototype,'access').mockResolvedValue({revision:1,metadata:draft} as never);
 const approval = vi.spyOn(Cms.prototype,'studioArtwork').mockImplementation(async(_client,_session,id)=>({artwork:originals.get(id)!,previewUrl:''}));
 vi.spyOn(Cms.prototype,'display').mockResolvedValue({bytes:Buffer.from(model),mime:'model/gltf-binary',
  revision:example.revision,watermarked:false,watermarkMode:'none'});
 vi.spyOn(viewerVariants,'viewerVariants').mockResolvedValue({full:{}});
 const app = buildApp({pool:{} as Pool,auth:{mode:'local',origin:'http://127.0.0.1:13200',bindHost:'127.0.0.1'},blobs,nativeExportWorkspace:context});
 const base = `/api/v1/tenants/${session.tenantId}/studio/exhibitions/${draft.exhibitionId}`;
 const headersFor = (local:boolean)=>({host:'127.0.0.1:13200',origin:'http://127.0.0.1:13200','if-match':etag(1,draft),
  ...(local?{'x-exhibitos-publication-profile':'bounded-local-v1'}:{})});
 const ready = (local:boolean)=>app.inject({method:'GET',url:base+'/ready',headers:headersFor(local)});
 const publish = (local:boolean)=>app.inject({method:'POST',url:base+'/publications',headers:headersFor(local),payload:{requestId:randomUUID()}});
 try {
  draft.candidate.artworks = artworks.slice(0,65);
  expect((await ready(false)).json()).toMatchObject({status:'BLOCKED',issues:[{code:'PUBLICATION_LIMIT',path:'/candidate/artworks'}]});
  expect((await publish(false)).json()).toMatchObject({code:'PUBLICATION_NOT_READY'});
  draft.candidate.artworks = artworks;
  expect((await ready(true)).json()).toMatchObject({status:'BLOCKED',issues:[{code:'PUBLICATION_LIMIT',path:'/candidate/artworks'}]});
  expect((await publish(true)).json()).toMatchObject({code:'PUBLICATION_NOT_READY'});
  expect(approval).not.toHaveBeenCalled();
  draft.candidate.artworks = artworks.slice(0,100);
  currentSession = otherSession;
  expect((await ready(true)).statusCode).toBe(403);
  expect((await publish(true)).statusCode).toBe(403);
  expect(approval).not.toHaveBeenCalled();
  currentSession = session;
  draft.candidate.artworks = artworks.slice(0,128);
  const boundary = (await ready(true)).json<{status:string;issues:unknown[]}>();
  expect({status:boundary.status,issues:boundary.issues.slice(0,3)}).toEqual({status:'READY',issues:[]});
  draft.candidate.artworks = artworks.slice(0,100);
  expect((await ready(true)).json()).toMatchObject({status:'READY',issues:[]});
  const result = await publish(true);
  expect(result.statusCode,result.body).toBe(201);
  expect(published?.artworks).toHaveLength(100);
  expect(publishedAssets).toHaveLength(100);
  const publicationId = result.json().publicationId;
  const projection = {publication:result.json(),exhibition:published,assets:publishedAssets.map(asset=>({
   assetId:asset.id,mime:asset.mime,url:`/api/v1/publications/${publicationId}/assets/${asset.id}`}))};
  expect(Buffer.byteLength(JSON.stringify(projection))).toBeLessThan(1048576);
 } finally {await app.close();}
},30000);
it('waits for selected producer and cleanup after a real client disconnect during shutdown',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'native-publication-http-')));roots.push(root);const store=join(root,'blobs');await mkdir(store,{mode:0o700});const blobs=new FileBlobStore(store),draft=newDraft(),revision=1,match=etag(revision,draft);
 const session={id:randomUUID(),tenantId:randomUUID(),userId:randomUUID(),role:'admin',expiresAt:'2099-01-01T00:00:00Z'} as Session,c={query:vi.fn(async()=>({rows:[]}))} as unknown as PoolClient,context={workspaceId:randomUUID(),tenantId:session.tenantId,principalId:session.userId,assertDatabase:async()=>{}} as unknown as NativeLocalExportContext;
 vi.spyOn(Auth.prototype,'request').mockImplementation(async(_token,_tenant,_csrf,_mutate,work)=>work(c,session));
 vi.spyOn(Studio.prototype,'access').mockResolvedValue({revision,metadata:draft} as never);
 let entered!:()=>void,release!:()=>void;const started=new Promise<void>(r=>{entered=r;}),gate=new Promise<void>(r=>{release=r;});
 vi.spyOn(Publications.prototype,'ready').mockImplementation(async(client,s,id,op)=>{if(!op)throw Error('missing selected stage');const stage=await op.claim(client,s,blobs,'readiness',id,match);if('markEffectsPossible' in op)op.markEffectsPossible();await stage.append(Buffer.from('test'));entered();await gate;await stage.close();await op.close();return {status:'READY',etag:match,issues:[]};});
 const probe=createServer();await new Promise<void>(resolve=>probe.listen(0,'127.0.0.1',resolve));const address=probe.address();if(!address||typeof address==='string')throw Error('no port');const port=address.port;await new Promise<void>((resolve,reject)=>probe.close(error=>error?reject(error):resolve()));
 const app=buildApp({pool:{} as Pool,auth:{mode:'local',origin:`http://127.0.0.1:${port}`,bindHost:'127.0.0.1'},blobs,nativeExportWorkspace:context});await app.listen({port,host:'127.0.0.1'});
 const controller=new AbortController(),fetching=fetch(`http://127.0.0.1:${port}/api/v1/tenants/${session.tenantId}/studio/exhibitions/${draft.exhibitionId}/ready`,{headers:{'if-match':match,'x-exhibitos-publication-profile':'bounded-local-v1'},signal:controller.signal}).catch(()=>undefined);
 try{const first=await Promise.race([started.then(()=>undefined),fetching.then(async response=>response?`${response.status} ${await response.text()}`:'fetch failed')]);if(first)throw Error('producer did not start: '+first);expect(c.query).toHaveBeenCalledWith('SELECT pg_advisory_xact_lock_shared(82002)');controller.abort();let done=false;const closing=app.close().then(()=>{done=true;});await new Promise(r=>setTimeout(r,50));expect(done).toBe(false);release();await closing;await fetching;expect(done).toBe(true);}finally{release();await app.close();await fetching;}
});
it('keeps legacy readiness separate and rejects a stale selected draft before admission',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'native-publication-route-')));roots.push(root);const store=join(root,'blobs');await mkdir(store,{mode:0o700});const blobs=new FileBlobStore(store),draft=newDraft(),match=etag(1,draft);
 const session={id:randomUUID(),tenantId:randomUUID(),userId:randomUUID(),role:'admin',expiresAt:'2099-01-01T00:00:00Z'} as Session,c={query:vi.fn(async()=>({rows:[]}))} as unknown as PoolClient,context={workspaceId:randomUUID(),tenantId:session.tenantId,principalId:session.userId,assertDatabase:async()=>{}} as unknown as NativeLocalExportContext;
 vi.spyOn(Auth.prototype,'request').mockImplementation(async(_token,_tenant,_csrf,_mutate,work)=>work(c,session));vi.spyOn(Studio.prototype,'access').mockResolvedValue({revision:1,metadata:draft} as never);
 const ready=vi.spyOn(Publications.prototype,'ready').mockResolvedValue({status:'READY',etag:match,issues:[]}),app=buildApp({pool:{} as Pool,auth:{mode:'local',origin:'http://127.0.0.1:13200',bindHost:'127.0.0.1'},blobs,nativeExportWorkspace:context});
 try{const url=`/api/v1/tenants/${session.tenantId}/studio/exhibitions/${draft.exhibitionId}/ready`,headers={host:'127.0.0.1:13200'};
  expect((await app.inject({method:'GET',url,headers})).statusCode).toBe(200);expect(ready.mock.calls[0]?.[3]).toBeUndefined();
  const stale=await app.inject({method:'GET',url,headers:{...headers,'if-match':'"studio-r1-'+ 'b'.repeat(64)+'"','x-exhibitos-publication-profile':'bounded-local-v1'}});expect(stale.statusCode).toBe(412);expect(ready).toHaveBeenCalledTimes(1);
  const missing=await app.inject({method:'GET',url,headers:{...headers,'x-exhibitos-publication-profile':'bounded-local-v1'}});expect(missing.statusCode).toBe(428);expect(ready).toHaveBeenCalledTimes(1);
 }finally{await app.close();}
});
it('returns an authenticated committed retry without adopting an unknown marker',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'native-publication-replay-')));roots.push(root);const store=join(root,'blobs');await mkdir(store,{mode:0o700});const blobs=new FileBlobStore(store),draft=newDraft(),match=etag(1,draft),requestId=randomUUID();
 const session={id:randomUUID(),tenantId:randomUUID(),userId:randomUUID(),role:'admin',expiresAt:'2099-01-01T00:00:00Z'} as Session,c={query:vi.fn(async()=>({rows:[]}))} as unknown as PoolClient,verify=vi.fn(async()=>{}),context={workspaceId:randomUUID(),tenantId:session.tenantId,principalId:session.userId,assertDatabase:verify} as unknown as NativeLocalExportContext;
 vi.spyOn(Auth.prototype,'request').mockImplementation(async(_token,_tenant,_csrf,_mutate,work)=>work(c,session));vi.spyOn(Publications.prototype,'existingRequest').mockResolvedValue({publicationId:randomUUID(),status:'published'} as never);const create=vi.spyOn((await import('./native-local-publication-stage.ts')).NativeLocalPublicationStage,'create');
 const app=buildApp({pool:{} as Pool,auth:{mode:'local',origin:'http://127.0.0.1:13200',bindHost:'127.0.0.1'},blobs,nativeExportWorkspace:context});
 try{const result=await app.inject({method:'POST',url:`/api/v1/tenants/${session.tenantId}/studio/exhibitions/${draft.exhibitionId}/publications`,headers:{host:'127.0.0.1:13200',origin:'http://127.0.0.1:13200','if-match':match,'x-exhibitos-publication-profile':'bounded-local-v1'},payload:{requestId}});expect(result.statusCode).toBe(201);expect(verify).toHaveBeenCalled();expect(create).not.toHaveBeenCalled();}finally{await app.close();}
});
it('rejects original publication without a native detail owner before source admission',async()=>{
 const root=await realpath(await mkdtemp(join(tmpdir(),'native-original-denied-')));roots.push(root);const store=join(root,'blobs');await mkdir(store,{mode:0o700});const blobs=new FileBlobStore(store),draft=newDraft(),tenantId=randomUUID(),prepare=vi.spyOn(Publications.prototype,'publish');
 const app=buildApp({pool:{} as Pool,auth:{mode:'local',origin:'http://127.0.0.1:13200',bindHost:'127.0.0.1'},blobs});
 try{const result=await app.inject({method:'POST',url:`/api/v1/tenants/${tenantId}/studio/exhibitions/${draft.exhibitionId}/publications`,headers:{host:'127.0.0.1:13200',origin:'http://127.0.0.1:13200','if-match':etag(1,draft),'x-exhibitos-publication-profile':'native-original-v1'},payload:{requestId:randomUUID()}});expect(result.statusCode).toBe(409);expect(prepare).not.toHaveBeenCalled();}finally{await app.close();}
});

it('releases the owned stage after rejected ordinary audio preparation', async () => {
 const root = await realpath(await mkdtemp(join(tmpdir(), 'native-publication-rejected-audio-')));
 roots.push(root);
 const storage = join(root, 'blobs');
 await mkdir(storage, {mode: 0o700});
 const blobs = new FileBlobStore(storage);
 const draft = newDraft();
 const audioId = randomUUID();
 draft.candidate.mediaAssets.push({
  id: audioId, path: `media/${audioId}/audio.wav`, mime: 'audio/wav', bytes: 32044, sha256: 'a'.repeat(64),
  rights: {holder: 'Synthetic', ownership: 'owner', licenseId: 'CC0-1.0', creditLine: 'Synthetic',
   permissions: {display: true, export: true, download: true, commercial: true}},
 });
 const match = etag(1, draft);
 const session = {id: randomUUID(), tenantId: randomUUID(), userId: randomUUID(), role: 'admin', expiresAt: '2099-01-01T00:00:00Z'} as Session;
 const query = vi.fn(async () => ({rows: []}));
 const c = {query} as unknown as PoolClient;
 const context = {workspaceId: randomUUID(), tenantId: session.tenantId, principalId: session.userId, assertDatabase: async () => {}} as NativeLocalExportContext;
 vi.spyOn(Auth.prototype, 'request').mockImplementation(async (_token, _tenant, _csrf, _mutate, work) => work(c, session));
 vi.spyOn(Studio.prototype, 'access').mockResolvedValue({revision: 1, metadata: draft} as never);
 const app = buildApp({pool: {} as Pool, auth: {mode: 'local', origin: 'http://127.0.0.1:13200', bindHost: '127.0.0.1'}, blobs, nativeExportWorkspace: context});
 const base = `/api/v1/tenants/${session.tenantId}/studio/exhibitions/${draft.exhibitionId}`;
 const headers = {host: '127.0.0.1:13200', origin: 'http://127.0.0.1:13200', 'if-match': match, 'x-exhibitos-publication-profile': 'bounded-local-v1'};
 try {
  const rejected = await app.inject({method: 'POST', url: base + '/publications', headers, payload: {requestId: randomUUID()}});
  expect(rejected.statusCode).toBe(422);
  expect(rejected.json()).toMatchObject({code: 'PUBLICATION_NOT_READY'});
  expect(query).toHaveBeenCalledWith(expect.stringContaining('SELECT * FROM studio_audio'), [session.tenantId, draft.exhibitionId, audioId]);
  expect(await readdir(root)).toEqual(['blobs']);
  expect(await readdir(storage)).toEqual([]);
  const readiness = await app.inject({method: 'GET', url: base + '/ready', headers});
  expect(readiness.statusCode).toBe(200);
  expect(readiness.json()).toMatchObject({status: 'BLOCKED', issues: [{code: 'FORBIDDEN', path: '/candidate/mediaAssets/0'}]});
 } finally {await app.close();}
});


it('admits the selected release budget only for the detail publication stage', async () => {
 const root = await realpath(await mkdtemp(join(tmpdir(), 'native-selected-release-stage-')));
 roots.push(root);
 const storage = join(root, 'blobs');
 await mkdir(storage, {mode: 0o700});
 const blobs = new FileBlobStore(storage);
 const draft = newDraft();
 const session = {id: randomUUID(), tenantId: randomUUID(), userId: randomUUID(), role: 'admin'} as Session;
 const c = {} as PoolClient;
 const context = {workspaceId: randomUUID(), tenantId: session.tenantId, principalId: session.userId,
  assertDatabase: async () => {}} as NativeLocalExportContext;
 const args = [c, session, context, blobs, 'publish', draft.exhibitionId, etag(1, draft), randomUUID()] as const;
 await expect(NativeLocalPublicationStage.create(...args, false, SELECTED_NATIVE_RELEASE)).rejects.toThrow('PUBLICATION_STAGE_BINDING');

 const ordinaryDetail = await NativeLocalPublicationStage.create(...args, true);
 try {
  expect(ordinaryDetail.budget).toBe(160 * 1024 * 1024);
  expect(() => ordinaryDetail.assertDetailMode(true, SELECTED_NATIVE_RELEASE)).toThrow('PUBLICATION_STAGE_BINDING');
 } finally {await ordinaryDetail.finish(false);}

 const selected = await NativeLocalPublicationStage.create(...args, true, SELECTED_NATIVE_RELEASE);
 try {
  expect(selected.budget).toBe(200 * 1024 * 1024);
  expect(() => selected.assertDetailMode(true)).toThrow('PUBLICATION_STAGE_BINDING');
 } finally {await selected.finish(false);}
});

it('rejects the selected release on ordinary publication profiles', async () => {
 const draft = newDraft(), publish = vi.spyOn(Publications.prototype, 'publish');
 const app = buildApp({pool: {} as Pool, auth: {mode: 'local', origin: 'http://127.0.0.1:13200', bindHost: '127.0.0.1'}});
 const url = `/api/v1/tenants/${randomUUID()}/studio/exhibitions/${draft.exhibitionId}/publications`;
 const headers = {host: '127.0.0.1:13200', origin: 'http://127.0.0.1:13200', 'if-match': etag(1, draft)};
 const payload = {requestId: randomUUID(), releaseSelection: SELECTED_NATIVE_RELEASE};
 try {
  expect((await app.inject({method: 'POST', url, headers, payload})).statusCode).toBe(400);
  expect((await app.inject({method: 'POST', url, headers: {...headers, 'x-exhibitos-publication-profile': 'bounded-local-v1'}, payload})).statusCode).toBe(400);
  expect(publish).not.toHaveBeenCalled();
 } finally {await app.close();}
});
