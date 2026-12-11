// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import {classifyStaticSpotApertureCoverage,STATIC_SPOT_PROJECTION_MATH,staticSpotFrustumEdges,staticSpotGuardedAperture,
  type StaticSpotApertureDraw,type StaticSpotGeometryPolicy,type StaticSpotProjectionMath} from '@exhibitos/studio-contract';
import {guardedStaticSpotPlanes,staticSpotTriangleDepth} from './static-shadow-triangle-aperture';
import type {ObservedShadowLight} from './static-shadow-optics';
import type {ObservedDraw} from './static-shadow-mounted-draws';

type Point = readonly [number,number,number];
type SpotWitness = Readonly<{
  key: string;
  eye: Point;
  target: Point;
  up: Point;
  angle: number;
  penumbra: number;
  distance: number;
  decay: number;
  focus: number;
  aspect: number;
}>;

type SpotDraw = Pick<ObservedDraw,'key'|'positions'|'indices'|'worldFromLocal'> & {readonly receives: boolean};
const finitePoint = (value: Point) => value.length === 3 && Number.isFinite(value[0]) &&
  Number.isFinite(value[1]) && Number.isFinite(value[2]);
const positive = (value: number) => Number.isFinite(value) && value > 0;
const samePoint = (a: Point, b: Point) => a[0] === b[0] && a[1] === b[1] && a[2] === b[2];
const finiteAffine = (matrix: readonly number[]) => {
  if (matrix.length !== 16 || matrix[3] !== 0 || matrix[7] !== 0 || matrix[11] !== 0 || matrix[15] !== 1) return false;
  for (let index=0;index<16;index++) if (!Object.hasOwn(matrix,index) || !Number.isFinite(matrix[index])) return false;
  return true;
};

