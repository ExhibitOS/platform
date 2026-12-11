// SPDX-License-Identifier: AGPL-3.0-or-later
import {expect,it,vi} from 'vitest';
import {restoreOrdinaryShadowView} from './ordinary-shadow-restore';

it('takes the ordinary refusal without redrawing an expired cached gallery',async()=>{
  const check=vi.fn().mockRejectedValue(Error('STATIC_DISPLAY_RIGHTS'));
  const redraw=vi.fn(),unavailable=vi.fn();
  await restoreOrdinaryShadowView(()=>true,check,redraw,unavailable);
  expect(check).toHaveBeenCalledOnce();
  expect(redraw).not.toHaveBeenCalled();
  expect(unavailable).toHaveBeenCalledOnce();
});

it.each([true,false])('discards the completed check if another page lifecycle has taken over (%s)',async available=>{
  let current=true;
  const redraw=vi.fn(),unavailable=vi.fn();
  await restoreOrdinaryShadowView(()=>current,async()=>{
    current=false;
    if(!available)throw Error('STATIC_DISPLAY_RIGHTS');
  },redraw,unavailable);
  expect(redraw).not.toHaveBeenCalled();
  expect(unavailable).not.toHaveBeenCalled();
});

it('redraws a still-current gallery only after checking it',async()=>{
  let settle!:()=>void;
  const available=new Promise<void>(resolve=>{settle=resolve;});
  const redraw=vi.fn(),unavailable=vi.fn();
  const restoring=restoreOrdinaryShadowView(()=>true,()=>available,redraw,unavailable);
  expect(redraw).not.toHaveBeenCalled();
  settle();
  await restoring;
  expect(redraw).toHaveBeenCalledOnce();
  expect(unavailable).not.toHaveBeenCalled();
});
