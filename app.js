import {workspace,localSequence,addFiles,addItems,invalidateTracking,runTracking,cancelTracking,subscribeTracking,
  setObservationTime,selectSource,inspectTrackingPixel,compareTrackingPair,trackingForChanges,changeTrackingMap} from './assets/tracking-session.mjs';
import {mountObservation,archiveInvestigation} from './assets/observation-panel.mjs';
import {displayLayer,exportGif} from './assets/movie-tools.mjs';
import {openLibrary} from './assets/asteroid-library.mjs';
import {invert} from './assets/tracking-core.mjs';
import {tangentPoint as fieldPoint} from './assets/observation-context.mjs';
import {observationLabel,paintTracking} from './assets/tracking-overlay.mjs';
import {analyzeArchiveChanges,localChangeInput,mountChangeDashboard} from './assets/change-dashboard.mjs';
import {timeTrackingControls,timeCatalogue,renderTimeCatalogue,renderTimeDetails,paintTimeImage} from './assets/tracking-time.mjs';

const icons = {
  logo:'<circle cx="12" cy="12" r="3.9"/><ellipse cx="12" cy="12" rx="10" ry="3.3" transform="rotate(-36 12 12)"/><circle cx="19.3" cy="6.5" r="1.7" fill="currentColor" stroke="none"/>',
  sparkles:'<path d="M9 2.5 10.7 7.3 15.5 9l-4.8 1.7L9 15.5l-1.7-4.8L2.5 9l4.8-1.7L9 2.5Zm9 10 1.05 2.95L22 16.5l-2.95 1.05L18 20.5l-1.05-2.95L14 16.5l2.95-1.05L18 12.5Z"/>',
  compass:'<circle cx="12" cy="12" r="9"/><path d="m15.5 8.5-2 5-5 2 2-5 5-2Z"/>',
  play:'<path d="m8 5 12 7-12 7z"/>', pause:'<path d="M9 5v14M15 5v14"/>',
  prev:'<path d="M5 5v14m13-14L8 12l10 7z"/>', next:'<path d="M19 5v14M6 5l10 7-10 7z"/>',
  stars:'<path d="m11 3 1.8 5.2L18 10l-5.2 1.8L11 17l-1.8-5.2L4 10l5.2-1.8L11 3Zm7 13v6m-3-3h6"/>',
  orbit:'<circle cx="12" cy="12" r="5"/><ellipse cx="12" cy="12" rx="10" ry="4" transform="rotate(-34 12 12)"/>',
  telescope:'<path d="m2 12 4 5 13-9-3-5-14 9Zm13-8 4 6m-6 3 4 8M10 15l-4 6"/>',
  scan:'<path d="M4 8V4h4m8 0h4v4m0 8v4h-4m-8 0H4v-4M9 12h6m-3-3v6"/>',
  info:'<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-8h.01"/>',
  help:'<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 4m0 3h.01"/>',
  menu:'<path d="M4 6h16M4 12h16M4 18h16"/>',
  grid:'<path d="M4 4h16v16H4zM4 9h16M4 15h16M9 4v16m6-16v16"/>',
  plus:'<path d="M5 12h14m-7-7v14"/>', minus:'<path d="M5 12h14"/>',
  reset:'<path d="M4 12a8 8 0 1 1 2 5m-2-5V5m0 7h7"/>',
  download:'<path d="M12 3v12m-5-5 5 5 5-5M4 17v3h16v-3"/>',
  search:'<circle cx="10.8" cy="10.8" r="6.3"/><path d="m16 16 4.5 4.5"/>',
  pin:'<path d="M19 10c0 5-7 10-7 10S5 15 5 10a7 7 0 0 1 14 0Z"/><circle cx="12" cy="10" r="2"/>',
};
const svg = key => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round">'+icons[key]+'</svg>';
const fillIcons = (root = document) => root.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = svg(el.dataset.icon); });
const $ = (id) => document.getElementById(id);
const esc = (value = '') => String(value).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const display = (value, n = 2) => typeof value === 'number' && Number.isFinite(value) ? value.toFixed(n) : 'Unavailable';
const heading = (title, desc) => '<div class="page-heading"><h1>'+title+'</h1><p>'+desc+'</p></div>';
const btn = (label, id, style = '', icon = '') => '<button type="button" class="button '+style+'" id="'+id+'">'+(icon ? svg(icon) : '')+label+'</button>';
const tool = (label, id, icon) => '<button type="button" class="icon-button" title="'+label+'" aria-label="'+label+'" id="'+id+'">'+svg(icon)+'</button>';
const asset = (name) => '/assets/'+name+'.json';
const labels = (rows) => '<dl class="label-list">'+rows.map(([key,val]) => '<div><dt>'+esc(key)+'</dt><dd>'+esc(val)+'</dd></div>').join('')+'</dl>';
const explanations = {
  vesta:'A known asteroid seen on 4 and 5 August 2025. Brackets mark known reference positions. The D3 core is flagged for overflow and bloom at all three positions. The reference path shows where to look; these core pixels cannot verify motion.',
  orion:'Saved snapshots of the Orion Nebula on a shared sky grid. The detector band is the same, but the local wavelengths may vary.',
  practice:'These software test images contain planted moving sources and stationary stars. Try blinking between visits.',
  comet:'Follow NASA’s predicted comet position through three QR2 D3 exposures. This visual sequence has no D6 verification.',
};
const cache = new Map();
async function json(url, options = {}) {
  const response = await fetch(url, { ...options, signal: options.signal || AbortSignal.timeout(35000) });
  let payload;
  try { payload = await response.json(); } catch { throw new Error('This service is unavailable right now.'); }
  if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Check the inputs and try again.');
  return payload;
}
function data(name) {
  if (!cache.has(name)) cache.set(name, json(asset(name)).catch(error => { cache.delete(name); throw error; }));
  return cache.get(name);
}
function saveFile(name, content, type) {
  const url = typeof content === 'string' && content.startsWith('data:') ? content : URL.createObjectURL(new Blob([content],{type}));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => { if (url.startsWith('blob:')) URL.revokeObjectURL(url); }, 1000);
}
const shortDateFormat=new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
const dateShort=value=>value&&Number.isFinite(Date.parse(value))?shortDateFormat.format(new Date(value)):'No date';
const dateTime=value=>value&&Number.isFinite(Date.parse(value))?dateShort(value)+' · '+value.slice(11,19)+' UTC':'No observation time';
const pageState = {clear:[], generation:0, liveSequence:null, labSeed:null, verifySeed:null, archiveShelf:null, discovery:null, mapFocus:null};
function onClear(fn) { pageState.clear.push(fn); }
function go(route) {
  if (location.hash === '#'+route) render();
  else location.hash = route;
}
function message(el, value, warning = false) {
  el.textContent = value;
  el.classList.toggle('warn', warning);
}
function routeInfo() {
  const [page, query = ''] = location.hash.slice(1).split('?');
  if(page==='time'||page==='solar') return ['movie',query];
  return [['home','explore','movie','discover','lab','about'].includes(page) ? page : 'home', query];
}
function render() {
  const [key, query] = routeInfo();
  for (const dispose of pageState.clear.splice(0)) dispose();
  pageState.generation++;
  const viewKey=key==='movie'?'time':key;
  document.querySelectorAll('.page').forEach(el => { el.hidden = el.id !== viewKey+'-view'; });
  document.querySelectorAll('nav a,.header-help').forEach(el => {
    if (el.getAttribute('href') === '#'+key) el.setAttribute('aria-current','page');
    else el.removeAttribute('aria-current');
  });
  $('nav').classList.remove('open');
  $('menu').setAttribute('aria-expanded','false');
  const page = $(viewKey+'-view');
  if (key !== 'home') {
    const functions = {explore, time, movie:(page,query)=>time(page,query==='library'?'local':query||'vesta',true), discover, lab, research, about};
    functions[key](page, query);
  }
  window.scrollTo(0,0);
}
function lab(page) {
  const generation=pageState.generation;
  page.innerHTML=heading('Object Tracking Lab','Loading the image workspace…');
  import('/assets/tracking-lab.mjs').then(({trackingLab})=>{
    if (generation===pageState.generation) trackingLab(page,{heading,btn,tool,esc,$,onClear,message,saveFile,data,go,pageState});
  }).catch(error=>{
    if(generation===pageState.generation) page.innerHTML=heading('Object Tracking Lab','The workspace could not load. Refresh the page to try again.');
    console.error(error);
  });
}
function makeArchiveFrame(row, center, anchor, size=.18) {
  const path=(view,stretch='asinh')=>'/api/frame?'+new URLSearchParams({
    product:row.product,ra:center[0],dec:center[1],size,view,stretch,...(view==='image'&&anchor?{anchor}:{})
  });
  return {...row,name:'D'+row.detector+' · '+dateTime(row.date),image:path('image'),linear:path('image','linear'),
    mask:path('mask'),fits:path('fits'),quality:path('metadata'),investigation:path('investigation')};
}
const fields = {
  Orion:[83.822,-5.391], Vesta:[223.024527,-11.992267], 'Vela Molecular Ridge':[134.9,-43.75],
  Andromeda:[10.6847083,41.26875], 'North ecliptic pole':[270,66.5607], "Barnard's Star":[269.4521,4.6934], 'RW Aurigae':[76.9569,30.4043], 'WISE 0855':[133.7951291667,-7.2451472222],
};
function createSkyMap(box, initial, setCoords) {
  box.innerHTML='<img alt="DSS2 contextual sky map"><canvas aria-hidden="true"></canvas><span class="scene-label" role="status"></span>';
  const image=box.querySelector('img');
  const canvas=box.querySelector('canvas');
  const label=box.querySelector('span');
  const context=canvas.getContext('2d');
  const radians=Math.PI/180;
  let center=initial;
  let field=5;
  let polygonRows=[];
  let spectralBand=null;
  let grid=false;
  let position;
  let open=true;
  const half=()=>Math.tan(field*radians/2);
  const normalize=ra=>(ra%360+360)%360;
  function world(x,y,width,height) {
    const xi=-x/width*2*half();
    const eta=-y/width*2*half();
    const ra=center[0]*radians, dec=center[1]*radians;
    const base=Math.cos(dec)-eta*Math.sin(dec);
    return [normalize((ra+Math.atan2(xi,base))/radians),
      Math.atan2(Math.sin(dec)+eta*Math.cos(dec),Math.hypot(base,xi))/radians];
  }
  function screen(point,width,height) {
    const [ra,dec]=point.map(value=>value*radians);
    const dec0=center[1]*radians, delta=ra-center[0]*radians;
    const scale=Math.sin(dec0)*Math.sin(dec)+Math.cos(dec0)*Math.cos(dec)*Math.cos(delta);
    if(scale<=0) return null;
    const px=-Math.cos(dec)*Math.sin(delta)/scale,py=-(Math.cos(dec0)*Math.sin(dec)-Math.sin(dec0)*Math.cos(dec)*Math.cos(delta))/scale;
    return [width*(.5+px/(2*half())),height/2+width*py/(2*half())];
  }
  function draw() {
    if(!open) return;
    const {width,height}=box.getBoundingClientRect();
    if(!width || !height) return;
    const ratio=devicePixelRatio||1;
    canvas.width=Math.round(width*ratio);
    canvas.height=Math.round(height*ratio);
    context.setTransform(ratio,0,0,ratio,0,0);
    const color=grid?'#e7d3fcaa':'#e7d3fccc';
    context.strokeStyle=color;
    context.lineWidth=1;
    if(grid) {
      context.font='11px DM Sans';
      context.fillStyle='#f1deff';
      for(let step=-2;step<=2;step++) {
        const x=width*step/5,y=height*step/5;
        context.beginPath();context.moveTo(width/2+x,0);context.lineTo(width/2+x,height);context.stroke();
        context.beginPath();context.moveTo(0,height/2+y);context.lineTo(width,height/2+y);context.stroke();
        context.fillText(world(x,0,width,height)[0].toFixed(2)+'°',width/2+x+3,16);
        context.fillText(world(0,y,width,height)[1].toFixed(2)+'°',7,height/2+y-4);
      }
    }
    context.beginPath();
    context.moveTo(width/2-8,height/2);context.lineTo(width/2+8,height/2);
    context.moveTo(width/2,height/2-8);context.lineTo(width/2,height/2+8);context.stroke();
    context.strokeStyle='#d2a4ffbb';
    for(const corners of polygonRows) {
      const pixels=corners.map(point=>screen(point,width,height));
      if(pixels.some(point=>!point)) continue;
      context.beginPath();
      pixels.forEach(([x,y],i)=>i?context.lineTo(x,y):context.moveTo(x,y));
      context.closePath();context.stroke();
    }
  }
  const reload=()=>{
    if(!open) return;
    const aspect=box.clientHeight/box.clientWidth;
    const params=new URLSearchParams({ra:center[0].toFixed(5),dec:center[1].toFixed(5),
      fov:field.toFixed(4),height:String(Math.max(200,Math.min(720,Math.round(720*aspect))))});
    label.textContent='Loading sky map…';
    if(spectralBand?.ranges) params.set('ranges',spectralBand.ranges);
    else if(spectralBand) params.set('band',spectralBand.band);
    image.alt=spectralBand?.ranges?'SPHEREx false-colour mosaic':spectralBand?'SPHEREx '+spectralBand.wavelength_um.toFixed(3)+' micron sky map':'DSS2 contextual sky map';
    image.src=(spectralBand?.ranges?'/api/cube/composite?':spectralBand?'/api/cube/map?':'/api/context?')+params;
    draw();
  };
  image.onload=()=>{label.textContent=spectralBand&&!spectralBand.available?'This nominal band has no mosaic data.':'Drag to move · Select to center';};
  image.onerror=()=>{label.textContent='Context image unavailable. Coordinates still work.';};
  image.draggable=false;
  const resize=new ResizeObserver(()=>draw());
  resize.observe(box);
  let wheelTimer;
  const gotoRaDec=(ra,dec)=>{
    if(!Number.isFinite(ra) || !Number.isFinite(dec)) return;
    center=[normalize(ra),Math.max(-90,Math.min(90,dec))];
    setCoords(...center);
    reload();
  };
  const move=(x,y)=>{
    const rect=box.getBoundingClientRect();
    gotoRaDec(...world(x,y,rect.width,rect.height));
  };
  const zoom=factor=>{field=Math.min(55,Math.max(.03,field*factor));reload();};
  box.addEventListener('pointerdown',event=>{
    box.setPointerCapture(event.pointerId);
    position=[event.clientX,event.clientY];
  });
  box.addEventListener('pointerup',event=>{
    if(!position) return;
    const delta=[position[0]-event.clientX,position[1]-event.clientY];
    const rect=box.getBoundingClientRect();
    if(Math.hypot(...delta)<4) move(event.clientX-rect.left-rect.width/2,event.clientY-rect.top-rect.height/2);
    else move(...delta);
    position=null;
  });
  box.addEventListener('pointercancel',()=>{position=null;});
  box.addEventListener('wheel',event=>{
    event.preventDefault();
    clearTimeout(wheelTimer);
    wheelTimer=setTimeout(()=>zoom(event.deltaY<0?.75:1.33),140);
  },{passive:false});
  box.addEventListener('keydown',event=>{
    const action={ArrowLeft:()=>move(-70,0),ArrowRight:()=>move(70,0),ArrowUp:()=>move(0,-70),ArrowDown:()=>move(0,70),'+':()=>zoom(.75),'-':()=>zoom(1.33)}[event.key];
    if(action) {event.preventDefault();action();}
  });
  reload();
  return {gotoRaDec,zoom,layer:band=>{spectralBand=band;reload();},grid:active=>{grid=active;draw();},
    footprints:rows=>{polygonRows=rows.map(row=>row.footprint.slice(0,4)).filter(value=>value.length>=3);draw();},
    destroy:()=>{open=false;resize.disconnect();clearTimeout(wheelTimer);}};
}
function explore(page, query) {
  const local = new URLSearchParams(query);
  const prior=pageState.archiveShelf;
  const fallback=prior?.center||fields.Vesta;
  const pos = ['ra','dec'].map((key,i)=>local.has(key)&&Number.isFinite(Number(local.get(key)))?Number(local.get(key)):fallback[i]);
  pos[0]=(pos[0]%360+360)%360;pos[1]=Math.max(-90,Math.min(90,pos[1]));
  const mode=local.get('pick');
  page.innerHTML = heading('Explore the sky','Choose a patch of sky and find pictures from the SPHEREx archive.')+'<p><a class="button secondary" href="#movie?library">Choose asteroid FITS</a></p>'+
    '<div class="workspace"><form id="archive-form" class="panel stack"><h2>Find a field</h2>'+
    '<label class="field">Object name<input id="object-name" placeholder="Enter a field name or use coordinates" list="objects"><datalist id="objects">'+Object.keys(fields).map(name=>'<option value="'+name+'"></option>').join('')+'</datalist></label>'+
    '<div class="actions">'+btn('Go to object','locate','','pin')+'</div>'+
    '<div class="field-row"><label class="field">Right ascension<input id="ra" type="number" step="any" min="0" max="359.9999999" required></label><label class="field">Declination<input id="dec" type="number" step="any" min="-90" max="90" required></label></div>'+
    '<label class="field">Search radius<select id="radius"><option value="0">At this point</option><option value=".005" selected>18 arcseconds</option><option value=".02">72 arcseconds</option><option value=".1">6 arcminutes</option><option value=".25">15 arcminutes</option></select></label>'+
    '<label class="field">Image width<select id="archive-width"><option value=".10">6 arcminutes</option><option value=".18" selected>11 arcminutes</option><option value=".30">18 arcminutes</option><option value=".36">22 arcminutes</option></select></label>'+
    '<label class="field">Data release<select id="collection"><option value="all">All available observations</option><option value="spherex_dr1">DR1 · Wide survey</option><option value="spherex_dr1_deep">DR1 · Deep survey</option><option value="spherex_qr3">QR3 · Wide survey</option><option value="spherex_qr3_deep">QR3 · Deep survey</option></select></label>'+
    '<details><summary>Dates and wavelength</summary><div class="field-row"><label class="field">Start date<input id="date-from" type="date"></label><label class="field">End date<input id="date-to" type="date"></label></div>'+
    '<label class="field">Detector<select id="detector"><option value="">All detectors</option>'+Array.from({length:6},(_,i)=>'<option value="'+(i+1)+'">D'+(i+1)+'</option>').join('')+'</select></label>'+
    '<label class="field">Wavelength in µm<input id="wavelength" type="number" min=".7" max="5.05" step="any" placeholder="Any"></label></details>'+
    '<div class="actions"><button class="button primary" type="submit">'+svg('search')+'Find pictures</button>'+btn('Cancel','cancel-archive')+'</div>'+
    '<div class="notice" role="status" id="archive-status"></div><div class="actions">'+btn('Check coverage at centre','tap-check')+'<span class="fine" role="status" id="tap-result"></span>'+btn('Copy field link','share-field')+'<a class="button secondary" href="#lab">Open your own images</a></div></form>'+
     '<section class="panel viewer-card" aria-label="Sky map and observations"><div class="viewer-tools"><label class="field">Sky map<select id="map-layer"><option value="visible">Visible light · DSS2</option><option value="infrared">Infrared · SPHEREx DR1</option><option value="rgb">False-colour infrared</option></select></label><label class="field" id="cube-control" hidden>Wavelength<input type="range" min="1" max="102" value="60" aria-label="Nominal wavelength channel" id="cube-slider"><select id="cube-band"></select></label><label class="field" id="rgb-options" hidden>Red, green, blue ranges (µm)<input id="rgb-ranges" value="3-5,1.5-3,0.75-1.5"></label><span class="spacer"></span>'+tool('Zoom in','map-in','plus')+tool('Zoom out','map-out','minus')+btn('Grid','map-grid')+'</div>'+
    '<div class="sky-map" id="sky-map" tabindex="0" aria-label="Sky map. Arrow keys pan. Plus and minus zoom."></div><div class="map-label fine"><span id="map-source">Context image · DSS2 / CDS</span><span id="map-pos"></span></div>'+
    '<div class="viewer-tools"><strong>SPHEREx pictures</strong><span class="spacer"></span>'+btn('Open in Time Machine','open-sequence','primary')+btn('Send to Tracking Lab','open-lab')+btn('Use for D6 search','open-verify')+'</div><div class="archive-overview" id="archive-overview" hidden></div><div class="viewer-tools" id="archive-pager" hidden>'+btn('Previous results','archive-prev')+'<span id="archive-page"></span>'+btn('More results','archive-next')+btn('Clear selection','archive-clear')+'</div><div class="results" id="archive-results"><p class="muted">Choose a field, then select Find pictures.</p></div></section></div>'+
    '<section id="explore-investigation" class="panel stack observation-studio" hidden><div class="obs-preview-tools"><label class="field">Observation<select id="explore-observation"></select></label>'+
    '<label class="field">Compare with<select id="explore-reference"></select></label><label class="fine"><input id="explore-quality-mask" type="checkbox"> Show quality mask</label>'+
    btn('Inspect centre','explore-inspect-center')+'</div><div class="obs-preview-grid" id="explore-previews"></div><div id="explore-explanation"></div></section>';

  const coords = () => [Number($('ra').value),Number($('dec').value)];
  const setCoords = (ra,dec) => {
    $('ra').value = ((ra+360)%360).toFixed(6);
    $('dec').value = dec.toFixed(6);
    $('map-pos').textContent = 'RA '+$('ra').value+'° · Dec '+$('dec').value+'°';
  };
  setCoords(...pos);
  if(pos[0]===83.822 && pos[1]===-5.391 && !mode) $('radius').value='.25';
  $('cancel-archive').disabled = true;
  let request, grid = false;
  let rows = [];
  let searched = pos;
  let resultPage=0,summary=null,params=null;
  const pageSize=45;
  const selected = new Map();
  const pageCache=new Map();
  const status = $('archive-status');
  const results = $('archive-results');
  const generation = pageState.generation;
  const busy = () => generation === pageState.generation;
  onClear(() => request?.abort());

  let openedObservation=null,referenceProduct=null,previewFrames=[];
  const explain=mountObservation($('explore-explanation'),{redraw:drawPreviewMasks});
  onClear(explain.clear);
  function drawPreviewMasks() {
    $('explore-previews').querySelectorAll('canvas').forEach((canvas,i)=>{
      const ctx=canvas.getContext('2d');
      ctx.clearRect(0,0,canvas.width,canvas.height);
      const mask=explain.overlay(previewFrames[i]);
      if($('explore-quality-mask').checked&&mask) ctx.drawImage(mask,0,0,canvas.width,canvas.height);
    });
  }
  function explainSelection() {
    const list=chosen();
    if(openedObservation&&!list.some(row=>row.product===openedObservation.product)) list.push(openedObservation);
    const host=$('explore-investigation');
    host.hidden=!list.length;
    if(!list.length) {previewFrames=[];explain.update({});return;}
    if(!openedObservation||!list.some(row=>row.product===openedObservation.product)) openedObservation=list.at(-1);
    const current=openedObservation;
    if(referenceProduct!==''&&(!list.some(row=>row.product===referenceProduct)||referenceProduct===current.product)) referenceProduct=null;
    const other=list.find(row=>row.product===referenceProduct)||
      (referenceProduct===null?list.find(row=>row.product!==current.product):null);
    const rows=list.map(row=>'<option value="'+esc(row.product)+'">D'+row.detector+' · '+esc(dateTime(row.date))+' · '+esc(collectionNames[row.release]||row.release)+'</option>');
    $('explore-observation').innerHTML=rows.join('');
    $('explore-observation').value=current.product;
    $('explore-reference').innerHTML='<option value="">No comparison</option>'+rows.filter((_,i)=>list[i].product!==current.product).join('');
    $('explore-reference').value=other?.product||'';
    const size=Number($('archive-width').value);
    const frame=makeArchiveFrame(current,searched,other?.detector===current.detector?other.product:null,size);
    const left=other?makeArchiveFrame(other,searched,null,size):null;
    previewFrames=left?[left,frame]:[frame];
    $('explore-previews').innerHTML=previewFrames.map((item,i)=>'<figure><figcaption>'+esc((left?(i?'B · ':'A · '):'')+item.name)+'</figcaption>'+
      '<div class="obs-preview-stage" tabindex="0" data-preview="'+i+'" aria-label="Astronomical image. Press Enter to inspect its centre."><img src="'+esc(item.image)+'" alt="'+esc(item.name)+'" decoding="async">'+
      '<canvas width="256" height="256" aria-hidden="true"></canvas></div></figure>').join('');
    explain.update({frame,left,center:searched,alignment:left?{common:true}:null});
    drawPreviewMasks();
  }
  $('explore-quality-mask').onchange=drawPreviewMasks;
  $('explore-inspect-center').onclick=()=>explain.center(previewFrames.at(-1));
  $('explore-observation').onchange=event=>{
    openedObservation=chosen().find(row=>row.product===event.target.value)||openedObservation;
    explainSelection();
  };
  $('explore-reference').onchange=event=>{referenceProduct=event.target.value;explainSelection();};
  $('archive-width').onchange=explainSelection;
  $('explore-previews').onclick=event=>{
    const picture=event.target.closest('[data-preview]');
    if(!picture) return;
    const box=picture.getBoundingClientRect(),x=(event.clientX-box.left)/box.width,y=(event.clientY-box.top)/box.height;
    const frame=previewFrames[Number(picture.dataset.preview)];
    explain.inspect(frame,x,y,fieldPoint(searched,Number($('archive-width').value),x,y));
  };
  $('explore-previews').onkeydown=event=>{
    if(event.key==='Enter'&&event.target.dataset.preview!=null) explain.center(previewFrames[Number(event.target.dataset.preview)]);
  };
  const map=createSkyMap($('sky-map'),pos,setCoords);
  onClear(()=>map.destroy());
  $('map-grid').onclick=event=>{
    grid=!grid;
    map.grid(grid);
    event.currentTarget.setAttribute('aria-pressed',String(grid));
  };
  $('map-in').onclick=()=>map.zoom(.72);
  $('map-out').onclick=()=>map.zoom(1.39);
  let spectralBands=[];
  async function applyLayer() {
    const infrared=$('map-layer').value==='infrared';
    $('cube-control').hidden=!infrared;
    const rgb=$('map-layer').value==='rgb';
    $('rgb-options').hidden=!rgb;
    if(!infrared&&!rgb) {
      $('map-source').textContent='Context image · DSS2 / CDS';
      map.layer(null);
      return;
    }
    if(!spectralBands.length) {
      $('cube-band').disabled=true;
      $('map-source').textContent='Loading SPHEREx DR1 bands…';
      try {
        spectralBands=(await json('/api/cube/bands')).bands;
        if(!busy()||$('map-layer').value==='visible') return;
        $('cube-band').innerHTML=spectralBands.map(band=>'<option value="'+band.band+'">'+
          band.band+' · '+band.wavelength_um.toFixed(3)+' µm'+(band.available?'':' · no mosaic')+'</option>').join('');
        $('cube-band').value='60';
      } catch(error) {
        if(busy()) $('map-source').textContent=error.message;
        return;
      } finally {if(busy()) $('cube-band').disabled=false;}
    }
    if(!$('cube-band').options.length) {
      $('cube-band').innerHTML=spectralBands.map(band=>'<option value="'+band.band+'">'+band.band+' · '+band.wavelength_um.toFixed(3)+' µm'+(band.available?'':' · no mosaic')+'</option>').join('');
      $('cube-band').value='60';
    }
    if(rgb) {
      const ranges=$('rgb-ranges').value.replace(/\s/g,'');
      const labels=ranges.split(',').map(pair=>{
        const [low,high]=pair.split('-').map(Number);
        const choices=spectralBands.filter(b=>b.available&&b.wavelength_um>=low&&b.wavelength_um<=high);
        const n=choices.length;
        return (n>3?[choices[0],choices[Math.round((n-1)/2)],choices[n-1]]:choices).map(b=>b.wavelength_um.toFixed(3)).join(', ');
      });
      if(labels.length!==3||labels.some(label=>!label)){map.layer(null);$('map-source').textContent='Choose a published range for each colour.';return;}
      $('map-source').textContent='NASA / IPAC DR1 coadded mosaic · R / G / B samples (µm) '+labels.join(' / ')+' · Equal weights on IRSA asinh display tiles. Transparent pixels lack a complete set of samples. Observation dates can differ.';
      map.layer({ranges,available:true});return;
    }
    $('cube-slider').value=$('cube-band').value;
    const band=spectralBands[Number($('cube-band').value)-1];
    $('map-source').textContent='SPHEREx DR1 sky mosaic · NASA / IPAC IRSA · '+band.wavelength_um.toFixed(3)+' µm';
    map.layer(band);
  }
  $('rgb-ranges').onchange=applyLayer;
  $('cube-slider').onchange=()=>{$('cube-band').value=$('cube-slider').value;applyLayer();};
  $('map-layer').onchange=$('cube-band').onchange=applyLayer;
  $('tap-check').onclick=async event=>{
    const button=event.currentTarget,output=$('tap-result');button.disabled=true;output.textContent='Checking IRSA TAP…';
    try {
      const {collections}=await json('/api/tap/coverage?'+new URLSearchParams({ra:$('ra').value,dec:$('dec').value}));
      output.textContent=collections.length?'All dates at this point · '+collections.map(c=>c.collection+' '+c.products+' products ('+c.first.slice(0,10)+' to '+c.last.slice(0,10)+')').join(' · '):'No archive products cover this point.';
    } catch(e){output.textContent=e.message;} finally {button.disabled=false;}
  };
  $('share-field').onclick = async () => {
    const match=new URLSearchParams({ra:$('ra').value,dec:$('dec').value,radius:$('radius').value,collection:$('collection').value,auto:'1'});
    for(const [id,key] of [['detector','detector'],['date-from','start'],['date-to','end'],['wavelength','wavelength']]) if($(id).value) match.set(key,$(id).value);
    const url=location.origin+location.pathname+'#explore?'+match;
    try { await navigator.clipboard.writeText(url); message(status,'Field link copied.'); }
    catch { message(status,url); }
  };
  const locate = async () => {
    const name = $('object-name').value.trim();
    if (!name) { message(status,'Enter an object name first.',true); return; }
    const preset = Object.keys(fields).find(value => value.toLowerCase() === name.toLowerCase());
    try {
      const location = preset ? fields[preset] : await json('/api/resolve?name='+encodeURIComponent(name)).then(({ra,dec})=>[ra,dec]);
      if (!busy()) return;
      setCoords(...location);
      map?.gotoRaDec(...location);
      message(status,'Field selected.');
    } catch (error) { if (busy()) message(status,error.message,true); }
  };
  $('locate').onclick = locate;
  $('object-name').addEventListener('keydown',event => { if (event.key === 'Enter') { event.preventDefault(); locate(); } });
  $('cancel-archive').onclick = () => request?.abort();
  const startRequest = () => {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    $('cancel-archive').disabled = false;
    return controller;
  };
  const finishRequest = current => {
    if (busy() && request === current) $('cancel-archive').disabled = true;
  };
  const options = (controller) => AbortSignal.any([controller.signal,AbortSignal.timeout(48000)]);
  const collectionNames={spherex_dr1:'DR1 wide',spherex_dr1_deep:'DR1 deep',spherex_qr3:'QR3 wide',spherex_qr3_deep:'QR3 deep'};
  const chosen=()=>[...selected.values()].sort((a,b)=>a.mjd-b.mjd || a.detector-b.detector);
  function eligibleD6(values) {
    if(values.length!==6 || values.some(row=>!row.product.includes('/dr1/'))) return false;
    const d3=values.filter(row=>row.detector===3),d6=values.filter(row=>row.detector===6);
    if(d3.length!==3||d6.length!==3) return false;
    return d3.every((row,i)=>Math.abs(row.mjd-d6[i].mjd)*86400<=2);
  }
  function updateSelection() {
    $('open-sequence').disabled=selected.size===0;
    $('open-lab').disabled=selected.size===0 || selected.size>24;
    $('open-verify').disabled=!eligibleD6(chosen());
    $('archive-clear').disabled=selected.size===0;
    explainSelection();
    if(summary?.count) {
      message(status,summary.count.toLocaleString()+(summary.partial?' observations retrieved so far':' observations')+' · '+selected.size+' selected.'+
        (selected.size>24?' Tracking Lab accepts up to 24 per investigation.':'')+
        (mode==='verify'?' For D6 search, select three matched DR1 D3 and D6 pairs.':''),summary.partial);
    }
  }
  function renderOverview() {
    const host=$('archive-overview');
    host.hidden=!summary;
    if(!summary) return;
    const coverage=summary.collections.map(item=>'<span>'+esc(collectionNames[item.collection])+' '+item.retrieved.toLocaleString()+
      (item.unavailable?' · request incomplete':item.truncated?' · archive limit':item.unparsed?' · some records unreadable':'')+'</span>').join('');
    const wavelengths=summary.detectors.map(item=>'<span>D'+item.detector+' · '+item.range_um.map(v=>v.toFixed(2)).join('–')+' µm · '+item.count+'</span>').join('');
    host.innerHTML=(summary.first?'<p><strong>'+esc(dateShort(summary.first))+' to '+esc(dateShort(summary.last))+'</strong></p>':'')+
      '<div class="archive-chips">'+coverage+'</div>'+
      (summary.partial?'<p class="notice warn">Some archive requests were limited or unavailable. These counts are a lower bound. Narrow the date or wavelength range to look for more images.</p>':'')+
      (wavelengths?'<details><summary>Detectors and wavelength ranges</summary><div class="archive-chips">'+wavelengths+'</div></details>':'')+
      (summary.recommendations.length?'<div class="archive-rec"><div><strong>Suggested timeline</strong><p class="fine">Same detector, with visits spread across the available dates. Local wavelengths can still vary.</p></div><label class="field">Pick a detector<select id="recommended-sequence">'+summary.recommendations.map((item,i)=>'<option value="'+i+'">D'+item.detector+' · '+item.frames.length+' visits · '+dateShort(item.first)+' to '+dateShort(item.last)+'</option>').join('')+'</select></label>'+
        btn('Select suggested visits','select-recommended')+'</div>':'');
    const suggestion=$('select-recommended');
    if(suggestion) suggestion.onclick=()=>{
      const sequence=summary.recommendations[Number($('recommended-sequence').value)];
      selected.clear();
      sequence.frames.forEach(row=>selected.set(row.product,row));
      renderResults();
      message(status,sequence.frames.length+' D'+sequence.detector+' visits selected. Open them in the Time Machine or Tracking Lab.');
    };
  }
  function renderResults() {
    const total=summary?.count||0,first=resultPage*pageSize,last=Math.min(total,first+rows.length);
    $('archive-pager').hidden=!total;
    $('archive-prev').disabled=resultPage===0;
    $('archive-next').disabled=(resultPage+1)*pageSize>=total;
    $('archive-page').textContent=rows.length?(first+1)+'–'+last+' of '+total:'';
    results.innerHTML=rows.length?rows.map((row,i)=>{
      const index=first+i,detail=Number.isFinite(row.exposure_s)?' · '+row.exposure_s.toFixed(0)+' s':'';
      return '<div class="result-row"><input type="checkbox" data-observation="'+i+'" '+(selected.has(row.product)?'checked':'')+
        ' aria-label="Select observation '+(index+1)+'"><span><strong>'+esc(dateTime(row.date))+'</strong><br><small class="muted">D'+row.detector+' · '+
        row.band_um.map(v=>v.toFixed(2)).join('–')+' µm · '+esc((row.collections||[row.release]).map(name=>collectionNames[name]||name).join(', '))+
        ' · '+esc(row.id)+detail+'</small></span><a class="text-link" href="'+esc(row.source)+'" target="_blank" rel="noreferrer">FITS</a><button type="button" class="text-link explore-understand" data-explain="'+i+'">Understand</button></div>';
    }).join(''):'<p class="muted">Try a wider search radius or a different date range.</p>';
    results.scrollTop=0;
    map.footprints(rows);
    updateSelection();
  }
  async function loadPage(index,fresh=false) {
    if(!params) return;
    if(!fresh && pageCache.has(index)) {
      const saved=pageCache.get(index);
      rows=saved.observations;resultPage=index;renderResults();
      return;
    }
    const current=startRequest();
    const query=new URLSearchParams(params);
    query.set('page',index+1);query.set('page_size',pageSize);
    message(status,index?'Loading more archive results…':'Looking for observations…');
    $('archive-prev').disabled=$('archive-next').disabled=true;
    try {
      const payload=await json('/api/observations?'+query,{signal:options(current)});
      if(!busy() || request!==current) return;
      pageCache.set(index,payload);
      rows=payload.observations;resultPage=index;summary=payload.summary;
      pageState.archiveShelf={rows,center:searched,params:Object.fromEntries(params),summary,resultPage};
      renderOverview();renderResults();
      if(!summary.count) message(status,summary.partial?'The archive could not complete this search. Try again or narrow the search.':'No observations match this field and these filters.',true);
    } catch(error) {
      if(busy()&&request===current) {
        $('archive-prev').disabled=resultPage===0;
        $('archive-next').disabled=(resultPage+1)*pageSize>=(summary?.count||0);
        message(status,error.name==='AbortError'?'Search cancelled.':error.message,true);
      }
    } finally {finishRequest(current);}
  }
  $('archive-prev').onclick=()=>loadPage(resultPage-1);
  $('archive-next').onclick=()=>loadPage(resultPage+1);
  $('archive-clear').onclick=()=>{selected.clear();openedObservation=null;referenceProduct=null;renderResults();};
  updateSelection();
  $('archive-form').onsubmit=event=>{
    event.preventDefault();
    searched=coords();
    map.gotoRaDec(...searched);
    rows=[];summary=null;resultPage=0;selected.clear();openedObservation=null;referenceProduct=null;pageCache.clear();
    results.innerHTML='';$('archive-pager').hidden=true;renderOverview();updateSelection();
    params=new URLSearchParams({ra:searched[0],dec:searched[1],radius:$('radius').value,collection:$('collection').value});
    for(const [id,key] of [['detector','detector'],['date-from','start'],['date-to','end'],['wavelength','wavelength']]) if($(id).value) params.set(key,$(id).value);
    loadPage(0,true);
  };
  results.onchange=event=>{
    if(!('observation' in event.target.dataset)) return;
    const row=rows[Number(event.target.dataset.observation)];
    if(event.target.checked) {selected.set(row.product,row);openedObservation=row;referenceProduct=null;}
    else {selected.delete(row.product);if(openedObservation?.product===row.product) openedObservation=null;}
    updateSelection();
  };
  results.onclick=event=>{
    const button=event.target.closest('[data-explain]');
    if(!button) return;
    openedObservation=rows[Number(button.dataset.explain)];referenceProduct=null;
    explainSelection();
    $('explore-investigation').scrollIntoView({block:'start'});
  };
  $('open-sequence').onclick=()=>{
    const values=chosen();
    if(!values.length) return;
    const size=Number($('archive-width').value);
    const firstByDetector=new Map();
    const frames=values.map(row=>{
      if(!firstByDetector.has(row.detector)) firstByDetector.set(row.detector,row.product);
      return makeArchiveFrame(row,searched,firstByDetector.get(row.detector),size);
    });
    pageState.liveSequence={id:'live',title:'Archive field',kind:'archive',source:'NASA / IPAC IRSA',ra:searched[0],
      dec:searched[1],size,wcs:true,frames,lazy:true};
    go('time?live');
  };
  $('open-lab').onclick=()=>{
    pageState.labSeed=chosen().map(row=>{
      const frame=makeArchiveFrame(row,searched,null,Number($('archive-width').value));
      return {name:frame.name,url:frame.fits,date:frame.date,detector:frame.detector,original:frame.source,archive:frame,grid:{ra:searched[0],dec:searched[1],size:Number($('archive-width').value)}};
    });
    go('lab');
  };
  $('open-verify').onclick=()=>{
    const frames=chosen();
    if(!eligibleD6(frames)) return;
    pageState.verifySeed=[3,6].map(detector=>frames.filter(frame=>frame.detector===detector));
    go('discover?upload');
  };
  const names={radius:'radius',collection:'collection',detector:'detector',start:'date-from',end:'date-to',wavelength:'wavelength'};
  if(prior?.summary&&!local.has('ra')&&!local.has('dec')&&mode!=='verify') {
    for(const [key,id] of Object.entries(names)) if(prior.params[key]!=null) $(id).value=prior.params[key];
    params=new URLSearchParams(prior.params);
    rows=prior.rows;searched=prior.center;summary=prior.summary;resultPage=prior.resultPage||0;
    pageCache.set(resultPage,{observations:rows,summary});
    renderOverview();renderResults();
  }
  if(!local.has('ra')&&!prior?.center) $('object-name').value='Vesta reference field';
  if(mode==='verify'&&!local.has('collection')) $('collection').value='spherex_dr1';
  for(const [key,id] of Object.entries(names)) if(local.has(key)) {
    const value=local.get(key),input=$(id);
    if(input.tagName!=='SELECT'||[...input.options].some(option=>option.value===value)) input.value=value;
  }
  if(local.has('auto')&&(local.has('ra')||!summary||mode==='verify')) $('archive-form').requestSubmit();

}

