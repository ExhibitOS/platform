// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {matchesOrdinaryBakeProof} from '../apps/api/src/native-ordinary-bake-proof.ts';

const id=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`;
const secret=Uint8Array.from({length:32},(_,n)=>n);
const scope={workspaceId:id(1),tenantId:id(2),principalId:id(3),runtimeGeneration:id(4),runtimeManifestSha256:'a'.repeat(64)};
const job={exhibitionId:id(5),jobId:id(6),requestId:id(7),publicationId:id(8),revisionSha256:'b'.repeat(64),
 ifMatch:`"studio-r9-${'c'.repeat(64)}"`,savedDraftId:id(9),savedRevision:9,savedEditVersion:13,expiresAtMs:1800000000000};
const final={reservationId:id(10),indexSha256:'d'.repeat(64),bodySha256:'e'.repeat(64),manifestSha256:'1'.repeat(64),settlement:'absent'};
const prepareProof='27be1321851581be5357cbf0675e697db2ea6cf358c659fa33701b4a8d1e7e80';
const settleProof='d0c4cea38c8a0c0dc3772739554078b11e6ab271079de427d59dc37e0abff855';

test('ordinary Native bake v1 accepts the independent prepare and settle vectors',()=>{
 assert(matchesOrdinaryBakeProof(secret,scope,job,prepareProof));
 assert(matchesOrdinaryBakeProof(secret,scope,job,settleProof,final));
 assert(!matchesOrdinaryBakeProof(secret,scope,job,settleProof));
 assert(!matchesOrdinaryBakeProof(secret,scope,job,prepareProof,final));
});

test('every job, runtime, and settlement field is covered by the proof',()=>{
 for(const [name,value] of Object.entries(scope))assert(!matchesOrdinaryBakeProof(secret,{...scope,[name]:value+'0'},job,prepareProof),name);
 for(const [name,value] of Object.entries(job))assert(!matchesOrdinaryBakeProof(secret,scope,{...job,[name]:typeof value==='number'?value+1:value+'0'},prepareProof),name);
 for(const [name,value] of Object.entries(final))assert(!matchesOrdinaryBakeProof(secret,scope,job,settleProof,{...final,[name]:value+'0'}),name);
 assert(!matchesOrdinaryBakeProof(secret.subarray(1),scope,job,prepareProof));
 assert(!matchesOrdinaryBakeProof(secret,scope,job,prepareProof.toUpperCase()));
});
