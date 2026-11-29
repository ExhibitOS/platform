// SPDX-License-Identifier: AGPL-3.0-or-later
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {fileURLToPath} from 'node:url';
import {build} from 'esbuild';
import {chromium} from '@playwright/test';

const root=fileURLToPath(new URL('..',import.meta.url));
const source=`
import * as THREE from 'three';
import {installOwnedStaticShadowReceiverFrames} from './apps/web/src/viewer/static-shadow-receiver-pass.ts';
import {bindStaticShadowReceiverNormals} from './apps/web/src/viewer/static-shadow-receiver-normals.ts';
import {observeLiveShadowFrame} from './apps/web/src/viewer/static-shadow-frame-observation.ts';
import {installBoundedShadows} from './apps/web/src/viewer/shadows.ts';

export async function probe(valid){
  const scene=new THREE.Scene(),room=new THREE.Group();
  scene.add(room);
  const renderer=new THREE.WebGLRenderer({preserveDrawingBuffer:true});
  renderer.setSize(128,128);
  document.body.append(renderer.domElement);
  renderer.domElement.style.opacity='0';
  const camera=new THREE.PerspectiveCamera(55,1,.05,40);
  camera.position.set(3,2,6);camera.lookAt(0,0,0);camera.updateMatrixWorld();
  const light=new THREE.SpotLight(0xffffff,80,15,Math.PI/4);
  light.position.set(1,3,2);scene.add(light,light.target);
  const receiver=new THREE.Mesh(new THREE.PlaneGeometry(5,5),new THREE.MeshStandardMaterial({color:0xc8c8c8,side:THREE.DoubleSide}));
  receiver.rotation.x=-Math.PI/2;room.add(receiver);
  const caster=new THREE.Mesh(new THREE.BoxGeometry(1,1,1),new THREE.MeshStandardMaterial({color:0xaacccc}));
  caster.position.y=.5;room.add(caster);scene.updateMatrixWorld(true);
  const live=installBoundedShadows(THREE,renderer,[{light,room,authoredCastShadow:true}],false,64*1024*1024,()=>{});
  let owned,bytes=0,uncertain=false;
  try{
    live.flush(camera);
    const norm=await bindStaticShadowReceiverNormals(THREE,receiver,()=>true,()=>true);
    const raw=new Uint8Array(16*16*4).fill(255);
    const sha256=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',raw)),v=>v.toString(16).padStart(2,'0')).join('');
    const project={sourceId:'spot',width:16,height:16,bytes:raw,sha256,clipFromWorld:new THREE.Matrix4().toArray(),
      normalBias:.01,bias:0,radius:1,intensity:1};
    owned=await installOwnedStaticShadowReceiverFrames(THREE,renderer,scene,camera,
      {current:()=>true,reserve(count){bytes+=count;return ()=>bytes-=count;}},
      {quality:'compact',variants:['compact','detailed'].map(quality=>({quality,projection:[project],
        edges:[{sourceId:'spot',receiver:'floor',status:'covered'}]})),
      lights:[{sourceId:'spot',kind:'spot',light}],receivers:[{key:'floor',mesh:receiver,group:null,
        material:receiver.material,normalSha256:valid?norm.sha256:'0'.repeat(64),current:()=>true}],
      maxOwnedBytes:8*1024*1024},live,()=>{uncertain=true;});
    function frame(){
      const accepted=owned?.beforeFrame()===true;
      if(!accepted)live.flush(camera);
      const counters=observeLiveShadowFrame(THREE,renderer,scene,()=>renderer.render(scene,camera));
      live.afterRender();
      renderer.domElement.style.opacity='';
      return {...counters,mode:accepted?'baked':'live'};
    }
    const first=frame();
    camera.position.x+=.5;camera.lookAt(0,0,0);camera.updateMatrixWorld();const moved=frame();
    await owned?.dispose();
    return {qualified:!!owned,first,moved,bytes,uncertain};
  }finally{
    live.dispose();renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();
    receiver.geometry.dispose();caster.geometry.dispose();receiver.material.dispose();caster.material.dispose();
  }
}
`;

test('first drawn synthetic frame uses linked baked receivers, or the actual live fallback',{timeout:30000},async()=>{
  const {outputFiles}=await build({stdin:{contents:source,resolveDir:root,loader:'ts'},bundle:true,
    write:false,platform:'browser',format:'esm'});
  const origin='http://127.0.0.1:41942',body=outputFiles[0].text;
  const browser=await chromium.launch({headless:true,args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
  try{
    const page=await browser.newPage();
    await page.route(origin+'/**',route=>route.fulfill(route.request().url().endsWith('/entry.js')
      ?{contentType:'text/javascript',body}:{contentType:'text/html',body:'<!doctype html><body>'}));
    await page.goto(origin+'/');
    const {good,refused}=await page.evaluate(async origin=>{
      const {probe}=await import(origin+'/entry.js');
      return {good:await probe(true),refused:await probe(false)};
    },origin);
    const baked={liveMaps:0,liveMapPasses:0,liveDepthSubmissions:0,mode:'baked'};
    assert.deepEqual(good,{qualified:true,first:baked,moved:baked,bytes:0,uncertain:false});
    assert.equal(refused.qualified,false);
    assert.equal(refused.first.mode,'live');
    assert.ok(refused.first.liveMaps>0&&refused.first.liveDepthSubmissions>0,JSON.stringify(refused));
    assert.equal(refused.bytes,0);
    assert.equal(refused.uncertain,false);
  }finally{await browser.close();}
});
