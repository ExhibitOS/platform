// SPDX-License-Identifier: AGPL-3.0-or-later
import type {ObservedDraw,ObservedRole} from './static-shadow-mounted-draws';

type Matrix4 = readonly [
  number,number,number,number, number,number,number,number,
  number,number,number,number, number,number,number,number,
];
type CanonicalDraw = Readonly<{
  key: string;
  geometrySha256: string;
  worldFromLocal: Matrix4;
  material: ObservedDraw['material'];
  casts: boolean;
  receives: boolean;
}>;
type DrawnRole = Readonly<{key: string; outcome: 'drawn'; provenanceSha256: string; draws: readonly CanonicalDraw[]}>;
type CanonicalRole = DrawnRole | Readonly<{key: string; outcome: 'unresolved'}>;

const geometryDomain = new TextEncoder().encode('exhibitos/static-shadow-geometry/1\0');
const canonicalZero = (value: number) => value === 0 ? 0 : value;
const isSha256 = (value: string) => /^[a-f0-9]{64}$/.test(value);

function worldMatrix(values: readonly number[]): Matrix4 | undefined {
  if (values.length !== 16) return;
  const copy: number[] = [];
  for (let i=0;i<16;i++) {
    const value = values[i];
    if (!Object.hasOwn(values,i) || value === undefined || !Number.isFinite(value)) return;
    copy.push(canonicalZero(value));
  }
  if (copy[3] !== 0 || copy[7] !== 0 || copy[11] !== 0 || copy[15] !== 1) return;
  return copy as unknown as Matrix4;
}

function winding(matrix: Matrix4) {
  const [a,d,g,,b,e,h,,c,f,i] = matrix;
  return a*(e*i-f*h)-b*(d*i-f*g)+c*(d*h-e*g);
}

function sameMaterial(a: ObservedDraw['material'], b: ObservedDraw['material']) {
  const sides = ['front','back','double'];
  return a.mode === 'opaque' && b.mode === 'opaque' &&
    sides.includes(a.renderSide) && sides.includes(a.shadowSide) &&
    a.renderSide === b.renderSide && a.shadowSide === b.shadowSide;
}

export function staticShadowGeometryDigestBytes({positions,indices}:Pick<ObservedDraw,'positions'|'indices'>) {
  if (!(positions instanceof Float32Array) || !(indices instanceof Uint32Array) ||
    !positions.length || positions.length % 3 || !indices.length || indices.length % 3 ||
    positions.length > 0xffffffff || indices.length > 0xffffffff) return;
  const length = geometryDomain.length + 8 + positions.byteLength + indices.byteLength;
  if (length <= 0xffffffff) return length;
}

export async function staticShadowGeometrySha256(
  draw: Pick<ObservedDraw,'positions'|'indices'>,
  charge: (bytes: number) => boolean,
) {
  const length = staticShadowGeometryDigestBytes(draw);
  if (!length || !charge(length)) return;
  const {positions,indices} = draw;
  const bytes = new Uint8Array(length);
  bytes.set(geometryDomain);
  const view = new DataView(bytes.buffer);
  let offset = geometryDomain.length;
  view.setUint32(offset,positions.length,true);offset += 4;
  view.setUint32(offset,indices.length,true);offset += 4;
  for (const value of positions) {
    if (!Number.isFinite(value)) return;
    view.setFloat32(offset,canonicalZero(value),true);offset += 4;
  }
  for (const value of indices) {
    if (value >= positions.length/3) return;
    view.setUint32(offset,value,true);offset += 4;
  }
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256',bytes));
  return [...digest].map(value=>value.toString(16).padStart(2,'0')).join('');
}

/** Join current owned observations to independent draw/participation proof.
 * Output is the drawn/unresolved subset of Studio's full inventory role. */
export async function joinCanonicalStaticShadowDraws(
  observed: readonly ObservedRole[],
  expected: readonly DrawnRole[],
  isCurrent: () => boolean,
  maxDigestBytes: number,
): Promise<readonly CanonicalRole[] | undefined> {
  if (!isCurrent() || !Number.isSafeInteger(maxDigestBytes) || maxDigestBytes < 0) return;
  const expectedByKey = new Map(expected.map(role=>[role.key,role]));
  const actualKeys = new Set(observed.map(role=>role.key));
  if (expectedByKey.size !== expected.length || actualKeys.size !== observed.length ||
    expectedByKey.size !== actualKeys.size || !actualKeys.size ||
    observed.some(role=>!role.key || !expectedByKey.has(role.key))) return;
  let remaining = maxDigestBytes;
  const charge = (bytes: number) => {
    if (!Number.isSafeInteger(bytes) || bytes > remaining) return false;
    remaining -= bytes;return true;
  };
  const result: CanonicalRole[] = [];
  const allDrawKeys = new Set<string>();
  for (const actual of observed) {
    const proof = expectedByKey.get(actual.key);
    if (!actual.key || !proof || proof.outcome !== 'drawn' || !isCurrent()) return;
    const drawn: CanonicalDraw[] = [];
    if (actual.outcome === 'observed' && isSha256(actual.provenanceSha256) &&
      actual.provenanceSha256 === proof.provenanceSha256 && actual.draws.length &&
      actual.draws.length === proof.draws.length) {
      const required = new Map(proof.draws.map(draw=>[draw.key,draw]));
      for (const draw of actual.draws) {
        if (!draw.key || allDrawKeys.has(draw.key)) return;
        allDrawKeys.add(draw.key);
        const binding = required.get(draw.key);
        const matrix = worldMatrix(draw.worldFromLocal);
        const expectedMatrix = binding && worldMatrix(binding.worldFromLocal);
        const determinant = matrix && winding(matrix);
        if (!binding || !matrix || !expectedMatrix || !matrix.every((value,i)=>value === expectedMatrix[i]) ||
          determinant === undefined || !Number.isFinite(determinant) || determinant === 0 ||
          (determinant < 0) !== draw.reverseWinding || !sameMaterial(draw.material,binding.material) ||
          typeof binding.casts !== 'boolean' || typeof binding.receives !== 'boolean' ||
          !binding.casts && !binding.receives || !isSha256(binding.geometrySha256)) break;
        const {casts,receives} = binding, material = {...draw.material}, expectedDigest = binding.geometrySha256;
        const digest = await staticShadowGeometrySha256(draw,charge);
        if (!isCurrent()) return;
        if (!digest || digest !== expectedDigest) break;
        drawn.push({key:draw.key,geometrySha256:digest,worldFromLocal:matrix,material,casts,receives});
      }
    }
    result.push(drawn.length && actual.outcome==='observed' && drawn.length === actual.draws.length
      ? {key:actual.key,outcome:'drawn',provenanceSha256:actual.provenanceSha256,draws:drawn}
      : {key:actual.key,outcome:'unresolved'});
  }
  if (isCurrent()) return result;
}
