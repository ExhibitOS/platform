// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import {ordinaryShadowViewportCurrent} from './ordinary-shadow-viewport';
import {fixtureEmissionUsesStockRenderHook} from '../fixture-emission';
import {hasDiffuseFloorReferenceEnvironmentHook} from './render-quality';
import {staticShadowArtworkReportIsStandard} from './static-shadow-mounted-draws';
import type {ReadLiveShadowHooks} from './shadows';

export function fittedRenderHooksCurrent(three:typeof Three,scene:Three.Scene,
  ownsShader:(material:Three.Material)=>boolean,readShadowHooks:ReadLiveShadowHooks,includeCompileMaterials=false,
){
  const stock=three.Object3D.prototype,stockMaterial=three.Material.prototype;
  if(scene.onBeforeRender!==stock.onBeforeRender||scene.onAfterRender!==stock.onAfterRender||
    scene.overrideMaterial!==null||scene.environment?.onUpdate||
    scene.background!==null&&!(scene.background instanceof three.Color))return false;
  const materials=new Set<Three.Material>(),geometry=new Set<Three.BufferGeometry>();
  let current=true;
  scene.traverseVisible(object=>{
    if(!current)return;
    const mesh=object instanceof three.Mesh?object:undefined;
    if(object.onBeforeRender!==stock.onBeforeRender&&(!mesh||!fixtureEmissionUsesStockRenderHook(mesh,stock.onBeforeRender))||
      object.onAfterRender!==stock.onAfterRender&&(!mesh||!staticShadowArtworkReportIsStandard(three,mesh))){
      current=false;return;
    }
    if(mesh){
      const hooks=readShadowHooks(mesh);
      if(hooks===false||!hooks&&(mesh.onBeforeShadow!==stock.onBeforeShadow||mesh.onAfterShadow!==stock.onAfterShadow)){
        current=false;return;
      }
      if(mesh.customDepthMaterial)materials.add(mesh.customDepthMaterial);
      if(mesh.customDistanceMaterial)materials.add(mesh.customDistanceMaterial);
    }
    if(mesh instanceof three.InstancedMesh&&[mesh.instanceMatrix,mesh.instanceColor].some(attribute=>
      attribute&&attribute.onUploadCallback!==three.BufferAttribute.prototype.onUploadCallback)){
      current=false;return;
    }
    if(mesh instanceof three.SkinnedMesh&&mesh.skeleton.boneTexture?.onUpdate){
      current=false;return;
    }
    // r186 can upload light textures while setting an ordinary material's
    // uniforms. They are outside the material's own texture properties.
    const shadowMap=object instanceof three.SpotLight||object instanceof three.DirectionalLight||object instanceof three.PointLight
      ? object.shadow.map:undefined;
    if(object instanceof three.SpotLight&&object.map?.onUpdate||
      shadowMap?.texture.onUpdate||shadowMap?.depthTexture?.onUpdate){
      current=false;return;
    }
    if(object instanceof three.Mesh||object instanceof three.Line||object instanceof three.Points||object instanceof three.Sprite){
      if(object.geometry)geometry.add(object.geometry);
      for(const material of Array.isArray(object.material)?object.material:[object.material])materials.add(material);
    }
  });
  // r186 compile() uses traverse, rather than traverseVisible, for material
  // preparation, including program hooks on meshes hidden by an ancestor.
  if(includeCompileMaterials)scene.traverse(object=>{
    const mesh=object as Three.Mesh;
    if(mesh.isMesh||'isLine' in object&&object.isLine||'isPoints' in object&&object.isPoints||
      'isSprite' in object&&object.isSprite){
      if(mesh.material)for(const material of Array.isArray(mesh.material)?mesh.material:[mesh.material])materials.add(material);
    }
  });
  return current&&[...geometry].every(item=>[item.index,...Object.values(item.attributes),...Object.values(item.morphAttributes).flat()]
    .every(attribute=>!attribute||(attribute instanceof three.InterleavedBufferAttribute
      ? attribute.data.onUploadCallback===three.InterleavedBuffer.prototype.onUploadCallback
      : attribute.onUploadCallback===three.BufferAttribute.prototype.onUploadCallback)))&&
    [...materials].every(material=>!(material instanceof three.ShaderMaterial)&&
      material.onBeforeRender===stockMaterial.onBeforeRender&&
      (material.onBeforeCompile===stockMaterial.onBeforeCompile&&material.customProgramCacheKey===stockMaterial.customProgramCacheKey||
        hasDiffuseFloorReferenceEnvironmentHook(material)||ownsShader(material))&&
      !Object.values(material).some(value=>value instanceof three.Texture&&value.onUpdate));
}


