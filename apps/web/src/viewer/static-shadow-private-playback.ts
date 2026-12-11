// SPDX-License-Identifier: AGPL-3.0-or-later
import {
  bindStaticShadowBake,staticSpotSamplingPolicySha256,staticSpotSamplingProjectionRecipe,
  type StaticShadowBakeCandidate,type StaticShadowInventory,type StaticSpotSamplingRow,
} from '@exhibitos/studio-contract';
import type {PublicPublication} from '../publication-client';
import type {ReadLiveShadowHooks} from './shadows';
import type {FittedShadowSource} from './ordinary-static-shadow-plan';
import type {ownFittedDefaultFrame} from './static-shadow-fitted-frame';
import type {FittedReceiverShaderOwner,ShadowDrawPhase} from './static-shadow-mounted-draws';
import type {PlaybackAttachStage,PlaybackFrameFailureObserver,PlaybackMountedFailure} from './static-shadow-playback-refusal';
import {privateStaticShadowCompanions} from './private-static-shadow-companions';
import type {StaticShadowArtworkRole} from './static-shadow-artwork-demand';
import type {StaticShadowRealization} from './static-shadow-realization';
import {resolveDirectLightSlots} from './direct-light-slots';
import {installOwnedStaticShadowReceiverFrames,staticShadowReceiverLayout,staticShadowReceiverMaterialUses} from './static-shadow-receiver-pass';

type FrameInputs=Parameters<typeof installOwnedStaticShadowReceiverFrames>;
type ReceiverInput=FrameInputs[5];
type Quality=ReceiverInput['quality'];
export type OrdinaryShadowMountedWitness=Readonly<{
  lights:ReceiverInput['lights'];
  receivers:readonly (Omit<ReceiverInput['receivers'][number],'normalSha256'> & {
    logicalKeys?:readonly string[];
    observedNormalSha256?:string;
  })[];
  current(phase?:ShadowDrawPhase,ownsShader?:FittedReceiverShaderOwner):boolean;
  close():void;
}>;
type SceneScope=Readonly<{
  three:FrameInputs[0];renderer:FrameInputs[1];scene:FrameInputs[2];camera:FrameInputs[3];
  quality:Quality;signal:AbortSignal;current:()=>boolean;
  receiverLighting?:ReceiverInput['receiverLighting'];
  prepareReceiverLighting?:ReceiverInput['prepareReceiverLighting'];
  prepareLighting?:ReceiverInput['prepareLighting'];
  lightingCurrent?:ReceiverInput['lightingCurrent'];
  realization:StaticShadowRealization<PublicPublication['exhibition']>;
  prepareFitted?:(openingId:string,signal:AbortSignal)=>Promise<Readonly<{
    scene:FrameInputs[2];current(ownsShader?:FittedReceiverShaderOwner):boolean;
  }>|undefined>;
  fittedPresentation?:ReturnType<typeof ownFittedDefaultFrame>;
  fittedRenderHooksCurrent?:(compile?:boolean)=>boolean;
}>;
export type OrdinaryShadowMountedScope=SceneScope&Readonly<{
  reserve:FrameInputs[4]['reserve'];
  readLiveShadowHooks?:ReadLiveShadowHooks;
  mountedFailure?:(reason:PlaybackMountedFailure)=>void;
}>;
/** Private Viewer startup provides this only from the independent authored
 * planner. Its mounted witness must recheck exact draw geometry, role and
 * emitter authority. The served descriptor contributes resource bytes only. */
export type OrdinaryStaticShadowPlaybackPlan=Readonly<{
  publication:PublicPublication;
  inventory:StaticShadowInventory;
  roles:readonly {key:string;branch:string}[];
  artwork:Readonly<Record<Quality,readonly StaticShadowArtworkRole[]>>;
  sampling:readonly StaticSpotSamplingRow[];
  receiverNormals:readonly {quality:Quality;key:string;normalSha256:string}[];
  signal:AbortSignal;
  fitted?:FittedShadowSource;
  mounted(scope:OrdinaryShadowMountedScope):Promise<OrdinaryShadowMountedWitness|undefined>;
}>;

/** Receiver shaders vary by covered lights. Panels may share one material only
 * when that material will receive exactly the same baked light slots. */
export function staticShadowPanelMaterialGroups(coverage:StaticShadowInventory['variants'][number]['coverage']) {
  const covered=new Map<string,string[]>();
  for(const row of coverage){
    if(row.status!=='covered')continue;
    const lights=covered.get(row.receiver)??[];
    lights.push(row.light);
    covered.set(row.receiver,lights);
  }
  for(const lights of covered.values())lights.sort();
  return (surfaceId:string,count:number)=>{
    const groups=new Map<string,number>();
    return Array.from({length:count},(_,index)=>{
      const lights=covered.get(`surface/${surfaceId.toLowerCase()}/${index}/0`)??[];
      const key=JSON.stringify(lights), prior=groups.get(key);
      if(prior!==undefined)return prior;
      const group=groups.size;
      groups.set(key,group);
      return group;
    });
  };
}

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

