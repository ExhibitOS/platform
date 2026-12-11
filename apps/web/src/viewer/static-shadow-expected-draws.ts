// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {Exhibition} from '@exhibitos/spec';
import {freezeCanonical,type StaticShadowRole} from '@exhibitos/studio-contract';
import {staticShadowGeometrySha256} from './static-shadow-canonical-draws';
import {bindStaticShadowReceiverNormals} from './static-shadow-receiver-normals';
import {observeMountedShadowDraws} from './static-shadow-mounted-draws';

export type DetachedShadowRole = Readonly<{
  key:string;branch:string;roots:readonly Three.Mesh[];provenance:readonly unknown[];
}>;
export type ShadowDrawPlanOwner = Readonly<{
  current:()=>boolean;maxDrawScalars:number;maxDigestBytes:number;
}>;
type StaticDrawn = Extract<StaticShadowRole,{outcome:'drawn'}>;
type Draw = StaticDrawn['draws'][number];
type OpaqueDraw = Omit<Draw,'material'> & {material:Extract<Draw['material'],{mode:'opaque'}>};
type Drawn = Omit<StaticDrawn,'draws'> & {draws:readonly OpaqueDraw[]};

export function staticShadowDetachedRooms(three:typeof Three, document:Exhibition){
  const model=new three.Group(), rooms=new Map<string,Three.Group>();
  for(const {id,transform} of document.rooms){
    const key=id.toLowerCase();
    if(rooms.has(key))return;
    const room=new three.Group();
    room.position.fromArray(transform.position);
    room.quaternion.fromArray(transform.rotation);
    room.scale.fromArray(transform.scale);
    rooms.set(key,room);
    model.add(room);
  }
  return {model,rooms};
}

/** Use the ordinary draw-stream rules on independently rebuilt CPU meshes. */
export async function planDetachedStaticShadowDraws(
  three:typeof Three, roles:readonly DetachedShadowRole[], owner:ShadowDrawPlanOwner,
  fitted?:'ordered-stock-instances',
){
  const {current,maxDrawScalars,maxDigestBytes}=owner;
  if(!current()||!roles.length||
    !Number.isSafeInteger(maxDrawScalars)||maxDrawScalars<1||
    !Number.isSafeInteger(maxDigestBytes)||maxDigestBytes<1)return;
  const witnesses=new Map<string,{sha256:string;roots:readonly Three.Mesh[]}>();
  const encoder=new TextEncoder();
  for(const {key,roots,provenance} of roles){
    if(!current()||witnesses.has(key))return;
    const hash=new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(freezeCanonical(provenance))));
    witnesses.set(key,{sha256:[...hash].map(byte=>byte.toString(16).padStart(2,'0')).join(''),roots});
  }
  if(!current())return;
  const streams=observeMountedShadowDraws(three,{read:()=>roles},
    {localClippingEnabled:false,clippingPlanes:[]},key=>witnesses.get(key),maxDrawScalars,undefined,undefined,fitted);
  if(!streams)return;
  const expected:Drawn[]=[];
  let remaining=maxDigestBytes;
  const charge=(bytes:number)=>{
    if(bytes>remaining)return false;
    remaining-=bytes;
    return true;
  };
  const receiverNormals: {key:string;normalSha256:string}[]=[];
  for(const [roleIndex,role] of streams.entries()){
    if(!current()||role.outcome!=='observed')return;
    const roots=roles[roleIndex]!.roots, normals=new Map<Three.Mesh,string>();
    const draws:Drawn['draws'][number][]=[];
    for(const draw of role.draws){
      const geometrySha256=await staticShadowGeometrySha256(draw,charge);
      if(!current()||!geometrySha256)return;
      const meshIndex=Number(draw.key.slice(role.key.length+1).split('/',1)[0]), mesh=roots[meshIndex];
      if(!mesh)return;
      let normalSha256=normals.get(mesh);
      if(!normalSha256){
        const witness=await bindStaticShadowReceiverNormals(three,mesh,current,charge,
          fitted&&mesh instanceof three.InstancedMesh?'architectural-instances':undefined);
        if(!witness)return;
        normalSha256=witness.sha256;
        normals.set(mesh,normalSha256);
      }
      receiverNormals.push({key:draw.key,normalSha256});
      draws.push({key:draw.key,geometrySha256,
        worldFromLocal:draw.worldFromLocal as Drawn['draws'][number]['worldFromLocal'],
        material:draw.material,casts:true,receives:true});
    }
    expected.push({key:role.key,outcome:'drawn',provenanceSha256:role.provenanceSha256,draws});
  }
  if(current())return {
    roles:roles.map(({key,branch})=>({key,branch})),expected,receiverNormals,
    boundsDraws:streams.flatMap(role=>role.outcome==='observed'?
      role.draws.map(draw=>({...draw,receives:true})):[]),
  };
}
