// SPDX-License-Identifier: AGPL-3.0-or-later
import {reportPlaybackFrameFailure,type PlaybackFrameFailure,type PlaybackFrameFailureObserver} from './static-shadow-playback-refusal';

type PreparePhase=Extract<PlaybackFrameFailure['phase'],'prepare'|'after-lighting'>;

/** Transfer one settled ordinary frame from live to the installed baked
 * receiver. Run before the ordinary live flush and visible draw. */
export function ownStaticShadowReceiverFrames(
  live: {setSuspended(value:boolean):void},
  baked: {canTransfer?():boolean;prepareFrame(phase:PreparePhase):boolean;dispose():Promise<void>},
  warmUp:()=>void,
  reportUnconfirmed:(error:unknown)=>void,
  reportWarmUpRefusal?:()=>void,
  reportFailure?:PlaybackFrameFailureObserver,
) {
  // Keep the existing release contract for callers without a transfer guard.
  let resumeLiveOnDispose=baked.canTransfer===undefined,warmed=false;
  let closing:Promise<void>|undefined;
  const dispose=()=>{
    if(!closing){
      if(resumeLiveOnDispose)live.setSuspended(false);
      closing=baked.dispose();
      void closing.catch(reportUnconfirmed);
    }
    return closing;
  };
  return {
    beforeFrame(check:PreparePhase='prepare'){
      if(closing){reportPlaybackFrameFailure(reportFailure,check,'controller');return false;}
      let phase:PlaybackFrameFailure['phase']=check;
      try{
        if(!warmed){
          phase='live-transfer';
          if(baked.canTransfer?.()===false){
            reportPlaybackFrameFailure(reportFailure,phase,'mounted');
            void dispose();
            return false;
          }
          resumeLiveOnDispose=true;
          live.setSuspended(true);
          phase='warm-up';
          warmUp();
          warmed=true;
        }
        phase=check;
        if(baked.prepareFrame(check))return true;
      }catch{
        reportPlaybackFrameFailure(reportFailure,phase,'exception');
        if(!warmed)reportWarmUpRefusal?.();
        // Failure still leaves the ordinary live stage available this frame.
      }
      void dispose();
      return false;
    },
    dispose,
  };
}
