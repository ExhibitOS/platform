// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {nativeBakeTransaction} from '../apps/api/src/native-ordinary-bake-transaction.ts';

const fence=controller=>({signal:controller.signal,deadlineMs:Date.now()+1000});

test('ordinary bake returns a socket that arrives after cancelled pool acquisition',async()=>{
 const controller=new AbortController();
 const acquired=Promise.withResolvers();
 const returned=Promise.withResolvers();
 const pool={connect:()=>acquired.promise};
 const pending=nativeBakeTransaction(pool,fence(controller),()=>assert.fail('cancelled callback ran'));
 controller.abort();
 await assert.rejects(pending,/NATIVE_ORDINARY_BAKE_UNAVAILABLE/);
 acquired.resolve({release:returned.resolve});
 assert.equal(await returned.promise,undefined);
});

for(const where of ['work','commit']){
 test(`ordinary bake cancellation discards the original connection during ${where}`,async()=>{
  const controller=new AbortController();
  const blocked=Promise.withResolvers();
  const reached=Promise.withResolvers();
  const releases=[];
  const queries=[];
  const client={query:async(sql,parameters)=>{
   queries.push([sql,parameters]);
   if(where==='commit'&&sql==='COMMIT'){reached.resolve();await blocked.promise;}
  },release:discard=>releases.push(discard)};
  const pending=nativeBakeTransaction({connect:async()=>client},fence(controller),async()=>{
   if(where==='work'){reached.resolve();await blocked.promise;}
   return 'no late success';
  });
  await reached.promise;
  assert.equal(queries[0][0],'BEGIN ISOLATION LEVEL READ COMMITTED');
  assert.match(queries[1][0],/statement_timeout.*lock_timeout.*idle_in_transaction_session_timeout/);
  assert.match(queries[1][1][0],/^[1-9][0-9]*ms$/);
  controller.abort();
  await assert.rejects(pending,/NATIVE_ORDINARY_BAKE_UNAVAILABLE/);
  blocked.resolve();
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(releases,[true]);
  assert.equal(queries.some(([sql])=>sql==='COMMIT'),where==='commit');
 });
}

test('ordinary bake returns a normal connection only after commit',async()=>{
 const events=[];
 const client={query:async sql=>events.push(sql),release:discard=>events.push(discard)};
 const value=await nativeBakeTransaction({connect:async()=>client},fence(new AbortController()),async()=>7);
 assert.equal(value,7);
 assert.equal(events[0],'BEGIN ISOLATION LEVEL READ COMMITTED');
 assert.deepEqual(events.slice(-2),['COMMIT',false]);
});
