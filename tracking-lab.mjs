import {describeTrack,invert,transform} from './tracking-core.mjs';

import {workspace,maxFrames,itemUrl,plainItem,disposeItem,addFiles,addItems,runTracking,
  cancelTracking,invalidateTracking,setObservationTime,subscribeTracking,selectSource,inspectTrackingPixel,
  compareTrackingPair,trackingForChanges,changeTrackingMap} from './tracking-session.mjs';
import {sourceColor,paintTracking} from './tracking-overlay.mjs';
import {mountObservation,archiveInvestigation} from './observation-panel.mjs';
import {tangentPoint} from './observation-context.mjs';
import {localChangeInput,mountChangeDashboard} from './change-dashboard.mjs';

const categories=['Stationary source','Moving-object candidate','Brightness-variable candidate','Ambiguous association','Insufficient evidence'];
const shorten=(text,length=28)=>text.length>length?text.slice(0,length-1)+'…':text;
const format=(n,places=2)=>Number.isFinite(n)?n.toFixed(places):'—';
const stamp=value=>value?value.slice(0,10)+' '+value.slice(11,19)+' UTC':'No observation time';
const downloads = {db:null};
function investigationDB() {
  if (!downloads.db) downloads.db=new Promise((resolve,reject)=>{
    const req=indexedDB.open('orbithunter-tracking',1);
    req.onupgradeneeded=()=>req.result.createObjectStore('investigations');
    req.onsuccess=()=>resolve(req.result);
    req.onerror=()=>reject(req.error);
  });
  return downloads.db;
}
async function investigation(mode,value) {
  const db=await investigationDB();
  return new Promise((resolve,reject)=>{
    const tx=db.transaction('investigations',mode==='save'?'readwrite':'readonly');
    const store=tx.objectStore('investigations');
    const request=mode==='save'?store.put(value,'latest'):store.get('latest');
    tx.oncomplete=()=>resolve(request.result);
    tx.onerror=()=>reject(tx.error);
    tx.onabort=()=>reject(tx.error);
  });
}

