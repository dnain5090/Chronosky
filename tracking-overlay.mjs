import {invert} from './tracking-core.mjs';
import {workspace} from './tracking-session.mjs';

export function sourceColor(id) {
  const number=Number(id.slice(4));
  const hue=(number*137.508+18)%360;
  return 'hsl('+hue.toFixed(1)+' 84% '+(65+number%3*6)+'%)';
}

export function observationLabel(frame,index) {
  const name=frame.name||'Observation';
  return frame.date?'Image '+(index+1)+' — '+name+' · '+frame.date.slice(0,10)+' '+frame.date.slice(11,19)+' UTC':
    'Image '+(index+1)+' — '+name;
}

export function reliableHit(point) {
  return point?.aligned && point.association!=='Ambiguous' && Number.isFinite(point.x) && Number.isFinite(point.y);
}

export function measuredDisplacement(track,left,right,frames=workspace.frames) {
  const start=track?.hits[left],end=track?.hits[right];
  if(track?.summary.code==='Ambiguous association'||!reliableHit(start)||!reliableHit(end)) return null;
  const pixels=Math.hypot(end.x-start.x,end.y-start.y);
  const a=start.sky,b=end.sky;
  let arcsec=null;
  if(a?.length===2&&b?.length===2&&a.every(Number.isFinite)&&b.every(Number.isFinite)) {
    const rad=Math.PI/180;
    const d=Math.sin((b[1]-a[1])*rad/2)**2+
      Math.cos(a[1]*rad)*Math.cos(b[1]*rad)*Math.sin((b[0]-a[0])*rad/2)**2;
    arcsec=2*Math.asin(Math.sqrt(Math.max(0,Math.min(1,d))))/rad*3600;
  }
  const elapsed=Math.abs(Date.parse(frames[right]?.date)-Date.parse(frames[left]?.date))/3600000;
  return {pixels,arcsec,perHour:elapsed>0?(arcsec??pixels)/elapsed:null};
}

export function trajectoryVisits(items,frames) {
  const order=items.map((item,index)=>({item,index}));
  if(order.every(({item})=>Number.isFinite(Date.parse(item.date)))) {
    order.sort((a,b)=>Date.parse(a.item.date)-Date.parse(b.item.date)||a.index-b.index);
  }
  const indices=new Map(frames.map((frame,index)=>[frame.id,index]));
  return order.map(({item},index)=>({frame:indices.get(item.id)??-1,number:index+1}));
}

export function trajectoryPieces(track,visits) {
  if(track.summary.code!=='Moving-object candidate') return [];
  const pieces=[];
  let piece=[];
  for(const visit of visits) {
    const hit=track.hits[visit.frame];
    if(reliableHit(hit)) piece.push({hit,number:visit.number});
    else if(piece.length) {pieces.push(piece);piece=[];}
  }
  if(piece.length) pieces.push(piece);
  return pieces;
}

function arrow(ctx,start,end) {
  const dx=end[0]-start[0],dy=end[1]-start[1],length=Math.hypot(dx,dy);
  if(length<10) return;
  const ux=dx/length,uy=dy/length,x=start[0]+dx*.66,y=start[1]+dy*.66;
  const size=Math.min(6,length*.23);
  ctx.moveTo(x-ux*size-uy*size*.65,y-uy*size+ux*size*.65);
  ctx.lineTo(x,y);
  ctx.lineTo(x-ux*size+uy*size*.65,y-uy*size-ux*size*.65);
}

export function paintTracking(ctx,{frameIndex,aligned,imagePoint,project,visible,showIds,
  showPaths,labelsForSelected=true,pathsFor=()=>true,bounds,trackingData=workspace}) {
  const frame=trackingData.frames[frameIndex];
  if(!frame) return [];
  const [left,top,right,bottom]=bounds;
  const offscreen=([x,y])=>x<left-9||x>right+9||y<top-9||y>bottom+9;
  const visits=showPaths?trajectoryVisits(trackingData.items,trackingData.frames):[];
  const markers=[];
  ctx.save();
  ctx.font='11px system-ui,sans-serif';
  // Paint trajectories below the markers so the measured positions stay legible.
  if(showPaths&&frame.alignment.valid) for(const track of trackingData.tracks) {
    if(!visible(track)||!pathsFor(track)) continue;
    const pieces=trajectoryPieces(track,visits);
    if(!pieces.length) continue;
    const colour=sourceColor(track.id),selected=trackingData.selected.has(track.id);
    ctx.strokeStyle=colour;
    ctx.lineWidth=selected?2:1.15;
    for(const piece of pieces) {
      const points=piece.map(({hit})=>project(hit.frame===frameIndex?imagePoint(hit):aligned?hit:invert(frame.alignment.map,hit)));
      ctx.beginPath();
      points.forEach(([x,y],i)=>{
        if(i) ctx.lineTo(x,y); else ctx.moveTo(x,y);
      });
      for(let i=1;i<points.length;i++) arrow(ctx,points[i-1],points[i]);
      ctx.stroke();
      for(const [i,point] of points.entries()) {
        if(offscreen(point)) continue;
        const [x,y]=point,text=String(piece[i].number);
        ctx.fillStyle='#100e21dc';
        ctx.fillRect(x-5,y-19,ctx.measureText(text).width+10,13);
        ctx.fillStyle=colour;
        ctx.fillText(text,x,y-9);
      }
    }
  }
  for(const track of trackingData.tracks) {
    const hit=track.hits[frameIndex];
    if(!hit||!visible(track)) continue;
    const point=project(imagePoint(hit));
    if(offscreen(point)) continue;
    const [x,y]=point,selected=trackingData.selected.has(track.id),colour=sourceColor(track.id);
    const uncertain=track.summary.code==='Ambiguous association'||hit.association==='Ambiguous';
    const mover=track.summary.code==='Moving-object candidate';
    ctx.strokeStyle=colour;
    ctx.fillStyle=colour;
    if(selected) {
      const inset=6,tip=3;
      ctx.beginPath();
      for(const dx of [-1,1]) for(const dy of [-1,1]) {
        ctx.moveTo(x+dx*(inset-tip),y+dy*inset);
        ctx.lineTo(x+dx*inset,y+dy*inset);
        ctx.lineTo(x+dx*inset,y+dy*(inset-tip));
      }
      ctx.lineWidth=3.5;ctx.strokeStyle='#0c0a17';ctx.stroke();
      ctx.lineWidth=1.25;ctx.strokeStyle=colour;ctx.stroke();
    }
    if(mover||uncertain) {
      const r=selected?3.1:2.6;
      ctx.beginPath();ctx.moveTo(x,y-r);ctx.lineTo(x+r,y);ctx.lineTo(x,y+r);ctx.lineTo(x-r,y);ctx.closePath();
      if(uncertain) {ctx.lineWidth=1.2;ctx.stroke();}
      else ctx.fill();
    } else {
      ctx.fillStyle='#110e20';
      ctx.fillRect(x-2,y-2,4,4);
      ctx.fillStyle=colour;
      ctx.fillRect(x-1,y-1,2,2);
    }
    if(showIds || selected&&labelsForSelected) {
      const name=selected?trackingData.marks[track.id]?.name:null;
      const label=name?track.id+' · '+name:track.id;
      ctx.fillStyle='#100e21e8';
      ctx.fillRect(x+9,y-6,ctx.measureText(label).width+7,15);
      ctx.fillStyle=colour;
      ctx.fillText(label,x+12,y+5);
    }
    markers.push({x,y,id:track.id});
  }
  ctx.restore();
  return markers;
}
