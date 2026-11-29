// Field profiles attach to known survey footprints or an explicitly tracked reference object.
const catalogue=name=>'https://simbad.cds.unistra.fr/simbad/sim-id?Ident='+encodeURIComponent(name);
const knownFields=[
  {name:'Orion Nebula',type:'Star-forming nebula (Messier 42)',center:[83.82208,-5.39111],radius:.18,
    distance:'About 1,500 light-years',
    background:'A cloud of gas and dust surrounds a young cluster of stars in Orion.',
    research:'Astronomers use this nearby nursery to study how stars and their planet-forming disks develop.',
    infrared:'Infrared light can pass through some of the dust and reveal young stars hidden from view at visible wavelengths.',
    links:[['NASA’s Orion Nebula profile','https://science.nasa.gov/mission/hubble/science/explore-the-night-sky/hubble-messier-catalog/messier-42/'],['SIMBAD catalogue',catalogue('M 42')]]},
  {name:'Andromeda Galaxy',type:'Spiral galaxy (Messier 31)',center:[10.684708,41.26875],radius:.32,
    distance:'About 2.5 million light-years',
    background:'Andromeda is the nearest large spiral galaxy to the Milky Way.',
    research:'Its proximity helps astronomers study the distribution of stars and dust across a large galaxy.',
    infrared:'Near-infrared light traces many of the galaxy’s older stars and can reveal structures partly obscured by dust.',
    links:[['NASA’s Andromeda profile','https://science.nasa.gov/mission/hubble/science/explore-the-night-sky/hubble-messier-catalog/messier-31/'],['SIMBAD catalogue',catalogue('M 31')]]},
];
const references={
  orion:knownFields[0],
  vesta:{name:'Vesta field',type:'Field containing a main-belt asteroid',
    background:'Vesta is a rocky, differentiated asteroid that NASA’s Dawn spacecraft orbited.',
    research:'Its surface and interior preserve evidence about the early solar system.',
    infrared:'Infrared reflectance can reveal differences in surface minerals when measured with suitable calibration. The violet marker shows a supplied reference position.',
    links:[['NASA’s Vesta profile','https://science.nasa.gov/solar-system/asteroids/vesta/']]},
  comet:{name:'Comet 3I/ATLAS field',type:'Field containing an interstellar comet',
    background:'3I/ATLAS is the third confirmed object seen passing through the solar system from interstellar space.',
    research:'Astronomers study its gas and dust to learn about material formed around another star.',
    infrared:'Calibrated infrared spectra can help distinguish gases and dust. The violet marker in this sequence shows a predicted position.',
    links:[['NASA’s 3I/ATLAS profile','https://science.nasa.gov/solar-system/comets/3i-atlas/'],['IRSA comet observations','https://irsa.ipac.caltech.edu/data/SPHEREx/docs/comet3iatlas/index.html']]},
  practice:{name:'Practice field',type:'Computer-generated star field',
    background:'This software test contains stationary sources and planted movers. The dates and sky grid are part of the test.',
    research:'Use this field to practise comparing images and evaluating proposed tracks.'},
};
export const bandRanges=[[.75,1.09],[1.10,1.62],[1.63,2.41],[2.42,3.82],[3.83,4.41],[4.42,5.00]];
export const nasaDocumentation='https://caltech-ipac.github.io/spherex-archive-documentation/spherex-data-products/';
export const flagDocumentation='https://irsa.ipac.caltech.edu/data/SPHEREx/docs/SPHEREx_Expsupp.pdf';
const flagNames={
  0:['TRANSIENT','Transient signal detected on board'],1:['OVERFLOW','Detector overflow threshold reached'],2:['SUR_ERROR','Onboard processing error'],
  6:['NONFUNC','Nonfunctional detector pixel'],7:['DICHROIC','Low throughput near the dichroic edge'],9:['MISSING_DATA','Onboard measurement was lost'],
  10:['HOT','Hot detector pixel'],11:['COLD','Anomalously low detector response'],12:['FULLSAMPLE','Full sample history recorded'],
  14:['PHANMISS','Reference samples for the correction are missing'],15:['NONLINEAR','Reliable nonlinearity correction unavailable'],
  17:['PERSIST','Residual charge from an earlier exposure'],19:['OUTLIER','Processing detected an outlier'],20:['CROSSTALK','Electronic crosstalk'],
  21:['SOURCE','Pixel maps to a known source'],22:['GHOST','Optical ghost from inside the field'],23:['GHOST_FPA','Optical ghost from another detector'],
  24:['GHOST_EXT','Possible optical ghost from outside the field'],25:['STREAK','Detected streak'],
  26:['BLOOM','Charge spillover from a bright source'],27:['SNOWBALL','Large transient charge event'],
  28:['HALO','Halo around a transient'],29:['SATELLITE_HALO','Halo around a satellite streak'],
};
export function bitsFor(flags,schema) {
  if(!Number.isInteger(flags)) return [];
  return Array.from({length:32},(_,i)=>i).filter(i=>((flags>>>i)&1)!==0).map(i=>{
    const meaning=schema==='spherex'?flagNames[i]:null;
    return {index:i,name:meaning?.[0]||'Bit '+i,description:meaning?.[1]||'Meaning unavailable for this file.'};
  });
}
const degrees=Math.PI/180;
function separation(a,b) {
  const h=Math.sin((b[1]-a[1])*degrees/2)**2+
    Math.cos(a[1]*degrees)*Math.cos(b[1]*degrees)*Math.sin((b[0]-a[0])*degrees/2)**2;
  return 2*Math.asin(Math.sqrt(Math.min(1,h)))/degrees;
}
export function identifyField(center,known) {
  if(references[known]) return references[known];
  if(center?.length===2&&center.every(Number.isFinite))
    return knownFields.find(region=>separation(center,region.center)<=region.radius);
}
export function tangentPoint([ra,dec],size,x,y) {
  const a=ra*degrees,d=dec*degrees,xi=(.5-x)*size*degrees,eta=(.5-y)*size*degrees;
  const base=Math.cos(d)-eta*Math.sin(d);
  return [((a+Math.atan2(xi,base))/degrees+360)%360,Math.atan2(Math.sin(d)+eta*Math.cos(d),Math.hypot(base,xi))/degrees];
}
