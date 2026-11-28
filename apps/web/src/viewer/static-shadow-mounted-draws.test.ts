// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import {expect,test} from 'vitest';
import {observeMountedShadowDraws} from './static-shadow-mounted-draws';

function fixture() {
 const scene=new three.Scene(),room=new three.Group(),geometry=new three.BufferGeometry();
 const front=new three.MeshStandardMaterial(),back=new three.MeshStandardMaterial({side:three.BackSide,shadowSide:three.DoubleSide});
 geometry.setAttribute('position',new three.Float32BufferAttribute([
  0,0,0, 1,0,0, 0,1,0, 2,0,0, 3,0,0, 2,1,0,
 ],3));
 geometry.setIndex([0,1,2, 5,4,3, 2,1,0]);
 geometry.setDrawRange(3,6);
 geometry.addGroup(0,6,0);geometry.addGroup(6,3,1);
 const mesh=new three.Mesh<three.BufferGeometry,three.MeshStandardMaterial|three.MeshStandardMaterial[]>(geometry,[front,back]);
 scene.add(room);room.add(mesh);room.position.x=5;mesh.scale.x=-1;
 const role={key:'placement/model',branch:'ordinary-primary-glb',roots:[mesh]};
 const source={sha256:'a'.repeat(64),roots:[mesh]};
 const renderer={localClippingEnabled:false,clippingPlanes:[]};
 const read=(max=100)=>observeMountedShadowDraws(three,{read:()=>[role]},renderer,()=>source,max);
 return {mesh,geometry,front,back,role,source,renderer,read};
}

test('mounted census copies the exact group and range order and records mirrored winding',()=>{
 const {mesh,geometry,front,read}=fixture();
 const result=read()?.[0];
 expect(result?.outcome).toBe('observed');
 if(result?.outcome!=='observed')return;
 expect(result.draws.map(draw=>Array.from(draw.indices))).toEqual([[5,4,3],[2,1,0]]);
 expect(result.draws.map(draw=>draw.material)).toEqual([
  {mode:'opaque',renderSide:'front',shadowSide:'back'},
  {mode:'opaque',renderSide:'back',shadowSide:'double'},
 ]);
 expect(result.draws.map(draw=>draw.reverseWinding)).toEqual([true,true]);
 expect(result.draws[0]?.worldFromLocal[12]).toBe(5);
 geometry.getAttribute('position').setX(0,17);
 expect(result.draws[0]?.positions[0]).toBe(0);
 mesh.material=front;
 const scalar=read()?.[0];
 expect(scalar?.outcome==='observed'&&scalar.draws.map(draw=>Array.from(draw.indices))).toEqual([[5,4,3,2,1,0]]);
});

test('mounted census retains an unresolved role for unsafe material, draw, source or budget',()=>{
 const {role,mesh,geometry,front,back,source,renderer,read}=fixture();
 const unresolved=(reason:string)=>[{key:role.key,outcome:'unresolved',reason}];
 back.alphaTest=.4;
 expect(read()).toEqual(unresolved('material'));
 expect(read(1)).toEqual(unresolved('budget'));
 back.alphaTest=0;
 renderer.localClippingEnabled=true;
 expect(read()).toEqual(unresolved('material'));
 renderer.localClippingEnabled=false;
 mesh.customDepthMaterial=new three.MeshDepthMaterial();
 expect(read()).toEqual(unresolved('geometry'));
 mesh.customDepthMaterial=undefined;
 geometry.getIndex()!.setX(3,99);
 expect(read()).toEqual(unresolved('geometry'));
 geometry.getIndex()!.setX(3,5);
 front.onBeforeCompile=()=>{};
 expect(read()).toEqual(unresolved('material'));
 const wrong=observeMountedShadowDraws(three,{read:()=>[role]},renderer,()=>({...source,roots:[new three.Mesh()]}),100);
 expect(wrong).toEqual(unresolved('source'));
});
