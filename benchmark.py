"""Evaluate full-search output against a complete held-out reference list."""
import argparse
import json
import numpy as np
from astropy.coordinates import SkyCoord
from astropy import units as u


def evaluate(result, truth, tolerance=6.):
    tracks = result["candidates"]
    labels = np.asarray([t["positions_deg"] for t in truth],dtype=float).reshape(-1,3,2)
    matches = []
    for track in tracks:
        coords = np.array(track["positions_deg"])
        # A correct association must match all three visits, not just one dot.
        distances = SkyCoord(labels[:,:,0]*u.deg,labels[:,:,1]*u.deg).separation(
            SkyCoord(coords[:,0]*u.deg,coords[:,1]*u.deg)).arcsec
        worst = distances.max(axis=1)
        matches.append(int(np.argmin(worst)) if len(worst) and min(worst)<=tolerance else None)
    def counts(selected):
        recovered = {matches[i] for i in selected if matches[i] is not None}
        return dict(recovered=len(recovered), total_truth=len(truth),
                    recall=len(recovered)/len(truth) if truth else None,
                    unmatched=sum(matches[i] is None for i in selected),
                    duplicates=sum(matches[i] is not None for i in selected)-len(recovered),
                    candidates=len(selected))
    output={}
    for key in ("motion","binary","continuous","z4","z5"):
        scores = [t["scores"][key] for t in tracks]
        valid = sorted((i for i,s in enumerate(scores) if s is not None),key=lambda i:-scores[i])
        found=set()
        cutoff=None
        for i in valid:
            if matches[i] is not None: found.add(matches[i])
            if truth and len(found)>=0.8*len(truth):
                cutoff=scores[i]
                break
        # Include ties, particularly for binary scores. No fractional false positives.
        fixed=dict(motion=-float("inf"),binary=1.,continuous=3.5,z4=3.5,z5=3.5)[key]
        output[key]=dict(available=len(valid),fixed=counts([i for i in valid if scores[i]>=fixed]),
            threshold_at_80=cutoff,at_80=None if cutoff is None else counts([i for i in valid if scores[i]>=cutoff]))
    return dict(candidate_generation=counts(range(len(tracks))),rows=output,
                tolerance_arcsec=tolerance)


if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("result")
    p.add_argument("truth",help="JSON list of three-position tracks; use [] for null field")
    p.add_argument("--radius",type=float,default=6.)
    a=p.parse_args()
    from pathlib import Path
    print(json.dumps(evaluate(json.loads(Path(a.result).read_text()),
                              json.loads(Path(a.truth).read_text()),a.radius),indent=2,allow_nan=False))
