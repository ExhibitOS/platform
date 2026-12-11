// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {Exhibition} from '@exhibitos/spec';
import {validateStudioBenches,WORKSPACE_FURNISHING_NAMESPACE,type StaticShadowSource,type WorkspaceFurnishings} from '@exhibitos/studio-contract';
import {catalogueBenchHostIds,installBenches,stockBenchShadowBytes} from '../bench-renderer';
import {planDetachedStaticShadowDraws,staticShadowDetachedRooms,type DetachedShadowRole,type ShadowDrawPlanOwner} from './static-shadow-expected-draws';
import {staticShadowMountedRoleIdentity} from './static-shadow-mounted-role-identity';
import type {MountedStaticShadowDepthRequest} from './static-shadow-mounted-depth';
import {observeStaticShadowSubtree,type RegisterStaticShadowRole} from './static-shadow-realization';

type CurrentVisual = () => Three.Object3D | undefined;
const stockBenchRole=(id:string)=>({key:`bench/${id}`,branch:'stock-bench'});
type CaptureSettlement=NonNullable<MountedStaticShadowDepthRequest['settled']>;

export async function settleStockBenchCapture(outcome:Parameters<CaptureSettlement>[0],
  restore:(()=>void|Promise<void>)|undefined,settled:CaptureSettlement|undefined){
  // A terminal callback can unmount this owner. Finish the scoped fallback
  // before publishing a confirmed decline; an uncertain owner keeps its hold.
  if(restore&&outcome!=='complete'&&outcome!=='unconfirmed'){
    try{await restore();}
    catch{settled?.('unconfirmed');return;}
  }
  settled?.(outcome);
}

/** Called with the budgets left by the ordinary scene after indirect charts. */
export function mountOrdinaryBenches(three:typeof Three,document:Exhibition,rooms:ReadonlyMap<string,Three.Group>,
  limits:Readonly<{resident:number;transition:number}>,ownsRole?:(role:ReturnType<typeof stockBenchRole>)=>boolean){
  return installBenches(three,document,rooms,ownsRole?Math.min(limits.resident,limits.transition)-1:0,
    id=>ownsRole?.(stockBenchRole(id))===true);
}

export async function planStaticShadowStockBenches(
  three:typeof Three,document:Exhibition,source:StaticShadowSource,owner:ShadowDrawPlanOwner,
){
  // A catalogue-bound bench has a separate visual. Its stock fallback does
  // not prove that visual's triangles, provenance or receiver material.
  if(!owner.current()||!validateStudioBenches(document).valid||catalogueBenchHostIds(document).size)return;
  const bytes=stockBenchShadowBytes(document);
  if(!bytes)return {roles:[],expected:[],receiverNormals:[],boundsDraws:[]};
  const detached=staticShadowDetachedRooms(three,document);
  if(!detached)return;
  const installed=installBenches(three,document,detached.rooms,bytes);
  try{
    const roles:DetachedShadowRole[]=[];
    for(const [id,mesh] of installed.shadowMeshes){
      const role=stockBenchRole(id);
      const provenance=staticShadowMountedRoleIdentity(document,source,role);
      if(!provenance||!owner.current())return;
      roles.push({...role,roots:[mesh],provenance});
    }
    return await planDetachedStaticShadowDraws(three,roles,owner);
  }finally{installed.dispose();}
}

function observeFurnishing(
  three: typeof Three,
  model: Three.Object3D,
  room: Three.Object3D,
) {
  let read: (() => readonly Three.Mesh[] | undefined) | undefined;
  let settled = false;
  return {
    settle(current: CurrentVisual) {
      if (settled) return;
      settled = true;
      const root = current();
      if (!root || root.parent !== room) return;
      const draws = observeStaticShadowSubtree(three, root);
      if (draws) read = () => current() === root && root.parent === room && room.parent === model && room.visible ? draws() : undefined;
    },
    read: () => read?.(),
    release: () => {read=undefined;},
  };
}

export function registerFurnishingShadowRoles(
  three: typeof Three,
  document: Exhibition,
  model: Three.Object3D,
  rooms: ReadonlyMap<string, Three.Group>,
  stockBenches: readonly Three.Group[],
  register: RegisterStaticShadowRole,
) {
  const catalogueIds = catalogueBenchHostIds(document);
  const catalogueBenches = new Map<string, {stock: Three.Group; room: Three.Object3D; visual: ReturnType<typeof observeFurnishing>}>();
  const stockReaders:(()=>void)[]=[];
  for (const stock of stockBenches) {
    const id = String(stock.userData.benchId).toLowerCase(), room = stock.parent;
    if (!room) continue;
    const visual = observeFurnishing(three, model, room);
    const catalogue = catalogueIds.has(id);
    const role=catalogue?{key:`bench/${id}`,branch:'catalogue-bench'}:stockBenchRole(id);
    if(!catalogue&&stock.children.some(child=>child instanceof three.InstancedMesh)){
      register(role,()=>undefined,()=> 'failed');
      continue;
    }
    register(role,visual.read);
    if (catalogue) catalogueBenches.set(id, {stock, room, visual});
    else {visual.settle(() => stock);stockReaders.push(visual.release);}
  }
  const workspace = new Map<string, ReturnType<typeof observeFurnishing>>();
  const extension = document.extensions?.[WORKSPACE_FURNISHING_NAMESPACE] as unknown as WorkspaceFurnishings | undefined;
  for (const placement of extension?.placements ?? []) {
    const id = placement.id.toLowerCase(), room = rooms.get(placement.roomId.toLowerCase());
    if (!room) continue;
    const visual = observeFurnishing(three, model, room);
    register({key: `workspace-furnishing/${id}`, branch: 'workspace-placement'}, visual.read);
    workspace.set(id, visual);
  }
  return {
    releaseStockBenches(){for(const release of stockReaders.splice(0))release();},
    settleCatalogueBench(hostId: string, current: CurrentVisual) {
      const bench = catalogueBenches.get(hostId.toLowerCase());
      if (bench) bench.visual.settle(() => bench.stock.parent === bench.room && !bench.stock.visible ? current() : undefined);
    },
    settleWorkspace(current: (id: string) => Three.Object3D | undefined) {
      for (const [id, visual] of workspace) visual.settle(() => current(id));
    },
  };
}