/** Collapse authenticated logical rows only after the actual group roster has
 * accounted for every signed receiver in both qualities. */
function mapFittedReceiverLayout(
  inventory:StaticShadowInventory,normals:OrdinaryStaticShadowPlaybackPlan['receiverNormals'],
  mounted:OrdinaryShadowMountedWitness,scope:SceneScope,
) {
  const sources=new Set(mounted.lights.map(row=>row.sourceId));
  if(!sources.size||sources.size!==mounted.lights.length||
    inventory.variants.length!==2||new Set(inventory.variants.map(row=>row.quality)).size!==2)return;
  const byQuality={compact:new Map<string,string>(),detailed:new Map<string,string>()};
  for(const {quality,key,normalSha256} of normals){
    const rows=byQuality[quality];
    if(!rows||rows.has(key)||!/^[a-f0-9]{64}$/.test(normalSha256))return;
    rows.set(key,normalSha256);
  }
  const receivers:ReceiverInput['receivers'][number][]=[];
  const logicalToPhysical=new Map<string,string>();
  for(const {logicalKeys,key,mesh,group,material,current,observedNormalSha256,fittedWall} of mounted.receivers){
    const keys=logicalKeys??[key];
    if(!current()||!keys.length||keys[0]!==key||!observedNormalSha256)return;
    for(const id of keys){
      if(logicalToPhysical.has(id)||byQuality.compact.get(id)!==observedNormalSha256||
        byQuality.detailed.get(id)!==observedNormalSha256)return;
      logicalToPhysical.set(id,key);
    }
    receivers.push({key,mesh,group,material,current,fittedWall,normalSha256:observedNormalSha256});
  }
  if(normals.length!==2*logicalToPhysical.size)return;
  const variants:Map<string,'covered'|'outside'>[]=[];
  const edgesByQuality=new Map<Quality,ReceiverInput['variants'][number]['edges']>();
  for(const row of inventory.variants){
    const edges=new Map<string,ReceiverInput['variants'][number]['edges'][number]>();
    const seen=new Set<string>();
    for(const {receiver,light,status} of row.coverage){
      const key=logicalToPhysical.get(receiver);
      const logical=JSON.stringify([receiver,light]),physical=JSON.stringify([key,light]);
      if(!key||!sources.has(light)||seen.has(logical)||status!=='covered'&&status!=='outside')return;
      seen.add(logical);
      const prior=edges.get(physical);
      if(prior&&prior.status!==status)return;
      edges.set(physical,{receiver:key,sourceId:light,status});
    }
    if(seen.size!==logicalToPhysical.size*sources.size)return;
    const groups=staticShadowReceiverLayout(receivers,[...edges.values()]);
    if(!groups||!staticShadowReceiverMaterialUses(scope.three,scope.scene,groups,receivers.length))return;
    variants.push(new Map([...edges].map(([key,{status}])=>[key,status])));
    edgesByQuality.set(row.quality,[...edges.values()]);
  }
  if(variants[0]!.size!==variants[1]!.size||
    [...variants[0]!].some(([key,status])=>variants[1]!.get(key)!==status))return;
  if(receivers.some(row=>!row.mesh.layers.test(scope.camera.layers))||
    !resolveDirectLightSlots(scope.three,scope.scene,scope.camera,mounted.lights))return;
  return {receivers,edgesByQuality};
}

