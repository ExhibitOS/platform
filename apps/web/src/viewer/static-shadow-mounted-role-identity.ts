// SPDX-License-Identifier: AGPL-3.0-or-later
import type {Exhibition} from '@exhibitos/spec';
import {
  installationFor, validateStudioInstallation, validateWorkspaceFurnishings, WORKSPACE_FURNISHING_NAMESPACE,
  type StaticShadowSource, type WorkspaceFurnishings,
} from '@exhibitos/studio-contract';

/** Resolve the source side of the witness from the verified ordinary body.
 * The mounted role reader still has to prove the current roots independently. */
export function staticShadowMountedRoleIdentity(document:Exhibition, source:StaticShadowSource,
  role:Readonly<{key:string;branch:string}>) {
  const {key,branch}=role;
  const [family,id,component,...tail]=key.split('/');
  if(!id||id!==id.toLowerCase()||tail.length)return;
  if(family==='placement'&&(
    component==='frame'&&branch==='installation-frame'||component==='pedestal'&&branch==='installation-pedestal'
  )){
    const placements=document.placements.filter(row=>row.id.toLowerCase()===id);
    if(placements.length!==1||!validateStudioInstallation(document).valid)return;
    const authored=installationFor(document,placements[0]!.id)?.[component];
    if(authored&&authored.kind!=='none')return ['ordinary-static-shadow-installation',source,key,branch] as const;
  }
  if(family!=='workspace-furnishing'||component!==undefined||branch!=='workspace-placement')return;
  const extension=document.extensions?.[WORKSPACE_FURNISHING_NAMESPACE] as unknown as WorkspaceFurnishings|undefined;
  if(!extension||!validateWorkspaceFurnishings(document).valid)return;
  const placements=extension.placements.filter(row=>row.id.toLowerCase()===id);
  if(placements.length!==1)return;
  const placement=placements[0]!;
  const matches=extension.furnishings.filter(row=>row.id===placement.furnishingId&&row.version===placement.furnishingVersion);
  if(matches.length!==1)return;
  const {id:furnishingId,version,model}=matches[0]!;
  return ['ordinary-static-shadow-workspace',source,key,branch,furnishingId,version,model.mime,model.bytes,model.sha256] as const;
}
