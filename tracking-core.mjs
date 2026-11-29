export const identity = {a:1,b:0,tx:0,ty:0};
export const transform = (t,p) => ({x:t.a*p.x-t.b*p.y+t.tx,y:t.b*p.x+t.a*p.y+t.ty});
export function invert(t,p) {
  const x=p.x-t.tx,y=p.y-t.ty,d=t.a*t.a+t.b*t.b;
  return {x:(t.a*x+t.b*y)/d,y:(t.a*y-t.b*x)/d};
}
const distance = (a,b) => Math.hypot(a.x-b.x,a.y-b.y);
export function median(values) {
  if (!values.length) return 0;
  const sorted=[...values].sort((a,b)=>a-b),i=sorted.length>>1;
  return sorted.length%2 ? sorted[i] : (sorted[i-1]+sorted[i])/2;
}
export function spatialIndex(points, cell=12) {
  const cells=new Map();
  const key=(x,y)=>x+':'+y;
  points.forEach((p,i)=>{
    const id=key(Math.floor(p.x/cell),Math.floor(p.y/cell));
    if (!cells.has(id)) cells.set(id,[]);
    cells.get(id).push(i);
  });
  return (center,radius)=>{
    const found=[];
    const x0=Math.floor((center.x-radius)/cell),x1=Math.floor((center.x+radius)/cell);
    const y0=Math.floor((center.y-radius)/cell),y1=Math.floor((center.y+radius)/cell);
    for(let y=y0;y<=y1;y++) for(let x=x0;x<=x1;x++) {
      for(const i of cells.get(key(x,y))||[]) {
        const d=distance(center,points[i]);
        if(d<=radius) found.push({i,d});
      }
    }
    return found;
  };
}

export function backgroundModel(pixels,width,height) {
  const tile=40, columns=Math.ceil(width/tile), rows=Math.ceil(height/tile);
  const backgrounds=[];
  for(let ty=0;ty<rows;ty++) for(let tx=0;tx<columns;tx++) {
    const values=[];
    for(let y=ty*tile;y<Math.min(height,(ty+1)*tile);y+=3)
      for(let x=tx*tile;x<Math.min(width,(tx+1)*tile);x+=3) {
        const value=pixels[y*width+x];
        if(Number.isFinite(value)) values.push(value);
      }
    const sky=median(values);
    const noise=1.4826*median(values.map(value=>Math.abs(value-sky)));
    backgrounds.push({sky,noise});
  }
  const floor=Math.max(1e-5,median(backgrounds.map(tile=>tile.noise))*.32);
  return {floor,at(x,y){
    const gx=Math.max(0,Math.min(columns-1,(x+.5)/tile-.5)),gy=Math.max(0,Math.min(rows-1,(y+.5)/tile-.5));
    const ix=Math.floor(gx),iy=Math.floor(gy),fx=gx-ix,fy=gy-iy;
    let sky=0,weight=0;
    for(let dy=0;dy<2;dy++) for(let dx=0;dx<2;dx++){
      const cell=backgrounds[Math.min(rows-1,iy+dy)*columns+Math.min(columns-1,ix+dx)];
      const w=(dx?fx:1-fx)*(dy?fy:1-fy);
      if(Number.isFinite(cell.sky)){sky+=w*cell.sky;weight+=w;}
    }
    return weight?sky/weight:0;
  },noise(x,y){return backgrounds[Math.floor(y/tile)*columns+Math.floor(x/tile)].noise;}};
}

