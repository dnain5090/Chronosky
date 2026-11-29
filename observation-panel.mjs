import {investigationNotebook} from './investigation-notes.mjs';
import {bandRanges,bitsFor,flagDocumentation,identifyField,nasaDocumentation,tangentPoint} from './observation-context.mjs';
import {alignmentResidual,brightnessDifference,elapsedSeconds,flagSummary,overlapCoverage,qualityClass,sampleAt,spectralComparison} from './observation-analysis.mjs';
import {measuredDisplacement,sourceColor} from './tracking-overlay.mjs';
import {assessSource} from './observation-changes.mjs';

const finite=Number.isFinite;
const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num=(value,places=2)=>finite(value)?value.toFixed(places):'Unavailable';
const percentage=fraction=>num(fraction*100,1)+'%';
const coord=center=>center?.length===2&&center.every(finite)?'RA '+num(center[0],5)+'° · Dec '+num(center[1],5)+'°':'Sky coordinates unavailable';
const stamp=date=>Number.isFinite(Date.parse(date))?date.slice(0,10)+' '+date.slice(11,19)+' UTC':'Unavailable';
const summary=(a,b)=>'<div><dt>'+esc(a)+'</dt><dd>'+esc(b)+'</dd></div>';
const link=(text,url)=>{const href=https(url);return href?'<a class="text-link" href="'+esc(href)+'" target="_blank" rel="noreferrer">'+esc(text)+'</a>':'';};
function https(value) {
  try {const url=new URL(value);return url.protocol==='https:'?url.href:null;} catch {return null;}
}
let advanced=false;
const requests=new Map(),maps=new WeakMap();
const colors=[[0,0,0,0],[204,96,240,161],[254,139,57,195],[77,196,251,170],[255,222,98,113]];
const legends=['Unavailable or excluded','Overflow or bloom','Lost measurement','Other flagged pixel'];

export function qualityLegend() {
  return '<div class="quality-legend" aria-label="Quality legend">'+legends.map((text,i)=>
    '<span><i class="quality-swatch quality-'+(i+1)+'" aria-hidden="true"></i>'+text+'</span>').join('')+'</div>';
}

function remember(key,work) {
  if(requests.has(key)) return requests.get(key);
  const promise=work().catch(()=>{requests.delete(key);return null;});
  requests.set(key,promise);
  if(requests.size>16) requests.delete(requests.keys().next().value);
  return promise;
}

export function observationData(frame) {
  if(!frame?.investigation) return Promise.resolve(null);
  return remember(frame.investigation,async ()=>{
    const response=await fetch(frame.investigation,{signal:AbortSignal.timeout(24000)});
    if(!response.ok) throw Error('Observation details unavailable');
    const {planes,...meta}=await response.json();
    const bytes=value=>Uint8Array.from(atob(value),c=>c.charCodeAt(0));
    for(const [name,value] of Object.entries(planes)) {
      const {buffer}=bytes(value);
      meta[name]=name==='status'?new Uint8Array(buffer):name==='flags'?new Uint32Array(buffer):new Float32Array(buffer);
    }
    return meta;
  });
}
function savedMask(url) {
  if(!url) return Promise.resolve(null);
  return remember(url,async()=>{
    const image=new Image();
    image.src=url;
    await image.decode();
    const canvas=document.createElement('canvas');
    const width=canvas.width=image.naturalWidth,height=canvas.height=image.naturalHeight;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.drawImage(image,0,0);
    const rgba=ctx.getImageData(0,0,width,height).data;
    return {width,height,status:Uint8Array.from({length:width*height},(_,i)=>rgba[i*4]>127?2:0),saved:true};
  });
}
function maskCanvas(data) {
  if(!data) return null;
  if(maps.has(data)) return maps.get(data);
  const canvas=document.createElement('canvas');
  const width=canvas.width=data.width,height=canvas.height=data.height;
  const context=canvas.getContext('2d'),image=context.createImageData(width,height);
  for(let i=0;i<width*height;i++) {
    const style=data.classes?.[i]??qualityClass(data.status[i],data.flags?.[i],data.flag_schema);
    if(!style) continue;
    const shade=colors[style], hatch=((i%width)+Math.floor(i/width))%7;
    image.data.set([shade[0],shade[1],shade[2],hatch<3?shade[3]:Math.round(shade[3]*.56)],i*4);
  }
  context.putImageData(image,0,0);
  maps.set(data,canvas);
  return canvas;
}