function time(page, selection, solar=false) {
  const key = ['vesta','orion','practice','comet','live','local'].includes(selection) ? selection : 'vesta';
  const tracking=key==='local';
  page.innerHTML = heading('Movie','Use the arrows to compare visits. Press Play to follow the motion, or Save GIF to share the sequence.')+
    '<details class="panel star-samples"><summary>Try a star field</summary><p>Two Digitized Sky Survey plates near Barnard’s Star. The blue plate is from 1988 and the red plate from 1991. Filter differences can change apparent brightness.</p><div class="actions"><button type="button" class="button secondary" id="star-movie">Open star pair</button><a href="/assets/star-field-blue.fits" download>Blue FITS</a><a href="/assets/star-field-red.fits" download>Red FITS</a><a href="https://archive.stsci.edu/dss/">STScI archive</a></div></details>'+
    '<details id="rock-library" class="panel"><summary>Choose from 500 asteroid FITS</summary><div class="stack" id="rock-list"></div></details>'+
    '<div class="workspace'+(tracking?' time-tracking-workspace':'')+'"><div class="stack"><section class="panel stack"><h2>Choose a field</h2>'+
    '<label class="field">Saved field<select id="time-field"><option value="vesta">Vesta</option><option value="orion">Orion Nebula</option><option value="comet">Comet 3I/ATLAS</option><option value="practice">Practice field</option>'+
    (pageState.liveSequence ? '<option value="live">Archive field</option>' : '')+
    '<option value="local">Your images</option></select></label>'+
    '<div class="actions"><a class="button secondary" href="'+(key==='orion'?'#explore?ra=83.822&dec=-5.391&auto=1':'#explore?auto=1')+'">'+(key==='orion'?'More Orion observations':'Choose archive images')+'</a>'+
    (tracking?'':'<a class="button secondary" href="#time?local">Open your own images</a>')+
    btn(tracking?'Open in Tracking Lab':'Track sources in these images','study-sequence')+'</div>'+
    (tracking?'<label class="track-drop" for="time-files" id="time-drop"><strong>Choose files or drop them here</strong><span>PNG, JPEG, WebP or FITS</span></label>'+
      '<input id="time-files" type="file" multiple accept=".png,.jpg,.jpeg,.webp,.fits,.fit,.fts,.fits.gz,.fit.gz,.fts.gz,image/png,image/jpeg,image/webp">'+
      (solar?'<section class="stack"><h3>Your FITS files</h3><label class="field">Choose FITS observations<input id="solar-fits" type="file" multiple accept=".fits,.fit,.fts,.fits.gz,.fit.gz,.fts.gz"></label><p class="fine">Choose two or more images, then press Play. One file opens as a still image.</p></section>':'')+
      '<div class="actions">'+'<label><input type="checkbox" id="movie-compact" checked> Point sources only</label>'+btn('Analyze Motion','time-analyze','primary','search')+btn('Cancel','time-cancel')+'</div>'+
      '<label class="field" id="time-observation-control" hidden>Observation<select id="time-observation"></select></label>'+
      '<label class="field" id="time-date-control" hidden>Observation time in UTC<input id="time-date" type="datetime-local" step="1"></label>':'')+
    '<div id="time-details" class="stack"><p class="muted">Loading pictures…</p></div></section>'+
    '<section class="panel stack" id="time-inspect"><h2>What to look for</h2><p class="muted">'+(explanations[key] || (tracking?'Choose at least three images, then analyze motion. Selecting a source shows its measurements across visits.':'Use a fixed landmark to compare visits. Different wavelengths can make stationary sources look brighter or fainter.'))+'</p>'+
    (key === 'vesta' ? '<a class="button secondary" href="#discover?vesta">Inspect Vesta’s evidence</a>' :
     key === 'practice' ? '<a class="button secondary" href="#discover">Run the practice search</a>' :
     '<a class="button secondary" href="#explore">Find more pictures</a>')+'</section></div>'+
    '<section class="panel viewer-card" id="time-viewer" aria-label="Image viewer"><div class="viewer-tools"><label class="field">Image display<select id="movie-layer"><option value="original">Original image</option><option value="background">Background subtracted</option><option value="points">Point sources</option></select></label><label class="field">View<select id="view-mode"><option value="sky">Sky view</option><option value="temporal">Temporal comparison</option><option value="wipe">Before and after</option><option value="side">Side by side</option><option value="spectral">Spectral comparison</option><option value="trajectory">Trajectory View</option><option value="composite">Display composite</option><option value="difference">Difference view</option></select></label>'+
    '<label class="field" id="reference-control" hidden>Reference visit<select id="reference-frame"></select></label><span class="spacer"></span>'+tool('Zoom in','image-in','plus')+tool('Zoom out','image-out','minus')+btn('Fit to screen','image-reset','secondary','reset')+btn('Full screen','time-fullscreen')+btn('Inspect centre','time-inspect-center')+btn('Read explanation','time-read-expl')+btn('Analyze Changes','time-change','primary')+btn('Grid','image-grid')+'</div>'+
    (tracking?timeTrackingControls():'')+
    '<div class="scene" id="scene"><canvas id="sky-image" role="img" aria-label="Aligned sky observation"></canvas><span class="scene-label" id="scene-label">Loading pictures…</span></div>'+
    '<div class="viewer-tools obs-quick"><label class="fine"><input type="checkbox" id="validity"> Show quality mask</label>'+
    (!tracking?'<label class="fine"><input type="checkbox" id="time-archive-ids"> Source IDs</label>':'')+
    '<span id="time-pixel-brief" class="fine" role="status"></span></div>'+
    '<div class="timeline-controls">'+tool('Previous visit','previous','prev')+tool('Play','play-frames','play')+tool('Next visit','next','next')+
    '<input class="scrub" type="range" id="scrub" min="0" max="0" value="0" aria-label="Visit">'+
    '<label class="fine"><input type="checkbox" id="loop" checked> Loop</label><select id="speed" aria-label="Playback speed"><option value=".5">0.5×</option><option value="1" selected>1×</option><option value="2">2×</option></select>'+btn('Blink','blink')+btn('Save GIF','movie-gif')+'</div>'+
    '<label class="field" id="wipe-field" hidden>Before and after<input type="range" id="wipe" value="50" aria-label="Comparison divider"></label><div class="timeline" id="timeline" aria-label="Observation timeline"></div><div class="viewer-tools"><details style="width:100%"><summary>Image and download options</summary>'+
    '<div class="viewer-tools"><label class="fine">Brightness <input type="range" id="brightness" min=".25" max="3" step=".05" value="1"></label>'+
    '<label class="fine">Contrast <input type="range" id="contrast" min=".5" max="3" step=".05" value="1"></label>'+
    '<label class="fine"><input type="checkbox" id="crosshair"> Crosshair</label>'+btn('Download image','download-image','','download')+
    '<label class="fine">Stretch <select id="viewer-stretch"><option value="asinh">Asinh</option><option value="log">Log (archive)</option><option value="zscale">Z-scale (archive)</option><option value="linear">Linear</option></select></label>'+
    btn('Reset image adjustments','time-reset-levels')+btn('Download sequence','download-sequence')+'</div></details><div class="notice" role="status" id="time-status"></div></div></section>'+
    (tracking?timeCatalogue():'')+'</div><section id="time-explanation" class="panel observation-studio"></section>'+
    '<section id="time-change-dashboard" class="panel observation-studio"></section>';
  if (![...$('time-field').options].some(option=>option.value === key)) $('time-field').value = 'vesta';
  else $('time-field').value = key;
  $('star-movie').onclick=()=>{
    if(!tracking)go('movie?local');
    addItems(['blue','red'].map((band,i)=>({name:'DSS '+band+' plate · '+[1988,1991][i],url:'/assets/star-field-'+band+'.fits',quicklook:'/assets/star-field-'+band+'.png'})));
  };
  const library=$('rock-library');
  library.ontoggle=()=>{
    if(library.open&&!library.dataset.loaded){library.dataset.loaded='1';openLibrary($('rock-list'),items=>{if(!tracking)go('movie?local');addItems(items);});}
  };
  library.open=location.hash.endsWith('?library');
  $('time-field').onchange = () => go('movie?'+$('time-field').value);

  const generation = pageState.generation;
  const busy = () => generation === pageState.generation;
  const status = $('time-status');
  const stage = $('scene');
  const canvas = $('sky-image');
  const context = canvas.getContext('2d');
  const state = {frame:0, baseline:0, zoom:1, x:0, y:0, grid:false, timer:0, blink:false, position:null};
  let sequence;
  const thumbs = new Map();
  let stretch='asinh';
  const layerCache=new WeakMap();
  $('movie-layer').onchange=()=>{draw();message(status,$('movie-layer').value==='original'?'Original display.':'Filtered display of observed pixels. Source measurements use the underlying image.');};
  let drag;
  let paint=0,lastTimelineButton=null,shownIndex=null,markers=[],inspectionPanels=[];
  let archiveTracks=null,archiveSelection=null;
  function chooseMeasuredSource(id,multiple=false) {
    if(tracking) {selectSource(id,multiple);return;}
    if(!archiveTracks) return;
    archiveSelection=id;archiveTracks.selected.clear();archiveTracks.selected.add(id);
    updateExplanation();draw();
  }
  const changes=mountChangeDashboard($('time-change-dashboard'),{
    prepare:async (context,progress,active)=>{
      if(tracking) {
        if(!await trackingForChanges()||!active()) return null;
        return localChangeInput(workspace.items,workspace.frames,workspace.tracks);
      }
      const result=await analyzeArchiveChanges(context.sequence,progress,active);
      if(active()) {archiveTracks=result;updateExplanation();draw();}
      return result;
    },draw,onImage:()=>$('time-viewer').scrollIntoView({block:'start'}),onOverlay:mode=>{
      if(tracking&&['moving','brightness','ambiguous'].includes(mode)) {
        $('time-track-filter').value='all';
        renderTimeCatalogue($,esc);
      }
    },onSource:(result,entry)=>{
      const track=result.tracks.find(row=>row.id===entry.id);
      const visit=entry.pair?.at(-1)??entry.indices?.at(-1)??track.hits.findIndex(Boolean);
      const id=result.frames[visit]?.id,index=sequence.frames.findIndex(frame=>measurementId(frame)===id);
      stop();
      if(index>=0) activate(index);
      chooseMeasuredSource(entry.id);
      $('time-viewer').scrollIntoView({block:'start'});
    },
  });
  onClear(changes.reset);
  $('time-change').onclick=()=>{
    if(!sequence||sequence.frames.length<2) return;
    stop();
    const frame=sequence.frames[state.frame];
    changes.analyze({sequence,known:tracking?frame.region:key,
      center:sequence.wcs&&key!=='practice'?[sequence.ra,sequence.dec]:frame.preview?.center});
  };
  if(!tracking) $('time-archive-ids').onchange=draw;
  const explain=mountObservation($('time-explanation'),{redraw:draw,inspectLocal:inspectTrackingPixel,compareLocal:compareTrackingPair,
    brief:text=>{$('time-pixel-brief').textContent=text;}});
  onClear(explain.clear);
  explain.update({});
  $('time-inspect-center').onclick=()=>explain.center(sequence?.frames[state.frame]);
  $('time-read-expl').onclick=()=>$('time-explanation').scrollIntoView({block:'start'});
  const measurementId=frame=>tracking?frame?.id:frame?.investigation||frame?.id||frame?.image;
  function updateExplanation() {
    const frame=sequence?.frames[state.frame],left=sequence?.frames[state.baseline];
    const measurements=tracking?workspace:archiveTracks;
    const index=measurements?.frames.findIndex(value=>value.id===measurementId(frame))??-1;
    const otherIndex=measurements?.frames.findIndex(value=>value.id===measurementId(left))??-1;
    const a=measurements?.frames[otherIndex],b=measurements?.frames[index];
    const alignment=sequence?.wcs?{common:true}:a?.alignment.valid&&b?.alignment.valid?
      {left:{map:a.alignment.map,width:a.width,height:a.height},right:{map:b.alignment.map,width:b.width,height:b.height},
        method:b.alignment.method,error:b.alignment.matches>=4?b.alignment.error:null}:null;
    changes.viewing({frame,left,local:tracking?changeTrackingMap:null,synthetic:key==='practice'});
    explain.update({frame,left,alignment,index,otherIndex,frames:measurements?.frames||[],
      track:measurements?.tracks.find(value=>value.id===(tracking?workspace.primary:archiveSelection)),
      known:tracking?frame?.region:key,center:sequence?.wcs&&key!=='practice'?[sequence.ra,sequence.dec]:null,
      palette:tracking?(frame?.preview?.fits?'gray':frame?.archive?'infrared':'raster'):$('view-mode').value==='difference'?'difference':'infrared',
      referencePoints:sequence?.reference_positions?[sequence.reference_positions[state.baseline],sequence.reference_positions[state.frame]]:null,
      verification:key==='vesta'?'No D6 confirmation. One or more reference measurements failed the quality checks.':
        key==='comet'?'Reference ephemeris overlay only. No D6 score for this sequence.':null});
  }
  const viewer=$('time-viewer');
  const sideModes=['side','spectral','temporal'];
  const isSide=()=>sequence?.frames.length>1&&sideModes.includes($('view-mode').value);
  const refreshMeasurements=()=>{
    if(!tracking||!sequence) return;
    const open=$('time-track-history')?.open;
    renderTimeDetails($,esc,sequence,state.frame,state.baseline,isSide());
    if(open&&$('time-track-history')) $('time-track-history').open=true;
  };
  const setFullscreen=active=>{
    viewer.classList.toggle('time-fullscreen',active);
    $('time-fullscreen').textContent=active?'Exit full screen':'Full screen';
    $('time-fullscreen').setAttribute('aria-pressed',String(active));
    draw();
  };
  const fullscreenChange=()=>setFullscreen(document.fullscreenElement===viewer);
  document.addEventListener('fullscreenchange',fullscreenChange);
  const escapeFullscreen=event=>{
    if(!event.altKey&&!event.metaKey&&!event.ctrlKey&&!event.target.closest?.('input,textarea,select,button,a,[contenteditable]')&&sequence?.frames.length>1){
      const control={' ':'play-frames',ArrowLeft:'previous',ArrowRight:'next'}[event.key];
      if(control){event.preventDefault();$(control).click();return;}
    }
    if(event.key==='Escape'&&viewer.classList.contains('time-fullscreen')&&!document.fullscreenElement) setFullscreen(false);
  };
  window.addEventListener('keydown',escapeFullscreen);
  $('time-fullscreen').onclick=async ()=>{
    if(document.fullscreenElement===viewer) {await document.exitFullscreen();return;}
    if(viewer.classList.contains('time-fullscreen')) {setFullscreen(false);return;}
    try {
      if(!viewer.requestFullscreen) throw Error('Fullscreen unavailable');
      await viewer.requestFullscreen();
    } catch {setFullscreen(true);}
  };
  onClear(()=>{
    document.removeEventListener('fullscreenchange',fullscreenChange);
    window.removeEventListener('keydown',escapeFullscreen);
    if(document.fullscreenElement===viewer) document.exitFullscreen().catch(()=>{});
  });
  const stop = () => {
    clearInterval(state.timer);
    state.timer = 0;
    $('play-frames').innerHTML = svg('play');
    $('play-frames').ariaLabel = 'Play';
    $('play-frames').title = 'Play';
    $('blink').setAttribute('aria-pressed','false');
  };
  onClear(() => { stop(); cancelAnimationFrame(paint); });
  const resize = new ResizeObserver(() => draw());
  resize.observe(stage);
  onClear(() => resize.disconnect());

  function loadImage(url,priority='auto') {
    if (!url) return null;
    if (thumbs.has(url)) return thumbs.get(url);
    const img = new Image();
    img.onload = () => { if (busy()) draw(); };
    img.onerror = () => { if (busy()) message(status,'One picture could not be loaded.',true); };
    img.decoding='async';
    img.fetchPriority=priority;
    img.src = url;
    thumbs.set(url,img);
    if(thumbs.size>32) thumbs.delete(thumbs.keys().next().value);
    return img;
  }
  function coordsFor(x,y) {
    const h = sequence.wcs;
    const rads = Math.PI / 180;
    const xi = x * sequence.size * rads;
    const eta = -y * sequence.size * rads;
    const ra0 = sequence.ra * rads;
    const dec0 = sequence.dec * rads;
    const reference = Math.cos(dec0) - eta * Math.sin(dec0);
    const ra = ra0 + Math.atan2(xi,reference);
    const dec = Math.atan2(Math.sin(dec0)+eta*Math.cos(dec0),Math.hypot(reference,xi));
    return h ? [((ra / rads) % 360 + 360) % 360,dec/rads] : [sequence.ra,sequence.dec];
  }
  function project(point) {
    const rad = Math.PI / 180;
    const [ra,dec] = point.map(v=>v*rad);
    const ra0=sequence.ra*rad, dec0=sequence.dec*rad;
    const delta=ra-ra0;
    const divisor=Math.sin(dec0)*Math.sin(dec)+Math.cos(dec0)*Math.cos(dec)*Math.cos(delta);
    return [-Math.cos(dec)*Math.sin(delta)/divisor/rad/sequence.size,
      -(Math.cos(dec0)*Math.sin(dec)-Math.sin(dec0)*Math.cos(dec)*Math.cos(delta))/divisor/rad/sequence.size];
  }
  function imageFrom(frame) {
    if(['log','zscale'].includes(stretch)&&frame.image?.startsWith('/api/frame?')){const url=new URL(frame.image,location.origin);url.searchParams.set('stretch',stretch);return url.href;}
    return stretch==='linear'&&frame.linear?frame.linear:frame.image;
  }
  function draw() {
    if(!paint) paint=requestAnimationFrame(paintScene);
  }
  function paintScene() {
    paint=0;
    if (!busy()) return;
    const width=stage.clientWidth,height=stage.clientHeight;
    const scale = Math.min(1.75,devicePixelRatio || 1);
    if (!width || !height) return;
    if (canvas.width !== Math.round(width*scale) || canvas.height !== Math.round(height*scale)) {
      canvas.width=Math.round(width*scale);canvas.height=Math.round(height*scale);
    }
    context.setTransform(scale,0,0,scale,0,0);
    context.fillStyle='#100e21';context.fillRect(0,0,width,height);
    markers=[];inspectionPanels=[];
    if (!sequence?.frames.length) return;
    const category={moving:'Moving-object candidate',brightness:'Possible brightness-variable source',ambiguous:'Ambiguous association'}[changes.mode()];
    const filterChange=track=>!category||changes.classification(track.id)===category;
    const mode = $('view-mode').value;
    const showSide = ['side','spectral','temporal'].includes(mode) && sequence.frames.length > 1;
    const wipe=mode==='wipe'&&sequence.frames.length>1;
    const split=width*Number($('wipe').value)/100;
    const active = (showSide||wipe) ? [state.baseline,state.frame] : [state.frame];
    const panel = wipe?width:width/active.length;
    context.imageSmoothingEnabled = state.zoom < 2;
    for (const [order,index] of active.entries()) {
      const extent = Math.min(height,panel)*state.zoom;
      const cx = panel*((wipe?0:order)+.5)+state.x;
      const cy = height/2+state.y;
      context.save();
      context.beginPath();
      context.rect(wipe?(order?split:0):order*panel,0,wipe?(order?width-split:split):panel,height);
      context.clip();
      const frame=sequence.frames[index];
      let current=loadImage(imageFrom(frame),'high');
      const layer=$('movie-layer').value;
      if(layer!=='original'&&current?.complete&&current.naturalWidth){
        const cache=layerCache.get(current)||{};
        if(!cache[layer]){
          const derived=displayLayer(current,layer);derived.complete=true;derived.naturalWidth=derived.width;derived.naturalHeight=derived.height;
          cache[layer]=derived;layerCache.set(current,cache);
        }
        current=cache[layer];
      }
      const brightness=$('brightness').value,contrast=$('contrast').value;
      if(brightness!=='1'||contrast!=='1') context.filter='brightness('+brightness+') contrast('+contrast+')';
      if (mode === 'difference' && sequence.frames[index].difference) {
        const difference = loadImage(sequence.frames[index].difference);
        if (difference?.complete && difference.naturalWidth) context.drawImage(difference,cx-extent/2,cy-extent/2,extent,extent);
      } else if (mode === 'composite') {
        const loaded = sequence.frames.slice(0,12).map(item=>loadImage(imageFrom(item),'low')).filter(img=>img?.complete && img.naturalWidth);
        for (let i=0;i<loaded.length;i++) {
          context.globalAlpha = 1/(i+1);
          context.drawImage(loaded[i],cx-extent/2,cy-extent/2,extent,extent);
        }
        context.globalAlpha=1;
      } else if (current?.complete && current.naturalWidth) {
        if(tracking) {
          const rendered=paintTimeImage(context,current,frame.id,{
            panelWidth:panel,height,offset:wipe?0:order*panel,zoom:state.zoom,panX:state.x,panY:state.y,
            follow:$('time-track-follow').checked,filter:$('time-track-filter').value,ids:$('time-track-ids').checked,
            paths:$('time-track-paths').checked,trajectory:mode==='trajectory',side:showSide,
            mask:$('validity').checked?explain.overlay(frame):null,residual:changes.overlay(frame),filterChange,
          });
          markers.push(...rendered.markers);
          const {view}=rendered;
          inspectionPanels.push({frame,order,at:(x,y)=>{
            const point={x:(x-view.x)/view.scale,y:(y-view.y)/view.scale};
            const native=view.map?invert(view.map,point):point;
            return [native.x/current.naturalWidth,native.y/current.naturalHeight];
          }});
        } else {
          context.drawImage(current,cx-extent/2,cy-extent/2,extent,extent);
          const residual=changes.overlay(frame);
          if(residual) {context.filter='none';context.drawImage(residual,cx-extent/2,cy-extent/2,extent,extent);}
          inspectionPanels.push({frame,order,at:(x,y)=>[(x-cx)/extent+.5,(y-cy)/extent+.5]});
        }
      } else {
        context.fillStyle='#d9d1ea';context.font='14px DM Sans';context.textAlign='center';
        context.fillText(frame.error||(current?.complete?'This picture could not be loaded':'Loading picture…'),cx,cy);context.textAlign='start';
      }
      if(context.filter!=='none') context.filter = 'none';
      const mask=!tracking&&$('validity').checked?explain.overlay(frame):null;
      if(mask) context.drawImage(mask,cx-extent/2,cy-extent/2,extent,extent);
      if(!tracking&&archiveTracks) {
        const id=measurementId(frame),frameIndex=archiveTracks.frames.findIndex(value=>value.id===id),shape=archiveTracks.sizes.get(id);
        if(shape) markers.push(...paintTracking(context,{frameIndex,trackingData:archiveTracks,aligned:true,imagePoint:hit=>hit,
          project:p=>[cx-extent/2+(p.x+.5)/shape.width*extent,cy-extent/2+(p.y+.5)/shape.height*extent],
          visible:track=>filterChange(track)||archiveTracks.selected.has(track.id),showIds:$('time-archive-ids').checked,
          showPaths:true,pathsFor:track=>archiveTracks.selected.has(track.id)||mode==='trajectory',bounds:[order*panel,0,(order+1)*panel,height]}));
      }
      if (state.grid && sequence.wcs) {
        context.strokeStyle='#dab8ff64';
        context.fillStyle='#ead5ff';
        context.font='11px DM Sans';
        for (let i=-2;i<=2;i++) {
          const u=i/5;
          context.beginPath();context.moveTo(cx+u*extent,cy-extent/2);context.lineTo(cx+u*extent,cy+extent/2);context.stroke();
          context.beginPath();context.moveTo(cx-extent/2,cy+u*extent);context.lineTo(cx+extent/2,cy+u*extent);context.stroke();
          context.fillText(coordsFor(u,0)[0].toFixed(3)+'°',cx+u*extent+3,cy-extent/2+13);
          if (i !== -2) context.fillText(coordsFor(0,u)[1].toFixed(3)+'°',cx-extent/2+3,cy+u*extent-4);
        }
      }
      if (sequence.reference_positions && (['vesta','comet'].includes(sequence.id) || mode === 'trajectory')) {
        const path = sequence.reference_positions.map(point=>project(point).map((v,i)=>v*extent+[cx,cy][i]));
        if (mode === 'trajectory') {
          context.strokeStyle='#d8b1ff';context.setLineDash([4,5]);context.beginPath();
          path.forEach(([x,y],i)=>i ? context.lineTo(x,y) : context.moveTo(x,y));context.stroke();context.setLineDash([]);
        }
        if (path[index]) {
          const [x,y] = path[index];
          context.strokeStyle='#eacaff';context.lineWidth=1.5;
          context.beginPath();
          context.moveTo(x-8,y-3);context.lineTo(x-8,y-8);context.lineTo(x-3,y-8);
          context.moveTo(x+3,y+8);context.lineTo(x+8,y+8);context.lineTo(x+8,y+3);context.stroke();
          context.font='11px system-ui';context.fillStyle='#eacaff';
          context.fillText(sequence.kind==='synthetic'?'Planted reference':sequence.title,x+12,y+4);context.lineWidth=1;
        }
      }
      if ($('crosshair').checked) {
        const [x,y] = state.position || [cx,cy];
        context.strokeStyle='#fff9';context.beginPath();context.moveTo(x-16,y);context.lineTo(x+16,y);
        context.moveTo(x,y-16);context.lineTo(x,y+16);context.stroke();
      }
      context.restore();
      if (showSide) {
        context.fillStyle='#17132bde';context.fillRect(panel*order+8,8,Math.min(panel-16,160),30);
        context.fillStyle='white';context.font='13px DM Sans';
        context.fillText(tracking?'Image '+(index+1)+(frame.name?' · '+frame.name:''):dateShort(frame.date)+(frame.detector?' · D'+frame.detector:''),panel*order+14,28,Math.min(panel-22,146));
      }
    }
  }
  function activate(index) {
    if (!sequence?.frames.length) return;
    state.frame = Math.max(0,Math.min(sequence.frames.length-1,index));
    const frame = sequence.frames[state.frame];
    $('scrub').value = state.frame;
    lastTimelineButton?.setAttribute('aria-current','false');
    lastTimelineButton=$('timeline').querySelector('[data-frame="'+state.frame+'"]');
    lastTimelineButton?.setAttribute('aria-current','true');
    if(lastTimelineButton) {
      const row=$('timeline');
      if(lastTimelineButton.offsetLeft<row.scrollLeft || lastTimelineButton.offsetLeft+lastTimelineButton.offsetWidth>row.scrollLeft+row.clientWidth) {
        row.scrollLeft=Math.max(0,lastTimelineButton.offsetLeft-row.clientWidth/3);
      }
    }
    $('scene-label').textContent = tracking?observationLabel(frame,state.frame):frame.date?dateTime(frame.date):frame.name||'Image '+(state.frame+1);
    if(tracking) {
      workspace.activeId=frame.id;
      $('time-observation').value=state.frame;
      $('time-date').value=frame.date?.slice(0,19)||'';
    }
    $('sky-image').ariaLabel = 'Image '+(state.frame+1)+' · '+dateTime(frame.date);
    if(shownIndex!==state.frame) {
      shownIndex=state.frame;
      $('time-details').innerHTML = '<span class="badge">'+esc(sequence.source)+'</span>'+labels([
        ['Image',frame.name||String(state.frame+1)],['Date taken',dateTime(frame.date)],...(frame.detector?[['Detector','D'+frame.detector]]:[]),
        ...(frame.band_um?[['Detector band',frame.band_um.map(v=>v.toFixed(2)).join('–')+' µm']]:[]),
        ...(Number.isFinite(frame.valid)?[['Usable image area',display(frame.valid*100,1)+'%']]:[]),
        ...(sequence.wcs?[['Field center',display(sequence.ra,3)+'°, '+display(sequence.dec,3)+'°']]:[]),
      ])+(frame.source?'<a class="text-link" href="'+esc(frame.source)+'" target="_blank" rel="noreferrer">Original FITS</a>':'')+
      (frame.product&&frame.fits?'<a class="text-link" href="'+esc(frame.fits.replace('view=fits','view=native'))+'">Download original cutout extensions</a>':'')+
      (frame.quality?btn('Check image quality','time-quality')+'<p class="fine" id="time-quality-detail"></p>':'');
      if(frame.quality) $('time-quality').onclick=async ()=>{
        const button=$('time-quality'),detail=$('time-quality-detail');
        button.disabled=true;detail.textContent='Reading image quality…';
        try {
          const info=await json(frame.quality);
          if(busy()&&state.frame===index) detail.textContent=(info.valid*100).toFixed(1)+'% of pixels usable after WCS alignment and quality masking.';
        } catch(error) {if(busy()&&state.frame===index) detail.textContent=error.message;}
        finally {button.disabled=false;}
      };
    }
    loadImage(imageFrom(frame),'high');
    const next=sequence.frames[state.frame+1];
    if(next) loadImage(imageFrom(next),'low');
    updateExplanation();refreshMeasurements();draw();
  }
  function start(blink) {
    if (!sequence || sequence.frames.length < 2) return;
    if (state.timer && state.blink === blink) { stop(); return; }
    stop();
    state.blink = blink;
    state.baseline = state.frame;
    $('reference-frame').value=state.baseline;
    updateExplanation();
    const other = state.frame === 0 ? 1 : state.frame - 1;
    if (blink) {
      $('view-mode').value = 'sky';
      changeMode();
      $('blink').setAttribute('aria-pressed','true');
    } else {
      $('play-frames').innerHTML = svg('pause');
      $('play-frames').ariaLabel = 'Pause';
      $('play-frames').title = 'Pause';
    }
    state.timer = setInterval(()=>{
      const next=blink?(state.frame===state.baseline?other:state.baseline):
        state.frame<sequence.frames.length-1?state.frame+1:$('loop').checked?0:null;
      if(next===null) {stop();return;}
      const picture=loadImage(imageFrom(sequence.frames[next]),'low');
      if(picture?.complete||!sequence.frames[next].image) activate(next);
    },(blink ? 500 : 1150)/Number($('speed').value));
  }
  function changeMode() {
    if (!sequence) return;
    const mode = $('view-mode').value;
    $('wipe-field').hidden=mode!=='wipe';
    $('reference-control').hidden=!['temporal','side','spectral','wipe'].includes(mode);
    if (sequence.kind==='local'&&['temporal','spectral','composite'].includes(mode)) {
      $('view-mode').value='side';$('reference-control').hidden=false;
      message(status,'Side by side shows the same source ID in each image after analysis.');
    } else if (mode === 'difference' && !sequence.frames[0].difference) {
      message(status,'Difference view requires matched wavelengths and valid intensity data. It is available in the practice field.',true);
      $('view-mode').value='sky';
    } else if (mode === 'difference') message(status,'Subtracts the first practice image on the shared grid. Orange shows positive residuals and blue shows negative residuals.');
    else if (mode === 'spectral') message(status,'Brightness can change with wavelength, even when a source stays still.');
    else if (mode === 'temporal') {
      const a=sequence.frames[state.baseline],b=sequence.frames[state.frame];
      if(a.detector!==b.detector) {
        $('view-mode').value='spectral';
        message(status,'These visits use different detectors. Brightness can change with wavelength.');
      } else message(status,'The sky coordinates line up. Local wavelengths may vary across these pictures.');
    } else if (mode === 'composite') message(status,'The composite averages displayed colors on the shared sky grid.'+(sequence.frames.length>12?' It uses the first 12 images.':''));
    else if (mode === 'trajectory') {
      if(tracking) message(status,workspace.tracks.length?'Numbered positions are measured visits. Missing and ambiguous measurements break a path.':'Choose at least three images and select Analyze Motion.');
      else message(status,sequence.reference_positions?'The overlay joins reference positions in visit order.':'There is no reference trajectory for this field.',!sequence.reference_positions);
    }
    else if (mode === 'side') message(status,'Left shows the reference visit. Move the timeline to change the right picture.');
    else message(status,'');
    updateExplanation();refreshMeasurements();draw();
  }
  $('previous').onclick=()=>{stop();activate(state.frame-1);};
  $('next').onclick=()=>{stop();activate(state.frame+1);};
  $('play-frames').onclick=()=>start(false);
  $('wipe').oninput=draw;
  $('blink').onclick=()=>start(true);
  $('speed').onchange=()=>{if(state.timer) {const blink=state.blink;stop();start(blink);}};
  $('scrub').oninput=event=>{stop();activate(Number(event.target.value));};
  $('view-mode').onchange=changeMode;
  $('reference-frame').onchange=event=>{state.baseline=Number(event.target.value);changeMode();};
  const zoom = factor => {state.zoom=Math.min(8,Math.max(.65,state.zoom*factor));draw();};
  $('image-in').onclick=()=>zoom(1.25);
  $('image-out').onclick=()=>zoom(.8);
  $('image-reset').onclick=()=>{Object.assign(state,{zoom:1,x:0,y:0});draw();};
  $('image-grid').onclick=event=>{state.grid=!state.grid;event.currentTarget.setAttribute('aria-pressed',String(state.grid));draw();};
  for(const id of ['brightness','contrast','crosshair','validity']) $(id).oninput=draw;
  $('time-reset-levels').onclick=()=>{$('brightness').value=$('contrast').value='1';draw();};
  $('viewer-stretch').onchange=()=>{
    if (!sequence) return;
    stretch=$('viewer-stretch').value;
    if(!sequence.frames.some(frame=>frame.linear)) message(status,'This sequence has one display stretch.');
    draw();
  };
  $('study-sequence').onclick=()=>{
    if(!sequence) return;
    if(sequence.kind==='local') {go('lab');return;}
    const chosen=sequence.frames.slice(state.frame,state.frame+24);
    const batch=chosen.length>=3?chosen:sequence.frames.slice(0,24);
    pageState.labSeed=batch.map((frame,index)=>({name:frame.name||sequence.title+' · '+(index+1),
      url:frame.fits||frame.image,date:frame.date,detector:frame.detector,original:frame.source,archive:frame,region:sequence.id,
      grid:sequence.wcs&&key!=='practice'?{ra:sequence.ra,dec:sequence.dec,size:sequence.size}:null}));
    go('lab');
  };
  $('download-image').onclick=()=>{if(sequence) saveFile(sequence.title+' - '+(state.frame+1)+'.png',canvas.toDataURL('image/png'),'image/png');};
  $('movie-gif').onclick=async event=>{
    const button=event.currentTarget,prior=state.frame;stop();button.disabled=true;
    try{
      if(!sequence||sequence.frames.length<2)throw Error('Choose at least two readable images.');
      await exportGif(sequence.frames,async index=>{
        if(!busy())throw Error('Movie closed.');
        const img=loadImage(imageFrom(sequence.frames[index]),'high');
        if(!img)throw Error('An image is unavailable. Remove it before exporting.');
        await img.decode();activate(index);paintScene();return canvas;
      },Number($('speed').value));
    }catch(e){if(busy())message(status,e.message,true);}finally{if(busy()){activate(prior);button.disabled=false;}}
  };
  $('download-sequence').onclick=async ()=>{
    if(!sequence) return;
    const download=$('download-sequence');
    download.disabled=true;
    try {
      const bundle=[];
      for(const frame of sequence.frames) {
        if(!frame.image) {bundle.push(frame);continue;}
        const imageFile=await (async()=>{
        if(frame.image.startsWith('data:')) return frame;
        const blob=await fetch(frame.image).then(r=>{if(!r.ok) throw new Error('Image unavailable');return r.blob();});
        const image=await new Promise(resolve=>{const reader=new FileReader();reader.onload=()=>resolve(reader.result);reader.readAsDataURL(blob);});
        return {...frame,image};
        })();
        bundle.push(imageFile);
      }
      saveFile(sequence.title+' - aligned sequence.json',JSON.stringify({...sequence,frames:bundle},null,2),'application/json');
    } catch {if(busy()) message(status,'Unable to download the sequence.',true);}
    finally {if(busy()) download.disabled=false;}
  };
  stage.addEventListener('wheel',event=>{event.preventDefault();zoom(event.deltaY<0?1.12:.89);},{passive:false});
  stage.addEventListener('pointerdown',event=>{stage.setPointerCapture(event.pointerId);drag=[event.clientX-state.x,event.clientY-state.y,event.clientX,event.clientY];});
  stage.addEventListener('pointerup',event=>{
    if(drag&&Math.hypot(event.clientX-drag[2],event.clientY-drag[3])<4) {
      const box=stage.getBoundingClientRect(),x=event.clientX-box.left,y=event.clientY-box.top;
      const order=$('view-mode').value==='wipe'?Number(sequence.frames.length>1&&x>=box.width*Number($('wipe').value)/100):Number(isSide()&&x>=box.width/2);
      const panel=inspectionPanels.find(value=>value.order===order);
      if(panel) {
        const closest=($('view-mode').value==='wipe'?[]:markers).map(p=>({...p,d:Math.hypot(p.x-x,p.y-y)})).filter(p=>p.d<12).sort((a,b)=>a.d-b.d)[0];
        if(closest) chooseMeasuredSource(closest.id,event.shiftKey);
        const [u,v]=panel.at(x,y),center=panel.frame.grid?[panel.frame.grid.ra,panel.frame.grid.dec]:
          sequence.wcs&&key!=='practice'?[sequence.ra,sequence.dec]:null;
        const sky=center?fieldPoint(center,panel.frame.grid?.size||sequence.size,u,v):null;
        explain.inspect(panel.frame,u,v,sky,changes.residual(panel.frame,u,v));
      }
    }
    drag=null;
  });
  stage.addEventListener('pointercancel',()=>{drag=null;});
  stage.addEventListener('pointermove',event=>{
    if(!sequence) return;
    const rect=stage.getBoundingClientRect();
    state.position=[event.clientX-rect.left,event.clientY-rect.top];
    if(drag&&Math.hypot(event.clientX-drag[2],event.clientY-drag[3])>=4) {state.x=event.clientX-drag[0];state.y=event.clientY-drag[1];}
    if($('crosshair').checked && sequence.wcs){
      const side=['side','temporal','spectral'].includes($('view-mode').value)&&sequence.frames.length>1;
      const width=side?rect.width/2:rect.width, panel=side&&state.position[0]>=width?1:0;
      const extent=Math.min(width,rect.height)*state.zoom;
      const coordinates=coordsFor(-(state.position[0]-width*(panel+.5)-state.x)/extent,(state.position[1]-rect.height/2-state.y)/extent);
      $('scene-label').textContent='RA '+display(coordinates[0],4)+'° · Dec '+display(coordinates[1],4)+'°';
    }
    if(drag || $('crosshair').checked) draw();
  });
  stage.addEventListener('pointerleave',()=>{
    const frame=sequence?.frames[state.frame];
    if(frame) $('scene-label').textContent=tracking?observationLabel(frame,state.frame):dateTime(frame.date);
  });
  function showSequence(value) {
    sequence=value;
    if(value.wcs&&!value.lazy&&key!=='practice') for(const frame of value.frames) {
      frame.investigation??=archiveInvestigation(frame,[value.ra,value.dec],value.size,240);
    }
    const count=sequence.frames.length;
    $('image-grid').disabled=!sequence.wcs;
    $('download-image').disabled=$('download-sequence').disabled=$('time-inspect-center').disabled=!count;
    $('study-sequence').disabled=!count;
    $('time-change').disabled=count<2;
    $('movie-gif').disabled=count<2;
    for(const id of ['previous','play-frames','next','blink','scrub']) $(id).disabled=count<2;
    if(!count) {
      $('scene-label').textContent='Choose images to begin';
      $('time-details').innerHTML='<p class="fine">Add images here or open an investigation in Tracking Lab.</p>';
      if(tracking) syncTrackingControls();
      updateExplanation();draw();
      return;
    }
    $('validity').disabled=!sequence.frames.some(explain.available);
    $('scrub').max=sequence.frames.length-1;
    const observationOptions=sequence.frames.map((frame,i)=>'<option value="'+i+'">'+esc(
      tracking||!frame.date?observationLabel(frame,i):dateTime(frame.date))+'</option>').join('');
    $('reference-frame').innerHTML=observationOptions;
    if(tracking) {
      $('time-observation').innerHTML=observationOptions;
      $('time-observation-control').hidden=$('time-date-control').hidden=false;
      syncTrackingControls();
    }
    state.baseline=Math.min(state.baseline,count-1);
    $('reference-frame').value=state.baseline;
    $('timeline').innerHTML=sequence.frames.map((frame,i)=>'<button type="button" class="frame-button" data-frame="'+i+'">'+(value.lazy?'<span class="track-thumb">'+(i+1)+'</span>':(frame.image?'<img alt="" loading="lazy" decoding="async" src="'+esc(frame.image)+'">':'<span class="track-thumb">'+(i+1)+'</span>'))+esc(frame.date?dateShort(frame.date):'Image '+(i+1))+'<br>'+esc(frame.date?frame.date.slice(11,19)+' UTC':frame.name||'Observation')+'</button>').join('');
    $('timeline').onclick=event=>{
      const button=event.target.closest('button');
      if(!button) return;
      stop();
      const next=Number(button.dataset.frame);
      if(event.shiftKey) {state.baseline=next;$('reference-frame').value=next;message(status,'Reference visit set to '+dateTime(sequence.frames[next].date)+'.');updateExplanation();draw();}
      else activate(next);
    };
    shownIndex=null;
    activate(state.frame);
  }
  function syncTrackingControls() {
    $('time-analyze').disabled=workspace.running||workspace.items.length<3;
    $('time-cancel').hidden=!workspace.running;
    renderTimeCatalogue($,esc);
  }
  if(tracking) {
    const update=()=>showSequence(localSequence());
    $('movie-compact').checked=workspace.pointOnly;
    $('movie-compact').onchange=e=>{workspace.pointOnly=e.target.checked;invalidateTracking();changes.reset();update();};
    $('time-files').onchange=event=>{addFiles([...event.target.files]);event.target.value='';};
    if(solar) $('solar-fits').onchange=$('time-files').onchange;
    const drop=$('time-drop');
    drop.ondragover=event=>{event.preventDefault();drop.classList.add('dragging');};
    drop.ondragleave=()=>drop.classList.remove('dragging');
    drop.ondrop=event=>{event.preventDefault();drop.classList.remove('dragging');addFiles([...event.dataTransfer.files]);};
    $('time-analyze').onclick=()=>{stop();runTracking();};
    $('time-cancel').onclick=()=>cancelTracking();
    $('time-observation').onchange=event=>{stop();activate(Number(event.target.value));};
    $('time-date').onfocus=stop;
    $('time-date').onchange=event=>setObservationTime(sequence?.frames[state.frame]?.id,event.target.value);
    $('time-track-filter').onchange=()=>{renderTimeCatalogue($,esc);draw();};
    $('time-track-search').oninput=()=>renderTimeCatalogue($,esc);
    $('time-track-ids').onchange=$('time-track-paths').onchange=$('time-track-follow').onchange=draw;
    $('time-track-catalogue').onclick=event=>{
      const button=event.target.closest('[data-time-source]');
      if(button) selectSource(button.dataset.timeSource,event.shiftKey);
    };
    $('time-track-details').onclick=event=>{
      const button=event.target.closest('[data-time-visit]');
      if(button) {stop();activate(Number(button.dataset.timeVisit));}
    };
    onClear(subscribeTracking(event=>{
      if(!busy()) return;
      if(event.kind==='dataset') changes.reset();
      if(event.kind==='status') {
        $('time-analyze').disabled=workspace.running||workspace.items.length<3;
        $('time-cancel').hidden=!workspace.running;
        message(status,event.message,event.warning);
        return;
      }
      if(event.kind==='selection') {
        renderTimeCatalogue($,esc);updateExplanation();refreshMeasurements();draw();return;
      }
      if(event.kind==='image') {
        const frame=localSequence().frames.find(item=>item.id===event.id);
        const index=sequence?.frames.findIndex(item=>item.id===event.id);
        if(frame&&index>=0) {sequence.frames[index]=frame;$('validity').disabled=!sequence.frames.some(explain.available);updateExplanation();draw();}
        return;
      }
      const active=workspace.items.findIndex(item=>item.id===workspace.activeId);
      if(active>=0) state.frame=active;
      if(event.kind==='complete'&&event.tracked) $('view-mode').value='trajectory';
      update();
    }));
    const selectedIndex=workspace.items.findIndex(item=>item.id===workspace.activeId);
    if(selectedIndex>=0) state.frame=selectedIndex;
    $('view-mode').value=workspace.tracks.length?'trajectory':'sky';
    syncTrackingControls();
    update();
    if(workspace.items.some(item=>!item.preview&&!item.error)) runTracking('preview');
    return;
  }
  (key==='live' && pageState.liveSequence ? Promise.resolve(pageState.liveSequence) : data(key==='live'?'vesta':key)).then(value=>{
    if(busy()){if(key==='vesta')$('view-mode').value='trajectory';showSequence(value);}
  }).catch(()=>{
    if(!busy()) return;
    const fallback=key==='comet' ? '<a href="https://irsa.ipac.caltech.edu/data/SPHEREx/docs/comet3iatlas/index.html" target="_blank" rel="noreferrer">Browse NASA’s comet observations</a>' : '<a href="#explore">Find pictures in the archive</a>';
    $('time-details').innerHTML='<p class="muted">Pictures for this field are unavailable.</p>'+fallback;
    $('scene-label').textContent='No pictures available';
  });
}

