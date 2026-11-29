// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import {describe, expect, it} from 'vitest';
import {createStaticShadowRealization, observeStaticShadowRoots} from './static-shadow-realization';
import type {MountedStaticShadowDepthRequest} from './static-shadow-mounted-depth';

const panel = {key: 'surface/floor', branch: 'surface-panels'};
const shell = {key: 'surface/wall', branch: 'architectural-finish'};

describe('static shadow producer roles', () => {
  it('hands a projection request to only one current mounted owner', () => {
    const source={}, signal=new AbortController();
    let current=true;
    const request={signal:signal.signal} as MountedStaticShadowDepthRequest;
    const scope=createStaticShadowRealization(source,[panel],()=>current,undefined,request);
    expect(scope.takeDepthRequest()).toBeUndefined();
    scope.attach(source,()=>true);
    current=false;
    expect(scope.takeDepthRequest()).toBeUndefined();
    current=true;
    expect(scope.takeDepthRequest()).toBe(request);
    expect(scope.takeDepthRequest()).toBeUndefined();
    signal.abort();
    const aborted=createStaticShadowRealization(source,[panel],()=>true,undefined,request);
    aborted.attach(source,()=>true);
    expect(aborted.takeDepthRequest()).toBeUndefined();
  });
  it('waits for every independently declared role in declaration order', () => {
    const source = {};
    const scope = createStaticShadowRealization(source, [panel, shell], () => true);
    const register = scope.attach(source, () => true)!;
    const wall = new three.Mesh();
    register(shell, () => [wall]);
    expect(scope.read()).toBeUndefined();
    const floor = new three.Mesh();
    register(panel, () => [floor]);
    expect(scope.read()).toEqual([{...panel, roots: [floor]}, {...shell, roots: [wall]}]);
  });

  it('refuses unresolved, unexpected, duplicate and wrong-branch outcomes', () => {
    const source = {}, root = new three.Mesh();
    const unresolved = createStaticShadowRealization(source, [shell], () => true);
    unresolved.attach(source, () => true)!(shell, () => []);
    expect(unresolved.read()).toBeUndefined();
    for (const wrong of [panel, {...shell, branch: 'surface-panels'}, shell]) {
      const scope = createStaticShadowRealization(source, [shell], () => true);
      const register = scope.attach(source, () => true)!;
      register(shell, () => [root]);
      register(wrong, () => [new three.Mesh()]);
      expect(scope.read()).toBeUndefined();
    }
    const duplicateRoot = createStaticShadowRealization(source, [panel, shell], () => true);
    const register = duplicateRoot.attach(source, () => true)!;
    register(panel, () => [root]);
    register(shell, () => [root]);
    expect(duplicateRoot.read()).toBeUndefined();
  });

  it('observes the exact producer meshes and rejects removed, replaced or extra roots', () => {
    const group = new three.Group();
    const mesh = new three.Mesh(new three.PlaneGeometry(2, 2), new three.MeshStandardMaterial());
    const another = new three.Mesh();
    group.add(mesh);
    const read = observeStaticShadowRoots(three, group, () => group.children);
    expect(read()).toEqual([mesh]);
    group.add(another);
    expect(read()).toBeUndefined();
    group.remove(mesh);
    expect(read()).toBeUndefined();
    group.remove(another);
    group.add(mesh);
    mesh.visible = false;
    expect(read()).toBeUndefined();
    mesh.geometry.dispose();
    mesh.material.dispose();
  });

  it('binds one exact source identity and rechecks owner and mount during read', () => {
    const source = {}, mesh = new three.Mesh();
    const wrong = createStaticShadowRealization(source, [panel], () => true);
    expect(wrong.attach({}, () => true)).toBeUndefined();
    expect(wrong.read()).toBeUndefined();
    let mounted = true;
    const unmounted = createStaticShadowRealization(source, [panel], () => true);
    unmounted.attach(source, () => mounted)!(panel, () => [mesh]);
    expect(unmounted.read()).toHaveLength(1);
    mounted = false;
    expect(unmounted.read()).toBeUndefined();
    let ownerCurrent = true;
    const stale = createStaticShadowRealization(source, [panel], () => ownerCurrent);
    stale.attach(source, () => true)!(panel, () => {
      ownerCurrent = false;
      return [mesh];
    });
    expect(stale.read()).toBeUndefined();
  });
});
