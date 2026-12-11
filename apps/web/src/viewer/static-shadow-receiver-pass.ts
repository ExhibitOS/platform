// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {StaticShadowReceiverLighting} from './ceiling-fill';
import {resolveDirectLightSlots} from './direct-light-slots';
import {applyOwnedDepthVisibilityShader,type ReceiverShaderSlot} from './static-shadow-receiver-shader';
import {hasDiffuseFloorReferenceEnvironmentHook} from './render-quality';
import {completeDetailCommands} from './detail-command-completion';
import {AssetReleaseUnconfirmedError} from './loading';
import {reportPlaybackFrameFailure,type PlaybackFrameFailure,type PlaybackFrameFailureObserver} from './static-shadow-playback-refusal';
import {ownStaticShadowReceiverFrames} from './static-shadow-receiver-frame';
import {fittedPackedSamplerCurrent,type FittedDirectDraw} from './static-shadow-fitted-frame';
import {readStockPairedPortalBias} from '../workspace-furnishing/portal-pose';
import {staticShadowArtworkReportIsStandard,type FittedReceiverShaderOwner,type ShadowDrawPhase} from './static-shadow-mounted-draws';
import {bindStaticShadowReceiverNormals} from './static-shadow-receiver-normals';

type Quality = 'detailed'|'compact';
type Light = Parameters<typeof resolveDirectLightSlots>[3][number];
// current rechecks independently authorized draw geometry and pose. This pass
// separately joins the shared detached normal proof for each covered draw.
type Receiver = Readonly<{key:string;mesh:Three.Mesh;group:number|null;material:Three.MeshStandardMaterial;
  normalSha256:string;current:()=>boolean;fittedWall?:'structure'|'finish'}>;
type Projection = Readonly<{sourceId:string;width:number;height:number;bytes:Uint8Array;sha256:string;
  clipFromWorld:readonly number[];normalBias:number;bias:number;radius:number;intensity:number}>;
type Variant = Readonly<{quality:Quality;projection:readonly Projection[];
  edges:readonly {receiver:string;sourceId:string;status:'covered'|'outside'}[]}>;
type Owner = Readonly<{current:()=>boolean;reserve:(bytes:number)=>(()=>void)|undefined}>;
const hex = (bytes:Uint8Array) => [...bytes].map(value=>value.toString(16).padStart(2,'0')).join('');
const sha = /^[a-f0-9]{64}$/;
let nextReceiverKey = 0;
const receiverHooks=new WeakMap<Three.Material,{compile:Three.Material['onBeforeCompile'];key:Three.Material['customProgramCacheKey']}>();
export function ownsStaticShadowReceiverShader(material:Three.Material){
  const held=receiverHooks.get(material);
  return held!==undefined&&held.compile===material.onBeforeCompile&&held.key===material.customProgramCacheKey;
}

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

export function staticShadowReceiverLayout(receivers:readonly Receiver[],edges:Variant['edges']){
  if(!receivers.length)return;
  const covered=new Map<string,string[]>();
  for(const {receiver,sourceId,status} of edges){
    if(status!=='covered')continue;
    const values=covered.get(receiver)??[];
    values.push(sourceId);covered.set(receiver,values);
  }
  const byMaterial=new Map<Three.MeshStandardMaterial,{rows:Receiver[];sources:string[];flatShading:boolean}>();
  const groupsByMesh=new Map<Three.Mesh,Set<number|null>>();
  for(const row of receivers){
    const groups=groupsByMesh.get(row.mesh)??new Set<number|null>();
    if(!sha.test(row.normalSha256)||groups.has(row.group)||row.group!==null&&(!Number.isSafeInteger(row.group)||row.group<0))return;
    groups.add(row.group);groupsByMesh.set(row.mesh,groups);
    const sources=[...covered.get(row.key)??[]].sort(), group=byMaterial.get(row.material);
    if(group){
      if(group.sources.length!==sources.length||group.sources.some((id,i)=>id!==sources[i]))return;
      group.rows.push(row);
    }else byMaterial.set(row.material,{rows:[row],sources,flatShading:row.material.flatShading});
  }
  return byMaterial;
}

