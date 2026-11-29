// SPDX-License-Identifier: AGPL-3.0-or-later
import * as three from 'three';
import {
  freezeCanonical, plaquesFor, staticShadowInventorySha256, staticSpotSamplingPolicySha256,
  type StaticShadowInventory, type StaticShadowSource, type StaticSpotGeometryPolicy, type StaticSpotSamplingRow,
} from '@exhibitos/studio-contract';
import type {ShadowCapturePlan} from '../headless-static-shadow';
import type {PublicPublication} from '../publication-client';
import {verifiedStaticShadowPublication} from '../static-publication-source';
import {planStaticShadowArchitecture} from './static-shadow-architecture-plan';
import {planStaticShadowPrimaryArtwork} from './static-shadow-artwork-plan';
import {planStaticShadowInstallation} from './static-shadow-installation-plan';
import {planStaticShadowOptics} from './static-shadow-optics-plan';
import {createStaticShadowSpotView} from './static-shadow-spot-view';
import {planStaticShadowStockFixtures} from './static-shadow-stock-fixture';
import {planStaticShadowWorkspacePlacements} from './static-shadow-workspace-plan';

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

/** Plan from the separately verified ordinary publication body/assets before
 * any mounted draw exists. Return only a complete role and per-light/receiver
 * matrix for both supported Viewer budgets. */
export async function planOwnedOrdinaryStaticShadows(
  publication:PublicPublication,source:StaticShadowSource,baseManifestSha256:string,
  owner:Pick<Owner,'signal'|'current'>,
){
  const document=publication.exhibition;
  const proof=verifiedStaticShadowPublication(publication,document,source);
  if(!proof||owner.signal.aborted||!owner.current()||!hex.test(baseManifestSha256)||plaquesFor(document).length)return;
  const pinned=await proof.pinContent();
  const current=()=>!owner.signal.aborted&&owner.current()&&pinned?.()===true;
  if(!current())return;
  const handedOwner={...owner,...allocation,current};
  const architecture=await planStaticShadowArchitecture(three,document,source,handedOwner);
  const installation=await planStaticShadowInstallation(three,document,source,handedOwner);
  const artwork=document.placements.length?await planStaticShadowPrimaryArtwork(publication,source,handedOwner):
    {roles:[],expected:[],receiverNormals:[],boundsDraws:[],artworkDemand:[]};
  const workspace=await planStaticShadowWorkspacePlacements(publication,source,handedOwner);
  const stock=await planStaticShadowStockFixtures(three,document,source,current);
  if(!current()||!architecture||!installation||!artwork||!workspace||!stock)return;
  const prepared=await planStaticShadowOptics(three,document,source,current);
  if(!prepared)return;
  try{
    const plans=[architecture,installation,artwork,workspace];
    const roles=[...plans.flatMap(plan=>plan.roles),...stock.map(row=>row.role)];
    const roleKeys=roles.map(role=>role.key);
    if(!roles.length||roles.length>512||new Set(roleKeys).size!==roles.length)return;
    const expected=plans.flatMap(plan=>plan.expected), bounds=plans.flatMap(plan=>plan.boundsDraws);
    const normalRows=plans.flatMap(plan=>plan.receiverNormals);
    const normals=new Map(normalRows.map(row=>[row.key,row.normalSha256]));
    const draws=expected.flatMap(role=>role.draws);
    const keys=draws.map(draw=>draw.key);
    if(!draws.length||draws.length>8192||normalRows.length!==draws.length||normals.size!==draws.length||
       bounds.length!==draws.length||draws.some((draw,index)=>
         draw.key!==bounds[index]?.key||!hex.test(normals.get(draw.key)??'')))return;
    const scalars=bounds.reduce((sum,draw)=>sum+draw.positions.length+draw.indices.length+1,0);
    if(scalars>allocation.maxDrawScalars)return;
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
    if(!Number.isFinite(sceneScale)||sceneScale>10000)return;
    const excluded=stock.map(row=>row.excluded);
    const variants:Realization[]=[];
    const sampling:StaticSpotSamplingRow[]=[];
    const captures:ShadowCapturePlan[]=[];
    const allRoles=[...expected,...excluded];
    const realizationPolicySha256=await witness([
      'ordinary-static-shadow-opaque-realization-v1',source,roleKeys,normalRows,prepared.optics,
    ]);
    for(const quality of qualities){
      const limits=limitsFor(quality);
      if(!current()||!limits||scalars>limits.maxScalars)return;
      const projections:Projection[]=[], coverage:Realization['coverage'][number][]=[];
      for(const {spot,light,radius,intensity} of prepared.spots){
        const view=createStaticShadowSpotView(three,()=>current()?light:undefined,spot,basis);
        if(!view)return;
        const scale=Math.max(sceneScale,...spot.eye.map(Math.abs),...spot.target.map(Math.abs));
        if(!Number.isFinite(scale)||scale>10000)return;
        const numericMargin=128*2**-23*scale;
        const filterInset=2*(Math.max(radius,Math.fround(radius))+2)/limits.width;
        const guard={beamHalfAngle:spot.angle,projectionAspect:1,
          spatialGuard:normalBias+numericMargin,filterInset,minimumNear:.01};
        let accepted:{geometryPolicy:StaticSpotGeometryPolicy;
          classified:Extract<ReturnType<typeof view.coverage>,{status:'covered'}>}|undefined;
        for(const expansion of [1.01,1.025,1.05,1.1,1.2,1.4]){
          const geometryPolicy={...guard,
            projectionHalfAngle:Math.atan(Math.tan(spot.angle)*expansion/(1-filterInset))};
          const classified=view.coverage(keys,bounds,geometryPolicy,limits.maxReferences);
          if(classified?.status==='covered'){accepted={geometryPolicy,classified};break;}
        }
        if(!current()||!accepted)return;
        const {geometryPolicy,classified}=accepted;
        const projection={near:classified.near,far:classified.far,
          projectionHalfAngle:geometryPolicy.projectionHalfAngle,projectionAspect:geometryPolicy.projectionAspect};
        const clip=view?.clipFromWorld(projection);
        if(!clip||!current())return;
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
          if(!current()||covered.has(receiver)===outside.has(receiver))return;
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
    const inventory={source,realizationPolicySha256,variants};
    const inventorySha256=await staticShadowInventorySha256(inventory);
    const projectionPolicySha256=await staticSpotSamplingPolicySha256(inventory,sampling);
    if(current()&&inventorySha256&&projectionPolicySha256)return {
      baseManifestSha256,inventory,inventorySha256,projectionPolicySha256,sampling,receiverNormals:normalRows,captures,
    };
  }finally{prepared.close();}
}
