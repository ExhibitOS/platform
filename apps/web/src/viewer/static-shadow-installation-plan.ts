// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {Exhibition} from '@exhibitos/spec';
import {
  furnishingsFor, validateStudioInstallation, WORKSPACE_FURNISHING_NAMESPACE,
  type StaticShadowSource, type WorkspaceFurnishings,
} from '@exhibitos/studio-contract';
import {installDecor} from '../installation-renderer';
import {staticShadowMountedRoleIdentity} from './static-shadow-mounted-role-identity';
import {planDetachedStaticShadowDraws, staticShadowDetachedRooms,
  type DetachedShadowRole, type ShadowDrawPlanOwner} from './static-shadow-expected-draws';

/** Reconstruct independently authored installation triangles with the ordinary
 * batching and normal compiler, on detached room groups. */
export async function planStaticShadowInstallation(
  three:typeof Three, document:Exhibition, source:StaticShadowSource, owner:ShadowDrawPlanOwner,
){
  if(!owner.current()||!validateStudioInstallation(document).valid||
     furnishingsFor(document)?.bindings.some(binding=>binding.hostKind==='pedestal'))return;
  const workspace=document.extensions?.[WORKSPACE_FURNISHING_NAMESPACE] as unknown as WorkspaceFurnishings|undefined;
  if(workspace?.frameAttachments?.length)return;

  const detached=staticShadowDetachedRooms(three,document);
  if(!detached)return;
  const installed=installDecor(three,document,detached.rooms);
  try{
    if(installed.issues.length)return;
    const roles:DetachedShadowRole[]=[];
    for(const [id,parent] of installed.groups){
      const frame=installed.frameMeshes(id)??[], pedestal=installed.pedestals.get(id)??[];
      if(!owner.current()||parent.children.length!==frame.length+pedestal.length)return;
      for(const [component,meshes] of [['frame',frame],['pedestal',pedestal]] as const){
        if(!meshes.length)continue;
        const key='placement/'+id+'/'+component, branch='installation-'+component;
        const provenance=staticShadowMountedRoleIdentity(document,source,{key,branch});
        const roots:Three.Mesh[]=[];
        if(!provenance)return;
        for(const mesh of meshes){
          if(!(mesh instanceof three.Mesh)||mesh.parent!==parent)return;
          roots.push(mesh);
        }
        roles.push({key,branch,roots,provenance});
      }
    }
    if(!roles.length)return {roles:[],expected:[],receiverNormals:[],boundsDraws:[]};
    return await planDetachedStaticShadowDraws(three,roles,owner);
  }finally{installed.dispose();}
}