export async function attachOrdinaryStaticShadowPlayback(
  scope:SceneScope,plan:OrdinaryStaticShadowPlaybackPlan,reserve:FrameInputs[4]['reserve'],
  live:FrameInputs[6]&{readMountedShadowHooks:ReadLiveShadowHooks},reportUnconfirmed:FrameInputs[7],maxOwnedBytes:number,
  diagnostic?:{enter(stage:PlaybackAttachStage):void;mountedRefused?(reason:PlaybackMountedFailure):void;warmUpRefused():void;frameRefused?:PlaybackFrameFailureObserver},
) {
  if(scope.signal.aborted||plan.signal.aborted||!scope.current())return;
  const companions=privateStaticShadowCompanions(plan.publication,plan.publication.exhibition);
  if(!companions)return;
  const current=()=>!scope.signal.aborted&&!plan.signal.aborted&&scope.current()&&companions.current()&&
    (!plan.fitted||plan.fitted.handoffCurrent());
  const {inventory,sampling,receiverNormals}=structuredClone({
    inventory:plan.inventory,sampling:plan.sampling,receiverNormals:plan.receiverNormals,
  });
  const recipe=staticSpotSamplingProjectionRecipe(sampling);
  if(!recipe)return;
  const policy=await staticSpotSamplingPolicySha256(inventory,sampling);
  if(!policy||!current())return;
  const binding=await bindStaticShadowBake(inventory,policy,companions.candidate as unknown as StaticShadowBakeCandidate,
    companions.resources,recipe.projectionMath);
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
  let mountedFailureReported=false;
  const reportMountedFailure=(reason:PlaybackMountedFailure)=>{
    if(!diagnostic?.mountedRefused||mountedFailureReported||!current())return;
    mountedFailureReported=true;
    diagnostic.mountedRefused(reason);
  };
  diagnostic?.enter('mounted');
  if(!plan.fitted)scope.prepareLighting?.();
  const mounted=await plan.mounted({...scope,current,reserve,
    mountedFailure:reportMountedFailure,
    readLiveShadowHooks:live.readMountedShadowHooks});
  if(!mounted){reportMountedFailure('witness');return;}
  let transferred=false;
  try{
    if(!current()||!mounted.current()||mounted.lights.length!==knownLights.size||
      mounted.lights.some(row=>knownLights.get(row.sourceId)!==row.light)){reportMountedFailure('topology');return;}
    const fitted=plan.fitted&&mapFittedReceiverLayout(inventory,receiverNormals,mounted,scope);
    const presentation=fitted?scope.fittedPresentation:undefined;
    const hooksCurrent=scope.fittedRenderHooksCurrent;
    if(plan.fitted){
      if(!fitted||!mounted.current()||!current())return;
      if(!presentation?.canStage()||!hooksCurrent?.()){diagnostic?.enter('receiver');return;}
    }
    const receivers=fitted?fitted.receivers:[];
    if(!fitted){
      if(mounted.receivers.length!==receiverKeys.size){reportMountedFailure('receiver');return;}
      for(const row of mounted.receivers){
        const normalSha256=expectedNormals.get(row.key);
        if(!normalSha256||!row.current()){reportMountedFailure('receiver');return;}
        expectedNormals.delete(row.key);
        receivers.push({...row,normalSha256});
      }
      if(expectedNormals.size){reportMountedFailure('receiver');return;}
    }
    diagnostic?.enter('resource');
    const canonical=JSON.parse(binding.canonicalBake) as StaticShadowBakeCandidate;
    const bytes=companions.resources.reduce((sum,row)=>sum+row.bytes,0);
    if(!Number.isSafeInteger(maxOwnedBytes)||!Number.isSafeInteger(bytes)||bytes<1||bytes>=maxOwnedBytes){reportMountedFailure('resource');return;}
    const release=reserve(bytes);
    if(!release){reportMountedFailure('resource');return;}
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
        const edges=fitted
          ? fitted.edgesByQuality.get(variant.quality)
          : planned.coverage.map(row=>({receiver:row.receiver,sourceId:row.light,status:row.status}));
        if(!edges)return;
        variants.push({quality:variant.quality,projection:projections,edges});
      }
      if(!current())return;
      diagnostic?.enter('receiver');
      const frame=await installOwnedStaticShadowReceiverFrames(scope.three,scope.renderer,scope.scene,scope.camera,
        {current,reserve},{quality:scope.quality,variants,lights:mounted.lights,receivers,maxOwnedBytes:maxOwnedBytes-bytes,
          sceneCurrent:mounted.current,...(fitted&&hooksCurrent&&{fitted:{renderHooksCurrent:hooksCurrent}}),
          receiverLighting:scope.receiverLighting,
          prepareReceiverLighting:fitted?undefined:scope.prepareReceiverLighting,
          prepareLighting:scope.prepareLighting,lightingCurrent:scope.lightingCurrent},live,reportUnconfirmed,diagnostic?.warmUpRefused,diagnostic?.frameRefused);
      if(!frame)return;
      const inspect=frame.inspectFittedDraw;
      if(fitted&&(!presentation||!inspect)){await frame.dispose();return;}
      let retirement:Promise<void>|undefined;
      const dispose=()=>retirement??=frame.dispose().then(()=>mounted.close());
      const presentFitted=fitted&&presentation&&inspect&&hooksCurrent? (restoreLive:()=>boolean)=>
        presentation.present(scope.scene,scope.camera,()=>current()&&frame.beforeFrame('after-lighting'),
          draw=>inspect(...draw),()=>restoreLive()&&frame.fittedLiveReady?.()===true,hooksCurrent):undefined;
      transferred=true;
      return {presentFitted,canPresentFitted:presentation&&hooksCurrent?()=>presentation.canStage()&&hooksCurrent():undefined,
        fittedLiveReady:frame.fittedLiveReady,
        beforeFrame(phase?:Parameters<typeof frame.beforeFrame>[0]){
          if(frame.beforeFrame(phase))return true;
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
