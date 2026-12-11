// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import {PassThrough,Writable} from 'node:stream';
import {test} from 'node:test';
import {openNativeOrdinaryBakePipe} from './native-ordinary-bake-pipe.mjs';

const frame=value=>{
 const body=Buffer.from(value);
 const wire=Buffer.alloc(body.length+4);
 wire.writeUInt32BE(body.length);
 body.copy(wire,4);
 return wire;
};

test('ordinary Bake owns distinct credited buffers and resumes one control exchange',async()=>{
 const input=new PassThrough();
 const output=new Writable({write(bytes,_encoding,done){
  const {kind}=JSON.parse(bytes.subarray(4));
  if(kind==='settled-resources')input.write(Buffer.concat([frame('first'),frame('second')]));
  if(kind==='staged')input.write(frame('ack'));
  done();
 }});
 const channel=openNativeOrdinaryBakePipe(input,output,new AbortController().signal);
 try{
  const resources=await channel.readResources({kind:'settled-resources'},[5,6]);
  assert.equal(resources[0].toString(),'first');
  resources[0].fill(0);
  assert.equal(resources[1].toString(),'second');
  const ack=await channel.exchange({kind:'staged'},1024);
  assert.equal(ack.toString(),'ack');
  channel.idle();
 }finally{channel.close();}
});

for(const bad of [frame('wrong'),Buffer.concat([frame('ack'),frame('trailing')])]){
 test(`ordinary Bake refuses invalid credited/control data (${bad.length} bytes)`,async()=>{
  const input=new PassThrough();
  const output=new Writable({write(_bytes,_encoding,done){input.write(bad);done();}});
  const channel=openNativeOrdinaryBakePipe(input,output,new AbortController().signal);
  try{
   const run=bad.length===9?channel.readResources({kind:'settled-resources'},[3]):channel.exchange({kind:'staged'},1024);
   await assert.rejects(run,/NATIVE_ORDINARY_BAKE_PIPE/);
   assert(channel.signal.aborted);
  }finally{channel.close();}
 });
}

test('deadline aborts an occupied write without wiping bytes before its callback',async()=>{
 const input=new PassThrough();
 const deadline=new AbortController();
 const started=Promise.withResolvers();
 const output=new Writable({write(bytes,_encoding,done){started.resolve({bytes,done});}});
 const channel=openNativeOrdinaryBakePipe(input,output,deadline.signal);
 try{
  const sent=channel.send({kind:'owned'});
  const {bytes,done}=await started.promise;
  deadline.abort(Error('TEST_DEADLINE'));
  await assert.rejects(sent,/NATIVE_ORDINARY_BAKE_PIPE/);
  assert.equal(JSON.parse(bytes.subarray(4)).kind,'owned');
  done();
  assert(bytes.every(byte=>byte===0));
 }finally{channel.close();}
});
