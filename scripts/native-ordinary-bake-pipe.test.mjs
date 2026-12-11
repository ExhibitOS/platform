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
  const {kind,exchangeId}=JSON.parse(bytes.subarray(4));
  if(kind==='settled-resources')input.write(Buffer.concat([
   frame(JSON.stringify({kind:'resource-credit-accepted',exchangeId})),frame('first'),frame('second'),
  ]));
  if(kind==='staged')input.write(frame(JSON.stringify({kind:'ack',exchangeId})));
  done();
 }});
 const channel=openNativeOrdinaryBakePipe(input,output,new AbortController().signal);
 try{
  const resources=await channel.readResources({kind:'settled-resources'},[5,6]);
  assert.equal(resources[0].toString(),'first');
  resources[0].fill(0);
  assert.equal(resources[1].toString(),'second');
  const ack=await channel.exchange({kind:'staged'},1024);
  assert.equal(ack.kind,'ack');
  channel.idle();
 }finally{channel.close();}
});

for(const bad of ['credit','trailing','wrong echo']){
 test(`ordinary Bake refuses ${bad}`,async()=>{
  const input=new PassThrough();
  const output=new Writable({write(bytes,_encoding,done){
   const {exchangeId}=JSON.parse(bytes.subarray(4));
   const ack=frame(JSON.stringify({kind:'ack',exchangeId:bad==='wrong echo'?'0'.repeat(32):exchangeId}));
   input.write(bad==='trailing'?Buffer.concat([ack,frame('trailing')]):ack);
   done();
  }});
  const channel=openNativeOrdinaryBakePipe(input,output,new AbortController().signal);
  try{
   const run=bad==='credit'?channel.readResources({kind:'settled-resources'},[3]):channel.exchange({kind:'staged'},1024);
   await assert.rejects(run,/NATIVE_ORDINARY_BAKE_PIPE/);
   assert(channel.signal.aborted);
  }finally{channel.close();}
 });
}

for(const close of ['exact','trailing','partial']){
 test(`final authority requires clean input EOF (${close})`,async()=>{
  const input=new PassThrough();
  const output=new Writable({write(bytes,_encoding,done){
   const {exchangeId}=JSON.parse(bytes.subarray(4));
   const ack=frame(JSON.stringify({kind:'authority-settled',exchangeId}));
   input.end(close==='exact'?ack:close==='trailing'?Buffer.concat([ack,Buffer.from([1])]):ack.subarray(0,-1));
   // The peer has the full outbound request even if Node's callback has not run.
   setImmediate(done);
  }});
  const channel=openNativeOrdinaryBakePipe(input,output,new AbortController().signal);
  try{
   const result=channel.exchange({kind:'awaiting-authority'},1024,true);
   if(close==='exact'){
    assert.equal((await result).kind,'authority-settled');
    channel.idle();
   }else await assert.rejects(result,/NATIVE_ORDINARY_BAKE_PIPE/);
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
