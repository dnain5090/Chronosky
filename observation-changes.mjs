import {extractSources,invert,median,spatialIndex,transform} from './tracking-core.mjs';
import {elapsedSeconds,sampleAt,spectralComparison} from './observation-analysis.mjs';

export function groupEpochs(frames) {
  const groups=[],byIndex=new Map();
  const dated=frames.map((frame,index)=>({frame,index,time:Date.parse(frame.date)}))
    .filter(row=>Number.isFinite(row.time)).sort((a,b)=>a.time-b.time);
  for(const row of dated) {
    const previous=groups.at(-1);
    const start=Number.isFinite(row.frame.start_mjd)?(row.frame.start_mjd-40587)*86400000:row.time;
    const end=Number.isFinite(row.frame.end_mjd)?(row.frame.end_mjd-40587)*86400000:row.time;
    const group=previous&&(Math.abs(row.time-previous.time)<=1000||
      Math.min(end,previous.end)>Math.max(start,previous.start))?previous:{time:row.time,start,end,rows:[]};
    if(group!==previous) groups.push(group);
    group.rows.push(row);
    byIndex.set(row.index,groups.length-1);
  }
  return {groups,byIndex,undated:frames.length-dated.length};
}

const positionError=point=>Number.isFinite(point.quality)&&point.quality>0&&Number.isFinite(point.size)?
  Math.max(.1,point.size/point.quality):null;
const safeHit=hit=>hit?.aligned&&hit.association!=='Ambiguous'&&Number.isFinite(hit.x)&&Number.isFinite(hit.y);
const hasWarnings=point=>point?.measurement?.status||point?.measurement?.flag_schema==='spherex'&&
  ((point.measurement.flags||0)&~((1<<12)|(1<<21)));

export function assessSource(track,frames,epochs=groupEpochs(frames)) {
  if(track.summary.code==='Ambiguous association')
    return {code:'Ambiguous association',note:'The detections could belong to more than one source. Inspect the possible matches before linking a path.'};
  const hits=track.hits.flatMap((hit,index)=>safeHit(hit)?[{hit,index,epoch:epochs.byIndex.get(index)}]:[]);
  if(hits.length<2) return {code:'Insufficient evidence',note:'At least two reliable positions are needed.'};
  const timed=hits.every(point=>point.epoch!==undefined);
  const ordered=timed?[...hits].sort((a,b)=>a.epoch-b.epoch):hits;
  const baseline=timed?new Set(ordered.map(point=>point.epoch)).size:ordered.length;
  const first=ordered[0],last=ordered.at(-1);
  const displacement=Math.hypot(last.hit.x-first.hit.x,last.hit.y-first.hit.y);
  const ea=positionError(first.hit),eb=positionError(last.hit);
  const floor=track.summary.uncertainty,fit=track.summary.residual;
  const positional=ea!==null&&eb!==null&&Number.isFinite(floor);
  const tolerance=positional?Math.hypot(2*floor,3*ea,3*eb,Number.isFinite(fit)?2*fit:0):null;
  const evidence={displacement,tolerance,visits:baseline,indices:[first.index,last.index]};
  if(baseline>=3&&tolerance!==null&&displacement>tolerance&&track.summary.code==='Moving-object candidate'){
    return {...evidence,code:'Moving-object candidate',strength:displacement/tolerance,
      note:(timed?'Across distinct observation times':'Across the uploaded image order')+
        ', this source moved farther than the estimated measurement tolerance. Another aligned visit can help confirm the path.'};
  }
  let spectral=false,measured;
  for(let i=1;i<ordered.length;i++) {
    const a=ordered[i-1],b=ordered[i],one=frames[a.index],two=frames[b.index];
    const band=spectralComparison(one,two,a.hit.measurement,b.hit.measurement);
    if(['different','detectors','partial'].includes(band.kind)||one.detector&&two.detector&&one.detector!==two.detector) spectral=true;
    if(a.epoch===undefined||b.epoch===undefined||a.epoch===b.epoch||band.kind!=='overlap'||
      !one.detector||one.detector!==two.detector||hasWarnings(a.hit)||hasWarnings(b.hit)||
      Math.max(a.hit.size,b.hit.size)/Math.min(a.hit.size,b.hit.size)>1.2) continue;
    const fa=a.hit.relativeFlux,fb=b.hit.relativeFlux;
    const uncertainty=Math.hypot(fa/a.hit.quality,fb/b.hit.quality);
    const delta=fb-fa,significance=Math.abs(delta)/uncertainty,fraction=delta/fa;
    if(fa>0&&fb>0&&Number.isFinite(significance)&&significance>=5&&Math.abs(fraction)>=.25&&
       (!measured||significance>measured.strength)) {
      measured={strength:significance,fraction,pair:[a.index,b.index],approximate:band.approximate};
    }
  }
  if(measured) return {...evidence,...measured,code:'Possible brightness-variable source',
    note:'The aperture signal changed between visits with overlapping local bands and similar source shapes. Repeat matched-band photometry to confirm it.'};
  if(spectral) return {...evidence,code:'Spectral difference',note:'The effective bands or detectors differ. This pair cannot establish that the source changed brightness over time.'};
  if(baseline<2||tolerance===null) return {...evidence,code:'Insufficient evidence',note:'The visit times or positional uncertainty are insufficient to establish motion.'};
  if(displacement<=tolerance) return {...evidence,code:'Consistent with stationary',note:'The measured shift is within the estimated positional tolerance.'};
  return {...evidence,code:'Insufficient evidence',note:'An apparent shift exceeds the positional tolerance, but the available detections do not establish a consistent trajectory.'};
}