function formatElapsed(seconds) {
  if(seconds===null) return 'Unavailable';
  if(seconds<60) return num(seconds,0)+' s';
  if(seconds<3600) return num(seconds/60,1)+' min';
  if(seconds<86400) return num(seconds/3600,2)+' h';
  return num(seconds/86400,2)+' days';
}
const band=value=>value?.length===2&&value.every(finite)?value.map(v=>num(v,2)).join('–')+' µm':'Unavailable';
const wave=value=>value?.wavelength>0?num(value.wavelength,3)+' µm':'Unavailable';
const bandwidth=value=>value?.bandwidth>0?num(value.bandwidth,3)+' µm':'Unavailable';
const valueText=p=>finite(p?.value)?num(p.value,p.relative?3:4)+' '+(p.unit||(p.relative?'relative display intensity':'file units')):'Unavailable';

function spectrumMarkup(left,right,a,b,selected) {
  if(!left?.detector&&!right?.detector&&!a?.wavelength&&!b?.wavelength) return '';
  const marker=(data,label)=>{
    if(!(data?.wavelength>=.7&&data.wavelength<=5.05)) return '';
    const position=(data.wavelength-.7)/4.35*100;
    return '<span class="spectrum-marker" style="left:'+position+'%" title="'+esc(label)+'">'+esc(label[0])+'</span>';
  };
  return '<div class="spectrum"><strong>Infrared wavelengths</strong><div class="spectrum-scale"><div class="spectrum-bands">'+
    bandRanges.map((range,i)=>'<button type="button" class="spectrum-band band-'+(i+1)+'" data-band="'+(i+1)+'" aria-pressed="'+(selected===i+1)+'" title="D'+(i+1)+' · '+band(range)+'" style="left:'+((range[0]-.7)/4.35*100)+'%;width:'+((range[1]-range[0])/4.35*100)+'%">D'+(i+1)+'</button>').join('')+
    '</div>'+marker(a,'A · '+wave(a))+marker(b,'B · '+wave(b))+'</div><div class="spectrum-axis"><span>0.7 µm</span><span>5.05 µm</span></div>'+
    '<p class="fine">'+(selected?'Detector D'+selected+' spans '+band(bandRanges[selected-1])+'. A single exposure samples a narrow range at each position.':'Select a detector to see its nominal infrared range.')+
    ((a?.wavelength>0||b?.wavelength>0)?' Markers show the effective wavelengths at the sampled point.':'')+'</p></div>';
}
function positionHistory(track,frames,index,otherIndex) {
  if(!track) return '';
  const {summary:s}=track,hit=track.hits[index],unknown=s.code==='Ambiguous association';
  const assessment=assessSource(track,frames);
  const path=unknown?'The association is ambiguous. The measured detections do not establish a trajectory.':
    s.code==='Moving-object candidate'?'The linked positions show a motion pattern above the alignment tolerance. This is a candidate, pending independent confirmation.':
    'Review the measured visits and association labels below. Missing detections interrupt the history.';
  const displacement=!unknown&&s.displacement!=null?num(s.displacement)+' reference px'+(s.skyDistance!=null?' · '+num(s.skyDistance)+' arcsec':''):'Unavailable';
  const paired=otherIndex>=0?measuredDisplacement(track,otherIndex,index,frames):null;
  const prev=track.hits[otherIndex];
  const relative=paired&&prev?.relativeFlux>0&&hit?.relativeFlux>0?(hit.relativeFlux/prev.relativeFlux-1)*100:null;
  return '<section class="obs-block"><h3><span class="source-swatch" style="background:'+sourceColor(track.id)+'"></span>'+esc(track.id)+'</h3><p>'+esc(path)+'</p><dl class="obs-facts">'+
    summary('Classification',assessment.code)+summary('Measured visits',s.count+' of '+track.hits.length)+summary('Track displacement',displacement)+
    (paired?summary('Displacement in this pair',num(paired.pixels)+' reference px'+(paired.arcsec!=null?' · '+num(paired.arcsec)+' arcsec':'')):'')+
    (relative!==null?summary('Relative source signal change',(relative>=0?'+':'')+num(relative,1)+'% · apparent'):'')+
    (assessment.tolerance!=null?summary('Positional tolerance',num(assessment.tolerance)+' reference px'):'')+
    (assessment.fraction!=null?summary('Possible brightness change',num(100*assessment.fraction,1)+'% · aperture noise estimate '+num(assessment.strength,1)+'σ'):'')+
    (advanced?summary('Alignment tolerance',num(s.uncertainty)+' px')+summary('Median match residual',s.matchError!=null?num(s.matchError)+' px':'Unavailable')+
      (hit?(hit.sky?summary('Source position (ICRS)',coord(hit.sky)):'')+summary('Aperture signal',num(hit.flux,4)+(hit.measurement?.unit?' '+hit.measurement.unit+' summed over pixels':''))+summary('Detection S/N',num(hit.quality,1)):''):'')+
    '</dl><p class="fine">'+esc(assessment.note)+'</p><details><summary>Source observation history</summary><ul class="obs-history">'+track.hits.map((p,i)=>
      '<li>Visit '+(i+1)+' · '+esc(stamp(frames[i]?.date))+' · '+esc(p?.association||(track.alternatives?.[i]?.length?'Ambiguous match':'Missing'))+
      (p?' · '+num(p.nativeX,1)+', '+num(p.nativeY,1)+' px'+(advanced&&p.sky?' · '+esc(coord(p.sky)):''):'')+'</li>').join('')+'</ul></details></section>';
}

