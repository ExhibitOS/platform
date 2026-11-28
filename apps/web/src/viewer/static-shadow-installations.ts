// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {installDecor} from '../installation-renderer';
import {observeStaticShadowRoots, type RegisterStaticShadowRole} from './static-shadow-realization';

function observeCatalogueDraws(three: typeof Three, model: Three.Object3D) {
  const topology = new Map<Three.Object3D, readonly Three.Object3D[]>();
  const meshes: Three.Mesh[] = [];
  for (const node of model.getObjectsByProperty('visible', true)) {
    if (node instanceof three.Mesh) meshes.push(node);
    else if (!(node instanceof three.Group) && node.constructor !== three.Object3D) return;
    topology.set(node, [...node.children]);
  }
  if (!meshes.length || [...topology.values()].some(children => children.some(child => !topology.has(child)))) return;
  return () => {
    for (const [node, children] of topology) {
      if (!node.visible || node.children.length !== children.length ||
        children.some((child, index) => child.parent !== node || node.children[index] !== child)) return;
    }
    return meshes;
  };
}

export function registerInstallationShadowRoles(
  three: typeof Three,
  model: Three.Object3D,
  installation: ReturnType<typeof installDecor>,
  cataloguePedestals: ReadonlySet<string>,
  register: RegisterStaticShadowRole,
) {
  type MountedPedestal = (id: string) => Three.Object3D | undefined;
  const settlePedestals: ((mounted: MountedPedestal) => void)[] = [];
  for (const [id, group] of installation.groups) {
    const room = group.parent;
    const frames: readonly Three.Object3D[] = installation.frameMeshes(id) ?? [];
    const pedestals = installation.pedestals.get(id) ?? [];
    const hasCatalogue = cataloguePedestals.has(id);
    const frameDraws = observeStaticShadowRoots(three, group, () => group.children.filter(child => frames.includes(child)));
    const pedestalDraws = observeStaticShadowRoots(three, group, () => group.children.filter(child => pedestals.includes(child)));
    let mountedPedestal: MountedPedestal | undefined;
    let catalogue: {root: Three.Object3D; parent: Three.Object3D; draws: NonNullable<ReturnType<typeof observeCatalogueDraws>>} | undefined;
    if (hasCatalogue) settlePedestals.push(mounted => {
      mountedPedestal = mounted;
      const root = mounted(id), parent = root?.parent;
      if (!root || !parent || parent.parent !== group || parent.children.length !== 1) return;
      const draws = observeCatalogueDraws(three, root);
      if (draws) catalogue = {root, parent, draws};
    });
    const readCatalogue = () => {
      if (!catalogue || mountedPedestal?.(id) !== catalogue.root || catalogue.root.parent !== catalogue.parent ||
        catalogue.parent.children.length !== 1 || pedestals.some(pedestal => pedestal.visible)) return;
      return catalogue.draws();
    };
    const currentGroup = () => {
      if (!room?.visible || room.parent !== model || group.parent !== room || !group.visible) return false;
      const catalogueParent = catalogue?.parent;
      return group.children.length === frames.length + pedestals.length + (catalogueParent ? 1 : 0) &&
        group.children.every(child => child === catalogueParent || pedestals.includes(child) || frames.includes(child));
    };
    const failed = (component: 'frame' | 'pedestal') => installation.issues.some(issue =>
      issue.placementId.toLowerCase() === id && issue.component === component);
    if (frames.length) register({key: `placement/${id}/frame`, branch: 'installation-frame'},
      () => !failed('frame') && currentGroup() ? frameDraws() : undefined);
    if (pedestals.length || hasCatalogue) register({
      key: `placement/${id}/pedestal`,
      branch: hasCatalogue ? 'catalogue-pedestal' : 'installation-pedestal',
    }, () => !failed('pedestal') && currentGroup() ? (hasCatalogue ? readCatalogue() : pedestalDraws()) : undefined);
  }
  return (mounted: MountedPedestal) => {
    for (const settle of settlePedestals.splice(0)) settle(mounted);
  };
}
