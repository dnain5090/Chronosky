import {associate,extractSources,identity} from './tracking-core.mjs';
import {alignmentResidual,overlapCoverage,sampleAt,spectralComparison} from './observation-analysis.mjs';
import {changeReport,differenceMap,groupEpochs,mapPixel,sourceApertureMeasurement} from './observation-changes.mjs';
import {identifyField,tangentPoint} from './observation-context.mjs';
import {observationData} from './observation-panel.mjs';
import {sourceColor} from './tracking-overlay.mjs';

const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const number=(value,places=2)=>Number.isFinite(value)?value.toFixed(places):'Unavailable';
const key=frame=>frame?.investigation||frame?.id||frame?.image;
const displayDate=value=>value?value.slice(0,10)+' '+value.slice(11,19)+' UTC':'No time';
const stamp=(span)=>span===null?'Unavailable':span<60?number(span,0)+' s':span<3600?number(span/60,1)+' min':span<86400?number(span/3600,2)+' h':number(span/86400,2)+' days';
const types=[
  ['Moving-object candidate','Moving candidates'],
  ['Possible brightness-variable source','Possible brightness changes'],
  ['Consistent with stationary','Consistent with stationary'],
  ['Spectral difference','Spectral differences'],
  ['Ambiguous association','Ambiguous associations'],
  ['Insufficient evidence','Insufficient evidence'],
];
const matches=type=>['Moving-object candidate','Possible brightness-variable source','Ambiguous association'].includes(type);
const images=new Map();
async function previewData(frame) {
  if(!frame?.image) return null;
  if(!images.has(frame.image)) {
    images.set(frame.image,(async()=>{
      const img=new Image();
      img.src=frame.image;
      await img.decode();
      const canvas=document.createElement('canvas');
      const width=canvas.width=img.naturalWidth,height=canvas.height=img.naturalHeight;
      const context=canvas.getContext('2d',{willReadFrequently:true});
      context.drawImage(img,0,0);
      const rgba=context.getImageData(0,0,width,height).data;
      const status=new Uint8Array(width*height);
      const value=Float32Array.from(status,(_,i)=>{
        if(rgba[i*4+3]<128) {status[i]=2;return NaN;}
        return (.2126*rgba[i*4]+.7152*rgba[i*4+1]+.0722*rgba[i*4+2])/255;
      });
      return {width,height,value,status,relative:true};
    })().catch(()=>null));
    if(images.size>8) images.delete(images.keys().next().value);
  }
  return images.get(frame.image);
}

export async function archiveChangeInput(frame,synthetic=false) {
  if(!frame) return null;
  const data=await observationData(frame)||await (synthetic?previewData(frame):null);
  return data?{...data,detector:frame.detector,date:frame.date,band_um:frame.band_um}:null;
}

