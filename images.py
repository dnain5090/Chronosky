"""Full-frame DR1 calibrated images. Coordinates are zero-indexed."""
import numpy as np
from astropy.io import fits
from astropy.wcs import WCS
from astropy import units as u
from scipy.ndimage import map_coordinates, maximum_filter, median_filter
from scipy.spatial import cKDTree

BAD = sum(1<<i for i in (0,1,2,6,7,9,10,11,14,15,17,20,22,23,24,25,26,27,28,29))
SKY_BAD = BAD | (1<<19) | (1<<21)
PEAK_BAD = (1<<1)|(1<<15)|(1<<26)


class Frame:
    def __init__(self, path, stack):
        h = stack.enter_context(fits.open(path, memmap=False))
        self.im, self.var, self.flags = (h[k].data for k in ("IMAGE","VARIANCE","FLAGS"))
        hdr = h["IMAGE"].header
        self.wcs = WCS(hdr, naxis=2).celestial
        meta = h[0].header.copy()
        meta.update(hdr)
        self.mjd = float(meta["MJD-AVG"] if "MJD-AVG" in meta else meta["MJD-OBS"])
        self.detector = int(meta["DETECTOR"])
        self.psfs = h["EPSF"].data
        self.zones = cKDTree(np.column_stack((self.psfs["XCENTER"],self.psfs["YCENTER"])))
        self.oversample = float(h["EPSF"].header.get("OVSMPX",5))


def catalog(frame, threshold=5.):
    image = frame.im
    good = (frame.flags & BAD == 0) & np.isfinite(image) & np.isfinite(frame.var) & (frame.var>0)
    # Tile medians estimate the smooth sky without allocating a full median-filter window.
    step = 32
    sky = np.empty(tuple((n+step-1)//step for n in image.shape))
    for i,j in np.ndindex(sky.shape):
        tile = np.s_[i*step:(i+1)*step,j*step:(j+1)*step]
        vals = image[tile][good[tile]]
        sky[i,j] = np.median(vals) if vals.size else np.nan
    if not np.isfinite(sky).any():
        return np.empty((0,2))
    sky = median_filter(np.nan_to_num(sky,nan=np.nanmedian(sky)),size=3)
    bg = sky.repeat(step,0).repeat(step,1)[:image.shape[0],:image.shape[1]]
    residual = np.where(good,image-bg,0.)
    noise = np.sqrt(np.where(good, frame.var, np.inf))
    significance = residual/noise
    peaks = good & (significance>=threshold) & (significance==maximum_filter(significance,5))
    ys,xs = np.where(peaks)
    xy = []
    for y,x in zip(ys,xs):
        if min(y,x,image.shape[0]-1-y,image.shape[1]-1-x)<2: continue
        patch = residual[y-1:y+2,x-1:x+2].clip(0)
        offsets = np.arange(-1,2)
        xy.append((x+patch.sum(0)@offsets/patch.sum(),y+patch.sum(1)@offsets/patch.sum()))
    return frame.wcs.all_pix2world(np.asarray(xy).reshape(-1,2),0) if xy else np.empty((0,2))


class Calibration:
    def __init__(self, wave, angle, stack):
        h = stack.enter_context(fits.open(wave,memmap=False))
        self.wave,self.width = h["CWAVE"].data,h["CBAND"].data
        h = stack.enter_context(fits.open(angle,memmap=False))
        layer = next(x for x in h if x.data is not None and x.data.shape==self.wave.shape)
        self.angle = layer.data * u.Unit(layer.header["BUNIT"]).to(u.sr)


def native_template(frame,x,y,dx,dy):
    zone = frame.zones.query((x,y))[1]
    psf = frame.psfs["EPSF"][zone]
    coords = [(psf.shape[0]-1)/2+dy*frame.oversample,(psf.shape[1]-1)/2+dx*frame.oversample]
    p = map_coordinates(psf.astype(float),coords,order=1,mode="constant").clip(0)
    return p/p.sum() if p.sum()>0 else p


def measure(frame, cal, sky):
    x,y = frame.wcs.all_world2pix([sky],0)[0]
    if not np.isfinite([x,y]).all(): return {"reason":"outside footprint"}
    ix,iy = int(round(x)),int(round(y))
    if min(ix,iy,frame.im.shape[0]-1-iy,frame.im.shape[1]-1-ix)<9:
        return {"reason":"edge or outside footprint"}
    cut = np.s_[iy-9:iy+10,ix-9:ix+10]
    dy,dx = np.mgrid[iy-9:iy+10,ix-9:ix+10]
    dy,dx = dy-y,dx-x
    radius = np.hypot(dx,dy)
    core,ring = radius<=3,(radius>=5)&(radius<=8)
    p = native_template(frame,x,y,dx,dy)
    flags = frame.flags[cut]
    var = frame.var[cut]
    area = cal.angle[cut]
    valid = np.isfinite(frame.im[cut]) & np.isfinite(var) & (var>0) & np.isfinite(area) & (area>0)
    if p.sum()<=0 or not np.any(p[core]>0): return {"reason":"invalid ePSF"}
    p /= p.sum()
    usable = core & valid & ((flags & BAD)==0)
    skyok = ring & valid & ((flags & SKY_BAD)==0)
    frac = np.sum(p[usable]**2)/np.sum(p[core]**2)
    if flags.flat[p.argmax()] & PEAK_BAD: return {"reason":"flagged ePSF peak"}
    if frac<0.7 or skyok.sum()<0.5*ring.sum(): return {"reason":"insufficient core or sky coverage"}
    ok = usable | skyok
    # Model MJy/sr per microJy. Fit on the native grid with the local plane as nuisance.
    template = p[ok]/(1e12*area[ok])
    X = np.column_stack((template,np.ones(ok.sum()),dx[ok],dy[ok]))/np.sqrt(var[ok,None])
    U,s,Vt = np.linalg.svd(X,full_matrices=False)
    if s[-1]<=s[0]*1e-12: return {"reason":"singular fit"}
    flux = (Vt.T@((U.T@(frame.im[cut][ok]/np.sqrt(var[ok])))/s))[0]
    return dict(flux_ujy=float(flux),flux_err_ujy=float(np.linalg.norm(Vt[:,0]/s)),
                usable_weight_frac=float(frac),cwave_um=float(cal.wave[iy,ix]),cband_um=float(cal.width[iy,ix]))