type DirectDraw=Three.WebGLRenderer['renderBufferDirect'];
type RendererDraw=Parameters<DirectDraw>;
// r186 uses a null group for an ungrouped draw; its declaration omits null.
export type FittedDirectDraw=[...draw:RendererDraw extends [...infer Draw,unknown]?Draw:never,
  group:RendererDraw[5]|null];
type FittedFrameResult=Readonly<{mode:'baked'|'live'|'blocked'|'unstaged';validationDraws:0|1}>;

/** Keep the ordinary default framebuffer (including its stock output color
 * and sampling). The visibility fence covers this entire synchronous turn,
 * including an ordinary redraw if the candidate is refused. */
export function ownFittedDefaultFrame(three:typeof Three,renderer:Three.WebGLRenderer){
  // The pinned renderer creates only WebGL2 contexts. Validate the required
  // binding enums before observing either framebuffer below.
  const gl=renderer.getContext() as WebGL2RenderingContext;
  const canvas=renderer.domElement,style=canvas.style;
  const direct=renderer.renderBufferDirect,render=renderer.render,setTarget=renderer.setRenderTarget,clear=renderer.clear;
  const property='visibility';
  let active=false,poisoned=false;
  const defaultFramebuffer=()=>renderer.getContext()===gl&&!gl.isContextLost()&&renderer.getRenderTarget()===null&&
    renderer.getActiveCubeFace()===0&&renderer.getActiveMipmapLevel()===0&&
    typeof gl.DRAW_FRAMEBUFFER_BINDING==='number'&&typeof gl.READ_FRAMEBUFFER_BINDING==='number'&&
    gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING)===null&&gl.getParameter(gl.READ_FRAMEBUFFER_BINDING)===null;
  const fullFrameState=()=>!renderer.getScissorTest()&&!gl.isEnabled(gl.SCISSOR_TEST)&&
    renderer.autoClear&&renderer.autoClearColor&&renderer.autoClearDepth;
  const canStage=()=>{
    try{
      return !active&&!poisoned&&canvas.isConnected&&canvas.style===style&&
        style.getPropertyValue(property)!=='hidden'&&renderer.domElement===canvas&&
        renderer.renderBufferDirect===direct&&renderer.render===render&&renderer.setRenderTarget===setTarget&&
        renderer.clear===clear&&Object.getOwnPropertyDescriptor(renderer,'clear')?.writable===true&&
        Object.getOwnPropertyDescriptor(renderer,'renderBufferDirect')?.writable===true&&
        !renderer.xr.isPresenting&&defaultFramebuffer()&&fullFrameState();
    }catch{return false;}
  };
  return {
    canStage,
    present(scene:Three.Scene,camera:Three.Camera,current:()=>boolean,
      inspect:(draw:FittedDirectDraw)=>boolean|undefined,restoreLive:()=>boolean,
      hooksCurrent:()=>boolean,
    ):FittedFrameResult{
      if(!canStage()||!ordinaryShadowViewportCurrent(three,renderer)||!hooksCurrent()||gl.getError()!==gl.NO_ERROR)return {mode:'unstaged',validationDraws:0};
      const value=style.getPropertyValue(property),priority=style.getPropertyPriority(property);
      const concealed=()=>style.getPropertyValue(property)==='hidden'&&style.getPropertyPriority(property)==='important';
      let tracked=0,cleared=false,invalid=false,reveal=false,attempted:0|1=0;
      const hiddenState=()=>concealed()&&canvas.isConnected&&renderer.render===render&&
        renderer.setRenderTarget===setTarget&&defaultFramebuffer()&&ordinaryShadowViewportCurrent(three,renderer);
      const observeClear:typeof clear=function(this:Three.WebGLRenderer,...args){
        // Three's background sets write masks before delegating here. Check
        // actual GL state at the clear rather than the renderer's saved state.
        const [color=true,depth=true]=args;
        const defaultClear=this===renderer&&hiddenState()&&fullFrameState()&&color&&depth;
        const mask=defaultClear?gl.getParameter(gl.COLOR_WRITEMASK) as readonly boolean[]:undefined;
        const full=mask?.length===4&&mask.every(value=>value===true)&&
          gl.getParameter(gl.DRAW_BUFFER0)===gl.BACK&&gl.getParameter(gl.DEPTH_WRITEMASK)===true;
        clear.apply(this,args);
        if(full)cleared=true;
      };
      let bakedObservationActive=false;
      const observe:DirectDraw=function(this:Three.WebGLRenderer,...args){
        if(!bakedObservationActive){direct.apply(this,args);return;}
        if(this!==renderer||!bakedOwned()){invalid=true;direct.apply(this,args);return;}
        // A successful binding on a skipped draw is not evidence that a
        // receiver was submitted. Check the original renderer draw itself.
        const before=renderer.info.render.calls;
        direct.apply(this,args);
        const issued=Number.isSafeInteger(before)&&renderer.info.render.calls===before+1;
        if(!bakedOwned())invalid=true;
        if(this!==renderer||!hiddenState()||!fullFrameState()||!cleared||args[0]!==camera||args[1]!==scene){
          invalid=true;return;
        }
        const receipt=inspect(args);
        if(receipt===undefined)return;
        if(!receipt||!issued)invalid=true;
        else tracked++;
      };
      const directDescriptor=Object.getOwnPropertyDescriptor(renderer,'renderBufferDirect');
      const bakedDescriptor=directDescriptor?{...directDescriptor,value:observe}:undefined;
      const matchesDescriptor=(expected:PropertyDescriptor|undefined)=>{
        const actual=Object.getOwnPropertyDescriptor(renderer,'renderBufferDirect');
        return !!actual&&!!expected&&actual.value===expected.value&&actual.get===expected.get&&actual.set===expected.set&&
          actual.writable===expected.writable&&actual.configurable===expected.configurable&&actual.enumerable===expected.enumerable;
      };
      const bakedOwned=()=>matchesDescriptor(bakedDescriptor);
      const directOwned=()=>matchesDescriptor(directDescriptor);
      active=true;
      try{
        style.setProperty(property,'hidden','important');
        try{
          if(hiddenState()&&current()&&hooksCurrent()){
            renderer.clear=observeClear;
            if(!bakedDescriptor)throw Error('FITTED_DESCRIPTOR');
            if(!directOwned())throw Error('FITTED_DESCRIPTOR_CHANGED');
            Object.defineProperty(renderer,'renderBufferDirect',bakedDescriptor);
            bakedObservationActive=true;
            attempted=1;
            render.call(renderer,scene,camera);
            reveal=gl.getError()===gl.NO_ERROR&&bakedOwned()&&renderer.clear===observeClear&&
              tracked>0&&!invalid&&cleared&&hiddenState()&&fullFrameState()&&hooksCurrent()&&current();
          }
        }catch{/* An incomplete candidate never reaches presentation. */}
        finally{
          bakedObservationActive=false;
          if(bakedOwned()){
            try{Object.defineProperty(renderer,'renderBufferDirect',directDescriptor!);if(!directOwned())reveal=false;}
            catch{reveal=false;}
          }else reveal=false;
        }
        if(reveal)return {mode:'baked',validationDraws:0};
        try{
          const restored=restoreLive();
          if(restored&&hiddenState()&&fullFrameState()&&hooksCurrent()&&renderer.renderBufferDirect===direct&&
            (renderer.clear===clear||renderer.clear===observeClear)){
            cleared=false;
            renderer.clear=observeClear;
            render.call(renderer,scene,camera);
            reveal=gl.getError()===gl.NO_ERROR&&renderer.renderBufferDirect===direct&&renderer.clear===observeClear&&
              cleared&&hiddenState()&&fullFrameState()&&hooksCurrent();
            if(reveal)return {mode:'live',validationDraws:attempted};
          }
        }catch{/* Leave the canvas concealed when an ordinary overwrite is uncertain. */}
        poisoned=true;
        return {mode:'blocked',validationDraws:attempted};
      }finally{
        if(renderer.clear===observeClear)renderer.clear=clear;
        active=false;
        if(reveal&&concealed()){
          if(value)style.setProperty(property,value,priority);else style.removeProperty(property);
        }
      }
    },
  };
}

