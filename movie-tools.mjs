import {backgroundModel,extractSources} from './tracking-core.mjs';

export function displayLayer(image,mode){
  const canvas=document.createElement('canvas'),w=canvas.width=image.naturalWidth,h=canvas.height=image.naturalHeight;
  const ctx=canvas.getContext('2d');ctx.drawImage(image,0,0);
  const data=ctx.getImageData(0,0,w,h),rgba=data.data;
  const pixels=Float32Array.from({length:w*h},(_,i)=>rgba[i*4+3]?(.2126*rgba[i*4]+.7152*rgba[i*4+1]+.0722*rgba[i*4+2]):NaN);
  if(mode==='background'){
    const model=backgroundModel(pixels,w,h);
    for(let i=0;i<pixels.length;i++)rgba.fill(Math.max(0,pixels[i]-model.at(i%w,Math.floor(i/w))),4*i,4*i+3);
  }else{
    const keep=new Uint8Array(w*h);
    for(const p of extractSources(pixels,w,h))for(let dy=-4;dy<=4;dy++)for(let dx=-4;dx<=4;dx++){
      if(dx*dx+dy*dy<=16)keep[(Math.round(p.y)+dy)*w+Math.round(p.x)+dx]=1;
    }
    for(let i=0;i<keep.length;i++)if(!keep[i])rgba.fill(0,4*i,4*i+3);
  }
  ctx.putImageData(data,0,0);return canvas;
}

export async function exportGif(frames,render,speed){
  const {GIFEncoder,quantize,applyPalette}=await import('./gifenc.mjs');
  const gif=GIFEncoder(),canvas=document.createElement('canvas');
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  for(let i=0;i<frames.length;i++){
    const source=await render(i);
    if(!i){canvas.width=Math.min(480,source.width);canvas.height=Math.max(1,Math.round(source.height*canvas.width/source.width));}
    ctx.drawImage(source,0,0,canvas.width,canvas.height);
    const {data}=ctx.getImageData(0,0,canvas.width,canvas.height),palette=quantize(data,128);
    gif.writeFrame(applyPalette(data,palette),canvas.width,canvas.height,{palette,delay:Math.round(1150/speed),repeat:0});
    await new Promise(resolve=>setTimeout(resolve,0));
  }
  gif.finish();const url=URL.createObjectURL(new Blob([gif.bytes()],{type:'image/gif'}));
  const link=document.createElement('a');link.href=url;link.download='Chronosky-observations.gif';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
