const storageKey='orbithunter-investigation-v1';
export function investigationNotebook(record) {
  const dialog=document.createElement('dialog');
  dialog.className='panel';
  dialog.innerHTML='<form method="dialog"><button class="button secondary">Close</button></form><h2>Investigation notebook</h2><p>Save positions and notes on this device. Each entry is an unverified observation.</p><label class="field">Your note<textarea maxlength="2000" rows="3"></textarea></label><div class="actions"><button class="button primary" data-save>Save this position</button><button class="button secondary" data-export>Export notebook</button><button class="button secondary" data-submit>Submit saved entries for review</button></div><p role="status"></p><ol></ol>';
  document.body.append(dialog);
  dialog.addEventListener('close',()=>dialog.remove());
  const message=dialog.querySelector('[role=status]'),list=dialog.querySelector('ol');
  let entries;
  try {entries=JSON.parse(localStorage.getItem(storageKey)||'[]');if(!Array.isArray(entries)) throw Error();}
  catch {message.textContent='The saved notebook could not be read.';dialog.querySelector('[data-save]').disabled=true;entries=[];}
  function render() {
    list.replaceChildren(...entries.slice().reverse().map(entry=>{
      const li=document.createElement('li');
      li.textContent=[entry.sourceId||'Image pin',entry.observation,entry.date,entry.note].filter(Boolean).join(' · ');
      return li;
    }));
  }
  dialog.querySelector('[data-save]').onclick=()=>{
    const note=dialog.querySelector('textarea');
    const next=[...entries,{...record,id:crypto.randomUUID(),note:note.value.trim(),status:'Unverified'}];
    try {localStorage.setItem(storageKey,JSON.stringify(next));entries=next;note.value='';message.textContent='Saved on this device.';render();}
    catch {message.textContent='Device storage is unavailable or full.';}
  };
  dialog.querySelector('[data-export]').onclick=()=>{
    const url=URL.createObjectURL(new Blob([JSON.stringify({version:1,entries},null,2)],{type:'application/json'}));
    const a=document.createElement('a');a.href=url;a.download='orbit-investigation.json';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
  };
  dialog.querySelector('[data-submit]').onclick=async event=>{
    if(!entries.length){message.textContent='Save an entry first.';return;}
    const button=event.currentTarget;button.disabled=true;
    try {
      const response=await fetch('/api/candidate-reports',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({entries})});
      const body=await response.json();
      if(!response.ok) throw Error(typeof body.detail==='string'?body.detail:'The review queue could not accept these entries.');
      message.textContent='Received for review · '+body.id;
    } catch(e){message.textContent=e.message;} finally {button.disabled=false;}
  };
  const sky=record.position?.sky||record.history?.find(h=>h.sky)?.sky;
  if(sky?.length===2&&sky.every(Number.isFinite)){
    const a=document.createElement('a');a.textContent='Check nearby SIMBAD catalogue entries';a.className='text-link';
    a.href='https://simbad.cds.unistra.fr/simbad/sim-coo?'+new URLSearchParams({Coord:sky.join(' '),CooFrame:'ICRS',Radius:'30','Radius.unit':'arcsec'});
    a.target='_blank';a.rel='noreferrer';dialog.append(a);
  }
  render();dialog.showModal();
}
