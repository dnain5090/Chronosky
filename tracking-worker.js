'use strict';

const core = import('./tracking-core.mjs');
const dataCache = new Map();
let fitsRuntime;

function fitsEngine() {
  if (!fitsRuntime) {
    fitsRuntime = (async () => {
      const indexURL = 'https://cdn.jsdelivr.net/pyodide/v0.29.3/full/';
      importScripts(indexURL+'pyodide.js');
      const py = await loadPyodide({indexURL,packages:['astropy']});
      const readers=await Promise.all(['/api/observation-fits.py','/assets/tracking-fits.py'].map(async url=>{
        const response=await fetch(url);
        if(!response.ok) throw new Error('The FITS reader could not load.');
        return response.text();
      }));
      py.runPython(readers.join('\n'));
      py.FS.mkdirTree('/tracking-input');
      return py;
    })().catch(error=>{fitsRuntime=null;throw error;});
  }
  return fitsRuntime;
}

async function raster(blob) {
  const original=await createImageBitmap(blob);
  const ratio=Math.min(1,1440/Math.max(original.width,original.height));
  const width=Math.max(1,Math.round(original.width*ratio)),height=Math.max(1,Math.round(original.height*ratio));
  const canvas=new OffscreenCanvas(width,height);
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(original,0,0,width,height);
  const nativeWidth=original.width,nativeHeight=original.height;
  original.close();
  const rgba=ctx.getImageData(0,0,width,height).data;
  const pixels=new Float32Array(width*height);
  for(let i=0;i<pixels.length;i++) {
    const x=i*4;
    pixels[i]=rgba[x+3]>.4*255?(.2126*rgba[x]+.7152*rgba[x+1]+.0722*rgba[x+2])/255:NaN;
  }
  return {pixels,blob:await canvas.convertToBlob({type:'image/png'}),width,height,nativeWidth,nativeHeight,
          factorX:nativeWidth/width,factorY:nativeHeight/height,wcs:false};
}
async function fitsFrame(blob,id) {
  const py=await fitsEngine(),path='/tracking-input';
  py.FS.mount(py.FS.filesystems.WORKERFS,{blobs:[{name:'frame.fits',data:blob}]},path);
  let pixels,meta,status,flags,variance,wavelength,bandwidth;
  const open=py.globals.get('open_frame');
  try {
    const tuple=open(id);
    try {
      meta=JSON.parse(tuple.get(0));
      const copy=(i,type,ArrayType)=>{
        const array=tuple.get(i),view=array.getBuffer(type);
        try {return view.data.length?new ArrayType(view.data):null;}
        finally {view.release();array.destroy();}
      };
      pixels=copy(1,'f32',Float32Array);
      status=copy(2,'u8',Uint8Array);
      flags=copy(3,'u32',Uint32Array);
      variance=copy(4,'f32',Float32Array);
      wavelength=copy(5,'f32',Float32Array);
      bandwidth=copy(6,'f32',Float32Array);
    } finally {tuple.destroy();}
  } finally {
    open.destroy();
    py.FS.unmount(path);
  }
  return fitsPreview(meta,pixels,status,flags,variance,wavelength,bandwidth);
}
async function fitsPreview(meta,pixels,status,flags,variance,wavelength,bandwidth){
  const sample=[];
  for(let i=0;i<pixels.length;i+=11) if(Number.isFinite(pixels[i])) sample.push(pixels[i]);
  sample.sort((a,b)=>a-b);
  const low=sample[Math.floor(sample.length*.17)]??0, high=sample[Math.floor(sample.length*.998)]??1;
  const canvas=new OffscreenCanvas(meta.width,meta.height),ctx=canvas.getContext('2d');
  const color=ctx.createImageData(meta.width,meta.height);
  for(let i=0;i<pixels.length;i++) {
    const valid=Number.isFinite(pixels[i]);
    const value=valid?255*Math.asinh(11*Math.max(0,Math.min(1,(pixels[i]-low)/Math.max(high-low,1e-15))))/Math.asinh(11):0;
    const offset=4*i;
    color.data[offset]=color.data[offset+1]=color.data[offset+2]=value;
    color.data[offset+3]=valid?255:0;
  }
  ctx.putImageData(color,0,0);
  return {...meta,pixels,status,flags,variance,wavelength,bandwidth,blob:await canvas.convertToBlob({type:'image/png'})};
}

