// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {Exhibition} from '@exhibitos/spec';
import {
  floorFor, freezeCanonical, surfacePanels, validateArchitecture, validateStudioFloors, wallFinishesFor,
  type StaticShadowRole, type StaticShadowSource,
} from '@exhibitos/studio-contract';
import {staticShadowGeometrySha256} from './static-shadow-canonical-draws';
import {observeMountedShadowDraws} from './static-shadow-mounted-draws';

type ArchitectureRole = Readonly<{
  key:string;
  branch:'surface-panels'|'implicit-floor';
  roots:readonly Three.Mesh[];
}>;
type Drawn = Extract<StaticShadowRole,{outcome:'drawn'}>;

/** CPU expectation for the ordinary plane-based architectural partition.
 * The owner provides its independently verified body and source pins. The
 * detached scene is built from the same authored spans as GeometryPreview,
 * without borrowing any visible or depth-pass objects. `undefined` leaves
 * the architecture unqualified and cannot release a partial bake.
 */
export async function planStaticShadowArchitecture(
  three:typeof Three, document:Exhibition, source:StaticShadowSource,
  owner:{current:()=>boolean;maxDrawScalars:number;maxDigestBytes:number},
) {
  const {current,maxDrawScalars,maxDigestBytes}=owner;
  if(!current()||!document.surfaces.length||
    !Number.isSafeInteger(maxDrawScalars)||maxDrawScalars<1||
    !Number.isSafeInteger(maxDigestBytes)||maxDigestBytes<1||
    !validateArchitecture(document).valid||!validateStudioFloors(document).valid) return;
  // Styled walls can include exact instanced geometry. The current opaque
  // mounted witness cannot attest that branch.
  if(wallFinishesFor(document).length) return;

  const panels=document.surfaces.map(surface=>surfacePanels(surface,document.openings));
  const implicit=document.rooms.filter(room=>floorFor(document,{roomId:room.id}));
  const count=panels.reduce((sum,items)=>sum+items.length,implicit.length);
  // The supported PlaneGeometry uses 12 position scalars, 6 indices and one
  // draw-group allowance in the current canonical stream reader.
  if(count>8192||19*count>maxDrawScalars||panels.some(items=>!items.length)) return;

  const model=new three.Group(), rooms=new Map<string,Three.Group>();
  const material=new three.MeshStandardMaterial({side:three.DoubleSide});
  const geometries:Three.BufferGeometry[]=[];
  const roles:ArchitectureRole[]=[];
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
      roles.push({key:`room/${key}/implicit-floor`,branch:'implicit-floor',roots:[mesh]});
    }
    for(const [index,surface] of document.surfaces.entries()){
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
      roles.push({key:`surface/${surface.id.toLowerCase()}`,branch:'surface-panels',roots});
    }
    const witnesses=new Map<string,{sha256:string;roots:readonly Three.Mesh[]}>();
    for(const {key,branch,roots} of roles){
      if(!current()||witnesses.has(key))return;
      const identity=new TextEncoder().encode(freezeCanonical(['ordinary-static-shadow-architecture',source,key,branch]));
      const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',identity));
      witnesses.set(key,{sha256:[...hash].map(byte=>byte.toString(16).padStart(2,'0')).join(''),roots});
    }
    if(!current())return;
    const streams=observeMountedShadowDraws(three,{read:()=>roles},
      {localClippingEnabled:false,clippingPlanes:[]},key=>witnesses.get(key),maxDrawScalars);
    if(!streams)return;
    const expected:Drawn[]=[];
    let remaining=maxDigestBytes;
    const charge=(bytes:number)=>{
      if(bytes>remaining)return false;
      remaining-=bytes;
      return true;
    };
    for(const role of streams){
      if(!current()||role.outcome!=='observed')return;
      const draws:Drawn['draws'][number][]=[];
      for(const draw of role.draws){
        const geometrySha256=await staticShadowGeometrySha256(draw,charge);
        if(!current()||!geometrySha256)return;
        draws.push({key:draw.key,geometrySha256,
          worldFromLocal:draw.worldFromLocal as Drawn['draws'][number]['worldFromLocal'],
          material:draw.material,casts:true,receives:true});
      }
      expected.push({key:role.key,outcome:'drawn',provenanceSha256:role.provenanceSha256,draws});
    }
    if(current())return {roles:roles.map(({key,branch})=>({key,branch})),expected};
  }finally{
    for(const geometry of geometries)geometry.dispose();
    material.dispose();
  }
}