const scoreRows = [['D3 motion only','motion'],['Binary D6 matching','binary'],['Continuous D6 photometry','continuous'],
  ['Off-track contrast · formal','z4'],['Off-track contrast · calibrated','z5']];
function evidence(panel, d6) {
  panel.innerHTML = '<h3>Nine measurements</h3><p class="fine">Each row is a visit. Each column is one of the object’s sky positions. The tinted cells mark where the object was expected.</p>'+
    '<div class="table-scroll"><table class="matrix"><thead><tr><th>Visit</th><th>Position A</th><th>Position B</th><th>Position C</th></tr></thead><tbody>'+
    [0,1,2].map(visit=>'<tr><th scope="row">'+(visit+1)+'</th>'+[0,1,2].map(position=>{
      const cell=d6[position]?.cells?.[visit];
      const ok=cell && !cell.reason && Number(cell.usable_weight_frac) >= .7 && Number(cell.usable_weight_frac) <= 1;
      return '<td><button type="button" data-cell="'+position+','+visit+'" class="'+(visit===position?'on-track':'')+'" aria-pressed="false">'+
        (ok ? display(Number(cell.flux_ujy),0)+' µJy' : 'Unavailable')+'</button></td>';
    }).join('')+'</tr>').join('')+'</tbody></table></div><div id="cell-details" class="notice" aria-live="polite"></div>';
  const show = button => {
    const [position,visit]=button.dataset.cell.split(',').map(Number);
    const cell=d6[position]?.cells?.[visit];
    const weight=cell?.usable_weight_frac;
    const valid = cell && !cell.reason && Number(weight)>=.7 && Number(weight)<=1;
    panel.querySelectorAll('button[data-cell]').forEach(el=>el.setAttribute('aria-pressed',String(el===button)));
    $('cell-details').innerHTML='<strong>Visit '+(visit+1)+' · Position '+['A','B','C'][position]+'</strong>'+
      (valid ? labels([['Flux',display(Number(cell.flux_ujy),2)+' µJy'],['Formal error',display(Number(cell.flux_err_ujy),2)+' µJy'],
        ['Central wavelength',display(Number(cell.cwave_um),4)+' µm'],['Bandwidth',display(Number(cell.cband_um),4)+' µm'],
        ['Usable template weight',display(Number(weight)*100,4)+'%']]) :
        '<p>Unavailable. '+esc(cell?.reason || (cell ? 'Insufficient usable pixels.' : 'No usable measurement was recorded.'))+'</p>'+
        (weight!==null && weight!==undefined ? '<p>Usable template weight '+display(Number(weight)*100,4)+'%. At least 70% is required.</p>' : ''));
  };
  panel.onclick=event=>{const button=event.target.closest('[data-cell]');if(button) show(button);};
  show(panel.querySelector('[data-cell="1,1"]'));
}
function trajectory(node, positions, prediction) {
  if (!positions?.length) return;
  const center = positions[1] || positions[0];
  const point = ([ra,dec])=>[(((ra-center[0]+540)%360)-180)*Math.cos(center[1]*Math.PI/180)*3600,(dec-center[1])*3600];
  const offsets=positions.map(point);
  const predicted=prediction && point(prediction);
  const all=predicted ? [...offsets,predicted] : offsets;
  const minX=Math.min(...all.map(p=>p[0])), maxX=Math.max(...all.map(p=>p[0]));
  const minY=Math.min(...all.map(p=>p[1])), maxY=Math.max(...all.map(p=>p[1]));
  const factor=Math.min(300/Math.max(1,maxX-minX),88/Math.max(1,maxY-minY));
  const place=([x,y])=>[200-(x-(minX+maxX)/2)*factor,62-(y-(minY+maxY)/2)*factor];
  const xy=offsets.map(place);
  const end=predicted && place(predicted);
  node.innerHTML='<svg class="plot" viewBox="0 0 400 133" role="img" aria-label="Sky positions ordered by visit">'+
    '<path d="M20 102V27m0 75h86" fill="none" stroke="#c8b9e1"/>'+
    '<text x="21" y="17" fill="#635484" font-family="sans-serif" font-size="10">North</text><text x="28" y="116" fill="#635484" font-family="sans-serif" font-size="10">East to the left</text>'+
    '<polyline fill="none" stroke="#6440bf" stroke-width="2" points="'+xy.map(p=>p.join(',')).join(' ')+'"/>'+
    (end ? '<path d="M'+xy.at(-1).join(' ')+'L'+end.join(' ')+'" stroke="#9773da" stroke-width="2" stroke-dasharray="3 4"/>'+
      '<circle cx="'+end[0]+'" cy="'+end[1]+'" r="5" fill="white" stroke="#6440bf" stroke-width="2"/>' : '')+
    xy.map(([x,y],i)=>'<circle cx="'+x+'" cy="'+y+'" r="4.5" fill="#6440bf"/><text x="'+(x+7)+'" y="'+(y-6)+'" fill="#482b97" font-family="sans-serif" font-size="11">'+(i+1)+'</text>').join('')+'</svg>';
}

