// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import {resolveDirectLightSlots} from './direct-light-slots';
import {applyOwnedDepthVisibilityShader,type ReceiverShaderSlot} from './static-shadow-receiver-shader';
import {hasDiffuseFloorReferenceEnvironmentHook} from './render-quality';
import {completeDetailCommands} from './detail-command-completion';
import {AssetReleaseUnconfirmedError} from './loading';
import {ownStaticShadowReceiverFrames} from './static-shadow-receiver-frame';

type Quality = 'detailed'|'compact';
type Light = Parameters<typeof resolveDirectLightSlots>[3][number];
// current rechecks the independently authorized draw geometry/pose, including
// the actual normal bytes and affine normal transform, not just the stamp here.
type Receiver = Readonly<{key:string;mesh:Three.Mesh;group:number|null;material:Three.MeshStandardMaterial;current:()=>boolean}>;
type Projection = Readonly<{sourceId:string;width:number;height:number;bytes:Uint8Array;sha256:string;
  clipFromWorld:readonly number[];normalBias:number;bias:number;radius:number;intensity:number}>;
type Variant = Readonly<{quality:Quality;projection:readonly Projection[];
  edges:readonly {receiver:string;sourceId:string;status:'covered'|'outside'}[]}>;
type Owner = Readonly<{current:()=>boolean;reserve:(bytes:number)=>(()=>void)|undefined}>;
const hex = (bytes:Uint8Array) => [...bytes].map(value=>value.toString(16).padStart(2,'0')).join('');
const sha = /^[a-f0-9]{64}$/;
let nextReceiverKey = 0;

function exactVariant(variant:Variant, receivers:Set<string>, lights:Set<string>, maxTextureSize:number) {
  const sources=new Set<string>(), edges=new Map<string,Set<string>>();
  if (variant.projection.length!==lights.size || variant.edges.length!==receivers.size*lights.size) return;
  for(const row of variant.projection){
    const {sourceId,width,height,bytes,clipFromWorld,normalBias,bias,radius,intensity}=row;
    if (!lights.has(sourceId)||sources.has(sourceId)||!sha.test(row.sha256)||
      !Number.isSafeInteger(width)||width<1||width>maxTextureSize||!Number.isSafeInteger(height)||height<1||height>maxTextureSize||
      !(bytes instanceof Uint8Array)||bytes.length!==4*width*height||
      clipFromWorld.length!==16||Array.from({length:16},(_,i)=>!Number.isFinite(Math.fround(clipFromWorld[i]!))).some(Boolean)||
      ![normalBias,bias,radius,intensity].every(value=>Number.isFinite(Math.fround(value)))||
      normalBias<0||radius<0||intensity<0||intensity>1) return;
    sources.add(sourceId);
  }
  const pairs=new Set<string>();
  for(const {receiver,sourceId,status} of variant.edges){
    const key=JSON.stringify([receiver,sourceId]);
    if (!receivers.has(receiver)||!lights.has(sourceId)||pairs.has(key)||status!=='covered'&&status!=='outside') return;
    pairs.add(key);
    if(status==='covered'){
      const row=edges.get(receiver)??new Set<string>();row.add(sourceId);edges.set(receiver,row);
    }
  }
  if (![...sources].every(source=>[...edges.values()].some(row=>row.has(source)))) return;
  return edges;
}

/** The caller owns complete coverage, the settled scene/renderer leases and
 * the exact program specialization from a non-visible warm-up to draw.
 * A false prepareFrame requires ordinary live before any visible draw.
 * This controller never enables or suspends live shadows. */
