// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {Exhibition} from '@exhibitos/spec';
import {validateArchitecture,wallFinishesFor,type StaticShadowSource,type SurfaceTextureBinding} from '@exhibitos/studio-contract';
import {installArchitecturalFinishes} from '../architectural-finishes-renderer';
import {readStockPairedPortalBias} from '../workspace-furnishing/portal-pose';
import {staticShadowDetachedRooms} from './static-shadow-expected-draws';
import {shadowMaterial,stockBiasedShadowMaterial,type FittedReceiverShaderOwner} from './static-shadow-mounted-draws';

type Scope=Readonly<{source:StaticShadowSource;document:Exhibition;generation:object;current:()=>boolean}>;
type Wall=Readonly<{group:Three.Group;meshes:readonly Three.Mesh[]}>;
type Roster=ReadonlyMap<string,Wall>;
type Group=Readonly<{first:number;count:number;materialIndex:number;material:readonly number[]}>;
type Draw=Readonly<{
  kind:'structure'|'finish';world:readonly number[];instances:Float32Array|null;
  position:Float32Array;normal:Float32Array;uv:Float32Array|null;indices:Uint32Array;groups:readonly Group[];
  bias:ReturnType<typeof readStockPairedPortalBias>;
}>;
type Binding=Pick<SurfaceTextureBinding,'repeatMeters'|'rotation'>;
const natural=(n:number)=>Number.isSafeInteger(n)&&n>=0;
const same=(a:ArrayLike<number>,b:ArrayLike<number>)=>a.length===b.length&&Array.prototype.every.call(a,(n:number,i:number)=>n===b[i]);
const sameFloats=(a:Float32Array|null,b:Float32Array|null)=>a&&b?same(a,b):a===b;
const affine=(matrix:readonly number[])=>matrix.length===16&&matrix.every(Number.isFinite)&&
  matrix[3]===0&&matrix[7]===0&&matrix[11]===0&&matrix[15]===1;
const bounded=(value:number)=>Number.isFinite(value)&&Math.abs(value)<=10_000;
const boundedPositive=(matrix:Three.Matrix4)=>affine(matrix.elements)&&matrix.elements.every(bounded)&&
  Number.isFinite(matrix.determinantAffine())&&matrix.determinantAffine()>0;

function stockMaterial(three:typeof Three,material:Three.Material,opaque:boolean,ownsShader?:FittedReceiverShaderOwner){
  if(!opaque||!(material instanceof three.MeshStandardMaterial)||
    material.onBeforeCompile!==three.Material.prototype.onBeforeCompile&&!ownsShader?.(material)||material.vertexColors||material.flatShading||
    Object.values(material).some(value=>value?.isTexture===true))return;
  const row=[material.side,material.shadowSide??-1,...material.color.toArray(),material.roughness,material.metalness,
    ...material.emissive.toArray(),material.emissiveIntensity,material.envMapIntensity,Number(material.toneMapped)];
  if(row.every(Number.isFinite))return row;
}