async function selectedFitsFiles(form) {
  const d3=[...form.elements.d3.files];
  const d6=[...form.elements.d6.files];
  const wave=form.elements.wave.files[0];
  const angle=form.elements.angle.files[0];
  if (d3.length!==3 || d6.length!==3 || !wave || !angle) {
    throw new Error('Choose three D3 images, three D6 images, and both calibration maps.');
  }
  const files=[...d3,...d6,wave,angle];
  const mib=1024*1024;
  if (files.some(file=>file.size>96*mib) || files.reduce((total,file)=>total+file.size,0)>565*mib) {
    throw new Error('Use files under 96 MB each and under 565 MB in total.');
  }
  const signatures=await Promise.all(files.map(file=>file.slice(0,9).text()));
  const invalid=signatures.findIndex(signature=>signature!=='SIMPLE  =');
  if (invalid>=0) throw new Error(files[invalid].name+' is not an uncompressed FITS file.');
  return files;
}

function searchFitsInBrowser(files, signal, progress) {
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise((resolve,reject)=>{
    const worker=new Worker('/assets/fits-search-worker.js');
    const finish=(error,payload)=>{
      worker.terminate();
      signal.removeEventListener('abort',cancel);
      if (error) reject(error);
      else resolve(payload);
    };
    const cancel=()=>finish(signal.reason);
    signal.addEventListener('abort',cancel,{once:true});
    worker.onmessage=({data})=>{
      if (data.stage==='progress') progress(data.message);
      else if (data.stage==='complete') finish(null,data.payload);
      else if (data.stage==='error') finish(new Error(data.message));
    };
    worker.onerror=()=>finish(new Error('Couldn’t start the search. Try a current desktop browser.'));
    try { worker.postMessage({files}); }
    catch (error) { finish(error); }
  });
}

