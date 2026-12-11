// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {Exhibition} from '@exhibitos/spec';
import {
  assertReciprocalDoorApertures, daylightFor, freezeCanonical, furnishingsFor, lightDetailsFor,
  reciprocalDoorPair, type StaticShadowLight, type StaticShadowSource,
} from '@exhibitos/studio-contract';
import {galleryLightingFor, installLightDetails, installLightFixtureGate} from '../light-details-renderer';
import {staticShadowDetachedRooms} from './static-shadow-expected-draws';
import type {ObservedShadowLight, ObservedShadowLink} from './static-shadow-optics';
import {createStaticShadowSpotView} from './static-shadow-spot-view';

export type StaticShadowSpotWitness = Parameters<typeof createStaticShadowSpotView>[2];

export async function planStaticShadowOptics(
  three:typeof Three, document:Exhibition, source:StaticShadowSource, current:()=>boolean,
){
  if(!current()||daylightFor(document)||galleryLightingFor(document).fallbackSun||
     furnishingsFor(document)?.bindings.some(binding=>binding.hostKind==='light')||
     lightDetailsFor(document).some(detail=>detail.angularProfile))return;

  const detached=staticShadowDetachedRooms(three,document);
  if(!detached)return;
  const {rooms}=detached;
  const lights=new Map<string,{light:Three.Light}>();
  for(const item of document.lights){
    const room=rooms.get(item.roomId.toLowerCase());
    if(!room||lights.has(item.id)||item.type!=='spot'&&item.type!=='area')return;
    const color=new three.Color().setRGB(...item.color,three.LinearSRGBColorSpace);
    const light=item.type==='spot'
      ? new three.SpotLight(color,item.intensity,0,(item.beamAngle??.6)/2)
      : new three.RectAreaLight(color,1,item.dimensions!.width,item.dimensions!.height);
    light.position.fromArray(item.transform.position);
    light.quaternion.fromArray(item.transform.rotation);
    light.scale.fromArray(item.transform.scale);
    room.add(light);
    lights.set(item.id,{light});
    if(light instanceof three.RectAreaLight)light.power=item.intensity;
    else{
      const target=item.targetPlacementId
        ? document.placements.find(placement=>placement.id.toLowerCase()===item.targetPlacementId!.toLowerCase())
        : undefined;
      if(item.targetPlacementId&&!target)return;
      if(target)light.target.position.fromArray(target.transform.position);
      else light.target.position.copy(light.position)
        .add(new three.Vector3(0,0,-1).applyQuaternion(light.quaternion));
      const targetRoom=target?rooms.get(target.roomId.toLowerCase()):room;
      if(!targetRoom)return;
      targetRoom.add(light.target);
    }
  }
  const details=installLightDetails(three,document,rooms,lights,false);
  let transferred=false;
  try{
    const gate=installLightFixtureGate(document,lights,details.fixtures,new Set(),false);
    const optics:Omit<ObservedShadowLight,'light'>[]=[], placements:StaticShadowLight[]=[];
    const spots:{spot:StaticShadowSpotWitness;light:ObservedShadowLight;radius:number;intensity:number}[]=[];
    const links:ObservedShadowLink[]=[];
    const keys=new Set<string>();
    for(const opening of document.openings){
      if(!opening.connectsToOpeningId)continue;
      const pair=reciprocalDoorPair(document,opening.id);
      if(pair[0]!==opening)continue;
      assertReciprocalDoorApertures(document,pair);
      links.push({openingIds:[pair[0].id.toLowerCase(),pair[1].id.toLowerCase()],
        surfaceIds:[pair[0].surfaceId.toLowerCase(),pair[1].surfaceId.toLowerCase()]});
    }
    const supports=new Map(gate.records().map(row=>[row.lightId,row]));
    const hash=async(value:unknown)=>{
      const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(freezeCanonical(value)));
      return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
    };
    for(const item of document.lights){
      const light=lights.get(item.id)?.light, support=supports.get(item.id)?.support;
      const key='light/'+item.id.toLowerCase();
      if(!current()||!light||support===undefined||keys.has(key))return;
      keys.add(key);
      const participates=item.castsShadow===true&&light.visible&&light.intensity>0;
      const kind=light instanceof three.SpotLight?'spot':'unsupported';
      if(participates&&kind!=='spot')return;
      const row={key,kind,participates,support} as const;
      light.updateWorldMatrix(true,false);
      if(!light.matrixWorld.elements.every(Number.isFinite))return;
      let spot:StaticShadowSpotWitness|undefined;
      if(light instanceof three.SpotLight){
        const shadow=light.shadow;
        spot={key,eye:light.getWorldPosition(new three.Vector3()).toArray(),
          target:light.target.getWorldPosition(new three.Vector3()).toArray(),
          up:shadow.camera.up.toArray(),angle:light.angle,penumbra:light.penumbra,
          distance:light.distance,decay:light.decay,focus:shadow.focus,aspect:shadow.aspect};
        if(participates){
          if(support!=='built-in')return;
          spots.push({spot,light:{...row,light},radius:shadow.radius,intensity:shadow.intensity});
        }
      }
      optics.push(row);
      placements.push({key,kind,participates,realizationSha256:await hash([
        'ordinary-static-shadow-emitter-v1',source,row,item,light.matrixWorld.elements,
        light.visible,light.intensity,spot??null,
      ])});
    }
    const generated={key:'light/generated-sun',kind:'directional',participates:false,support:'generated-sun'} as const;
    const realizationSha256=await hash(['ordinary-static-shadow-emitter-v1',source,generated]);
    if(!current()||!spots.length)return;
    // The captured spot inputs are exported as data. While using the detached
    // settled lights, the caller owns disposal of this independent scene.
    const result={optics:{lights:[...optics,generated],links},
      lights:[...placements,{key:generated.key,kind:generated.kind,participates:false,realizationSha256}],
      spots,close:details.dispose};
    transferred=true;
    return result;
  }finally{if(!transferred)details.dispose();}
}
