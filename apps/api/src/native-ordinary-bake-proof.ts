// SPDX-License-Identifier: AGPL-3.0-or-later
import {createHmac,timingSafeEqual} from 'node:crypto';

export const ordinaryBakeUuid=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
export const ordinaryBakeSha=/^[a-f0-9]{64}$/;
const domain='ExhibitOS/native-ordinary-bake/request/v1\0';

export interface OrdinaryBakeScope {
 workspaceId:string;
 tenantId:string;
 principalId:string;
 runtimeGeneration:string;
 runtimeManifestSha256:string;
}

export interface OrdinaryBakeJob {
 exhibitionId:string;
 jobId:string;
 requestId:string;
 publicationId:string;
 revisionSha256:string;
 ifMatch:string;
 savedDraftId:string;
 savedRevision:number;
 savedEditVersion:number;
 expiresAtMs:number;
}

export interface OrdinaryBakeSettlement {
 reservationId:string;
 indexSha256:string;
 bodySha256:string;
 manifestSha256:string;
 settlement:'complete'|'absent';
}

/** Fixed-order ASCII values encoded as one UTF-8 JSON array after the domain.
 * This correlates requests to a Native-held secret. The caller must separately
 * verify session, liveness, current saved head, and the staged filesystem. */
export function matchesOrdinaryBakeProof(secret:Uint8Array,scope:OrdinaryBakeScope,job:OrdinaryBakeJob,proof:string,final?:OrdinaryBakeSettlement):boolean{
 if(secret.byteLength!==32||!ordinaryBakeSha.test(proof))return false;
 const values=[final?'settle':'prepare',scope.workspaceId,scope.tenantId,scope.principalId,
  scope.runtimeGeneration,scope.runtimeManifestSha256,job.exhibitionId,job.jobId,job.requestId,
  job.publicationId,job.revisionSha256,job.ifMatch,job.savedDraftId,job.savedRevision,job.savedEditVersion,job.expiresAtMs];
 if(final)values.push(final.reservationId,final.indexSha256,final.bodySha256,final.manifestSha256,final.settlement);
 const expected=createHmac('sha256',secret).update(domain).update(JSON.stringify(values)).digest();
 return timingSafeEqual(expected,Buffer.from(proof,'hex'));
}
