"""Signed three-visit contrast, with fluxes in microJy and wavelengths in microns."""
import numpy as np


def score(cells, target=1, alpha0=507100., beta=8.4144):
    """Cells in chronological order; quality failures preserve the D3 candidate."""
    if len(cells) != 3 or target not in (0, 1, 2):
        raise ValueError("Expected three visits and a valid target index")
    if not np.all(np.isfinite([alpha0, beta])) or min(alpha0, beta) < 0:
        raise ValueError("Variance coefficients must be finite and nonnegative")
    for i, cell in enumerate(cells):
        if not cell or cell.get("reason"):
            return {"status":"unavailable", "visit":i+1, "reason":(cell or {}).get("reason","missing cell")}
        if not 0.7 <= float(cell["usable_weight_frac"]) <= 1:
            return {"status":"unavailable","visit":i+1,"reason":"insufficient usable ePSF weight"}
    f, err, lam, width = np.array([[float(c[k]) for c in cells] for k in
                                    ("flux_ujy","flux_err_ujy","cwave_um","cband_um")])
    if not np.isfinite([f,err,lam,width]).all() or np.any(err<=0) or np.any(width<=0):
        return {"status":"unavailable","reason":"invalid calibration or uncertainty"}
    a,b = [i for i in range(3) if i != target]
    if abs(lam[b]-lam[a]) < 1e-8:
        return {"status":"unavailable","reason":"degenerate wavelength spacing"}
    weights = np.zeros(3)
    weights[a] = (lam[b]-lam[target])/(lam[b]-lam[a])
    weights[b] = 1-weights[a]
    scene = float(weights @ f)
    c = -weights
    c[target] = 1
    r = float(c @ f)
    var = float((c*err) @ (c*err))
    distance = abs(lam[:,None]-lam)
    scale = max(0.,float(-0.5*c @ distance @ c))
    extra = scale*(alpha0+beta*scene**2)
    return dict(status="ok", residual_ujy=r, stationary_ujy=scene, formal_var=var,
                wavelength_factor_um=scale, calibrated_var=var+extra,
                z4=r/var**0.5, z5=r/(var+extra)**0.5, cband_um=width.tolist())


def csv_groups(path, key):
    import csv
    groups = {}
    with open(path, newline="") as handle:
        for row in csv.DictReader(handle):
            group = groups.setdefault(row[key],[None]*3)
            t = int(row["visit_epoch"])-1
            if t not in range(3) or group[t] is not None:
                raise ValueError("Duplicate or invalid visit for "+row[key])
            group[t] = row
    return groups
