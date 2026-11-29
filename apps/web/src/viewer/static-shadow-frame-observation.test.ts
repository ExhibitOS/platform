// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import {expect,it,vi} from 'vitest';
import {observeLiveShadowFrame} from './static-shadow-frame-observation';

it('separates allocated live maps from current depth submissions',()=>{
  const scene=new three.Scene();
  const spot=new three.SpotLight(),camera=new three.PerspectiveCamera();
  const material=new three.MeshBasicMaterial();
  const mesh=new three.Mesh(new three.BufferGeometry(),material),original=vi.fn();
  const renderer={renderBufferDirect:original} as unknown as three.WebGLRenderer;
  scene.add(spot,mesh);
  const dirty=observeLiveShadowFrame(three,renderer,scene,()=>{
    spot.shadow.map=new three.WebGLRenderTarget(2,2);
    // Three r186 passes null for the internal shadow draw despite the public type.
    Reflect.apply(renderer.renderBufferDirect,renderer,[spot.shadow.camera,null,mesh.geometry,material,mesh,null]);
    Reflect.apply(renderer.renderBufferDirect,renderer,[camera,scene,mesh.geometry,material,mesh,null]);
  });
  expect(dirty).toEqual({liveMaps:1,liveMapPasses:0,liveDepthSubmissions:1});
  expect(observeLiveShadowFrame(three,renderer,scene,()=>{}))
    .toEqual({liveMaps:1,liveMapPasses:0,liveDepthSubmissions:0});
  spot.shadow.map?.dispose();spot.shadow.map=null;
  expect(observeLiveShadowFrame(three,renderer,scene,()=>{}))
    .toEqual({liveMaps:0,liveMapPasses:0,liveDepthSubmissions:0});
  expect(renderer.renderBufferDirect).toBe(original);
  expect(original).toHaveBeenCalledTimes(2);
});
