// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import {
  expandStaticSpotHalfAngle, freezeCanonical, plaquesFor, staticShadowInventorySha256, staticSpotSamplingPolicySha256,
  STATIC_SPOT_PROJECTION_MATH, WORKSPACE_FURNISHING_NAMESPACE,
  type WorkspaceFurnishings,
  type StaticShadowInventory, type StaticShadowSource, type StaticSpotGeometryPolicy, type StaticSpotSamplingRow,
  type StaticSpotProjectionMath,
} from '@exhibitos/studio-contract';
import type {ShadowCapturePlan} from '../headless-static-shadow';
import type {PublicPublication} from '../publication-client';
import {verifiedStaticShadowPublication} from '../static-publication-source';
import {planOrdinaryFittedOpening} from './static-shadow-fitted-opening-witness';
import {planStaticShadowArchitecture} from './static-shadow-architecture-plan';
import {planStaticShadowPrimaryArtwork} from './static-shadow-artwork-plan';
import {planStaticShadowInstallation} from './static-shadow-installation-plan';
import {planStaticShadowOptics} from './static-shadow-optics-plan';
import {createStaticShadowSpotView} from './static-shadow-spot-view';
import {planStaticShadowStockFixtures} from './static-shadow-stock-fixture';
import {planStaticShadowStockBenches} from './static-shadow-furnishings';
import {planStaticShadowWorkspacePlacements} from './static-shadow-workspace-plan';

export type FittedShadowSource = Readonly<{
  openingId:string;
  wallIds:readonly string[];
  materialRows:readonly (readonly string[])[];
  current():boolean;
  // Exact source/content/asset pin independent of the renderer's lifetime.
  handoffCurrent():boolean;
}>;

export type OrdinaryStaticShadowPlanDecline='source'|'architecture'|'installation'|'artwork'|
  'workspace'|'stock-benches'|'stock-fixtures'|'optics'|'realization'|'coverage';

type Quality='compact'|'detailed';
type Depth=ShadowCapturePlan['depth'];
type Realization=StaticShadowInventory['variants'][number];
type Projection=Realization['projections'][number];
type Owner=Parameters<typeof planStaticShadowPrimaryArtwork>[2];
const hex=/^[a-f0-9]{64}$/;
const qualities=['compact','detailed'] as const;
const normalBias=.01, bias=-.0001;
const mib=1024*1024;
const basis=Object.freeze({minimumAimDistance:.001,minimumUpSine:1/256});
const allocation=Object.freeze({maxDrawScalars:1024*1024,maxDigestBytes:16*mib,
  maxAssetBytes:25*mib,maxAnalysisBytes:96*mib});

function limitsFor(quality:Quality):Depth['limits']{
  const size=quality==='compact'?256:512;
  return {width:size,height:size,maxReferences:allocation.maxDrawScalars,maxScalars:allocation.maxDrawScalars,
    maxDigestBytes:allocation.maxDigestBytes,driverAllowanceBytes:8*mib};
}

async function witness(value:unknown){
  const bytes=new TextEncoder().encode(freezeCanonical(value));
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,'0')).join('');
}


function uniformFittedCoverage(
  materials:readonly (readonly string[])[],lights:readonly string[],rows:Realization['coverage'],
){
  const receivers=new Map<string,Map<string,'covered'|'outside'>>();
  for(const {receiver,light,status} of rows){
    const byLight=receivers.get(receiver)??new Map<string,'covered'|'outside'>();
    if(byLight.has(light))return;
    byLight.set(light,status);
    receivers.set(receiver,byLight);
  }
  const seen=new Set<string>();
  const result=[];
  for(const keys of materials){
    if(!keys.length)return;
    const first=receivers.get(keys[0]!);
    const slots=lights.map(light=>first?.get(light));
    if(!slots.length||slots.some(value=>value===undefined))return;
    for(const key of keys){
      const actual=receivers.get(key);
      if(seen.has(key)||actual?.size!==lights.length||lights.some((light,i)=>slots[i]!==actual.get(light)))return;
      seen.add(key);
    }
    result.push({draws:keys,lights,slots});
  }
  if(result.length)return result;
}

