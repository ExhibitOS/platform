// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import {observeStaticShadowSubtree, type StaticShadowRoleStatus} from './static-shadow-realization';

export function observeStaticShadowPlacement(
  three: typeof Three,
  group: Three.Object3D,
  room: Three.Object3D,
  model: Three.Object3D,
  loadStatus: () => 'ready' | 'failed' | 'deferred',
) {
  let readAttached: (() => readonly Three.Mesh[] | undefined) | undefined;
  let rejected = false;
  const read = () => loadStatus() === 'ready' && !rejected ? readAttached?.() : undefined;
  return {
    attach(clone: Three.Object3D, current: () => boolean) {
      if (readAttached || rejected) {rejected = true;return;}
      const readMeshes = observeStaticShadowSubtree(three, clone);
      if (!readMeshes) {rejected = true;return;}
      const meshes = readMeshes();
      if (!meshes) {rejected = true;return;}
      clone.updateWorldMatrix(true, true);
      const matrices = meshes.map(mesh => mesh.matrixWorld.clone());
      if (matrices.some(matrix => matrix.elements.some(value => !Number.isFinite(value)))) {
        rejected = true;
        return;
      }
      readAttached = () => {
        if (!current() || !group.visible || !room.visible || room.parent !== model || group.parent !== room ||
          clone.parent !== group || group.children.length !== 1 || !readMeshes()) return;
        clone.updateWorldMatrix(true, true);
        if (meshes.every((mesh, index) => mesh.matrixWorld.equals(matrices[index]!))) return meshes;
      };
    },
    read,
    status(): StaticShadowRoleStatus {
      const status = loadStatus();
      if (status !== 'ready') return status;
      return read() ? 'verified' : 'failed';
    },
  };
}