async function input(item) {
  if(dataCache.has(item.id)) return dataCache.get(item.id);
  if(/^\/api\/asteroids\/\d+\.fits$/.test(item.url||'')){
    const base=item.url.slice(0,-5);
    const [science,image]=await Promise.all([fetch(base+'.pixels'),fetch(base+'.png')]);
    if(!science.ok||!image.ok)throw Error('The saved asteroid cutout could not be opened.');
    const meta=await science.json();
    const pixels=new Float32Array(Uint8Array.from(atob(meta.value),c=>c.charCodeAt(0)).buffer);
    const frame={width:80,height:80,nativeWidth:80,nativeHeight:80,factorX:1,factorY:1,pixels,grid:meta.grid,
      status:Uint8Array.from(pixels,v=>Number.isFinite(v)?0:2),fits:true,wcs:false,unit:'DN',blob:await image.blob()};
    dataCache.set(item.id,frame);return frame;
  }
  let blob=item.blob;
  if(!blob) {
    const response=await fetch(item.url,{signal:AbortSignal.timeout(25000)});
    if(!response.ok) throw new Error('The online image could not be downloaded.');
    blob=await response.blob();
  }
  if(blob.size>96*1024*1024) throw new Error('Choose an image under 96 MB.');
  const signature=new Uint8Array(await blob.slice(0,2).arrayBuffer());
  if(signature[0]===31&&signature[1]===139){
    const stream=blob.stream().pipeThrough(new DecompressionStream('gzip')).getReader(),chunks=[];
    let size=0;
    for(;;){const {done,value}=await stream.read();if(done)break;
      size+=value.byteLength;if(size>96*1024*1024){await stream.cancel();throw Error('Expanded FITS exceeds 96 MB. Choose a cutout.');}chunks.push(value);}
    blob=new Blob(chunks);
  }
  const isFits=(await blob.slice(0,9).text())==='SIMPLE  =';
  let decoded;
  if(isFits){
    try{decoded=await fitsFrame(blob,item.id);}
    catch(error){
      const {primaryImage}=await import('./simple-fits.mjs');
      const fallback=await primaryImage(blob);
      if(!fallback)throw error;
      decoded=await fitsPreview(fallback.meta,fallback.pixels,fallback.status);
    }
  }else decoded=await raster(blob);
  dataCache.set(item.id,decoded);
  return decoded;
}
function pixelReport(frame,x,y) {
  if(x<0||y<0||x>=frame.width||y>=frame.height) return null;
  const i=y*frame.width+x;
  const finite=value=>Number.isFinite(value)?value:null;
  return {x:x*frame.factorX,y:y*frame.factorY,value:finite(frame.pixels[i]),
    status:frame.status?.[i]??(Number.isFinite(frame.pixels[i])?0:2),flags:frame.flags?.[i]??null,
    variance:finite(frame.variance?.[i]),wavelength:finite(frame.wavelength?.[i]),
    bandwidth:finite(frame.bandwidth?.[i]),flag_schema:frame.flag_schema,
    spectral_calibration:frame.spectral_calibration,unit:frame.unit,relative:!frame.wcs&&!frame.status};
}
function previewMetadata(frame) {
  const {pixels,flags,status,variance,wavelength,bandwidth,...preview}=frame;
  const w=Math.min(160,frame.width),h=Math.min(160,frame.height);
  const classes=new Uint8Array(w*h);
  let valid=0;
  for(let i=0;i<classes.length;i++) {
    const x=Math.floor((i%w+.5)*frame.width/w),y=Math.floor((Math.floor(i/w)+.5)*frame.height/h),p=y*frame.width+x;
    const bits=frame.flag_schema==='spherex'?(flags?.[p]||0):0;
    const invalid=!Number.isFinite(pixels[p]);
    if(!invalid) valid++;
    classes[i]=bits&((1<<1)|(1<<26))?2:bits&(1<<9)?3:invalid?1:
      bits&~((1<<12)|(1<<21))||frame.flag_schema==='unknown'&&flags?.[p]?4:0;
  }
  return {...preview,valid:frame.valid??valid/classes.length,qualityMap:{width:w,height:h,classes},
    centerSample:pixelReport(frame,Math.floor(frame.width/2),Math.floor(frame.height/2))};
}
async function metadata(items) {
  const available=new Set(items.map(item=>item.id));
  for(const key of dataCache.keys()) if(!available.has(key)) dataCache.delete(key);
  if(fitsRuntime) {
    const py=await fitsRuntime;
    py.globals.set('active_frames_json',JSON.stringify([...available]));
    py.runPython('coordinates = {key: value for key, value in coordinates.items() if key in json.loads(active_frames_json)}');
    py.globals.delete('active_frames_json');
  }
  const frames=[];
  // A few online requests can overlap. FITS decoding itself uses one worker file mount at a time.
  const downloads=items.map(item=>item.blob||/^\/api\/asteroids\//.test(item.url||'')?null:()=>fetch(item.url,{signal:AbortSignal.timeout(25000)}).then(response=>{
    if(!response.ok) throw new Error('The online image could not be downloaded.');
    return response.blob();
  }));
  const pending=new Map();
  const prime=i=>{
    if(i<items.length && downloads[i] && !dataCache.has(items[i].id)) {
      pending.set(i,downloads[i]().then(blob=>({blob}),error=>({error})));
    }
  };
  for(let i=0;i<3;i++) prime(i);
  for(const [index,item] of items.entries()) {
    self.postMessage({kind:'progress',message:'Reading image '+(index+1)+' of '+items.length+'…'});
    prime(index+3);
    try {
      const downloaded=await pending.get(index);
      pending.delete(index);
      if(downloaded?.error) throw downloaded.error;
      const frame=await input(downloaded?.blob?{...item,blob:downloaded.blob}:item);
      const date=item.dateEdited?item.date:item.date||frame.date||null;
      frames.push({...frame,id:item.id,date,grid:item.grid||null,detector:frame.detector||item.detector||null});
      const preview=previewMetadata(frame);
      self.postMessage({kind:'image',id:item.id,preview:{...preview,date}});
    } catch(error) {
      self.postMessage({kind:'image-error',id:item.id,message:error.message?.split('\n').filter(Boolean).at(-1)||'Image could not be read.'});
    }
  }
  return frames;
}
function savedSky(frame,p) {
  if(!frame.grid || !Number.isFinite(frame.grid.size)) return null;
  const rad=Math.PI/180;
  const xi=(.5-(p.u+.5)/frame.width)*frame.grid.size*rad;
  const eta=(.5-(p.v+.5)/frame.height)*frame.grid.size*rad;
  const a=frame.grid.ra*rad,d=frame.grid.dec*rad;
  const base=Math.cos(d)-eta*Math.sin(d);
  return [((a+Math.atan2(xi,base))/rad+360)%360,Math.atan2(Math.sin(d)+eta*Math.cos(d),Math.hypot(base,xi))/rad];
}
async function celestial(frame, ref) {
  if(frame.grid&&ref.grid){
    const centers=frame.sources.map(p=>[p.u,p.v]),{width:w,height:h}=frame;
    centers.push([w*.3,h*.3],[w*.7,h*.3],[w*.7,h*.7],[w*.3,h*.7],[w*.5,h*.5]);
    const rad=Math.PI/180,d=ref.grid.dec*rad;
    const reference=centers.map(([u,v])=>{
      const sky=savedSky(frame,{u,v}),delta=(sky[0]-ref.grid.ra)*rad,lat=sky[1]*rad;
      const den=Math.sin(d)*Math.sin(lat)+Math.cos(d)*Math.cos(lat)*Math.cos(delta);
      if(den<=0)return null;
      return [(.5-Math.cos(lat)*Math.sin(delta)/den/rad/ref.grid.size)*ref.width-.5,
        (.5-(Math.cos(d)*Math.sin(lat)-Math.sin(d)*Math.cos(lat)*Math.cos(delta))/den/rad/ref.grid.size)*ref.height-.5];
    });
    return {centers,reference};
  }
  if(!frame.wcs) return {};
  const py=await fitsEngine(), batch=py.globals.get('position_batch');
  try {
    const centers=frame.sources.map(p=>[p.x,p.y]);
    const {width:w,height:h}=frame;
    centers.push([w*.3,h*.3],[w*.7,h*.3],[w*.7,h*.7],[w*.3,h*.7],[w*.5,h*.5]);
    const result=JSON.parse(batch(frame.id,ref.id,JSON.stringify(centers)));
    frame.sources.forEach((p,i)=>{p.sky=result.sky?.[i]||null;});
    return {...result,centers};
  } catch {
    return {};
  } finally {batch.destroy();}
}

