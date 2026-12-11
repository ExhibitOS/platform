// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import {expect,it,vi} from 'vitest';
import {ordinaryShadowViewportCurrent,prepareOrdinaryShadowViewport} from './ordinary-shadow-viewport';

function rendererFor(ratio:number,options:{custom?:boolean;offscreen?:boolean;scissor?:boolean}={}){
 const size=new three.Vector2(1001,591);
 const logical=new three.Vector4(0,0,options.custom?500:size.x,size.y);
 const target=options.offscreen?new three.WebGLRenderTarget(1,1):null;
 const pixels=size.clone().multiplyScalar(ratio).floor();
 const active=logical.clone().multiplyScalar(ratio).round();
 const restore=vi.fn(()=>{active.set(0,0,pixels.x,pixels.y);});
 const renderer={xr:{isPresenting:false},getRenderTarget:()=>target,getScissorTest:()=>options.scissor===true,
  getSize:(into:three.Vector2)=>into.copy(size),getViewport:(into:three.Vector4)=>into.copy(logical),
  getPixelRatio:()=>ratio,getDrawingBufferSize:(into:three.Vector2)=>into.copy(pixels),
  getCurrentViewport:(into:three.Vector4)=>into.copy(active),setRenderTarget:restore,
  getContext:()=>({drawingBufferWidth:pixels.x,drawingBufferHeight:pixels.y,isContextLost:()=>false}),
 } as unknown as three.WebGLRenderer;
 return {renderer,active,restore};
}

it('restores the fractional default target to the exact physical framebuffer',()=>{
 const {renderer,active,restore}=rendererFor(.75);
 expect(ordinaryShadowViewportCurrent(three,renderer)).toBe(false);
 expect(prepareOrdinaryShadowViewport(three,renderer)).toBe(true);
 expect(restore).toHaveBeenCalledExactlyOnceWith(null);
 expect(active.toArray()).toEqual([0,0,750,443]);
 expect(ordinaryShadowViewportCurrent(three,renderer)).toBe(true);
});

it('leaves the already exact integer viewport alone',()=>{
 const {renderer,restore}=rendererFor(1);
 expect(prepareOrdinaryShadowViewport(three,renderer)).toBe(true);
 expect(restore).not.toHaveBeenCalled();
});

it.each(['custom','offscreen','scissor'] as const)('leaves a %s draw with its original owner',mode=>{
 const {renderer,restore}=rendererFor(.75,{[mode]:true});
 expect(prepareOrdinaryShadowViewport(three,renderer)).toBe(false);
 expect(restore).not.toHaveBeenCalled();
});