function copyWalls(three:typeof Three,keys:readonly string[],roster:Roster,maxScalars:number,pairedBias=false,ownsShader?:FittedReceiverShaderOwner){
  let remaining=maxScalars;
  const charge=(n:number)=>n<=remaining&&(remaining-=n)>=0;
  function draw(mesh:Three.Mesh,parent:Three.Group,wall:string,kind:Draw['kind']):Draw|undefined{
    const callbacks=three.Object3D.prototype;
    if(mesh.parent!==parent||!mesh.visible||mesh.userData.architecturalFinish?.surfaceId?.toLowerCase()!==wall||
      mesh.userData.architecturalFinish.kind!==kind||mesh.children.length||
      mesh.onBeforeRender!==callbacks.onBeforeRender||mesh.onAfterRender!==callbacks.onAfterRender||
      mesh.onBeforeShadow!==callbacks.onBeforeShadow||mesh.onAfterShadow!==callbacks.onAfterShadow||
      mesh.customDepthMaterial||mesh.customDistanceMaterial)return;
    const instanced=mesh instanceof three.InstancedMesh;
    if(mesh.constructor!==(instanced?three.InstancedMesh:three.Mesh))return;
    const geometry=mesh.geometry;
    if(geometry.constructor!==three.BufferGeometry&&geometry.constructor!==three.BoxGeometry||
      Object.keys(geometry.morphAttributes).length||
      Object.keys(geometry.attributes).some(name=>name!=='position'&&name!=='normal'&&name!=='uv'))return;
    const float=(name:string,size:number)=>{
      const value=geometry.getAttribute(name);
      if(value instanceof three.BufferAttribute&&value.array instanceof Float32Array&&!value.normalized&&
        value.gpuType===three.FloatType&&value.itemSize===size&&natural(value.count)&&value.count>0&&
        value.array.length===size*value.count&&charge(value.array.length)&&value.array.every(Number.isFinite))return value;
    };
    const position=float('position',3),normal=float('normal',3),uv=float('uv',2),index=geometry.getIndex();
    if(!position||!normal||normal.count!==position.count||geometry.hasAttribute('uv')&&uv?.count!==position.count||
      !index||index.itemSize!==1||index.normalized||index.count!==index.array.length||index.count===0||
      !(index.array instanceof Uint8Array||index.array instanceof Uint16Array||index.array instanceof Uint32Array)||
      !charge(index.count)||index.array.some(n=>n>=position.count)||geometry.drawRange.start!==0||
      geometry.drawRange.count!==Infinity)return;
    const assigned=mesh.material;
    const materials=Array.isArray(assigned)?assigned:[assigned];
    const bias=pairedBias?readStockPairedPortalBias(mesh,kind):undefined;
    if(pairedBias&&!bias)return;
    const ownedSingleBias=bias==='stock-structure'||bias==='stock-finish';
    const sourceGroups=Array.isArray(assigned)?geometry.groups:[{start:0,count:index.count,materialIndex:0}];
    if(!sourceGroups.length||sourceGroups.length>64||!charge(sourceGroups.length*16))return;
    const groups:Group[]=[];
    let next=0;
    for(const {start,count,materialIndex} of sourceGroups){
      if(start!==next||!natural(count)||count===0||count%3!==0||start+count>index.count||
        materialIndex===undefined||!natural(materialIndex))return;
      const value=materials[materialIndex];
      const opaque=ownedSingleBias?stockBiasedShadowMaterial(three,mesh,kind,ownsShader):value&&shadowMaterial(three,value,ownsShader);
      const material=value&&stockMaterial(three,value,!!opaque,ownsShader);
      if(!material)return;
      groups.push({first:start,count,materialIndex,material});
      next+=count;
    }
    if(next!==index.count)return;
    mesh.updateWorldMatrix(true,false);
    const world=mesh.matrixWorld.toArray(),det=mesh.matrixWorld.determinantAffine();
    if(!charge(16)||!affine(world)||!Number.isFinite(det)||det===0)return;
    const local=pairedBias?new three.Box3().setFromBufferAttribute(position):undefined;
    const withinWorld=(matrix:Three.Matrix4)=>{
      if(!local)return true;
      const box=local.clone().applyMatrix4(matrix);
      return boundedPositive(matrix)&&!box.isEmpty()&&[...box.min.toArray(),...box.max.toArray()].every(bounded);
    };
    if(!withinWorld(mesh.matrixWorld))return;
    let instances:Float32Array|null=null;
    if(instanced){
      const buffer=mesh.instanceMatrix;
      if(mesh.instanceColor||mesh.morphTexture||!natural(mesh.count)||mesh.count===0||mesh.count>1024||
        !(buffer instanceof three.InstancedBufferAttribute)||buffer.itemSize!==16||buffer.meshPerAttribute!==1||
        buffer.normalized||buffer.gpuType!==three.FloatType||buffer.count!==mesh.count||
        !(buffer.array instanceof Float32Array)||buffer.array.length!==16*mesh.count||!charge(buffer.array.length))return;
      const matrix=new three.Matrix4();
      for(let i=0;i<mesh.count;i++){
        matrix.fromArray(buffer.array,16*i);
        const det=matrix.determinantAffine();
        if(!affine(matrix.elements)||!Number.isFinite(det)||det<=0)return;
        if(pairedBias&&(!boundedPositive(matrix)||!withinWorld(mesh.matrixWorld.clone().multiply(matrix))))return;
      }
      instances=buffer.array.slice();
    }
    const row:Draw={kind,bias,world,instances,position:position.array.slice() as Float32Array,normal:normal.array.slice() as Float32Array,
      uv:uv?uv.array.slice() as Float32Array:null,indices:Uint32Array.from(index.array),groups};
    if(mesh.material===assigned&&(!pairedBias||readStockPairedPortalBias(mesh,kind)===bias))return row;
  }
  const result=new Map<string,readonly Draw[]>();
  if(roster.size!==keys.length)return;
  for(const id of keys){
    const wall=roster.get(id);
    if(!wall||!wall.group.parent||!wall.group.visible||wall.meshes.length<1||wall.meshes.length>2||
      wall.group.children.length!==wall.meshes.length||
      wall.meshes.some((mesh,index)=>wall.group.children[index]!==mesh))return;
    for(let node:Three.Object3D|null=wall.group;node;node=node.parent){
      if(!node.visible||node.updateWorldMatrix!==three.Object3D.prototype.updateWorldMatrix)return;
    }
    const rows:Draw[]=[];
    for(const [i,mesh] of wall.meshes.entries()){
      if(mesh.updateWorldMatrix!==three.Object3D.prototype.updateWorldMatrix)return;
      const row=draw(mesh,wall.group,id,i===0?'structure':'finish');
      if(!row)return;
      rows.push(row);
    }
    result.set(id,rows);
  }
  return result;
}

function equalDraw(a:Draw,b:Draw){
  return a.kind===b.kind&&a.bias===b.bias&&same(a.world,b.world)&&sameFloats(a.instances,b.instances)&&
    same(a.position,b.position)&&same(a.normal,b.normal)&&sameFloats(a.uv,b.uv)&&same(a.indices,b.indices)&&
    a.groups.length===b.groups.length&&a.groups.every((left,i)=>{
      const right=b.groups[i]!;
      return left.first===right.first&&left.count===right.count&&left.materialIndex===right.materialIndex&&same(left.material,right.material);
    });
}