export async function analyzeArchiveChanges(sequence, progress, active) {
  let reference;
  const frames=[];
  const original=sequence.frames;
  const sizes=new Map();
  for(let first=0;first<original.length&&active();first+=3) {
    const chunk=await Promise.all(original.slice(first,first+3).map(frame=>archiveChangeInput(frame,sequence.kind==='synthetic')));
    for(const [i,signals] of chunk.entries()) {
      const row=original[first+i],id=key(row);
      const input={id,date:row.date,name:row.name||'Image '+(first+i+1),detector:row.detector,band_um:row.band_um,
        start_mjd:row.start_mjd,end_mjd:row.end_mjd,sources:[],alignment:{valid:false,error:Infinity},spectrum:null};
      if(signals) {
        const {width,height}=signals;
        input.width=width;input.height=height;
        input.valid=signals.valid??signals.status.reduce((sum,value)=>sum+(value===0),0)/signals.status.length;
        input.spectrum=sampleAt(signals,.5,.5);
        input.sources=extractSources(signals.value,width,height,5,true,signals.psf).map((p,sourceIndex)=>{
          const sky=sequence.kind!=='synthetic'?tangentPoint([sequence.ra,sequence.dec],sequence.size,(p.x+.5)/width,(p.y+.5)/height):null;
          return {...p,u:p.x,v:p.y,nativeX:p.x,nativeY:p.y,sourceIndex,sky,measurement:sourceApertureMeasurement(signals,p)};
        });
        if(!reference) {
          reference=signals;
          input.alignment={valid:true,error:0,map:identity,method:'Reference grid',matches:input.sources.length};
          input.referenceOverlap=1;
        } else {
          const aligned=reference.width===width&&reference.height===height;
          const residual=alignmentResidual(reference,signals,aligned);
          const verified=aligned&&Boolean(residual?.error<1.5||
            (reference.headers?.FINAST===0&&signals.headers?.FINAST===0));
          input.alignment={valid:verified,error:residual?.error??1,map:identity,
            method:'Shared sky grid',matches:residual?.matches??0};
          input.referenceOverlap=overlapCoverage(reference,signals,aligned?{common:true}:null)?.fraction;
          input.wavelengthCheck=spectralComparison(reference,signals,sampleAt(reference,.5,.5),input.spectrum).kind;
        }
        sizes.set(id,{width,height});
      }
      frames.push(input);
    }
    progress('Analyzed '+frames.length+' of '+original.length+' images.');
  }
  const usable=frames.filter(frame=>frame.alignment.valid).length;
  return {frames,tracks:usable?associate(frames):[],items:frames,marks:{},selected:new Set(),sizes,
    incomplete:original.length-usable,wcs:Boolean(sequence.wcs)};
}

const mapCanvases=new WeakMap();
export function mapOverlay(map,kind) {
  if(!map?.values||kind==='off'||kind==='sigma'&&!map.significance) return null;
  let styles=mapCanvases.get(map);
  if(!styles) {styles=new Map();mapCanvases.set(map,styles);}
  if(styles.has(kind)) return styles.get(kind);
  const canvas=document.createElement('canvas');
  canvas.width=map.width;canvas.height=map.height;
  const context=canvas.getContext('2d'),buffer=context.createImageData(map.width,map.height);
  for(let i=0;i<map.values.length;i++) {
    const value=kind==='sigma'?map.significance[i]:map.values[i];
    if(!Number.isFinite(value)) continue;
    if(kind==='positive'&&value<0||kind==='negative'&&value>0) continue;
    const level=Math.min(1,Math.abs(value)/(kind==='sigma'?5:map.scale||1));
    if(level<.11) continue;
    buffer.data.set([...(kind==='absolute'?[248,226,127]:value>0?[255,158,71]:[78,165,255]),Math.round(level*205)],i*4);
  }
  context.putImageData(buffer,0,0);
  styles.set(kind,canvas);
  return canvas;
}

