// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import {expect,test} from 'vitest';
import {applyOwnedDepthVisibilityShader} from './static-shadow-receiver-shader';

function shader() {
 const sources=three.ShaderLib.physical;
 return {vertexShader:sources.vertexShader,fragmentShader:sources.fragmentShader,uniforms:{}} as
   Parameters<three.MeshStandardMaterial['onBeforeCompile']>[0];
}

test('owned sample shader augments only the selected stock direct slots and keeps live shadows',()=>{
 const value=shader(),chunk=three.ShaderChunk.lights_fragment_begin;
 expect(applyOwnedDepthVisibilityShader(value,chunk,[{kind:'spot',index:2,uniform:0},{kind:'directional',index:1,uniform:1}])).toBe(true);
 expect(value.vertexShader).toContain('transformNormalByInverseViewMatrix(transformedNormal,viewMatrix)');
 expect(three.ShaderChunk.shadowmap_vertex).toContain('transformNormalByInverseViewMatrix( transformedNormal, viewMatrix )');
 expect(value.vertexShader.indexOf('#include <defaultnormal_vertex>')).toBeLessThan(value.vertexShader.indexOf('vec3 exBakedWorldNormal'));
 expect(value.fragmentShader).toContain('#include <normal_fragment_begin>');
 expect(three.ShaderChunk.normal_fragment_begin).toContain('#ifdef FLAT_SHADED');
 expect(value.fragmentShader).toContain('unpackRGBAToDepth(texelFetch');
 expect(value.fragmentShader).toContain('#ifndef USE_SHADOWMAP\n#if UNROLLED_LOOP_INDEX == 2');
 expect(value.fragmentShader).toContain('#ifndef USE_SHADOWMAP\n#if UNROLLED_LOOP_INDEX == 1');
 expect(value.fragmentShader).toContain('getShadow( spotShadowMap');
 expect(value.fragmentShader).toContain('getShadow( directionalShadowMap');
 expect(value.fragmentShader.split('directLight.color *= exDepthVisibility')).toHaveLength(3);
});

test('a changed stock chunk refuses the entire composition',()=>{
 const value=shader(),before=value.fragmentShader;
 const changed=three.ShaderChunk.lights_fragment_begin.replace('spotLightShadow = spotLightShadows[ i ];','');
 expect(applyOwnedDepthVisibilityShader(value,changed,[{kind:'spot',index:0,uniform:0}])).toBe(false);
 expect(value.fragmentShader).toBe(before);
});

test('duplicate bindings for one direct slot refuse instead of attenuating it twice',()=>{
 const value=shader(),before=value.fragmentShader;
 expect(applyOwnedDepthVisibilityShader(value,three.ShaderChunk.lights_fragment_begin,[
   {kind:'spot',index:0,uniform:0},{kind:'spot',index:0,uniform:1},
 ])).toBe(false);
 expect(value.fragmentShader).toBe(before);
});
