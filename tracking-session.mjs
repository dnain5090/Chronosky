import {describeTrack,spatialIndex} from './tracking-core.mjs';

export const workspace={items:[],frames:[],tracks:[],marks:{},selected:new Set(),primary:null,activeId:null,pointOnly:true,sensitivity:5,maxTravel:34,running:false};
export const maxFrames=24;
const newId=()=>globalThis.crypto?.randomUUID?.() || Date.now().toString(36)+Math.random().toString(36).slice(2);
function imageBlob(item) {
  return item.preview?.blob||((item.blob && item.blob.size<=6*1024*1024 && !/\.(fits?|fts)$/i.test(item.name))?item.blob:null);
}
export function itemUrl(item) {
  const blob=imageBlob(item);
  if(!blob) return null;
  if(item.objectBlob!==blob) {
    if(item.objectUrl) URL.revokeObjectURL(item.objectUrl);
    item.objectBlob=blob;
    item.objectUrl=URL.createObjectURL(blob);
  }
  return item.objectUrl;
}
export const plainItem=({objectBlob,objectUrl,...item})=>item;
export function disposeItem(item) {if(item.objectUrl) URL.revokeObjectURL(item.objectUrl);}
function acceptResults(frames,tracks) {
  const prior=workspace.tracks.length?{frames:workspace.frames,tracks:workspace.tracks,
    marks:workspace.marks,selected:workspace.selected,primary:workspace.primary}:workspace.previous;
  workspace.frames=frames;
  workspace.tracks=tracks;
  if(!prior) return;
  const pairs=frames.flatMap((frame,i)=>{
    const old=prior.frames.findIndex(value=>value.id===frame.id);
    if(old<0) return [];
    const points=prior.tracks.flatMap(track=>{
      const p=track.hits[old];
      return p?[{id:track.id,x:p.nativeX,y:p.nativeY}]:[];
    });
    return [{i,points,near:spatialIndex(points,6)}];
  });
  const reused=new Set(),marks={},selected=new Set();
  let next=Math.max(0,...prior.tracks.map(track=>Number(track.id.slice(4))));
  for(const track of tracks) {
    const votes=new Map();
    for(const {i,points,near} of pairs) {
      const p=track.hits[i];
      if(!p) continue;
      const candidates=near({x:p.nativeX,y:p.nativeY},2.5).sort((a,b)=>a.d-b.d);
      if(candidates.length===1) {
        const id=points[candidates[0].i].id;
        votes.set(id,(votes.get(id)||0)+1);
      }
    }
    const best=[...votes].sort((a,b)=>b[1]-a[1]);
    const id=best.length && (best.length===1||best[0][1]>best[1][1])&&!reused.has(best[0][0])?best[0][0]:
      'SRC-'+String(++next).padStart(3,'0');
    reused.add(id);
    track.id=id;
    if(prior.marks[id]) marks[id]=prior.marks[id];
    if(prior.selected.has(id)) selected.add(id);
  }
  workspace.marks=marks;workspace.selected=selected;
  workspace.primary=selected.has(prior.primary)?prior.primary:[...selected].at(-1)||null;
  workspace.previous=null;
}

const listeners=new Set();
let worker=null,inspectionKey=0;
const inspections=new Map();

export function subscribeTracking(listener) {
  listeners.add(listener);
  return ()=>listeners.delete(listener);
}
const emit=event=>{for(const listener of listeners) listener(event);};
const status=(message,warning=false)=>emit({kind:'status',message,warning});

function orderByDate() {
  if(!workspace.manualOrder&&workspace.items.every(item=>item.date)) {
    workspace.items.sort((a,b)=>a.date.localeCompare(b.date));
  }
}

export function selectSource(id,multiple=false) {
  if(id && !workspace.tracks.some(track=>track.id===id)) return;
  if(!multiple) workspace.selected.clear();
  if(id && multiple && workspace.selected.has(id)) workspace.selected.delete(id);
  else if(id) workspace.selected.add(id);
  workspace.primary=workspace.selected.has(id)?id:[...workspace.selected].at(-1)||null;
  emit({kind:'selection'});
}