/** The owner supplies admitted numeric guards but no live shadow-camera fit. */
export function createStaticShadowSpotView(
  three: typeof Three,
  readLight: () => ObservedShadowLight | undefined,
  expected: SpotWitness,
  basis: Readonly<{minimumAimDistance:number;minimumUpSine:number}>,
) {
  const initial = readLight();
  const light = initial?.light;
  if (!initial || initial.key !== expected.key || initial.kind !== 'spot' || !initial.participates ||
    !(light instanceof three.SpotLight)) return;
  const shadow = light.shadow, camera = shadow.camera, target = light.target;
  if (!(camera instanceof three.PerspectiveCamera) || !finitePoint(expected.eye) ||
    !finitePoint(expected.target) || !finitePoint(expected.up) ||
    !positive(basis.minimumAimDistance) || !positive(basis.minimumUpSine) || basis.minimumUpSine >= 1 ||
    !positive(expected.angle) || expected.angle >= Math.PI/2 || !positive(expected.focus) || expected.focus > 1 ||
    !positive(expected.aspect) || !Number.isFinite(expected.penumbra) || expected.penumbra < 0 || expected.penumbra > 1 ||
    !Number.isFinite(expected.distance) || expected.distance < 0 || !Number.isFinite(expected.decay) || expected.decay < 0) return;

  const proof = {...expected,eye:[...expected.eye] as Point,target:[...expected.target] as Point,up:[...expected.up] as Point};
  const current = () => {
    const row = readLight();
    if (!row || row.key !== proof.key || row.light !== light || row.kind !== 'spot' || row.support !== initial.support ||
      !row.participates || light.shadow !== shadow || shadow.camera !== camera || light.target !== target ||
      light.map !== null || camera.parent || camera.view?.enabled || camera.zoom !== 1 || camera.filmOffset !== 0 ||
      camera.coordinateSystem !== three.WebGLCoordinateSystem || camera.reversedDepth ||
      !samePoint(camera.up.toArray(),proof.up) ||
      light.angle !== proof.angle || light.penumbra !== proof.penumbra || light.distance !== proof.distance ||
      light.decay !== proof.decay || shadow.focus !== proof.focus || shadow.aspect !== proof.aspect) return false;
    return samePoint(light.getWorldPosition(new three.Vector3()).toArray(),proof.eye) &&
      samePoint(target.getWorldPosition(new three.Vector3()).toArray(),proof.target);
  };
  if (!current()) return;

  const eye = new three.Vector3(...proof.eye), aim = new three.Vector3(...proof.target), up = new three.Vector3(...proof.up);
  const axis = aim.clone().sub(eye);
  if (!positive(axis.length()) || axis.length() <= basis.minimumAimDistance || !positive(up.length()) ||
    !(axis.normalize().cross(up.clone().normalize()).length() > basis.minimumUpSine)) return;
  const frozenCamera = new three.PerspectiveCamera();
  frozenCamera.position.copy(eye);
  frozenCamera.up.copy(up);
  frozenCamera.lookAt(aim);
  frozenCamera.updateMatrixWorld(true);
  const view = frozenCamera.matrixWorldInverse.clone();
  if (!view.elements.every(Number.isFinite)) return;

  return {
    /** Supply exact current canonical draw streams in the same owner scope. */
    bounds(draws: readonly SpotDraw[], maxReferences: number) {
      if (!current() || !Number.isSafeInteger(maxReferences) || maxReferences < 0) return;
      const keys = new Set<string>(), results: {key:string;min:Point;max:Point;receives:boolean}[] = [];
      let remaining = maxReferences;
      const world = new three.Matrix4(), point = new three.Vector3();
      for (const draw of draws) {
        const {key,positions,indices,worldFromLocal,receives} = draw;
        if (!key || keys.has(key) || typeof receives !== 'boolean' ||
          !(positions instanceof Float32Array) || !(indices instanceof Uint32Array) ||
          !positions.length || positions.length % 3 || !indices.length || indices.length % 3 ||
          !finiteAffine(worldFromLocal) ||
          indices.length > remaining) return;
        remaining -= indices.length;
        keys.add(key);
        world.fromArray(worldFromLocal);
        const min: [number,number,number] = [Infinity,Infinity,Infinity];
        const max: [number,number,number] = [-Infinity,-Infinity,-Infinity];
        for (const index of indices) {
          if (index >= positions.length/3) return;
          point.fromArray(positions,index*3).applyMatrix4(world).applyMatrix4(view);
          const xyz: Point = [point.x,point.y,-point.z];
          if (!finitePoint(xyz)) return;
          for (let axis=0;axis<3;axis++) {
            min[axis] = Math.min(min[axis]!,xyz[axis]!);
            max[axis] = Math.max(max[axis]!,xyz[axis]!);
          }
        }
        results.push({key,min,max,receives});
      }
      if (current()) return results;
    },
    /** Reject whole-draw AABB false positives only with its effective indexed
     * triangles, clipped against the same guarded aperture before rasterizing. */
    coverage(expected:readonly string[],draws:readonly SpotDraw[],policy:StaticSpotGeometryPolicy,maxReferences:number){
      if(!current()||policy.beamHalfAngle!==proof.angle||!Number.isSafeInteger(maxReferences)||maxReferences<0)return;
      const aperture=staticSpotGuardedAperture(policy);
      if('status' in aperture)return aperture;
      const {beamSlope,horizontalSlope,verticalSlope}=aperture;
      const caster=guardedStaticSpotPlanes(horizontalSlope,verticalSlope,policy.spatialGuard);
      const receiver=guardedStaticSpotPlanes(beamSlope,beamSlope,policy.spatialGuard);
      const result:StaticSpotApertureDraw[]=[];
      const point=new three.Vector3(), world=new three.Matrix4();
      let remaining=maxReferences;
      for(const {key,positions,indices,worldFromLocal,receives} of draws){
        if(!key||typeof receives!=='boolean'||!(positions instanceof Float32Array)||!(indices instanceof Uint32Array)||
           !positions.length||positions.length%3||!indices.length||indices.length%3||!finiteAffine(worldFromLocal)||
           indices.length>remaining)return;
        remaining-=indices.length;
        world.fromArray(worldFromLocal);
        let casterMin=Infinity,casterMax=-Infinity,receiverMin=Infinity,receiverMax=-Infinity;
        const vertex=(index:number):Point|undefined=>{
          if(index>=positions.length/3)return;
          point.fromArray(positions,index*3).applyMatrix4(world).applyMatrix4(view);
          const value:Point=[point.x,point.y,-point.z];
          if(finitePoint(value)&&value.every(component=>Math.abs(component)<=100000))return value;
        };
        for(let i=0;i<indices.length;i+=3){
          const a=vertex(indices[i]!), b=vertex(indices[i+1]!), c=vertex(indices[i+2]!);
          if(!a||!b||!c)return;
          const triangle=[a,b,c] as const;
          const depths=staticSpotTriangleDepth(triangle,caster);
          if(depths){
            casterMin=Math.min(casterMin,depths[0]);
            casterMax=Math.max(casterMax,depths[1]);
            const lit=receives?staticSpotTriangleDepth(triangle,receiver):undefined;
            if(lit){
              receiverMin=Math.min(receiverMin,lit[0]);
              receiverMax=Math.max(receiverMax,lit[1]);
            }
          }
        }
        result.push({key,receives,
          ...(casterMin!==Infinity?{casterDepths:[casterMin,casterMax]}:{}),
          ...(receiverMin!==Infinity?{receiverDepths:[receiverMin,receiverMax]}:{})});
      }
      if(current())return classifyStaticSpotApertureCoverage(expected,result,policy);
    },
    /** Build the clip matrix from the independently accepted projection plan. */
    clipFromWorld(plan: Readonly<{near:number;far:number;projectionHalfAngle:number;projectionAspect:number}>,
      projectionMath?:StaticSpotProjectionMath) {
      if (!current() || !positive(plan.near) || !Number.isFinite(plan.far) || plan.far <= plan.near ||
        !positive(plan.projectionHalfAngle) || plan.projectionHalfAngle >= Math.PI/2 || !positive(plan.projectionAspect)) return;
      let matrix:Three.Matrix4;
      if (projectionMath === STATIC_SPOT_PROJECTION_MATH) {
        const edges=staticSpotFrustumEdges(plan.projectionHalfAngle,plan.projectionAspect,plan.near);
        if(!edges)return;
        matrix=new three.Matrix4().makePerspective(edges.left,edges.right,edges.top,edges.bottom,
          plan.near,plan.far,three.WebGLCoordinateSystem,false);
      } else if (projectionMath === undefined) {
        const projection = new three.PerspectiveCamera(plan.projectionHalfAngle*360/Math.PI,plan.projectionAspect,plan.near,plan.far);
        if (projection.coordinateSystem !== three.WebGLCoordinateSystem || projection.reversedDepth) return;
        matrix=projection.projectionMatrix.clone();
      } else return;
      const clip = matrix.multiply(view).toArray();
      if (clip.every(Number.isFinite) && current()) return clip;
    },
  };
}
