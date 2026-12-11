// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';

function readDefaultFullViewport(three:typeof Three,renderer:Three.WebGLRenderer){
  if(three.REVISION!=='186'||renderer.xr.isPresenting||renderer.getRenderTarget()!==null||
    renderer.getScissorTest())return;
  const {x:width,y:height}=renderer.getSize(new three.Vector2());
  const logical=renderer.getViewport(new three.Vector4());
  const ratio=renderer.getPixelRatio(),gl=renderer.getContext();
  if(logical.x!==0||logical.y!==0||logical.z!==width||logical.w!==height||
    !Number.isFinite(ratio)||ratio<=0||gl.isContextLost())return;
  const buffer=renderer.getDrawingBufferSize(new three.Vector2());
  if(!Number.isSafeInteger(buffer.x)||!Number.isSafeInteger(buffer.y)||buffer.x<=0||buffer.y<=0||
    buffer.x!==gl.drawingBufferWidth||buffer.y!==gl.drawingBufferHeight||
    buffer.x!==Math.floor(width*ratio)||buffer.y!==Math.floor(height*ratio))return;
  return {buffer,actual:renderer.getCurrentViewport(new three.Vector4()),
    full:new three.Vector4(0,0,buffer.x,buffer.y),logical,ratio};
}

export function prepareOrdinaryShadowViewport(three:typeof Three,renderer:Three.WebGLRenderer){
  try{
    const viewport=readDefaultFullViewport(three,renderer);
    if(!viewport)return false;
    if(viewport.actual.equals(viewport.full))return true;
    if(!viewport.actual.equals(viewport.logical.multiplyScalar(viewport.ratio).round()))return false;
    // r186 setViewport rounds, but restoring the default render target floors.
    // Establish the exact rectangle that a shadow pass will restore, while
    // retaining the logical viewport and the authored camera projection.
    renderer.setRenderTarget(null);
    const restored=readDefaultFullViewport(three,renderer);
    return restored!==undefined&&restored.actual.equals(viewport.full)&&restored.full.equals(viewport.full);
  }catch{return false;}
}

export function ordinaryShadowViewportCurrent(three:typeof Three,renderer:Three.WebGLRenderer){
  try{
    const viewport=readDefaultFullViewport(three,renderer);
    return viewport!==undefined&&viewport.actual.equals(viewport.full);
  }catch{return false;}
}