export function extractSources(input,width,height,sensitivity=5,compact=true,psf=null) {
  const model=backgroundModel(input,width,height),floor=model.floor;
  const pixels=Float32Array.from(input,(v,i)=>v-model.at(i%width,Math.floor(i/width)));
  const sources=[];
  for(let y=6;y<height-6;y++) for(let x=6;x<width-6;x++) {
    const offset=y*width+x, value=pixels[offset];
    const noise=model.noise(x,y),sky=0;
    const sigma=Math.max(floor,noise);
    if(!Number.isFinite(value) || value-sky<sensitivity*sigma) continue;
    let peak=true;
    for(let ky=-1;ky<=1&&peak;ky++) for(let kx=-1;kx<=1;kx++) {
      const k=ky*width+kx;
      if(k && (pixels[offset+k]>value || (k<0 && pixels[offset+k]===value))) {peak=false;break;}
    }
    if(!peak) continue;
    const ring=[];
    for(let ky=-5;ky<=5;ky++) for(let kx=-5;kx<=5;kx++) {
      const r=kx*kx+ky*ky,v=pixels[offset+ky*width+kx];
      if(r>=16 && r<=25 && Number.isFinite(v)) ring.push(v);
    }
    if(ring.length<20) continue;
    const background=median(ring);
    const error=Math.max(sigma,1.4826*median(ring.map(sample=>Math.abs(sample-background))));
    if(value-background<sensitivity*error) continue;
    let flux=0,sum=0,dx=0,dy=0,weightedRadius=0,near=0,count=0;
    for(let ky=-3;ky<=3;ky++) for(let kx=-3;kx<=3;kx++) {
      const r=kx*kx+ky*ky,v=pixels[offset+ky*width+kx];
      if(r>9 || !Number.isFinite(v)) continue;
      const signal=v-background, weight=Math.max(0,signal);
      flux+=signal; sum+=weight; dx+=kx*weight; dy+=ky*weight; weightedRadius+=r*weight; count++;
      if(r>0 && r<=2 && signal>(value-background)*.13) near++;
    }
    if(flux<=0 || !sum || near<2 || count<23) continue;
    const shiftX=dx/sum,shiftY=dy/sum;
    const size=Math.sqrt(Math.max(0,weightedRadius/sum-shiftX**2-shiftY**2));
    const quality=flux/(error*Math.sqrt(count));
    if(size<.55 || quality<sensitivity) continue;
    if(compact){
      if(count<25||size>1.97) continue;
      const profile=[0,0,0,0],counts=[0,0,0,0];
      let plateau=0;
      for(let ky=-3;ky<=3;ky++) for(let kx=-3;kx<=3;kx++){
        const radius=Math.round(Math.hypot(kx,ky));
        if(radius>3)continue;
        const v=pixels[offset+ky*width+kx];
        if(!Number.isFinite(v))continue;
        profile[radius]+=(v-background)/(value-background);counts[radius]++;
        if(input[offset+ky*width+kx]===input[offset])plateau++;
      }
      if(plateau>=4||counts[1]<6||counts[2]<8||counts[3]<10)continue;
      const measured=profile.map((v,i)=>v/counts[i]);
      if(psf?.length===4){
        const rms=Math.sqrt(measured.reduce((sum,v,i)=>sum+(v-psf[i])**2,0)/4);
        if(rms>.28)continue;
      }else if(measured[3]>.36||measured[2]>.72)continue;
    }
    sources.push({x:x+shiftX,y:y+shiftY,flux,background:background+model.at(x,y),size,quality,peak:value-background});
  }
  sources.sort((a,b)=>b.peak-a.peak);
  const kept=[],used=new Set();
  for(const p of sources) {
    const x=Math.round(p.x),y=Math.round(p.y);
    if(used.has(y*width+x)) continue;
    kept.push(p);
    for(let dy=-2;dy<=2;dy++) for(let dx=-2;dx<=2;dx++) if(dx*dx+dy*dy<=5) used.add((y+dy)*width+x+dx);
    if(kept.length>=2400) break;
  }
  return kept;
}

