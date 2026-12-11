// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import {completeDetailCommands} from './detail-command-completion';
import {AssetReleaseUnconfirmedError} from './loading';
import {joinCanonicalStaticShadowDraws,staticShadowGeometryDigestBytes} from './static-shadow-canonical-draws';
import type {StaticShadowCaptureDeclineStage} from './static-shadow-capture-failure';
import type {ObservedRole} from './static-shadow-mounted-draws';

type ExpectedRoles = Parameters<typeof joinCanonicalStaticShadowDraws>[1];
type Coverage = Readonly<{
  status: 'covered';
  casters: readonly string[];
  outsideCasters: readonly string[];
  clipFromWorld: readonly number[];
}>;
type Owner = Readonly<{
  signal: AbortSignal;
  current: () => boolean;
  reserve: (bytes: number) => (() => void) | undefined;
  declined?: (stage: StaticShadowCaptureDeclineStage) => void;
}>;

const dimension = (value:number) => Number.isSafeInteger(value) && value > 0;
const matrix = (value: readonly number[] | undefined) => value?.length === 16 &&
  Array.from({length:16},(_,i)=>Object.hasOwn(value,i)&&Number.isFinite(value[i])).every(Boolean);

function partition(coverage: Coverage, keys: Set<string>) {
  const casters = new Set(coverage.casters), outside = new Set(coverage.outsideCasters);
  if (!casters.size || casters.size !== coverage.casters.length || outside.size !== coverage.outsideCasters.length ||
    casters.size + outside.size !== keys.size || [...casters].some(key=>!keys.has(key)||outside.has(key)) ||
    [...outside].some(key=>!keys.has(key))) return;
  return casters;
}

/** Preparation only for the current owned private export. The target and
 * readback are transient candidates, and carry no user-facing format claim. */