const pairPeaks=new WeakMap();

async function pairComparison(leftItem,rightItem) {
  const {extractSources,register,identity,invert,median}=await core;
  const left=await input(leftItem),right=await input(rightItem);
  const sources=frame=>{
    if(!pairPeaks.has(frame)) pairPeaks.set(frame,extractSources(frame.pixels,frame.width,frame.height,5));
    return pairPeaks.get(frame);
  };
  const registration=register(sources(right),sources(left),right.width,right.height);
  if(!registration.valid) return null;
  const sample=(frame,x,y)=>x>=0&&y>=0&&x<frame.width&&y<frame.height?frame.pixels[y*frame.width+x]:NaN;
  const step=Math.max(1,Math.ceil(Math.max(left.width,left.height)/170));
  const differences=[];
  let valid=0,total=0;
  const sameUnits=left.unit&&left.unit===right.unit;
  const relative=!left.status&&!right.status;
  for(let y=0;y<left.height;y+=step) for(let x=0;x<left.width;x+=step) {
    total++;
    const from=sample(left,x,y),point=invert(registration.map,{x,y});
    const to=sample(right,Math.round(point.x),Math.round(point.y));
    if(Number.isFinite(from)&&Number.isFinite(to)) {
      valid++;
      if(sameUnits||relative) differences.push(to-from);
    }
  }
  return {alignment:{left:{map:identity,width:left.width,height:left.height},
      right:{map:registration.map,width:right.width,height:right.height},method:registration.method,error:registration.error},
    residual:{error:registration.error,matches:registration.matches},overlap:{fraction:valid/total,sampled:step>1},
    brightness:differences.length>=10?{difference:median(differences),unit:sameUnits?left.unit:'relative image units',count:differences.length,sampled:true}:null};
}

