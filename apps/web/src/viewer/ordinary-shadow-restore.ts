// SPDX-License-Identifier: AGPL-3.0-or-later

/** A cached gallery may have expired while its document was suspended. */
export async function restoreOrdinaryShadowView(current:()=>boolean,check:()=>Promise<void>,
  redraw:()=>void,unavailable:()=>void){
  if(!current())return;
  try{await check();}
  catch{
    if(current())unavailable();
    return;
  }
  if(current())redraw();
}