export function changeReport(frames,tracks) {
  const epochs=groupEpochs(frames);
  const entries=tracks.map(track=>({id:track.id,...assessSource(track,frames,epochs)}));
  const counts=Object.fromEntries(['Consistent with stationary','Moving-object candidate','Possible brightness-variable source',
    'Spectral difference','Ambiguous association','Insufficient evidence'].map(code=>[code,entries.filter(entry=>entry.code===code).length]));
  const rows=epochs.groups.flatMap((group,i)=>group.rows.map(({frame,index})=>({epoch:i+1,frame,index})));
  const first=epochs.groups[0]?.time,last=epochs.groups.at(-1)?.time;
  return {entries,counts,epochs,rows,total:tracks.length,
    associated:tracks.filter(track=>track.summary.code!=='Ambiguous association'&&track.hits.filter(safeHit).length>=2).length,
    seconds:Number.isFinite(first)&&Number.isFinite(last)?(last-first)/1000:null,
    alignment:frames.filter(frame=>frame.alignment?.valid).length};
}

export function sourceApertureMeasurement(data,source) {
  return sampleAt(data,(source.x+.5)/data.width,(source.y+.5)/data.height);
}

function gaussian(values,w,h,sigma) {
  if(sigma<.12) return values;
  const radius=Math.ceil(3*sigma),out=new Float32Array(values.length).fill(NaN);
  const weights=Array.from({length:radius*2+1},(_,i)=>Math.exp(-((i-radius)**2)/(2*sigma*sigma)));
  for(let y=radius;y<h-radius;y++) for(let x=radius;x<w-radius;x++) {
    let sum=0,norm=0,complete=true;
    for(let dy=-radius;dy<=radius;dy++) for(let dx=-radius;dx<=radius;dx++) {
      const value=values[(y+dy)*w+x+dx];
      if(!Number.isFinite(value)) {complete=false;continue;}
      const weight=weights[dy+radius]*weights[dx+radius];
      sum+=value*weight;norm+=weight;
    }
    if(complete&&norm) out[y*w+x]=sum/norm;
  }
  return out;
}