export function archiveInvestigation(frame,center,size,pixels) {
  if(/^\/api\/vesta-science\/[012]$/.test(frame.investigation||''))return frame.investigation;
  try {
    const original=new URL(frame.original||frame.source);
    if(original.origin!=='https://irsa.ipac.caltech.edu'||!original.pathname.startsWith('/ibe/data/spherex/')) return null;
    return '/api/frame?'+new URLSearchParams({product:original.pathname,ra:center[0],dec:center[1],size,
      view:'investigation',...(pixels?{pixels}:{} )});
  } catch {return null;}
}

export function mountObservation(host,{redraw=()=>{},inspectLocal=()=>Promise.resolve(null),compareLocal=()=>Promise.resolve(null),brief=()=>{}}={}) {
  let config={},pixel=null,pick=null,revision=0,timer,inspecting=false,bandFocus=null,residualPixel=null;
  const datasets=new Map(),offline=new Map(),comparisons=new Map();
  const overlay=(frame)=>maskCanvas(datasets.get(frameKey(frame))||frame?.preview?.qualityMap||offline.get(frameKey(frame)));
  const frameKey=frame=>frame?.investigation||frame?.id||frame?.image;
  const raw=frame=>datasets.get(frameKey(frame));
  const coverage=frame=>raw(frame)||offline.get(frameKey(frame))||frame?.preview?.qualityMap;
  const pickCenter=frame=>sampleAt(raw(frame),.5,.5)||frame?.preview?.centerSample;
  const comparisonKey=()=>config.left&&config.frame&&config.left.id!==config.frame.id&&config.left.preview&&config.frame.preview&&
    !config.left.investigation&&!config.frame.investigation?config.left.id+'|'+config.frame.id:null;
  const load=async()=>{
    const token=revision;
    const frames=[config.frame,config.left].filter(Boolean);
    const updates=frames.flatMap(frame=>{
      const key=frameKey(frame);
      const jobs=[];
      if(frame.mask&&!offline.has(key)&&!datasets.has(key)) jobs.push(savedMask(frame.mask).then(data=>{
        offline.set(key,data);
        if(token===revision) {render();redraw();}
      }));
      if(frame.investigation&&!datasets.has(key)) jobs.push(observationData(frame).then(data=>datasets.set(key,data)));
      return jobs;
    });
    const pair=comparisonKey();
    if(pair&&!comparisons.has(pair)) {
      const request=compareLocal(config.left.id,config.frame.id);
      comparisons.set(pair,null);
      updates.push(request.then(value=>{
        if(value) comparisons.set(pair,value);
        else comparisons.delete(pair);
      }));
    }
    await Promise.all(updates);
    for(const store of [datasets,offline,comparisons]) while(store.size>8) store.delete(store.keys().next().value);
    if(token!==revision) return;
    render();
    redraw();
  };
  function investigate(frame,x,y,sky,residual=null) {
    if(x<0||y<0||x>=1||y>=1) return;
    const key=frameKey(frame);
    pick={key,x,y,sky};residualPixel=residual;
    const data=raw(frame),mask=offline.get(key);
    pixel=sampleAt(data||mask,x,y);
    if(pixel) pixel.sky=sky;
    inspecting=!data;
    render();
    const requested=pick;
    if(data) return;
    const measurement=frame.investigation?observationData(frame).then(value=>sampleAt(value,x,y)):
      frame.preview||frame.id?inspectLocal(frame.id,x,y):Promise.resolve(null);
    measurement.then(value=>{
      if(pick!==requested) return;
      inspecting=false;
      if(value) pixel={...value,sky:value.sky||sky};
      render();
    });
  }
  function render() {
    const {frame,left,center,known,track,frames=[],index=-1,otherIndex=-1,referencePoints,verification}=config;
    const localPair=comparisons.get(comparisonKey());
    const alignment=config.alignment||localPair?.alignment;
    if(!frame&&!center) {
      brief('');
      host.innerHTML='<h2>Understand This Observation</h2><p class="muted">Select an observation to see its measurements and context.</p>';
      return;
    }
    const current=raw(frame),previous=raw(left),sample=pick?.key===frameKey(frame)&&pixel;
    const assessment=track?assessSource(track,frames):null;
    const sourceText=assessment?track.id+' · '+assessment.code+
      (Number.isFinite(assessment.displacement)?' · '+num(assessment.displacement)+' reference px':''):'';
    const pixelText=residualPixel?'Residual '+num(residualPixel.value,4)+' '+residualPixel.unit:
      pixel?'Pixel '+pixel.x+', '+pixel.y+' · '+(pixel.status?flagSummary(pixel)[0]:valueText(pixel)):
      inspecting?'Reading pixel…':'';
    brief([sourceText,pixelText].filter(Boolean).join(' · '));
    const selectedBand=bandFocus||frame?.detector||null;
    const position=center||frame?.grid&&[frame.grid.ra,frame.grid.dec]||current?.center||frame?.preview?.center;
    const region=identifyField(position,known||frame?.region);
    const meta=current||frame?.preview||{};
    const a=track?.hits[otherIndex]?.measurement||pickCenter(left);
    const b=sample||track?.hits[index]?.measurement||pickCenter(frame);
    const date=frame?.date??meta.date;
    const detector=frame?.detector??meta.detector;
    const hasPair=Boolean(frame&&left&&frameKey(frame)!==frameKey(left));
    const compareSample=hasPair&&alignment?.common&&sample?sampleAt(previous,pick.x,pick.y):a;
    const spectral=hasPair?spectralComparison(left,frame,compareSample,b):null;
    const incompatible=spectral&&['different','detectors','partial'].includes(spectral.kind);
    const elapsed=hasPair?elapsedSeconds(left.date,date):null;
    const overlap=hasPair?localPair?.overlap||overlapCoverage(coverage(left),coverage(frame),alignment):null;
    const brightness=hasPair?localPair?.brightness||brightnessDifference(previous,current,alignment?.common):null;
    const residual=hasPair?localPair?.residual||alignmentResidual(previous,current,alignment?.common):null;
    const measured=hasPair&&track?measuredDisplacement(track,otherIndex,index,frames):null;
    const sameDetector=left?.detector&&detector?left.detector===detector:null;
    const imageQuality=frame?.valid??meta.valid;
    const referenceShift=hasPair&&referencePoints?.every(p=>p?.length===2&&p.every(finite))?
      measuredDisplacement({summary:{},hits:referencePoints.map(sky=>({x:0,y:0,aligned:true,sky}))},0,1,[]):null;
    const spectralText={overlap:'Bands overlap at the sampled location',partial:'Only a small overlap at the sampled location',
      different:'Bands do not overlap at the sampled location',detectors:'Different nominal detector ranges',unknown:'Local wavelength compatibility is unavailable'};
    const poorAstrometry=[meta.headers?.FINAST,(previous||left?.preview)?.headers?.FINAST].some(value=>value>0);
    const canCompare=hasPair&&elapsed>0&&overlap?.fraction>=.1&&alignment&&!poorAstrometry&&
      spectral?.kind==='overlap'&&sameDetector===true&&!(residual?.error>1.5);
    const synthetic=(known||frame?.region)==='practice';
    const interpretation=hasPair?(canCompare?'These visits support a visual temporal comparison in their shared usable area. Confirm changes with calibrated measurements and uncertainty.':
      incompatible?'Use this pair to compare wavelength appearance. The data do not isolate change over time.':
      'A meaningful time comparison needs two dates, reliable alignment, shared usable coverage and compatible wavelengths. One or more of those checks is incomplete.'):
      'A single image records how this part of the sky appeared in this observation.';
    const cause=hasPair?(incompatible?'Different wavelengths can make the same source look brighter, fainter or shaped differently.':
      'Pointing, detector response, background light, the display stretch and image quality can affect appearance.'):
      'The display stretch and colour map can make faint structure easier to see.';
    const original=frame?.original||frame?.source;
    const title=region?.name||(position?'Sky field at '+coord(position):frame?.name||'Unidentified image');
    const changes=measured?'The selected source shifts '+num(measured.pixels)+' reference px.':
      brightness?'The median pixel difference in the usable overlap is '+num(brightness.difference,4)+' '+brightness.unit+'.':
      referenceShift?'The supplied reference positions are separated by '+num(referenceShift.arcsec)+' arcsec.':
      hasPair?'Position or brightness changes have not been measured for this pair.':'Select a second observation to compare appearances.';
    const fieldContext=region?
      '<p>'+esc(region.background)+'</p><p><strong>Why study it?</strong> '+esc(region.research)+(region.infrared?' '+esc(region.infrared):'')+'</p>':
      '<p class="muted">'+(position?'This field has no reliable identification in OrbitHunter’s field catalogue.':'This image has no verified sky identification.')+'</p>';
    const status=meta.headers?.L2DQAFLG,finast=meta.headers?.FINAST;
    const sourceName=original&&https(original)?.startsWith('https://irsa.ipac.caltech.edu/')?'Original NASA FITS':'Original data';
    const palette=['gray','difference','raster'].includes(config.palette)?config.palette:'infrared';
    const maskAvailable=Boolean(coverage(frame)||frame?.investigation);
    host.innerHTML='<div class="obs-head"><h2>Understand This Observation</h2><label class="field">Detail level<select data-obs-mode><option value="beginner">Beginner</option><option value="advanced"'+(advanced?' selected':'')+'>Advanced</option></select></label></div>'+
      '<div class="obs-grid"><section class="obs-block"><h3>'+esc(title)+'</h3>'+(region?'<p class="fine">'+esc([region.type,region.distance].filter(Boolean).join(' · '))+'</p>':'')+fieldContext+
      '<dl class="obs-facts">'+summary('Observed',stamp(date))+summary('Detector',detector?'D'+detector:'Unavailable')+
      summary('Detector wavelength range',band(frame?.band_um||(detector&&status?bandRanges[detector-1]:null)))+
      summary('Effective wavelength',wave(b)+(b?.spectral_calibration==='lookup'&&b.wavelength?' · approximate':''))+
      summary('Image quality',finite(imageQuality)?percentage(imageQuality)+' usable'+(status?' · NASA quality '+status:''):status||'Unavailable')+
      (advanced?summary('Field centre (ICRS)',coord(position))+summary('Spectral bandwidth',bandwidth(b))+
        summary('Original release',frame?.release||'Unavailable')+
        Object.entries(meta.headers||{}).map(([k,v])=>summary(k,v)).join('')+
        (verification?summary('Scientific verification',verification):''):'')+'</dl>'+
      '<div class="obs-links">'+(original?link(sourceName,original)+(meta.flag_schema==='spherex'?' '+link('NASA pixel flag definitions',flagDocumentation):''):'')+
      (region?.links||[]).map(([text,url])=>link(text,url)).join('')+'</div>'+
      (b?.spectral_calibration==='lookup'&&b.wavelength?'<p class="fine">Local wavelengths come from the FITS visualization lookup. Scientific spectral analysis requires the calibration maps. '+link('IRSA product guide',nasaDocumentation)+'</p>':'')+'</section>'+
      '<section class="obs-block"><h3>Explain What Changed</h3>'+
      (hasPair?'<dl class="obs-facts">'+summary('A · Reference',stamp(left.date))+summary('B · Selected',stamp(date))+
        summary('Time elapsed',formatElapsed(elapsed))+summary('Detector match',sameDetector===null?'Unavailable':sameDetector?'Same detector':'Different detectors')+
        summary('Wavelength check',spectralText[spectral.kind]+(spectral.approximate?' · approximate':'')+
          (compareSample?.wavelength&&b?.wavelength?' · A '+wave(compareSample)+' · B '+wave(b):''))+
        summary('Image alignment',alignment?(alignment.common?'Shared sky grid':alignment.method||'Registered images'):'Alignment has not been verified')+
        summary('Shared usable area',overlap?(overlap.sampled?'About ':'')+percentage(overlap.fraction)+' of reference image':'Unavailable')+
        summary('Detected position change',measured?num(measured.pixels)+' reference px'+(measured.arcsec!=null?' · '+num(measured.arcsec)+' arcsec':''):
          residual?'Median centroid offset '+num(residual.error)+' px across '+residual.matches+' nearby peak pairs':
          referenceShift?num(referenceShift.arcsec)+' arcsec between supplied reference positions':'Unavailable')+
        summary('Apparent brightness difference',brightness?num(brightness.difference,4)+' '+brightness.unit+' median B − A ('+brightness.count+(brightness.sampled?' sampled':' usable')+' pixels)':'Unavailable')+
        (advanced?summary('Median alignment residual',residual?num(residual.error)+' px ('+residual.matches+' matches)':
          finite(alignment?.error)?num(alignment.error)+' px against registration reference':'Unavailable')+
          summary('NASA astrometry flag',finite(finast)?String(finast)+(finast===0?' · fine solution':' · poor solution'):'Unavailable'):'')+
        '</dl><p>'+esc(cause)+'</p>':'<p class="muted">Select a second observation to compare time, wavelengths, coverage and measured changes.</p>')+
      spectrumMarkup(left,frame,compareSample,b,selectedBand)+'</section></div>'+
      '<div class="obs-grid"><section class="obs-block"><h3>Observation summary</h3><dl class="obs-facts">'+
      summary('What am I looking at?',title)+summary('What appears different?',changes)+summary('Why might it be different?',cause)+
      summary('What can we conclude?',synthetic?'This exercise tests the software using planted signals. '+interpretation:interpretation)+'</dl></section>'+
      '<section class="obs-block"><h3>Inspect the image</h3>'+
      '<div class="display-legend"><span class="'+palette+'"></span><span>'+
      (palette==='difference'?'Blue · negative residual / orange · positive residual':palette==='raster'?'Colours as encoded in the supplied image':'Darker · lower displayed signal / brighter · higher displayed signal')+'</span></div>'+
      '<p class="fine">'+(palette==='gray'?'Display brightness may be stretched.':palette==='raster'?'Calibration and wavelength cannot be inferred from display colours.':'Display colours encode signal or residuals and do not represent the visible colours of the sky.')+'</p>'+
      (maskAvailable?qualityLegend():'<p class="fine">A quality mask is unavailable for this picture.</p>')+
      (pick?'<div class="obs-pixel" aria-live="polite">'+(pixel?'<dl class="obs-facts">'+
        summary('Pixel position',pixel.x+', '+pixel.y+' px')+
        (pixel.sky?summary('Sky position (ICRS)',coord(pixel.sky)):'')+
        summary('Pixel intensity',valueText(pixel))+summary('Effective wavelength',wave(pixel))+
        (residualPixel?summary('Mapped residual',num(residualPixel.value,4)+' '+residualPixel.unit+(finite(residualPixel.score)?' · '+num(residualPixel.score)+'σ':'')):'')+
        summary('Pixel quality',pixel.status||pixel.flags!==null?flagSummary(pixel).join(' '):'Measurement available. FITS flags are unavailable.')+
        (advanced?summary('Pixel uncertainty (1σ)',pixel.variance>0?num(Math.sqrt(pixel.variance),4)+' '+(pixel.unit||'file units'):'Unavailable')+
          summary('Spectral bandwidth',bandwidth(pixel))+
          summary('Recorded flags',pixel.flags===null?'Unavailable':bitsFor(pixel.flags,pixel.flag_schema).map(f=>f.name+' (bit '+f.index+')').join(', ')||'No bits set'):'')+
        '</dl>':'<p>'+esc(inspecting?'Reading this pixel…':'Measurement unavailable for this pixel.')+'</p>')+'</div>':
        '<p class="fine">Click the image or use Inspect centre to read a pixel. Select a source marker for its history.</p>')+'</section></div>'+
      positionHistory(track,frames,index,otherIndex)+(frame?'<button class="button secondary" type="button" data-notebook>Investigation notebook</button>':'');
    if(pixel&&pick?.key!==frameKey(frame)) {
      const header=host.querySelector('.obs-pixel');
      if(header) header.insertAdjacentHTML('afterbegin','<p class="fine">Pixel readout from the other comparison image.</p>');
    }
  }
  host.onchange=event=>{
    if(event.target.matches('[data-obs-mode]')) {
      advanced=event.target.value==='advanced';
      render();
      host.querySelector('[data-obs-mode]')?.focus({preventScroll:true});
    }
  };
  host.onclick=event=>{
    if(event.target.closest('[data-notebook]')) {
      const {frame,track,frames=[]}=config;
      const observed=frames.find(f=>frameKey(f)===pick?.key)||frame;
      investigationNotebook({observation:observed.name||observed.product||observed.id,date:observed.date,product:observed.product,
        original:observed.original||observed.source,sourceId:track?.id,detector:observed.detector,
        pixel:pixel||null,position:pick?{x:pick.x,y:pick.y,sky:pick.sky}:null,
        history:track?.hits.map((hit,i)=>({observation:frames[i]?.name,date:frames[i]?.date,
          x:hit?.nativeX,y:hit?.nativeY,sky:hit?.sky,association:hit?.association||'Missing'}))});
      return;
    }
    const button=event.target.closest('[data-band]');
    if(button) {
      bandFocus=Number(button.dataset.band);
      render();
      host.querySelector('[data-band="'+bandFocus+'"]')?.focus({preventScroll:true});
    }
  };
  return {update(next) {
    const changed=frameKey(next.frame)!==frameKey(config.frame)||frameKey(next.left)!==frameKey(config.left);
    const previewChanged=next.frame?.preview!==config.frame?.preview||next.left?.preview!==config.left?.preview;
    config=next;
    if(changed) {pick=null;pixel=null;residualPixel=null;inspecting=false;}
    if(changed||previewChanged) {
      revision++;clearTimeout(timer);
      timer=setTimeout(load,120);
    }
    render();
  },inspect:investigate,overlay,available:frame=>Boolean(frame?.mask||frame?.investigation||frame?.preview?.qualityMap),
  center(frame) {
    if(!frame) return;
    const sky=config.center||frame.preview?.center||frame.grid&&tangentPoint([frame.grid.ra,frame.grid.dec],frame.grid.size,.5,.5);
    investigate(frame,.5,.5,sky);
  },clear(){clearTimeout(timer);revision++;}};
}
