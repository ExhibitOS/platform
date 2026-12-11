// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';

type DirectLight = Three.SpotLight | Three.DirectionalLight;
type DirectLightKind = 'spot' | 'directional';
type LightBinding = Readonly<{sourceId: string; kind: DirectLightKind; light: DirectLight}>;
type DirectLightSlot = Readonly<LightBinding & {index: number}>;

function lightPriority(light: DirectLight) {
  return (light.castShadow ? 2 : 0) + ('map' in light && light.map ? 1 : 0);
}

// Three r186 WebGLLights sorts the entire list stably, then fills a separate
// uniform array for each kind. Sorting an individual kind gives the same order.
export function orderDirectLights<T extends DirectLight>(lights: readonly T[]) {
  return [...lights].sort((a, b) => lightPriority(b) - lightPriority(a));
}

// Resolve only the requested bindings. Visibility coverage and the authoritative
// identity of each binding are established by the caller before using these slots.
export function resolveDirectLightSlots(
  three: typeof Three,
  scene: Three.Scene,
  camera: Three.Camera,
  bindings: readonly LightBinding[],
): readonly DirectLightSlot[] | undefined {
  if ('isArrayCamera' in camera && camera.isArrayCamera) return;
  const spots: Three.SpotLight[] = [];
  const directionals: Three.DirectionalLight[] = [];
  let unsupported = false;
  scene.traverseVisible(object => {
    if (!object.layers.test(camera.layers)) return;
    // projectObject can change the visible hierarchy while it walks an auto LOD.
    if (object instanceof three.LOD && object.autoUpdate) unsupported = true;
    if (object instanceof three.SpotLight) spots.push(object);
    if (object instanceof three.DirectionalLight) directionals.push(object);
  });
  if (unsupported) return;

  const spotSlots = new Map(orderDirectLights(spots).map((light, index) => [light, index]));
  const directionalSlots = new Map(orderDirectLights(directionals).map((light, index) => [light, index]));
  const sources = new Set<string>();
  const mounted = new Set<DirectLight>();
  const slots: DirectLightSlot[] = [];
  for (const binding of bindings) {
    const {sourceId, kind, light} = binding;
    if (!sourceId || sources.has(sourceId) || mounted.has(light)) return;
    const index = kind === 'spot' && light instanceof three.SpotLight
      ? spotSlots.get(light)
      : kind === 'directional' && light instanceof three.DirectionalLight
        ? directionalSlots.get(light)
        : undefined;
    if (index === undefined) return;
    sources.add(sourceId);
    mounted.add(light);
    slots.push({sourceId, kind, light, index});
  }
  return slots;
}
