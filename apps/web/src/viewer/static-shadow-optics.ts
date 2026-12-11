// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {Exhibition} from '@exhibitos/spec';
import {assertReciprocalDoorApertures,furnishingsFor,reciprocalDoorPair,WORKSPACE_FURNISHING_NAMESPACE,type WorkspaceFurnishings} from '@exhibitos/studio-contract';
import type {installLightFixtureGate} from '../light-details-renderer';
import {observeStaticShadowSubtree,type RegisterStaticShadowRole} from './static-shadow-realization';

type MountedVisual = (id: string) => Three.Object3D | undefined;
type FixtureGate = ReturnType<typeof installLightFixtureGate>;
type FixtureRow = ReturnType<FixtureGate['records']>[number];

export interface ObservedShadowLight {
  readonly key: string;
  readonly light: Three.Light;
  readonly kind: 'spot' | 'directional' | 'unsupported';
  readonly participates: boolean;
  readonly support: FixtureRow['support'] | 'generated-sun';
}
export interface ObservedShadowLink {
  readonly openingIds: readonly [string, string];
  readonly surfaceIds: readonly [string, string];
}
export type ObservedShadowOptics = Readonly<{lights: readonly ObservedShadowLight[]; links: readonly ObservedShadowLink[]}>;

function observeLight(three: typeof Three, row: ObservedShadowLight, parent: Three.Object3D, shadowObligation: boolean) {
  const {light} = row;
  const target = light instanceof three.SpotLight || light instanceof three.DirectionalLight ? light.target : undefined;
  const targetParent = target?.parent;
  const optics = () => light instanceof three.SpotLight ? [light.angle, light.penumbra, light.distance, light.decay] : [];
  const opticalValues = optics();
  light.updateWorldMatrix(true, false);
  target?.updateWorldMatrix(true, false);
  const matrix = light.matrixWorld.clone(), aim = target?.matrixWorld.clone();
  if (![...matrix.elements, ...(aim?.elements ?? []), ...opticalValues].every(Number.isFinite)) return;
  return () => {
    if (light.parent !== parent || !parent.visible || target?.parent !== targetParent ||
      (target && 'target' in light && light.target !== target) ||
      !Number.isFinite(light.intensity) || light.intensity < 0 ||
      (shadowObligation && light.visible && light.intensity > 0) !== row.participates ||
      optics().some((value, index) => value !== opticalValues[index])) return;
    light.updateWorldMatrix(true, false);
    target?.updateWorldMatrix(true, false);
    if (light.matrixWorld.equals(matrix) && (!aim || target?.matrixWorld.equals(aim))) return row;
  };
}