export function mountChangeDashboard(host,{prepare,draw,onSource,onImage=()=>{},onOverlay=()=>{}}) {
  let result=null,report=null,field=null,config={},map=null,mode='off',filter='interesting',revision=0,mapRevision=0,waiting=false,pendingMap=false;
  const initial='<p class="fine">Analyze the sequence to rank measured motion, brightness changes and uncertain matches.</p>';
  host.hidden=true;
  function layout() {
    if(!result||!report) return;
    const entries=report.entries.filter(entry=>filter==='all'||(filter==='interesting'?matches(entry.code):entry.code===filter))
      .sort((a,b)=>(b.strength??0)-(a.strength??0)||a.id.localeCompare(b.id));
    const max=Math.max(1,...Object.values(report.counts));
    const coverage=map?.coverage??result.frames.filter(frame=>Number.isFinite(frame.referenceOverlap)&&frame!==result.frames[0])
      .map(frame=>frame.referenceOverlap).reduce((old,next)=>old==null?next:Math.min(old,next),null);
    const region=identifyField(field?.center,field?.known);
    const center=field?.center;
    const title=region?.name||(center?'RA '+number(center[0],4)+'°, Dec '+number(center[1],4)+'°':'Field identification unavailable');
    const compatible=report.rows.filter(row=>row.frame.wavelengthCheck==='overlap').length;
    const spectral=report.rows.filter(row=>['different','detectors','partial'].includes(row.frame.wavelengthCheck)).length;
    const h=host.querySelector('.change-heading');
    if(h) return;
    host.innerHTML='<div class="change-heading"><h2>Change analysis</h2><p>'+esc(title)+'</p></div>'+
      '<div class="change-stats"><div><strong>'+report.epochs.groups.length+'</strong><span>Dated epochs</span></div>'+
      '<div><strong>'+report.total+'</strong><span>Detected source IDs</span></div><div><strong>'+report.associated+'</strong><span>Reliable associations</span></div>'+
      '<div><strong>'+esc(stamp(report.seconds))+'</strong><span>Elapsed between dated epochs</span></div></div>'+
      '<div class="obs-grid"><section class="obs-block"><h3>Source classifications</h3><div class="change-chart">'+types.map(([type,label])=>
        '<button type="button" data-classification="'+type+'" aria-pressed="'+(filter===type)+'"><span>'+label+'</span><i aria-hidden="true"><b style="width:'+report.counts[type]/max*100+'%"></b></i><strong>'+report.counts[type]+'</strong></button>').join('')+
      '</div></section><section class="obs-block"><h3>Coverage and compatibility</h3><dl class="obs-facts">'+
      '<div><dt>Aligned images</dt><dd>'+report.alignment+' of '+result.frames.length+'</dd></div>'+
      '<div><dt>Usable overlap</dt><dd data-map-coverage>'+esc(coverage===null?'Choose a matched pair':number(100*coverage,1)+'%')+'</dd></div>'+
      '<div><dt>Wavelength checks</dt><dd>'+esc(compatible||spectral?compatible+' overlap and '+spectral+' differ at the field centre':'Local compatibility varies by pair and source. See Explain What Changed.')+'</dd></div></dl>'+
      '<p class="fine">'+(report.epochs.undated?report.epochs.undated+' undated images are listed separately. ':'')+
      (result.incomplete?result.incomplete+' images lacked usable alignment or source measurements. ':'')+
      'Repeated detectors at one time count as one epoch. Brightness differences across separate bands cannot establish variability.</p>'+
      '<details><summary>Observation groups</summary><ul class="obs-history">'+report.rows.map(({frame,index,epoch})=>
        '<li>Epoch '+epoch+' · '+esc(displayDate(frame.date))+' · '+(frame.detector?'D'+frame.detector:'Detector unavailable')+
        ' · '+(frame.spectrum?.wavelength>0?number(frame.spectrum.wavelength,3)+' µm at centre'+(frame.spectrum.spectral_calibration!=='calibration'?' (approx.)':''):'Local wavelength unavailable')+
        ' · Image '+(index+1)+(frame.alignment?.valid?'':' · alignment or measurements unavailable')+'</li>').join('')+'</ul></details></section></div>'+
      '<div class="obs-grid"><section class="obs-block"><h3>Inspect changes</h3><label class="field">Source category<select data-change-filter>'+
      '<option value="interesting">Interesting changes</option><option value="all">All sources</option>'+types.map(([type,label])=>'<option value="'+type+'">'+label+'</option>').join('')+
      '</select></label><div class="change-entries" data-change-entries></div></section>'+
      '<section class="obs-block"><h3>Change map</h3><label class="field">Overlay<select data-change-map><option value="off">Off</option>'+
      '<option value="both">Positive and negative residuals</option><option value="sigma">Estimated significance</option><option value="absolute">Absolute difference</option><option value="positive">Positive residuals</option><option value="negative">Negative residuals</option>'+
      '<option value="moving">Moving sources</option><option value="brightness">Brightness changes</option><option value="ambiguous">Uncertain associations</option></select></label>'+
      '<p class="fine" data-change-map-status>Choose an overlay. Positive residuals appear orange. Negative residuals appear blue.</p>'+
      '<button type="button" class="button secondary" data-change-image>Show on image</button>'+
      '<p class="fine">A residual can reflect background or instrument differences even after matching. Confirm candidates with another compatible visit.</p></section></div>';
    host.querySelector('[data-change-filter]').value=filter;
    host.querySelector('[data-change-map]').value=mode;
    renderEntries(entries);
    mapStatus();
  }
  function renderEntries(entries) {
    const target=host.querySelector('[data-change-entries]');
    if(!target) return;
    target.innerHTML=entries.length?entries.map(entry=>'<button type="button" data-change-source="'+entry.id+'">'+
      '<i class="source-swatch" style="background:'+sourceColor(entry.id)+'"></i><span><strong>'+entry.id+'</strong> · '+esc(entry.code)+
      '<small>'+esc(Number.isFinite(entry.displacement)?number(entry.displacement)+' reference px'+
        (entry.tolerance!=null?' · tolerance '+number(entry.tolerance)+' px':''):entry.note)+'</small></span></button>').join(''):
      '<p class="fine">No sources in this category.</p>';
  }
  function renderFilter() {
    const entries=report.entries.filter(entry=>filter==='all'||(filter==='interesting'?matches(entry.code):entry.code===filter))
      .sort((a,b)=>(b.strength??0)-(a.strength??0)||a.id.localeCompare(b.id));
    renderEntries(entries);
    host.querySelector('[data-change-filter]').value=filter;
    host.querySelectorAll('[data-classification]').forEach(button=>button.setAttribute('aria-pressed',String(button.dataset.classification===filter)));
  }
  function mapStatus() {
    const target=host.querySelector('[data-change-map-status]');
    if(!target) return;
    const coverage=host.querySelector('[data-map-coverage]');
    const referenceCoverage=result.frames.flatMap(frame=>Number.isFinite(frame.referenceOverlap)&&frame.referenceOverlap<1?[frame.referenceOverlap]:[]);
    coverage.textContent=map?.values?number(map.coverage*100,1)+'% after masking and matching':
      referenceCoverage.length?number(100*Math.min(...referenceCoverage),1)+'% minimum against the reference':
      'Choose a matched pair';
    if(pendingMap) target.textContent='Matching the selected images…';
    else if(mode==='off') target.textContent='Choose an overlay. Orange shows higher signal in the selected image and blue shows lower signal.';
    else if(['moving','brightness','ambiguous'].includes(mode)) target.textContent='Matching source IDs are highlighted on the original image. Use the ranked list to see their evidence.';
    else if(mode==='sigma'&&map?.values) target.textContent=map.significance?'Per-pixel residual in estimated noise units. Full colour at 5σ. Nearby pixels can be correlated.':'Significance unavailable. Requires separate epochs, measured variances, matching sharpness and at least eight comparison stars.';
    else if(map?.values) target.textContent=(map.displayOnly?'Display-only residuals from raster images. ':'Matched, non-statistical residuals. ')+
      (mode==='absolute'?'Yellow shows the magnitude in either direction. ':'')+map.matched+' stellar pairs set the brightness scale and image sharpness. Click the image to read a residual.';
    else target.textContent=map?.reason||'Choose a different reference image and visit to calculate residuals.';
  }
  async function loadMap() {
    const token=++mapRevision;
    map=null;pendingMap=false;
    if(!report||!['both','positive','negative','absolute','sigma'].includes(mode)||!config.left||key(config.left)===key(config.frame)||!config.frame) {mapStatus();draw();return;}
    pendingMap=true;mapStatus();draw();
    const {left,frame,local,synthetic}=config;
    const finished=await (local?local(left.id,frame.id):Promise.all([archiveChangeInput(left,synthetic),archiveChangeInput(frame,synthetic)])
      .then(([a,b])=>a&&b?differenceMap(a,b,{displayOnly:synthetic}):{reason:'Calibrated image planes are unavailable.'})).catch(()=>null);
    if(token!==mapRevision) return;
    map=finished;pendingMap=false;mapStatus();draw();
  }
  host.onchange=event=>{
    if(event.target.matches('[data-change-filter]')) {filter=event.target.value;renderFilter();}
    if(event.target.matches('[data-change-map]')) {
      mode=event.target.value;onOverlay(mode);loadMap();
    }
  };
  host.onclick=event=>{
    const group=event.target.closest('[data-classification]'),source=event.target.closest('[data-change-source]');
    if(event.target.closest('[data-change-image]')) onImage();
    if(group) {filter=group.dataset.classification;renderFilter();}
    if(source) onSource(result,report.entries.find(entry=>entry.id===source.dataset.changeSource));
  };
  return {
    async analyze(context) {
      const token=++revision;
      host.hidden=false;waiting=true;result=null;report=null;map=null;mapRevision++;field=context;
      host.innerHTML='<h2>Change analysis</h2><p role="status">Reading observation measurements…</p>';
      host.scrollIntoView({block:'start'});
      const progress=text=>{if(token===revision) host.querySelector('[role=status]').textContent=text;};
      const prepared=await prepare(context,progress,()=>token===revision).catch(()=>null);
      if(token!==revision) return;
      waiting=false;result=prepared;
      if(!prepared) {host.innerHTML='<h2>Change analysis</h2><p>Analysis is unavailable for this sequence. Check that the images finished loading and try again.</p>';draw();return;}
      report=changeReport(prepared.frames,prepared.tracks);
      filter='interesting';layout();loadMap();
    },
    viewing(next) {
      const changed=key(next.frame)!==key(config.frame)||key(next.left)!==key(config.left);
      config=next;
      if(changed&&report) loadMap();
    },
    overlay(frame) {return key(frame)===key(config.frame)?mapOverlay(map,mode):null;},
    residual(frame,x,y) {return key(frame)===key(config.frame)&&mode!=='off'?mapPixel(map,x,y):null;},
    classification(id) {return report?.entries.find(entry=>entry.id===id)?.code;},
    result:()=>result,mode:()=>mode,waiting:()=>waiting,
    reset() {
      revision++;mapRevision++;result=null;report=null;map=null;mode='off';waiting=false;
      host.hidden=true;host.innerHTML=initial;
    },
  };
}

