import {transform} from './tracking-core.mjs';
import {workspace} from './tracking-session.mjs';
import {observationLabel,sourceColor,measuredDisplacement,paintTracking} from './tracking-overlay.mjs';

export const frameIndexFor=id=>workspace.frames.findIndex(frame=>frame.id===id);
const primary=()=>workspace.tracks.find(track=>track.id===workspace.primary);

export function timeTrackingControls() {
  return '<div class="viewer-tools time-track-controls" aria-label="Tracking overlays"><label class="field">Sources<select id="time-track-filter">'+
    '<option value="all">All sources</option><option value="moving">Moving objects only</option><option value="stationary">Stationary sources only</option>'+
    '<option value="selected">Selected sources</option><option value="ambiguous">Ambiguous associations</option></select></label>'+
    '<label class="fine"><input id="time-track-paths" type="checkbox" checked> Show trajectories</label>'+
    '<label class="fine"><input id="time-track-ids" type="checkbox"> Show source IDs</label>'+
    '<label class="fine"><input id="time-track-follow" type="checkbox"> Follow selected object</label></div>';
}
export function timeCatalogue() {
  return '<aside class="panel stack time-track-catalogue" aria-label="Source catalogue"><h2>Source catalogue</h2>'+
    '<label class="field">Search ID or name<input type="search" id="time-track-search" placeholder="SRC-001"></label>'+
    '<div id="time-track-catalogue"></div><div id="time-track-details"></div></aside>';
}
export function visibleFor(filter,track) {
  if(filter==='selected') return workspace.selected.has(track.id);
  if(filter==='moving') return track.summary.code==='Moving-object candidate';
  if(filter==='stationary') return ['Stationary source','Brightness-variable candidate'].includes(track.summary.code);
  if(filter==='ambiguous') return track.summary.code==='Ambiguous association';
  return true;
}
const chip=id=>'<span class="source-swatch" style="background:'+sourceColor(id)+'" aria-hidden="true"></span>';
const number=(value,places=2)=>Number.isFinite(value)?value.toFixed(places):'—';

export function renderTimeCatalogue($,esc) {
  const matching=$('time-track-search').value.trim().toLowerCase();
  const tracks=workspace.tracks.filter(track=>visibleFor($('time-track-filter').value,track)&&
    (!matching||(track.id+' '+(workspace.marks[track.id]?.name||'')).toLowerCase().includes(matching)));
  const catalogue=$('time-track-catalogue');
  const scroll=catalogue.querySelector('.time-source-list')?.scrollTop||0;
  catalogue.innerHTML=tracks.length?
    '<p class="fine">'+tracks.length+' of '+workspace.tracks.length+' sources</p><div class="time-source-list">'+tracks.map(track=>
      '<button type="button" class="time-source-row" data-time-source="'+track.id+'" aria-pressed="'+workspace.selected.has(track.id)+'">'+
      chip(track.id)+'<span><strong>'+track.id+'</strong>'+(workspace.marks[track.id]?.name?' · '+esc(workspace.marks[track.id].name):'')+
      '<small>'+esc(track.summary.code)+' · '+track.summary.count+' visits</small></span></button>').join('')+'</div>':
    '<p class="fine">'+(workspace.tracks.length?'No sources match these filters.':'Analyze three or more images to build a source catalogue.')+'</p>';
  if(scroll&&tracks.length) catalogue.querySelector('.time-source-list').scrollTop=scroll;
}

function hitDetails(track,index,hit) {
  if(hit?.association==='Ambiguous' || (index>=0&&!hit&&track.alternatives?.[index]?.length)) return 'Ambiguous match';
  if(!hit) return index<0?'Image was not analyzed':'Missing';
  if(!hit.aligned) return 'Unaligned measurement';
  return hit.association||'Measured';
}

