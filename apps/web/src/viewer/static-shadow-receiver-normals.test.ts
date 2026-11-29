// SPDX-License-Identifier: AGPL-3.0-or-later
import {expect,test} from 'vitest';
import * as three from 'three';
import {bindStaticShadowReceiverNormals} from './static-shadow-receiver-normals';

test('matches independently constructed receiver normals and fails on byte or affine pose drift',async()=>{
 const first=new three.Mesh(new three.PlaneGeometry(),new three.MeshStandardMaterial());
 const second=first.clone();
 second.geometry=first.geometry.clone();
 let current=true;
 const bind=(mesh:three.Mesh)=>bindStaticShadowReceiverNormals(three,mesh,()=>current,bytes=>bytes<10000);
 try{
  const expected=await bind(first), mounted=await bind(second);
  expect(expected?.sha256).toMatch(/^[a-f0-9]{64}$/);
  expect(mounted?.sha256).toBe(expected?.sha256);
  const normal=second.geometry.getAttribute('normal');
  normal.setXYZ(0,0,1,0);
  expect(mounted?.current()).toBe(false);
  expect((await bind(second))?.sha256).not.toBe(expected?.sha256);
  normal.setXYZ(0,0,0,1);
  expect(mounted?.current()).toBe(true);
  second.scale.z=2;
  expect(mounted?.current()).toBe(false);
  expect((await bind(second))?.sha256).not.toBe(expected?.sha256);
  second.scale.z=0;
  expect(await bind(second)).toBeUndefined();
  current=false;
  expect(expected?.current()).toBe(false);
 }finally{
  first.geometry.dispose();second.geometry.dispose();first.material.dispose();
 }
});