export function fitTransform(pairs) {
  const n=pairs.length;
  let x=0,y=0,u=0,v=0;
  for(const [p,q] of pairs) {x+=p.x/n;y+=p.y/n;u+=q.x/n;v+=q.y/n;}
  let aa=0,bb=0,den=0;
  for(const [p,q] of pairs) {
    const dx=p.x-x,dy=p.y-y;
    aa+=dx*(q.x-u)+dy*(q.y-v);
    bb+=dx*(q.y-v)-dy*(q.x-u);
    den+=dx*dx+dy*dy;
  }
  if(den<1e-6) return null;
  const a=aa/den,b=bb/den;
  return {a,b,tx:u-a*x+b*y,ty:v-b*x-a*y};
}
function triangles(points) {
  const output=[];
  for(let a=0;a<points.length-2;a++) for(let b=a+1;b<points.length-1;b++) for(let c=b+1;c<points.length;c++) {
    const sides=[[distance(points[b],points[c]),a],[distance(points[a],points[c]),b],[distance(points[a],points[b]),c]].sort((p,q)=>p[0]-q[0]);
    const [u,v,w]=sides.map(side=>points[side[1]]);
    const signed=(v.x-u.x)*(w.y-u.y)-(v.y-u.y)*(w.x-u.x);
    if(sides[0][0]<12 || Math.abs(signed)<sides[2][0]**2*.11 || sides[1][0]-sides[0][0]<1.2 || sides[2][0]-sides[1][0]<1.2) continue;
    output.push({points:[u,v,w],m:Math.round(55*sides[0][0]/sides[2][0]),n:Math.round(55*sides[1][0]/sides[2][0]),sign:Math.sign(signed)});
  }
  return output;
}
function strongest(sources) {
  const selected=[];
  for(const source of sources) {
    if(selected.every(p=>distance(p,source)>12)) selected.push(source);
    if(selected.length===30) break;
  }
  return selected;
}
function matchedPairs(sources, reference, t, radius, locate) {
  const seen=new Set(), pairs=[];
  for(const source of sources) {
    const nearby=locate(transform(t,source),radius).sort((a,b)=>a.d-b.d);
    const best=nearby.find(item=>!seen.has(item.i));
    if(!best) continue;
    seen.add(best.i);
    pairs.push([source,reference[best.i]]);
  }
  return pairs;
}
export function register(sources, ref, width, height) {
  const points=strongest(sources), anchors=strongest(ref);
  const radius=Math.max(2,Math.min(width,height)*.004);
  const locate=spatialIndex(ref);
  const lookup=new Map(), key=(m,n,sign)=>m+':'+n+':'+sign;
  for(const tri of triangles(anchors)) {
    const id=key(tri.m,tri.n,tri.sign);
    if(!lookup.has(id)) lookup.set(id,[]);
    lookup.get(id).push(tri);
  }
  let best=identity, score=-1;
  const hashed=new Set();
  const assess=t=>{
    if(!t || Math.hypot(t.a,t.b)<.45 || Math.hypot(t.a,t.b)>2.2) return;
    const id=[Math.round(t.a*100),Math.round(t.b*100),Math.round(t.tx/3),Math.round(t.ty/3)].join(':');
    if(hashed.has(id)) return;
    hashed.add(id);
    const pairs=matchedPairs(points,ref,t,radius,locate);
    const merit=pairs.reduce((sum,[p,q])=>sum+1-distance(transform(t,p),q)/(radius*3),0);
    if(merit>score) {score=merit;best=t;}
  };
  assess(identity);
  for(const tri of triangles(points)) {
    for(let dm=-1;dm<=1;dm++) for(let dn=-1;dn<=1;dn++) {
      for(const other of lookup.get(key(tri.m+dm,tri.n+dn,tri.sign))||[]) assess(fitTransform(tri.points.map((p,i)=>[p,other.points[i]])));
    }
    if(score>Math.min(points.length,anchors.length)*.91) break;
  }
  let pairs=matchedPairs(sources,ref,best,radius,locate);
  const residual=pairs.map(([p,q])=>distance(transform(best,p),q));
  const tolerance=Math.max(.65,median(residual)*2.8);
  const inliers=pairs.filter((_,i)=>residual[i]<=tolerance);
  best=fitTransform(inliers)||best;
  pairs=matchedPairs(sources,ref,best,Math.max(1.2,radius*.66),locate);
  const error=median(pairs.map(([p,q])=>distance(transform(best,p),q)));
  const sufficient=pairs.length>=Math.max(4,Math.min(11,Math.ceil(Math.min(sources.length,ref.length)*.13)));
  return {valid:sufficient && error<=radius*.7, method:'Star patterns',matches:pairs.length,error,map:best};
}

