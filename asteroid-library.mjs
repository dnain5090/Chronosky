export async function openLibrary(host,onOpen){
  host.textContent='Reading asteroid catalogue…';
  try{
    const response=await fetch('/assets/asteroids.json');
    if(!response.ok) throw Error('Catalogue unavailable.');
    const rows=await response.json(),groups=new Map();
    for(const [i,row] of rows.entries()){
      if(!groups.has(row.name))groups.set(row.name,[]);
      groups.get(row.name).push({...row,i});
    }
    host.innerHTML='<p>NASA NEOWISE · 500 W2 infrared FITS cutouts with a single catalogue match to a numbered asteroid. Each cutout is centred on its predicted position. Compare background stars to check motion.</p><label class="field">Asteroid<select></select></label><fieldset><legend>Choose visits</legend><div></div></fieldset><button class="button primary">Open selected FITS in Movie</button><p role="status"></p>';
    const select=host.querySelector('select'),visits=host.querySelector('fieldset div'),button=host.querySelector('button');
    for(const [name,group] of groups)select.add(new Option(name+' · '+group.length+' visits',name));
    function render(){
      visits.replaceChildren();
      for(const row of groups.get(select.value)){
        const label=document.createElement('label'),box=document.createElement('input'),link=document.createElement('a');
        box.type='checkbox';box.value=row.i;box.checked=select.value===rows[2].name?[2,3,4].includes(row.i):visits.children.length<3;
        link.href='/api/asteroids/'+row.i+'.fits';link.textContent='FITS';link.download=row.file;
        label.append(box,' '+row.date.slice(0,19).replace('T',' ')+' UTC · ',link);label.style.display='block';visits.append(label);
      }
    }
    select.onchange=render;render();
    button.onclick=()=>{
      const chosen=[...visits.querySelectorAll(':checked')].map(box=>Number(box.value));
      if(!chosen.length){host.querySelector('[role=status]').textContent='Select at least one visit.';return;}
      onOpen(chosen.map(i=>({name:rows[i].name+' · '+rows[i].date,date:rows[i].date,url:'/api/asteroids/'+i+'.fits',grid:{ra:rows[i].ra,dec:rows[i].dec,size:.06},quicklook:'/api/asteroids/'+i+'.png',original:rows[i].url})));
    };
  }catch(e){host.textContent=e.message;}
}
