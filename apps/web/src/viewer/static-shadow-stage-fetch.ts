// SPDX-License-Identifier: AGPL-3.0-or-later

const member=/^\/(?:static-publication-index\.json|data\/[a-f0-9]{64}\.(?:json|bin)|(?:floor-textures|surface-material-textures)\/(?:[A-Za-z0-9_-]+\/)+[A-Za-z0-9_-]+\.png)$/;

/** The dedicated observer's nonpersistent store has only the per-job cookie.
 * This fetch capability never escapes the held capture's publication owner. */
export function ownedStaticShadowStageFetch(signal:AbortSignal,current:()=>boolean,failed?:()=>void):typeof fetch{
  const origin=globalThis.location?.origin;
  return async (path,init)=>{
    if(!origin||!/^http:\/\/127\.0\.0\.1:[1-9][0-9]{0,4}$/.test(origin)||
      globalThis.location?.origin!==origin||!current()||signal.aborted||
      typeof path!=='string'||!member.test(path)||init?.method!==undefined&&init.method!=='GET')
      throw Error('STATIC_SHADOW_STAGE_MEMBER');
    const requestSignal=init?.signal?AbortSignal.any([signal,init.signal]):signal;
    requestSignal.throwIfAborted();
    try{
      const response=await fetch(path,{method:'GET',mode:'same-origin',credentials:'same-origin',cache:'no-store',redirect:'error',signal:requestSignal});
      if(!response.ok&&current())failed?.();
      return response;
    }catch(error){
      if(current())failed?.();
      throw error;
    }
  };
}
