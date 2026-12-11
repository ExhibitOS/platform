// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {Exhibition} from '@exhibitos/spec';
import {benchesFor,benchBoxes,furnishingsFor,validateStudioBenches} from '@exhibitos/studio-contract';

export function catalogueBenchHostIds(document:Exhibition){
  return new Set((furnishingsFor(document)?.bindings??[])
    .filter(binding=>binding.hostKind==='bench').map(binding=>binding.hostId.toLowerCase()));
}

const boxVertices=24,boxIndices=36;
// Positions, normals, UVs and uint16 indices, retained on both CPU and GPU.
const boxBufferBytes=2*(boxVertices*8*Float32Array.BYTES_PER_ELEMENT+boxIndices*Uint16Array.BYTES_PER_ELEMENT);

export function stockBenchShadowBytes(document:Exhibition){
  if(!validateStudioBenches(document).valid)return 0;
  const catalogue=catalogueBenchHostIds(document);
  return benchesFor(document).reduce((bytes,bench)=>bench.workspaceVisual||catalogue.has(bench.id.toLowerCase())
    ? bytes:bytes+benchBoxes(bench).length*boxBufferBytes,0);
}

function stockBenchGeometry(three:typeof Three,unit:Three.BoxGeometry,boxes:ReturnType<typeof benchBoxes>){
  const positions=new Float32Array(boxVertices*3*boxes.length),normals=new Float32Array(positions.length);
  const uvs=new Float32Array(boxVertices*2*boxes.length),indices=new Uint16Array(boxIndices*boxes.length);
  const unitPosition=unit.getAttribute('position'),unitNormal=unit.getAttribute('normal'),unitUv=unit.getAttribute('uv');
  for(const [boxIndex,box] of boxes.entries()){
    const first=boxVertices*boxIndex;
    const size=[box.dimensions.width,box.dimensions.height,box.dimensions.depth].map(Math.fround);
    const center=box.position.map(Math.fround);
    for(let vertex=0;vertex<boxVertices;vertex++){
      for(let axis=0;axis<3;axis++){
        positions[3*(first+vertex)+axis]=unitPosition.getComponent(vertex,axis)*size[axis]!+center[axis]!;
        normals[3*(first+vertex)+axis]=unitNormal.getComponent(vertex,axis);
      }
      uvs[2*(first+vertex)]=unitUv.getX(vertex);
      uvs[2*(first+vertex)+1]=unitUv.getY(vertex);
    }
    for(let index=0;index<boxIndices;index++)indices[boxIndices*boxIndex+index]=first+unit.index!.getX(index);
  }
  return new three.BufferGeometry().setAttribute('position',new three.BufferAttribute(positions,3))
    .setAttribute('normal',new three.BufferAttribute(normals,3)).setAttribute('uv',new three.BufferAttribute(uvs,2))
    .setIndex(new three.BufferAttribute(indices,1));
}

/** Bounded, owned shared geometry/PBR pool. No network assets or editor handles. */
export function installBenches(three:typeof Three,document:Exhibition,rooms:ReadonlyMap<string,Three.Group>,stockShadowReserve=0,
  allowsStockShadow:(id:string)=>boolean=()=>true){
  if(!validateStudioBenches(document).valid)throw Error('BENCH_INVALID');
  const benches=benchesFor(document).filter(bench=>!bench.workspaceVisual),groups:Three.Group[]=[],materials=new Map<string,Three.MeshStandardMaterial>();
  const needed=stockShadowReserve>0?stockBenchShadowBytes(document):0;
  const catalogue=catalogueBenchHostIds(document);
  const useShadowMeshes=needed>0&&needed<=stockShadowReserve&&benches.every(bench=>{
    const id=bench.id.toLowerCase();
    return catalogue.has(id)||allowsStockShadow(id);
  });
  const shadowMeshes=new Map<string,Three.Mesh<Three.BufferGeometry,Three.MeshStandardMaterial>>();
  const fallbacks=new Map<string,{install:()=>void;bytes:number}>();
  let reservedBytes=0;
  const instances:Three.InstancedMesh[]=[];
  const geometry=benches.length?new three.BoxGeometry(1,1,1):undefined;
  let disposed=false;
  const dispose=()=>{
    if(disposed)return;
    disposed=true;
    for(const group of groups)group.removeFromParent();
    for(const mesh of shadowMeshes.values()){mesh.geometry.dispose();mesh.material.dispose();}
    shadowMeshes.clear();fallbacks.clear();reservedBytes=0;
    for(const mesh of instances)mesh.dispose();
    geometry?.dispose();for(const material of materials.values())material.dispose();materials.clear();
  };
  try{for(const bench of benches){
    const parent=rooms.get(bench.roomId.toLowerCase());if(!parent)throw Error('BENCH_REFERENCE');
    const group=new three.Group();groups.push(group);group.position.fromArray(bench.position);group.rotation.y=bench.yaw;group.userData.benchId=bench.id;parent.add(group);
    const m=bench.material,boxes=benchBoxes(bench,1,document),id=bench.id.toLowerCase();
    const installInstance=()=>{
      const key=JSON.stringify([m.color.toLowerCase(),m.roughness,m.metalness]);
      let material=materials.get(key);if(!material){material=new three.MeshStandardMaterial({color:m.color,roughness:m.roughness,metalness:m.metalness});materials.set(key,material);}
      const mesh=new three.InstancedMesh(geometry!,material,boxes.length),pose=new three.Object3D();
      boxes.forEach((box,i)=>{pose.position.fromArray(box.position);pose.scale.set(box.dimensions.width,box.dimensions.height,box.dimensions.depth);pose.updateMatrix();mesh.setMatrixAt(i,pose.matrix);});
      mesh.instanceMatrix.needsUpdate=true;mesh.computeBoundingBox();mesh.computeBoundingSphere();mesh.userData.benchId=bench.id;instances.push(mesh);group.add(mesh);
    };
    if(useShadowMeshes&&!catalogue.has(id)){
      // The receiver hook belongs to this bench, whose covered lights may
      // differ from another bench with the same authored finish.
      const mesh=new three.Mesh(stockBenchGeometry(three,geometry!,boxes),new three.MeshStandardMaterial({color:m.color,roughness:m.roughness,metalness:m.metalness}));
      mesh.userData.benchId=bench.id;
      shadowMeshes.set(id,mesh);group.add(mesh);
      const bytes=boxes.length*boxBufferBytes;
      reservedBytes+=bytes;
      fallbacks.set(id,{install:installInstance,bytes});
      continue;
    }
    installInstance();
  }}catch(error){dispose();throw error;}
  return {groups,shadowMeshes,get reservedBytes(){return reservedBytes;},dispose,
    restoreStockInstances(){
      for(const [id,mesh] of shadowMeshes){
        const fallback=fallbacks.get(id)!;
        fallback.install();
        mesh.removeFromParent();mesh.geometry.dispose();mesh.material.dispose();
        reservedBytes-=fallback.bytes;
        fallbacks.delete(id);shadowMeshes.delete(id);
      }
    },
  };
}
