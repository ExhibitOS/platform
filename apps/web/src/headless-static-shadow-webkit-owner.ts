// SPDX-License-Identifier: AGPL-3.0-or-later
import {startOwnedStaticShadowWebKitCapture as capture} from './headless-static-shadow-webkit';
import {startOwnedStaticShadowWebKitPlan as plan} from './headless-static-shadow-webkit-plan';
export {closeOwnedStaticShadowWebKitCapture, readOwnedStaticShadowWebKitChunk} from './headless-static-shadow-webkit';
export {closeOwnedStaticShadowWebKitPlan, readOwnedStaticShadowWebKitPlanChunk} from './headless-static-shadow-webkit-plan';

let started=false;
function claim(){
  if(started)throw Error('STATIC_SHADOW_WK_DOCUMENT_USED');
  started=true;
}

export function startOwnedStaticShadowWebKitCapture(input:Parameters<typeof capture>[0]){
  claim();
  return capture(input);
}

export function startOwnedStaticShadowWebKitPlan(input:Parameters<typeof plan>[0]){
  claim();
  return plan(input);
}