export function renderTimeDetails($,esc,sequence,current,reference,side) {
  const track=primary(),host=$('time-track-details');
  if(!track || !sequence.frames.length) {
    host.innerHTML=workspace.tracks.length?'<p class="fine">Select a source to see its measurements.</p>':'';
    return;
  }
  const index=frameIndexFor(sequence.frames[current].id),ref=frameIndexFor(sequence.frames[reference].id);
  const active=track.hits[index],summary=track.summary;
  const distance=side?measuredDisplacement(track,ref,index):null;
  const comparableSpeed=summary.code==='Moving-object candidate'?(summary.skySpeed??summary.speed):null;
  const ambiguous=summary.code==='Ambiguous association';
  host.innerHTML='<hr><h3>'+chip(track.id)+track.id+'</h3><p class="fine">'+esc(workspace.marks[track.id]?.name||summary.code)+'</p>'+
    '<p class="fine"><strong>Image '+(current+1)+'</strong> · '+esc(hitDetails(track,index,active))+
    (active?' · '+number(active.nativeX,1)+', '+number(active.nativeY,1)+' px':'')+'</p>'+
    (ambiguous?'<p class="notice warn">The association is uncertain. This source has no confirmed trajectory.</p>':'')+
    (side?'<p class="fine"><strong>Between images '+(reference+1)+' and '+(current+1)+'</strong><br>'+
      (distance?number(distance.pixels)+' reference px'+(distance.arcsec!==null?' · '+number(distance.arcsec)+' arcsec':''):
        'Displacement unavailable for these measurements.')+'</p>':
      !ambiguous&&summary.displacement!==null?'<p class="fine">Measured displacement · '+number(summary.displacement)+' reference px'+
      (summary.skyDistance!==null?' · '+number(summary.skyDistance)+' arcsec':'')+'</p>':'')+
    '<p class="fine">Velocity · '+(!ambiguous&&summary.code==='Moving-object candidate'&&(!side||distance?.pixels>summary.uncertainty*2)&&Number.isFinite(side?distance?.perHour:comparableSpeed)?
      number(side?distance.perHour:comparableSpeed*3600,3)+((side?distance.arcsec:summary.skySpeed)!==null?' arcsec/hour':' px/hour'):'Unavailable')+'</p>'+
    '<details id="time-track-history"><summary>Observation history</summary><ul class="time-history">'+
    sequence.frames.map((frame,i)=>{
      const j=frameIndexFor(frame.id),hit=track.hits[j];
      return '<li><button type="button" class="text-link" data-time-visit="'+i+'">'+esc(observationLabel(frame,i))+
        '</button><small>'+esc(hitDetails(track,j,hit))+(hit?' · '+number(hit.nativeX,1)+', '+number(hit.nativeY,1)+' px':'')+
        (hit?.sky?' · RA '+number(hit.sky[0],5)+'°, Dec '+number(hit.sky[1],5)+'°':'')+
        (hit?.flux!=null?' · brightness '+number(hit.flux,4):'')+'</small></li>';
    }).join('')+'</ul></details>';
}

export function imageLayout(frame,reference,options) {
  const {imageWidth,imageHeight,panelWidth,height,offset,zoom,panX,panY,followHit}=options;
  const aligned=Boolean(frame?.alignment.valid&&reference);
  const map=aligned?frame.alignment.map:null;
  const imagePoint=hit=>map?transform(map,{x:hit.u,y:hit.v}):{x:hit.u,y:hit.v};
  const width=aligned?reference.width:imageWidth,heightInGrid=aligned?reference.height:imageHeight;
  const scale=Math.min(panelWidth/width,height/heightInGrid)*zoom;
  const aim=followHit?imagePoint(followHit):{x:width/2,y:heightInGrid/2};
  const x=offset+panelWidth/2-aim.x*scale+(followHit?0:panX);
  const y=height/2-aim.y*scale+(followHit?0:panY);
  return {aligned,map,imagePoint,scale,x,y,project:p=>[x+p.x*scale,y+p.y*scale]};
}

export function paintTimeImage(ctx,img,frameId,options) {
  const index=frameIndexFor(frameId),frame=workspace.frames[index];
  const reference=workspace.frames.find(value=>value.alignment.method==='Reference grid');
  const measured=primary()?.hits[index];
  const following=options.follow && measured && measured.association!=='Ambiguous' && primary()?.summary.code!=='Ambiguous association'?measured:null;
  const view=imageLayout(frame,reference,{...options,imageWidth:img.naturalWidth,imageHeight:img.naturalHeight,followHit:following});
  ctx.save();
  ctx.translate(view.x,view.y);
  ctx.scale(view.scale,view.scale);
  if(view.map) ctx.transform(view.map.a,view.map.b,-view.map.b,view.map.a,view.map.tx,view.map.ty);
  ctx.drawImage(img,0,0);
  ctx.filter='none';
  for(const layer of [options.residual,options.mask]) {
    if(layer) ctx.drawImage(layer,0,0,img.naturalWidth,img.naturalHeight);
  }
  ctx.restore();
  ctx.filter='none';
  const markers=paintTracking(ctx,{frameIndex:index,aligned:view.aligned,imagePoint:view.imagePoint,project:view.project,
    visible:track=>visibleFor(options.filter,track)&&(options.filterChange(track)||workspace.selected.has(track.id)),
    showIds:options.ids,labelsForSelected:true,showPaths:options.paths,
    pathsFor:track=>options.trajectory||workspace.selected.has(track.id),
    bounds:[options.offset,0,options.offset+options.panelWidth,options.height]});
  return {view,markers};
}
