// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {Exhibition} from '@exhibitos/spec';
import {
  freezeCanonical, furnishingsFor, lightDetailsFor, stockSpotFixtureOrientation,
  validateStudioLightDetails, type StaticShadowRole, type StaticShadowSource, type StaticSpotProjectionMath,
} from '@exhibitos/studio-contract';

type Excluded = Extract<StaticShadowRole, {outcome: 'excluded'}>;
const branch = 'built-in-fixture';
const same = (actual: ArrayLike<number>, expected: readonly number[]) =>
  actual.length === expected.length && expected.every((value, index) => value === actual[index]);

/** The ordinary stock spot can is a visual surrogate under docs/light-details.md.
 * Admit only its exact two registered draws. Emission is verified independently. */
export async function planStaticShadowStockFixtures(
  three: typeof Three, document: Exhibition, source: StaticShadowSource, current: () => boolean, projectionMath?: StaticSpotProjectionMath,
) {
  if (three.REVISION !== '186' || !current() || !validateStudioLightDetails(document).valid) return;
  const replacements = new Set((furnishingsFor(document)?.bindings ?? [])
    .filter(binding => binding.hostKind === 'light').map(binding => binding.hostId.toLowerCase()));
  const stock = lightDetailsFor(document).filter(row => row.fixture !== 'none');
  if (stock.some(row => row.fixture !== 'spot-can' || replacements.has(row.lightId.toLowerCase()))) return;

  const body = new three.CylinderGeometry(.5, .5, 1, 12);
  const lens = new three.CircleGeometry(.5, 12);
  try {
    const streams = [body, lens].map(geometry => ({
      position: Array.from(geometry.getAttribute('position').array),
      index: Array.from(geometry.getIndex()!.array),
    }));
    const result = [];
    const ids = new Set<string>();
    for (const details of stock) {
      const id = details.lightId.toLowerCase();
      const light = document.lights.find(item => item.id.toLowerCase() === id);
      const room = light && document.rooms.find(item => item.id.toLowerCase() === light.roomId.toLowerCase());
      if (!current() || ids.has(id) || light?.type !== 'spot' || !room) return;
      ids.add(id);
      const key = 'light/' + id + '/fixture';
      const roomWorld = new three.Matrix4().compose(
        new three.Vector3(...room.transform.position), new three.Quaternion(...room.transform.rotation),
        new three.Vector3(...room.transform.scale),
      );
      const stockGroup = new three.Group();
      stockGroup.position.fromArray(light.transform.position);
      stockGroup.quaternion.fromArray(stockSpotFixtureOrientation(document, light, details, projectionMath));
      stockGroup.scale.fromArray(light.transform.scale);
      stockGroup.updateMatrix();
      const groupWorld = roomWorld.clone().multiply(stockGroup.matrix);
      const poses = [new three.Object3D(), new three.Object3D()];
      poses[0]!.rotation.x = Math.PI / 2;
      poses[0]!.scale.set(.12, .2, .12);
      poses[1]!.scale.set(.12 * .84, .12 * .84, 1);
      poses[1]!.position.z = -.2 / 2 - .001;
      poses[1]!.rotation.y = Math.PI;
      const worlds = poses.map(pose => {
        pose.updateMatrix();
        return groupWorld.clone().multiply(pose.matrix).toArray();
      });
      if ([...roomWorld.elements, ...groupWorld.elements, ...worlds.flat()].some(n => !Number.isFinite(n)) ||
          !groupWorld.determinantAffine()) return;

      const bytes = new TextEncoder().encode(freezeCanonical([
        'ordinary-static-shadow-stock-spot-can-visual-v1', source, key, branch,
        light, details, roomWorld.elements, groupWorld.elements, worlds, streams,
      ]));
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
      if (!current()) return;
      const proofSha256 = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
      const excluded: Excluded = {key, outcome: 'excluded', reason: 'nonblocking', proofSha256};
      result.push({
        role: {key, branch}, excluded,
        matches(roots: readonly Three.Mesh[]) {
          const group = roots[0]?.parent;
          if (!current() || !group || Object.getPrototypeOf(group) !== three.Group.prototype || !group.visible || group.userData.lightId !== light.id ||
              roots.length !== 2 || !group.parent?.visible || group.children.length !== 2 ||
              group.children.some((child, index) => child !== roots[index])) return false;
          group.updateWorldMatrix(true, false);
          if (!group.matrixWorld.equals(groupWorld) || !group.parent.matrixWorld.equals(roomWorld)) return false;
          return roots.every((mesh, i) => {
            const geometry = mesh.geometry, material = mesh.material;
            const indices = geometry.getIndex(), position = geometry.getAttribute('position');
            const expected = streams[i]!;
            mesh.updateWorldMatrix(false, false);
            return mesh.constructor === three.Mesh && mesh.parent === group && mesh.visible && !mesh.children.length &&
              mesh.userData.lightId === light.id && mesh.userData.exhibitosLightFixture === true &&
              !mesh.castShadow && !mesh.receiveShadow && !mesh.customDepthMaterial && !mesh.customDistanceMaterial &&
              material instanceof three.MeshStandardMaterial && material.constructor === three.MeshStandardMaterial &&
              material.visible && material.side === three.FrontSide && !material.transparent && material.opacity === 1 &&
              material.alphaTest === 0 && !material.alphaMap && !material.alphaHash && !material.alphaToCoverage &&
              !material.wireframe && !material.displacementMap && !material.clippingPlanes?.length &&
              Object.getPrototypeOf(geometry) === (i === 0 ? three.CylinderGeometry.prototype : three.CircleGeometry.prototype) &&
              !Object.keys(geometry.morphAttributes).length && geometry.drawRange.start === 0 &&
              geometry.drawRange.count === Infinity && indices instanceof three.BufferAttribute &&
              indices.array instanceof Uint16Array && indices.itemSize === 1 && !indices.normalized &&
              indices.count === expected.index.length &&
              position instanceof three.BufferAttribute && position.array instanceof Float32Array &&
              position.itemSize === 3 && !position.normalized && position.gpuType === three.FloatType &&
              position.count * 3 === expected.position.length &&
              same(indices.array, expected.index) && same(position.array, expected.position) &&
              same(mesh.matrixWorld.elements, worlds[i]!);
          }) && current();
        },
      });
    }
    if (current()) return result;
  } finally {
    body.dispose();
    lens.dispose();
  }
}
