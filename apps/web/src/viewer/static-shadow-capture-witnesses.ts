// SPDX-License-Identifier: AGPL-3.0-or-later
import type * as Three from 'three';
import type {Exhibition} from '@exhibitos/spec';
import {freezeCanonical} from '@exhibitos/studio-contract';
import type {ShadowCapturePlan} from '../headless-static-shadow';
import type {StaticShadowArtworkRole} from './static-shadow-artwork-demand';
import {staticShadowMountedRoleIdentity} from './static-shadow-mounted-role-identity';
import {planStaticShadowStockFixtures} from './static-shadow-stock-fixture';

export async function planMountedStaticShadowWitnesses(three:typeof Three,plan:ShadowCapturePlan,document:Exhibition,current:()=>boolean) {
  const excluded=plan.nonblocking??[];
  if(!plan.roles.length||plan.roles.length>512||plan.depth.expected.length+excluded.length!==plan.roles.length||
    plan.artwork.length>plan.roles.length)return;
  const stock=await planStaticShadowStockFixtures(three,document,plan.depth.source,current);
  if(!stock||stock.length!==excluded.length)return;
  const pending=new Map(stock.map(row=>[row.role.key,row]));
  const nonblocking=new Map<string,(typeof stock)[number]['matches']>();
  for(const required of excluded){
    if(!required||required.outcome!=='excluded'||required.reason!=='nonblocking'||nonblocking.has(required.key))return;
    const known=pending.get(required.key);
    if(!known||known.excluded.proofSha256!==required.proofSha256)return;
    nonblocking.set(required.key,known.matches);
  }
  const roleKeys=new Set<string>();
  let drawnIndex=0;
  const artwork=new Map<string,StaticShadowArtworkRole>();
  for(const role of plan.artwork){
    if(!role?.key||artwork.has(role.key)||!role.artworkRevisionId||!role.assetId||
      !Number.isSafeInteger(role.bytes)||role.bytes<1||!/^[a-f0-9]{64}$/.test(role.sha256))return;
    artwork.set(role.key,role);
  }
  const witnesses=new Map<string,{branch:string;sha256:string}>();
  const drawKeys=new Set<string>();
  for(const role of plan.roles){
    if(!current()||!role?.key||roleKeys.has(role.key))return;
    const {key,branch}=role;
    roleKeys.add(key);
    if(nonblocking.has(key)){
      if(branch!==pending.get(key)?.role.branch||artwork.has(key))return;
      continue;
    }
    const expected=plan.depth.expected[drawnIndex++];
    if(expected?.key!==key||!Array.isArray(expected.draws)||!expected.draws.length)return;
    const asset=artwork.get(key);
    let identity:readonly unknown[];
    if((branch==='implicit-floor'&&/^room\/[^/]+\/implicit-floor$/.test(key)||
      branch==='surface-panels'&&/^surface\/[^/]+$/.test(key))&&!asset){
      identity=['ordinary-static-shadow-architecture',plan.depth.source,key,branch];
    }else if((branch==='ordinary-primary-glb'||branch==='ordinary-primary-png-plane')&&
      /^placement\/[^/]+\/artwork$/.test(key)&&asset){
      identity=['ordinary-static-shadow-artwork',plan.depth.source,key,branch,
        asset.artworkRevisionId,asset.assetId,asset.bytes,asset.sha256];
      artwork.delete(key);
    }else{
      const authored=asset===undefined?staticShadowMountedRoleIdentity(document,plan.depth.source,role):undefined;
      if(!authored)return;
      identity=authored;
    }
    for(const draw of expected.draws){
      if(!draw?.key||drawKeys.has(draw.key)||draw.casts!==true||drawKeys.size>=8192)return;
      drawKeys.add(draw.key);
    }
    const digest=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(freezeCanonical(identity))));
    const sha256=Array.from(digest,byte=>byte.toString(16).padStart(2,'0')).join('');
    if(!current()||sha256!==expected.provenanceSha256)return;
    witnesses.set(key,{branch,sha256});
  }
  if(!artwork.size&&drawnIndex===plan.depth.expected.length&&current())return {witnesses,nonblocking,drawKeys:[...drawKeys]};
}
