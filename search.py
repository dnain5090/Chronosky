"""Blind three-visit D3 linkage and D6 evidence on fixed celestial coordinates."""
from contextlib import ExitStack
from functools import lru_cache
import numpy as np
from astropy.wcs import WCS
from scipy.spatial import cKDTree
from .images import Calibration, Frame, catalog, measure
from .scoring import score


def link(cats, times, center, speed_min, speed_max, radius, stationary_radius, sigma):
    """Constant angular velocity in a tangent plane; return all gated triples."""
    plane = WCS(naxis=2)
    plane.wcs.ctype = ["RA---TAN","DEC--TAN"]
    plane.wcs.crval = center
    plane.wcs.crpix = [1,1]
    plane.wcs.cdelt = [1/3600,1/3600]
    xy = [plane.all_world2pix(c,0) for c in cats]
    trees = [cKDTree(c) for c in xy]
    times = np.asarray(times)
    hours = (times-times[1])*24
    span = hours[2]-hours[0]
    fraction = -hours[0]/span
    design = np.column_stack((np.ones(3),hours))
    solve = np.linalg.pinv(design)
    prediction = np.array([1.,hours[2]+1])
    prediction_sigma = float(sigma*np.linalg.norm(prediction@solve))
    # Reject detections repeated at the same sky position. This costs recall near stars.
    moving = [np.ones(len(c),dtype=bool) for c in xy]
    for i in range(3):
        for j in range(3):
            if i != j and stationary_radius>0:
                moving[i] &= trees[j].query(xy[i])[0]>stationary_radius
    for a in np.flatnonzero(moving[0]):
        start = xy[0][a]
        for c in trees[2].query_ball_point(start,speed_max*span):
            delta = xy[2][c]-start
            if not moving[2][c] or np.linalg.norm(delta)<speed_min*span: continue
            predicted_middle = start+fraction*delta
            for b in trees[1].query_ball_point(predicted_middle,radius):
                if not moving[1][b]: continue
                indices = (a,b,c)
                points = np.array([xy[j][k] for j,k in enumerate(indices)])
                fit = solve@points
                chi2 = float(np.sum((points-design@fit)**2)/sigma**2)
                yield indices, dict(motion_chi2=chi2, motion_dof=2,
                    positions_deg=[cats[j][k].tolist() for j,k in enumerate(indices)],
                    velocity_tangent_arcsec_hour=fit[1].tolist(),
                    prediction_mjd=float(times[2]+1/24),
                    prediction_deg=plane.all_pix2world([prediction@fit],0)[0].tolist(),
                    prediction_axis_sigma_arcsec=prediction_sigma)


def search(d3, d6, wave, angle, *, speed_min=2., speed_max=90., radius=6.,
           stationary_radius=3., sigma=2., threshold=5., alpha0=507100., beta=8.4144):
    if len(d3)!=3 or len(d6)!=3: raise ValueError("Select three visits per detector")
    if not 0<=speed_min<speed_max or min(radius,sigma,threshold)<=0:
        raise ValueError("Invalid search bounds")
    with ExitStack() as stack:
        frames = [sorted((Frame(p,stack) for p in paths),key=lambda f:f.mjd) for paths in (d3,d6)]
        primary,companion = frames
        times = [f.mjd for f in primary]
        for p,q in zip(primary,companion):
            if p.detector!=3 or q.detector!=6 or abs(p.mjd-q.mjd)*86400>2:
                raise ValueError("Require D3/D6 pairs within two seconds")
        if min(np.diff(times))<=0: raise ValueError("Duplicate visit time")
        cal = Calibration(wave,angle,stack)
        if any(f.im.shape!=cal.angle.shape or f.im.shape!=cal.wave.shape for f in companion):
            raise ValueError("Calibration shape mismatch; use full-frame D6 products")
        cats = [catalog(f,threshold) for f in primary]
        @lru_cache(maxsize=65536)
        def evidence(visit,index):
            cells = [measure(f,cal,cats[visit][index]) for f in companion]
            return dict(cells=cells,contrast=score(cells,visit,alpha0,beta))
        rows = []
        for indices,row in link(cats,times,primary[1].wcs.wcs.crval,speed_min,speed_max,
                                radius,stationary_radius,sigma):
            checks = [evidence(j,int(index)) for j,index in enumerate(indices)]
            mid = checks[1]["contrast"]
            middle = checks[1]["cells"][1]
            on_snr = None if "reason" in middle else middle["flux_ujy"]/middle["flux_err_ujy"]
            row.update(d6=checks, scores=dict(motion=-row["motion_chi2"],
                binary=None if on_snr is None else int(on_snr>=3),
                continuous=on_snr,z4=mid.get("z4"),z5=mid.get("z5")))
            rows.append(row)
        rows.sort(key=lambda r:(r["scores"]["z5"] is None,
                    -(r["scores"]["z5"] or 0),r["motion_chi2"]))
        return dict(schema_version=1, epochs_mjd=times, d3_counts=[len(c) for c in cats],
                    motion_model="linear tangent plane", alpha0=alpha0,beta=beta,
                    settings=dict(speed_min=speed_min,speed_max=speed_max,radius=radius,
                                  stationary_radius=stationary_radius,sigma=sigma,threshold=threshold),
                    candidates=rows)
