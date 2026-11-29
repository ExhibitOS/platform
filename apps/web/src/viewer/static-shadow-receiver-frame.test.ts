// SPDX-License-Identifier: AGPL-3.0-or-later
import {expect,it,vi} from 'vitest';
import {ownStaticShadowReceiverFrames} from './static-shadow-receiver-frame';

it('warms once and returns live responsibility before a failed visible frame',async()=>{
  const order:string[]=[];
  const ready=vi.fn().mockReturnValueOnce(true).mockReturnValueOnce(true).mockReturnValue(false);
  const dispose=vi.fn(async()=>{order.push('retire');});
  const frame=ownStaticShadowReceiverFrames({setSuspended:value=>{order.push(value?'suspend':'resume');}},
    {prepareFrame:ready,dispose},()=>{order.push('compile');},vi.fn());
  const draw=()=>{order.push(frame.beforeFrame()?'baked':'flush live');};
  draw();draw();draw();draw();
  await frame.dispose();
  expect(order).toEqual(['suspend','compile','baked','baked','resume','retire','flush live','flush live']);
  expect(ready).toHaveBeenCalledTimes(3);
  expect(dispose).toHaveBeenCalledOnce();
});

it('returns live after a compile failure and reports unconfirmed receiver retirement',async()=>{
  const live={setSuspended:vi.fn()};
  const error=new Error('unconfirmed');
  const baked={prepareFrame:vi.fn(),dispose:vi.fn(async()=>{throw error;})};
  const report=vi.fn();
  const frame=ownStaticShadowReceiverFrames(live,baked,()=>{throw new Error('compile failed');},report);
  expect(frame.beforeFrame()).toBe(false);
  expect(live.setSuspended.mock.calls).toEqual([[true],[false]]);
  expect(baked.prepareFrame).not.toHaveBeenCalled();
  await expect(frame.dispose()).rejects.toBe(error);
  expect(report).toHaveBeenCalledExactlyOnceWith(error);
});
