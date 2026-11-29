// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  bindStaticShadowBake,staticSpotSamplingPolicySha256,
  type StaticShadowBakeCandidate,type StaticShadowInventory,type StaticSpotSamplingRow,
} from '@exhibitos/studio-contract';
import type {PublicPublication} from '../publication-client';
import {privateStaticShadowCompanions} from './private-static-shadow-companions';
import type {StaticShadowRealization} from './static-shadow-realization';
import {installOwnedStaticShadowReceiverFrames} from './static-shadow-receiver-pass';

type FrameInputs=Parameters<typeof installOwnedStaticShadowReceiverFrames>;
type ReceiverInput=FrameInputs[5];
type Quality=ReceiverInput['quality'];
export type OrdinaryShadowMountedWitness=Readonly<{
  lights:ReceiverInput['lights'];
  receivers:readonly Omit<ReceiverInput['receivers'][number],'normalSha256'>[];
  current():boolean;
  close():void;
}>;
type SceneScope=Readonly<{
  three:FrameInputs[0];renderer:FrameInputs[1];scene:FrameInputs[2];camera:FrameInputs[3];
  quality:Quality;signal:AbortSignal;current:()=>boolean;
  realization:StaticShadowRealization<PublicPublication['exhibition']>;
}>;
export type OrdinaryShadowMountedScope=SceneScope&Readonly<{reserve:FrameInputs[4]['reserve']}>;
/** Private Viewer startup provides this only from the independent authored
 * planner. Its mounted witness must recheck exact draw geometry, role and
 * emitter authority. The served descriptor contributes resource bytes only. */
export type OrdinaryStaticShadowPlaybackPlan=Readonly<{
  publication:PublicPublication;
  inventory:StaticShadowInventory;
  roles:readonly {key:string;branch:string}[];
  sampling:readonly StaticSpotSamplingRow[];
  receiverNormals:readonly {quality:Quality;key:string;normalSha256:string}[];
  signal:AbortSignal;
  mounted(scope:OrdinaryShadowMountedScope):Promise<OrdinaryShadowMountedWitness|undefined>;
}>;

const ordinaryPlayback=new WeakMap<PublicPublication,OrdinaryStaticShadowPlaybackPlan>();

export function ordinaryStaticShadowPlaybackFor(publication:PublicPublication){
  // Keep the prop stable for this mounted publication. Its signal and frame
  // guards revoke in place, so React never remounts a live fallback on revocation.
  return ordinaryPlayback.get(publication);
}

export function attachOrdinaryStaticShadowPlaybackPlan(plan:OrdinaryStaticShadowPlaybackPlan){
  if(!plan.signal.aborted&&privateStaticShadowCompanions(plan.publication,plan.publication.exhibition))
    ordinaryPlayback.set(plan.publication,plan);
}

