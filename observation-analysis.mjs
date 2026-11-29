import {extractSources,invert,transform,spatialIndex,median} from './tracking-core.mjs';
import {bitsFor} from './observation-context.mjs';

const finite=value=>Number.isFinite(value)?value:null;
export const elapsedSeconds=(a,b)=>{
  const result=Math.abs(Date.parse(a)-Date.parse(b))/1000;
  return Number.isFinite(result)?result:null;
};
export function spectralComparison(left,right,a,b) {
  if(a?.wavelength>0&&a.bandwidth>0&&b?.wavelength>0&&b.bandwidth>0) {
    const [low1,high1]=[a.wavelength-a.bandwidth/2,a.wavelength+a.bandwidth/2];
    const [low2,high2]=[b.wavelength-b.bandwidth/2,b.wavelength+b.bandwidth/2];
    const overlap=Math.max(0,Math.min(high1,high2)-Math.max(low1,low2))/Math.min(a.bandwidth,b.bandwidth);
    return {kind:overlap>=.5?'overlap':overlap>0?'partial':'different',overlap,
      approximate:a.spectral_calibration!=='calibration'||b.spectral_calibration!=='calibration'};
  }
  if(left?.detector&&right?.detector&&left.detector!==right.detector&&left.band_um&&right.band_um&&
    (left.band_um[1]<=right.band_um[0]||right.band_um[1]<=left.band_um[0])) return {kind:'detectors'};
  return {kind:'unknown'};
}
export function qualityClass(status,flags,schema) {
  const known=schema==='spherex';
  if(known&&flags&((1<<1)|(1<<26))) return 2;
  if(known&&flags&(1<<9)) return 3;
  if(status) return 1;
  if(flags&&(!known||flags&~((1<<12)|(1<<21)))) return 4;
  return 0;
}
export function flagSummary(pixel) {
  if(!pixel) return [];
  const reasons=[];
  if(pixel.status&1) reasons.push('Outside the usable cutout coverage.');
  if(pixel.status&2) reasons.push('No finite measurement is available here.');
  if(pixel.status&4) reasons.push('At least one contributing pixel was excluded by the quality filter.');
  if(!reasons.length) reasons.push(pixel.flags===null?'Measurement available. FITS flags are unavailable.':'Measurement available.');
  const fields=bitsFor(pixel.flags,pixel.flag_schema);
  return [...reasons,...fields.map(flag=>flag.description)];
}
export function sampleAt(data,x,y) {
  if(!data||x<0||y<0||x>=1||y>=1) return null;
  const px=Math.floor(x*data.width),py=Math.floor(y*data.height),i=py*data.width+px;
  return {x:px,y:py,value:finite(data.value?.[i]),variance:finite(data.variance?.[i]),
    wavelength:finite(data.wavelength?.[i]),bandwidth:finite(data.bandwidth?.[i]),
    status:data.status[i],flags:data.flags?.[i]??null,unit:data.unit,
    flag_schema:data.flag_schema,spectral_calibration:data.spectral_calibration};
}

function validAt(sample,x,y) {
  if(!sample||x<0||y<0||x>=1||y>=1) return false;
  const i=Math.floor(y*sample.height)*sample.width+Math.floor(x*sample.width);
  return sample.status?sample.status[i]===0:sample.classes[i]===0||sample.classes[i]===4;
}
export function overlapCoverage(a,b,alignment) {
  if(!a||!b||!alignment) return null;
  if(alignment.common&&a.width===b.width&&a.height===b.height) {
    let both=0;
    for(let i=0;i<a.width*a.height;i++) {
      const x=(i%a.width+.5)/a.width,y=(Math.floor(i/a.width)+.5)/a.height;
      if(validAt(a,x,y)&&validAt(b,x,y)) both++;
    }
    return {fraction:both/(a.width*a.height),sampled:!a.status||!b.status};
  }
  let both=0;
  const side=96;
  for(let y=0;y<side;y++) for(let x=0;x<side;x++) {
    const u=(x+.5)/side,v=(y+.5)/side;
    const other=alignment.common?{x:u,y:v}:invert(alignment.right.map,transform(alignment.left.map,
      {x:u*alignment.left.width-.5,y:v*alignment.left.height-.5}));
    const bx=alignment.common?other.x:(other.x+.5)/alignment.right.width;
    const by=alignment.common?other.y:(other.y+.5)/alignment.right.height;
    if(validAt(a,u,v)&&validAt(b,bx,by)) both++;
  }
  return {fraction:both/(side**2),sampled:true};
}
export function brightnessDifference(a,b,common) {
  if(!common||!a?.value||!b?.value||!a.unit||a.unit!==b.unit||a.width!==b.width||a.height!==b.height) return null;
  const changes=[];
  for(let i=0;i<a.value.length;i++) if(!a.status[i]&&!b.status[i]&&Number.isFinite(a.value[i])&&Number.isFinite(b.value[i])) changes.push(b.value[i]-a.value[i]);
  if(changes.length<10) return null;
  return {difference:median(changes),unit:a.unit,count:changes.length};
}
const peakCache=new WeakMap();
function peaks(data) {
  if(!peakCache.has(data)) peakCache.set(data,extractSources(data.value,data.width,data.height,5).slice(0,400));
  return peakCache.get(data);
}

export function alignmentResidual(a,b,common) {
  if(!common||!a?.value||!b?.value||a.width!==b.width||a.height!==b.height) return null;
  const reference=peaks(a),targets=peaks(b),index=spatialIndex(targets,3),back=spatialIndex(reference,3);
  const matches=reference.flatMap((p,i)=>{
    const around=index(p,2.5);
    if(around.length!==1) return [];
    const match=around[0];
    const reverse=back(targets[match.i],2.5);
    return reverse.length===1&&reverse[0].i===i?[match.d]:[];
  });
  return matches.length>=4?{error:median(matches),matches:matches.length}:null;
}