let inspectionQueue=Promise.resolve();
async function inspectJob(job) {
  try {
    if(job.kind==='difference') {
      const {differenceMap}=await import('./observation-changes.mjs');
      const pairing=await pairComparison(job.left,job.right);
      if(!pairing) {
        self.postMessage({kind:'inspection',key:job.key,result:{reason:'The images could not be registered with a reliable star pattern.'}});
        return;
      }
      const data=(image,item)=>({width:image.width,height:image.height,value:image.pixels,status:image.status,
        detector:image.detector||item.detector,unit:image.unit,date:item.date,wavelength:image.wavelength,bandwidth:image.bandwidth,
        flag_schema:image.flag_schema,spectral_calibration:image.spectral_calibration});
      const a=data(await input(job.left),job.left),b=data(await input(job.right),job.right);
      const result=differenceMap(a,b,{map:pairing.alignment.right.map,displayOnly:!a.status&&!b.status});
      self.postMessage({kind:'inspection',key:job.key,result});
      return;
    }
    if(job.kind==='compare') {
      const result=await pairComparison(job.left,job.right);
      self.postMessage({kind:'inspection',key:job.key,result});
      return;
    }
    const frame=await input(job.item);
    const x=Math.floor(job.x*frame.width),y=Math.floor(job.y*frame.height);
    const result=pixelReport(frame,x,y);
    if(frame.wcs&&result) {
      const py=await fitsEngine(),batch=py.globals.get('position_batch');
      try {result.sky=JSON.parse(batch(job.item.id,job.item.id,JSON.stringify([[x,y]]))).sky?.[0];}
      finally {batch.destroy();}
    }
    if(result&&!result.sky&&job.item.grid) result.sky=savedSky({...frame,grid:job.item.grid},{u:x,v:y});
    self.postMessage({kind:'inspection',key:job.key,result});
  } catch {self.postMessage({kind:'inspection',key:job.key,result:null});}
}

