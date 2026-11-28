// SPDX-License-Identifier: AGPL-3.0-or-later
import {describe, expect, it} from 'vitest';
import * as three from 'three';
import {resolveDirectLightSlots} from './direct-light-slots';

describe('direct light slots', () => {
  it('matches each r186 uniform array with unbound lights, gobos and stable ties', () => {
    const scene = new three.Scene();
    const camera = new three.PerspectiveCamera();
    const plainSpot = new three.SpotLight();
    const gobo = new three.SpotLight();
    const casters = [new three.SpotLight(), new three.SpotLight()];
    const casterWithGobo = new three.SpotLight();
    const plainDirection = new three.DirectionalLight();
    const shadowDirection = new three.DirectionalLight();
    casterWithGobo.castShadow = shadowDirection.castShadow = true;
    for (const light of casters) light.castShadow = true;
    gobo.map = casterWithGobo.map = new three.Texture();
    scene.add(plainSpot, plainDirection, casters[0]!, gobo, casters[1]!, shadowDirection, casterWithGobo);
    const bindings = [
      {sourceId: 'gobo', kind: 'spot', light: gobo},
      {sourceId: 'second-caster', kind: 'spot', light: casters[1]!},
      {sourceId: 'plain-dir', kind: 'directional', light: plainDirection},
      {sourceId: 'first-caster', kind: 'spot', light: casters[0]!},
      {sourceId: 'shadow-dir', kind: 'directional', light: shadowDirection},
      {sourceId: 'plain-spot', kind: 'spot', light: plainSpot},
    ] as const;
    const indices = () => resolveDirectLightSlots(three, scene, camera, bindings)?.map(row => row.index);
    expect(indices()).toEqual([3, 2, 1, 1, 0, 4]);
    casterWithGobo.castShadow = false;
    expect(indices()).toEqual([2, 1, 1, 0, 0, 4]);
  });

  it('rejoins actual visibility and camera layers without pruning children of off-layer groups', () => {
    const scene = new three.Scene();
    const camera = new three.PerspectiveCamera();
    const group = new three.Group();
    group.layers.set(1);
    const light = new three.SpotLight();
    group.add(light);
    scene.add(group);
    const bindings = [{sourceId: 'spot', kind: 'spot', light}] as const;
    const resolve = () => resolveDirectLightSlots(three, scene, camera, bindings);
    expect(resolve()?.[0]?.index).toBe(0);
    group.visible = false;
    expect(resolve()).toBeUndefined();
    group.visible = true;
    light.layers.set(2);
    expect(resolve()).toBeUndefined();
    camera.layers.enable(2);
    expect(resolve()?.[0]?.light).toBe(light);
    group.remove(light);
    expect(resolve()).toBeUndefined();
  });

  it('refuses ambiguous bindings and renderer-dependent visibility', () => {
    const scene = new three.Scene();
    const camera = new three.PerspectiveCamera();
    const light = new three.DirectionalLight(), other = new three.DirectionalLight();
    const row = {sourceId: 'direction', kind: 'directional', light} as const;
    scene.add(light, other);
    expect(resolveDirectLightSlots(three, scene, camera, [row, {...row, light: other}])).toBeUndefined();
    expect(resolveDirectLightSlots(three, scene, camera, [row, {...row, sourceId: 'alias'}])).toBeUndefined();
    expect(resolveDirectLightSlots(three, scene, camera, [{...row, kind: 'spot'}])).toBeUndefined();
    expect(resolveDirectLightSlots(three, scene, new three.ArrayCamera([camera]), [row])).toBeUndefined();
    const lod = new three.LOD();
    scene.add(lod);
    expect(resolveDirectLightSlots(three, scene, camera, [row])).toBeUndefined();
    lod.autoUpdate = false;
    expect(resolveDirectLightSlots(three, scene, camera, [row])?.[0]?.index).toBe(0);
  });
});