/** One physical material can use only one complete switched-light vector,
 * including its other groups and every instance, in both Viewer qualities. */
export function pairedFittedCoverage(
  materials:readonly (readonly string[])[],lights:readonly string[],
  variants:readonly Pick<Realization,'quality'|'coverage'>[],
){
  if(variants.length!==2)return;
  const compact=variants.find(row=>row.quality==='compact'),detailed=variants.find(row=>row.quality==='detailed');
  if(!compact||!detailed)return;
  const first=uniformFittedCoverage(materials,lights,compact.coverage);
  const second=uniformFittedCoverage(materials,lights,detailed.coverage);
  if(first&&second&&freezeCanonical(first)===freezeCanonical(second))return first;
}

/** Plan from the separately verified ordinary publication body/assets before
 * any mounted draw exists. Return only a complete role and per-light/receiver
 * matrix for both supported Viewer budgets. */
export async function planOwnedOrdinaryStaticShadows(
  publication:PublicPublication,source:StaticShadowSource,baseManifestSha256:string,
  owner:Pick<Owner,'signal'|'current'> & {
    replan?:Readonly<{projectionMath:StaticSpotProjectionMath|undefined}>;
    declined?:(reason:OrdinaryStaticShadowPlanDecline)=>void;
    pinFittedSource?:(fitted:FittedShadowSource)=>void;
  },
){
  const decline=(reason:OrdinaryStaticShadowPlanDecline)=>{
    owner.declined?.(reason);
    return undefined;
  };
  const projectionMath=owner.replan ? owner.replan.projectionMath : STATIC_SPOT_PROJECTION_MATH;
  if(projectionMath!==undefined&&projectionMath!==STATIC_SPOT_PROJECTION_MATH)return decline('coverage');
  const document=publication.exhibition;
  const proof=verifiedStaticShadowPublication(publication,document,source);
  if(!proof||owner.signal.aborted||!owner.current()||!hex.test(baseManifestSha256)||plaquesFor(document).length)return decline('source');
  const pinned=await proof.pinContent();
  const sourceCurrent=()=>!owner.signal.aborted&&owner.current()&&pinned?.()===true;
  if(!sourceCurrent())return decline('source');
  const workspaceDoc=document.extensions?.[WORKSPACE_FURNISHING_NAMESPACE] as WorkspaceFurnishings|undefined;
  const openingId=workspaceDoc?.openingAttachments?.[0]?.openingId.toLowerCase();
  const fitted=openingId?await planOrdinaryFittedOpening(publication,source,openingId,
    {...owner,...allocation,current:sourceCurrent}):undefined;
  if(openingId&&!fitted)return decline('architecture');
  const current=()=>fitted?fitted.current():sourceCurrent();
  const handedOwner={...owner,...allocation,current};
  const architecture=await planStaticShadowArchitecture(three,document,source,handedOwner,fitted?.wallIds);
  const installation=await planStaticShadowInstallation(three,document,source,handedOwner);
  const workspace=await planStaticShadowWorkspacePlacements(publication,source,handedOwner,fitted?.openingId);
  const benches=await planStaticShadowStockBenches(three,document,source,handedOwner);
  const stock=await planStaticShadowStockFixtures(three,document,source,current,projectionMath);
  if(!current())return decline('source');
  if(!architecture)return decline('architecture');
  if(!installation)return decline('installation');
  if(!workspace)return decline('workspace');
  if(!benches)return decline('stock-benches');
  if(!stock)return decline('stock-fixtures');
  const prepared=await planStaticShadowOptics(three,document,source,current);
  if(!prepared)return decline('optics');
  try{
    const excluded=stock.map(row=>row.excluded);
    const variants:Realization[]=[];
    const sampling:StaticSpotSamplingRow[]=[];
    const captures:ShadowCapturePlan[]=[];
    const receiverNormals:{quality:Quality;key:string;normalSha256:string}[]=[];
    for(const quality of qualities){
      const artwork=document.placements.length?await planStaticShadowPrimaryArtwork(publication,source,handedOwner,quality):
        {roles:[],expected:[],receiverNormals:[],boundsDraws:[],artworkDemand:[]};
      if(!current())return decline('source');
      if(!artwork)return decline('artwork');
      const plans=fitted?[architecture,fitted,installation,artwork,benches,workspace]:[architecture,installation,artwork,benches,workspace];
      const roles=[...plans.flatMap(plan=>plan.roles),...stock.map(row=>row.role)];
      const roleKeys=roles.map(role=>role.key);
      if(!roles.length||roles.length>512||new Set(roleKeys).size!==roles.length)return decline('realization');
      const expected=plans.flatMap(plan=>plan.expected), bounds=plans.flatMap(plan=>plan.boundsDraws);
      const normalRows=plans.flatMap(plan=>plan.receiverNormals);
      const normals=new Map(normalRows.map(row=>[row.key,row.normalSha256]));
      const draws=expected.flatMap(role=>role.draws);
      const keys=draws.map(draw=>draw.key);
      if(!draws.length||draws.length>8192||normalRows.length!==draws.length||normals.size!==draws.length||
         bounds.length!==draws.length||draws.some((draw,index)=>
           draw.key!==bounds[index]?.key||!hex.test(normals.get(draw.key)??'')))return decline('realization');
      const scalars=bounds.reduce((sum,draw)=>sum+draw.positions.length+draw.indices.length+1,0);
      if(scalars>allocation.maxDrawScalars)return decline('realization');
      // Bound world and authored vertex inputs before choosing the guard; this
      // extra margin is independent of the mesh's mounted raster.
      let sceneScale=1;
      for(const draw of bounds){
        let vertex=1;
        for(const component of draw.positions)vertex=Math.max(vertex,Math.abs(component));
        const matrix=draw.worldFromLocal;
        for(const axis of [0,1,2]){
          const extent=(Math.abs(matrix[axis]!)+Math.abs(matrix[axis+4]!)+Math.abs(matrix[axis+8]!))*vertex+
            Math.abs(matrix[axis+12]!);
          sceneScale=Math.max(sceneScale,extent);
        }
      }
      if(!Number.isFinite(sceneScale)||sceneScale>10000)return decline('realization');
      receiverNormals.push(...normalRows.map(row=>({...row,quality})));
      const allRoles=[...expected,...excluded];
      const limits=limitsFor(quality);
      const projections:Projection[]=[], coverage:Realization['coverage'][number][]=[];
      for(const {spot,light,radius,intensity} of prepared.spots){
        const view=createStaticShadowSpotView(three,()=>current()?light:undefined,spot,basis);
        if(!view)return decline('coverage');
        const scale=Math.max(sceneScale,...spot.eye.map(Math.abs),...spot.target.map(Math.abs));
        if(!Number.isFinite(scale)||scale>10000)return decline('coverage');
        const numericMargin=128*2**-23*scale;
        const filterInset=2*(Math.max(radius,Math.fround(radius))+2)/limits.width;
        const guard={beamHalfAngle:spot.angle,projectionAspect:1,
          ...(projectionMath===undefined?{}:{projectionMath}),
          spatialGuard:normalBias+numericMargin,filterInset,minimumNear:.01};
        let accepted:{geometryPolicy:StaticSpotGeometryPolicy;
          classified:Extract<ReturnType<typeof view.coverage>,{status:'covered'}>}|undefined;
        for(const expansion of [1.01,1.025,1.05,1.1,1.2,1.4]){
          const geometryPolicy={...guard,
            projectionHalfAngle:projectionMath===undefined
              ?Math.atan(Math.tan(spot.angle)*expansion/(1-filterInset))
              :expandStaticSpotHalfAngle(spot.angle,expansion,filterInset)};
          const classified=view.coverage(keys,bounds,geometryPolicy,limits.maxReferences);
          if(classified?.status==='covered'){accepted={geometryPolicy,classified};break;}
        }
        if(!current()||!accepted)return decline('coverage');
        const {geometryPolicy,classified}=accepted;
        const projection={near:classified.near,far:classified.far,
          projectionHalfAngle:geometryPolicy.projectionHalfAngle,projectionAspect:geometryPolicy.projectionAspect};
        const clip=view?.clipFromWorld(projection, geometryPolicy.projectionMath);
        if(!clip||!current())return decline('coverage');
        const key=spot.key+'/depth';
        const clipFromWorld=clip as unknown as Projection['clipFromWorld'];
        const exactProjection={key,light:spot.key,kind:'perspective' as const,clipFromWorld,
          near:classified.near,far:classified.far,casters:classified.casters};
        projections.push(exactProjection);
        const row={quality,projection:key,light:spot.key,width:limits.width,height:limits.height,
          normalBias,bias,radius,intensity,geometry:geometryPolicy};
        sampling.push(row);
        const covered=new Set(classified.receivers);
        const outside=new Set(classified.outsideReceivers);
        for(const draw of draws){
          if(!draw.receives)continue;
          const receiver=draw.key;
          if(!current()||covered.has(receiver)===outside.has(receiver))return decline('coverage');
          const status=covered.has(receiver)?'covered':'outside';
          const proofSha256=await witness([
            'ordinary-static-shadow-receiver-v1',source,quality,spot,exactProjection,row,
            status,receiver,draw.geometrySha256,draw.worldFromLocal,normals.get(receiver),classified,
          ]);
          const common={light:spot.key,receiver,proofSha256};
          coverage.push(status==='covered'?{...common,status,casters:classified.casters,
            outsideCasters:classified.outsideCasters,projections:[key]}:{...common,status});
        }
        captures.push({baseManifestSha256,roles,artwork:artwork.artworkDemand,nonblocking:excluded,
          depth:{source,quality,expected,optics:prepared.optics,spot,basis,projection,
            coverage:{...classified,clipFromWorld},geometryPolicy,limits}});
      }
      variants.push({quality,expectedRoleKeys:roleKeys,roles:allRoles,
        expectedLightKeys:prepared.lights.map(row=>row.key),lights:prepared.lights,coverage,projections});
    }
    const fittedCoverage=fitted&&pairedFittedCoverage(fitted.materialRows,prepared.spots.map(row=>row.spot.key),variants);
    if(fitted&&!fittedCoverage)return decline('coverage');
    const realizationPolicySha256=await witness([
      fitted?'ordinary-static-shadow-fitted-instance-realization-v1':'ordinary-static-shadow-opaque-realization-quality-v1',source,
      variants.map(({quality,expectedRoleKeys})=>({quality,expectedRoleKeys})),receiverNormals,prepared.optics,
      ...(fitted?[fittedCoverage]:[]),
    ]);
    const inventory={source,realizationPolicySha256,variants};
    const inventorySha256=await staticShadowInventorySha256(inventory);
    const projectionPolicySha256=await staticSpotSamplingPolicySha256(inventory,sampling);
    if(current()&&inventorySha256&&projectionPolicySha256){
      if(fitted)owner.pinFittedSource?.(Object.freeze({
        openingId:fitted.openingId,wallIds:Object.freeze([...fitted.wallIds]),
        materialRows:Object.freeze(fitted.materialRows.map(row=>Object.freeze([...row]))),current,
        handoffCurrent:()=>pinned?.()===true&&fitted.handoffCurrent(),
      }));
      if(current())return {baseManifestSha256,inventory,inventorySha256,projectionPolicySha256,sampling,receiverNormals,captures};
    }
    return decline('realization');
  }finally{prepared.close();}
}