const archiveStore='https://nasa-irsa-spherex.s3.amazonaws.com';
const calibratedMaps=[
  '/dr1/spectral_wcs/cal-swcs-v5-2026-191/6/spectral_wcs_D6_spx_cal-swcs-v5-2026-191.fits',
  '/dr1/solid_angle_pixel_map/cal-sapm-v3-2026-191/6/solid_angle_pixel_map_D6_spx_cal-sapm-v3-2026-191.fits',
];
async function fetchScienceFiles(job,form,useArchiveMaps,signal,progress) {
  const products=job.flat().map(frame=>frame.product.replace('/ibe/data/spherex',''));
  const localMaps=[form.elements.wave.files[0],form.elements.angle.files[0]];
  if(!useArchiveMaps&&localMaps.some(file=>!file)) throw new Error('Choose both D6 calibration maps.');
  const assets=[...products,...(useArchiveMaps?calibratedMaps:[])];
  const files=[];
  for(let offset=0;offset<assets.length;offset+=2) {
    progress('Downloading full FITS files '+(offset+1)+'–'+Math.min(offset+2,assets.length)+' of '+assets.length+'…');
    files.push(...await Promise.all(assets.slice(offset,offset+2).map(async path=>{
      const response=await fetch(archiveStore+path,{signal:AbortSignal.any([signal,AbortSignal.timeout(150000)])});
      if(!response.ok) throw new Error('A full FITS file could not be downloaded from NASA’s public archive.');
      const blob=await response.blob();
      if(blob.size>96*1024*1024 || await blob.slice(0,9).text()!=='SIMPLE  =') throw new Error('A downloaded product is not a supported full-frame FITS file.');
      return new File([blob],path.split('/').at(-1),{type:'application/fits'});
    })));
  }
  if(!useArchiveMaps) {
    for(const file of localMaps) if(file.size>96*1024*1024 || await file.slice(0,9).text()!=='SIMPLE  =') throw new Error('Choose compatible uncompressed FITS maps under 96 MB each.');
    files.push(...localMaps);
  }
  if(files.reduce((sum,file)=>sum+file.size,0)>565*1024*1024) throw new Error('Use a set of FITS files under 565 MB in total.');
  return files;
}
function missionLinks(){
  const targets=[
    ['Vesta','Follow the asteroid through the saved observations.','#time?vesta'],
    ['Comet 3I/ATLAS','Inspect positions in the NASA comet sequence.','#time?comet'],
    ['Orion Nebula','Compare infrared detectors at a shared observation time.','#time?orion'],
    ["Barnard’s Star",'Look for proper motion. Historical coordinates require an epoch correction before identifying this fast-moving star.',"Barnard's Star"],
    ['WISE 0855','Investigate this cold brown dwarf. Confirm the source position and wavelength coverage before interpreting its spectrum.','WISE 0855'],
    ['RW Aurigae','Check for brightness changes using separate dates and overlapping wavelengths.','RW Aurigae']];
  return '<details class="panel"><summary>Guided investigations</summary><div class="stack">'+targets.map(([name,task,target])=>{
    const point=fields[target],url=point?'#explore?'+new URLSearchParams({ra:point[0],dec:point[1],collection:'all',auto:'1'}):target;
    return '<section><a class="text-link" href="'+esc(url)+'">'+esc(name)+'</a><p class="fine">'+esc(task)+(point?' Archive coverage and a measurable detection must be checked in this field.':'')+'</p></section>';
  }).join('')+'</div></details>';
}
function discover(page, mode) {
  const reference=mode==='vesta';
  const blind=mode==='blind';
  const local=['127.0.0.1','localhost','[::1]'].includes(location.hostname);
  const archivePairs=mode==='upload'?pageState.verifySeed:null;
  page.innerHTML=heading('Find moving objects','Try the search and see the measurements behind each candidate.')+''+
    '<div class="workspace"><div class="stack"><section class="panel stack"><h2>Choose your data</h2>'+
    '<details id="upload-area"'+(['upload','files'].includes(mode)?' open':'')+'><summary>Choose full-frame FITS images</summary><form class="stack" id="upload-fits"><p class="fine">Choose one D3 and one D6 image for each of three visits, plus the matching D6 calibration maps.</p><a class="button secondary" href="#explore?pick=verify&auto=1">Choose images from NASA</a>'+
    (archivePairs?'<p class="notice">Three DR1 image pairs selected from the NASA archive.</p><a class="text-link" href="#discover?files">Choose from this device instead</a><label class="fine"><input type="checkbox" id="verify-published" checked> Use NASA’s DR1 calibration maps</label>':
    '<label class="field">Three D3 images<input type="file" name="d3" accept=".fits,.fit" multiple required></label><label class="field">Three D6 images<input type="file" name="d6" accept=".fits,.fit" multiple required></label>')+
    '<div class="stack" id="verify-maps"'+(archivePairs?' hidden':'')+'><label class="field">Wavelength map<input type="file" name="wave" accept=".fits,.fit"'+(!archivePairs?' required':'')+'></label><label class="field">Solid-angle map<input type="file" name="angle" accept=".fits,.fit"'+(!archivePairs?' required':'')+'></label></div>'+
    '<p class="fine">'+(local?'Your files are processed by your local Chronosky server.':'Your files stay on this device. A desktop browser works best.')+'</p>'+
    '<button id="run-fits" type="submit" class="button primary">Find moving objects</button></form></details>'+
    '<a class="button secondary" href="#lab">Track sources in PNG, JPEG, WebP or FITS</a>'+btn('Run practice search','run-search','secondary','search')+
    '<details><summary>Watch a demo or view results</summary><div class="stack">'+
    '<a class="text-link" href="#time?practice">Watch the practice field</a><a class="text-link" href="#discover?vesta">Vesta reference measurements</a><a class="text-link" href="#discover?blind">Vesta blind search</a></div></details>'+
    '<div class="notice" id="discovery-status" role="status"></div><button type="button" class="button secondary" id="cancel-search" hidden>Cancel search</button></section><section id="candidate-list" class="panel stack" hidden></section></div>'+
    '<section class="panel stack" id="candidate-detail"><h2>Candidate details</h2><p class="muted">Run a search or open the Vesta measurements to see the evidence here.</p></section></div>';
  const status=$('discovery-status');
  const detail=$('candidate-detail');
  const list=$('candidate-list');
  const generation=pageState.generation;
  const busy=()=>generation===pageState.generation;
  let request;
  let shown;
  onClear(()=>request?.abort());
  function inspect(candidate,index,result) {
    const verified=candidate.scores.z5!==null && candidate.scores.z5!==undefined;
    const velocity=Math.hypot(...candidate.velocity_tangent_arcsec_hour);
    const middle=candidate.d6[1].contrast;
    detail.innerHTML='<div><span class="badge">'+esc(shown.kind==='synthetic'?'Synthetic result':'Blind candidate')+'</span><h2 style="margin-top:8px">Candidate '+(candidate.original_rank || index+1)+'</h2></div>'+
      '<p class="notice '+(verified?'':'warn')+'">'+(verified?'D6 evidence is available. Scores are signed measures of evidence.':'D6 evidence unavailable · '+esc(middle.reason || 'required measurements missing'))+'</p>'+
      labels([['Sky position at visit 2',candidate.positions_deg[1].map(x=>x.toFixed(6)+'°').join(', ')],
        ['Angular speed',display(velocity,2)+' arcsec/hour'],['Motion fit χ²',display(candidate.motion_chi2,3)],['Rank',String(candidate.original_rank || index+1)]])+
      '<div><h3>Path through the sky</h3><div id="candidate-plot"></div><p class="fine">The open circle shows the one-hour prediction from the straight-line fit. Its uncertainty depends on that model.</p>'+
      '<div class="table-scroll"><table><thead><tr><th>Visit</th><th>UTC</th><th>RA</th><th>Dec</th></tr></thead><tbody>'+candidate.positions_deg.map(([ra,dec],i)=>
        '<tr><td>'+(i+1)+'</td><td>'+esc(dateTime(mjdToDate(result.epochs_mjd[i])))+'</td><td>'+ra.toFixed(6)+'°</td><td>'+dec.toFixed(6)+'°</td></tr>').join('')+
      '</tbody></table></div>'+labels([['One-hour prediction',candidate.prediction_deg.map(x=>x.toFixed(6)+'°').join(', ')],
        ['Per-axis model uncertainty',display(candidate.prediction_axis_sigma_arcsec,2)+' arcsec']])+'</div>'+
      '<div id="evidence"></div><div><h3>Middle-visit photometry</h3>'+
      (middle.status==='ok' ? labels([['Stationary flux',display(middle.stationary_ujy)+' µJy'],['Excess flux',display(middle.residual_ujy)+' µJy'],
        ['Formal uncertainty',display(Math.sqrt(middle.formal_var))+' µJy'],['Calibrated uncertainty',display(Math.sqrt(middle.calibrated_var))+' µJy']]) :
        '<p class="muted">Unavailable because the contrast failed its quality checks.</p>')+'</div>'+
      '<div><h3>Evidence scores</h3>'+labels(scoreRows.map(([name,key])=>[name,display(candidate.scores[key],3)]))+'</div>'+
      '<div class="download-row">'+btn('Copy coordinates','copy-candidate')+btn('Save this candidate','save-candidate')+'</div>';
    trajectory($('candidate-plot'),candidate.positions_deg,candidate.prediction_deg);
    evidence($('evidence'),candidate.d6);
    list.querySelectorAll('[data-candidate]').forEach(el=>el.setAttribute('aria-current',String(Number(el.dataset.candidate)===index)));
    $('copy-candidate').onclick=async ()=>{
      const coords=candidate.positions_deg[1].map(x=>x.toFixed(6)).join(', ');
      try { await navigator.clipboard.writeText(coords);message(status,'Coordinates copied.'); }
      catch { message(status,coords); }
    };
    $('save-candidate').onclick=()=>{
      try {localStorage.setItem('orbithunter-investigation',JSON.stringify({kind:shown.kind,index,candidate,epochs:result.epochs_mjd}));message(status,'Candidate saved on this device.');}
      catch {message(status,'Unable to save on this device. Export the results instead.',true);}
    };
  }
  function show(payload) {
    shown=payload;
    if (payload.kind!=='blind') pageState.discovery=payload;
    const result=payload.result;
    const rows=result.candidates;
    list.hidden=false;
    list.innerHTML='<h2>'+esc(payload.title)+'</h2><p class="fine">'+(result.candidate_count ? 'Showing '+rows.length+' of '+result.candidate_count.toLocaleString() : rows.length)+' proposed paths · '+(payload.kind==='synthetic'?'Computer-generated field':payload.kind==='blind'?'Archive observations':'Uploaded data')+'</p>'+(payload.reference_evaluation ? '<p class="fine">No path matched all three known Vesta positions within 6 arcseconds. The list shows top-ranked candidates and a sample with unavailable D6 evidence.</p>' : '')+
      '<div class="candidate-buttons">'+rows.map((row,i)=>'<button type="button" class="button" data-candidate="'+i+'">Candidate '+(row.original_rank || i+1)+'<span class="fine">'+
        (row.scores.z5===null?'D6 unavailable':'Z5 '+display(row.scores.z5,2))+'</span></button>').join('')+'</div>'+
      '<div class="download-row">'+btn('Export JSON','export-json','','download')+btn('Export CSV','export-csv')+'</div>';
    list.onclick=event=>{
      const button=event.target.closest('button[data-candidate]');
      if(button) inspect(rows[Number(button.dataset.candidate)],Number(button.dataset.candidate),result);
    };
    $('export-json').onclick=()=>saveFile('orbithunter-candidates.json',JSON.stringify(payload,null,2),'application/json');
    $('export-csv').onclick=()=>saveFile('orbithunter-candidates.csv',
      'rank,visit2_ra_deg,visit2_dec_deg,motion_chi2,angular_speed_arcsec_hour,motion,binary,continuous,z4,z5\n'+
      rows.map((row,i)=>[row.original_rank || i+1,...row.positions_deg[1],row.motion_chi2,Math.hypot(...row.velocity_tangent_arcsec_hour),
        ...scoreRows.map(([,key])=>row.scores[key]??'')].join(',')).join('\n'),'text/csv');
    if(rows.length) inspect(rows[0],0,result);
    else detail.innerHTML='<h2>No candidates found</h2><p class="muted">No series of three detections satisfied the motion constraints.</p>';
  }
  function mjdToDate(value) { return new Date(Math.round((value-40587)*86400000)).toISOString(); }
  async function start(search,practice=false) {
    request?.abort();
    request=new AbortController();
    const current=request;
    function working(active) {
      $('run-search').disabled=active;
      $('run-fits').disabled=active;
      $('cancel-search').hidden=!active;
      $('upload-fits').querySelectorAll('input').forEach(input=>{input.disabled=active;});
    }
    working(true);
    const progress=text=>{if(busy() && request===current && !current.signal.aborted) message(status,text);};
    progress(practice?'Searching the practice field…':'Checking your FITS files…');
    try {
      const payload=await search(current.signal,progress);
      if(!busy() || request!==current || current.signal.aborted) return;
      show(payload);
      message(status,'Search complete. Select a candidate to inspect the evidence.');
    } catch(error) {
      if(busy() && request===current) {
        if(current.signal.aborted) {message(status,'Search cancelled.');return;}
        if(practice) {
          list.hidden=false;
          list.innerHTML='<h2>Saved practice results</h2><p class="fine">Browse a previous run when the search server is unavailable.</p>'+btn('Open saved results','saved-practice');
          $('saved-practice').onclick=()=>data('practice-results').then(result=>{if(busy()) show(result);});
        }
        message(status,error.message,true);
      }
    } finally {if(busy() && request===current) working(false);}
  }
  if(archivePairs) $('verify-published').onchange=event=>{
    $('verify-maps').hidden=event.target.checked;
    $('upload-fits').elements.wave.required=!event.target.checked;
    $('upload-fits').elements.angle.required=!event.target.checked;
  };
  $('cancel-search').onclick=()=>request?.abort();
  $('run-search').onclick=()=>start(signal=>json('/api/search/synthetic',{method:'POST',signal}),true);
  $('upload-fits').onsubmit=event=>{
    event.preventDefault();
    const form=event.currentTarget;
    const body=local&&!archivePairs?new FormData(form):null;
    const published=archivePairs&&$('verify-published').checked;
    start(async (signal,progress)=>{
      if(archivePairs) {
        const files=await fetchScienceFiles(archivePairs,form,published,signal,progress);
        return searchFitsInBrowser(files,signal,progress);
      }
      const files=await selectedFitsFiles(form);
      if (!local) return searchFitsInBrowser(files,signal,progress);
      progress('Searching your three visits. Full-size images may take several minutes.');
      return json('/api/search/fits',{method:'POST',body,signal});
    });
  };
  if(reference) Promise.all([data('vesta-audit'),data('vesta')]).then(([audit,field])=>{
    if(!busy()) return;
    detail.innerHTML='<div><span class="badge">Known object</span><h2 style="margin-top:8px">Vesta reference</h2></div>'+
      '<p class="notice warn">D6 evidence unavailable. Some on-track pixels failed quality checks, including visit 2 at position B.</p>'+
      '<div><h3>Reference positions</h3><div id="candidate-plot"></div><p class="fine">These positions are supplied for the known asteroid. The blind search has its own candidate list.</p></div>'+
      '<div id="evidence"></div><div class="actions"><a class="button secondary" href="#time?vesta">Watch Vesta</a>'+btn('Export measurements','export-audit','','download')+'</div>';
    trajectory($('candidate-plot'),field.reference_positions);
    evidence($('evidence'),['A','B','C'].map(k=>audit[k]));
    $('export-audit').onclick=()=>saveFile('vesta-reference-evidence.json',JSON.stringify(audit,null,2),'application/json');
  }).catch(error=>{if(busy()) message(status,error.message,true);});
  else if(blind) data('vesta-candidates').then(value=>{if(busy()) show(value);}).catch(()=>{
    if(busy()) message(status,'The blind-search export is unavailable. You can inspect the supplied Vesta reference measurements.',true);
  });
  else if(pageState.discovery) show(pageState.discovery);
  else {
    try {
      const saved=JSON.parse(localStorage.getItem('orbithunter-investigation')||'null');
      if(saved) {
        list.hidden=false;
        list.innerHTML='<h2>Saved on this device</h2><p class="fine">Candidate '+(saved.index+1)+'</p>'+btn('Open saved candidate','open-saved');
        $('open-saved').onclick=()=>{
          shown=saved;
          inspect(saved.candidate,saved.index,{epochs_mjd:saved.epochs});
        };
      }
    } catch {}
  }
}