function scorePair(track, p, prediction, separation, scale, moving) {
  const prior=track.last, flux=Math.abs(Math.log((p.flux/scale)/(prior.relativeFlux||prior.flux)));
  const profile=Math.abs(Math.log(Math.max(.5,p.size)/Math.max(.5,prior.size)));
  return separation + Math.min(2.5,flux)*(moving?3.4:.28) + Math.min(1.5,profile)*(moving?4:.36)
    + (moving?Math.min(8,distance(p, prediction)*.06):0);
}
function gapCenter(track, index, times, gate) {
  const p=track.last;
  if(track.available.length<2) return p;
  const recent=track.available.at(-2), step=times[p.frame]-times[recent.frame];
  if(distance(p,recent)<gate || step<=0) return p;
  const factor=(times[index]-times[p.frame])/step;
  return {x:p.x+(p.x-recent.x)*factor,y:p.y+(p.y-recent.y)*factor};
}
function rawTime(frame) {
  return frame.date?Date.parse(frame.date):NaN;
}
function timelineTimes(frames) {
  const times=frames.map(rawTime);
  if(times.every((time,i)=>Number.isFinite(time)&&(i===0||time>times[i-1]))) return times.map(t=>(t-times[0])/1000);
  return frames.map((_,i)=>i);
}

export function describeTrack(track, frames) {
  const points=track.hits.filter(Boolean), start=points[0],end=points.at(-1);
  const comparable=points.filter(p=>p.aligned);
  const visitTimes=comparable.map(p=>rawTime(frames[p.frame]));
  const chronologicallyTimed=visitTimes.every(Number.isFinite)&&new Set(visitTimes).size===visitTimes.length;
  if(chronologicallyTimed) comparable.sort((a,b)=>rawTime(frames[a.frame])-rawTime(frames[b.frame]));
  const dates=comparable.map(p=>rawTime(frames[p.frame]));
  const first=comparable[0],last=comparable.at(-1);
  const displacement=comparable.length>1?distance(first,last):null;
  const uncertainty=comparable.length>1?Math.max(1,median(comparable.map(p=>frames[p.frame].alignment.error))*3):1;
  const fluxes=points.map(p=>p.relativeFlux), brightness=median(fluxes);
  const bands=new Set(points.map(p=>frames[p.frame].detector).filter(Boolean));
  const variation=points.length>1 && brightness>0 && bands.size<=1?(Math.max(...fluxes)-Math.min(...fluxes))/brightness:null;
  const matched=points.map(p=>p.matchError).filter(Number.isFinite);
  let residual=null, motion=false;
  if(comparable.length>=3 && displacement>Math.max(2.3,uncertainty*2)) {
    const duration=chronologicallyTimed?dates.at(-1)-dates[0]:last.frame-first.frame;
    const expected=comparable.map((p,i)=>{
      const t=(chronologicallyTimed?dates[i]-dates[0]:p.frame-first.frame)/Math.max(1e-20,duration);
      return distance(p,{x:first.x+(last.x-first.x)*t,y:first.y+(last.y-first.y)*t});
    });
    residual=Math.sqrt(expected.reduce((sum,x)=>sum+x*x,0)/expected.length);
    motion=residual<=Math.max(uncertainty,displacement*.14) &&
      comparable.slice(1).every((p,i)=>distance(p,comparable[i])>uncertainty*.65);
  }
  const code=(track.ambiguous||points.some(p=>p.association==='Ambiguous'))?'Ambiguous association':
    motion?'Moving-object candidate':comparable.length<2?'Insufficient evidence':
    displacement>uncertainty*2?'Insufficient evidence':
    variation>.35?'Brightness-variable candidate':'Stationary source';
  const seconds=chronologicallyTimed&&dates.length>1?(dates.at(-1)-dates[0])/1000:NaN;
  const raShift=first?.sky&&last?.sky?(((last.sky[0]-first.sky[0]+540)%360)-180)*Math.cos(first.sky[1]*Math.PI/180):null;
  const skyDistance=raShift===null?null:Math.hypot(raShift,last.sky[1]-first.sky[1])*3600;
  const direction=displacement>uncertainty?(Math.atan2(last.x-first.x,first.y-last.y)*180/Math.PI+360)%360:null;
  return {count:points.length,code,brightness,variation,displacement,residual,uncertainty,skyDistance,direction,
          speed:seconds>0?displacement/seconds:null,skySpeed:seconds>0&&skyDistance!==null?skyDistance/seconds:null,
          matchError:matched.length?median(matched):null,first:start?.frame,last:end?.frame};
}