export function differenceMap(a,b,{map=null,displayOnly=false}={}) {
  if(!a?.value||!b?.value||!displayOnly&&(!a.unit||a.unit!==b.unit||a.detector!==b.detector))
    return {reason:'The images do not provide matching signal units and detectors.'};
  const w=b.width,h=b.height,n=w*h;
  if(!map&&(a.width!==w||a.height!==h)) return {reason:'The images have no shared pixel grid.'};
  const left=new Float32Array(n).fill(NaN),right=Float32Array.from(b.value);
  const count=Math.min(n,b.status?.length??n);
  for(let i=0;i<count;i++) {
    const x=i%w,y=Math.floor(i/w),p=map?transform(map,{x,y}):{x,y};
    const x0=Math.floor(p.x),y0=Math.floor(p.y),j=y0*a.width+x0;
    if(x0<0||y0<0||x0>=a.width||y0>=a.height||b.status?.[i]) {right[i]=NaN;continue;}
    if(!displayOnly) {
      const band=spectralComparison(a,b,sampleAt(a,(p.x+.5)/a.width,(p.y+.5)/a.height),sampleAt(b,(x+.5)/w,(y+.5)/h));
      if(band.kind!=='overlap') {right[i]=NaN;continue;}
    }
    if(!map) {left[i]=a.status?.[j]?NaN:a.value[j];continue;}
    if(x0+1>=a.width||y0+1>=a.height) continue;
    const dx=p.x-x0,dy=p.y-y0;
    left[i]=(1-dy)*((1-dx)*a.value[j]+dx*a.value[j+1])+dy*((1-dx)*a.value[j+a.width]+dx*a.value[j+a.width+1]);
  }
  const starsA=extractSources(left,w,h,5),starsB=extractSources(right,w,h,5);
  const near=spatialIndex(starsB,3),back=spatialIndex(starsA,3);
  const matched=starsA.flatMap((p,i)=>{
    const hits=near(p,1.5);
    if(hits.length!==1) return [];
    const other=starsB[hits[0].i],reverse=back(other,1.5);
    return reverse.length===1&&reverse[0].i===i?[[p,other]]:[];
  });
  if(matched.length<4) return {reason:'Fewer than four matched point sources remain for brightness and image-sharpness matching.'};
  const sizeA=median(matched.map(([p])=>p.size)),sizeB=median(matched.map(([,p])=>p.size));
  if(Math.max(sizeA,sizeB)/Math.min(sizeA,sizeB)>1.7)
    return {reason:'The measured image sharpness differs too much for a reliable map.'};
  const sigma=Math.sqrt(Math.abs(sizeA**2-sizeB**2)/2);
  const from=sizeA<sizeB?gaussian(left,w,h,sigma):left;
  const to=sizeB<sizeA?gaussian(right,w,h,sigma):right;
  const matchedFlux=matched.map(([p,q])=>q.flux/p.flux);
  const gain=median(matchedFlux);
  if(!Number.isFinite(gain)||gain<.2||gain>5) return {reason:'A stable brightness scale could not be estimated.'};
  const differences=Float32Array.from(to,(v,i)=>v-gain*from[i]);
  const values=Array.from(differences).filter(Number.isFinite);
  if(values.length<n*.1) return {reason:'Less than 10% of the mapped image has shared, compatible pixels.'};
  const backdrop=median(values);
  const absolute=values.map(v=>Math.abs(v-backdrop)).sort((m,n)=>m-n);
  const scale=Math.max(1e-10,absolute[Math.floor(.993*(absolute.length-1))]);
  // Smoothing introduces covariance between neighboring pixels. Require matched native
  // sharpness for this per-pixel statistic, and calibrate its floor on shared sky.
  const seconds=elapsedSeconds(a.date,b.date);
  let significance=null;
  if(!displayOnly&&!map&&sigma<.12&&seconds>0&&a.variance&&b.variance&&matched.length>=8) {
    const gainError=1.4826*median(matchedFlux.map(r=>Math.abs(r-gain)))/Math.sqrt(matched.length);
    const standardized=Float32Array.from(differences,(v,i)=>{
      const av=a.variance[i],bv=b.variance[i];
      return av>0&&bv>0?(v-backdrop)/Math.sqrt(bv+gain*gain*av+(from[i]*gainError)**2):NaN;
    });
    const good=Array.from(standardized).filter(Number.isFinite);
    if(good.length>=100){
      const floor=Math.max(1,1.4826*median(good.map(Math.abs)));
      significance=Float32Array.from(standardized,v=>v/floor);
    }
  }
  return {width:w,height:h,significance,values:Float32Array.from(differences,v=>v-backdrop),scale,
    unit:displayOnly?'relative image units':a.unit,displayOnly,matched:matched.length,gain,sigma,
    coverage:values.length/n,seconds:elapsedSeconds(a.date,b.date)};
}

export function mapPixel(map,x,y) {
  if(!map?.values||x<0||y<0||x>=1||y>=1) return null;
  const value=map.values[Math.floor(y*map.height)*map.width+Math.floor(x*map.width)];
  const score=map.significance?.[Math.floor(y*map.height)*map.width+Math.floor(x*map.width)];
  return Number.isFinite(value)?{value,unit:map.unit,...(Number.isFinite(score)?{score}:{})}:null;
}
