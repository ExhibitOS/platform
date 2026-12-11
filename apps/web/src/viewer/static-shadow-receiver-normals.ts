// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';

const domain = new TextEncoder().encode('exhibitos/static-shadow-receiver-normals/1\0');
const instancedDomain = new TextEncoder().encode('exhibitos/static-shadow-receiver-normals/2\0');
const minNormal = 2 ** -126;

function stockInstances(three: typeof Three, mesh: Three.InstancedMesh) {
  const attribute = mesh.instanceMatrix, count = mesh.count;
  if (mesh.constructor !== three.InstancedMesh || mesh.instanceColor || mesh.morphTexture ||
      !Number.isSafeInteger(count) || count < 1 || count > 1024 ||
      !(attribute instanceof three.InstancedBufferAttribute) || attribute.itemSize !== 16 ||
      attribute.meshPerAttribute !== 1 || attribute.normalized || attribute.gpuType !== three.FloatType ||
      attribute.count !== count || !(attribute.array instanceof Float32Array) ||
      attribute.array.length !== 16 * count) return;
  const values = attribute.array, version = attribute.version;
  return {values, count, current: (copy: Float32Array) => mesh.instanceMatrix === attribute &&
    mesh.count === count && !mesh.instanceColor && !mesh.morphTexture && attribute.version === version &&
    attribute.itemSize === 16 && attribute.meshPerAttribute === 1 && !attribute.normalized &&
    attribute.gpuType === three.FloatType && attribute.count === count && attribute.array === values &&
    copy.every((value, index) => value === values[index])};
}

function stockScales(instance: Float32Array) {
  const diagonal = [instance[0]!, instance[5]!, instance[10]!];
  const squared = diagonal.map(value => Math.fround(value * value));
  // The stock architectural boxes use only translation and positive axis
  // scales. r186 divides by the squared columns before transforming normals.
  if (!instance.every(Number.isFinite) || instance[15] !== 1 ||
      [1,2,3,4,6,7,8,9,11].some(index => instance[index] !== 0) ||
      diagonal.some(value => value <= 0) ||
      squared.some(value => !Number.isFinite(value) || value < minNormal)) return;
  return {diagonal, squared};
}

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
  scope?: 'architectural-instances',
) {
  if (!current()) return;
  const input = source(three, mesh);
  if (!input || input.normals.length > 0xffffffff) return;
  const instanced = mesh instanceof three.InstancedMesh;
  const instances = instanced && scope === 'architectural-instances' ? stockInstances(three, mesh) : undefined;
  // The admitted geometry is the stock 24-vertex BoxGeometry, with bounded
  // per-instance normal verification. Arbitrary instanced geometry stays out.
  if (instanced && (!instances || input.attribute.count !== 24)) return;
  const tag = instances ? instancedDomain : domain;
  const headerBytes = tag.length + 4 + 9 * 8, normalsEnd = headerBytes + input.normals.byteLength;
  const instanceBytes = instances?.values.byteLength ?? 0;
  const length = normalsEnd + (instances ? 4 + instanceBytes : 0);
  // Charge the serialized stream plus the retained normal and pose copies.
  if (!charge(length + input.normals.byteLength + 16 * 8 + instanceBytes)) return;
  const normals = input.normals.slice(), world = input.world.slice();
  const instanceCopy = instances?.values.slice();
  const version = input.attribute.version;
  const bytes = new Uint8Array(length);
  bytes.set(tag);
  const view = new DataView(bytes.buffer);
  view.setUint32(tag.length, normals.length, true);
  input.affineNormal.forEach((value, i) => view.setFloat64(tag.length + 4 + i * 8, value || 0, true));
  const matrix = new three.Matrix3().fromArray(input.affineNormal), transformed = new three.Vector3();
  const valid = (x: number, y: number, z: number) => {
    transformed.set(x, y, z).applyMatrix3(matrix);
    const lengthSquared = Math.fround(Math.fround(transformed.x) ** 2 +
      Math.fround(transformed.y) ** 2 + Math.fround(transformed.z) ** 2);
    return Number.isFinite(lengthSquared) && lengthSquared >= minNormal;
  };
  for (let i = 0; i < normals.length; i += 3) {
    const x = normals[i]!, y = normals[i + 1]!, z = normals[i + 2]!;
    if (!valid(x, y, z)) return;
    view.setFloat32(headerBytes + i * 4, x || 0, true);
    view.setFloat32(headerBytes + (i + 1) * 4, y || 0, true);
    view.setFloat32(headerBytes + (i + 2) * 4, z || 0, true);
  }
  if (instances && instanceCopy) {
    view.setUint32(normalsEnd, instances.count, true);
    for (let offset = 0; offset < instanceCopy.length; offset += 16) {
      const scales = stockScales(instanceCopy.subarray(offset, offset + 16));
      if (!scales) return;
      const scaled = (value: number, axis: number) =>
        Math.fround(Math.fround(value / scales.squared[axis]!) * scales.diagonal[axis]!);
      for (let i = 0; i < normals.length; i += 3) {
        if (!valid(scaled(normals[i]!, 0), scaled(normals[i + 1]!, 1), scaled(normals[i + 2]!, 2))) return;
      }
    }
    instanceCopy.forEach((value, index) => view.setFloat32(normalsEnd + 4 + index * 4, value || 0, true));
  }
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const matches = () => {
    if (!current() || mesh.geometry.getAttribute('normal') !== input.attribute ||
        input.attribute.array !== input.normals || input.attribute.version !== version ||
        input.attribute.normalized || input.attribute.gpuType !== three.FloatType || input.attribute.itemSize !== 3 ||
        input.attribute.count * 3 !== normals.length || mesh.geometry.getAttribute('position')?.count !== input.attribute.count ||
        !normals.every((value, index) => value === input.normals[index]) ||
        (instances && (!instanceCopy || !instances.current(instanceCopy)))) return false;
    mesh.updateWorldMatrix(true, false);
    return world.every((value, index) => value === mesh.matrixWorld.elements[index]) && current();
  };
  if (matches()) return {
    sha256: Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join(''), current: matches,
  };
}
