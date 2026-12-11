// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {ReadLiveShadowHooks} from './shadows';
import type {StaticShadowRealization} from './static-shadow-realization';
import {hasDiffuseFloorReferenceEnvironmentHook} from './render-quality';
import {readStockPairedPortalBias} from '../workspace-furnishing/portal-pose';

type SettledRole = NonNullable<ReturnType<StaticShadowRealization<object>['read']>>[number];
type Side = 'front' | 'back' | 'double';
type Provenance = Readonly<{sha256: string; roots: readonly Three.Mesh[]}>;
export const staticShadowInstanceKey=(groupKey:string,ordinal:number)=>`${groupKey}/instance/${ordinal}`;

export type ObservedDraw = Readonly<{
  key: string;
  positions: Float32Array;
  indices: Uint32Array;
  worldFromLocal: readonly number[];
  reverseWinding: boolean;
  material: Readonly<{mode: 'opaque'; renderSide: Side; shadowSide: Side}>;
}>;
export type ObservedRole =
  | Readonly<{key: string; outcome: 'observed'; provenanceSha256: string; draws: readonly ObservedDraw[]}>
  | Readonly<{key: string; outcome: 'unresolved'; reason: 'source' | 'geometry' | 'material' | 'budget'}>;

export type FittedShadowDrawBinding = Readonly<{
  key:string;mesh:Three.Mesh;group:Three.BufferGeometry['groups'][number]|null;material:Three.Material;
}>;

type FittedShadowDrawInput = 'ordered-stock-instances' | Readonly<{
  roleKeys:ReadonlySet<string>;
  draw(binding:FittedShadowDrawBinding):void;
  ownsShader?:FittedReceiverShaderOwner;
}>;

export type ShadowDrawPhase = 'live' | 'baked';
export type MountedStaticShadowDraw = Readonly<{
  draw:ObservedDraw;mesh:Three.Mesh;group:number|null;material:Three.Material;current:(phase?:ShadowDrawPhase)=>boolean;
}>;
const ordinaryFrameReports=new WeakMap<Three.Mesh,Three.Mesh['onAfterRender']>();

/** The ordinary entrance artwork report only records the completed draw. */
export function registerStaticShadowArtworkReport(three:typeof Three,mesh:Three.Mesh,previous:Three.Mesh['onAfterRender']){
  if(previous===three.Object3D.prototype.onAfterRender)ordinaryFrameReports.set(mesh,mesh.onAfterRender);
}

export function staticShadowArtworkReportIsStandard(three:typeof Three,mesh:Three.Mesh){
  return mesh.onAfterRender===three.Object3D.prototype.onAfterRender||ordinaryFrameReports.get(mesh)===mesh.onAfterRender;
}

export type FittedReceiverShaderOwner=(material:Three.Material)=>boolean;

type DrawObserver = Readonly<{
  draw(binding:MountedStaticShadowDraw):void;
  ownsShader(material:Three.Material):boolean;
  chargeBytes(bytes:number):boolean;
  readLiveShadowHooks?:ReadLiveShadowHooks;
}>;

function readOpaqueMaterial(three: typeof Three, value: Three.Material, ownsShader?:DrawObserver['ownsShader'],
  stockBias=false): ObservedDraw['material'] | undefined {
  if (!(value instanceof three.MeshStandardMaterial) || value.constructor !== three.MeshStandardMaterial ||
    !value.visible || value.transparent || value.opacity !== 1 || value.alphaTest !== 0 ||
    value.alphaHash || value.alphaToCoverage || value.alphaMap || value.wireframe || value.displacementMap ||
    !value.depthTest || !value.depthWrite || !value.colorWrite || value.stencilWrite || value.polygonOffset&&!stockBias ||
    value.blending !== three.NormalBlending || value.depthFunc !== three.LessEqualDepth ||
    value.clipShadows || value.clippingPlanes?.length ||
    (!ownsShader?.(value) && ((value.onBeforeCompile !== three.Material.prototype.onBeforeCompile &&
      !hasDiffuseFloorReferenceEnvironmentHook(value)) ||
      value.customProgramCacheKey !== three.Material.prototype.customProgramCacheKey))) return;
  const side = (input: Three.Side): Side | undefined => input === three.FrontSide ? 'front'
    : input === three.BackSide ? 'back' : input === three.DoubleSide ? 'double' : undefined;
  const renderSide = side(value.side);
  if (!renderSide) return;
  // Three r186's ordinary PCF/Basic depth side. VSM and draw-time overrides
  // require a different witness and are outside this opaque observation.
  const shadowSide = value.shadowSide !== null ? side(value.shadowSide)
    : renderSide === 'front' ? 'back' : renderSide === 'back' ? 'front' : 'double';
  if (shadowSide) return {mode:'opaque',renderSide,shadowSide};
}

