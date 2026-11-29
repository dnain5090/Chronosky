"""Fit nonnegative coefficients with held-out grouped, flux-stratified control sites."""
import argparse
import json
from pathlib import Path
import numpy as np
from scipy.optimize import minimize
from .scoring import csv_groups,score


def calibrate(path, seed, approved=None):
    groups=csv_groups(path,"control_id")
    rng=np.random.default_rng(seed)
    strata={}
    skipped={}
    for key, cells in sorted(groups.items()):
        if approved is not None and key not in approved: continue
        # Export provides OR over core only; use conservative exclusion for suspect peaks.
        if any(c and int(c["core_bad_flags_or"]) & ((1<<1)|(1<<15)|(1<<26)) for c in cells):
            skipped[key]="possible peak contamination"
            continue
        s=score(cells)
        if s["status"]!="ok":
            skipped[key]=s["reason"]
            continue
        strata.setdefault(cells[1]["control_type"],[]).append((key,s))
    train,test=[],[]
    for group in strata.values():
        rng.shuffle(group)
        n=len(group)//2
        train.extend(group[:n])
        test.extend(group[n:])
    if len(train)<3 or len(test)<3: raise ValueError("Too few eligible independent sites")
    def components(sample):
        return np.asarray([[s[k] for k in ("residual_ujy","formal_var","wavelength_factor_um","stationary_ujy")]
                           for _,s in sample]).T
    def stats(sample,a,b):
        r,v,g,f=components(sample)
        v=v+g*(a+b*f*f)
        z=r/np.sqrt(v)
        return dict(n=len(r),log_likelihood=float(-.5*np.sum(np.log(2*np.pi*v)+z*z)),
                    coverage_68=float(np.mean(abs(z)<=1)),coverage_95=float(np.mean(abs(z)<=1.96)))
    opt=minimize(lambda x:-stats(train,x[0]*1e6,x[1])["log_likelihood"],[1,1],
                 bounds=[(0,None),(0,None)],method="L-BFGS-B")
    if not opt.success: raise ValueError(opt.message)
    a,b=opt.x*[1e6,1]
    return dict(alpha0=a,beta=b,train_ids=[k for k,_ in train],test_ids=[k for k,_ in test],
                skipped=skipped,heldout_formal=stats(test,0,0),heldout_calibrated=stats(test,a,b))

if __name__=="__main__":
    p=argparse.ArgumentParser()
    p.add_argument("csv")
    p.add_argument("--seed",type=int,default=5071)
    p.add_argument("--approved",help="Optional newline-separated QC-approved IDs")
    args=p.parse_args()
    print(json.dumps(calibrate(args.csv,args.seed,set(Path(args.approved).read_text().splitlines())
                               if args.approved else None),indent=2))
