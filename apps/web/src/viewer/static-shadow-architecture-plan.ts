// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {Exhibition} from '@exhibitos/spec';
import {
  floorFor, surfacePanels, validateArchitecture, validateStudioFloors, wallFinishesFor, type StaticShadowSource,
} from '@exhibitos/studio-contract';
import {planDetachedStaticShadowDraws,type DetachedShadowRole,type ShadowDrawPlanOwner} from './static-shadow-expected-draws';

/** CPU expectation for the ordinary plane-based architectural partition.
 * The owner provides its independently verified body and source pins. The
 * detached scene is built from the same authored spans as GeometryPreview,
 * without borrowing any visible or depth-pass objects. `undefined` leaves
 * the architecture unqualified and cannot release a partial bake.
 */
export async function planStaticShadowArchitecture(
  three:typeof Three, document:Exhibition, source:StaticShadowSource,
  owner:ShadowDrawPlanOwner, fittedWalls:readonly string[] = [],
) {
  const {current,maxDrawScalars,maxDigestBytes}=owner;
  if(!current()||!document.surfaces.length||
    !Number.isSafeInteger(maxDrawScalars)||maxDrawScalars<1||
    !Number.isSafeInteger(maxDigestBytes)||maxDigestBytes<1||
    !validateArchitecture(document).valid||!validateStudioFloors(document).valid) return;
  // Styled walls must be supplied by the verified fitted-opening planner.
  const omitted=new Set(fittedWalls);
  const styled=wallFinishesFor(document);
  if(omitted.size!==styled.length||styled.some(wall=>!omitted.has(wall.surfaceId.toLowerCase())))return;
  const surfaces=document.surfaces.filter(surface=>!omitted.has(surface.id.toLowerCase()));
  const panels=surfaces.map(surface=>surfacePanels(surface,document.openings));
  const implicit=document.rooms.filter(room=>floorFor(document,{roomId:room.id}));
  const count=panels.reduce((sum,items)=>sum+items.length,implicit.length);
  // The supported PlaneGeometry uses 12 position scalars, 6 indices and one
  // draw-group allowance in the current canonical stream reader.
  if(count>8192||19*count>maxDrawScalars||panels.some(items=>!items.length)) return;

  const model=new three.Group(), rooms=new Map<string,Three.Group>();
  const material=new three.MeshStandardMaterial({side:three.DoubleSide});
  const geometries:Three.BufferGeometry[]=[];
  const roles:DetachedShadowRole[]=[];
  const role=(key:string,branch:string,roots:readonly Three.Mesh[])=>({key,branch,roots,
    provenance:['ordinary-static-shadow-architecture',source,key,branch]});
  const pose=(node:Three.Object3D, transform:Exhibition['rooms'][number]['transform'])=>{
    node.position.fromArray(transform.position);
    node.quaternion.fromArray(transform.rotation);
    node.scale.fromArray(transform.scale);
  };
  const plane=(width:number,height:number)=>{
    const geometry=new three.PlaneGeometry(width,height);
    geometries.push(geometry);
    return new three.Mesh(geometry,material);
  };
  try {
    for(const room of document.rooms){
      const key=room.id.toLowerCase();
      if(rooms.has(key))return;
      const group=new three.Group();
      pose(group,room.transform);
      model.add(group);
      rooms.set(key,group);
    }
    for(const room of implicit){
      const key=room.id.toLowerCase(), mesh=plane(room.dimensions.width,room.dimensions.depth);
      mesh.rotation.x=-Math.PI/2;
      rooms.get(key)!.add(mesh);
      roles.push(role(`room/${key}/implicit-floor`,'implicit-floor',[mesh]));
    }
    for(const [index,surface] of surfaces.entries()){
      const room=rooms.get(surface.roomId.toLowerCase());
      if(!room)return;
      const group=new three.Group();
      pose(group,surface.transform);
      room.add(group);
      const roots=panels[index]!.map(panel=>{
        const mesh=plane(panel.width,panel.height);
        mesh.position.set(panel.x,panel.y,0);
        group.add(mesh);
        return mesh;
      });
      roles.push(role(`surface/${surface.id.toLowerCase()}`,'surface-panels',roots));
    }
    if(!roles.length&&fittedWalls.length)return {roles:[],expected:[],boundsDraws:[],receiverNormals:[]};
    return await planDetachedStaticShadowDraws(three,roles,owner);
  }finally{
    for(const geometry of geometries)geometry.dispose();
    material.dispose();
  }
}