export function registerShadowOptics(
  three: typeof Three,
  document: Exhibition,
  scene: Three.Scene,
  model: Three.Object3D,
  rooms: ReadonlyMap<string, Three.Group>,
  surfaces: ReadonlyMap<string, Three.Group>,
  authoredLights: ReadonlyMap<string, {light: Three.Light}>,
  sun: Three.DirectionalLight,
  fixtures: ReadonlyMap<string, Three.Object3D[]>,
  fixtureGate: FixtureGate,
  register: RegisterStaticShadowRole,
) {
  const bindings = furnishingsFor(document)?.bindings ?? [];
  const catalogueFixtures = new Set(bindings.filter(row => row.hostKind === 'light').map(row => row.hostId.toLowerCase()));
  const catalogueOpenings = new Set(bindings.filter(row => row.hostKind === 'opening').map(row => row.hostId.toLowerCase()));
  const workspace = document.extensions?.[WORKSPACE_FURNISHING_NAMESPACE] as unknown as WorkspaceFurnishings | undefined;
  const workspaceOpenings = new Set(workspace?.openingAttachments?.map(row => row.openingId.toLowerCase()));
  const fromCatalogue: ((light: MountedVisual, opening: MountedVisual) => void)[] = [];
  const fromWorkspace: ((opening: MountedVisual) => void)[] = [];

  function replacement(room: Three.Object3D, current: () => Three.Object3D | undefined, hidden: readonly Three.Object3D[] = []) {
    const root = current();
    const parent = root?.parent;
    if (!root || !parent || parent !== room && parent.parent !== room) return;
    const draws = observeStaticShadowSubtree(three, root);
    if (!draws) return;
    return () => current() === root && root.parent === parent && parent.visible && room.visible && room.parent === model &&
      (parent === room || parent.parent === room && parent.children.length === 1) &&
      hidden.every(stock => stock.parent === room && !stock.visible) ? draws() : undefined;
  }

  for (const light of document.lights) {
    const id = light.id.toLowerCase(), room = rooms.get(light.roomId.toLowerCase()), stock = fixtures.get(id) ?? [];
    if (!room) continue;
    if (catalogueFixtures.has(id)) {
      let read: ReturnType<typeof replacement>;
      fromCatalogue.push(mounted => {read = replacement(room, () => mounted(id), stock);});
      register({key: `light/${id}/fixture`, branch: 'catalogue-fixture'}, () => read?.());
    } else if (stock.length) {
      const draws = stock.map(root => observeStaticShadowSubtree(three, root));
      register({key: `light/${id}/fixture`, branch: 'built-in-fixture'}, () => {
        if (!room.visible || room.parent !== model || !stock.every(root => root.parent === room)) return;
        const actual = draws.map(read => read?.());
        if (actual.every(row => row !== undefined)) return actual.flat();
      });
    }
  }

  const links = new Map<string, () => ObservedShadowLink | undefined>();
  let invalidLink = false;
  for (const opening of document.openings) {
    if (!opening.connectsToOpeningId) continue;
    try {
      const pair = reciprocalDoorPair(document, opening.id);
      if (pair[0] !== opening) continue;
      assertReciprocalDoorApertures(document, pair);
      const openingIds = pair.map(row => row.id.toLowerCase()) as [string,string];
      const surfaceIds = pair.map(row => row.surfaceId.toLowerCase()) as [string,string];
      const [first, second] = surfaceIds.map(id => surfaces.get(id));
      if (!first?.parent || !second?.parent) {invalidLink = true;continue;}
      const parents = [first.parent, second.parent];
      first.updateWorldMatrix(true, false);second.updateWorldMatrix(true, false);
      const a = first.matrixWorld.clone(), b = second.matrixWorld.clone();
      links.set(openingIds[0], () => {
        if (first.parent !== parents[0] || second.parent !== parents[1] || !first.visible || !second.visible ||
          parents.some(parent => !parent.visible || parent.parent !== model)) return;
        first.updateWorldMatrix(true, false);second.updateWorldMatrix(true, false);
        if (first.matrixWorld.equals(a) && second.matrixWorld.equals(b)) return {openingIds, surfaceIds};
      });
      for (const row of pair) {
        const id = row.id.toLowerCase(), room = surfaces.get(row.surfaceId.toLowerCase())?.parent;
        const catalogue = catalogueOpenings.has(id), owned = workspaceOpenings.has(id);
        if (!room || catalogue && owned) {invalidLink = true;continue;}
        if (!catalogue && !owned) continue;
        let read: ReturnType<typeof replacement>;
        if (catalogue) fromCatalogue.push((_light, mounted) => {read = replacement(room, () => mounted(id));});
        else fromWorkspace.push(mounted => {read = replacement(room, () => mounted(id));});
        register({key: `opening/${id}/visual`, branch: catalogue ? 'catalogue-opening' : 'workspace-opening'}, () => read?.());
      }
    } catch {invalidLink = true;}
  }

  type SupportMap = ReadonlyMap<string, FixtureRow>;
  type ReadLight = (support: SupportMap) => ObservedShadowLight | undefined;
  let lightReads: ReadLight[] | undefined;
  const kind = (light: Three.Light) => light instanceof three.SpotLight ? 'spot' : light instanceof three.DirectionalLight ? 'directional' : 'unsupported';
  const supports = () => new Map(fixtureGate.records().map(row => [row.lightId.toLowerCase(),row]));
  const participates = (light: Three.Light) => light.visible && light.intensity > 0;
  return {
    settleCatalogue(light: MountedVisual, opening: MountedVisual) {
      for (const finish of fromCatalogue.splice(0)) finish(light, opening);
    },
    settleWorkspace(opening: MountedVisual) {
      for (const finish of fromWorkspace.splice(0)) finish(opening);
    },
    settleLights() {
      const actual = supports(), reads: ReadLight[] = [];
      for (const authored of document.lights) {
        const id = authored.id.toLowerCase(), support = actual.get(id), light = authoredLights.get(authored.id)?.light;
        const room = rooms.get(authored.roomId.toLowerCase());
        if (!support || !light || !room || catalogueFixtures.has(id) && support.catalogue !== 'ready') return;
        const shadowObligation = authored.castsShadow === true;
        const read = observeLight(three,{key:`light/${id}`,light,kind:kind(light),
          participates:shadowObligation&&participates(light),support:support.support},room,shadowObligation);
        if (!read) return;
        reads.push(currentSupport => {
          const next = currentSupport.get(id);
          if (room.parent === model && next?.support === support.support && next?.catalogue === support.catalogue) return read();
        });
      }
      const generated = observeLight(three,{key:'light/generated-sun',light:sun,kind:'directional',participates:participates(sun),support:'generated-sun'},scene,true);
      if (generated) lightReads = [...reads, generated];
    },
    read(): ObservedShadowOptics | undefined {
      if (invalidLink || !lightReads) return;
      const currentSupport = supports();
      const lights = lightReads.map(read => read(currentSupport)), currentLinks = [...links.values()].map(read => read());
      if (lights.every(row => row !== undefined) && currentLinks.every(row => row !== undefined)) return {lights,links:currentLinks};
    },
  };
}
