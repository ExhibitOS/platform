// SPDX-License-Identifier: AGPL-3.0-or-later
import {expect, test} from 'vitest';
import * as three from 'three';
import {FURNISHING_NAMESPACE, setLightDetails} from '@exhibitos/studio-contract';
import {newDraft} from '../drafts/example';
import {installLightDetails} from '../light-details-renderer';
import {newLight} from '../placement/model';
import {planStaticShadowStockFixtures} from './static-shadow-stock-fixture';

const source = {publicationId: 'publication', revisionSha256: 'a'.repeat(64),
  indexSha256: 'b'.repeat(64), bodySha256: 'c'.repeat(64)};

function fixture() {
  const draft = newDraft().candidate, room = draft.rooms[0]!;
  room.transform.position = [2, 0, -4];
  const light = newLight(room.id, 'spot');
  light.transform.position = [0, 2.4, 1];
  draft.lights = [light];
  const {id, ...fields} = light;
  return {id, document: setLightDetails(draft, id, fields, {
    fixture: 'spot-can', aim: {kind: 'point', position: [0, 1, 0]}, penumbra: .4, range: 7,
  })};
}

test('matches the exact ordinary stock mesh pair and refuses pose, stream and topology drift', async () => {
  const {id, document} = fixture();
  let current = true;
  const matches = await planStaticShadowStockFixtures(three, document, source, () => current);
  expect(matches?.[0]?.excluded).toMatchObject({
    key: 'light/' + id + '/fixture', outcome: 'excluded', reason: 'nonblocking',
    proofSha256: expect.stringMatching(/^[a-f0-9]{64}$/),
  });
  const proof = matches![0]!;
  const model = new three.Group(), room = new three.Group(), light = new three.SpotLight();
  room.position.fromArray(document.rooms[0]!.transform.position);
  room.quaternion.fromArray(document.rooms[0]!.transform.rotation);
  room.scale.fromArray(document.rooms[0]!.transform.scale);
  model.add(room); room.add(light);
  const installed = installLightDetails(three, document, new Map([[document.rooms[0]!.id, room]]),
    new Map([[id, {light}]]), false);
  try {
    const group = installed.fixtures.get(id)![0]!;
    const roots = [...group.children] as three.Mesh[];
    expect(proof.matches(roots)).toBe(true);
    const pose = group.position.x;
    group.position.x += .1;
    expect(proof.matches(roots)).toBe(false);
    group.position.x = pose;
    const positions = roots[1]!.geometry.getAttribute('position');
    const original = positions.getX(0);
    positions.setX(0, original + .1);
    expect(proof.matches(roots)).toBe(false);
    positions.setX(0, original);
    const extra = new three.Group();
    group.add(extra);
    expect(proof.matches(roots)).toBe(false);
    group.remove(extra);
    expect(proof.matches(roots)).toBe(true);
    current = false;
    expect(proof.matches(roots)).toBe(false);
  } finally {
    installed.dispose();
  }
});

test('declines a stock fixture on a light with a physical catalogue replacement', async () => {
  const {id, document} = fixture();
  document.extensions![FURNISHING_NAMESPACE] = {
    version: 1, assets: [], bindings: [{hostKind: 'light', hostId: id}],
  };
  expect(await planStaticShadowStockFixtures(three, document, source, () => true)).toBeUndefined();
});