export async function renderOwnedStaticShadowDepth(
  three: typeof Three,
  renderer: Three.WebGLRenderer,
  owner: Owner,
  input: Readonly<{
    observed: readonly ObservedRole[];
    expected: ExpectedRoles;
    coverage: Coverage;
    // Supplied by the same current spot view that made the reviewed bounds.
    clipFromWorld: () => readonly number[] | undefined;
    width: number; height: number;
    maxDigestBytes: number; driverAllowanceBytes: number;
  }>,
) {
  const current = () => !owner.signal.aborted && owner.current();
  const decline = (stage: StaticShadowCaptureDeclineStage) => {
    if (current()) owner.declined?.(stage);
  };
  const {width,height,maxDigestBytes,driverAllowanceBytes} = input;
  if (!current() || input.coverage.status !== 'covered' || !dimension(width) || !dimension(height) ||
    !dimension(maxDigestBytes) || !dimension(driverAllowanceBytes) || !matrix(input.coverage.clipFromWorld)) return;
  const gl = renderer.getContext();
  if (!('fenceSync' in gl)) return;
  // Three's public viewport and scissor getters describe the default
  // framebuffer, so this scope cannot recover overrides on a bound target.
  const defaultFramebuffer = () => renderer.getRenderTarget() === null &&
    renderer.getActiveCubeFace() === 0 && renderer.getActiveMipmapLevel() === 0 &&
    gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) === null && gl.getParameter(gl.READ_FRAMEBUFFER_BINDING) === null;
  if (gl.isContextLost() || renderer.capabilities.logarithmicDepthBuffer ||
    renderer.capabilities.reversedDepthBuffer || renderer.xr.isPresenting ||
    renderer.localClippingEnabled || renderer.clippingPlanes.length || !defaultFramebuffer() ||
    Math.max(width,height) > Math.min(renderer.capabilities.maxTextureSize,gl.getParameter(gl.MAX_RENDERBUFFER_SIZE))) return;

  let sourceBytes = 0, digestBytes = 0;
  const drawKeys = new Set<string>();
  for (const role of input.observed) {
    if (role.outcome !== 'observed' || !role.draws.length) return;
    for (const draw of role.draws) {
      const bytes = staticShadowGeometryDigestBytes(draw);
      if (!bytes || drawKeys.has(draw.key)) return decline('depth-draw');
      if (bytes > maxDigestBytes - digestBytes) return decline('depth-budget');
      drawKeys.add(draw.key);
      digestBytes += bytes;
      sourceBytes += draw.positions.byteLength + draw.indices.byteLength;
    }
  }
  const casters = partition(input.coverage,drawKeys);
  if (!casters) return;
  // Charge the full serialized digest inputs up front, including their
  // framing. The digest policy is still a ceiling. Attribute copies, uploads,
  // render targets, readback and the driver allowance keep their holds.
  const required = 2*sourceBytes + 12*width*height + digestBytes + driverAllowanceBytes;
  if (!dimension(required) || 4*width*height > 0xffffffff) return;
  const release = owner.reserve(required);
  if (!release) return decline('depth-budget');
  let keep = false, uncertain = false;
  try {
    const observed = input.observed.map(role=>role.outcome==='observed'
      ? {...role,draws:role.draws.map(draw=>({...draw,positions:draw.positions.slice(),indices:draw.indices.slice(),
        worldFromLocal:[...draw.worldFromLocal],material:{...draw.material}}))}
      : role);
    const expectedClip = [...input.coverage.clipFromWorld];
    const canonical = await joinCanonicalStaticShadowDraws(observed,input.expected,current,digestBytes);
    if (!current()) return;
    if (!canonical || canonical.some(role=>role.outcome!=='drawn')) return decline('depth-draw');
    const eligible = new Set(canonical.flatMap(role=>role.outcome==='drawn'?role.draws.filter(draw=>draw.casts).map(draw=>draw.key):[]));
    if ([...casters].some(key=>!eligible.has(key))) return;
    const clip = input.clipFromWorld();
    if (!matrix(clip) || clip?.some((value,i)=>value !== expectedClip[i]) || !current()) return;

    const scene = new three.Scene(), camera = new three.Camera();
    camera.projectionMatrix.fromArray(expectedClip);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    if (camera.coordinateSystem !== three.WebGLCoordinateSystem || camera.reversedDepth ||
      !camera.projectionMatrixInverse.elements.every(Number.isFinite) ||
      camera.projectionMatrixInverse.determinant() === 0) return;

    if (!defaultFramebuffer()) return;
    const saved = {viewport:renderer.getViewport(new three.Vector4()),scissor:renderer.getScissor(new three.Vector4()),
      scissorTest:renderer.getScissorTest(),autoClear:renderer.autoClear,
      color:renderer.getClearColor(new three.Color()),alpha:renderer.getClearAlpha(),info:{...renderer.info.render},
      dither:gl.isEnabled(gl.DITHER)};
    const depthRange = gl.getParameter(gl.DEPTH_RANGE);
    if (gl.isContextLost() || renderer.xr.isPresenting || renderer.localClippingEnabled || renderer.clippingPlanes.length ||
      renderer.capabilities.logarithmicDepthBuffer || renderer.capabilities.reversedDepthBuffer ||
      gl.getParameter(gl.PIXEL_PACK_BUFFER_BINDING) !== null || gl.getParameter(gl.PACK_ALIGNMENT) !== 4 ||
      gl.getParameter(gl.PACK_ROW_LENGTH) !== 0 || gl.getParameter(gl.PACK_SKIP_PIXELS) !== 0 ||
      gl.getParameter(gl.PACK_SKIP_ROWS) !== 0 || gl.getParameter(gl.DEPTH_CLEAR_VALUE) !== 1 ||
      depthRange[0] !== 0 || depthRange[1] !== 1 ||
      !gl.getParameter(gl.COLOR_WRITEMASK).every(Boolean) || gl.getError() !== gl.NO_ERROR) return;
    let target: Three.WebGLRenderTarget | undefined, pixels: Uint8Array | undefined, submitted = false;
    const geometries: Three.BufferGeometry[] = [];
    const materials = new Map<string,Three.MeshDepthMaterial>();
    const errors: unknown[] = [];
    const attempt = (operation:()=>void) => {try{operation();}catch(error){errors.push(error);}};
    let triangles = 0;
    try {
      for (const row of observed) {
        if (row.outcome !== 'observed') throw Error('STATIC_SHADOW_DRAW_UNRESOLVED');
        for (const draw of row.draws) {
          if (!casters.has(draw.key)) continue;
          const name = draw.material.shadowSide;
          const side = name==='front'?three.FrontSide:name==='back'?three.BackSide:three.DoubleSide;
          let material = materials.get(name);
          if (!material) {
            material = new three.MeshDepthMaterial({depthPacking:three.RGBADepthPacking,side,
              depthTest:true,depthWrite:true,blending:three.NoBlending,toneMapped:false});
            materials.set(name,material);
          }
          const geometry = new three.BufferGeometry();
          geometries.push(geometry);
          geometry.setAttribute('position',new three.BufferAttribute(draw.positions,3));
          geometry.setIndex(new three.BufferAttribute(draw.indices,1));
          const mesh = new three.Mesh(geometry,material);
          mesh.matrixAutoUpdate = false;
          mesh.matrix.fromArray(draw.worldFromLocal);
          mesh.frustumCulled = false;
          scene.add(mesh);
          triangles += draw.indices.length/3;
        }
      }
      if (!current()) throw Error('STATIC_SHADOW_DEPTH_STALE');
      target = new three.WebGLRenderTarget(width,height,{format:three.RGBAFormat,type:three.UnsignedByteType,
        colorSpace:three.NoColorSpace,depthBuffer:true,stencilBuffer:false,samples:0,
        minFilter:three.NearestFilter,magFilter:three.NearestFilter,generateMipmaps:false});
      target.viewport.set(0,0,width,height);target.scissor.set(0,0,width,height);target.scissorTest=false;
      pixels = new Uint8Array(4*width*height);
      submitted = true; // Even a failed bind can have issued allocation work.
      renderer.setRenderTarget(target);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE)
        throw Error('STATIC_SHADOW_DEPTH_FRAMEBUFFER');
      if (saved.dither) gl.disable(gl.DITHER);
      renderer.autoClear = false;
      renderer.setClearColor(0xffffff,1);
      renderer.clear(true,true,false);
      renderer.info.reset();
      renderer.render(scene,camera);
      if (renderer.info.render.calls !== casters.size || renderer.info.render.triangles !== triangles)
        throw Error('STATIC_SHADOW_DEPTH_UNCONFIRMED_DRAW');
      renderer.readRenderTargetPixels(target,0,0,width,height,pixels);
      if (gl.isContextLost() || gl.getError() !== gl.NO_ERROR) throw Error('STATIC_SHADOW_DEPTH_READBACK');
    } catch(error) {
      pixels = undefined;
      errors.push(error);
    } finally {
      const restoreErrors = errors.length;
      attempt(()=>{renderer.autoClear=saved.autoClear;});
      attempt(()=>renderer.setClearColor(saved.color,saved.alpha));
      attempt(()=>renderer.setRenderTarget(null));
      attempt(()=>renderer.setViewport(saved.viewport));
      attempt(()=>renderer.setScissor(saved.scissor));
      attempt(()=>renderer.setScissorTest(saved.scissorTest));
      attempt(()=>{if(saved.dither)gl.enable(gl.DITHER);});
      attempt(()=>{Object.assign(renderer.info.render,saved.info);});
      attempt(()=>target?.dispose());
      for (const geometry of geometries) attempt(()=>geometry.dispose());
      for (const material of materials.values()) attempt(()=>material.dispose());
      uncertain = errors.length !== restoreErrors;
    }
    if (submitted) {
      try {await completeDetailCommands(gl);}
      catch(error) {errors.push(error);uncertain = true;}
    }
    if (uncertain) throw new AssetReleaseUnconfirmedError({cause:new AggregateError(errors)});
    if (!pixels || !current()) return;
    keep = true;
    return {width,height, // Borrowed until close; rows begin at lower left.
      read:()=>current()?pixels:undefined,
      close() {
        if (!pixels) return;
        pixels=undefined;release();
      },
    };
  } finally {
    if (!keep && !uncertain) release();
  }
}