export function shadowMaterial(three:typeof Three,value:Three.Material,ownsShader?:DrawObserver['ownsShader']){
  return readOpaqueMaterial(three,value,ownsShader);
}

export function stockBiasedShadowMaterial(three:typeof Three,mesh:Three.Mesh,kind:'structure'|'finish',ownsShader?:FittedReceiverShaderOwner){
  const material=mesh.material;
  const bias=readStockPairedPortalBias(mesh,kind);
  if(bias&&bias!=='grouped-unbiased'&&!Array.isArray(material))return readOpaqueMaterial(three,material,ownsShader,true);
}

function validRange(start: number, count: number) {
  return Number.isSafeInteger(start) && start >= 0 &&
    (count === Infinity || Number.isSafeInteger(count) && count >= 0 && Number.isSafeInteger(start + count));
}

/** Read only a current owned role roster. These copied streams are input to a
 * separate geometry digest and caster/receiver proof, not a final inventory. */
export function observeMountedShadowDraws(
  three: typeof Three,
  realization: Pick<StaticShadowRealization<object>,'read'>,
  renderer: Pick<Three.WebGLRenderer,'localClippingEnabled'|'clippingPlanes'>,
  sourceFor: (key: string) => Provenance | undefined,
  maxScalars: number,
  observer?:DrawObserver,
  reportScalars?:(scalars:number)=>void,
  fitted?:FittedShadowDrawInput,
): readonly ObservedRole[] | undefined {
  if (!Number.isSafeInteger(maxScalars) || maxScalars < 0) return;
  const roles = realization.read();
  if (!roles) return;
  let remaining = maxScalars;
  const charge = (count: number) => {
    if (count > remaining || observer && !observer.chargeBytes(4*count)) return false;
    remaining -= count;
    return true;
  };
  const capture = (role: SettledRole): ObservedRole => {
    const unresolved = (reason: Extract<ObservedRole,{outcome:'unresolved'}>['reason']): ObservedRole =>
      ({key:role.key,outcome:'unresolved',reason});
    const witness = sourceFor(role.key);
    if (!witness || !/^[a-f0-9]{64}$/.test(witness.sha256) || witness.roots.length !== role.roots.length ||
      role.roots.some((mesh,index)=>witness.roots[index] !== mesh)) return unresolved('source');
    if (renderer.localClippingEnabled || renderer.clippingPlanes.length) return unresolved('material');
    const draws: ObservedDraw[] = [];
    const fittedRole=fitted==='ordered-stock-instances'?!observer:fitted?.roleKeys.has(role.key)===true;
    const stockWall=fittedRole&&role.branch==='architectural-finish';
    for (const [meshIndex,mesh] of role.roots.entries()) {
      const geometry = mesh.geometry;
      const readLiveShadowHooks=observer?.readLiveShadowHooks;
      const heldHooks=readLiveShadowHooks?.(mesh);
      const defaultHooks=()=>mesh.onBeforeShadow===three.Object3D.prototype.onBeforeShadow&&
        mesh.onAfterShadow===three.Object3D.prototype.onAfterShadow;
      const liveHooksCurrent=()=>heldHooks!==false&&(heldHooks ? heldHooks() :
        readLiveShadowHooks?.(mesh)===undefined&&defaultHooks());
      const instanced=stockWall&&mesh.constructor===three.InstancedMesh?mesh as Three.InstancedMesh:undefined;
      if (mesh.constructor !== three.Mesh && !instanced || !mesh.visible || !mesh.parent || !geometry ||
        'isInstancedBufferGeometry' in geometry && geometry.isInstancedBufferGeometry ||
        Object.keys(geometry.morphAttributes).length || mesh.customDepthMaterial || mesh.customDistanceMaterial ||
        mesh.onBeforeRender !== three.Object3D.prototype.onBeforeRender || !staticShadowArtworkReportIsStandard(three,mesh) ||
        !liveHooksCurrent())
        return unresolved('geometry');
      const position = geometry.getAttribute('position'), index = geometry.getIndex();
      if (!(position instanceof three.BufferAttribute) || !(position.array instanceof Float32Array) ||
        position.itemSize !== 3 || position.normalized || position.gpuType !== three.FloatType ||
        position.count < 1 || position.count * 3 !== position.array.length) return unresolved('geometry');
      if (index && (!(index instanceof three.BufferAttribute) || !(index.array instanceof Uint8Array ||
        index.array instanceof Uint16Array || index.array instanceof Uint32Array) || index.normalized ||
        index.count !== index.array.length || index.itemSize !== 1)) return unresolved('geometry');
      const {start,count} = geometry.drawRange;
      if (!validRange(start,count)) return unresolved('geometry');
      const end = Math.min(start + count,index?.count ?? position.count);
      const groups = Array.isArray(mesh.material) ? geometry.groups : [{start,count,materialIndex:0}];
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      if (!groups.length) return unresolved('geometry');
      if (!charge(position.array.length + groups.length)) return unresolved('budget');
      if (!position.array.every(Number.isFinite)) return unresolved('geometry');
      const positions = position.array.slice();
      mesh.updateWorldMatrix(true,false);
      const worldFromLocal = mesh.matrixWorld.toArray(), determinant = mesh.matrixWorld.determinantAffine();
      if (!worldFromLocal.every(Number.isFinite) || !Number.isFinite(determinant) || determinant === 0 ||
        worldFromLocal[3]!==0 || worldFromLocal[7]!==0 || worldFromLocal[11]!==0 || worldFromLocal[15]!==1) return unresolved('geometry');
      for (const [groupIndex,group] of groups.entries()) {
        if (!validRange(group.start,group.count)) return unresolved('geometry');
        const first = Math.max(start,group.start), limit = Math.min(end,group.start + group.count);
        // The renderer issues no triangles for an empty effective intersection.
        if (limit <= first) continue;
        const size = limit - first;
        if (size % 3 !== 0) return unresolved('geometry');
        const input = materials[group.materialIndex ?? -1];
        const kind=mesh.userData.architecturalFinish?.kind;
        const ownsShader=typeof fitted==='object'&&fittedRole?fitted.ownsShader:observer?.ownsShader;
        const material = input && (shadowMaterial(three,input,ownsShader)||
          (stockWall&&(kind==='structure'||kind==='finish')?stockBiasedShadowMaterial(three,mesh,kind,ownsShader):undefined));
        if (!material) return unresolved('material');
        if (!charge(size)) return unresolved('budget');
        const indices = new Uint32Array(size);
        for (let i=0;i<size;i++) {
          const value = index ? index.getX(first + i) : first + i;
          if (!Number.isSafeInteger(value) || value < 0 || value >= position.count) return unresolved('geometry');
          indices[i] = value;
        }
        const draw={key:`${role.key}/${meshIndex}/${groupIndex}`,positions,indices,worldFromLocal,reverseWinding:determinant<0,material};
        const report=(key:string)=>{
          if(fittedRole&&fitted!=='ordered-stock-instances')
            fitted?.draw({key,mesh,group:Array.isArray(mesh.material)?group:null,material:input!});
        };
        if(instanced){
          const {count,instanceMatrix}=instanced;
          if(geometry.constructor!==three.BoxGeometry||!Number.isSafeInteger(count)||count<1||count>1024||
            instanceMatrix.count!==count||instanced.getMatrixAt!==three.InstancedMesh.prototype.getMatrixAt)return unresolved('geometry');
          if(!charge(17*count))return unresolved('budget');
          const world=new three.Matrix4();
          for(let ordinal=0;ordinal<count;ordinal++){
            instanced.getMatrixAt(ordinal,world);
            world.premultiply(mesh.matrixWorld);
            if(!world.elements.every(Number.isFinite)||!(world.determinantAffine()>0))return unresolved('geometry');
            const key=staticShadowInstanceKey(draw.key,ordinal);
            draws.push({...draw,key,worldFromLocal:world.toArray(),reverseWinding:false});
            report(key);
          }
        }else{draws.push(draw);report(draw.key);}
        if(observer&&!fittedRole&&input){
          const host=mesh.parent,assigned=mesh.material,declared=Array.isArray(assigned);
          const materialCount=materials.length,groupCount=groups.length;
          const groupStamp={start:group.start,count:group.count,materialIndex:group.materialIndex};
          observer.draw({draw,mesh,group:declared?groupIndex:null,material:input,current:(phase='live')=>{
            if(mesh.parent!==host||!mesh.visible||mesh.material!==assigned||mesh.geometry!==geometry||
              geometry.drawRange.start!==start||geometry.drawRange.count!==count||
              geometry.getAttribute('position')!==position||geometry.getIndex()!==index||
              position.itemSize!==3||position.normalized||position.gpuType!==three.FloatType||
              position.count*3!==positions.length||Object.keys(geometry.morphAttributes).length||
              mesh.customDepthMaterial||mesh.customDistanceMaterial||
              mesh.onBeforeRender!==three.Object3D.prototype.onBeforeRender||!staticShadowArtworkReportIsStandard(three,mesh)||
              (phase==='baked' ? !defaultHooks()||readLiveShadowHooks?.(mesh)!==undefined : !liveHooksCurrent()))
              return false;
            if(declared){
              const live=geometry.groups[groupIndex];
              if(materials.length!==materialCount||geometry.groups.length!==groupCount||!live||
                live.start!==groupStamp.start||live.count!==groupStamp.count||
                live.materialIndex!==groupStamp.materialIndex||materials[live.materialIndex??-1]!==input)return false;
            }
            const liveMaterial=shadowMaterial(three,input,observer.ownsShader);
            if(liveMaterial?.renderSide!==material.renderSide||liveMaterial.shadowSide!==material.shadowSide)return false;
            mesh.updateWorldMatrix(true,false);
            return worldFromLocal.every((value,i)=>value===mesh.matrixWorld.elements[i])&&
              positions.every((value,i)=>value===position.array[i])&&
              indices.every((value,i)=>value===(index?index.getX(first+i):first+i));
          }});
        }
      }
    }
    return draws.length
      ? {key:role.key,outcome:'observed',provenanceSha256:witness.sha256,draws}
      : unresolved('geometry');
  };
  const result = roles.map(capture);
  if (result.some((row,index)=>{
    if (row.outcome !== 'observed') return false;
    const witness = sourceFor(row.key), roots = roles[index]!.roots;
    return witness?.sha256 !== row.provenanceSha256 || witness.roots.length !== roots.length ||
      roots.some((root,i)=>root !== witness.roots[i]);
  })) return;
  const current = realization.read();
  if (current?.length === roles.length && current.every((role,index)=>role.key === roles[index]!.key &&
    role.branch === roles[index]!.branch && role.roots.length === roles[index]!.roots.length &&
    role.roots.every((root,i)=>root === roles[index]!.roots[i]))){
    reportScalars?.(maxScalars-remaining);
    return result;
  }
}
