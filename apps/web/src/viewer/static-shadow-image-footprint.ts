// SPDX-License-Identifier: AGPL-3.0-or-later
import {containedImageSize} from './flat-image-view';

type Extent=Readonly<{width:number;height:number}>;
const pngSignature=[137,80,78,71,13,10,26,10];
const pngBitDepths:Readonly<Partial<Record<number,readonly number[]>>>={
  0:[1,2,4,8,16],2:[8,16],3:[1,2,4,8],4:[8,16],6:[8,16],
};
const maximumPrimaryPngEdge=8192;
const maximumStaticAssetBytes=25*1024*1024;
const maximumPngChunks=4096;
const ihdr=0x49484452, idat=0x49444154, iend=0x49454e44, plte=0x504c5445;

function validPngHeaderCrc(header:DataView) {
  let crc=0xffffffff;
  for(let offset=12;offset<29;offset++){
    crc^=header.getUint8(offset);
    for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);
  }
  return ((crc^0xffffffff)>>>0)===header.getUint32(29);
}

function hasCompletePngChunks(image:DataView) {
  let offset=33, dataBytes=0, dataStarted=false, dataEnded=false, palette=false;
  for(let count=0;count<maximumPngChunks&&offset+12<=image.byteLength;count++){
    const size=image.getUint32(offset),type=image.getUint32(offset+4);
    const next=offset+12+size;
    if(next>image.byteLength||type===ihdr)return false;
    if(type===iend)return size===0&&dataBytes>0&&next===image.byteLength&&image.getUint32(offset+8)===0xae426082;
    if(type===idat){
      if(dataEnded)return false;
      dataStarted=true;
      dataBytes+=size;
    }else{
      if(type===plte){
        if(palette||dataStarted||!size||size>768||size%3!==0)return false;
        palette=true;
      }else if((type&0x20000000)===0){
        return false; // Unknown critical chunk.
      }
      if(dataStarted)dataEnded=true;
    }
    offset=next;
  }
  return false;
}

function finiteExtent({width,height}:Extent) {
  return Number.isFinite(width)&&width>0&&Number.isFinite(height)&&height>0;
}

/** The caller first verifies the exact primary PNG against the publication.
 * This header binds independent plane geometry without decoding the image.
 * A mounted witness also checks the actual decoder's pre-resize dimensions. */
export function ordinaryPrimaryPngShadowFootprint(
  bytes:ArrayBuffer, dimensions:Extent, issued?:Extent, decoded?:Extent,
):Extent|undefined {
  if(bytes.byteLength<33||bytes.byteLength>maximumStaticAssetBytes||!finiteExtent(dimensions))return;
  const header=new DataView(bytes);
  if(pngSignature.some((byte,index)=>header.getUint8(index)!==byte)||
    header.getUint32(8)!==13||header.getUint32(12)!==ihdr||!validPngHeaderCrc(header)||
    !pngBitDepths[header.getUint8(25)]?.includes(header.getUint8(24))||
    header.getUint8(26)!==0||header.getUint8(27)!==0||header.getUint8(28)>1)return;
  const imageWidth=header.getUint32(16),imageHeight=header.getUint32(20);
  if(!imageWidth||!imageHeight||imageWidth>maximumPrimaryPngEdge||imageHeight>maximumPrimaryPngEdge||
    decoded&&(decoded.width!==imageWidth||decoded.height!==imageHeight)||!hasCompletePngChunks(header))return;
  if(issued)return finiteExtent(issued)?issued:undefined;
  const {width,height}=containedImageSize({...dimensions,imageWidth,imageHeight});
  return finiteExtent({width,height})?{width,height}:undefined;
}

export function matchesOrdinaryPrimaryPngShadowPlane(expected:Extent|undefined,actual:Extent) {
  return expected!==undefined&&expected.width===actual.width&&expected.height===actual.height;
}
