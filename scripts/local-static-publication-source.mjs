// SPDX-License-Identifier: AGPL-3.0-or-later
import {createHash,randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {open,lstat,mkdir,readdir,rename,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const sha=/^[a-f0-9]{64}$/;
const safe=p=>typeof p==='string'&&p.length<=240&&/^(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(p)&&p.split('/').every(x=>x!=='.'&&x!=='..'&&!x.endsWith('.'));
const fail=()=>{throw Error('REFRESH_SOURCE_INVALID');};

const manifestLimit=2*1024*1024;
const fileLimit=25*1024*1024;
const entryLimit=20000;
const totalLimit=512*1024*1024;
const shadowNamespace='local-static-shadow';
const baseStages=new WeakMap();

// Each component is checked; the opened file itself may not be a symlink.
async function readRegular(root,path,limit,cancelled,checkRoot){
 if(cancelled())throw Error('REFRESH_CANCELLED');
 if(checkRoot)await checkRoot();
 if(!safe(path))fail();
 const parts=path.split('/');let dir=root;
 for(const part of parts.slice(0,-1)){dir=join(dir,part);const st=await lstat(dir);if(!st.isDirectory()||st.isSymbolicLink())fail();}
 const handle=await open(join(root,path),constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{const stat=await handle.stat();if(!stat.isFile()||stat.size>limit)fail();const bytes=Buffer.alloc(stat.size);let offset=0;while(offset<bytes.length){if(cancelled())throw Error('REFRESH_CANCELLED');const {bytesRead}=await handle.read(bytes,offset,Math.min(bytes.length-offset,1024*1024),offset);if(!bytesRead)fail();offset+=bytesRead;}const after=await handle.stat();if(after.size!==stat.size)fail();if(checkRoot)await checkRoot();return bytes;}finally{await handle.close();}
}

async function publicationManifest({sourceManifestSha256,indexSha256,publicationId,revisionSha256},readBytes,rejectPath){
 if(!sha.test(sourceManifestSha256)||!sha.test(indexSha256)||!sha.test(revisionSha256))fail();
 const manifestBytes=await readBytes('static-export-manifest.json',manifestLimit);if(digest(manifestBytes)!==sourceManifestSha256)fail();
 let manifest;try{manifest=JSON.parse(manifestBytes);}catch{fail();}
 if(manifest.format!=='exhibitos-static-publication-v1'||manifest.publicationId!==publicationId||manifest.revisionSha256!==revisionSha256||manifest.indexSha256!==indexSha256||!Array.isArray(manifest.files)||manifest.files.length>entryLimit)fail();
 let total=0;const entries=new Map();for(const entry of manifest.files){if(!safe(entry.path)||rejectPath?.(entry.path)||entry.path==='static-export-manifest.json'||entries.has(entry.path)||!Number.isSafeInteger(entry.bytes)||entry.bytes<0||entry.bytes>fileLimit||!sha.test(entry.sha256))fail();total+=entry.bytes;if(total>totalLimit)fail();entries.set(entry.path,entry);}
 if(entries.get('static-publication-index.json')?.sha256!==indexSha256)fail();
 const read=async path=>{
  const entry=entries.get(path);if(!entry)fail();
  const bytes=await readBytes(path,entry.bytes);
  if(bytes.length!==entry.bytes||digest(bytes)!==entry.sha256)fail();
  return bytes;
 };
 return {entries,read,manifest,manifestBytes,total};
}

async function verifyTree(root,pins,cancelled,checkRoot,rejectPath){
 const verified=await publicationManifest(pins,(path,limit)=>readRegular(root,path,limit,cancelled,checkRoot),rejectPath);
 const {entries,read}=verified;
 const pending=new Set(entries.keys());
 const directories=new Set([...entries.keys()].flatMap(path=>{const parts=path.split('/');return parts.slice(0,-1).map((_,i)=>parts.slice(0,i+1).join('/'));}));
 let visited=0;async function walk(dir,prefix='',depth=0){if(cancelled())throw Error('REFRESH_CANCELLED');if(checkRoot)await checkRoot();if(depth>32)fail();for(const item of await readdir(dir,{withFileTypes:true})){if(++visited>40000)fail();const path=prefix+item.name;if(item.isDirectory()){if(!directories.has(path))fail();await walk(join(dir,item.name),path+'/',depth+1);}else if(item.isFile()&&path==='static-export-manifest.json'){/* Checked separately above. */}else if(item.isFile()&&pending.delete(path)){/* Known manifest entry. */}else fail();}}
 await walk(root);if(pending.size)fail();
 for(const path of entries.keys())await read(path);
 return verified;
}

/** Verify the complete source export and expose only pinned public index/data. */
export async function localStaticPublicationSource(request,{cancelled=()=>false}={}){
 const root=resolve(request.sourceDir),st=await lstat(root);if(!st.isDirectory()||st.isSymbolicLink())fail();
 const {entries,read}=await verifyTree(root,request,cancelled);
 const origin='https://local-static-publication.invalid';
 const fetch=async input=>{const url=new URL(input);if(url.origin!==origin||url.search||url.hash||!/^\/(?:static-publication-index\.json|data\/[a-f0-9]{64}\.(?:json|bin))$/.test(url.pathname))fail();return new Response(await read(url.pathname.slice(1)));};
 return {origin,fetch,entries,read};
}

const uint64=value=>typeof value==='string'&&/^[1-9][0-9]{0,19}$/.test(value)&&BigInt(value)<=0xffffffffffffffffn;
const exactKeys=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&
 Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
// This stage must not already contain companions or a private editor entry.
// Check the first component after validating the path, including directories.
const firstComponent=path=>path.split('/',1)[0].toLowerCase();
const reservedShadowPath=path=>firstComponent(path)===shadowNamespace;
const reservedEditorPath=path=>firstComponent(path)==='studio.html';
const reservedOrdinaryPath=path=>reservedShadowPath(path)||reservedEditorPath(path);

/** Reusable admission for the exact Native-borrowed cwd before reads or writes. */
export function ordinaryStageRootGuard(rootIdentity,{cancelled=()=>false}={}){
 return pinnedOrdinaryRoot('.',rootIdentity,cancelled);
}

function pinnedOrdinaryRoot(root,rootIdentity,cancelled){
 if(!exactKeys(rootIdentity,['device','inode']))fail();
 const {device,inode}=rootIdentity;
 if(!uint64(device)||!uint64(inode))fail();
 return async()=>{
  if(cancelled())throw Error('REFRESH_CANCELLED');
  const stat=await lstat(root,{bigint:true});
  if(cancelled())throw Error('REFRESH_CANCELLED');
  if(!stat.isDirectory()||(stat.mode&0o777n)!==0o700n||stat.uid!==BigInt(process.geteuid())||
      BigInt.asUintN(64,stat.dev).toString()!==device||BigInt.asUintN(64,stat.ino).toString()!==inode)fail();
 };
}

/** Verify the complete base of a Native-owned ordinary export. The owner
 * starts a dedicated worker in the held stage directory and keeps all writers
 * stopped until these reads close. Use only relative paths inside that cwd.
 */
export async function verifiedOrdinaryBaseStage(request,{cancelled=()=>false}={}){
 if(!exactKeys(request,['rootIdentity','sourceManifestSha256','indexSha256','publicationId','revisionSha256']))fail();
 const {rootIdentity,sourceManifestSha256,indexSha256,publicationId,revisionSha256}=request;
 if(typeof publicationId!=='string'||!publicationId||
     ![sourceManifestSha256,indexSha256,revisionSha256].every(value=>typeof value==='string'&&sha.test(value)))fail();
 const checkRoot=ordinaryStageRootGuard(rootIdentity,{cancelled});
 const basePins={sourceManifestSha256,indexSha256,publicationId,revisionSha256};
 const verifyBase=()=>verifyTree('.',basePins,cancelled,checkRoot,reservedOrdinaryPath);
 const {entries,read,manifest,manifestBytes,total}=await verifyBase();
 const source=await ordinaryViewOnlySource(entries,read,basePins);
 await checkRoot();
 // Exact manifest equality also preserves the checked index/body join. This
 // stays in the same held cwd; the owner must keep it immutable until commit.
 const revalidate=async()=>{await verifyBase();};
 const readManifest=async()=>{
  const bytes=await readRegular('.','static-export-manifest.json',manifestLimit,cancelled,checkRoot);
  if(!bytes.equals(manifestBytes))fail();
  return bytes;
 };
 // The caller can enumerate but cannot mutate the manifest witnesses used by read.
 const stage=Object.freeze({
  bodySha256:source.bodySha256,
  source,
  manifestSha256:sourceManifestSha256,
  revalidate,
  readManifest,
  entries:new Map([...entries].map(([path,entry])=>[path,Object.freeze({...entry})])),
  read,
 });
 baseStages.set(stage,{manifest,manifestBytes,total,basePins,checkRoot,cancelled,claimed:false});
 return stage;
}

/** Read-only capabilities for the exact existing Worker stage object. */
export function ordinaryBaseShadowPlanSource(stage){
 const base=baseStages.get(stage);
 if(!base||base.claimed||base.cancelled())fail();
 const current=()=>!base.claimed&&!base.cancelled();
 return Object.freeze({source:stage.source,manifestSha256:stage.manifestSha256,current,
  checkRoot:base.checkRoot,read:stage.read,readManifest:stage.readManifest,revalidate:stage.revalidate});
}

async function ordinaryViewOnlySource(entries,read,{publicationId,revisionSha256,indexSha256}){
 if(!entries.has('index.html')||entries.get('static-publication-index.json').bytes>1024*1024)fail();
 let bodySha256;
 try{
  const index=JSON.parse(await read('static-publication-index.json'));
  const member=index.publication;
  if(![1,2,3,4].includes(index.version)||typeof member?.sha256!=='string'||!sha.test(member.sha256)||
      member.mime!=='application/json'||member.path!==`data/${member.sha256}.json`||member.bytes>1024*1024||
      member.bytes!==entries.get(member.path)?.bytes||member.sha256!==entries.get(member.path)?.sha256)fail();
  const {publication}=JSON.parse(await read(member.path));
  if(publication?.id!==publicationId||publication.revisionSha256!==revisionSha256||publication.status!=='published')fail();
  bodySha256=member.sha256;
 }catch(error){if(error.message==='REFRESH_CANCELLED')throw error;fail();}
 return Object.freeze({publicationId,revisionSha256,indexSha256,bodySha256});
}

const sameSource=(a,b)=>b&&a.publicationId===b.publicationId&&a.revisionSha256===b.revisionSha256&&
 a.indexSha256===b.indexSha256&&a.bodySha256===b.bodySha256;

function shadowResources(source,descriptor){
 const expected=new Map();
 if(!sameSource(source,descriptor?.source)||!Array.isArray(descriptor.variants))fail();
 for(const variant of descriptor.variants){
  if(!Array.isArray(variant?.projections))fail();
  for(const projection of variant.projections){
   const resource=projection?.resource;
   if(typeof resource?.sha256!=='string'||!sha.test(resource.sha256)||
      !Number.isSafeInteger(resource.bytes)||resource.bytes<=0||resource.bytes>fileLimit||
      (expected.has(resource.sha256)&&expected.get(resource.sha256)!==resource.bytes))fail();
   expected.set(resource.sha256,resource.bytes);
  }
 }
 return expected;
}

/** Consume the same-job producer release to plan only an ordinary final
 * manifest and its newly owned private members. The writer still owns stage
 * mutation, final verification, cancellation and exclusive commit.
 */
export function planOrdinaryStaticShadowCompanions(stage,preparation){
 const base=baseStages.get(stage);
 if(!base||preparation?.status!=='ready')fail();
 if(preparation.base?.manifestSha256!==stage.manifestSha256||!sameSource(stage.source,preparation.base.source)){
  preparation.retire();
  fail();
 }
 const release=preparation.take();
 if(release?.status==='absent')return {status:'absent'};
 if(release?.status!=='complete'||typeof release.canonicalBake!=='string'||
    !Array.isArray(release.resources)||!release.resources.length||
    // Keep one manifest file within the ordinary overall entry limit.
    base.manifest.files.length+release.resources.length+1>=entryLimit)fail();
 const descriptorSize=Buffer.byteLength(release.canonicalBake);
 if(!descriptorSize||descriptorSize>fileLimit)fail();
 let descriptor;try{descriptor=JSON.parse(release.canonicalBake);}catch{fail();}
 const expected=shadowResources(stage.source,descriptor);
 if(expected.size!==release.resources.length)fail();

 let total=base.total+descriptorSize;
 const resources=new Map();
 for(const {sha256,data} of release.resources){
  if(typeof sha256!=='string'||!sha.test(sha256)||resources.has(sha256)||
     !(data instanceof Uint8Array)||!data.byteLength||data.byteLength>fileLimit||
     expected.get(sha256)!==data.byteLength)fail();
  total+=data.byteLength;
  if(total>totalLimit||digest(data)!==sha256)fail();
  resources.set(sha256,data);
 }
 const descriptorBytes=Buffer.from(release.canonicalBake);
 const descriptorSha256=digest(descriptorBytes);
 const companions=[
  {path:`${shadowNamespace}/${descriptorSha256}.json`,bytes:descriptorSize,sha256:descriptorSha256,data:descriptorBytes},
  ...[...resources.keys()].sort().map(sha256=>{
   const data=resources.get(sha256);
   return {path:`${shadowNamespace}/${sha256}.bin`,bytes:data.byteLength,sha256,data};
  }),
 ];

 // The ordinary exporter emits compact JSON ending in its files array.
 // Extend only that array so every original manifest row keeps its exact bytes.
 const {manifest,manifestBytes}=base;
 if(!manifest.files.length||Object.keys(manifest).at(-1)!=='files'||
    !manifestBytes.equals(Buffer.from(JSON.stringify(manifest))))fail();
 const rows=companions.map(({path,bytes,sha256})=>({path,bytes,sha256}));
 const suffix=Buffer.from(','+JSON.stringify(rows).slice(1)+'}');
 const manifestSize=manifestBytes.length-2+suffix.length;
 if(manifestSize>manifestLimit||total+manifestSize>totalLimit)fail();
 const finalManifest=Buffer.concat([manifestBytes.subarray(0,-2),suffix],manifestSize);
 return {status:'complete',baseManifestSha256:stage.manifestSha256,
  companions,manifest:finalManifest,manifestSha256:digest(finalManifest)};
}

/** Finalize only the borrowed, unpublished ordinary stage. Once writing
 * begins, an error invalidates the whole stage; the Native owner discards it.
 */
export async function finalizeOrdinaryStaticShadowStage(stage,preparation,current){
 const base=baseStages.get(stage);
 if(!base||base.claimed||typeof current!=='function')fail();
 base.claimed=true;
 const cancelled=()=>base.cancelled()||!current();
 const check=async()=>{
  if(cancelled())throw Error('REFRESH_CANCELLED');
  await base.checkRoot();
  if(cancelled())throw Error('REFRESH_CANCELLED');
 };
 try{
  await check();
  await stage.revalidate();
  await check();
  const plan=planOrdinaryStaticShadowCompanions(stage,preparation);
  const original={
   baseManifestSha256:stage.manifestSha256,manifestSha256:stage.manifestSha256,
   files:base.manifest.files.length+1,bytes:base.total+base.manifestBytes.length,
  };
  if(plan.status==='absent')return {status:'absent',...original};

  await mkdir(shadowNamespace,{mode:0o700});
  for(const entry of plan.companions){
   await check();
   await writeFile(entry.path,entry.data,{flag:'wx',mode:0o600});
  }
  // Keep the old manifest intact until the complete companion set is staged.
  // The Native owner holds the only writer and discards this unpublished tree
  // on any cancellation or error, including a failed final closure check.
  const temporary=`${shadowNamespace}/manifest-${randomUUID()}.tmp`;
  await check();
  await writeFile(temporary,plan.manifest,{flag:'wx',mode:0o600});
  await check();
  await rename(temporary,'static-export-manifest.json');
  const final=await verifyTree('.',{...base.basePins,sourceManifestSha256:plan.manifestSha256},cancelled,check);
  if(!final.manifestBytes.equals(plan.manifest))fail();
  await check();
  return {
   status:'complete',baseManifestSha256:stage.manifestSha256,manifestSha256:plan.manifestSha256,
   files:final.entries.size+1,bytes:final.total+final.manifestBytes.length,
  };
 }finally{
  preparation?.retire?.();
 }
}

/** Verify a completed local view-only output from an authenticated Native job.
 * The caller owns current job/receipt authority. This only checks its bytes
 * and does not make the private companion namespace accessible to generic reads.
 */
export function verifiedPrivateStaticShadowPublicationSource(request,{cancelled=()=>false}={}){
 return verifiedShadowOutput(request,cancelled,false);
}

/** A missing descriptor is valid only when the caller already verified
 * explicit retired absence for the exact completed job.
 */
export function verifiedPrivateStaticShadowAbsenceSource(request,{cancelled=()=>false}={}){
 return verifiedShadowOutput(request,cancelled,true);
}

async function verifiedShadowOutput(request,cancelled,absent){
 if(!exactKeys(request,['sourceDir','rootIdentity','sourceManifestSha256','indexSha256','publicationId','revisionSha256']))fail();
 const {sourceDir,rootIdentity,sourceManifestSha256,indexSha256,publicationId,revisionSha256}=request;
 if(typeof sourceDir!=='string'||resolve(sourceDir)!==sourceDir||typeof publicationId!=='string'||!publicationId||
    ![sourceManifestSha256,indexSha256,revisionSha256].every(value=>typeof value==='string'&&sha.test(value)))fail();
 const checkRoot=pinnedOrdinaryRoot(sourceDir,rootIdentity,cancelled);
 const pins={sourceManifestSha256,indexSha256,publicationId,revisionSha256};
 const verified=await verifyTree(sourceDir,pins,cancelled,checkRoot,absent?reservedOrdinaryPath:reservedEditorPath);
 const readManifest=async()=>{
  const bytes=await readRegular(sourceDir,'static-export-manifest.json',manifestLimit,cancelled,checkRoot);
  if(!bytes.equals(verified.manifestBytes))fail();
  return bytes;
 };
 const result=absent?await privateShadowAbsence(verified,pins,readManifest):await privateShadowPublication(verified,pins,readManifest);
 await checkRoot();
 return result;
}

async function privateShadowPublication(verified,pins,readManifest){
 const {sourceManifestSha256}=pins;
 if(verified.entries.size+1>entryLimit||verified.total+verified.manifestBytes.length>totalLimit)fail();
 const source=await ordinaryViewOnlySource(verified.entries,verified.read,pins);
 const paths=[...verified.entries.keys()];
 const first=paths.findIndex(reservedShadowPath);
 if(first<1)fail();
 const memberPaths=paths.slice(first);
 const [descriptorPath]=memberPaths;
 const descriptorEntry=verified.entries.get(descriptorPath);
 if(descriptorPath!==`${shadowNamespace}/${descriptorEntry.sha256}.json`)fail();
 let descriptor;try{descriptor=JSON.parse(await verified.read(descriptorPath));}
 catch(error){if(error.message==='REFRESH_CANCELLED')throw error;fail();}
 const keys=['version','source','inventorySha256','projectionPolicySha256','variants'];
 const unmarked=exactKeys(descriptor,keys);
 const marked=exactKeys(descriptor,[...keys,'projectionMath'])&&descriptor.projectionMath==='binary64-v1';
 if((!unmarked&&!marked)||
    !exactKeys(descriptor.source,['publicationId','revisionSha256','indexSha256','bodySha256'])||
    descriptor.version!==1||![descriptor.inventorySha256,descriptor.projectionPolicySha256].every(value=>typeof value==='string'&&sha.test(value))||
    !Array.isArray(descriptor.variants)||descriptor.variants.length!==2||
    descriptor.variants[0]?.quality!=='compact'||descriptor.variants[1]?.quality!=='detailed')fail();
 const expected=shadowResources(source,descriptor);
 const sorted=[...expected.keys()].sort();
 if(!sorted.length||memberPaths.length!==sorted.length+1||sorted.some((sha256,i)=>{
  const path=`${shadowNamespace}/${sha256}.bin`,entry=verified.entries.get(path);
  return memberPaths[i+1]!==path||entry?.sha256!==sha256||entry.bytes!==expected.get(sha256);
 }))fail();

 const ordinary=new Set(paths.slice(0,first)),companions=new Set(memberPaths);
 const read=path=>{if(!ordinary.has(path))return Promise.reject(Error('REFRESH_SOURCE_INVALID'));return verified.read(path);};
 const readMember=path=>{if(!companions.has(path))return Promise.reject(Error('REFRESH_SOURCE_INVALID'));return verified.read(path);};
 return {
  entries:new Map([...ordinary].map(path=>[path,Object.freeze({...verified.entries.get(path)})])),read,
  shadow:Object.freeze({manifestSha256:sourceManifestSha256,source,memberPaths:Object.freeze(memberPaths),readManifest,readMember}),
 };
}

async function privateShadowAbsence({entries,read,manifestBytes,total},pins,readManifest){
 if(entries.size+1>entryLimit||total+manifestBytes.length>totalLimit)fail();
 const source=await ordinaryViewOnlySource(entries,read,pins);
 return {
  entries:new Map([...entries].map(([path,entry])=>[path,Object.freeze({...entry})])),read,
  shadow:Object.freeze({manifestSha256:pins.sourceManifestSha256,source,readManifest}),
 };
}

// The retained private-editor export is recognized only by its complete known
// catalogue set and studio entry. Partial or unknown sets remain unqualified.
export const EDITOR_CATALOGUE_PATHS=Object.freeze([
 'furnish-catalog/backless-oak-bench/1/model.glb',
 'furnish-catalog/backless-oak-bench/1/LICENSE-NOTICE.txt',
 'material-catalogue-thumbnails/fine-gallery-concrete/1/preview-82b907f0df15.png',
 'material-catalogue-thumbnails/quiet-oak-herringbone/1/preview-4423a1fc11dc.png',
]);
export function retainedPrivateEditor(entries){
 const present=EDITOR_CATALOGUE_PATHS.filter(path=>entries.has(path)).length;
 if(present!==0&&(present!==EDITOR_CATALOGUE_PATHS.length||!entries.has('studio.html')))throw Error('REFRESH_CONTENT_UNCLASSIFIED');
 return present===EDITOR_CATALOGUE_PATHS.length;
}

/** Reject unclassified content and any logical publication byte drift. */
export function assertSamePublicationContent(entries,generated){
 const content=p=>EDITOR_CATALOGUE_PATHS.includes(p)||p==='static-publication-index.json'||p.startsWith('data/')||p.startsWith('floor-textures/')||p==='floor-texture-notices.txt'||p.startsWith('surface-material-textures/')||p.startsWith('surface-material-notices/');
 const shell=p=>/^assets\/[A-Za-z0-9_.-]+$/.test(p)||/^basis\/[A-Za-z0-9_.-]+$/.test(p)||['index.html','studio.html','THIRD_PARTY_NOTICES.txt','viewer-favicon.svg','voice-pcm-worklet.js'].includes(p);
 if(!Array.isArray(generated)||[...entries.keys(),...generated.map(x=>x.path)].some(path=>!content(path)&&!shell(path)))throw Error('REFRESH_CONTENT_UNCLASSIFIED');
 const actual=new Map(generated.filter(x=>content(x.path)).map(x=>[x.path,x]));
 const expected=[...entries].filter(([path])=>content(path));
 if(actual.size!==expected.length||generated.filter(x=>content(x.path)).length!==actual.size||expected.some(([path,old])=>{const item=actual.get(path);return !item||item.bytes!==old.bytes||item.sha256!==old.sha256;}))throw Error('REFRESH_CONTENT_CHANGED');
}