export async function installOwnedStaticShadowReceivers(three:typeof Three,renderer:Three.WebGLRenderer,
  scene:Three.Scene,camera:Three.Camera,owner:Owner,input:Readonly<{
    quality:Quality;variants:readonly Variant[];lights:readonly Light[];receivers:readonly Receiver[];
    maxOwnedBytes:number;
  }>) {
  const gl=renderer.getContext(), receivers=input.receivers.map(row=>({...row})), mountedLights=input.lights.map(row=>({...row}));
  const keys=new Set(receivers.map(row=>row.key)), lights=new Set(mountedLights.map(row=>row.sourceId));
  const variants=input.variants.map(variant=>({...variant,edges:variant.edges.map(edge=>({...edge})),
    projection:variant.projection.map(row=>({...row,clipFromWorld:[...row.clipFromWorld]}))}));
  if (!owner.current()||gl.isContextLost()||!('fenceSync' in gl)||three.REVISION!=='186'||!keys.size||keys.size!==input.receivers.length||
    !lights.size||lights.size!==input.lights.length||keys.has('')||lights.has('')||input.variants.length!==2||
    !input.variants.some(row=>row.quality==='detailed')||!input.variants.some(row=>row.quality==='compact')) return;
  const layouts=variants.map(row=>({row,edges:exactVariant(row,keys,lights,renderer.capabilities.maxTextureSize)}));
  if(layouts.some(layout=>!layout.edges))return;
  const selected=layouts.find(layout=>layout.row.quality===input.quality);
  if(!selected?.edges)return;
  const {edges}=selected;
  const slots=resolveDirectLightSlots(three,scene,camera,mountedLights);
  if(!slots)return;

  const byMaterial=new Map<Three.MeshStandardMaterial,{rows:Receiver[];sources:string[];flatShading:boolean}>();
  const groupsByMesh=new Map<Three.Mesh,Set<number|null>>();
  for(const row of receivers){
    const groups=groupsByMesh.get(row.mesh)??new Set<number|null>();
    if(groups.has(row.group)||row.group!==null&&(!Number.isSafeInteger(row.group)||row.group<0))return;
    groups.add(row.group);groupsByMesh.set(row.mesh,groups);
    const sources=[...edges.get(row.key)??[]].sort(), group=byMaterial.get(row.material);
    if(group){
      if(group.sources.length!==sources.length||group.sources.some((id,i)=>id!==sources[i]))return;
      group.rows.push(row);
    }else byMaterial.set(row.material,{rows:[row],sources,flatShading:row.material.flatShading});
  }
  const normals = new Map<Three.Mesh,{attribute:Three.BufferAttribute;array:Float32Array;version:number}>();
  for(const {mesh} of receivers){
    if(normals.has(mesh))continue;
    const attribute=mesh.geometry.getAttribute('normal');
    if(!(attribute instanceof three.BufferAttribute)||!(attribute.array instanceof Float32Array)||attribute.normalized||attribute.gpuType!==three.FloatType||
      attribute.itemSize!==3||attribute.count!==mesh.geometry.getAttribute('position')?.count||
      attribute.array.length!==3*attribute.count||!attribute.count)return;
    for(let i=0;i<attribute.array.length;i+=3){
      const x=attribute.array[i]!,y=attribute.array[i+1]!,z=attribute.array[i+2]!;
      if(!Number.isFinite(x)||!Number.isFinite(y)||!Number.isFinite(z)||!(x*x+y*y+z*z>0))return;
    }
    normals.set(mesh,{attribute,array:attribute.array,version:attribute.version});
  }
  const bindingsCurrent=()=>{
    if(!owner.current()||gl.isContextLost()||renderer.xr.isPresenting||renderer.localClippingEnabled||renderer.clippingPlanes.length||
      renderer.capabilities.logarithmicDepthBuffer||renderer.capabilities.reversedDepthBuffer||
      camera.coordinateSystem!==three.WebGLCoordinateSystem||camera.reversedDepth)return false;
    const fresh=resolveDirectLightSlots(three,scene,camera,mountedLights);
    if(!fresh||fresh.some((row,i)=>row.index!==slots[i]?.index||row.light!==slots[i]?.light||row.sourceId!==slots[i]?.sourceId))return false;
    for(const {rows,flatShading} of byMaterial.values())for(const row of rows){
      const {mesh,material,group}=row;
      const normal=normals.get(mesh);
      if (!normal||!row.current()||mesh.constructor!==three.Mesh||!mesh.layers.test(camera.layers)||
        mesh.onBeforeRender!==three.Object3D.prototype.onBeforeRender||mesh.onAfterRender!==three.Object3D.prototype.onAfterRender||
        mesh.geometry.getAttribute('normal')!==normal.attribute||normal.attribute.array!==normal.array||
        normal.attribute.version!==normal.version||normal.attribute.count*3!==normal.array.length||
        normal.attribute.itemSize!==3||normal.attribute.normalized||normal.attribute.gpuType!==three.FloatType||
        'isInstancedBufferGeometry' in mesh.geometry&&mesh.geometry.isInstancedBufferGeometry||
        material.constructor!==three.MeshStandardMaterial||!material.visible||material.transparent||material.opacity!==1||
        material.alphaTest!==0||material.alphaHash||material.alphaToCoverage||material.alphaMap||material.wireframe||
        material.displacementMap||material.flatShading!==flatShading||!material.depthTest||!material.depthWrite||!material.colorWrite||
        material.stencilWrite||material.polygonOffset||material.clipShadows||material.clippingPlanes?.length||
        material.depthFunc!==three.LessEqualDepth||material.blending!==three.NormalBlending||
        Object.keys(mesh.geometry.morphAttributes).length||
        (group===null ? mesh.material!==material : !Array.isArray(mesh.material)||mesh.material[mesh.geometry.groups[group]?.materialIndex??-1]!==material))return false;
    }
    const seen=new Set<Receiver>();
    let complete=true;
    scene.traverse(object=>{
      if(!complete)return;
      const material=(object as {material?:Three.Material|Three.Material[]}).material;
      const list=new Set(Array.isArray(material)?material:material?[material]:[]);
      for(const value of list){
        const group=byMaterial.get(value as Three.MeshStandardMaterial);
        if(!group)continue;
        if(!(object instanceof three.Mesh)){complete=false;return;}
        const geometry:Three.BufferGeometry=object.geometry;
        const uses=Array.isArray(material)?geometry.groups.flatMap((row,index)=>material[row.materialIndex??-1]===value?[index]:[]):[null];
        for(const index of uses){
          const row=group.rows.find(row=>row.mesh===object&&row.group===index);
          if(!row){complete=false;return;}
          seen.add(row);
        }
      }
    });
    return complete&&seen.size===receivers.length;
  };
  if(!bindingsCurrent())return;
  const receiverSlots=new Map<Three.MeshStandardMaterial,ReceiverShaderSlot[]>();
  for(const [material,{sources}] of byMaterial){
    if(!sources.length)continue;
    if(material.customProgramCacheKey!==three.Material.prototype.customProgramCacheKey||
      material.onBeforeCompile!==three.Material.prototype.onBeforeCompile&&!hasDiffuseFloorReferenceEnvironmentHook(material))return;
    const definitions:ReceiverShaderSlot[]=[];
    for(const id of sources){
      const slot=slots.find(row=>row.sourceId===id), uniform=selected.row.projection.findIndex(row=>row.sourceId===id);
      if(!slot||uniform<0)return;
      definitions.push({kind:slot.kind,index:slot.index,uniform});
    }
    receiverSlots.set(material,definitions);
  }
  if(!receiverSlots.size)return;

  // This verifies sample playback state. The owner alone can release the
  // ordinary controller's maps and arrange a non-visible program warm-up.
  const noLiveShadowMaps=()=>{
    let empty=true;
    scene.traverse(object=>{
      if(object instanceof three.SpotLight||object instanceof three.DirectionalLight||object instanceof three.PointLight){
        if(object.shadow.map!==null||object.shadow.mapPass!==null)empty=false;
      }
    });
    return empty;
  };
  const allBytes=variants.flatMap(row=>row.projection).reduce((sum,row)=>sum+row.bytes.length,0);
  const allocation=2*allBytes;
  if(!Number.isSafeInteger(input.maxOwnedBytes)||!Number.isSafeInteger(allocation)||allocation>input.maxOwnedBytes)return;
  const reserved=owner.reserve(allocation);
  if(!reserved)return;
  const release=reserved;
  const textures:Three.DataTexture[]=[];
  const detachStorage:(()=>void)[]=[];
  const restores:(()=>void)[]=[];
  const enabled={value:false};
  let installed=false,used=false,closing:Promise<void>|undefined;
  async function retire(){
    const failures:unknown[]=[];
    for(const restore of [...restores,...textures.map(texture=>()=>texture.dispose())]){
      try{restore();}catch(error){failures.push(error);}
    }
    if(used&&'fenceSync' in gl){
      try{await completeDetailCommands(gl);}catch(error){failures.push(error);}
    }
    for(const detach of detachStorage){
      try{detach();}catch(error){failures.push(error);}
    }
    if(failures.length)throw new AssetReleaseUnconfirmedError({cause:new AggregateError(failures)});
    textures.length=0;
    detachStorage.length=0;
    restores.length=0;
    release();
  }
  try{
    for(const {row} of layouts)for(const projection of row.projection){
      const copy=new Uint8Array(projection.bytes);
      if(hex(new Uint8Array(await crypto.subtle.digest('SHA-256',copy)))!==projection.sha256||!bindingsCurrent())return;
      if(row===selected.row){
        const texture=new three.DataTexture(copy,projection.width,projection.height,three.RGBAFormat,three.UnsignedByteType);
        texture.colorSpace=three.NoColorSpace;texture.flipY=false;texture.unpackAlignment=1;texture.generateMipmaps=false;
        texture.minFilter=texture.magFilter=three.NearestFilter;texture.needsUpdate=true;textures.push(texture);
        const image=texture.image;
        detachStorage.push(()=>{if(image.data===copy)image.data=null;});
      }
    }
    const generation='owned-static-depth-r186-'+nextReceiverKey++;
    const readiness:(()=>boolean)[]=[];
    for(const [material,definitions] of receiverSlots){
      const before=material.onBeforeCompile,oldKey=material.customProgramCacheKey;
      if(oldKey!==three.Material.prototype.customProgramCacheKey||
        before!==three.Material.prototype.onBeforeCompile&&!hasDiffuseFloorReferenceEnvironmentHook(material))return;
      // Flat shading still uses the mesh's transformed vertex normal for
      // stock shadow bias. Its derivative lighting normal is independent.
      const flatStock=byMaterial.get(material)?.flatShading;
      if(flatStock&&(!three.ShaderChunk.shadowmap_vertex.includes(
        'transformNormalByInverseViewMatrix( transformedNormal, viewMatrix )')||
        !three.ShaderChunk.normal_fragment_begin.includes('#ifdef FLAT_SHADED')))return;
      const cache=()=>renderer.shadowMap.enabled?generation+'-live':generation;
      const uniforms:Record<string,Three.IUniform>={exBakedDepthEnabled:enabled};
      for(const {uniform:i} of definitions){
        const row=selected.row.projection[i]!;
        const texture=textures[i]!;
        const sampler:Three.IUniform<Three.DataTexture|null>={value:texture};
        uniforms['exBakedDepth'+i]=sampler;
        // The renderer can retain this value object in its material cache.
        restores.push(()=>{if(sampler.value===texture)sampler.value=null;});
        uniforms['exBakedMatrix'+i]={value:new three.Matrix4().fromArray(row.clipFromWorld)};
        uniforms['exBakedNormalBias'+i]={value:row.normalBias};
        uniforms['exBakedPolicy'+i]={value:new three.Vector3(row.bias,row.radius,row.intensity)};
      }
      let applied=false;
      const hook:Three.Material['onBeforeCompile']=(shader,actual)=>{
        before.call(material,shader,actual);
        if(actual!==renderer)return;
        // r186 keeps one uniform dictionary per material across its cached
        // programs. Stock-only compiles keep the same owned uniform objects.
        Object.assign(shader.uniforms,uniforms);
        const normal=shader.vertexShader.indexOf('#include <defaultnormal_vertex>');
        const projection=shader.vertexShader.indexOf('#include <project_vertex>');
        if(!actual.shadowMap.enabled&&(!flatStock||normal>=0&&normal<projection)&&
          applyOwnedDepthVisibilityShader(shader,three.ShaderChunk.lights_fragment_begin,definitions)){
          applied=true;used=true;
        }
      };
      restores.push(()=>{
        const held=material.onBeforeCompile===hook||material.customProgramCacheKey===cache;
        if(material.onBeforeCompile===hook)material.onBeforeCompile=before;
        if(material.customProgramCacheKey===cache)material.customProgramCacheKey=oldKey;
        if(held)material.needsUpdate=true;
      });
      material.onBeforeCompile=hook;material.customProgramCacheKey=cache;material.needsUpdate=true;
      readiness.push(()=>{
        if(!applied||material.onBeforeCompile!==hook||material.customProgramCacheKey!==cache)return false;
        const state=renderer.properties.get(material) as {
          uniforms?:Record<string,Three.IUniform>;
          currentProgram?:{cacheKey?:string;program?:WebGLProgram};
        }|undefined;
        const program=state?.currentProgram?.program;
        return !!program&&state?.currentProgram?.cacheKey?.endsWith(','+generation)===true&&
          Object.entries(uniforms).every(([key,value])=>state.uniforms?.[key]===value)&&gl.isProgram(program)&&
          gl.getProgramParameter(program,gl.LINK_STATUS)===true&&
          gl.getUniformLocation(program,'exBakedDepthEnabled')!==null&&
          definitions.every(({uniform})=>['Depth','Policy','Matrix','NormalBias'].every(name=>
            gl.getUniformLocation(program,'exBaked'+name+uniform)!==null));
      });
    }
    if(!bindingsCurrent())return;
    installed=true;
    return {
      prepareFrame(actualScene:Three.Scene,actualCamera:Three.Camera) {
        enabled.value=!closing&&actualScene===scene&&actualCamera===camera&&
          !renderer.shadowMap.enabled&&!renderer.shadowMap.needsUpdate&&
          noLiveShadowMaps()&&
          bindingsCurrent()&&readiness.every(ready=>ready());
        return enabled.value;
      },
      dispose(){
        enabled.value=false;
        return closing??=retire();
      },
    };
  }finally{
    if(!installed)await retire();
  }
}


/** Install the resources and hand the ordinary render loop a fail-closed
 * frame switch. The caller supplies independently bound input and flushes
 * the live pass whenever beforeFrame returns false. */
export async function installOwnedStaticShadowReceiverFrames(
  ...[three,renderer,scene,camera,owner,input,live,reportUnconfirmed]:[
    ...Parameters<typeof installOwnedStaticShadowReceivers>,
    live:Parameters<typeof ownStaticShadowReceiverFrames>[0],
    reportUnconfirmed:Parameters<typeof ownStaticShadowReceiverFrames>[3],
  ]
) {
  const receiver=await installOwnedStaticShadowReceivers(three,renderer,scene,camera,owner,input);
  if(!receiver)return;
  return ownStaticShadowReceiverFrames(live,{
    prepareFrame:()=>receiver.prepareFrame(scene,camera),
    dispose:receiver.dispose,
  },()=>{renderer.compile(scene,camera);},reportUnconfirmed);
}
