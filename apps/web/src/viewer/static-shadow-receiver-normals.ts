// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';

const domain = new TextEncoder().encode('exhibitos/static-shadow-receiver-normals/1\0');

function source(three: typeof Three, mesh: Three.Mesh) {
  const attribute = mesh.geometry.getAttribute('normal');
  if (!(attribute instanceof three.BufferAttribute) || !(attribute.array instanceof Float32Array) ||
      attribute.normalized || attribute.gpuType !== three.FloatType || attribute.itemSize !== 3 ||
      !attribute.count || attribute.count !== mesh.geometry.getAttribute('position')?.count ||
      attribute.array.length !== 3 * attribute.count) return;
  mesh.updateWorldMatrix(true, false);
  const world = mesh.matrixWorld.elements;
  const determinant = mesh.matrixWorld.determinantAffine();
  if (!world.every(Number.isFinite) || world[3] !== 0 || world[7] !== 0 || world[11] !== 0 || world[15] !== 1 ||
      !Number.isFinite(determinant) || determinant === 0) return;
  const affineNormal = new three.Matrix3().getNormalMatrix(mesh.matrixWorld).elements;
  if (!affineNormal.every(value => Number.isFinite(Math.fround(value)))) return;
  return {attribute, normals: attribute.array, world, affineNormal};
}

/** The detached producer pins original normals plus the affine normal transform.
 * The mounted receiver must match those independently expected bytes and keep
 * their registered attribute and world pose current until ordinary disposal. */
export async function bindStaticShadowReceiverNormals(
  three: typeof Three, mesh: Three.Mesh, current: () => boolean, charge: (bytes: number) => boolean,
) {
  if (!current()) return;
  const input = source(three, mesh);
  if (!input || input.normals.length > 0xffffffff) return;
  const headerBytes = domain.length + 4 + 9 * 8;
  const length = headerBytes + input.normals.byteLength;
  // Charge the serialized stream plus the retained normal and pose copies.
  if (!charge(length + input.normals.byteLength + 16 * 8)) return;
  const normals = input.normals.slice(), world = input.world.slice();
  const version = input.attribute.version;
  const bytes = new Uint8Array(length);
  bytes.set(domain);
  const view = new DataView(bytes.buffer);
  view.setUint32(domain.length, normals.length, true);
  input.affineNormal.forEach((value, i) => view.setFloat64(domain.length + 4 + i * 8, value || 0, true));
  const matrix = new three.Matrix3().fromArray(input.affineNormal), transformed = new three.Vector3();
  for (let i = 0; i < normals.length; i += 3) {
    const x = normals[i]!, y = normals[i + 1]!, z = normals[i + 2]!;
    transformed.set(x, y, z).applyMatrix3(matrix);
    const lengthSquared = Math.fround(Math.fround(transformed.x) ** 2 +
      Math.fround(transformed.y) ** 2 + Math.fround(transformed.z) ** 2);
    if (!Number.isFinite(lengthSquared) || lengthSquared < 2 ** -126) return;
    view.setFloat32(headerBytes + i * 4, x || 0, true);
    view.setFloat32(headerBytes + (i + 1) * 4, y || 0, true);
    view.setFloat32(headerBytes + (i + 2) * 4, z || 0, true);
  }
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const matches = () => {
    if (!current() || mesh.geometry.getAttribute('normal') !== input.attribute ||
        input.attribute.array !== input.normals || input.attribute.version !== version ||
        input.attribute.normalized || input.attribute.gpuType !== three.FloatType || input.attribute.itemSize !== 3 ||
        input.attribute.count * 3 !== normals.length || mesh.geometry.getAttribute('position')?.count !== input.attribute.count ||
        !normals.every((value, index) => value === input.normals[index])) return false;
    mesh.updateWorldMatrix(true, false);
    return world.every((value, index) => value === mesh.matrixWorld.elements[index]) && current();
  };
  if (matches()) return {
    sha256: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join(''), current: matches,
  };
}