export function staticShadowReceiverMaterialUses(three:typeof Three,scene:Three.Scene,
  byMaterial:NonNullable<ReturnType<typeof staticShadowReceiverLayout>>,count:number,
){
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
  return complete&&seen.size===count;
}

/** The caller owns complete coverage, the settled scene/renderer leases and
 * the exact program specialization from a non-visible warm-up to draw.
 * A false prepareFrame requires ordinary live before any visible draw.
 * This controller never enables or suspends live shadows. */
export async function installOwnedStaticShadowReceivers(three:typeof Three,renderer:Three.WebGLRenderer,
  scene:Three.Scene,camera:Three.Camera,owner:Owner,input:Readonly<{
    quality:Quality;variants:readonly Variant[];lights:readonly Light[];receivers:readonly Receiver[];
    maxOwnedBytes:number;sceneCurrent?:(phase:ShadowDrawPhase,ownsShader?:FittedReceiverShaderOwner)=>boolean;
    fitted?:Readonly<{renderHooksCurrent:(compile?:boolean)=>boolean}>;
    receiverLighting?:(material:Three.Material)=>StaticShadowReceiverLighting|undefined;
    prepareReceiverLighting?:(materials:readonly Three.Material[])=>undefined|(()=>void);
    prepareLighting?:()=>void;
    lightingCurrent?:()=>boolean;
  }>) {
  const gl=renderer.getContext(), receivers=input.receivers.map(row=>({...row})), mountedLights=input.lights.map(row=>({...row}));
  const keys=new Set(receivers.map(row=>row.key)), lights=new Set(mountedLights.map(row=>row.sourceId));
  const variants=input.variants.map(variant=>({...variant,edges:variant.edges.map(edge=>({...edge})),
    projection:variant.projection.map(row=>({...row,clipFromWorld:[...row.clipFromWorld]}))}));
  if (input.fitted&&!input.sceneCurrent||!owner.current()||gl.isContextLost()||!('fenceSync' in gl)||three.REVISION!=='186'||!keys.size||keys.size!==input.receivers.length||
    !lights.size||lights.size!==input.lights.length||keys.has('')||lights.has('')||input.variants.length!==2||
    !input.variants.some(row=>row.quality==='detailed')||!input.variants.some(row=>row.quality==='compact')) return;
  const layouts=variants.map(row=>({row,edges:exactVariant(row,keys,lights,renderer.capabilities.maxTextureSize)}));
  if(layouts.some(layout=>!layout.edges))return;
  const selected=layouts.find(layout=>layout.row.quality===input.quality);
  if(!selected?.edges)return;

  if(!resolveDirectLightSlots(three,scene,camera,mountedLights))return;
  let slots:ReturnType<typeof resolveDirectLightSlots>;

  const byMaterial=staticShadowReceiverLayout(receivers,selected.row.edges);
  if(!byMaterial)return;
  const installedHooks=new Map<Three.Material,NonNullable<ReturnType<typeof receiverHooks.get>>>();
  const ownsHere=(material:Three.Material)=>{
    const held=installedHooks.get(material);
    return !!held&&receiverHooks.get(material)===held&&ownsStaticShadowReceiverShader(material);
  };
  type NormalReceipt=NonNullable<Awaited<ReturnType<typeof bindStaticShadowReceiverNormals>>>;
  const normals=new Map<Three.Mesh,NormalReceipt>();
  type FailureReason=PlaybackFrameFailure['reason'];
  const bindingFailure=(phase:ShadowDrawPhase):FailureReason|undefined=>{
    if(!owner.current())return 'owner';
    if(input.sceneCurrent?.(phase,input.fitted?ownsHere:undefined)===false)return 'mounted';
    if(input.lightingCurrent?.()===false)return 'lighting';
    if(gl.isContextLost()||renderer.xr.isPresenting||renderer.localClippingEnabled||renderer.clippingPlanes.length||
      renderer.capabilities.logarithmicDepthBuffer||renderer.capabilities.reversedDepthBuffer||
      camera.coordinateSystem!==three.WebGLCoordinateSystem||camera.reversedDepth)return 'renderer';
    const fresh=resolveDirectLightSlots(three,scene,camera,mountedLights);
    if(!fresh||slots&&fresh.some((row,i)=>row.index!==slots?.[i]?.index||
      row.light!==slots?.[i]?.light||row.sourceId!==slots?.[i]?.sourceId))return 'slots';
    for(const {rows,flatShading} of byMaterial.values())for(const row of rows){
      const {mesh,material,group,fittedWall}=row;
      const geometry=mesh.geometry;
      const stockWall=input.fitted&&fittedWall&&mesh.userData.architecturalFinish?.kind===fittedWall&&
        readStockPairedPortalBias(mesh,fittedWall);
      const stockInstance=stockWall&&mesh.constructor===three.InstancedMesh&&geometry.constructor===three.BoxGeometry;
      const normal=normals.get(mesh);
      if (!normal?.current()||normal.sha256!==row.normalSha256||!row.current()||mesh.constructor!==three.Mesh&&!stockInstance||!mesh.layers.test(camera.layers)||
        mesh.onBeforeRender!==three.Object3D.prototype.onBeforeRender||!staticShadowArtworkReportIsStandard(three,mesh)||
        'isInstancedBufferGeometry' in mesh.geometry&&mesh.geometry.isInstancedBufferGeometry||
        material.constructor!==three.MeshStandardMaterial||!material.visible||material.transparent||material.opacity!==1||
        material.alphaTest!==0||material.alphaHash||material.alphaToCoverage||material.alphaMap||material.wireframe||
        material.displacementMap||material.flatShading!==flatShading||!material.depthTest||!material.depthWrite||!material.colorWrite||
        material.stencilWrite||material.polygonOffset&&(!stockWall||stockWall==='grouped-unbiased')||material.clipShadows||material.clippingPlanes?.length||
        material.depthFunc!==three.LessEqualDepth||material.blending!==three.NormalBlending||
        Object.keys(mesh.geometry.morphAttributes).length||
        (group===null ? mesh.material!==material : !Array.isArray(mesh.material)||mesh.material[mesh.geometry.groups[group]?.materialIndex??-1]!==material))return 'receivers';
    }
    if(!staticShadowReceiverMaterialUses(three,scene,byMaterial,receivers.length))return 'material-use';
  };
  const receiverSlots=new Map<Three.MeshStandardMaterial,{
    lighting:StaticShadowReceiverLighting|undefined;
    definitions:{sourceId:string;uniform:number}[];
  }>();
  const stockPredecessor=(material:Three.Material)=>material.customProgramCacheKey===three.Material.prototype.customProgramCacheKey&&
    (material.onBeforeCompile===three.Material.prototype.onBeforeCompile||hasDiffuseFloorReferenceEnvironmentHook(material));
  const materialSources=[...byMaterial].filter(([,row])=>row.sources.length>0);
  if(!materialSources.length)return;
  const collectReceiverSlots=()=>{
    for(const [material,{sources}] of materialSources){
      const lighting=input.receiverLighting?.(material);
      if(!lighting&&!stockPredecessor(material))return false;
      const definitions:{sourceId:string;uniform:number}[]=[];
      for(const id of sources){
        const uniform=selected.row.projection.findIndex(row=>row.sourceId===id);
        if(uniform<0)return false;
        definitions.push({sourceId:id,uniform});
      }
      receiverSlots.set(material,{lighting,definitions});
    }
    return true;
  };
  if(!input.prepareReceiverLighting&&!collectReceiverSlots())return;

  // This verifies sample playback state. The owner alone can release the
  // ordinary controller's maps and arrange a non-visible program warm-up.
  const liveShadowFailure=():FailureReason|undefined=>{
    if(renderer.shadowMap.enabled||renderer.shadowMap.needsUpdate)return 'shadow-flags';
    let failure:FailureReason|undefined;
    scene.traverse(object=>{
      if(object instanceof three.SpotLight||object instanceof three.DirectionalLight||object instanceof three.PointLight){
        if(object.shadow.map!==null)failure??='resident-map';
        else if(object.shadow.mapPass!==null)failure??='resident-map-pass';
      }
    });
    return failure;
  };
  const allBytes=variants.flatMap(row=>row.projection).reduce((sum,row)=>sum+row.bytes.length,0);
  const allocation=2*allBytes;
  if(!Number.isSafeInteger(input.maxOwnedBytes)||!Number.isSafeInteger(allocation)||allocation>input.maxOwnedBytes)return;
  const reserved=owner.reserve(allocation);
  if(!reserved)return;
  const releases=[reserved];
  let charged=allocation;
  const chargeNormals=(bytes:number)=>{
    if(!Number.isSafeInteger(bytes)||bytes<1||bytes>input.maxOwnedBytes-charged)return false;
    const release=owner.reserve(bytes);
    if(!release)return false;
    charged+=bytes;releases.push(release);
    return true;
  };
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
    normals.clear();
    installedHooks.clear();
    releases.forEach(release=>release());
    releases.length=0;
  }
  try{
    for(const {mesh,normalSha256,current,fittedWall} of receivers){
      const found=normals.get(mesh)??await bindStaticShadowReceiverNormals(three,mesh,owner.current,chargeNormals,
        input.fitted&&fittedWall&&mesh instanceof three.InstancedMesh?'architectural-instances':undefined);
      if(!found||found.sha256!==normalSha256||!current())return;
      normals.set(mesh,found);
    }
    if(bindingFailure('live')!==undefined)return;
    for(const {row} of layouts)for(const projection of row.projection){
      const copy=new Uint8Array(projection.bytes);
      if(hex(new Uint8Array(await crypto.subtle.digest('SHA-256',copy)))!==projection.sha256||bindingFailure('live')!==undefined)return;
      if(row===selected.row){
        const texture=new three.DataTexture(copy,projection.width,projection.height,three.RGBAFormat,three.UnsignedByteType);
        texture.colorSpace=three.NoColorSpace;texture.flipY=false;texture.unpackAlignment=1;texture.generateMipmaps=false;
        texture.minFilter=texture.magFilter=three.NearestFilter;texture.needsUpdate=true;textures.push(texture);
        const image=texture.image;
        detachStorage.push(()=>{if(image.data===copy)image.data=null;});
      }
    }
    if(input.prepareReceiverLighting){
      const releaseLighting=input.prepareReceiverLighting(materialSources.map(([material])=>material));
      if(!releaseLighting)return;
      releases.push(releaseLighting);
      if(!collectReceiverSlots())return;
    }
    const generation='owned-static-depth-r186-'+nextReceiverKey++;
    const readiness:(()=>FailureReason|undefined)[]=[];
    const verifyDraw=new Map<Three.Material,()=>boolean>();
    const restoredHooks:(()=>boolean)[]=[];
    for(const [material,{lighting,definitions}] of receiverSlots){
      const before=material.onBeforeCompile,oldKey=material.customProgramCacheKey;
      if(lighting ? input.receiverLighting?.(material)!==lighting : !stockPredecessor(material))return;
      // Flat shading still uses the mesh's transformed vertex normal for
      // stock shadow bias. Its derivative lighting normal is independent.
      const flatStock=byMaterial.get(material)?.flatShading;
      if(flatStock&&(!three.ShaderChunk.shadowmap_vertex.includes(
        'transformNormalByInverseViewMatrix( transformedNormal, viewMatrix )')||
        !three.ShaderChunk.normal_fragment_begin.includes('#ifdef FLAT_SHADED')))return;
      const baseKey=oldKey.call(material);
      const cache=()=>generation+JSON.stringify([lighting?.key()??baseKey,renderer.shadowMap.enabled
        ? 'live'
        : definitions.map(({sourceId,uniform})=>{
          const slot=slots?.find(row=>row.sourceId===sourceId);
          return [slot?.kind,slot?.index,uniform];
        })]);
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
      let appliedKey:string|undefined;
      const hook:Three.Material['onBeforeCompile']=(shader,actual)=>{
        const lightingCurrent=lighting?.current()??true;
        if(actual===renderer&&!actual.shadowMap.enabled&&slots&&lightingCurrent&&
          material.onBeforeCompile===hook&&material.customProgramCacheKey===cache){
          const shaderSlots:ReceiverShaderSlot[]=[];
          for(const {sourceId,uniform} of definitions){
            const slot=slots.find(row=>row.sourceId===sourceId);
            if(slot)shaderSlots.push({kind:slot.kind,index:slot.index,uniform});
          }
          const inject=(draft:typeof shader,lighting:string)=>{
            const normal=draft.vertexShader.indexOf('#include <defaultnormal_vertex>');
            const projection=draft.vertexShader.indexOf('#include <project_vertex>');
            if(shaderSlots.length!==definitions.length||flatStock&&!(normal>=0&&normal<projection)||
              !applyOwnedDepthVisibilityShader(draft,lighting,shaderSlots))return false;
            Object.assign(draft.uniforms,uniforms);
            return true;
          };
          if(lighting?.compose(shader,actual,inject)){
            appliedKey=cache();
            used=true;
            return;
          }
          if(!lighting){
            const draft={...shader,uniforms:{...shader.uniforms}};
            before.call(material,draft,actual);
            if(inject(draft,three.ShaderChunk.lights_fragment_begin)){
              shader.fragmentShader=draft.fragmentShader;
              shader.vertexShader=draft.vertexShader;
              Object.assign(shader.uniforms,draft.uniforms);
              appliedKey=cache();
              used=true;
              return;
            }
          }
          appliedKey=undefined;
        }
        const ordinary=lightingCurrent?before:lighting?.fallback().onBeforeCompile;
        ordinary?.call(material,shader,actual);
      };
      restores.push(()=>{
        const held=material.onBeforeCompile===hook||material.customProgramCacheKey===cache;
        const retiredLighting=lighting&&!lighting.current()?lighting.fallback():undefined;
        if(material.onBeforeCompile===hook)material.onBeforeCompile=retiredLighting?.onBeforeCompile??before;
        if(material.customProgramCacheKey===cache)material.customProgramCacheKey=retiredLighting?.customProgramCacheKey??oldKey;
        if(receiverHooks.get(material)?.compile===hook)receiverHooks.delete(material);
        if(held)material.needsUpdate=true;
      });
      material.onBeforeCompile=hook;material.customProgramCacheKey=cache;material.needsUpdate=true;
      if(input.fitted)restoredHooks.push(()=>{
        const restored=lighting&&!lighting.current()?lighting.fallback():undefined;
        return material.onBeforeCompile===(restored?.onBeforeCompile??before)&&
          material.customProgramCacheKey===(restored?.customProgramCacheKey??oldKey);
      });
      const ownedHook={compile:hook,key:cache};
      receiverHooks.set(material,ownedHook);
      installedHooks.set(material,ownedHook);
      const ready=():FailureReason|undefined=>{
        if(appliedKey!==cache()||lighting&&!lighting.current()||material.onBeforeCompile!==hook||material.customProgramCacheKey!==cache)return 'shader-hook';
        const state=renderer.properties.get(material) as {
          uniforms?:Record<string,Three.IUniform>;
          currentProgram?:{cacheKey?:string;program?:WebGLProgram};
        }|undefined;
        const program=state?.currentProgram?.program;
        if(!program||state?.currentProgram?.cacheKey?.endsWith(','+cache())!==true)return 'cache-program';
        if(!Object.entries(uniforms).every(([key,value])=>state.uniforms?.[key]===value))return 'uniform-identity';
        if(!gl.isProgram(program))return 'cache-program';
        if(gl.getProgramParameter(program,gl.LINK_STATUS)!==true)return 'link';
        if(gl.getUniformLocation(program,'exBakedDepthEnabled')===null||
          !definitions.every(({uniform})=>['Depth','Policy','Matrix','NormalBias'].every(name=>
            gl.getUniformLocation(program,'exBaked'+name+uniform)!==null)))return 'location';
      };
      readiness.push(ready);
      if(input.fitted)verifyDraw.set(material,()=>{
        if(ready()!==undefined)return false;
        const program=(renderer.properties.get(material) as {currentProgram?:{program?:WebGLProgram}}).currentProgram?.program;
        if(!program||gl.getParameter(gl.CURRENT_PROGRAM)!==program)return false;
        const enabledLocation=gl.getUniformLocation(program,'exBakedDepthEnabled');
        return !!enabledLocation&&gl.getUniform(program,enabledLocation)===true&&definitions.every(({uniform})=>
          fittedPackedSamplerCurrent(renderer,gl,program,'exBakedDepth'+uniform,textures[uniform]!));
      });
    }
    if(bindingFailure('live')!==undefined)return;
    installed=true;
    return {
      ownsShader:input.fitted?ownsHere:undefined,
      fittedLiveReady:input.fitted?()=>!enabled.value&&restoredHooks.every(check=>check()):undefined,
      inspectFittedDraw:input.fitted?(...[actualCamera,actualScene,geometry,material,object,group]:FittedDirectDraw)=>{
        if(closing||!enabled.value||actualScene!==scene||actualCamera!==camera||renderer.getContext()!==gl||
          !owner.current()||gl.isContextLost())return false;
        const bound=byMaterial.get(material as Three.MeshStandardMaterial);
        if(!bound)return ownsStaticShadowReceiverShader(material)?false:undefined;
        const row=bound.rows.find(candidate=>candidate.mesh===object&&candidate.mesh.geometry===geometry&&
          (candidate.group===null?group===null:geometry.groups[candidate.group]===group));
        if(!row||!row.current())return false;
        if(!bound.sources.length)return undefined;
        return verifyDraw.get(material)?.()===true;
      }:undefined,
      pinProgramSlots(observer?:PlaybackFrameFailureObserver){
        let failure:FailureReason|undefined=closing?'controller':liveShadowFailure()??bindingFailure('baked');
        if(!failure){
          slots??=resolveDirectLightSlots(three,scene,camera,mountedLights);
          if(!slots)failure='slots';
        }
        if(failure)reportPlaybackFrameFailure(observer,'warm-up-pin',failure);
        return !failure;
      },
      prepareFrame(actualScene:Three.Scene,actualCamera:Three.Camera,
        phase:'prepare'|'after-lighting'='prepare',observer?:PlaybackFrameFailureObserver) {
        let failure:FailureReason|undefined=!slots||closing||actualScene!==scene||actualCamera!==camera
          ?'controller':liveShadowFailure()??bindingFailure('baked');
        if(!failure)for(const ready of readiness){
          failure=ready();
          if(failure)break;
        }
        enabled.value=failure===undefined;
        if(failure)reportPlaybackFrameFailure(observer,phase,failure);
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
  ...[three,renderer,scene,camera,owner,input,live,reportUnconfirmed,reportWarmUpRefusal,observer]:[
    ...Parameters<typeof installOwnedStaticShadowReceivers>,
    live:Parameters<typeof ownStaticShadowReceiverFrames>[0],
    reportUnconfirmed:Parameters<typeof ownStaticShadowReceiverFrames>[3],
    reportWarmUpRefusal?:Parameters<typeof ownStaticShadowReceiverFrames>[4],
    observer?:PlaybackFrameFailureObserver,
  ]
) {
  const receiver=await installOwnedStaticShadowReceivers(three,renderer,scene,camera,owner,input);
  if(!receiver)return;
  let reported=false;
  const reportOnce:PlaybackFrameFailureObserver|undefined=observer&&((failure)=>{
    if(reported)return;
    reported=true;
    observer(failure);
  });
  const frames=ownStaticShadowReceiverFrames(live,{
    canTransfer:(input.fitted||input.quality==='detailed')&&input.sceneCurrent ? ()=>input.sceneCurrent?.('live',receiver.ownsShader)!==false : undefined,
    prepareFrame:phase=>receiver.prepareFrame(scene,camera,phase,reportOnce),
    dispose:receiver.dispose,
  },()=>{
    input.prepareLighting?.();
    if(!receiver.pinProgramSlots(reportOnce))throw Error('STATIC_SHADOW_RECEIVER_SLOTS');
    try{
      if(input.fitted&&!input.fitted.renderHooksCurrent(true))throw Error('STATIC_SHADOW_FITTED_RENDER_HOOKS');
      renderer.compile(scene,camera);
    }catch(error){reportPlaybackFrameFailure(reportOnce,'warm-up-compile','exception');throw error;}
  },reportUnconfirmed,reportWarmUpRefusal,reportOnce);
  return {...frames,inspectFittedDraw:receiver.inspectFittedDraw,fittedLiveReady:receiver.fittedLiveReady};
}
