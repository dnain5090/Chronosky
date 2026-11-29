"""Paired empty-field and moving-source runs on three real full-frame visits."""
from contextlib import ExitStack
import argparse
import json
from pathlib import Path
import tempfile
import numpy as np
from astropy.io import fits
from .images import Frame,Calibration,measure,native_template
from .scoring import score
from .search import search
from .benchmark import evaluate


def trials(d3,d6,wave,angle,tracks,primary_ujy,alpha0,beta):
    """Tracks use held-out sky coordinates, hidden from candidate generation.
    Operates on temporary copies. Flux units are microJy; background-dominated regime.
    """
    with ExitStack() as stack:
        folder=Path(stack.enter_context(tempfile.TemporaryDirectory()))
        paths=[sorted(paths,key=lambda p: fits.getheader(p,"IMAGE").get("MJD-AVG",
                     fits.getheader(p,0).get("MJD-OBS",0))) for paths in (d3,d6)]
        frames=[[Frame(p,stack) for p in group] for group in paths]
        # Header times can be in PRIMARY or IMAGE; sort the loaded pairs definitively.
        for j in range(2):
            pairs=sorted(zip(frames[j],paths[j]),key=lambda pair:pair[0].mjd)
            frames[j],paths[j]=map(list,zip(*pairs))
        cal=Calibration(wave,angle,stack)
        sources=[]
        skipped=[]
        occupied={}
        for k,track in enumerate(tracks):
            points=track["positions_deg"]
            cells=[measure(f,cal,points[1]) for f in frames[1]]
            s=score(cells,1,alpha0,beta)
            if s["status"]!="ok":
                skipped.append([k,s["reason"]])
                continue
            stamps=[]
            for j in range(2):
                for t,f in enumerate(frames[j]):
                    x,y=f.wcs.all_world2pix([points[t]],0)[0]
                    if not np.isfinite([x,y]).all(): break
                    ix,iy=round(x),round(y)
                    if min(ix,iy,f.im.shape[0]-1-iy,f.im.shape[1]-1-ix)<9: break
                    if any(np.hypot(x-a,y-b)<18 for a,b in occupied.get((j,t),[])): break
                    stamps.append((j,t,x,y))
            if len(stamps)!=6:
                skipped.append([k,"overlap or edge"])
                continue
            for j,t,x,y in stamps: occupied.setdefault((j,t),[]).append((x,y))
            sources.append((track,7*s["formal_var"]**.5,stamps))
        if not sources: raise ValueError("No eligible injection tracks")
        variants=[]
        for j,group in enumerate(paths):
            files=[]
            for t,path in enumerate(group):
                with fits.open(path,memmap=False) as h:
                    f=frames[j][t]
                    for _,amp,stamps in sources:
                        _,_,x,y=next(v for v in stamps if v[:2]==(j,t))
                        ix,iy=round(x),round(y)
                        dy,dx=np.mgrid[iy-9:iy+10,ix-9:ix+10]
                        sl=np.s_[iy-9:iy+10,ix-9:ix+10]
                        template=native_template(f,x,y,dx-x,dy-y)
                        # D3 uses local celestial pixel area; D6 uses its per-pixel map.
                        area=cal.angle[sl] if j else f.wcs.proj_plane_pixel_area().to_value("sr")
                        h["IMAGE"].data[sl]+=template*(amp if j else primary_ujy)/(area*1e12)
                    dest=folder/f"test{j}-{t}.fits"
                    h.writeto(dest)
                    files.append(dest)
            variants.append(files)
        original=search(*paths,wave,angle,alpha0=alpha0,beta=beta)
        injected=search(*variants,wave,angle,alpha0=alpha0,beta=beta)
        truth=[item[0] for item in sources]
        return dict(eligible=len(sources),skipped=skipped,planned=len(tracks),
                    d3_injected_ujy=primary_ujy,tiers="7 formal contrast sigma in D6",
                    injected=evaluate(injected,truth),original=evaluate(original,truth),
                    note="Unmatched real-field candidates are unverified. Original matches at injection sites measure chance coincidences.")

if __name__=="__main__":
    p=argparse.ArgumentParser()
    for band in ["d3","d6"]: p.add_argument("--"+band,nargs=3,required=True)
    for name in ["wave","angle","tracks"]: p.add_argument("--"+name,required=True)
    p.add_argument("--primary-ujy",type=float,required=True)
    p.add_argument("--alpha0",type=float,default=507100.)
    p.add_argument("--beta",type=float,default=8.4144)
    a=vars(p.parse_args())
    a["tracks"]=json.loads(Path(a["tracks"]).read_text())
    print(json.dumps(trials(**a),indent=2,allow_nan=False))
