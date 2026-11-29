"""Self-contained native-pixel end-to-end regression with hidden track positions."""
from pathlib import Path
import tempfile
import json
import numpy as np
from astropy.io import fits
from astropy.wcs import WCS
from orbithunter.search import search
from orbithunter.benchmark import evaluate
from orbithunter.scoring import score, csv_groups


def run():
    rng=np.random.default_rng(744)
    w=WCS(naxis=2)
    w.wcs.crpix=[90,90]
    w.wcs.crval=[223.,-12.]
    w.wcs.cdelt=[-6.15/3600,6.15/3600]
    w.wcs.ctype=["RA---TAN","DEC--TAN"]
    yy,xx=np.mgrid[:180,:180]
    offsets=np.mgrid[-16:17,-16:17]/5
    profile=np.exp(-np.sum(offsets**2,axis=0)/(2*.85**2))
    tracks=np.array([[[20,34],[33,38],[46,42]],[[108,100],[118,113],[128,126]],
                     [[70,130],[80,121],[90,112]]],float)+.27
    truth=[dict(positions_deg=w.all_pix2world(track,0).tolist()) for track in tracks]
    with tempfile.TemporaryDirectory() as folder:
        folder=Path(folder)
        angle=folder/"area.fits"
        area=fits.PrimaryHDU(np.full(xx.shape,6.15**2))
        area.header["BUNIT"]="arcsec2"
        area.writeto(angle)
        wave=folder/"wave.fits"
        fits.HDUList([fits.PrimaryHDU(),fits.ImageHDU(4.75-.001*yy,name="CWAVE"),
                      fits.ImageHDU(np.full(xx.shape,.037),name="CBAND")]).writeto(wave)
        paths={3:[],6:[]}
        for t in range(3):
            for band in paths:
                im=rng.normal(0,.002,xx.shape)
                for x,y in [(48,50),(134,120),(101,31),(24,129),*tracks[:,t,:]]:
                    im+=.18*np.exp(-((xx-x)**2+(yy-y)**2)/(2*.85**2))
                # Shift native pointing and calibration sampling while preserving sky coordinates.
                im=np.roll(im,t*12,axis=0)
                hdr=w.to_header()
                hdr["CRPIX2"]+=t*12
                hdr["DETECTOR"]=band
                hdr["MJD-AVG"]=60000+t/24
                eps=fits.BinTableHDU.from_columns([
                    fits.Column(name="XCENTER",format="D",array=[90.]),
                    fits.Column(name="YCENTER",format="D",array=[90.]),
                    fits.Column(name="EPSF",format="1089D",dim="(33,33)",array=[profile])],name="EPSF")
                path=folder/f"{t}-{band}.fits"
                fits.HDUList([fits.PrimaryHDU(),fits.ImageHDU(im,header=hdr,name="IMAGE"),
                    fits.ImageHDU(np.full(xx.shape,.002**2),name="VARIANCE"),
                    fits.ImageHDU(np.zeros(xx.shape,dtype=np.int32),name="FLAGS"),eps]).writeto(path)
                paths[band].append(path)
        result=search(paths[3],paths[6],wave,angle,speed_max=120.)
        metrics=evaluate(result,truth)
        assert metrics["candidate_generation"]["recovered"]==3,metrics
        assert metrics["rows"]["z5"]["fixed"]["recovered"]==3,metrics
        assert all(t["prediction_axis_sigma_arcsec"]>0 for t in result["candidates"])
        from orbithunter.inject import trials
        new_track=tracks[0]+[0,40]
        probe=trials(paths[3],paths[6],wave,angle,[dict(positions_deg=w.all_pix2world(new_track,0).tolist())],3000,507100.,8.4144)
        assert probe["eligible"]==1 and probe["injected"]["candidate_generation"]["recovered"]==1
        assert probe["original"]["candidate_generation"]["recovered"]==0
        metrics["injection_smoke_test"]=probe
    groups=csv_groups(Path(__file__).parent/"examples/vesta_9cell_d6.csv","position_id")
    assert all(score(groups[p],i)["status"]=="unavailable" for i,p in enumerate("ABC"))
    return metrics

if __name__=="__main__":
    print(json.dumps(run(),indent=2))