const bar = (label,value) => '<div class="bar"><span>'+esc(label)+'</span><div class="bar-track"><div class="bar-fill" style="--fill:'+value+'%"></div></div><strong>'+value+'%</strong></div>';
function controlChart(sites, mode, type) {
  const rows=sites.filter(site=>type==='all'||type===site.type);
  if(mode==='variance') {
    const x=Math.max(...rows.map(site=>Math.abs(site.estimated_flux)));
    const y=Math.max(...rows.map(site=>site.extra_sigma));
    return '<svg class="plot" viewBox="0 0 520 155" role="img" aria-label="Extra uncertainty by estimated flux">'+
      '<path d="M45 15v105h448" fill="none" stroke="#a99bc7"/>'+
      rows.map(site=>'<circle cx="'+(45+440*Math.abs(site.estimated_flux)/x)+'" cy="'+(120-98*site.extra_sigma/y)+'" r="3.2" opacity=".6" fill="'+(site.type==='star'?'#6037bc':'#b3609b')+'"/>').join('')+
      '<text x="45" y="140" fill="#51436d" font-size="11">0 µJy</text><text x="434" y="140" fill="#51436d" font-size="11">'+Math.round(x)+' µJy</text>'+
      '<text x="8" y="18" fill="#51436d" font-size="11">'+Math.round(y)+'</text></svg>'+
      '<p class="fine">Absolute stationary flux on the horizontal axis. Extra uncertainty in µJy on the vertical axis. Purple marks stars and pink marks blank fields.</p>';
  }
  const edges=[-5,-4,-3,-2,-1,0,1,2,3,4,5];
  const keys=['formal','calibrated'];
  const bins=keys.map(key=>{
    const counts=Array(edges.length+1).fill(0);
    rows.forEach(site=>{const i=edges.findIndex(edge=>site[key]<edge);counts[i<0?edges.length:i]++;});
    return counts;
  });
  const highest=Math.max(1,...bins.flat());
  return '<svg class="plot" viewBox="0 0 520 155" role="img" aria-label="Formal and calibrated scores for '+rows.length+' held-out sites">'+
    '<path d="M45 15v105h448" fill="none" stroke="#a99bc7"/>'+
    bins.map((series,item)=>series.map((count,i)=>'<rect x="'+(49+i*36+item*13)+'" y="'+(120-98*count/highest)+'" width="12" height="'+(98*count/highest)+'" fill="'+(item?'#6440bf':'#b985c1')+'"/>').join('')).join('')+
    '<text x="48" y="140" fill="#51436d" font-size="11">Below −5</text><text x="247" y="140" fill="#51436d" font-size="11">0</text><text x="435" y="140" fill="#51436d" font-size="11">5 or higher</text>'+
    '<text x="17" y="18" fill="#51436d" font-size="11">'+highest+'</text></svg>'+
    '<p class="fine">'+rows.length+' held-out sites. Pink shows formal scores and purple shows calibrated scores. A score is a signed measure of excess light.</p>';
}
function research(page) {
  page.innerHTML=heading('Research','See how we tested the search, what it recovered and where the evidence is limited.')+''+
    '<div class="articles"><section class="panel stack wide"><div><span class="badge">Reported by the project author</span><h2 style="margin-top:8px">Moving-object benchmark</h2>'+
    '<p>At a fixed score threshold of 3.5. The author reported 67 held-out stars, 100 held-out blanks, and 100 blinded synthetic tracks at seven times the pre-injection formal uncertainty. The original benchmark export was unavailable.</p></div>'+
    '<div class="table-scroll"><table><thead><tr><th>Method</th><th>Stellar false positives</th><th>Injection recovery</th></tr></thead><tbody>'+
    '<tr><td>D3 motion only</td><td>Unavailable</td><td>Unavailable</td></tr><tr><td>Binary D6 matching</td><td>Unavailable</td><td>Unavailable</td></tr>'+
    '<tr><td>Continuous D6 photometry</td><td>89.6%</td><td>Unavailable</td></tr><tr><td>Off-track correction</td><td>3.0%</td><td>100 / 100</td></tr>'+
    '<tr><td>Calibrated correction</td><td>0 / 67</td><td>98 / 100</td></tr></tbody></table></div>'+
    '<div class="stat-bars" aria-label="Reported recovery at the fixed threshold">'+bar('Off-track correction',100)+bar('Calibrated correction',98)+'</div>'+
    '<p class="fine">Zero false positives were observed among the 67 held-out stars. Across new fields, the false-positive rate is still unknown. Matched 80% recall results are unavailable.</p></section>'+
    '<section class="panel stack"><h2>Reported 95% coverage</h2><p>The interval held the expected value this often in the original benchmark.</p><div class="stat-bars">'+bar('Before calibration',82)+bar('After calibration',95.2)+'</div></section>'+
    '<section class="panel stack"><h2>Independent control refit</h2><div id="refit-stats" class="stack"><p>Loading control data…</p></div><a class="text-link" href="/assets/controls.csv" download>Download control measurements</a></section>'+
    '<section class="panel stack wide"><h2>Held-out control measurements</h2><div class="field-row"><label class="field">Sites<select id="control-type"><option value="all">All sites</option><option value="star">Stars</option><option value="blank">Blank sky</option></select></label><label class="field">Measure<select id="control-mode"><option value="score">Score distribution</option><option value="variance">Flux and extra uncertainty</option></select></label></div><div id="control-plot"><p class="muted">Loading control measurements…</p></div></section>'+
    '<section class="panel stack"><h2>Software regression</h2><div id="regression-stats" class="stack"><p>Loading test data…</p></div><a href="#discover">Run the practice search</a></section>'+
    '<section class="panel stack"><h2>What still needs testing</h2><p>Calibration transfer to new sky fields remains unvalidated. Crowded fields, saturated sources, blends and non-linear motion can weaken or prevent a match. A blind discovery of an independent, unsaturated asteroid has yet to be established.</p><a href="#about">Read how it works</a></section></div>';
  const generation=pageState.generation;
  data('control-distributions').then(sites=>{
    if(generation!==pageState.generation) return;
    const plot=()=>$('control-plot').innerHTML=controlChart(sites,$('control-mode').value,$('control-type').value);
    $('control-mode').onchange=plot;$('control-type').onchange=plot;plot();
  }).catch(()=>{if(generation===pageState.generation) $('control-plot').textContent='Control measurements are unavailable.';});
  data('control-refit').then(refit=>{
    if(generation!==pageState.generation) return;
    $('refit-stats').innerHTML='<p>This separate fit used '+refit.heldout_formal.n+' held-out sites after quality screening.</p><div class="stat-bars">'+
      bar('Formal coverage',refit.heldout_formal.coverage_95*100)+bar('Calibrated coverage',refit.heldout_calibrated.coverage_95*100)+'</div>'+
      '<a class="text-link" href="/assets/control-refit.json" download>Download the refit</a>';
  }).catch(()=>{if(generation===pageState.generation) $('refit-stats').textContent='Control refit data are unavailable.';});
  data('practice-results').then(({metrics})=>{
    if(generation!==pageState.generation) return;
    $('regression-stats').innerHTML='<p>The packaged Python regression recovered <strong>'+metrics.candidate_generation.recovered+' of '+metrics.candidate_generation.total_truth+
      ' planted movers</strong> from synthetic FITS frames. The fields and experiment differ from the 100-injection benchmark.</p>';
  }).catch(()=>{if(generation===pageState.generation) $('regression-stats').textContent='Regression results are unavailable.';});
}