/** Compare the exact active stock materials and the same wall draw streams.
 * This neither acquires the bias nor qualifies any product receiver. */
export function prepareStockPairedWallComparison(
  three:typeof Three,keys:readonly string[],detached:Roster,maxScalars:number,
){
  if(!natural(maxScalars)||maxScalars===0||maxScalars>1_048_576||keys.length!==2||new Set(keys).size!==2)return;
  const expected=copyWalls(three,keys,detached,maxScalars,true);
  if(!expected)return;
  return (mounted:Roster,ownsShader?:FittedReceiverShaderOwner)=>{
    const actual=copyWalls(three,keys,mounted,maxScalars,true,ownsShader);
    return !!actual&&keys.every(id=>actual.get(id)!.length===expected.get(id)!.length&&
      actual.get(id)!.every((draw,i)=>equalDraw(expected.get(id)![i]!,draw)));
  };
}

/** Dormant geometry-only draft. An independently held owner supplies the
 * verified saved body, mounted wall roster, material inputs and texture UV
 * recipe. No fitted opening, biased draw, textured material or receiver is
 * admitted by this witness. Ordinary architecture planning remains unchanged. */
export function prepareDetachedArchitecturalFinishWitness(
  three:typeof Three,scope:Scope,baseMaterials:ReadonlyMap<string,Three.MeshStandardMaterial>,
  workspaceBindings:ReadonlyMap<string,Binding>,maxScalars:number,
){
  const {source,document,generation,current}=scope;
  const {publicationId,revisionSha256,indexSha256,bodySha256}=source;
  const matches=()=>scope.document===document&&scope.source===source&&scope.generation===generation&&scope.current===current&&
    source.publicationId===publicationId&&source.revisionSha256===revisionSha256&&source.indexSha256===indexSha256&&source.bodySha256===bodySha256;
  const eligible=()=>{
    try{return matches()&&current()===true&&matches();}catch{return false;}
  };
  if(!eligible()||!publicationId||![revisionSha256,indexSha256,bodySha256].every(x=>/^[a-f0-9]{64}$/.test(x))||
    !natural(maxScalars)||maxScalars===0||maxScalars>1_048_576||document.rooms.length>128||
    document.surfaces.length>512||document.openings.length>128||!validateArchitecture(document).valid)return;
  const keys=wallFinishesFor(document).map(wall=>wall.surfaceId.toLowerCase());
  if(!keys.length||keys.length>64||new Set(keys).size!==keys.length)return;
  const detached=staticShadowDetachedRooms(three,document);
  if(!detached)return;
  const surfaces=new Map<string,Three.Group>(), wanted=new Set(keys);
  for(const surface of document.surfaces){
    const id=surface.id.toLowerCase();
    if(!wanted.has(id))continue;
    const room=detached.rooms.get(surface.roomId.toLowerCase());
    if(!room||surfaces.has(id))return;
    const group=new three.Group(),{position,rotation,scale}=surface.transform;
    group.position.fromArray(position);group.quaternion.fromArray(rotation);group.scale.fromArray(scale);
    room.add(group);
    surfaces.set(id,group);
  }
  let expected:ReturnType<typeof copyWalls>;
  const detachedResources=new Set<Three.Object3D>();
  try{
    const installed=installArchitecturalFinishes(three,document,surfaces,baseMaterials,workspaceBindings);
    try{
      const roster=new Map([...surfaces].map(([id,group])=>[id,{group,meshes:installed.meshes.filter(mesh=>mesh.parent===group)}]));
      for(const {group,meshes} of roster.values()){
        detachedResources.add(group);
        for(const mesh of meshes)detachedResources.add(mesh);
      }
      expected=copyWalls(three,keys,roster,maxScalars);
    }finally{installed.dispose();}
  }catch{return;}
  if(!expected||!eligible())return;
  const held=expected;
  return {
    verify(candidateScope:Scope,read:()=>Roster|undefined){
      if(candidateScope!==scope||!eligible())return false;
      try{
        const roster=read();
        if(!roster)return false;
        if([...roster.values()].some(({group,meshes})=>detachedResources.has(group)||meshes.some(mesh=>detachedResources.has(mesh))))return false;
        const pinned=new Map([...roster].map(([id,{group,meshes}])=>[id,{group,meshes:[...meshes]}]));
        const now=read();
        if(!eligible()||now?.size!==pinned.size||!keys.every(id=>{
          const before=pinned.get(id),after=now.get(id);
          return before&&after?.group===before.group&&after.meshes.length===before.meshes.length&&
            after.meshes.every((mesh,i)=>mesh===before.meshes[i]);
        }))return false;
        const actual=copyWalls(three,keys,now,maxScalars);
        return !!actual&&keys.every(id=>actual.get(id)!.length===held.get(id)!.length&&
          actual.get(id)!.every((draw,i)=>equalDraw(held.get(id)![i]!,draw)))&&eligible();
      }catch{return false;}
    },
  };
}
