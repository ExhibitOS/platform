// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import {expect,it,vi} from 'vitest';
import {furnishingCatalogueEntry,furnishingAsset} from '@exhibitos/studio-contract';
import {installCatalogOtherVisuals} from './catalog-bench-renderer';

it('exposes a pedestal model only after the normal catalogue mount commits', async () => {
 const loader=await import('./catalog-furnishing-loader');
 const roomId='10000000-0000-4000-8000-000000000001',hostId='10000000-0000-4000-8000-000000000002';
 const asset=furnishingAsset('10000000-0000-4000-8000-000000000003','rectangular-plinth');
 const room=new three.Group(),host=new three.Group(),stock=new three.Mesh();
 room.add(host);host.add(stock);
 const pose={position:[0,0,0] as [number,number,number],rotation:[0,0,0,1] as [number,number,number,number],scale:[1,1,1] as [number,number,number]};
 const item={asset,binding:{hostKind:'pedestal' as const,hostId,assetId:asset.id,pose:{position:pose.position,yaw:0,scale:1}},
  resolved:{roomId,source:furnishingCatalogueEntry(asset.catalogId),parent:pose,pose},
  source:{url:'/synthetic-plinth',fetcher:vi.fn<typeof fetch>(),check:async()=>{}}};
 const spy=vi.spyOn(loader,'loadCatalogModel');
 try{
  for(const fail of [true,false]){
   const replacement=new three.Group();
   spy.mockResolvedValueOnce({model:replacement,resident:1,triangles:1,dispose:()=>replacement.removeFromParent()});
   const instance=installCatalogOtherVisuals(three,[item],new Map([[roomId,room]]),new Map(),new Map([[hostId,[stock]]]),
    new AbortController().signal,()=>false,100,()=>{
     expect(stock.visible).toBe(false);
     expect(instance.mountedModel('pedestal',hostId)).toBeUndefined();
     if(fail)throw Error('reject mount');
    });
   try{
    expect(instance.mountedModel('pedestal',hostId)).toBeUndefined();
    expect(await instance.start()).toEqual([{kind:'pedestal',id:hostId,status:fail?'fallback':'ready'}]);
    expect(instance.mountedModel('pedestal',hostId)).toBe(fail?undefined:replacement);
    expect(stock.visible).toBe(fail);
   }finally{instance.dispose();}
   expect(instance.mountedModel('pedestal',hostId)).toBeUndefined();
   expect(host.children).toEqual([stock]);
   expect(stock.visible).toBe(true);
  }
 }finally{spy.mockRestore();stock.geometry.dispose();(stock.material as three.Material).dispose();}
});