export function invalidateTracking() {
  if(workspace.tracks.length) workspace.previous={frames:workspace.frames,tracks:workspace.tracks,marks:workspace.marks,
    selected:new Set(workspace.selected),primary:workspace.primary};
  workspace.frames=[];workspace.tracks=[];
  workspace.selected.clear();workspace.primary=null;workspace.marks={};
}

export function addFiles(files) {
  const items=files.filter(file=>(/\.(png|jpe?g|webp|fits?(?:\.gz)?|fts(?:\.gz)?)$/i.test(file.name)||
    /^image\/(png|jpeg|webp)$/i.test(file.type))&&file.size<=96*1024*1024)
    .map(blob=>({name:blob.name,blob,date:null}));
  if(!items.length && files.length) {status('Choose PNG, JPEG, WebP or FITS images under 96 MB each.',true);return;}
  addItems(items);
  if(items.length && items.length<files.length) status('Some files were skipped. Use supported images under 96 MB.',true);
}

export function addItems(items) {
  if(!items.length) return;
  const room=maxFrames-workspace.items.length;
  if(room<=0) {status('This investigation is full. Remove an image to add another.',true);return;}
  const urls=new Set(workspace.items.map(item=>item.url).filter(Boolean));
  const added=[];
  for(const item of items) {
    if(added.length===room) break;
    if(item.url && urls.has(item.url)) continue;
    if(item.url) urls.add(item.url);
    added.push({id:newId(),...item});
  }
  if(!added.length) {status('Those images are already in the investigation.');return;}
  cancelTracking(false);
  invalidateTracking();
  workspace.items.push(...added);
  workspace.activeId??=workspace.items[0].id;
  emit({kind:'dataset'});
  runTracking('preview');
  if(items.length>room) status('An investigation holds up to '+maxFrames+' images.',true);
}

export function setObservationTime(id, value) {
  const item=workspace.items.find(entry=>entry.id===id);
  if(!item) return;
  if(value && !Number.isFinite(Date.parse(value+'Z'))) {
    status('Enter a valid UTC date and time.',true);
    return;
  }
  const date=value?new Date(value+'Z').toISOString():null;
  if(item.date===date) return;
  item.date=date;
  item.dateEdited=true;
  const frame=workspace.frames.find(entry=>entry.id===id);
  if(frame) {
    frame.date=date;
    for(const track of workspace.tracks) track.summary=describeTrack(track,workspace.frames);
  }
  orderByDate();
  emit({kind:'date'});
  status(date?'Observation time updated.':'Observation time cleared. Pixel positions and tracks are still available.');
}

export function cancelTracking(announce=true) {
  if(!worker) return;
  worker.terminate();worker=null;
  for(const finish of inspections.values()) finish(null);
  inspections.clear();
  const wasRunning=workspace.running;
  workspace.running=false;
  if(announce&&wasRunning) {
    emit({kind:'complete'});
    status('Analysis cancelled.');
  }
}

function ensureWorker() {
  if(!worker) {
    try {worker=new Worker('/assets/tracking-worker.js');}
    catch {return null;}
    worker.onmessage=({data:result})=>{
      if(result.kind==='inspection') {
        inspections.get(result.key)?.(result.result);
        inspections.delete(result.key);
        return;
      }
      if(result.kind==='progress') {status(result.message);return;}
      if(result.kind==='image'||result.kind==='image-error') {
        const item=workspace.items.find(entry=>entry.id===result.id);
        if(item) {
          if(result.kind==='image') {
            item.preview??=result.preview;
            if(!item.dateEdited) item.date??=result.preview.date;
            item.error=null;
          } else item.error=result.message;
          emit({kind:'image',id:item.id});
        }
        return;
      }
      workspace.running=false;
      if(result.kind==='error') {
        emit({kind:'complete'});
        status(result.message,true);
      }
      if(result.kind==='complete') {
        if(result.tracks) {
          const dates=new Map(workspace.items.map(item=>[item.id,item.date]));
          if(result.frames.some(frame=>frame.date!==dates.get(frame.id))) {
            for(const frame of result.frames) frame.date=dates.get(frame.id);
            for(const track of result.tracks) track.summary=describeTrack(track,result.frames);
          }
          acceptResults(result.frames,result.tracks);
          const rejected=workspace.frames.filter(frame=>!frame.alignment.valid).length;
          const unreadable=workspace.items.some(item=>item.error);
          emit({kind:'complete',tracked:true});
          status(result.tracks.length+' sources found in '+result.frames.length+' images.'+
            (rejected?' '+rejected+' could not be aligned reliably.':'')+(unreadable?' Unreadable images were skipped.':''),Boolean(rejected||unreadable));
        } else {
          orderByDate();
          const failed=workspace.items.filter(item=>item.error).length;
          emit({kind:'complete'});
          status(failed?failed+' images could not be read. Check the file list.':'Images ready. Choose three or more to track sources.',Boolean(failed));
        }
      }
    };
    worker.onerror=()=>{
      cancelTracking(false);emit({kind:'complete'});
      status('The image worker stopped. Try fewer images or a current desktop browser.',true);
    };
  }
  return worker;
}

