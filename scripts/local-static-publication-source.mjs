// SPDX-License-Identifier: AGPL-3.0-or-later
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {open,lstat,readdir} from 'node:fs/promises';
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
 return {entries,read,manifestBytes};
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
const reservedOrdinaryPath=path=>{
 const first=path.split('/',1)[0].toLowerCase();
 return first===shadowNamespace||first==='studio.html';
};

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
 const {entries,read,manifestBytes}=await verifyBase();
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
 baseStages.set(stage,{checkRoot,cancelled});
 return stage;
}

/** Read-only capabilities for the exact existing Worker stage object. */
export function ordinaryBaseShadowPlanSource(stage){
 const base=baseStages.get(stage);
 if(!base||base.cancelled())fail();
 const current=()=>!base.cancelled();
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