function about(page) {
  page.innerHTML=heading('How Chronosky works','From a picture of the sky to a path you can investigate.')+
    '<div class="articles"><section class="panel prose"><h2>See the sky in infrared</h2><p>NASA’s SPHEREx mission records infrared light at many wavelengths. Chronosky brings repeated pictures onto one coordinate grid so you can see what stays put and what changes.</p><p>A source can look brighter in a different wavelength. The Time Machine lists the detector band for that reason.</p><p><a href="https://irsa.ipac.caltech.edu/spherex-archive-documentation/spherex-data-access/" target="_blank" rel="noreferrer">SPHEREx archive documentation</a> · <a href="https://www.ipac.caltech.edu/doi/10.26131/IRSA678" target="_blank" rel="noreferrer">DR1 spectral images</a></p></section>'+
    '<section class="panel prose"><h2>Check what stays still</h2><p>Three unrelated stars can line up like a moving object. Chronosky first proposes short paths with detector D3, then checks the same positions at all three dates using detector D6. Persistent light can explain an apparent sighting.</p><p>Use the nine measurements below to see how the checks work. The examples come from the known Vesta field.</p><div id="about-evidence"></div></section>'+
    '<section class="panel prose wide"><h2>The calculation</h2><p>At a fixed sky position, let F be the three measured fluxes, λ the wavelengths and c the contrast weights. The weight for the visit of interest is one. All weights sum to zero, and their wavelength-weighted sum is also zero. This removes constant or locally linear stationary light.</p>'+
    '<p><strong>Excess light</strong> R = cᵀF</p><p><strong>Extra variance model</strong> Dᵢⱼ = (α₀ + βF²<sub>scene</sub>) |λᵢ − λⱼ|</p>'+
    '<p><strong>Calibrated score</strong> Z5 = (cᵀF) / √(cᵀVc − ½cᵀDc)</p><p>V represents formal photometry variance. The packaged engine uses α₀ = 507100 and β = 8.4144 in its microjansky-based model. Z5 describes the signed excess relative to the estimated uncertainty. These methods use established photometry and fitting techniques.</p>'+
    '<details><summary>Plain-language terms</summary><p><strong>Visit</strong> is one time SPHEREx looked at a field. <strong>Detector</strong> is the part of the instrument recording a band of wavelengths. <strong>FITS</strong> is a science image format with data and coordinate information. <strong>WCS</strong> maps image pixels to sky coordinates. <strong>ICRS</strong> is the standard sky coordinate frame used here.</p></details></section></div>';
  const generation=pageState.generation;
  data('vesta-audit').then(audit=>{if(generation===pageState.generation) evidence($('about-evidence'),['A','B','C'].map(k=>audit[k]));}).catch(()=>{});
}
fillIcons();
$('menu').onclick=()=>{const open=$('nav').classList.toggle('open');$('menu').setAttribute('aria-expanded',String(open));};
window.addEventListener('hashchange',()=>{if(location.hash!=='#main') render();});
render();