export async function attachOrdinaryStaticShadowPlayback(
  scope:SceneScope,plan:OrdinaryStaticShadowPlaybackPlan,reserve:FrameInputs[4]['reserve'],
  live:FrameInputs[6],reportUnconfirmed:FrameInputs[7],maxOwnedBytes:number,
) {
  if(scope.signal.aborted||plan.signal.aborted||!scope.current())return;
  const companions=privateStaticShadowCompanions(plan.publication,plan.publication.exhibition);
  if(!companions)return;
  const current=()=>!scope.signal.aborted&&!plan.signal.aborted&&scope.current()&&companions.current();
  const {inventory,sampling,receiverNormals}=structuredClone({
    inventory:plan.inventory,sampling:plan.sampling,receiverNormals:plan.receiverNormals,
  });
  const policy=await staticSpotSamplingPolicySha256(inventory,sampling);
  if(!policy||!current())return;
  const binding=await bindStaticShadowBake(inventory,policy,companions.candidate as unknown as StaticShadowBakeCandidate,companions.resources);
  if(binding.status!=='complete'||!current())return;
  const selected=inventory.variants.find(row=>row.quality===scope.quality);
  if(!selected)return;
  const roles=scope.realization.read();
  const optics=scope.realization.readOptics();
  if(!roles||roles.length!==selected.expectedRoleKeys.length||!optics||
    roles.some(role=>!selected.expectedRoleKeys.includes(role.key)))return;
  const knownLights=new Map(optics.lights.filter(row=>row.participates).map(row=>[row.key,row.light]));
  const receiverKeys=new Set(selected.coverage.map(row=>row.receiver));
  const expectedNormals=new Map<string,string>();
  for(const row of receiverNormals){
    if(row.quality!==scope.quality)continue;
    if(expectedNormals.has(row.key)||!receiverKeys.has(row.key)||!/^[a-f0-9]{64}$/.test(row.normalSha256))return;
    expectedNormals.set(row.key,row.normalSha256);
  }
  if(expectedNormals.size!==receiverKeys.size)return;
  const mounted=await plan.mounted({...scope,current,reserve});
  if(!mounted)return;
  let transferred=false;
  try{
    if(!current()||!mounted.current()||mounted.receivers.length!==receiverKeys.size||mounted.lights.length!==knownLights.size||
      mounted.lights.some(row=>knownLights.get(row.sourceId)!==row.light))return;
    const receivers=[];
    for(const row of mounted.receivers){
      const normalSha256=expectedNormals.get(row.key);
      if(!normalSha256||!row.current())return;
      expectedNormals.delete(row.key);
      receivers.push({...row,normalSha256});
    }
    if(expectedNormals.size)return;
    const canonical=JSON.parse(binding.canonicalBake) as StaticShadowBakeCandidate;
    const bytes=companions.resources.reduce((sum,row)=>sum+row.bytes,0);
    if(!Number.isSafeInteger(maxOwnedBytes)||!Number.isSafeInteger(bytes)||bytes<1||bytes>=maxOwnedBytes)return;
    const release=reserve(bytes);
    if(!release)return;
    const resources=new Map<string,Uint8Array>();
    try{
      const variants:ReceiverInput['variants'][number][]=[];
      for(const variant of canonical.variants){
        const planned=inventory.variants.find(row=>row.quality===variant.quality);
        if(!planned)return;
        const projections:ReceiverInput['variants'][number]['projection'][number][]=[];
        for(const row of variant.projections){
          const policy=sampling.find(candidate=>candidate.quality===variant.quality&&candidate.projection===row.key);
          if(!policy||policy.light!==row.light||4*policy.width*policy.height!==row.resource.bytes||!current())return;
          let data=resources.get(row.resource.sha256);
          if(!data){
            data=await companions.readResource(row.resource.sha256);
            resources.set(row.resource.sha256,data);
          }
          if(!current())return;
          projections.push({sourceId:row.light,width:policy.width,height:policy.height,
            bytes:data,sha256:row.resource.sha256,clipFromWorld:row.clipFromWorld,
            normalBias:policy.normalBias,bias:policy.bias,radius:policy.radius,intensity:policy.intensity});
        }
        const edges=planned.coverage.map(row=>({receiver:row.receiver,sourceId:row.light,status:row.status}));
        variants.push({quality:variant.quality,projection:projections,edges});
      }
      if(!current())return;
      const frame=await installOwnedStaticShadowReceiverFrames(scope.three,scope.renderer,scope.scene,scope.camera,
        {current,reserve},{quality:scope.quality,variants,lights:mounted.lights,receivers,maxOwnedBytes:maxOwnedBytes-bytes,
          sceneCurrent:mounted.current},live,reportUnconfirmed);
      if(!frame)return;
      let retirement:Promise<void>|undefined;
      const dispose=()=>retirement??=frame.dispose().then(()=>mounted.close());
      transferred=true;
      return {
        beforeFrame(){
          if(frame.beforeFrame())return true;
          void dispose().catch(()=>{});
          return false;
        },
        dispose,
      };
    }finally{
      for(const data of resources.values())data.fill(0);
      release();
    }
  }finally{if(!transferred)mounted.close();}
}
