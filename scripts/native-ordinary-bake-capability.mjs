// SPDX-License-Identifier: AGPL-3.0-or-later
import {createHash} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,open} from 'node:fs/promises';

export const ordinaryBakeMarker='scripts/native-ordinary-bake-capability-v1.json';
export const ordinaryBakeMarkerBody='{"format":"exhibitos-native-ordinary-bake-v1"}\n';
export const ordinaryBakeWorkerFiles=Object.freeze([
 'native-ordinary-bake-capability.mjs',
 'native-ordinary-bake-export-runner.mjs',
 'native-ordinary-bake-pipe.mjs',
 'native-ordinary-shadow-capture.mjs',
 'native-ordinary-shadow-observer.mjs',
]);
export const ordinaryBakeRolePaths=Object.freeze([
 ordinaryBakeMarker,
 ...ordinaryBakeWorkerFiles.map(name=>`scripts/${name}`),
 'scripts/native-static-export.mjs',
 'scripts/export-static-publication.mjs',
 'scripts/local-static-publication-source.mjs',
 'scripts/native-stock-primary-shadow-plan.mjs',
 'apps/web/dist-private-static-shadow/renderer.js',
 'apps/api/dist/native-ordinary-bake-http.js',
 'apps/api/dist/native-ordinary-bake-proof.js',
 'apps/api/dist/native-ordinary-bake-transaction.js',
]);
const markerSha256=createHash('sha256').update(ordinaryBakeMarkerBody).digest('hex');

/** A matching marker makes this Runtime eligible. The original owner and its
 * current writer lease still supply all Native authority. */
export async function assertNativeOrdinaryBakeCapability(payload){
 const invalid=()=>Error('NATIVE_ORDINARY_BAKE_CONFIGURATION');
 if(!ordinaryBakeRolePaths.every(path=>payload.hasRegular(`platform/${path}`))||
    !payload.hasExact(`platform/${ordinaryBakeMarker}`,markerSha256,Buffer.byteLength(ordinaryBakeMarkerBody)))throw invalid();
 const path=new URL('./native-ordinary-bake-capability-v1.json',import.meta.url);
 const held=await open(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
 try{
  const before=await held.stat({bigint:true});
  if(!before.isFile()||before.nlink!==1n||before.size!==BigInt(Buffer.byteLength(ordinaryBakeMarkerBody)))throw invalid();
  const bytes=Buffer.alloc(Number(before.size));
  const {bytesRead}=await held.read(bytes,0,bytes.length,0);
  const [after,named]=await Promise.all([held.stat({bigint:true}),lstat(path,{bigint:true})]);
  const same=other=>other.isFile()&&['dev','ino','size','mode','uid','nlink','mtimeNs','ctimeNs'].every(key=>other[key]===before[key]);
  if(bytesRead!==bytes.length||bytes.toString('utf8')!==ordinaryBakeMarkerBody||!same(after)||!same(named))throw invalid();
 }finally{await held.close();}
 await payload.verify();
}
