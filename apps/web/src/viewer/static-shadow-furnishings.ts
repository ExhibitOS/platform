// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {Exhibition} from '@exhibitos/spec';
import {furnishingsFor,WORKSPACE_FURNISHING_NAMESPACE,type WorkspaceFurnishings} from '@exhibitos/studio-contract';
import {observeStaticShadowSubtree,type RegisterStaticShadowRole} from './static-shadow-realization';

type CurrentVisual = () => Three.Object3D | undefined;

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
  const catalogueIds = new Set((furnishingsFor(document)?.bindings ?? [])
    .filter(binding => binding.hostKind === 'bench').map(binding => binding.hostId.toLowerCase()));
  const catalogueBenches = new Map<string, {stock: Three.Group; room: Three.Object3D; visual: ReturnType<typeof observeFurnishing>}>();
  for (const stock of stockBenches) {
    const id = String(stock.userData.benchId).toLowerCase(), room = stock.parent;
    if (!room) continue;
    const visual = observeFurnishing(three, model, room);
    const catalogue = catalogueIds.has(id);
    register({key: `bench/${id}`, branch: catalogue ? 'catalogue-bench' : 'stock-bench'}, visual.read);
    if (catalogue) catalogueBenches.set(id, {stock, room, visual});
    else visual.settle(() => stock);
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
    settleCatalogueBench(hostId: string, current: CurrentVisual) {
      const bench = catalogueBenches.get(hostId.toLowerCase());
      if (bench) bench.visual.settle(() => bench.stock.parent === bench.room && !bench.stock.visible ? current() : undefined);
    },
    settleWorkspace(current: (id: string) => Three.Object3D | undefined) {
      for (const [id, visual] of workspace) visual.settle(() => current(id));
    },
  };
}