function askWorker(request) {
  if(workspace.running||!ensureWorker()) return Promise.resolve(null);
  return new Promise(resolve=>{
    const key=++inspectionKey;
    inspections.set(key,resolve);
    worker.postMessage({...request,key});
  });
}
const inputDetails=({id,blob,url,grid,date,detector})=>({id,blob,url,grid,date,detector});
export function inspectTrackingPixel(id,x,y) {
  const item=workspace.items.find(entry=>entry.id===id);
  return item?askWorker({kind:'inspect',x,y,item:inputDetails(item)}):Promise.resolve(null);
}

export function compareTrackingPair(left,right) {
  const a=workspace.items.find(item=>item.id===left);
  const b=workspace.items.find(item=>item.id===right);
  return a?.preview&&b?.preview?askWorker({kind:'compare',left:inputDetails(a),right:inputDetails(b)}):Promise.resolve(null);
}

export function trackingForChanges() {
  if(!workspace.running&&workspace.frames.length===workspace.items.length&&workspace.tracks.length) return Promise.resolve(true);
  return new Promise(resolve=>{
    let started=workspace.running&&workspace.trackingJob;
    const finish=value=>{unsubscribe();resolve(value);};
    const start=()=>{
      started=true;
      runTracking('analyze',2);
      if(!workspace.running) finish(false);
    };
    const unsubscribe=subscribeTracking(event=>{
      if(event.kind==='dataset') {finish(false);return;}
      if(event.kind!=='complete') return;
      if(started||event.tracked) {finish(Boolean(event.tracked));return;}
      queueMicrotask(start);
    });
    if(!workspace.running) start();
  });
}

export function changeTrackingMap(left,right) {
  const a=workspace.items.find(item=>item.id===left),b=workspace.items.find(item=>item.id===right);
  return a&&b?askWorker({kind:'difference',left:inputDetails(a),right:inputDetails(b)}):Promise.resolve(null);
}

export function runTracking(kind='analyze',minimum=3) {
  if(workspace.running||!workspace.items.length) return;
  if(inspections.size) cancelTracking(false);
  if(kind==='analyze'&&workspace.items.length<minimum) {
    status('Choose at least '+minimum+' images to analyze motion.',true);
    return;
  }
  if(!ensureWorker()) {status('The image worker could not start in this browser.',true);return;}
  workspace.running=true;workspace.trackingJob=kind==='analyze';
  status(kind==='preview'?'Opening images…':'Preparing source analysis…');
  const items=workspace.items.map(({id,blob,url,date,dateEdited,grid,detector})=>({id,blob,url,date,dateEdited,grid,detector}));
  worker.postMessage({kind,items,minimum,pointOnly:workspace.pointOnly,sensitivity:workspace.sensitivity,maxTravel:workspace.maxTravel});
}

export function localSequence() {
  return {id:'local',title:'Your images',kind:'local',source:'Tracking workspace',frames:workspace.items.map(item=>({
    ...item.archive,id:item.id,image:itemUrl(item)||item.quicklook,date:item.date,name:item.name,detector:item.preview?.detector||item.detector,
    width:item.preview?.width,height:item.preview?.height,error:item.error,preview:item.preview,
    original:item.original,archive:item.archive,grid:item.grid,region:item.region,
  }))};
}