self.addEventListener('message',async ({data:job})=>{
  if(['inspect','compare','difference'].includes(job.kind)) {
    inspectionQueue=inspectionQueue.then(()=>inspectJob(job));
    return;
  }
  try {
    const frames=await metadata(job.items);
    if(job.kind==='preview') {self.postMessage({kind:'complete'});return;}
    if(frames.length<(job.minimum||3)) throw new Error('Too few readable images to track sources.');
    const {extractSources,register,identity,fitTransform,transform,associate,spatialIndex,median}=await core;
    const inputs=frames.map((frame,index)=>{
      self.postMessage({kind:'progress',message:'Finding sources in image '+(index+1)+'…'});
      const {pixels,blob,flags,status,variance,wavelength,bandwidth,...meta}=frame;
      const sources=extractSources(pixels,frame.width,frame.height,job.sensitivity,job.pointOnly!==false,frame.psf).map((p,i)=>({
        ...p,u:p.x,v:p.y,nativeX:p.x*frame.factorX,nativeY:p.y*frame.factorY,sourceIndex:i,
        measurement:pixelReport(frame,Math.round(p.x),Math.round(p.y)),
      }));
      return {...meta,sources};
    });
    for(const frame of inputs) if(frame.grid) for(const p of frame.sources) p.sky=savedSky(frame,p);
    const reference=inputs.find(frame=>frame.wcs && frame.sources.length>=4)||
      inputs.find(frame=>frame.sources.length>=4)||inputs[0];
    const refIndex=spatialIndex(reference.sources);
    for(const [index,frame] of inputs.entries()) {
      self.postMessage({kind:'progress',message:'Aligning image '+(index+1)+' of '+inputs.length+'…'});
      const result=await celestial(frame,reference);
      if(frame===reference) {
        frame.alignment={valid:true,method:'Reference grid',matches:frame.sources.length,error:0,map:identity};
      } else if(frame.grid&&reference.grid&&['ra','dec','size'].every(key=>frame.grid[key]===reference.grid[key])&&frame.width===reference.width&&frame.height===reference.height) {
        const near=frame.sources.flatMap(p=>refIndex(p,2).map(q=>q.d));
        frame.alignment={valid:true,method:'Shared sky grid',matches:near.length,error:near.length?median(near):1,map:identity};
      } else {
        const maps=result.reference;
        const anchors=maps?.slice(-5);
        const mapped=anchors?.filter(p=>p && p[0]>=-reference.width*.15 && p[0]<=reference.width*1.15 &&
          p[1]>=-reference.height*.15 && p[1]<=reference.height*1.15);
        const wcsMap=mapped?.length>=2?fitTransform(anchors.flatMap((p,i)=>p?[[{x:result.centers.at(-5+i)[0],y:result.centers.at(-5+i)[1]},{x:p[0],y:p[1]}]]:[])):null;
        if(wcsMap && Math.hypot(wcsMap.a,wcsMap.b)>.01) {
          const near=maps.slice(0,frame.sources.length).flatMap(p=>{
            if(!p) return [];
            const found=refIndex({x:p[0],y:p[1]},3).sort((a,b)=>a.d-b.d)[0];
            return found?[found.d]:[];
          });
          frame.alignment={valid:true,method:'FITS WCS',matches:near.length,error:near.length>=4?median(near):1,map:wcsMap};
          frame.sources=frame.sources.map((p,i)=>maps[i]?{...p,x:maps[i][0],y:maps[i][1]}:{...p,...transform(wcsMap,p)});
        } else {
          frame.alignment=frame.grid&&reference.grid&&maps&&!mapped?.length?{valid:false,method:"No common sky coverage",matches:0,error:null,map:identity}:register(frame.sources,reference.sources,frame.width,frame.height);
          if(frame.alignment.valid) frame.sources=frame.sources.map(p=>({...p,...transform(frame.alignment.map,p)}));
        }
      }
    }
    self.postMessage({kind:'progress',message:'Connecting detections across visits…'});
    const tracks=associate(inputs,job.maxTravel);
    self.postMessage({kind:'complete',frames:inputs,tracks});
  } catch(error) {
    self.postMessage({kind:'error',message:error.message?.split('\n').filter(Boolean).at(-1)||'The analysis could not finish.'});
  }
});