export function trackingLab(page, tools) {
  const {heading,btn,tool,esc,$,onClear,message,saveFile,data,go,pageState}=tools;
  const isActive=(()=>{const id=pageState.generation;return ()=>id===pageState.generation;})();
  let playback=null,paint=0;
  let activeIndex=Math.max(0,workspace.items.findIndex(item=>item.id===workspace.activeId)),cataloguePage=0,filter='',catalogueSort='id',query='';
  let pan,view={zoom:1,x:0,y:0},screen=null,hitPoints=[],comparisonId=null;
  const imageCache=new Map();
  page.innerHTML=heading('Object Tracking Lab','Choose images, find sources and follow them across observations.')+
    '<div class="tracking-workspace"><aside class="panel stack track-inputs"><h2>Images</h2>'+
    '<label id="lab-drop" class="track-drop" for="lab-files"><strong>Choose files or drop them here</strong><span>PNG, JPEG, WebP or FITS</span></label>'+
    '<input id="lab-files" type="file" multiple accept=".png,.jpg,.jpeg,.webp,.fits,.fit,.fts,.fits.gz,.fit.gz,.fts.gz,image/png,image/jpeg,image/webp">'+
    '<div class="actions"><a class="button secondary" href="#explore?pick=lab&auto=1">NASA archive</a>'+btn('Add Vesta','lab-vesta')+btn('Add practice field','lab-practice')+'</div>'+
    '<details><summary>Add a link</summary><form id="lab-url-form" class="stack"><label class="field">Direct HTTPS image link<input id="lab-url" type="url" required placeholder="https://…/image.fits"></label>'+
    '<button type="submit" class="button secondary">Add image</button><p class="fine">The source needs to allow browser downloads.</p></form></details>'+
    '<div class="lab-count" id="lab-count"></div><div id="lab-files-list" class="track-file-list"></div>'+
    '<div class="actions">'+btn('Sort by time','lab-sort')+btn('Open in Time Machine','lab-show-time')+'</div>'+
    '<details><summary>Detection settings</summary><label><input type="checkbox" id="lab-compact" checked> Point sources only</label><div class="stack"><label class="field">Detection sensitivity <span id="lab-sensitivity-value">5σ above local noise</span><input type="range" id="lab-sensitivity" min="2.5" max="10" step=".5" value="5"></label>'+
    '<label class="field">Search distance between visits <span>Reference-image pixels</span><input id="lab-travel" type="number" min="4" max="160" value="34" step="1"></label></div></details>'+
    '<div class="actions">'+btn('Find and track sources','lab-analyze','primary','search')+btn('Cancel','lab-cancel')+'</div>'+
    '<div id="lab-status" class="notice" role="status"></div>'+
    '<details><summary>Save an investigation</summary><div class="actions">'+btn('Save on this device','lab-save')+btn('Open saved investigation','lab-open')+'</div></details>'+
    '<a class="text-link" href="#discover?upload">Run SPHEREx D6 verification</a></aside>'+
    '<section class="panel viewer-card track-view" aria-label="Image and timeline"><div class="viewer-tools"><strong id="lab-current">No image selected</strong><span class="spacer"></span>'+
    tool('Zoom in','lab-zoom-in','plus')+tool('Zoom out','lab-zoom-out','minus')+tool('Reset view','lab-reset','reset')+
    '<label class="fine"><input type="checkbox" id="lab-align-view" checked> Align view</label><label class="fine"><input type="checkbox" id="lab-ids"> Source IDs</label><label class="fine"><input type="checkbox" id="lab-follow"> Follow selection</label></div>'+
    '<div class="viewer-tools"><label class="field">Compare with<select id="lab-compare"></select></label>'+
    '<label class="fine"><input id="lab-mask" type="checkbox"> Show quality mask</label>'+btn('Inspect centre','lab-inspect-center')+btn('Read explanation','lab-read-expl')+btn('Analyze Changes','lab-change','primary')+'</div>'+
    '<div class="scene track-scene" id="lab-scene" tabindex="0" aria-label="Sky image. Use arrow keys to pan or the source catalogue to select a source."><canvas id="lab-canvas" role="img" aria-label="Astronomical image with source overlays"></canvas><span class="scene-label" id="lab-caption">Choose an image to begin</span></div>'+
    '<div class="viewer-tools obs-quick"><span id="lab-pixel-brief" class="fine" role="status"></span></div>'+
    '<div class="timeline-controls">'+tool('Previous image','lab-prev','prev')+tool('Play timeline','lab-play','play')+tool('Next image','lab-next','next')+
    '<input type="range" id="lab-scrub" min="0" max="0" value="0" class="scrub" aria-label="Observation">'+
    '<label class="fine"><input type="checkbox" id="lab-multi"> Select multiple</label>'+btn('Save annotated image','lab-export-image')+'</div>'+
    '<div id="lab-timeline" class="timeline" aria-label="Observation timeline"></div></section>'+
    '<aside class="panel stack track-source"><h2>Selected sources</h2><div id="lab-source"><p class="fine">Choose a source marker or find an ID in the catalogue.</p></div></aside></div>'+
    '<details class="panel track-catalogue" id="lab-catalogue"><summary>Source catalogue <span id="lab-catalogue-count" class="fine"></span></summary>'+
    '<div class="track-catalogue-tools"><label class="field">Search ID or name<input id="lab-query" type="search" placeholder="SRC-001"></label>'+
    '<label class="field">Highlight<select id="lab-filter"><option value="">All sources</option>'+categories.map(value=>'<option>'+value+'</option>').join('')+'<option>Bookmarked</option></select></label>'+
    '<label class="field">Sort by<select id="lab-catalogue-sort"><option value="id">Source ID</option><option value="count">Observations</option><option value="brightness">Brightness</option><option value="displacement">Displacement</option><option value="quality">Matching quality</option></select></label></div>'+
    '<div id="lab-catalogue-rows"></div><div class="actions">'+btn('Previous page','lab-catalogue-prev')+btn('Next page','lab-catalogue-next')+
    btn('Export CSV','lab-export-csv')+btn('Export JSON','lab-export-json')+'</div></details><section id="lab-explanation" class="panel observation-studio"></section>'+
    '<section id="lab-change-dashboard" class="panel observation-studio"></section>';
  const status=$('lab-status');
  const canvas=$('lab-canvas'),ctx=canvas.getContext('2d'),scene=$('lab-scene');
  const changes=mountChangeDashboard($('lab-change-dashboard'),{
    prepare:async (context,progress,active)=>{
      if(!await trackingForChanges()||!active()) return null;
      return localChangeInput(workspace.items,workspace.frames,workspace.tracks);
    },draw,onSource:(result,entry)=>{
      const track=result.tracks.find(row=>row.id===entry.id);
      const index=entry.pair?.at(-1)??entry.indices?.at(-1)??track.hits.findIndex(Boolean);
      stop();
      if(index>=0) setActive(index);
      choose(entry.id,false);
      scene.scrollIntoView({block:'center'});
    },onImage:()=>scene.scrollIntoView({block:'center'}),
  });
  onClear(changes.reset);
  const explain=mountObservation($('lab-explanation'),{redraw:draw,inspectLocal:inspectTrackingPixel,compareLocal:compareTrackingPair,
    brief:text=>{$('lab-pixel-brief').textContent=text;}});
  onClear(explain.clear);
  const resize=new ResizeObserver(()=>draw());
  resize.observe(scene);
  onClear(()=>{
    stop();
    resize.disconnect();
    cancelAnimationFrame(paint);
  });
  const say=(value,warn=false)=>{if(isActive()) message(status,value,warn);};
  const current=()=>workspace.items[activeIndex];
  const frameFor=item=>workspace.frames.find(frame=>frame.id===item?.id);
  const activeFrame=()=>workspace.frames.findIndex(frame=>frame.id===current()?.id);
  const primary=()=>workspace.tracks.find(track=>track.id===workspace.primary);
  const metadata=track=>workspace.marks[track.id]||{};
  const name=track=>metadata(track).name||track.id;
  const enabled=track=>!filter || (filter==='Bookmarked'?metadata(track).bookmarked:track.summary.code===filter);
  function observation(item) {
    if(!item) return null;
    return {...item.archive,id:item.id,name:item.name,date:item.date,detector:item.preview?.detector||item.detector,
      preview:item.preview,grid:item.grid,region:item.region,original:item.original};
  }
  function updateExplanation() {
    const item=current(),comparisons=workspace.items.filter(entry=>entry.id!==item?.id);
    const compare=$('lab-compare');
    const options='<option value="">No comparison</option>'+comparisons.map(entry=>'<option value="'+esc(entry.id)+'">'+esc(entry.name)+'</option>').join('');
    if(compare.innerHTML!==options) compare.innerHTML=options;
    const ref=comparisons.find(entry=>entry.id===comparisonId)||(comparisonId!==''?comparisons[0]:null);
    compare.value=ref?.id||'';
    const index=activeFrame(),otherIndex=workspace.frames.findIndex(entry=>entry.id===ref?.id);
    const a=workspace.frames[otherIndex],b=workspace.frames[index];
    const sameGrid=item?.grid&&ref?.grid&&['ra','dec','size'].every(key=>item.grid[key]===ref.grid[key]);
    const alignment=sameGrid?{common:true}:a?.alignment.valid&&b?.alignment.valid?
      {left:{map:a.alignment.map,width:a.width,height:a.height},right:{map:b.alignment.map,width:b.width,height:b.height},
        method:b.alignment.method,error:b.alignment.matches>=4?b.alignment.error:null}:null;
    const frame=observation(item);
    $('lab-mask').disabled=!explain.available(frame);
    $('lab-inspect-center').disabled=!frame;
    changes.viewing({frame,left:observation(ref),local:changeTrackingMap});
    explain.update({frame,left:observation(ref),track:primary(),frames:workspace.frames,index,otherIndex,palette:frame?.preview?.fits?'gray':item?.archive?'infrared':'raster',alignment});
  }
  function syncButtons() {
    $('lab-analyze').disabled=workspace.running||workspace.items.length<3;
    $('lab-change').disabled=workspace.items.length<2;
    $('lab-show-time').disabled=workspace.running||!workspace.items.length;
    $('lab-cancel').hidden=!workspace.running;
    $('lab-save').disabled=workspace.running||!workspace.items.length;
    $('lab-open').disabled=workspace.running;
    $('lab-play').disabled=workspace.items.length<2;
    $('lab-prev').disabled=activeIndex<=0;
    $('lab-next').disabled=activeIndex>=workspace.items.length-1;
    $('lab-export-image').disabled=!itemUrl(current()||{});
    $('lab-export-csv').disabled=$('lab-export-json').disabled=!workspace.tracks.length;
    $('lab-scrub').max=Math.max(0,workspace.items.length-1);
    $('lab-scrub').value=activeIndex;
    $('lab-align-view').disabled=!frameFor(current())?.alignment?.valid;
  }
  function handleFiles(files) {addFiles(files);}
  function add(items) {addItems(items);}
  function renderFiles() {
    $('lab-count').textContent=workspace.items.length+' / '+maxFrames+' images';
    $('lab-files-list').innerHTML=workspace.items.map((item,index)=>{
      const url=itemUrl(item);
      const quality=frameFor(item)?.alignment;
      const indicator=item.error?'<span class="fine track-error">'+esc(item.error)+'</span>':
        quality?'<span class="fine">'+esc(quality.valid?quality.method+' · '+quality.matches+' nearby sources'+(quality.error&&quality.matches>=4?' · ~'+format(quality.error,1)+' px':''):'Alignment uncertain')+'</span>':'';
      return '<div class="track-file"><button type="button" data-show="'+index+'" class="track-file-target" title="'+esc(item.name)+'">'+
        (url?'<img src="'+esc(url)+'" alt="" loading="lazy" decoding="async">':'<span class="track-thumb">FITS</span>')+
        '<span><strong>'+esc(shorten(item.name,25))+'</strong>'+indicator+'</span></button>'+
        '<label class="field">Time in UTC<input type="datetime-local" step="1" data-date="'+index+'" value="'+esc(item.date?.slice(0,19)||'')+'"></label>'+
        '<div class="actions"><button type="button" class="button" data-shift="-1" data-index="'+index+'" '+(index===0?'disabled':'')+' aria-label="Move '+esc(item.name)+' earlier">Earlier</button>'+
        '<button type="button" class="button" data-shift="1" data-index="'+index+'" '+(index===workspace.items.length-1?'disabled':'')+' aria-label="Move '+esc(item.name)+' later">Later</button>'+
        '<button type="button" class="text-link track-remove" data-remove="'+index+'" aria-label="Remove '+esc(item.name)+'">Remove</button></div></div>';
    }).join('');
    syncButtons();
  }
  function renderTimeline() {
    $('lab-timeline').innerHTML=workspace.items.map((item,i)=>{
      const url=itemUrl(item);
      return '<button type="button" class="frame-button" data-step="'+i+'" aria-current="'+(i===activeIndex)+'">'+
        (url?'<img src="'+esc(url)+'" alt="" loading="lazy" decoding="async">':'<span class="track-thumb">Image '+(i+1)+'</span>')+
        esc(shorten(item.name,16))+'<br>'+esc(item.date?.slice(0,10)||'Image '+(i+1))+'</button>';
    }).join('');
  }
  function setActive(index) {
    const old=$('lab-timeline').querySelector('[aria-current=true]');
    if(old) old.setAttribute('aria-current','false');
    activeIndex=Math.max(0,Math.min(index,workspace.items.length-1));
    workspace.activeId=current()?.id||null;
    $('lab-timeline').querySelector('[data-step="'+activeIndex+'"]')?.setAttribute('aria-current','true');
    $('lab-current').textContent=current()?.name||'No image selected';
    $('lab-caption').textContent=current()?(current().error||stamp(current().date)):'Choose an image to begin';
    $('lab-source').querySelectorAll('[data-history]').forEach(node=>node.classList.toggle('lab-active',Number(node.dataset.history)===activeFrame()));
    syncButtons();updateExplanation();draw();
  }
  function reordered(activeId) {
    workspace.manualOrder=true;
    changes.reset();
    cancelTracking(false);
    invalidateTracking();
    activeIndex=Math.max(0,workspace.items.findIndex(item=>item.id===activeId));
    renderFiles();renderTimeline();renderDetails();renderCatalogue();setActive(activeIndex);
    if(workspace.items.some(item=>!item.preview&&!item.error)) runTracking('preview');
    else say('Order updated. Run the search to update source histories.');
  }
  onClear(subscribeTracking(event=>{
    if(!isActive()) return;
    if(event.kind==='dataset') changes.reset();
    if(event.kind==='status') {say(event.message,event.warning);syncButtons();return;}
    if(event.kind==='selection') {renderDetails();renderCatalogue();updateExplanation();draw();return;}
    if(event.kind==='image') {
      if(event.id===current()?.id) setActive(activeIndex);
      else updateExplanation();
      return;
    }
    if(event.kind==='complete'&&event.tracked) {cataloguePage=0;$('lab-catalogue').open=true;}
    const index=workspace.items.findIndex(item=>item.id===workspace.activeId);
    if(index>=0) activeIndex=index;
    renderFiles();renderTimeline();renderDetails();renderCatalogue();setActive(activeIndex);
  }));
  function bitmap(item) {
    const url=itemUrl(item);
    if(!url) return null;
    if(imageCache.has(url)) return imageCache.get(url);
    const img=new Image();
    img.decoding='async';
    img.onload=()=>{if(isActive()){draw();drawCutouts();}};
    img.onerror=()=>{if(isActive()&&item===current()) say('This image could not be displayed.',true);};
    img.src=url;
    imageCache.set(url,img);
    if(imageCache.size>maxFrames*2) imageCache.delete(imageCache.keys().next().value);
    return img;
  }
  function draw() {
    if(!paint) paint=requestAnimationFrame(paintCanvas);
  }
  function paintCanvas() {
    paint=0;
    if(!isActive()) return;
    const w=scene.clientWidth,h=scene.clientHeight,dpr=Math.min(1.75,devicePixelRatio||1);
    if(!w||!h) return;
    if(canvas.width!==Math.round(w*dpr)||canvas.height!==Math.round(h*dpr)) {canvas.width=Math.round(w*dpr);canvas.height=Math.round(h*dpr);}
    ctx.setTransform(dpr,0,0,dpr,0,0);
    ctx.fillStyle='#110f21';ctx.fillRect(0,0,w,h);
    const item=current(),img=item?bitmap(item):null;
    hitPoints=[];screen=null;
    if(!img?.complete || !img.naturalWidth) return;
    const index=activeFrame(),frame=workspace.frames[index];
    const reference=workspace.frames.find(item=>item.alignment.method==='Reference grid');
    const aligned=Boolean(frame?.alignment.valid&&reference&&$('lab-align-view').checked);
    const t=aligned?frame.alignment.map:null;
    const native=p=>({x:p.u,y:p.v});
    const imagePoint=p=>t?transform(t,native(p)):native(p);
    const width=aligned?reference.width:img.naturalWidth,height=aligned?reference.height:img.naturalHeight;
    const scale=Math.min(w/width,h/height)*view.zoom;
    const track=primary(),following=$('lab-follow').checked&&track?.hits[index];
    const center=following?imagePoint(following):{x:width/2,y:height/2};
    const x=w/2-center.x*scale+view.x;
    const y=h/2-center.y*scale+view.y;
    screen={x,y,scale,t,width:img.naturalWidth,height:img.naturalHeight};
    ctx.save();
    ctx.translate(x,y);
    ctx.scale(scale,scale);
    if(t) ctx.transform(t.a,t.b,-t.b,t.a,t.tx,t.ty);
    ctx.drawImage(img,0,0);
    const observationFrame=observation(item);
    const mask=$('lab-mask').checked?explain.overlay(observationFrame):null;
    for(const layer of [changes.overlay(observationFrame),mask]) if(layer) ctx.drawImage(layer,0,0,img.naturalWidth,img.naturalHeight);
    ctx.restore();
    if(index<0) return;
    const category={moving:'Moving-object candidate',brightness:'Possible brightness-variable source',ambiguous:'Ambiguous association'}[changes.mode()];
    hitPoints=paintTracking(ctx,{frameIndex:index,aligned,imagePoint,
      project:point=>[x+point.x*scale,y+point.y*scale],
      visible:track=>(category?changes.classification(track.id)===category:enabled(track))||workspace.selected.has(track.id),showIds:$('lab-ids').checked,
      showPaths:true,pathsFor:track=>workspace.selected.has(track.id),bounds:[0,0,w,h]});
  }
  function choose(id,multi=$('lab-multi').checked) {
    selectSource(id,multi);
  }
  function chart(tracks,key,label) {
    const entries=tracks.map(track=>({track,points:track.hits.filter(p=>p&&Number.isFinite(key(p,track)))}));
    const values=entries.flatMap(entry=>entry.points.map(p=>key(p,entry.track)));
    if(!values.length) return '<p class="fine">No measurements to plot.</p>';
    const lo=Math.min(...values),hi=Math.max(...values),range=hi-lo||1;
    const dates=workspace.frames.map(frame=>Date.parse(frame.date));
    const clock=dates.every((date,i)=>Number.isFinite(date)&&(i===0||date>dates[i-1]));
    const x=p=>30+260*(clock?(dates[p.frame]-dates[0])/(dates.at(-1)-dates[0]):p.frame/Math.max(1,workspace.frames.length-1));
    const y=(p,track)=>83-65*(key(p,track)-lo)/range;
    return '<div class="track-plot"><svg viewBox="0 0 310 103" role="img" aria-label="'+esc(label)+'">'+
      '<path d="M30 12v71h268" stroke="#c8bddc" fill="none"/>'+
      entries.map(({track,points})=>'<polyline fill="none" stroke="'+sourceColor(track.id)+'" stroke-width="1.8" points="'+points.map(p=>x(p)+','+y(p,track)).join(' ')+'"/>'+
        points.map(p=>'<circle cx="'+x(p)+'" cy="'+y(p,track)+'" r="3.5" fill="'+sourceColor(track.id)+'" tabindex="0" data-plot-frame="'+p.frame+'" aria-label="'+esc(name(track)+' · '+stamp(workspace.frames[p.frame].date)+' · '+format(key(p,track)))+'"><title>'+
          esc(name(track)+' · '+stamp(workspace.frames[p.frame].date)+' · '+format(key(p,track)))+'</title></circle>').join('')).join('')+
      '<text x="2" y="15" font-size="9" fill="#655579">'+format(hi,1)+'</text><text x="2" y="83" font-size="9" fill="#655579">'+format(lo,1)+'</text>'+
      '<text x="30" y="98" font-size="9" fill="#655579">'+(clock?'First observation':'First image')+'</text><text x="234" y="98" font-size="9" fill="#655579">Last image</text></svg></div>';
  }
  function relativeDistance(tracks) {
    if(tracks.length<2) return '';
    const items=tracks[0].hits.flatMap((p,i)=>{
      const q=tracks[1].hits[i];
      return p&&q?['Image '+(i+1)+': '+format(Math.hypot(q.u-p.u,q.v-p.v))+' px']: [];
    });
    return '<p class="fine"><strong>Distance · '+esc(name(tracks[0]))+' to '+esc(name(tracks[1]))+'</strong><br>'+esc(items.join(' · ')||'No shared detections.')+'</p>';
  }
  function renderDetails() {
    const host=$('lab-source'),track=primary();
    if(!track) {
      host.innerHTML='<p class="fine">'+(workspace.tracks.length?'Select a marker or a source ID in the catalogue.':'Choose three or more images and run the search.')+'</p>';
      return;
    }
    const summary=track.summary,notes=metadata(track);
    const selected=workspace.tracks.filter(track=>workspace.selected.has(track.id));
    const bandCount=new Set(track.hits.filter(Boolean).map(p=>workspace.frames[p.frame].detector).filter(Boolean)).size;
    host.innerHTML='<div class="stack"><div><span class="badge">'+esc(summary.code)+'</span><h3>'+esc(track.id)+'</h3></div>'+
      '<label class="field">Source name<input id="lab-rename" type="text" maxlength="64" value="'+esc(notes.name||'')+'" placeholder="'+esc(track.id)+'"></label>'+
      '<div class="actions"><button class="button secondary" id="lab-bookmark" type="button">'+(notes.bookmarked?'Remove bookmark':'Bookmark source')+'</button>'+btn('Clear selection','lab-clear-selection')+'</div>'+
      '<p class="fine">'+summary.count+' of '+workspace.frames.length+' observations · '+format(summary.displacement)+' px displacement'+
      (summary.skyDistance!==null?' · '+format(summary.skyDistance)+' arcsec':'')+
      (summary.code==='Moving-object candidate'&&summary.speed!==null?' · '+format(summary.skySpeed!==null?summary.skySpeed*3600:summary.speed*3600,3)+(summary.skySpeed!==null?' arcsec/hour':' px/hour'):'')+
      (summary.direction!==null?' · '+format(summary.direction,0)+'° clockwise from image up':'')+'<br>'+
      (summary.variation!==null?'Brightness range '+format(summary.variation*100,1)+'% · ':'')+
      'Matching error '+format(summary.matchError)+' px · alignment tolerance ~'+format(summary.uncertainty)+' px</p>'+
      (bandCount>1?'<p class="notice warn">These images use different detectors. Brightness differences can be spectral.</p>':'')+
      relativeDistance(selected)+
      '<details open><summary>Observation history</summary><div class="table-scroll"><table class="track-history"><thead><tr><th>Image</th><th>Position</th><th>Brightness</th><th>Association</th></tr></thead><tbody>'+
      workspace.frames.map((frame,index)=>{
        const p=track.hits[index];
        const options=track.alternatives[index]||[];
        const confidence=p?esc(p.association)+(p.matchError!=null?' · '+format(p.matchError,1)+' px':''):(options.length?'Ambiguous':'Missing');
        return '<tr data-history="'+index+'" class="'+(index===activeFrame()?'lab-active':'')+'"><td><button class="text-link" type="button" data-go-frame="'+index+'">'+(index+1)+'</button><br><small>'+esc(stamp(frame.date))+'</small></td>'+
          '<td>'+(p?format(p.nativeX,1)+', '+format(p.nativeY,1)+(p.sky?'<br><small>'+p.sky.map(value=>format(value,5)+'°').join(', ')+'</small>':''):'—')+'</td>'+
          '<td>'+(p?format(p.flux,4)+'<br><small>Size '+format(p.size*Math.sqrt(frame.factorX*frame.factorY),1)+' px · S/N '+format(p.quality,1)+' · Background '+format(p.background,4)+'</small>':'—')+'</td><td>'+confidence+'</td></tr>';
      }).join('')+'</tbody></table></div><p class="fine">Positions are shown as native image pixels, with ICRS coordinates where available. Brightness is background-subtracted aperture signal.</p></details>'+
      '<details><summary>Position and brightness plots</summary><p class="fine">Select several sources to compare them. Choose a plot point to jump to that image.</p><h3>Position over time</h3>'+
      chart(selected,(p,entry)=>{const origin=entry.hits.find(point=>point?.aligned);return p.aligned&&origin?Math.hypot(p.x-origin.x,p.y-origin.y):null;},'Distance from first position')+
      '<h3>Brightness over time</h3>'+chart(selected,p=>p.relativeFlux,'Relative brightness over time')+'</details>'+
      '<details><summary>Image cutouts</summary><div class="track-cutouts">'+track.hits.map((p,i)=>p?'<button type="button" class="frame-button" data-go-frame="'+i+'"><canvas width="88" height="60" data-cutout="'+i+'" aria-label="Source cutout in image '+(i+1)+'"></canvas>Image '+(i+1)+'</button>':'').join('')+'</div></details>'+
      '<details><summary>Correct an association</summary><form id="lab-correct" class="stack"><label class="field">Observation<select id="lab-correct-frame">'+workspace.frames.map((_,i)=>'<option value="'+i+'">Image '+(i+1)+'</option>').join('')+'</select></label>'+
      '<label class="field">Source in that image<select id="lab-correct-source"></select></label><button type="submit" class="button secondary">Apply correction</button></form></details></div>';
    $('lab-rename').onchange=event=>{workspace.marks[track.id]={...metadata(track),name:event.target.value.trim()};renderCatalogue();draw();};
    $('lab-bookmark').onclick=()=>{workspace.marks[track.id]={...metadata(track),bookmarked:!notes.bookmarked};renderDetails();renderCatalogue();draw();};
    $('lab-clear-selection').onclick=()=>{workspace.selected.clear();workspace.primary=null;renderDetails();renderCatalogue();updateExplanation();draw();};
    function choices() {
      const frame=Number($('lab-correct-frame').value);
      const options=track.alternatives[frame]||[];
      const list=workspace.tracks.filter(other=>other.id!==track.id&&other.hits[frame]).sort((a,b)=>Number(options.includes(b.hits[frame].sourceIndex))-Number(options.includes(a.hits[frame].sourceIndex)));
      $('lab-correct-source').innerHTML='<option value="">Mark as missing</option>'+list.map(other=>'<option value="'+other.id+'">'+esc(name(other)+(options.includes(other.hits[frame].sourceIndex)?' · possible match':''))+'</option>').join('');
    }
    $('lab-correct-frame').value=Math.max(0,activeFrame());choices();
    $('lab-correct-frame').onchange=choices;
    $('lab-correct').onsubmit=event=>{
      event.preventDefault();
      const index=Number($('lab-correct-frame').value),id=$('lab-correct-source').value;
      const other=workspace.tracks.find(value=>value.id===id);
      const previous=track.hits[index];
      if(other) {
        track.hits[index]={...other.hits[index],association:'Manually confirmed',matchError:null};
        other.hits[index]=previous?{...previous,association:'Manually reassigned',matchError:null}:null;
        other.summary=describeTrack(other,workspace.frames);
      } else if(previous) {
        track.hits[index]=null;
        const moved={id:'SRC-'+String(Math.max(0,...workspace.tracks.map(entry=>Number(entry.id.slice(4))))+1).padStart(3,'0'),
          hits:Array(workspace.frames.length).fill(null),ambiguous:false,alternatives:{}};
        moved.hits[index]={...previous,association:'Manually detached',matchError:null};
        moved.summary=describeTrack(moved,workspace.frames);
        workspace.tracks.push(moved);
      }
      delete track.alternatives[index];
      track.ambiguous=Object.keys(track.alternatives).some(key=>!track.hits[key]&&track.alternatives[key].length>1);
      track.summary=describeTrack(track,workspace.frames);
      workspace.tracks=workspace.tracks.filter(entry=>entry.hits.some(Boolean));
      if(!track.summary.count) {workspace.selected.delete(track.id);workspace.primary=[...workspace.selected].at(-1)||null;}
      renderDetails();renderCatalogue();updateExplanation();draw();say('Source association updated.');
    };
    drawCutouts();
  }
  function drawCutouts() {
    const track=primary();
    if(!track) return;
    $('lab-source').querySelectorAll('[data-cutout]').forEach(canvas=>{
      const i=Number(canvas.dataset.cutout),p=track.hits[i];
      const item=workspace.items.find(value=>value.id===workspace.frames[i]?.id);
      if(!p||!item) return;
      const img=bitmap(item),context=canvas.getContext('2d');
      if(!img?.complete||!img.naturalWidth) return;
      context.fillStyle='#151020';context.fillRect(0,0,canvas.width,canvas.height);
      context.drawImage(img,p.u-16,p.v-11,32,22,0,0,canvas.width,canvas.height);
      context.strokeStyle='#fbcf82';context.beginPath();context.arc(44,30,6,0,Math.PI*2);context.stroke();
    });
  }
  function catalogueTracks() {
    return workspace.tracks.filter(track=>enabled(track)&&(!query||(track.id+' '+name(track)).toLowerCase().includes(query))).sort((a,b)=>{
      if(catalogueSort==='id') return Number(a.id.slice(4))-Number(b.id.slice(4));
      if(catalogueSort==='quality') return (a.summary.matchError??Infinity)-(b.summary.matchError??Infinity);
      return (b.summary[catalogueSort]??-1)-(a.summary[catalogueSort]??-1);
    });
  }
  function renderCatalogue() {
    const tracks=catalogueTracks(),per=40;
    cataloguePage=Math.max(0,Math.min(cataloguePage,Math.ceil(tracks.length/per)-1));
    $('lab-catalogue-count').textContent='· '+tracks.length+' of '+workspace.tracks.length;
    $('lab-catalogue-rows').innerHTML=tracks.length?'<div class="table-scroll"><table><thead><tr><th>Source ID</th><th>Name</th><th>Images</th><th>Brightness</th><th>Displacement</th><th>Match error</th><th>Classification</th></tr></thead><tbody>'+
      tracks.slice(cataloguePage*per,(cataloguePage+1)*per).map(track=>{
        const s=track.summary;
        return '<tr class="'+(workspace.selected.has(track.id)?'lab-active':'')+'"><td><button type="button" class="text-link" data-id="'+track.id+'" aria-pressed="'+workspace.selected.has(track.id)+'">'+
          '<span class="source-swatch" style="background:'+sourceColor(track.id)+'" aria-hidden="true"></span>'+track.id+
          '</button></td><td>'+esc(metadata(track).name||'—')+(metadata(track).bookmarked?' ★':'')+'</td><td>'+s.count+'</td><td>'+format(s.brightness,4)+'</td><td>'+format(s.displacement)+' px</td><td>'+
          format(s.matchError)+' px</td><td>'+esc(s.code)+'</td></tr>';
      }).join('')+'</tbody></table></div>':'<p class="fine">No sources match these filters.</p>';
    $('lab-catalogue-prev').disabled=cataloguePage===0;
    $('lab-catalogue-next').disabled=(cataloguePage+1)*per>=tracks.length;
    syncButtons();
  }
  function stop() {
    clearInterval(playback);playback=null;
    if(isActive()) $('lab-play').setAttribute('aria-label','Play timeline');
  }
  function playbackToggle() {
    if(playback) {stop();return;}
    if(workspace.items.length<2) return;
    $('lab-play').setAttribute('aria-label','Pause timeline');
    playback=setInterval(()=>setActive((activeIndex+1)%workspace.items.length),850);
  }
  const zoom=factor=>{view.zoom=Math.max(.5,Math.min(10,view.zoom*factor));draw();};
  $('lab-zoom-in').onclick=()=>zoom(1.25);$('lab-zoom-out').onclick=()=>zoom(.8);
  $('lab-reset').onclick=()=>{view={zoom:1,x:0,y:0};draw();};
  $('lab-files').onchange=event=>{handleFiles([...event.target.files]);event.target.value='';};
  const drop=$('lab-drop');
  drop.ondragover=event=>{event.preventDefault();drop.classList.add('dragging');};
  drop.ondragleave=()=>drop.classList.remove('dragging');
  drop.ondrop=event=>{event.preventDefault();drop.classList.remove('dragging');handleFiles([...event.dataTransfer.files]);};
  $('lab-url-form').onsubmit=event=>{
    event.preventDefault();
    try {
      const url=new URL($('lab-url').value.trim());
      if(url.protocol!=='https:') throw new Error('Use an HTTPS image link.');
      add([{name:decodeURIComponent(url.pathname.split('/').at(-1)||url.host),url:url.href,date:null}]);
      $('lab-url').value='';
    } catch(error) {say(error.message,true);}
  };
  const addSample=key=>data(key).then(series=>{
    if(!isActive()) return;
    const center=[series.ra,series.dec];
    add(series.frames.map((frame,i)=>({name:series.title+' · '+(i+1),url:frame.image,date:frame.date,detector:frame.detector,
      region:key,original:frame.source,archive:{...frame,investigation:key!=='practice'?archiveInvestigation(frame,center,series.size,240):null},
      grid:series.wcs&&key!=='practice'?{ra:series.ra,dec:series.dec,size:series.size}:null})));
  }).catch(error=>say(error.message,true));
  $('lab-vesta').onclick=()=>addSample('vesta');
  $('lab-practice').onclick=()=>addSample('practice');
  $('lab-compact').checked=workspace.pointOnly;
  $('lab-compact').onchange=e=>{workspace.pointOnly=e.target.checked;invalidateTracking();};
  $('lab-sensitivity').value=workspace.sensitivity;
  $('lab-travel').value=workspace.maxTravel;
  $('lab-sensitivity-value').textContent=workspace.sensitivity+'σ above local noise';
  $('lab-sensitivity').oninput=event=>{
    workspace.sensitivity=Number(event.target.value);
    $('lab-sensitivity-value').textContent=event.target.value+'σ above local noise';
  };
  $('lab-travel').onchange=event=>{if(event.target.validity.valid) workspace.maxTravel=Number(event.target.value);};
  $('lab-analyze').onclick=()=>runTracking('analyze');
  $('lab-cancel').onclick=()=>cancelTracking();
  $('lab-sort').onclick=()=>{
    const id=current()?.id;
    workspace.items.sort((a,b)=>(a.date||'9999').localeCompare(b.date||'9999'));
    reordered(id);
  };
  $('lab-files-list').onclick=event=>{
    const hit=event.target.closest('button');
    if(!hit) return;
    if(hit.dataset.show!=null) {stop();setActive(Number(hit.dataset.show));return;}
    const id=current()?.id;
    if(hit.dataset.shift) {
      const i=Number(hit.dataset.index),j=i+Number(hit.dataset.shift);
      [workspace.items[i],workspace.items[j]]=[workspace.items[j],workspace.items[i]];
    } else if(hit.dataset.remove!=null) {
      const [item]=workspace.items.splice(Number(hit.dataset.remove),1);
      disposeItem(item);
    } else return;
    reordered(id);
  };
  $('lab-files-list').onchange=event=>{
    const index=Number(event.target.dataset.date);
    if(!Number.isInteger(index)) return;
    setObservationTime(workspace.items[index]?.id,event.target.value);
  };
  $('lab-play').onclick=playbackToggle;
  $('lab-prev').onclick=()=>{stop();setActive(activeIndex-1);};
  $('lab-next').onclick=()=>{stop();setActive(activeIndex+1);};
  $('lab-scrub').oninput=event=>{stop();setActive(Number(event.target.value));};
  $('lab-ids').onchange=$('lab-follow').onchange=$('lab-align-view').onchange=$('lab-mask').onchange=draw;
  $('lab-compare').onchange=event=>{comparisonId=event.target.value;updateExplanation();};
  $('lab-inspect-center').onclick=()=>explain.center(observation(current()));
  $('lab-read-expl').onclick=()=>$('lab-explanation').scrollIntoView({block:'start'});
  $('lab-change').onclick=()=>{
    const item=current();
    stop();changes.analyze({known:item?.region,center:item?.preview?.center||item?.grid&&[item.grid.ra,item.grid.dec]});
  };
  $('lab-timeline').onclick=event=>{const button=event.target.closest('[data-step]');if(button){stop();setActive(Number(button.dataset.step));}};
  $('lab-catalogue-rows').onclick=event=>{const button=event.target.closest('[data-id]');if(button) choose(button.dataset.id,event.shiftKey||$('lab-multi').checked);};
  $('lab-query').oninput=event=>{query=event.target.value.trim().toLowerCase();cataloguePage=0;renderCatalogue();};
  $('lab-filter').onchange=event=>{filter=event.target.value;cataloguePage=0;renderCatalogue();draw();};
  $('lab-catalogue-sort').onchange=event=>{catalogueSort=event.target.value;cataloguePage=0;renderCatalogue();};
  $('lab-catalogue-prev').onclick=()=>{cataloguePage--;renderCatalogue();};
  $('lab-catalogue-next').onclick=()=>{cataloguePage++;renderCatalogue();};
  function goHistory(index) {
    const id=workspace.frames[index]?.id;
    const position=workspace.items.findIndex(item=>item.id===id);
    if(position>=0) {stop();setActive(position);}
  }
  $('lab-source').onclick=event=>{
    const target=event.target.closest('[data-go-frame],[data-plot-frame]');
    if(target) goHistory(Number(target.dataset.goFrame??target.dataset.plotFrame));
  };
  $('lab-source').onkeydown=event=>{
    const target=event.target.closest('[data-plot-frame]');
    if(target && ['Enter',' '].includes(event.key)) {event.preventDefault();goHistory(Number(target.dataset.plotFrame));}
  };
  $('lab-export-json').onclick=()=>saveFile('orbithunter-sources.json',JSON.stringify({
    images:workspace.frames.map(({sources,...frame})=>({...frame,name:workspace.items.find(item=>item.id===frame.id)?.name})),
    sources:workspace.tracks.map(track=>({...track,...metadata(track)}))
  },null,2),'application/json');
  const csv=value=>'"'+String(value??'').replace(/^([=+\-@\t\r])/,"'$1").replaceAll('"','""')+'"';
  $('lab-export-csv').onclick=()=>saveFile('orbithunter-sources.csv',
    ['source_id,custom_name,class,observation,utc,x_pixel,y_pixel,ra_deg,dec_deg,signal,background,size_pixel,detection_snr,match_error,association',
      ...workspace.tracks.flatMap(track=>track.hits.map((p,i)=>[
        track.id,metadata(track).name,track.summary.code,i+1,workspace.frames[i].date,p?.nativeX,p?.nativeY,p?.sky?.[0],p?.sky?.[1],
        p?.flux,p?.background,p?.size,p?.quality,p?.matchError,p?.association||'Missing'
      ].map(csv).join(',')))].join('\n'),'text/csv');
  $('lab-export-image').onclick=()=>{
    if(!screen) return;
    canvas.toBlob(blob=>{if(blob) saveFile('orbithunter-annotated-image.png',blob,'image/png');},'image/png');
  };
  $('lab-save').onclick=async ()=>{
    try {
      await investigation('save',{items:workspace.items.map(plainItem),frames:workspace.frames,tracks:workspace.tracks,marks:workspace.marks,
        selected:[...workspace.selected],primary:workspace.primary,manualOrder:workspace.manualOrder,sensitivity:workspace.sensitivity,maxTravel:workspace.maxTravel});
      say('Investigation saved on this device.');
    } catch {say('This browser could not save the investigation. Export the catalogue to keep the measurements.',true);}
  };
  $('lab-open').onclick=async ()=>{
    try {
      const saved=await investigation('open');
      if(!isActive()) return;
      if(!saved) {say('No saved investigation on this device yet.');return;}
      cancelTracking(false);
      workspace.items.forEach(disposeItem);
      imageCache.clear();
      Object.assign(workspace,saved,{selected:new Set(saved.selected),previous:null});
      $('lab-sensitivity').value=workspace.sensitivity;
      $('lab-travel').value=workspace.maxTravel;
      $('lab-sensitivity-value').textContent=workspace.sensitivity+'σ above local noise';
      activeIndex=0;
      workspace.activeId=workspace.items[0]?.id||null;
      renderFiles();renderTimeline();renderDetails();renderCatalogue();setActive(0);
      $('lab-catalogue').open=Boolean(workspace.tracks.length);
      say('Saved investigation opened.');
    } catch {say('The saved investigation could not be opened.',true);}
  };
  $('lab-show-time').onclick=()=>go('time?local');
  scene.onwheel=event=>{event.preventDefault();zoom(event.deltaY<0?1.15:.87);};
  scene.onpointerdown=event=>{
    pan={x:event.clientX,y:event.clientY,left:view.x,top:view.y};
    scene.setPointerCapture(event.pointerId);
  };
  scene.onpointermove=event=>{
    if(!pan) return;
    const x=event.clientX-pan.x,y=event.clientY-pan.y;
    if(Math.hypot(x,y)>4) {view.x=pan.left+x;view.y=pan.top+y;draw();}
  };
  scene.onpointerup=event=>{
    if(!pan) return;
    if(Math.hypot(event.clientX-pan.x,event.clientY-pan.y)<=4) {
      const box=scene.getBoundingClientRect(),x=event.clientX-box.left,y=event.clientY-box.top;
      const hit=hitPoints.map(p=>({...p,d:Math.hypot(p.x-x,p.y-y)})).filter(p=>p.d<=11).sort((a,b)=>a.d-b.d)[0];
      if(hit) choose(hit.id,event.shiftKey||$('lab-multi').checked);
      if(screen&&current()) {
        const point={x:(x-screen.x)/screen.scale,y:(y-screen.y)/screen.scale};
        const native=screen.t?invert(screen.t,point):point;
        const u=native.x/screen.width,v=native.y/screen.height,grid=current().grid;
        const frame=observation(current());
        explain.inspect(frame,u,v,grid?tangentPoint([grid.ra,grid.dec],grid.size,u,v):null,changes.residual(frame,u,v));
      }
    }
    pan=null;
  };
  scene.onpointercancel=()=>{pan=null;};
  scene.onkeydown=event=>{
    const actions={ArrowLeft:()=>{view.x+=30;},ArrowRight:()=>{view.x-=30;},ArrowUp:()=>{view.y+=30;},ArrowDown:()=>{view.y-=30;},'+':()=>zoom(1.2),'-':()=>zoom(.83)};
    if(actions[event.key]) {event.preventDefault();actions[event.key]();draw();}
  };
  if(pageState.labSeed?.length) {
    const seeds=pageState.labSeed;
    pageState.labSeed=null;
    add(seeds);
  } else {
    renderFiles();renderTimeline();renderDetails();renderCatalogue();setActive(0);
    $('lab-catalogue').open=Boolean(workspace.tracks.length);
    if(workspace.items.some(item=>!item.preview&&!item.error)) runTracking('preview');
  }
}
