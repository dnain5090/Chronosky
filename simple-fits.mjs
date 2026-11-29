// Offline reader for a single primary image. Multi-extension files use Astropy
// so instrument flags and calibration extensions are interpreted together.
export async function primaryImage(blob){
  const bytes=await blob.arrayBuffer(),view=new DataView(bytes),decoder=new TextDecoder('ascii');
  const header={},limit=Math.min(bytes.byteLength,2880*64);
  let offset=0,end=false;
  for(;offset+80<=limit;offset+=80){
    const card=decoder.decode(new Uint8Array(bytes,offset,80)),key=card.slice(0,8).trim();
    if(key==='END'){offset+=80;end=true;break;}
    if(card[8]!=='=')continue;
    const field=card.slice(10).trim();
    header[key]=field.startsWith("'")?field.slice(1,field.indexOf("'",1)).trim():Number(field.split('/')[0].trim().replace('D','E'));
  }
  if(!end||header.NAXIS!==2)return null;
  offset=Math.ceil(offset/2880)*2880;
  const w=header.NAXIS1,h=header.NAXIS2,bit=header.BITPIX,step=Math.abs(bit)/8;
  const read={8:'getUint8',16:'getInt16',32:'getInt32',[-32]:'getFloat32',[-64]:'getFloat64'}[bit];
  if(!read||!Number.isSafeInteger(w*h)||w<=0||h<=0||w*h>40000000)return null;
  const length=w*h*step;
  if(offset+length>bytes.byteLength||bytes.byteLength>offset+Math.ceil(length/2880)*2880)return null;
  const factor=Math.max(1,Math.ceil(Math.max(w,h)/1440)),width=Math.ceil(w/factor),height=Math.ceil(h/factor);
  const status=new Uint8Array(width*height);
  const pixels=Float32Array.from(status,(_,i)=>{
    const native=(Math.floor(i/width)*w+i%width)*factor;
    const raw=view[read](offset+native*step,false);
    const value=raw*(header.BSCALE??1)+(header.BZERO??0);
    if(!Number.isFinite(value)||bit>0&&raw===header.BLANK||value>=header.SATURATE){status[i]=2;return NaN;}
    return value;
  });
  const time=header['DATE-OBS'],utc=typeof time==='string'&&time.includes('T')?Date.parse(time.replace(/Z$/,'')+'Z'):NaN;
  return {pixels,status,meta:{fits:true,wcs:false,width,height,nativeWidth:w,nativeHeight:h,factorX:factor,factorY:factor,
    date:Number.isFinite(utc)?new Date(utc).toISOString():null,unit:header.BUNIT||null,headers:{OBJECT:header.OBJECT||'Unspecified'},reader:'Offline image pixels'}};
}
