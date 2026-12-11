// SPDX-License-Identifier: AGPL-3.0-or-later

const artworkStages=[
  'request','fetch-reservation','fetch','decode-cap','decode-reservation','decode',
  'preparation-reservation','preparation','resident','witness',
] as const;
export type StaticShadowArtworkJobStage=typeof artworkStages[number];
export type StaticShadowArtworkDeclineDetail=Readonly<
  {stage:'roster'}|{stage:StaticShadowArtworkJobStage;ordinal:number}
>;

const jobStages:ReadonlySet<unknown>=new Set(artworkStages);

export function parseStaticShadowArtworkDeclineDetail(
  value:unknown,roleCount:number,
):StaticShadowArtworkDeclineDetail|undefined {
  if(!Number.isSafeInteger(roleCount)||roleCount<0||roleCount>512||!value||typeof value!=='object'||Array.isArray(value))return;
  const keys=Reflect.ownKeys(value);
  if(!Object.hasOwn(value,'stage'))return;
  const {stage,ordinal}=value as {stage?:unknown;ordinal?:unknown};
  if(stage==='roster')return keys.length===1?{stage}:undefined;
  if(keys.length!==2||!Object.hasOwn(value,'ordinal')||!jobStages.has(stage)||typeof ordinal!=='number'||
    !Number.isSafeInteger(ordinal)||ordinal<1||ordinal>roleCount)return;
  return {stage:stage as StaticShadowArtworkJobStage,ordinal};
}

type ArtworkJobDecline=Extract<StaticShadowArtworkDeclineDetail,{ordinal:number}>;

const cleanDeclines:Partial<Record<StaticShadowArtworkJobStage,readonly string[]>>={
  'fetch-reservation':['ASSET_TRANSITION_PEAK'],
  fetch:['ASSET_BODY_MISSING','ASSET_HTTP_500','ASSET_HTTP_502','ASSET_HTTP_503','ASSET_HTTP_504'],
  'decode-cap':['IMAGE_DECODE_BUDGET','DECODE_BUDGET_EXCEEDED','MODEL_RESIDENT_BUDGET'],
  'decode-reservation':['ASSET_TRANSITION_PEAK'],
  'preparation-reservation':['ASSET_TRANSITION_PEAK'],
  preparation:['ARTWORK_PREPARATION_TIMEOUT','ARTWORK_PREPARATION_PROGRAMS','ARTWORK_PREPARATION_PROGRAM_DISPOSED'],
};

/** Record only a checked local gate, without retaining the thrown value. */
export function createStaticShadowArtworkAttempt(ordinal:number){
  let stage:StaticShadowArtworkJobStage='request';
  let residentRefused=false,invalidated=false,sourceRejected=false,embeddedBitmapRefused=false;
  return {
    enter(next:StaticShadowArtworkJobStage){stage=next;},
    refuseResident(){residentRefused=true;},
    confirmEmbeddedBitmapRefusal(){embeddedBitmapRefused=true;},
    invalidate(){invalidated=true;},
    invalidated:()=>invalidated,
    async verifySource(verification:Promise<boolean>){
      const verified=await verification.catch(()=>false);
      if(!verified)sourceRejected=true;
      return verified;
    },
    sourceVerificationFailed:()=>sourceRejected&&!invalidated,
    classify(error:unknown):ArtworkJobDecline|undefined {
      if(invalidated||sourceRejected)return;
      if(error instanceof DOMException)
        return stage==='decode'&&(error.name==='InvalidStateError'||error.name==='EncodingError')?{stage,ordinal}:undefined;
      if(!(error instanceof Error))return;
      const sentinel=error.message;
      if(stage==='decode'){
        if(embeddedBitmapRefused&&sentinel==='EXTERNAL_RESOURCE_REJECTED')return {stage,ordinal};
        if(sentinel==='IMAGE_DECODE_BUDGET'||sentinel==='DECODE_BUDGET_EXCEEDED'||sentinel==='DECODE_VARIANT_UNDERCLAIM')
          return {stage:'decode-cap',ordinal};
      }
      if(cleanDeclines[stage]?.includes(sentinel))return {stage,ordinal};
    },
    residentDecline:():ArtworkJobDecline|undefined=>residentRefused&&!invalidated&&!sourceRejected?{stage:'resident',ordinal}:undefined,
  };
}