export function associate(frames, maxTravel=34) {
  const times=timelineTimes(frames),tracks=[];
  const reference=frames.find(f=>f.alignment.method==='Reference grid')||frames[0];
  const referenceIndex=spatialIndex(reference.sources);
  frames.forEach((frame,index)=>{
    const points=frame.sources;
    const aligned=frame.alignment.valid;
    if(aligned) {
      const ratios=[];
      for(const p of points) {
        const nearby=referenceIndex(p,2).sort((a,b)=>a.d-b.d);
        if(nearby.length===1 && reference.sources[nearby[0].i].flux>0) ratios.push(p.flux/reference.sources[nearby[0].i].flux);
      }
      frame.fluxScale=ratios.length>=4?median(ratios):1;
    } else frame.fluxScale=1;
    const hit=(p,association,matchError)=>({...p,frame:index,aligned,association,matchError,relativeFlux:p.flux/frame.fluxScale});
    const indexPoints=spatialIndex(points,Math.max(8,maxTravel/3));
    const used=new Set(),matched=new Set(), contested=new Set();
    const eligible=tracks.filter(tr=>aligned&&tr.last.aligned);
    const gate=Math.max(2.6,frame.alignment.error*3);
    function pass(moving) {
      const bySource=new Map(),offers=[];
      for(const track of eligible) {
        if(matched.has(track.id) || (moving&&index-track.last.frame>2)) continue;
        const prediction=gapCenter(track,index,times,gate);
        const radius=moving?maxTravel:gate;
        const options=indexPoints(prediction,radius).filter(item=>!used.has(item.i)).map(item=>({
          ...item,track,merit:scorePair(track,points[item.i],prediction,item.d,frame.fluxScale,moving),
        })).sort((a,b)=>a.merit-b.merit);
        if(!options.length) continue;
        track.alternatives[index]=options.slice(0,4).map(option=>option.i);
        const [best,next]=options;
        if(next && next.merit-best.merit<(moving?2.7:1.5)) {
          track.ambiguous=true;
          contested.add(best.i);contested.add(next.i);
          continue;
        }
        offers.push(best);
        if(!bySource.has(best.i)) bySource.set(best.i,[]);
        bySource.get(best.i).push(best);
      }
      offers.sort((a,b)=>a.merit-b.merit);
      for(const offer of offers) {
        if(used.has(offer.i)) continue;
        const competitors=bySource.get(offer.i).sort((a,b)=>a.merit-b.merit);
        if(competitors.length>1 && competitors[1].merit-competitors[0].merit<(moving?3:1.6)) {
          for(const candidate of competitors) candidate.track.ambiguous=true;
          contested.add(offer.i);
          continue;
        }
        if(contested.has(offer.i)) {offer.track.ambiguous=true;continue;}
        const found=hit(points[offer.i],moving?'Motion match':'Position match',offer.d);
        offer.track.hits[index]=found;
        offer.track.last=found;offer.track.available.push(found);
        used.add(offer.i);matched.add(offer.track.id);
      }
    }
    pass(false);
    pass(true);
    points.forEach((p,i)=>{
      if(used.has(i)) return;
      const found=hit(p,contested.has(i)?'Ambiguous':'First detection',null);
      const hits=Array(frames.length).fill(null);hits[index]=found;
      tracks.push({id:'SRC-'+String(tracks.length+1).padStart(3,'0'),hits,last:found,available:[found],ambiguous:contested.has(i),alternatives:{}});
    });
  });
  return tracks.map(({last,available,...track})=>({...track,summary:describeTrack(track,frames)}));
}
