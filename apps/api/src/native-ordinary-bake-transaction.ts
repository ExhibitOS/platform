// SPDX-License-Identifier: AGPL-3.0-or-later
import type {Pool,PoolClient} from 'pg';
import {ApiError} from './api-error.ts';

export type NativeBakeFence={signal:AbortSignal;deadlineMs:number};

/** Ordinary bake only reads DB state. A disconnected or expired job discards
 * its checked-out connection, including any transaction-scoped lock waits. */
export async function nativeBakeTransaction<T>(pool:Pool,fence:NativeBakeFence,work:(client:PoolClient)=>Promise<T>):Promise<T>{
 const unavailable=()=>new ApiError(409,'NATIVE_ORDINARY_BAKE_UNAVAILABLE');
 const {signal,deadlineMs}=fence;
 if(signal.aborted||Date.now()>=deadlineMs)throw unavailable();
 let client:PoolClient|undefined;
 let cancelled=false;
 const release=(discard:boolean)=>{const held=client;client=undefined;held?.release(discard);};
 let abort:()=>void=()=>{};
 const stopped=new Promise<never>((_resolve,reject)=>{
  abort=()=>{cancelled=true;release(true);reject(unavailable());};
  signal.addEventListener('abort',abort,{once:true});
 });
 try{
  return await Promise.race([stopped,(async()=>{
   const acquired=await pool.connect();
   if(cancelled){acquired.release();throw unavailable();}
   client=acquired;
   const remaining=deadlineMs-Date.now();
   if(remaining<1)throw unavailable();
   await acquired.query('BEGIN ISOLATION LEVEL READ COMMITTED');
   const sqlBudget=deadlineMs-Date.now();
   if(cancelled||sqlBudget<1)throw unavailable();
   await acquired.query("SELECT set_config('statement_timeout',$1,true),set_config('lock_timeout',$1,true),set_config('idle_in_transaction_session_timeout',$1,true)",[`${sqlBudget}ms`]);
   if(cancelled||Date.now()>=deadlineMs)throw unavailable();
   const result=await work(acquired);
   if(cancelled||Date.now()>=deadlineMs)throw unavailable();
   await acquired.query('COMMIT');
   if(cancelled||Date.now()>=deadlineMs)throw unavailable();
   release(false);
   return result;
  })()]);
 }finally{
  signal.removeEventListener('abort',abort);
  release(true);
 }
}
