import { inflateSync } from 'node:zlib';
import { domainError } from './contracts.js';

function decode(bytes) {
  if(bytes.length<33||bytes.toString('hex',0,8)!=='89504e470d0a1a0a')throw domainError('UnsupportedCapability','Immagine PNG non valida.');
  const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20),channels=bytes[25]===6?4:bytes[25]===2?3:0;
  if(!width||!height||width*height>4000000||bytes[24]!==8||bytes[28]!==0||!channels)throw domainError('UnsupportedCapability','PNG non supportato per diff.');
  const chunks=[];
  for(let offset=8;offset<bytes.length;) {
    const length=bytes.readUInt32BE(offset);if(offset+length+12>bytes.length)throw domainError('UnsupportedCapability','Chunk PNG incompleto.');
    if(bytes.toString('ascii',offset+4,offset+8)==='IDAT')chunks.push(bytes.subarray(offset+8,offset+8+length));offset+=length+12;
  }
  const stride=width*channels,raw=inflateSync(Buffer.concat(chunks),{maxOutputLength:(stride+1)*height}),pixels=Buffer.alloc(stride*height);
  if(raw.length!==(stride+1)*height)throw domainError('UnsupportedCapability','Dimensione PNG incoerente.');
  const paeth=(a,b,c)=>{const p=a+b-c,pa=Math.abs(p-a),pb=Math.abs(p-b),pc=Math.abs(p-c);return pa<=pb&&pa<=pc?a:pb<=pc?b:c;};
  for(let y=0;y<height;y++) {
    const filter=raw[y*(stride+1)];if(filter>4)throw domainError('UnsupportedCapability','Filtro PNG non supportato.');
    for(let x=0;x<stride;x++) {
      const a=x>=channels?pixels[y*stride+x-channels]:0,b=y?pixels[(y-1)*stride+x]:0,c=y&&x>=channels?pixels[(y-1)*stride+x-channels]:0;
      pixels[y*stride+x]=(raw[y*(stride+1)+x+1]+[0,a,b,Math.floor((a+b)/2),paeth(a,b,c)][filter])&255;
    }
  }
  return {width,height,channels,pixels};
}

export function comparePng(before,after,{pixelThreshold=20,maxChangedRatio=0,maskRects=[],area}={}) {
  const a=decode(before),b=decode(after);
  if(a.width!==b.width||a.height!==b.height)return {kind:'pixels',resetRequired:true,reason:'bitmap-size-changed'};
  const rectangle=area??{x:0,y:0,width:a.width,height:a.height};
  let changed=0,compared=0,left=a.width,top=a.height,right=-1,bottom=-1;
  for(let y=0;y<a.height;y++)for(let x=0;x<a.width;x++) {
    const cssX=rectangle.x+(x+.5)*rectangle.width/a.width,cssY=rectangle.y+(y+.5)*rectangle.height/a.height;
    if(maskRects.some(r=>cssX>=r.x&&cssX<r.x+r.width&&cssY>=r.y&&cssY<r.y+r.height))continue;
    compared++;let delta=0;
    for(let channel=0;channel<4;channel++) {
      const av=channel===3&&a.channels===3?255:a.pixels[(y*a.width+x)*a.channels+channel];
      const bv=channel===3&&b.channels===3?255:b.pixels[(y*b.width+x)*b.channels+channel];delta=Math.max(delta,Math.abs(av-bv));
    }
    if(delta>pixelThreshold){changed++;left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);}
  }
  const ratio=compared?changed/compared:null;
  return {kind:'pixels',resetRequired:false,comparedPixels:compared,maskedPixels:a.width*a.height-compared,changedPixels:changed,changedRatio:ratio,
    pixelThreshold,maxChangedRatio,verdict:!compared?'inconclusive':ratio>maxChangedRatio?'different':'within-threshold',
    changedBounds:changed?{x:left,y:top,width:right-left+1,height:bottom-top+1,space:'bitmap-pixels'}:null,aestheticVerdict:'not-provided'};
}
