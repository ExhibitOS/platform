// SPDX-License-Identifier: AGPL-3.0-or-later
import {randomBytes} from 'node:crypto';
import {parseStaticJson} from '../apps/web/src/static-json.mjs';

const controlLimit=4096, resourceLimit=25*1024*1024, totalResources=100*1024*1024;
const invalid=()=>Error('NATIVE_ORDINARY_BAKE_PIPE');
const size=(n,max)=>Number.isSafeInteger(n)&&n>0&&n<=max;

/** Framing on the original owned standard streams. A read owns its returned
 * buffers. Only a declared binary roster can span adjacent input frames. */
export function openNativeOrdinaryBakePipe(input,output,deadline){
 const cancellation=new AbortController();
 const signal=AbortSignal.any([deadline,cancellation.signal]);
 let pending,writing=false,closed=false,awaitingEof=false,ended=false;
 const abort=()=>cancellation.abort(invalid());
 const eof=Promise.withResolvers();
 eof.promise.catch(()=>{});

 function stopped(){
  if(pending){
   const {reject,buffers}=pending;
   pending=undefined;
   for(const bytes of buffers)bytes.fill(0);
   reject(invalid());
  }
  input.destroy();
  if(!closed)output.destroy();
  eof.reject(invalid());
 }
 function pump(){
  if(closed||signal.aborted)return;
  if(!pending){if(input.readableLength)abort();return;}
  const task=pending;
  while(task.index<task.count){
   const first=task.credit&&task.index===0;
   if(task.length===undefined){
    const header=input.read(4);
    if(header===null)return;
    const length=Buffer.isBuffer(header)&&header.length===4?header.readUInt32BE(0):0;
    if(Buffer.isBuffer(header))header.fill(0);
    if(!size(length,first?controlLimit:task.limit)||task.exact&&!first&&length!==task.exact[task.index-1]){abort();return;}
    task.length=length;
   }
   const bytes=input.read(task.length);
   if(bytes===null)return;
   if(!Buffer.isBuffer(bytes)||bytes.length!==task.length){if(Buffer.isBuffer(bytes))bytes.fill(0);abort();return;}
   // Node can slice one input chunk across frames. No returned byte aliases
   // the stream's remainder or any other frame kept by the caller.
   if(first){
    try{if(!task.credit(parseStaticJson(bytes,controlLimit))){abort();return;}}
    catch{abort();return;}
    finally{bytes.fill(0);}
   }else{
    task.buffers.push(Buffer.from(bytes));
    bytes.fill(0);
   }
   task.length=undefined;
   task.index++;
  }
  if(input.readableLength){abort();return;}
  pending=undefined;
  if(task.last)awaitingEof=true;
  task.resolve(task.buffers);
 }
 const end=()=>{
  if(!awaitingEof||pending||input.readableLength){abort();return;}
  ended=true;
  eof.resolve();
 };
 const gone=()=>{if(!ended)abort();};
 input.on('readable',pump);
 input.once('end',end);
 input.once('error',abort);
 input.once('close',gone);
 output.on('error',abort);
 signal.addEventListener('abort',stopped,{once:true});

 function read(limit,{exact,credit,last}={}){
  if(closed||signal.aborted||pending||awaitingEof||!size(limit,resourceLimit))return Promise.reject(invalid());
  return new Promise((resolve,reject)=>{
   pending={limit,exact,credit,last,count:exact?exact.length+1:1,index:0,buffers:[],resolve,reject};
   pump();
  });
 }
 async function sendBytes(bytes,limit){
  signal.throwIfAborted();
  if(closed||writing||!Buffer.isBuffer(bytes)||!size(limit,resourceLimit)||!size(bytes.length,limit))throw invalid();
  writing=true;
  const frame=Buffer.alloc(4+bytes.length);
  frame.writeUInt32BE(bytes.length);
  bytes.copy(frame,4);
  try{
   await new Promise((resolve,reject)=>{
    const cancel=()=>reject(invalid());
    signal.addEventListener('abort',cancel,{once:true});
    const done=error=>{
     signal.removeEventListener('abort',cancel);
     frame.fill(0);
     if(error){abort();reject(invalid());}else resolve();
    };
    try{output.write(frame,done);}catch(error){done(error);}
   });
   signal.throwIfAborted();
  }finally{writing=false;}
 }
 async function send(value,limit=controlLimit){
  const bytes=Buffer.from(JSON.stringify(value));
  try{await sendBytes(bytes,limit);}finally{bytes.fill(0);}
 }
 function idle(){
  signal.throwIfAborted();
  if(closed||pending||writing||input.readableLength)throw invalid();
 }
 async function request(value,limit,options){
  idle();
  const incoming=read(limit,options);
  incoming.catch(()=>{});
  try{await send(value);return await incoming;}
  catch(error){abort();for(const bytes of await incoming.catch(()=>[]))bytes.fill(0);throw error;}
 }
 async function exchange(value,limit,last=false){
  const exchangeId=randomBytes(16).toString('hex');
  const [bytes]=await request({...value,exchangeId},limit,{last});
  try{
   const reply=parseStaticJson(bytes,limit);
   if(reply?.exchangeId!==exchangeId)throw invalid();
   delete reply.exchangeId;
   if(last)await eof.promise;
   signal.throwIfAborted();
   return reply;
  }catch(error){abort();throw error;}
  finally{bytes.fill(0);}
 }
 return {
  signal,send,sendBytes,idle,
  async startup(){const [bytes]=await read(controlLimit);return bytes;},
  exchange,
  readResources(credit,roster){
   if(!Array.isArray(roster)||!size(roster.length,64)||roster.some(n=>!size(n,resourceLimit))||
      roster.reduce((sum,n)=>sum+n,0)>totalResources)throw invalid();
   const exchangeId=randomBytes(16).toString('hex');
   const fields={...credit,kind:'resource-credit-accepted',exchangeId};
   return request({...credit,exchangeId},resourceLimit,{exact:[...roster],credit:reply=>
    !!reply&&Object.keys(reply).length===Object.keys(fields).length&&Object.entries(fields).every(([key,value])=>reply[key]===value)});
  },
  close(){
   closed=true;
   input.off('readable',pump);
   input.off('end',end);
   input.off('error',abort);
   input.off('close',gone);
   abort();
   signal.removeEventListener('abort',stopped);
   // Keep the output error listener for callbacks still draining at exit.
  },
 };
}