export function localChangeInput(items,frames,tracks) {
  const indices=new Map(frames.map((frame,i)=>[frame.id,i]));
  const reference=frames.find(frame=>frame.alignment.valid);
  const referenceItem=items.find(item=>item.id===reference?.id);
  const ordered=items.map(item=>{
    const index=indices.get(item.id),frame=frames[index],detector=item.preview?.detector||item.detector;
    const spectrum=item.preview?.centerSample;
    const band_um=item.archive?.band_um;
    const placement=frame?.alignment.valid&&reference?.alignment.valid?{
      left:{map:reference.alignment.map,width:reference.width,height:reference.height},
      right:{map:frame.alignment.map,width:frame.width,height:frame.height}}:null;
    return {...frame,id:item.id,date:item.date,detector,band_um,spectrum,
      start_mjd:item.archive?.start_mjd,end_mjd:item.archive?.end_mjd,
      referenceOverlap:index===indices.get(reference?.id)?null:
        overlapCoverage(referenceItem?.preview?.qualityMap,item.preview?.qualityMap,placement)?.fraction,
      wavelengthCheck:index!==indices.get(reference?.id)&&referenceItem?
        spectralComparison({detector:referenceItem.preview?.detector||referenceItem.detector,band_um:referenceItem.archive?.band_um},
          {detector,band_um},referenceItem.preview?.centerSample,spectrum).kind:null};
  });
  const remapped=tracks.map(track=>{
    const hits=[],alternatives={};
    for(const [i,item] of items.entries()) {
      const old=indices.get(item.id);
      hits.push(track.hits[old]||null);
      if(track.alternatives?.[old]) alternatives[i]=track.alternatives[old];
    }
    return {...track,hits,alternatives};
  });
  return {items,frames:ordered,tracks:remapped,incomplete:ordered.filter(frame=>!frame.alignment?.valid).length};
}
