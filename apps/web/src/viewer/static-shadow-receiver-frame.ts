// SPDX-License-Identifier: AGPL-3.0-or-later

/** Transfer one settled ordinary frame from live to the installed baked
 * receiver. Run before the ordinary live flush and visible draw. */
export function ownStaticShadowReceiverFrames(
  live: {setSuspended(value:boolean):void},
  baked: {prepareFrame():boolean;dispose():Promise<void>},
  warmUp:()=>void,
  reportUnconfirmed:(error:unknown)=>void,
) {
  let warmed=false;
  let closing:Promise<void>|undefined;
  const dispose=()=>{
    if(!closing){
      live.setSuspended(false);
      closing=baked.dispose();
      void closing.catch(reportUnconfirmed);
    }
    return closing;
  };
  return {
    beforeFrame(){
      if(closing)return false;
      try{
        if(!warmed){
          live.setSuspended(true);
          warmUp();
          warmed=true;
        }
        if(baked.prepareFrame())return true;
      }catch{
        // Failure still leaves the ordinary live stage available this frame.
      }
      void dispose();
      return false;
    },
    dispose,
  };
}
