// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';

export type ReceiverShaderSlot = {kind:'spot'|'directional';index:number;uniform:number};
type Shader = Parameters<Three.Material['onBeforeCompile']>[0];

const stock = {
  spot: /#if defined\( USE_SHADOWMAP \) && \( UNROLLED_LOOP_INDEX < NUM_SPOT_LIGHT_SHADOWS \)\s+spotLightShadow = spotLightShadows\[ i \];[^#]+#endif/g,
  directional: /#if defined\( USE_SHADOWMAP \) && \( UNROLLED_LOOP_INDEX < NUM_DIR_LIGHT_SHADOWS \)\s+directionalLightShadow = directionalLightShadows\[ i \];[^#]+#endif/g,
};
const direct = '#include <lights_fragment_begin>';
const project = '#include <project_vertex>';
const common = '#include <common>';
const count = (text:string, needle:string) => text.split(needle).length-1;

const pcf = `
float exDepthCompare(sampler2D depths, vec2 uv, float comparisonDepth) {
  ivec2 size = textureSize(depths,0);
  vec2 position = uv * vec2(size) - 0.5;
  ivec2 p = ivec2(floor(position));
  ivec2 lo = clamp(p,ivec2(0),size-1);
  ivec2 hi = clamp(p+1,ivec2(0),size-1);
  vec2 f = fract(position);
  float a = step(comparisonDepth,unpackRGBAToDepth(texelFetch(depths,lo,0)));
  float b = step(comparisonDepth,unpackRGBAToDepth(texelFetch(depths,ivec2(hi.x,lo.y),0)));
  float c = step(comparisonDepth,unpackRGBAToDepth(texelFetch(depths,ivec2(lo.x,hi.y),0)));
  float d = step(comparisonDepth,unpackRGBAToDepth(texelFetch(depths,hi,0)));
  return mix(mix(a,b,f.x),mix(c,d,f.x),f.y);
}
float exDepthVisibility(sampler2D depths, vec4 clip, vec3 policy) {
  if (clip.w <= 0.0) return 1.0;
  vec3 coord = (clip.xyz / clip.w) * 0.5 + 0.5;
  float z = coord.z + policy.x;
  if (any(lessThan(coord.xy,vec2(0.0))) || any(greaterThan(coord.xy,vec2(1.0))) || z > 1.0) return 1.0;
  float phi = fract(52.9829189 * fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715)))) * PI2;
  float radius = policy.y / float(textureSize(depths,0).x);
  float sum = 0.0;
  for (int j=0;j<5;j++) {
    float r = sqrt((float(j)+0.5)/5.0);
    float theta = float(j)*2.399963229728653+phi;
    sum += exDepthCompare(depths,coord.xy + radius*r*vec2(cos(theta),sin(theta)),z);
  }
  return mix(1.0,sum*0.2,policy.z);
}`;

export function applyOwnedDepthVisibilityShader(shader:Shader, lightChunk:string, slots:readonly ReceiverShaderSlot[]) {
  if (!slots.length || count(shader.fragmentShader,direct)!==1 || count(shader.fragmentShader,common)!==1 ||
    count(shader.vertexShader,project)!==1 ||
    slots.some(({index,uniform})=>!Number.isSafeInteger(index)||index<0||!Number.isSafeInteger(uniform)||uniform<0)||
    new Set(slots.map(({kind,index})=>kind+':'+index)).size!==slots.length) return false;
  let lightSource = lightChunk;
  for (const kind of ['spot','directional'] as const) {
    const selected = slots.filter(slot=>slot.kind===kind);
    if (!selected.length) continue;
    if ([...lightSource.matchAll(stock[kind])].length!==1) return false;
    lightSource=lightSource.replace(stock[kind],block=>block+`
#ifndef USE_SHADOWMAP
${selected.map(({index,uniform})=>`#if UNROLLED_LOOP_INDEX == ${index}
if (exBakedDepthEnabled && directLight.visible) directLight.color *= exDepthVisibility(exBakedDepth${uniform},vExBakedClip${uniform},exBakedPolicy${uniform});
#endif`).join('\n')}
#endif`);
  }
  const used = [...new Set(slots.map(slot=>slot.uniform))];
  const packing = shader.fragmentShader.includes('#include <packing>')?'':'#include <packing>';
  const fragmentHeader = `uniform bool exBakedDepthEnabled;
${used.map(i=>`uniform sampler2D exBakedDepth${i}; uniform vec3 exBakedPolicy${i}; varying vec4 vExBakedClip${i};`).join('\n')}`;
  const vertexHeader = used.map(i=>`uniform mat4 exBakedMatrix${i}; uniform float exBakedNormalBias${i}; varying vec4 vExBakedClip${i};`).join('\n');
  shader.vertexShader = vertexHeader+'\n'+shader.vertexShader.replace(project,`${project}
vec3 exBakedWorldNormal = transformNormalByInverseViewMatrix(transformedNormal,viewMatrix);
vec4 exBakedPosition = vec4(transformed,1.0);
#ifdef USE_INSTANCING
exBakedPosition = instanceMatrix * exBakedPosition;
#endif
vec3 exBakedWorldPosition = (modelMatrix * exBakedPosition).xyz;
${used.map(i=>`vExBakedClip${i} = exBakedMatrix${i} * vec4(exBakedWorldPosition+exBakedWorldNormal*exBakedNormalBias${i},1.0);`).join('\n')}`);
  shader.fragmentShader = fragmentHeader+'\n'+shader.fragmentShader.replace(common,`${common}\n${packing}\n${pcf}`).replace(direct,lightSource);
  return true;
}
