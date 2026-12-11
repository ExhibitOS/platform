// SPDX-License-Identifier: AGPL-3.0-or-later
const controlLimit=4096, resourceLimit=25*1024*1024, totalResources=100*1024*1024;
const invalid=()=>Error('NATIVE_ORDINARY_BAKE_PIPE');
const size=(n,max)=>Number.isSafeInteger(n)&&n>0&&n<=max;

/** Framing on the original owned standard streams. A read owns its returned
 * buffers. Only a declared binary roster can span adjacent input frames. */
export function openNativeOrdinaryBakePipe(input,output,deadline){
 const cancellation=new AbortController();
 const signal=AbortSignal.any([deadline,cancellation.signal]);
 let pending,writing=false,closed=false;
 const abort=()=>cancellation.abort(invalid());

 function stopped(){
  if(pending){
   const {reject,buffers}=pending;
   pending=undefined;
   for(const bytes of buffers)bytes.fill(0);
   reject(invalid());
  }
  input.destroy();
  if(!closed)output.destroy();
 }
 function pump(){
  if(closed||signal.aborted)return;
  if(!pending){if(input.readableLength)abort();return;}
  const task=pending;
  while(task.buffers.length<task.count){
   if(task.length===undefined){
    const header=input.read(4);
    if(header===null)return;
    const length=Buffer.isBuffer(header)&&header.length===4?header.readUInt32BE(0):0;
    if(Buffer.isBuffer(header))header.fill(0);
    if(!size(length,task.limit)||task.exact&&length!==task.exact[task.buffers.length]){abort();return;}
    task.length=length;
   }
   const bytes=input.read(task.length);
   if(bytes===null)return;
   if(!Buffer.isBuffer(bytes)||bytes.length!==task.length){if(Buffer.isBuffer(bytes))bytes.fill(0);abort();return;}
   // Node can slice one input chunk across frames. No returned byte aliases
   // the stream's remainder or any other frame kept by the caller.
   task.buffers.push(Buffer.from(bytes));
   bytes.fill(0);
   task.length=undefined;
  }
  if(input.readableLength){abort();return;}
  pending=undefined;
  task.resolve(task.buffers);
 }
 input.on('readable',pump);
 input.once('end',abort);
 input.once('error',abort);
 input.once('close',abort);
 output.on('error',abort);
 signal.addEventListener('abort',stopped,{once:true});

 function read(limit,exact){
  if(closed||signal.aborted||pending||!size(limit,resourceLimit))return Promise.reject(invalid());
  return new Promise((resolve,reject)=>{
   pending={limit,exact,count:exact?.length??1,buffers:[],resolve,reject};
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
 async function request(value,limit,exact){
  idle();
  const incoming=read(limit,exact);
  incoming.catch(()=>{});
  try{await send(value);return await incoming;}
  catch(error){abort();for(const bytes of await incoming.catch(()=>[]))bytes.fill(0);throw error;}
 }
 return {
  signal,send,sendBytes,idle,
  async startup(){const [bytes]=await read(controlLimit);return bytes;},
  async exchange(value,limit){const [bytes]=await request(value,limit);return bytes;},
  readResources(credit,roster){
   if(!Array.isArray(roster)||!size(roster.length,64)||roster.some(n=>!size(n,resourceLimit))||
      roster.reduce((sum,n)=>sum+n,0)>totalResources)throw invalid();
   return request(credit,resourceLimit,[...roster]);
  },
  close(){
   closed=true;
   input.off('readable',pump);
   input.off('end',abort);
   input.off('error',abort);
   input.off('close',abort);
   abort();
   signal.removeEventListener('abort',stopped);
   // Keep the output error listener for callbacks still draining at exit.
  },
 };
}
