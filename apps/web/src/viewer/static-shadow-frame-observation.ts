// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';

/** Observe Three's live shadow targets and depth submissions for one ordinary
 * frame. Enable only in the existing staging diagnostics build. */
export function observeLiveShadowFrame(three:typeof Three,renderer:Three.WebGLRenderer,scene:Three.Scene,render:()=>void) {
  const lights:(Three.DirectionalLight|Three.SpotLight|Three.PointLight)[]=[];
  scene.traverse(object=>{
    if(object instanceof three.DirectionalLight||object instanceof three.SpotLight||object instanceof three.PointLight)
      lights.push(object);
  });
  const cameras=new Set<Three.Camera>(lights.map(light=>light.shadow.camera));
  const original=renderer.renderBufferDirect;
  let depthSubmissions=0;
  renderer.renderBufferDirect=function(...args){
    if(cameras.has(args[0])&&args[1]===null)depthSubmissions++;
    original.apply(this,args);
  };
  try{render();}finally{renderer.renderBufferDirect=original;}
  const maps=new Set<Three.RenderTarget>(), passes=new Set<Three.RenderTarget>();
  for(const {shadow} of lights){
    if(shadow.map)maps.add(shadow.map);
    if(shadow.mapPass)passes.add(shadow.mapPass);
  }
  return {liveMaps:maps.size,liveMapPasses:passes.size,liveDepthSubmissions:depthSubmissions};
}