/** Read the renderer's actual packed sampler, restoring the active unit so
 * Three's own state cache still describes the context after this observation. */
export function fittedPackedSamplerCurrent(renderer:Three.WebGLRenderer,gl:WebGL2RenderingContext,
  program:WebGLProgram,uniform:string,texture:Three.DataTexture,
){
  if(renderer.getContext()!==gl||gl.isContextLost()||gl.getParameter(gl.CURRENT_PROGRAM)!==program)return false;
  const location=gl.getUniformLocation(program,uniform);
  if(!location)return false;
  const unit=gl.getUniform(program,location) as unknown;
  const limit=gl.getParameter(gl.MAX_COMBINED_TEXTURE_IMAGE_UNITS) as number;
  const native=(renderer.properties.get(texture) as {__webglTexture?:WebGLTexture}|undefined)?.__webglTexture;
  if(typeof unit!=='number'||!Number.isSafeInteger(unit)||unit<0||unit>=limit||!native||!gl.isTexture(native))return false;
  const active=gl.getParameter(gl.ACTIVE_TEXTURE) as number;
  if(!Number.isSafeInteger(active)||active<gl.TEXTURE0||active>=gl.TEXTURE0+limit)return false;
  try{
    gl.activeTexture(gl.TEXTURE0+unit);
    return gl.getParameter(gl.TEXTURE_BINDING_2D)===native;
  }finally{gl.activeTexture(active);}
}
